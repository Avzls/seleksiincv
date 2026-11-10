import type { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { config } from '../../../../scripts/env.ts';
import { h, param, apiError, ownJob, activeCriteria, pageArgs, encodeCursor, deriveUlang } from './helpers.ts';
import { auditTx } from '../auth.ts';
import { withUser } from '../db.ts';
import { boss, QUEUE, publish, type ExtractJob } from '../queue.ts';
import { diskUsage } from '../system.ts';
import { batasiLaju } from '../rate-limit.ts';
import { mimeFromName, ALLOWED_EXT } from '../reader.ts';
import { decryptContact, formatID, contentHash, plusHours } from '@seleksiin/shared';
import {
  buildJobWorkbook,
  parseJobWorkbook,
  downloadName,
  STATUS_LABEL,
  type ExportRow,
} from '../excel.ts';

/**
 * Kandidat, review manual, dan export (api.md §7).
 *
 * Dua jaminan yang dipegang ketat:
 *  - Kontak terenkripsi HANYA didekripsi di GET /candidates/:id (panel samping).
 *  - Tidak ada endpoint untuk mengunduh/melihat CV asli. Yang tampil cuma
 *    nama file asli, supaya HRD bisa mencarinya di komputernya sendiri.
 *  - Hasil screening diekspor ke .xlsx (default) atau .csv dibuat on-demand di
 *    MEMORI (bukan disk), langsung dihapus setelah diunduh. Kalau server
 *    restart, export hilang — itu memang disengaja.
 */

interface ExportEntry {
  body: string | Buffer;
  filename: string;
  content_type: string;
  owner_id: string;
  at: number;
}
const exports = new Map<string, ExportEntry>();
const EXPORT_TTL_MS = 10 * 60 * 1000;

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}

function sweepExports(): void {
  const now = Date.now();
  for (const [k, v] of exports) if (now - v.at > EXPORT_TTL_MS) exports.delete(k);
}

const overrideBody = z.object({
  new_status: z.enum(['lulus', 'tidak_lulus', 'review']),
  reason: z.string().trim().min(3).max(500),
});

/** Berkas untuk "baca ulang" CV yang file sementaranya sudah disapu. */
const uploadSatu = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_FILE_MB * 1024 * 1024, files: 1 },
});

