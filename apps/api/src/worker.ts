import fs from 'node:fs/promises';
import { config } from '../../../scripts/env.ts';
import type { Job } from 'pg-boss';
import { boss, QUEUE, startBoss, stopBoss, publish, type ExtractJob } from './queue.ts';
import { systemPool } from './db.ts';
import { one, all, batchCost, pauseBatch, cleanupTemp, runRetention, getSetting, diskUsage } from './system.ts';
import { runPipeline, failReasonUI } from './pipeline.ts';
import { evaluate, ringkasAlasan, flagsForEval, canon, type Rule, type ExperienceConfig, type BatchMode } from '@seleksiin/shared';
import type { AIUsage, CustomFieldSpec } from './ai.ts';
import { relasiUntuk, syaratSkill } from './skill-ai.ts';

/**
 * WORKER (proses PM2 terpisah, kode sama dengan API).
 *
 * Prinsip yang dipegang:
 *  - Satu job = satu kandidat. Satu gagal TIDAK menggagalkan yang lain.
 *  - Ekstraksi (AI) dipisah dari EVALUASI (kode). Ganti kriteria cukup
 *    /re-evaluate, tidak memanggil AI lagi.
 *  - File sementara SELALU dihapus di `finally`, berhasil maupun gagal.
 *  - Sebelum memproses: cek status batch (paused/cancelled) + batas biaya.
 *    Kalau dijeda, job DITUNDA (startAfter) tanpa menghabiskan jatah retry.
 *  - Semua query lewat `systemPool` (owner) karena worker tidak punya
 *    konteks user; RLS di sisi HRD tetap aktif untuk request API.
 */

interface TempRow { id: string; path: string; mime: string; size_bytes: number }

async function customFields(jobId: string): Promise<CustomFieldSpec[]> {
  const rows = await all<{ key: string; question: string; type: string; options: any }>(
    'SELECT key,question,type,options FROM public.custom_fields WHERE job_id=$1 ORDER BY key', [jobId]);
  return rows.map((r) => ({
    key: r.key, question: r.question,
    type: r.type as CustomFieldSpec['type'],
    options: Array.isArray(r.options) ? r.options.map(String) : [],
  }));
}

async function activeRules(jobId: string): Promise<{ setId: string; version: number; rules: Rule[] } | null> {
  const s = await one<{ id: string; version: number }>(
    'SELECT id,version FROM public.criteria_sets WHERE job_id=$1 ORDER BY version DESC LIMIT 1', [jobId]);
  if (!s) return null;
  const rows = await all<any>('SELECT * FROM public.criteria_rules WHERE set_id=$1 ORDER BY sort, field', [s.id]);
  return {
    setId: s.id, version: s.version,
    rules: rows.map((r) => ({
      id: r.id, field: r.field, op: r.op, value: r.value,
      required: r.required, weight: Number(r.weight), sort: r.sort,
    })),
  };
}

async function aliasesOf(jobId: string): Promise<Record<string, string>> {
  const rows = await all<{ alias_key: string; canonical: string }>(
    'SELECT alias_key,canonical FROM public.job_aliases WHERE job_id=$1', [jobId]);
  const out: Record<string, string> = {};
  for (const r of rows) out[String(r.alias_key).toLowerCase().trim()] = String(r.canonical);
  return out;
}

