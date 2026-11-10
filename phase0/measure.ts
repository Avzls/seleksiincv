/**
 * Fase 0 — Ukur akurasi pipeline pada golden dataset SINTETIS.
 *
 * Metrik (plan.md §5):
 *  - akurasi field kritis: umur, pendidikan, pengalaman, IPK
 *  - false negative: HRD "layak" tapi sistem "Tidak Lulus"
 *  - kesepakatan status (di luar Review)
 *  - review rate, Gagal Baca per tipe CV
 *
 * Label HRD dihitung dari ground truth memakai evaluator KODE yang sama
 * dengan produksi (bukan opini AI), supaya perbandingan adil.
 *
 * Usage: tsx phase0/measure.ts [--limit N] [--concurrency 3] [--out results.json]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../scripts/env.ts';
import { runPipeline } from '../apps/api/src/pipeline.ts';
import { PROMPT_VERSION } from '../apps/api/src/ai.ts';
import { mimeFromName } from '../apps/api/src/reader.ts';
import {
  derive, evaluate, normalize, canon, EDU_ORDER, type Extraction, type Rule, type ExperienceConfig,
} from '@seleksiin/shared';

const ROOT = config.ROOT;
const DIR = path.join(ROOT, 'phase0/dataset');
const args = process.argv.slice(2);
const arg = (k: string, d: string) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const LIMIT = Number(arg('--limit', '100'));
const CONC = Number(arg('--concurrency', '3'));
const OUT = arg('--out', 'phase0/results.json');

interface ManifestItem {
  id: string; file: string; tipe: 'ats' | 'design' | 'scan';
  expect_readable: boolean; ipk_tertulis: boolean; ground_truth: Extraction;
}
interface ItemResult {
  id: string; tipe: string; file: string; expect_readable: boolean;
  readable: boolean; route: string | null; attempts: number; fail_reason: string | null;
  gt_status: string; sys_status: string | null;
  fields: Record<string, boolean | null>;
  flags: string[]; cost_usd: number; latency_ms: number;
}

function deepStatus(gt: Extraction, rules: Rule[], cfg: any): string {
  return evaluate(gt, derive(gt, cfg), rules, {}).status;
}

/** Bandingkan field kritis hasil AI vs ground truth. */
function compareFields(gt: Extraction, got: any): Record<string, boolean | null> {
  const cfg: ExperienceConfig = { counted_types: ['full_time', 'kontrak'], position_alias: 'Staff HRD' };
  const gd = derive(gt, cfg), sd = derive(got, cfg);
  /**
   * Semantik PENTING: kalau data tidak tertulis di CV (GT null), AI WAJIB null.
   * AI yang mengarang angka harus dihitung SALAH, bukan "diabaikan".
   * Sebaliknya AI yang membuang data yang ada juga salah.
   */
  const near = (a: number | null, b: number | null, tol: number): boolean =>
    a == null && b == null ? true
      : a == null || b == null ? false
        : Math.abs(a - b) <= tol;
  const eqNull = (a: unknown, b: unknown): boolean =>
    (a == null || a === '') && (b == null || b === '') ? true
      : a == null || b == null ? false
        : normalize(a) === normalize(b);
  return {
    nama: eqNull(gt.nama, got.nama),
    umur: near(gd.umur, sd.umur, 0),                       // turunan, harus persis
    pendidikan: eqNull(gd.pendidikan_tertinggi, sd.pendidikan_tertinggi),
    jurusan: eqNull(gt.pendidikan?.[0]?.jurusan, got.pendidikan?.[0]?.jurusan),
    ipk: near(gd.ipk_norm, sd.ipk_norm, 0.02),
    pengalaman_bulan: near(gd.pengalaman_bulan, sd.pengalaman_bulan, 3),
    domisili: eqNull(gt.domisili, got.domisili),
    skill: canon((gt.skills ?? []).join(',')) === canon((got.skills ?? []).join(',')),
    custom_sim_a: (gt.custom?.punya_sim_a?.nilai ?? null) === (got.custom?.punya_sim_a?.nilai ?? null),
  };
}

function pct(a: number, b: number): number { return b === 0 ? 0 : Math.round(a / b * 1000) / 10; }