export function mountCandidates(api: Router): void {
  // Batas per pengguna untuk endpoint yang memakan sumber daya: membaca ulang
  // CV, menyusun ekspor Excel, dan impor Excel. Longgar untuk pemakaian normal.
  const batasBacaUlang = batasiLaju({
    nama: 'baca-ulang', windowMs: 10 * 60 * 1000, max: 300,
    kunci: (req) => req.user?.id,
    pesan: 'Terlalu banyak permintaan baca ulang. Tunggu sebentar.',
  });
  const batasEkspor = batasiLaju({
    nama: 'ekspor', windowMs: 10 * 60 * 1000, max: 60,
    kunci: (req) => req.user?.id,
    pesan: 'Terlalu banyak ekspor dalam waktu singkat. Coba lagi sebentar lagi.',
  });
  const batasImpor = batasiLaju({
    nama: 'impor', windowMs: 10 * 60 * 1000, max: 30,
    kunci: (req) => req.user?.id,
    pesan: 'Terlalu banyak impor dalam waktu singkat. Coba lagi sebentar lagi.',
  });

  // ------------------------------------------------------------ DAFTAR
  api.get('/jobs/:id/candidates', h(async (req, _res, _user, c) => {
    const j = await ownJob(c, req.params.id);
    const { limit, cursor } = pageArgs(req);
    const params: any[] = [j.id];
    let where = 'WHERE job_id=$1';
    const add = (col: string, val: unknown) => { params.push(val); return ` AND ${col}=$${params.length}`; };
    if (req.query.final_status) where += add('final_status', req.query.final_status);
    if (req.query.read_status) where += add('read_status', req.query.read_status);
    if (req.query.batch_id) where += add('batch_id', req.query.batch_id);
    if (req.query.q) { params.push(`%${req.query.q}%`); where += ` AND (name ILIKE $${params.length} OR source_filename ILIKE $${params.length})`; }
    if (cursor) { params.push(cursor.ts, cursor.id); where += ` AND (created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`; }

    const sort = String(req.query.sort ?? 'waktu');
    const order = sort === 'nama' ? 'name ASC NULLS LAST, created_at DESC, id DESC'
      : sort === 'skor' ? 'score DESC, created_at DESC, id DESC'
        : 'created_at DESC, id DESC';
    params.push(limit + 1);
    const r = await c.query(
      `SELECT id,source_filename,name,process_status,read_route,read_status,fail_reason,
              final_status,score,summary,created_at,processed_at
       FROM public.candidates ${where} ORDER BY ${order} LIMIT $${params.length}`, params);
    const items = r.rows.slice(0, limit).map((x: any) => ({
      ...x, created_at_id: formatID(x.created_at), processed_at_id: x.processed_at ? formatID(x.processed_at) : null,
    }));
    const next = r.rows.length > limit ? r.rows[limit - 1] : null;
    return {
      items,
      nextCursor: next ? encodeCursor({ created_at: next.created_at, id: next.id }) : null,
    };
  }));

  // ------------------------------------------------------------ DETAIL
  api.get('/candidates/:id', h(async (req, _res, _user, c) => {
    const r = await c.query('SELECT * FROM public.candidates WHERE id=$1', [req.params.id]);
    const cand = r.rows[0];
    if (!cand) throw apiError('NOT_FOUND', 'Kandidat tidak ditemukan.');
    const job = await ownJob(c, cand.job_id);

    const ex = await c.query(
      `SELECT data,derived,evidence,flags,source,confidence,model,prompt_version,created_at
       FROM public.extractions WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1`, [cand.id]);
    const ev = await c.query(
      `SELECT id,criteria_set_id,status,score,summary,evaluated_at
       FROM public.evaluations WHERE candidate_id=$1 ORDER BY evaluated_at DESC LIMIT 1`, [cand.id]);
    const details = ev.rows[0]
      ? (await c.query(
        'SELECT field,result,note FROM public.evaluation_details WHERE evaluation_id=$1 ORDER BY field',
        [ev.rows[0].id])).rows
      : [];
    const reviews = await c.query(
      `SELECT mr.old_status,mr.new_status,mr.reason,mr.at,u.name AS oleh
       FROM public.manual_reviews mr JOIN public.users u ON u.id=mr.user_id
       WHERE mr.candidate_id=$1 ORDER BY mr.at DESC`, [cand.id]);
    const crit = ev.rows[0]
      ? await c.query('SELECT version FROM public.criteria_sets WHERE id=$1', [ev.rows[0].criteria_set_id])
      : null;

    return {
      ...cand,
      created_at_id: formatID(cand.created_at),
      // Satu-satunya tempat kontak didekripsi.
      kontak: decryptContact(cand.contact_enc, config.CONTACT_KEY),
      contact_enc: undefined,
      ekstraksi: ex.rows[0]
        // `derived` dihitung ulang dari data + konfigurasi pengalaman lowongan
        // yang berlaku sekarang, supaya "Pengalaman X bulan" di kartu Nilai
        // turunan selalu cocok dengan keputusan yang ditampilkan.
        ? { ...ex.rows[0], derived: deriveUlang(job, ex.rows[0].data) }
        : null,
      evaluasi: ev.rows[0] ? { ...ev.rows[0], version: crit?.rows[0]?.version ?? null, details } : null,
      riwayat_review: reviews.rows.map((x: any) => ({ ...x, at_id: formatID(x.at) })),
      // Dipakai UI untuk menjelaskan kenapa bulan pengalaman bisa 0:
      // entri yang jenisnya tidak dicentang tidak ikut dihitung.
      experience_config: job.experience_config ?? null,
      catatan_privasi: 'CV asli tidak disimpan dan tidak bisa ditampilkan. Cari file dengan nama di atas di komputer Anda.',
    };
  }));

  // ------------------------------------------------------------ OVERRIDE
  api.post('/candidates/bulk-override', h(async (req, _res, user, c) => {
    const b = z.object({
      ids: z.array(z.string().uuid()).min(1).max(500),
      new_status: z.enum(['lulus', 'tidak_lulus', 'review']),
      reason: z.string().trim().min(3).max(500),
    }).parse(req.body);
    let n = 0;
    for (const id of b.ids) {
      const r = await c.query('SELECT job_id,final_status FROM public.candidates WHERE id=$1', [id]);
      if (!r.rows[0]) continue;                 // RLS: milik orang lain = 0 baris
      await c.query('UPDATE public.candidates SET final_status=$2 WHERE id=$1', [id, b.new_status]);
      await c.query(
        'INSERT INTO public.manual_reviews(candidate_id,user_id,old_status,new_status,reason) VALUES($1,$2,$3,$4,$5)',
        [id, user.id, r.rows[0].final_status, b.new_status, b.reason]);
      n++;
    }
    await auditTx(c, user.id, 'candidate.bulk_override', 'candidate', null, { count: n, new_status: b.new_status });
    return { diubah: n };
  }));

  api.post('/candidates/:id/override', h(async (req, _res, user, c) => {
    const b = overrideBody.parse(req.body);
    const r = await c.query('SELECT job_id,final_status FROM public.candidates WHERE id=$1', [req.params.id]);
    if (!r.rows[0]) throw apiError('NOT_FOUND', 'Kandidat tidak ditemukan.');
    await ownJob(c, r.rows[0].job_id);
    await c.query('UPDATE public.candidates SET final_status=$2 WHERE id=$1', [req.params.id, b.new_status]);
    await c.query(
      'INSERT INTO public.manual_reviews(candidate_id,user_id,old_status,new_status,reason) VALUES($1,$2,$3,$4,$5)',
      [req.params.id, user.id, r.rows[0].final_status, b.new_status, b.reason]);
    await auditTx(c, user.id, 'candidate.override', 'candidate', req.params.id,
      { old: r.rows[0].final_status, new: b.new_status });
    return { id: req.params.id, old_status: r.rows[0].final_status, new_status: b.new_status };
  }));

  // -------------------------------------------------- BACA ULANG & HAPUS
  /**
   * Baca ulang SATU CV (rescan). CV asli tidak disimpan, hanya tersedia
   * sebagai file sementara selama `TTL_TEMP_HOURS`. Bila file sudah disapu
   * pembersih, permintaan ini jujur menolak — bukan memproses ulang data lama
   * yang sebenarnya tidak dibaca lagi.
   *
   * Hasil lama dibuang, lalu CV diantrekan ke batch baru berisi satu kandidat:
   * batch lama sudah "done" dan worker menolak memproses batch yang selesai.
   */
  api.post('/candidates/:id/retry', batasBacaUlang, uploadSatu.single('file'), h(async (req, _res, user, c) => {
    const r = await c.query(
      'SELECT id,job_id,batch_id,process_status FROM public.candidates WHERE id=$1',
      [req.params.id],
    );
    const cand = r.rows[0];
    if (!cand) throw apiError('NOT_FOUND', 'Kandidat tidak ditemukan.');
    await ownJob(c, cand.job_id);
    if (cand.process_status === 'processing') {
      throw apiError('CONFLICT', 'CV ini sedang diproses. Tunggu sampai selesai.');
    }
    const f = (req as any).file as Express.Multer.File | undefined;

    // File sementara yang masih berlaku bisa dipakai langsung; kalau sudah
    // disapu pembersih, pemanggil harus mengirim ulang berkasnya.
    const temp = await c.query(
      `SELECT path FROM public.temp_files
       WHERE candidate_id=$1 AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`, [cand.id]);
    let berkas = temp.rows[0]?.path as string | undefined;
    let ada = false;
    if (berkas) ada = await fs.stat(berkas).then(() => true).catch(() => false);

    if (!ada) {
      if (!f) {
        throw apiError('CONFLICT',
          'File sementara CV ini sudah dihapus setelah dibaca, jadi berkasnya perlu dikirim ulang untuk dibaca ulang.');
      }
      const ext = path.extname(f.originalname).toLowerCase();
      if (!ALLOWED_EXT.includes(ext)) {
        throw apiError('VALIDATION', `Jenis file tidak didukung (${ext || 'tanpa ekstensi'}). Pakai PDF, DOCX, JPG, atau PNG.`);
      }
      if (f.size > config.MAX_FILE_MB * 1024 * 1024) {
        throw apiError('VALIDATION', `Ukuran melebihi ${config.MAX_FILE_MB} MB.`);
      }
      const disk = await diskUsage();
      if (disk.used_pct >= disk.block) {
        throw apiError('DISK_FULL', 'Penyimpanan sementara penuh. Coba lagi setelah pembersihan otomatis.');
      }
      const lama2 = await c.query('SELECT path FROM public.temp_files WHERE candidate_id=$1', [cand.id]);
      await c.query('DELETE FROM public.temp_files WHERE candidate_id=$1', [cand.id]);
      for (const x of lama2.rows as Array<{ path: string }>) await fs.unlink(x.path).catch(() => {});

      await fs.mkdir(config.TEMP_DIR, { recursive: true });
      berkas = path.join(config.TEMP_DIR, `${randomUUID()}${ext}`);
      await fs.writeFile(berkas, f.buffer, { mode: 0o600 });
      await c.query(
        `INSERT INTO public.temp_files(candidate_id,path,size_bytes,mime,expires_at)
         VALUES($1,$2,$3,$4,$5)`,
        [cand.id, berkas, f.size, mimeFromName(f.originalname), plusHours(config.TTL_TEMP_HOURS)],
      );
      // Berkas pengganti boleh berbeda (mis. CV diperbaiki), jadi hash ikut
      // diperbarui supaya unggahan berikutnya tidak dianggap duplikat.
      await c.query('UPDATE public.candidates SET content_hash=$2 WHERE id=$1',
        [cand.id, contentHash(f.buffer)]);
    }

    const lama = (await c.query(
      'SELECT mode,scan_ai_enabled,consent_at FROM public.upload_batches WHERE id=$1',
      [cand.batch_id],
    )).rows[0];

    const nb = await c.query(
      `INSERT INTO public.upload_batches(job_id,mode,scan_ai_enabled,status,total,consent_at,started_at)
       VALUES($1,$2,$3,'running',1,$4,now()) RETURNING id`,
      [cand.job_id, lama?.mode ?? 'seimbang', lama?.scan_ai_enabled ?? true, lama?.consent_at ?? new Date()],
    );
    const batchId: string = nb.rows[0].id;

    // Hasil lama dibuang supaya tidak ada dua kebenaran untuk CV yang sama.
    await c.query('DELETE FROM public.extractions WHERE candidate_id=$1', [cand.id]);
    await c.query('DELETE FROM public.evaluations WHERE candidate_id=$1', [cand.id]);
    await c.query(
      `UPDATE public.candidates SET batch_id=$2, process_status='queued', read_route=NULL,
         read_status=NULL, fail_reason=NULL, final_status=NULL, score=0, summary=NULL,
         criteria_set_id=NULL, processed_at=NULL
       WHERE id=$1`, [cand.id, batchId],
    );

    const payload: ExtractJob = {
      candidate_id: cand.id, batch_id: batchId, job_id: cand.job_id, owner_id: user.id,
    };
    const queuedId = await boss.send(QUEUE.EXTRACT, payload, { singletonKey: `cand:${cand.id}` });
    if (!queuedId) {
      throw apiError('CONFLICT', 'Antrean sedang menolak pekerjaan baru. Coba lagi beberapa saat.');
    }
    await publish(cand.job_id, 'batch.progress', { batch_id: batchId, done: 0, failed: 0, total: 1 });
    await auditTx(c, user.id, 'candidate.retry', 'candidate', cand.id, { batch_id: batchId });
    return { id: cand.id, batch_id: batchId, queued: true };
  }));

  /**
   * Hapus kandidat beserta hasil bacanya. File sementara ikut dihapus, dan
   * hitungan batch dikurangi supaya progres tidak terlihat lebih besar dari
   * isinya. Riwayat review manual ikut terhapus karena terikat kandidat.
   */
  api.delete('/candidates/:id', h(async (req, _res, user, c) => {
    const r = await c.query(
      'SELECT id,job_id,batch_id,source_filename,process_status FROM public.candidates WHERE id=$1',
      [req.params.id],
    );
    const cand = r.rows[0];
    if (!cand) throw apiError('NOT_FOUND', 'Kandidat tidak ditemukan.');
    await ownJob(c, cand.job_id);

    const files = await c.query('SELECT path FROM public.temp_files WHERE candidate_id=$1', [cand.id]);
    await c.query('DELETE FROM public.candidates WHERE id=$1', [cand.id]);
    for (const f of files.rows as Array<{ path: string }>) {
      await fs.unlink(f.path).catch(() => {});
    }

    const sudahSelesai = cand.process_status === 'done' || cand.process_status === 'failed';
    await c.query(
      `UPDATE public.upload_batches SET
         total=GREATEST(0,total-1),
         done=GREATEST(0,done-$2),
         failed=GREATEST(0,failed-$3)
       WHERE id=$1`,
      [cand.batch_id, sudahSelesai ? 1 : 0, cand.process_status === 'failed' ? 1 : 0],
    );
    const b = await c.query('SELECT done,failed,total FROM public.upload_batches WHERE id=$1', [cand.batch_id]);
    if (b.rows[0]) {
      await publish(cand.job_id, 'batch.progress', {
        batch_id: cand.batch_id, done: b.rows[0].done, failed: b.rows[0].failed, total: b.rows[0].total,
      });
    }
    await auditTx(c, user.id, 'candidate.delete', 'candidate', cand.id,
      { filename: cand.source_filename, batch_id: cand.batch_id });
    return { id: cand.id, dihapus: true };
  }));

  /** Hapus beberapa kandidat sekaligus (maks 500). Yang bukan milik HRD
   *  dilewati tanpa membocorkan keberadaannya. */
  api.post('/candidates/bulk-delete', h(async (req, _res, user, c) => {
    const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
    let dihapus = 0;
    for (const id of b.ids) {
      const r = await c.query(
        'SELECT id,job_id,batch_id,source_filename,process_status FROM public.candidates WHERE id=$1', [id]);
      const cand = r.rows[0];
      if (!cand) continue;                        // RLS: milik orang lain = 0 baris
      const files = await c.query('SELECT path FROM public.temp_files WHERE candidate_id=$1', [cand.id]);
      await c.query('DELETE FROM public.candidates WHERE id=$1', [cand.id]);
      for (const f of files.rows as Array<{ path: string }>) {
        await fs.unlink(f.path).catch(() => {});
      }
      const sudahSelesai = cand.process_status === 'done' || cand.process_status === 'failed';
      await c.query(
        `UPDATE public.upload_batches SET
           total=GREATEST(0,total-1), done=GREATEST(0,done-$2), failed=GREATEST(0,failed-$3)
         WHERE id=$1`,
        [cand.batch_id, sudahSelesai ? 1 : 0, cand.process_status === 'failed' ? 1 : 0],
      );
      dihapus++;
    }
    await auditTx(c, user.id, 'candidate.bulk_delete', 'candidate', null, { count: dihapus });
    return { dihapus };
  }));

  // ------------------------------------------------------------ REVIEW QUEUE
  api.get('/jobs/:id/review-queue', h(async (req, _res, _user, c) => {
    const j = await ownJob(c, req.params.id);
    const { limit, cursor } = pageArgs(req);
    const params: any[] = [j.id];
    let where = `WHERE cd.job_id=$1 AND cd.final_status='review'`;
    if (cursor) { params.push(cursor.ts, cursor.id); where += ` AND (cd.created_at, cd.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`; }
    params.push(limit + 1);
    const r = await c.query(
      `SELECT cd.id,cd.name,cd.source_filename,cd.score,cd.summary,cd.created_at,
              e.data,e.derived,e.evidence,e.flags
       FROM public.candidates cd
       LEFT JOIN LATERAL (
         SELECT data,derived,evidence,flags FROM public.extractions
         WHERE candidate_id=cd.id ORDER BY created_at DESC LIMIT 1
       ) e ON true
       ${where} ORDER BY cd.score DESC, cd.created_at ASC, cd.id ASC LIMIT $${params.length}`, params);
    const rows = r.rows.slice(0, limit);
    const sisa = await c.query(
      `SELECT count(*)::int AS n FROM public.candidates WHERE job_id=$1 AND final_status='review'`, [j.id]);
    return {
      items: rows.map((x: any) => ({
        ...x, derived: deriveUlang(j, x.data), created_at_id: formatID(x.created_at),
      })),
      sisa: sisa.rows[0].n,
      nextCursor: r.rows.length > limit
        ? encodeCursor({ created_at: r.rows[limit - 1].created_at, id: r.rows[limit - 1].id }) : null,
    };
  }));

  // ------------------------------------------------------- EKSPOR Excel / CSV
  /**
   * Berkas hasil screening untuk HRD. Default .xlsx yang siap dirapikan:
   * kolom Status berupa dropdown berwarna, autofilter, baris kepala dibekukan,
   * plus sheet Ringkasan dan Petunjuk — dan berkas itu bisa diunggah balik.
   * `format:'csv'` tetap ada untuk pemakaian skrip/pihak ketiga.
   */
  api.post('/jobs/:id/exports', batasEkspor, h(async (req, _res, user, c) => {
    const j = await ownJob(c, req.params.id);
    const filter = z.object({
      format: z.enum(['xlsx', 'csv']).default('xlsx'),
      final_status: z.string().optional(),
      batch_id: z.string().uuid().optional(),
      q: z.string().optional(),
    }).parse(req.body ?? {});
    const params: any[] = [j.id];
    let where = 'WHERE cd.job_id=$1';
    if (filter.final_status) { params.push(filter.final_status); where += ` AND cd.final_status=$${params.length}`; }
    if (filter.batch_id) { params.push(filter.batch_id); where += ` AND cd.batch_id=$${params.length}`; }
    if (filter.q) { params.push(`%${filter.q}%`); where += ` AND (cd.name ILIKE $${params.length} OR cd.source_filename ILIKE $${params.length})`; }
    const r = await c.query(
      `SELECT cd.id,cd.source_filename,cd.name,cd.final_status,cd.score,cd.read_status,
              cd.fail_reason,cd.summary,cd.created_at,cd.processed_at,
              ev.criteria_version, det.items
       FROM public.candidates cd
       LEFT JOIN LATERAL (
         SELECT evx.id, cs.version AS criteria_version
         FROM public.evaluations evx
         LEFT JOIN public.criteria_sets cs ON cs.id = evx.criteria_set_id
         WHERE evx.candidate_id = cd.id ORDER BY evx.evaluated_at DESC LIMIT 1
       ) ev ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('field', d.field, 'result', d.result, 'note', d.note)
                         ORDER BY d.field) AS items
         FROM public.evaluation_details d WHERE d.evaluation_id = ev.id
       ) det ON true
       ${where} ORDER BY cd.created_at DESC, cd.id DESC`, params);

    sweepExports();
    const id = randomUUID();
    if (filter.format === 'xlsx') {
      const crit = await activeCriteria(c, j.id);
      const rows: ExportRow[] = r.rows.map((x: any) => ({
        id: x.id,
        name: x.name,
        source_filename: x.source_filename,
        final_status: x.final_status,
        score: x.score == null ? null : Number(x.score),
        read_status: x.read_status,
        fail_reason: x.fail_reason,
        summary: x.summary,
        created_at: x.created_at,
        processed_at: x.processed_at,
        criteria_version: x.criteria_version,
        details: Array.isArray(x.items) ? x.items : null,
      }));
      const cakupan = [
        filter.final_status ? `Status ${STATUS_LABEL[filter.final_status] ?? filter.final_status}` : '',
        filter.q ? `Pencarian "${filter.q}"` : '',
        filter.batch_id ? 'Satu batch unggahan' : '',
      ].filter(Boolean).join(' · ') || 'Semua kandidat di lowongan ini';
      exports.set(id, {
        body: await buildJobWorkbook(rows, {
          jobTitle: j.title,
          criteriaCount: crit?.rules.length ?? 0,
          version: crit?.set.version ?? rows.find((x) => x.criteria_version)?.criteria_version ?? null,
          exportedBy: user.name || user.email,
          filterNote: cakupan,
        }),
        filename: downloadName(j.title, 'xlsx'),
        content_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        owner_id: user.id,
        at: Date.now(),
      });
    } else {
      const head = ['Nama', 'File Asli', 'Status', 'Skor', 'Status Baca', 'Alasan Gagal', 'Ringkasan', 'Waktu (WIB)'];
      const lines = [head.map(csvCell).join(',')];
      for (const x of r.rows) {
        lines.push([
          x.name, x.source_filename, x.final_status, x.score, x.read_status,
          x.fail_reason, x.summary, formatID(x.created_at),
        ].map(csvCell).join(','));
      }
      exports.set(id, {
        body: '\uFEFF' + lines.join('\r\n'),   // BOM: Excel Windows baca UTF-8
        filename: `seleksiin-${j.id.slice(0, 8)}-${Date.now()}.csv`,
        content_type: 'text/csv; charset=utf-8',
        owner_id: user.id,
        at: Date.now(),
      });
    }
    await auditTx(c, user.id, 'export.create', 'job', j.id, { rows: r.rowCount, format: filter.format, filter });
    return { id, rows: r.rowCount, format: filter.format, download_url: `/api/v1/exports/${id}/download` };
  }));

  // Handler manual (bukan JSON): unduh lalu HAPUS dari memori.
  api.get('/exports/:id/download', async (req: Request, res: Response) => {
    const entry = exports.get(param(req, 'id'));
    if (!entry || entry.owner_id !== req.user!.id) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Export tidak ditemukan atau sudah kedaluwarsa.' } });
      return;
    }
    exports.delete(param(req, 'id'));        // dihapus, tidak disimpan di server
    res.setHeader('Content-Type', entry.content_type);
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(entry.body);
  });

  // ------------------------------------------- IMPOR BALIK (Excel -> status)
  /**
   * Menerapkan perubahan status dari berkas Excel hasil ekspor. Yang dibaca
   * hanya ID Kandidat, Status, dan Catatan HRD; baris yang statusnya sama
   * dengan yang ada di aplikasi dilewati. Tiap perubahan tercatat sebagai
   * review manual, jadi muncul di riwayat kandidat dan audit log.
   * `dry_run=1` dipakai UI untuk menampilkan pratinjau dulu.
   */
  const uploadXlsx = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  });

  api.post('/jobs/:id/imports', batasImpor, uploadXlsx.single('file'), h(async (req, _res, user, c) => {
    const j = await ownJob(c, req.params.id);
    const file = (req as unknown as { file?: { buffer: Buffer; originalname?: string } }).file;
    if (!file) throw apiError('VALIDATION', 'Berkas Excel belum dipilih.');
    const dryRun = String((req.body as Record<string, unknown>)?.dry_run ?? '') === '1';

    let parsed: Awaited<ReturnType<typeof parseJobWorkbook>>;
    try {
      parsed = await parseJobWorkbook(file.buffer);
    } catch (e: any) {
      throw apiError('VALIDATION', e?.message ?? 'Berkas Excel tidak dapat dibaca.');
    }
    if (!parsed.rows.length) {
      throw apiError('VALIDATION', 'Tidak ada baris kandidat yang bisa dibaca. Pastikan kolom "Status" dan "ID Kandidat" masih ada.');
    }

    const ids = [...new Set(parsed.rows.map((x) => x.id))];
    const cur = await c.query(
      'SELECT id,name,final_status FROM public.candidates WHERE job_id=$1 AND id = ANY($2::uuid[])',
      [j.id, ids],
    );
    const ada = new Map<string, any>(cur.rows.map((x: any) => [x.id, x]));

    const changes: Array<{ id: string; nama: string; dari: string; ke: string; catatan: string | null }> = [];
    let sama = 0;
    let asing = 0;
    let tanpaStatus = 0;
    for (const row of parsed.rows) {
      const k = ada.get(row.id);
      if (!k) { asing++; continue; }
      if (!row.status) { tanpaStatus++; continue; }
      if (k.final_status === row.status) { sama++; continue; }
      changes.push({
        id: row.id,
        nama: k.name ?? row.nama ?? '(tanpa nama)',
        dari: k.final_status,
        ke: row.status,
        catatan: row.catatan,
      });
    }

    const ringkas = {
      total_baris: parsed.rows.length,
      berubah: changes.length,
      sama,
      asing,
      tanpa_status: tanpaStatus,
      issues: parsed.issues,
    };
    if (dryRun) {
      return {
        pratinjau: true,
        ...ringkas,
        changes: changes.slice(0, 100).map((x) => ({
          nama: x.nama,
          dari: STATUS_LABEL[x.dari] ?? x.dari,
          ke: STATUS_LABEL[x.ke] ?? x.ke,
          catatan: x.catatan,
        })),
      };
    }

    for (const x of changes) {
      const reason = (x.catatan && x.catatan.trim().length >= 3
        ? x.catatan.trim()
        : `Status diubah dari "${STATUS_LABEL[x.dari] ?? x.dari}" lewat ekspor Excel.`).slice(0, 500);
      await c.query('UPDATE public.candidates SET final_status=$2 WHERE id=$1', [x.id, x.ke]);
      await c.query(
        `INSERT INTO public.manual_reviews(candidate_id,user_id,old_status,new_status,reason)
         VALUES($1,$2,$3,$4,$5)`,
        [x.id, user.id, x.dari, x.ke, reason],
      );
    }
    if (changes.length) {
      await auditTx(c, user.id, 'candidate.import', 'job', j.id, {
        berubah: changes.length,
        sama,
        asing,
        tanpa_status: tanpaStatus,
        berkas: (file.originalname ?? '').slice(0, 120),
      });
    }
    return { pratinjau: false, ...ringkas };
  }));
}