/** Tulis pemakaian AI (token/biaya/rute/model) untuk dashboard Admin. */
async function saveUsages(batchId: string, candidateId: string, usages: AIUsage[], attempt: number): Promise<void> {
  for (const u of usages) {
    await systemPool.query(
      `INSERT INTO public.ai_usage(batch_id,candidate_id,model,route,tokens_in,tokens_out,reasoning_tokens,cost_usd,attempt)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [batchId, candidateId, u.model, u.route, u.tokens_in, u.tokens_out, u.reasoning_tokens, u.cost_usd, attempt],
    );
  }
}

async function markFailed(candidateId: string, reason: string, batchId: string, jobId: string, filename: string): Promise<void> {
  const ui = failReasonUI(reason);
  await systemPool.query(
    `UPDATE public.candidates SET process_status='failed', read_status='failed', fail_reason=$2,
       fail_detail=$3, processed_at=now() WHERE id=$1`, [candidateId, ui, reason.slice(0, 500)]);
  await systemPool.query('UPDATE public.upload_batches SET failed=failed+1, done=done+1 WHERE id=$1', [batchId]);
  await publish(jobId, 'candidate.failed', { id: candidateId, source_filename: filename, fail_reason: ui });
  await batchProgress(batchId, jobId);
}

async function batchProgress(batchId: string, jobId: string): Promise<void> {
  const b = await one<{ done: number; failed: number; total: number; status: string }>(
    'SELECT done,failed,total,status FROM public.upload_batches WHERE id=$1', [batchId]);
  if (!b) return;
  await publish(jobId, 'batch.progress', { batch_id: batchId, done: b.done, failed: b.failed, total: b.total });
  if (b.done + b.failed >= b.total && b.status === 'running') {
    await systemPool.query(`UPDATE public.upload_batches SET status='done', finished_at=now() WHERE id=$1`, [batchId]);
    await publish(jobId, 'batch.done', { batch_id: batchId });
  }
}

/** Apakah batch boleh lanjut? Kalau tidak, kembalikan alasan jeda. */
async function gate(batchId: string): Promise<string | null> {
  const b = await one<{ status: string; pause_reason: string | null }>(
    'SELECT status,pause_reason FROM public.upload_batches WHERE id=$1', [batchId]);
  // Batch sudah dihapus (lowongan atau kandidatnya dibuang saat masih antre).
  // Bedakan dari "dijeda": menunda job ini hanya akan mengirim ulang selamanya.
  if (!b) return 'batch-hilang';
  if (b.status === 'cancelled' || b.status === 'done') return 'batch-selesai';
  if (b.status === 'paused') return b.pause_reason ?? 'Batch dijeda.';
  const limit = Number(await getSetting('budget_limit', config.BUDGET_LIMIT_USD));
  const cost = await batchCost(batchId);
  if (cost >= limit) {
    await pauseBatch(batchId, `Batas biaya AI tercapai ($${cost.toFixed(3)} dari $${limit}). Hasil yang sudah selesai aman.`);
    return 'Batas biaya AI tercapai.';
  }
  const disk = await diskUsage();
  if (disk.used_pct >= disk.block) {
    await pauseBatch(batchId, 'Penyimpanan sementara penuh.');
    return 'Penyimpanan sementara penuh.';
  }
  return null;
}

async function processOne(data: ExtractJob): Promise<'done' | 'defer' | 'skip'> {
  const { candidate_id, batch_id, job_id } = data;

  const blocked = await gate(batch_id);
  // Batch hilang atau sudah selesai: tidak ada yang perlu dikerjakan lagi.
  // Kalau ini dianggap "defer", job akan dikirim ulang tiap 15 detik selamanya
  // dan menyumbat antrean CV yang benar-benar menunggu.
  if (blocked === 'batch-selesai' || blocked === 'batch-hilang') return 'skip';
  if (blocked) return 'defer';

  const cand = await one<{ id: string; job_id: string; source_filename: string; process_status: string }>(
    'SELECT id,job_id,source_filename,process_status FROM public.candidates WHERE id=$1', [candidate_id]);
  if (!cand) return 'skip';
  if (cand.process_status === 'done') return 'skip';

  const temp = await one<TempRow>(
    'SELECT id,path,mime,size_bytes FROM public.temp_files WHERE candidate_id=$1', [candidate_id]);
  if (!temp) {
    // File sudah dihapus (TTL/cleanup): jujur, tidak bisa diekstrak ulang
    // karena CV memang tidak disimpan.
    await markFailed(candidate_id, 'File sementara sudah kedaluwarsa. Upload ulang diperlukan.',
      batch_id, job_id, cand.source_filename);
    return 'skip';
  }

  const batch = await one<{ scan_ai_enabled: boolean; mode: string }>(
    'SELECT scan_ai_enabled,mode FROM public.upload_batches WHERE id=$1', [batch_id]);
  const job = await one<{ experience_config: ExperienceConfig }>(
    'SELECT experience_config FROM public.jobs WHERE id=$1', [job_id]);

  await systemPool.query(`UPDATE public.candidates SET process_status='processing' WHERE id=$1`, [candidate_id]);

  // `settled` = kandidat sudah punya hasil PERMANEN (berhasil atau Gagal Baca).
  // Kalau masih false (error sesaat: timeout/rate limit AI), file sementara
  // JANGAN dihapus supaya retry pg-boss bisa memproses ulang CV yang sama.
  let settled = false;
  try {
    const [customs, crit, aliases] = await Promise.all([
      customFields(job_id), activeRules(job_id), aliasesOf(job_id),
    ]);

    const pipe = await runPipeline({
      file: temp.path,
      mime: temp.mime,
      customs,
      experienceConfig: job?.experience_config ?? undefined,
      // Mode dari layar Upload. Dulu nilai ini cuma disimpan dan tidak pernah
      // dipakai, jadi Hemat/Seimbang/Akurat berjalan identik.
      mode: (batch?.mode as BatchMode | undefined) ?? 'seimbang',
      scanAiEnabled: batch?.scan_ai_enabled ?? true,
    });

    // Catat pemakaian AI walau gagal (biaya tetap terjadi).
    await saveUsages(batch_id, candidate_id, pipe.usages, 1).catch(() => {});

    if (!pipe.ok || !pipe.result) {
      // Simpan penyebab teknisnya: pesan ramah menyembunyikan sebab, dan berkas
      // sementara dihapus setelah ini sehingga tidak bisa diperiksa ulang.
      // `fail_kind` membedakan CV yang bermasalah dari penyedia AI yang menolak
      // (403/429) — yang kedua tidak perlu unggah ulang, cukup dicoba lagi.
      const sistem = pipe.fail_kind === 'sistem';
      const ui = sistem ? (pipe.fail_reason ?? 'Layanan AI sedang menolak permintaan.') : failReasonUI(pipe.fail_reason);
      const detail = pipe.fail_detail ?? pipe.fail_reason ?? 'Tidak ada keterangan dari pipeline.';
      console.warn(`[worker] gagal baca ${cand.source_filename} (${sistem ? 'sistem' : 'berkas'}): ${detail.slice(0, 300)}`);
      await systemPool.query(
        `UPDATE public.candidates SET process_status='failed', read_status='failed',
           read_route=$2, fail_reason=$3, fail_detail=$4, processed_at=now() WHERE id=$1`,
        [candidate_id, pipe.read.route, ui, detail.slice(0, 800)],
      );
      const b = await one<{ done: number; failed: number; total: number }>(
        'SELECT done,failed,total FROM public.upload_batches WHERE id=$1', [batch_id]);
      await systemPool.query('UPDATE public.upload_batches SET done=done+1, failed=failed+1 WHERE id=$1', [batch_id]);
      await publish(job_id, 'candidate.failed', {
        id: candidate_id, source_filename: cand.source_filename, fail_reason: ui,
      });
      await publish(job_id, 'batch.progress', {
        batch_id, done: (b?.done ?? 0) + 1, failed: (b?.failed ?? 0) + 1, total: b?.total ?? 0,
      });
      await batchProgress(batch_id, job_id);
      settled = true;
      return 'done';
    }

    const ex = pipe.result;
    // Relasi keahlian yang tidak dikenal tabel statis ditanyakan ke AI di sini,
    // SEKALI per pasangan (jawaban disimpan di public.skill_relasi). AI gagal
    // tidak boleh menggagalkan apa pun: relasi kosong = perilaku lama.
    const syarat = crit ? syaratSkill(crit.rules).map((x) => canon(x, aliases)) : [];
    const relasi = crit && syarat.length > 0
      ? await relasiUntuk(
          systemPool,
          syarat,
          (ex.data.skills ?? []).map((x) => canon(x, aliases)),
          { izinkanAI: true },
        ).catch(() => ({ peta: {}, usage: null as AIUsage | null }))
      : { peta: {}, usage: null as AIUsage | null };
    if (relasi.usage) await saveUsages(batch_id, candidate_id, [relasi.usage], 1).catch(() => {});
    const ctx = { aliases, flags: flagsForEval(ex.data, ex.flags), relasi: relasi.peta };
    const ev = crit
      ? evaluate(ex.data, ex.derived, crit.rules, ctx)
      : evaluate(ex.data, ex.derived, [], ctx);
    const summary = ringkasAlasan(ev);
    const name = ex.data.nama ?? null;

    // Semua penulisan hasil dalam SATU transaksi owner.
    const c = await systemPool.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO public.extractions(candidate_id,data,derived,evidence,flags,source,confidence,model,prompt_version)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [candidate_id, JSON.stringify(ex.data), JSON.stringify(ex.derived), JSON.stringify(ex.evidence),
          JSON.stringify(ex.flags), ex.source, ex.confidence, ex.model, ex.prompt_version],
      );
      const evRow = crit
        ? await c.query(
          `INSERT INTO public.evaluations(candidate_id,criteria_set_id,status,score,summary)
           VALUES($1,$2,$3,$4,$5) RETURNING id`,
          [candidate_id, crit.setId, ev.status, ev.score, summary])
        : null;
      if (evRow) {
        for (const d of ev.details) {
          await c.query(
            'INSERT INTO public.evaluation_details(evaluation_id,rule_id,field,result,note) VALUES($1,$2,$3,$4,$5)',
            [evRow.rows[0].id, d.rule_id, d.field, d.result, d.note],
          );
        }
      }
      await c.query(
        `UPDATE public.candidates SET name=COALESCE($2,name), process_status='done',
           read_route=$3, read_status='ok', final_status=$4, score=$5, summary=$6,
           criteria_set_id=$7, processed_at=now() WHERE id=$1`,
        [candidate_id, name, pipe.read.route, ev.status, ev.score, summary, crit?.setId ?? null],
      );
      await c.query('UPDATE public.upload_batches SET done=done+1 WHERE id=$1', [batch_id]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }

    await publish(job_id, 'candidate.done', {
      id: candidate_id, nama: name, final_status: ev.status, score: ev.score,
      alasan_singkat: summary, source_filename: cand.source_filename,
    });
    await batchProgress(batch_id, job_id);
    const disk = await diskUsage();
    if (disk.used_pct >= disk.warn) await publish(job_id, 'disk.warning', { used_pct: disk.used_pct });
    settled = true;
    return 'done';
  } catch (e) {
    // Error sesaat (timeout AI, rate limit) -> biarkan pg-boss retry dengan
    // exponential backoff. Jangan tandai Gagal Baca permanen di sini.
    console.error('[worker] error kandidat', (e as Error).message.slice(0, 200));
    await systemPool.query(`UPDATE public.candidates SET process_status='queued' WHERE id=$1`, [candidate_id]);
    throw e;
  } finally {
    // CV TIDAK DISIMPAN. Hapus segera setelah selesai / gagal permanen.
    if (settled) {
      try { await fs.unlink(temp.path); } catch { /* sudah hilang */ }
      await systemPool.query('DELETE FROM public.temp_files WHERE id=$1', [temp.id]).catch(() => {});
    }
  }
}

async function main(): Promise<void> {
  console.log(`[worker] Seleksiin mulai. TZ=${config.TZ} concurrency=${config.CONCURRENCY}`);
  await startBoss();
  // Sapu file sementara yang tidak punya job aktif saat start (techstack §4).
  const sweep = await cleanupTemp(true);
  console.log(`[worker] sapu awal: ${sweep.deleted} file sementara dihapus`);

  await boss.work<ExtractJob>(QUEUE.EXTRACT, { localConcurrency: config.CONCURRENCY, pollingIntervalSeconds: 2 },
    async (jobs: Job<ExtractJob>[]) => {
      for (const job of jobs) {
        try {
          const r = await processOne(job.data);
          if (r === 'defer') {
            // Dijeda / kuota habis: tunda 15 detik, JANGAN habiskan retry.
            // pg-boss v12: job sudah di-fetch, jadi kirim ulang dengan
            // singletonKey yang sama lalu selesaikan job ini.
            await boss.send(QUEUE.EXTRACT, job.data, {
              singletonKey: `cand:${job.data.candidate_id}`,
              startAfter: 15,
            });
            await systemPool.query(`UPDATE public.candidates SET process_status='queued' WHERE id=$1`, [job.data.candidate_id]);
          }
        } catch (e) {
          // Handler tidak throw supaya SATU CV gagal tidak menggagalkan batch
          // job lain; pg-boss mencatat error dan retry sesuai queue config.
          console.error('[worker] job gagal (akan diulang):', (e as Error).message.slice(0, 160));
          throw e;
        }
      }
    });

  await boss.work(QUEUE.CLEANUP, { localConcurrency: 1 }, async () => {
    const r = await cleanupTemp(false);
    console.log(`[worker] cleanup: ${r.deleted} file (${r.bytes} byte)`);
    return r;
  });

  await boss.work(QUEUE.RETENTION, { localConcurrency: 1 }, async () => {
    const r = await runRetention();
    console.log(`[worker] retensi: ${r.anonim} kandidat dianonimkan`);
    return r;
  });

  const shutdown = async () => {
    console.log('[worker] berhenti ...');
    await stopBoss();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[worker] SIAP, menunggu antrean extract-cv');
}

main().catch((e) => { console.error('[worker] FATAL', e); process.exit(1); });