async function main() {
  const manifest: ManifestItem[] = JSON.parse(await fs.readFile(path.join(DIR, 'manifest.json'), 'utf8'));
  const truth = JSON.parse(await fs.readFile(path.join(DIR, 'ground_truth.json'), 'utf8'));
  const rules: Rule[] = truth.criteria;
  const customs = truth.customs;
  const cfg = truth.experience_config;
  const items = manifest.slice(0, LIMIT);
  const results: ItemResult[] = [];
  let cursor = 0;
  const t0 = Date.now();

  console.log(`[Fase 0] ${items.length} CV, concurrency=${CONC}, model=${config.AI_MODEL_FAST}`);
  console.log('[Fase 0] CATATAN: dataset SINTETIS, angka final menunggu 100 CV asli berlabel HRD.');

  async function worker(w: number) {
    while (cursor < items.length) {
      const m = items[cursor++];
      const file = path.join(DIR, m.file);
      const gt_status = deepStatus(m.ground_truth, rules, cfg);
      const start = Date.now();
      let r: ItemResult;
      try {
        const p = await runPipeline({ file, mime: mimeFromName(m.file), customs, experienceConfig: cfg });
        const cost = p.usages.reduce((s, u) => s + u.cost_usd, 0);
        if (!p.ok || !p.result) {
          r = {
            id: m.id, tipe: m.tipe, file: m.file, expect_readable: m.expect_readable,
            readable: false, route: p.read.route, attempts: p.attempts, fail_reason: p.fail_reason,
            gt_status, sys_status: null, fields: {}, flags: [], cost_usd: cost, latency_ms: Date.now() - start,
          };
        } else {
          const ev = evaluate(p.result.data, p.result.derived, rules, { flags: p.result.flags });
          r = {
            id: m.id, tipe: m.tipe, file: m.file, expect_readable: m.expect_readable,
            readable: true, route: p.read.route, attempts: p.attempts, fail_reason: null,
            gt_status, sys_status: ev.status, fields: compareFields(m.ground_truth, p.result.data),
            flags: p.result.flags, cost_usd: cost, latency_ms: Date.now() - start,
          };
        }
      } catch (e) {
        r = {
          id: m.id, tipe: m.tipe, file: m.file, expect_readable: m.expect_readable,
          readable: false, route: null, attempts: 0, fail_reason: (e as Error).message,
          gt_status, sys_status: null, fields: {}, flags: [], cost_usd: 0, latency_ms: Date.now() - start,
        };
      }
      results.push(r);
      const ok = r.readable ? (r.sys_status === r.gt_status ? '=' : '!') : 'X';
      console.log(`[w${w}] ${m.id} ${m.tipe.padEnd(6)} ${String(r.route).padEnd(10)} gt=${r.gt_status.padEnd(12)} sys=${String(r.sys_status).padEnd(12)} ${ok} ${(r.latency_ms / 1000).toFixed(1)}s`);
      // Tulis inkremental supaya tidak kehilangan hasil kalau proses terputus.
      await fs.writeFile(path.join(ROOT, OUT), JSON.stringify({ partial: true, items: results }, null, 2));
    }
  }
  await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i + 1)));
  results.sort((a, b) => a.id.localeCompare(b.id));

  const readable = results.filter((r) => r.readable);
  const fieldKeys = ['nama', 'umur', 'pendidikan', 'jurusan', 'ipk', 'pengalaman_bulan', 'domisili', 'skill', 'custom_sim_a'];
  const fieldAcc: Record<string, number> = {};
  for (const k of fieldKeys) {
    const vals = readable.map((r) => r.fields[k]).filter((v): v is boolean => v !== null);
    fieldAcc[k] = pct(vals.filter(Boolean).length, vals.length);
  }
  const critical = ['umur', 'pendidikan', 'pengalaman_bulan', 'ipk'];
  const criticalAcc = pct(
    critical.reduce((s, k) => s + readable.filter((r) => r.fields[k] === true).length, 0),
    critical.reduce((s, k) => s + readable.filter((r) => r.fields[k] !== null).length, 0),
  );
  const fn = readable.filter((r) => r.gt_status === 'lulus' && r.sys_status === 'tidak_lulus').length;
  const gtLulus = readable.filter((r) => r.gt_status === 'lulus').length;
  const comparable = readable.filter((r) => !(r.sys_status === 'review' || r.gt_status === 'review'));
  const agree = comparable.filter((r) => r.sys_status === r.gt_status).length;
  const review = readable.filter((r) => r.sys_status === 'review').length;
  const failedRead = results.length - readable.length;
  const expectedFail = results.filter((r) => !r.expect_readable).length;
  const byType: Record<string, any> = {};
  for (const t of ['ats', 'design', 'scan']) {
    const sub = results.filter((r) => r.tipe === t);
    const ok = sub.filter((r) => r.readable);
    byType[t] = {
      total: sub.length,
      gagal_baca: pct(sub.length - ok.length, sub.length),
      route_text: ok.filter((r) => r.route === 'text').length,
      route_multimodal: ok.filter((r) => r.route === 'multimodal').length,
      retry_strong: ok.filter((r) => r.attempts > 1).length,
      status_match: pct(ok.filter((r) => r.sys_status === r.gt_status).length, ok.length),
    };
  }

  const report = {
    generated_at: new Date().toISOString(),
    dataset: 'SINTETIS (bukan CV asli HRD) — angka final menunggu golden dataset asli',
    model_fast: config.AI_MODEL_FAST,
    model_strong: config.AI_MODEL_STRONG,
    prompt_version: PROMPT_VERSION,
    total: results.length,
    duration_s: Math.round((Date.now() - t0) / 1000),
    biaya_usd: Math.round(results.reduce((s, r) => s + r.cost_usd, 0) * 1000) / 1000,
    metrik: {
      akurasi_field_kritis: criticalAcc,
      akurasi_per_field: fieldAcc,
      false_negative: pct(fn, gtLulus),
      false_negative_count: fn,
      kesepakatan_status: pct(agree, comparable.length),
      review_rate: pct(review, results.length),
      gagal_baca: pct(failedRead, results.length),
      gagal_baca_direncanakan: expectedFail,
      gagal_baca_tidak_direncanakan: failedRead - results.filter((r) => !r.expect_readable && !r.readable).length,
    },
    target_usulan: {
      akurasi_field_kritis: 95, false_negative: 2, kesepakatan_status: 95, review_rate: 15,
    },
    per_tipe: byType,
    items: results,
  };
  await fs.writeFile(path.join(ROOT, OUT), JSON.stringify(report, null, 2));
  console.log('\n=== HASIL FASE 0 ===');
  console.log(JSON.stringify(report.metrik, null, 2));
  console.log(JSON.stringify(report.per_tipe, null, 2));
  console.log(`Biaya: $${report.biaya_usd} | Durasi: ${report.duration_s}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
