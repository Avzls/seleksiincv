/**
 * Regression test Fase 0.
 *
 * Membandingkan hasil pengukuran terbaru (phase0/results.json) dengan baseline
 * yang sudah disetujui (phase0/baseline.json). Rilis hanya boleh jalan kalau
 * tidak ada metrik yang turun. Dipakai setiap prompt_version atau model berubah
 * (plan.md bagian 5, poin 3).
 *
 * Pemakaian:
 *   pnpm phase0:measure -- --limit 100   (menghasilkan results.json)
 *   pnpm phase0:regression               (gagal bila ada regresi)
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../scripts/env.ts';

type Report = {
  generated_at?: string;
  prompt_version?: string;
  model_fast?: string;
  model_strong?: string;
  total?: number;
  metrik?: {
    akurasi_field_kritis?: number;
    akurasi_per_field?: Record<string, number>;
    false_negative?: number;
    false_negative_count?: number;
    kesepakatan_status?: number;
    review_rate?: number;
    gagal_baca?: number;
    gagal_baca_direncanakan?: number;
    gagal_baca_tidak_direncanakan?: number;
  };
  per_tipe?: Record<string, { status_match?: number; gagal_baca?: number }>;
};

const BASELINE = path.join(config.ROOT, 'phase0', 'baseline.json');
const CURRENT = path.join(config.ROOT, 'phase0', 'results.json');

/** Toleransi kecil untuk noise pengukuran; bukan izin menurunkan mutu. */
const TOL_AKURASI = 0.5;
const TOL_STATUS = 0.5;
const TOL_REVIEW = 5;

function read(file: string, label: string): Report {
  if (!existsSync(file)) {
    console.error(`[regression] ${label} tidak ditemukan: ${path.relative(config.ROOT, file)}`);
    console.error('[regression] jalankan "pnpm phase0:measure -- --limit 100" lebih dulu.');
    process.exit(2);
  }
  return JSON.parse(readFileSync(file, 'utf8')) as Report;
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

type Check = {
  name: string;
  base: number;
  now: number;
  ok: boolean;
  note: string;
};

function main() {
  const base = read(BASELINE, 'Baseline');
  const now = read(CURRENT, 'Hasil terbaru');

  const bm = base.metrik ?? {};
  const nm = now.metrik ?? {};
  const checks: Check[] = [];

  // Metrik utama: makin tinggi makin baik.
  const higherIsBetter: Array<[string, keyof typeof bm]> = [
    ['Akurasi field kritis', 'akurasi_field_kritis'],
    ['Kesepakatan status', 'kesepakatan_status'],
  ];
  for (const [label, key] of higherIsBetter) {
    const b = num(bm[key]);
    const n = num(nm[key]);
    checks.push({
      name: label,
      base: b,
      now: n,
      ok: n >= b - TOL_AKURASI,
      note: n >= b - TOL_AKURASI ? 'tidak turun' : `turun ${(b - n).toFixed(1)} poin`,
    });
  }

  // Akurasi per field.
  const fields = new Set([
    ...Object.keys(bm.akurasi_per_field ?? {}),
    ...Object.keys(nm.akurasi_per_field ?? {}),
  ]);
  for (const f of fields) {
    const b = num(bm.akurasi_per_field?.[f]);
    const n = num(nm.akurasi_per_field?.[f]);
    checks.push({
      name: `Akurasi ${f}`,
      base: b,
      now: n,
      ok: n >= b - TOL_AKURASI,
      note: n >= b - TOL_AKURASI ? 'tidak turun' : `turun ${(b - n).toFixed(1)} poin`,
    });
  }

  // Metrik yang makin rendah makin baik.
  const bFnPct = num(bm.false_negative);
  const nFnPct = num(nm.false_negative);
  checks.push({
    name: 'False negative (%)',
    base: bFnPct,
    now: nFnPct,
    ok: nFnPct <= bFnPct + TOL_AKURASI,
    note: nFnPct <= bFnPct + TOL_AKURASI ? 'tidak naik' : `naik ${(nFnPct - bFnPct).toFixed(1)} poin`,
  });

  // Gagal baca yang tidak direncanakan tidak boleh bertambah.
  const bGb = num(bm.gagal_baca_tidak_direncanakan);
  const nGb = num(nm.gagal_baca_tidak_direncanakan);
  checks.push({
    name: 'Gagal baca tak direncanakan',
    base: bGb,
    now: nGb,
    ok: nGb <= bGb,
    note: nGb <= bGb ? 'tidak naik' : `naik ${nGb - bGb} CV`,
  });

  // Review rate: boleh naik sedikit (lebih hati-hati), tapi tidak boleh lewat 15%.
  const bRev = num(bm.review_rate);
  const nRev = num(nm.review_rate);
  checks.push({
    name: 'Review rate (%)',
    base: bRev,
    now: nRev,
    ok: nRev <= Math.max(bRev + TOL_REVIEW, 15),
    note: nRev <= 15 ? 'dalam target' : 'di atas target 15%',
  });

  // Status match per tipe CV tidak boleh turun.
  for (const tipe of new Set([
    ...Object.keys(base.per_tipe ?? {}),
    ...Object.keys(now.per_tipe ?? {}),
  ])) {
    const b = num(base.per_tipe?.[tipe]?.status_match);
    const n = num(now.per_tipe?.[tipe]?.status_match);
    checks.push({
      name: `Status match ${tipe}`,
      base: b,
      now: n,
      ok: n >= b - TOL_STATUS,
      note: n >= b - TOL_STATUS ? 'tidak turun' : `turun ${(b - n).toFixed(1)} poin`,
    });
  }

  const failed = checks.filter((c) => !c.ok);

  console.log('');
  console.log('  REGRESSION FASE 0 (dataset sintetis, bukan CV asli HRD)');
  console.log('  ' + '-'.repeat(64));
  console.log(
    `  baseline : ${base.generated_at ?? '?'}  prompt=${base.prompt_version ?? '?'}  n=${base.total ?? '?'}`,
  );
  console.log(
    `  terbaru  : ${now.generated_at ?? '?'}  prompt=${now.prompt_version ?? '?'}  n=${now.total ?? '?'}`,
  );
  console.log('  ' + '-'.repeat(64));
  for (const c of checks) {
    const mark = c.ok ? 'OK  ' : 'FAIL';
    console.log(
      `  ${mark} ${c.name.padEnd(28)} ${String(c.base).padStart(6)} -> ${String(c.now).padStart(6)}  ${c.note}`,
    );
  }
  console.log('  ' + '-'.repeat(64));

  if (failed.length > 0) {
    console.log(`  HASIL: GAGAL (${failed.length} metrik regresi). Jangan rilis.`);
    process.exitCode = 1;
    return;
  }
  console.log(`  HASIL: LULUS (${checks.length} metrik dibandingkan, tidak ada penurunan).`);
}

main();
