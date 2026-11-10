import type { Extraction, Derived, ExperienceConfig } from './schema.ts';
import { EDU_ORDER, canon } from './catalog.ts';
import { idParts, todayID } from './time.ts';

function parseMonth(s: string | null | undefined): number | null {
  if (!s) return null;
  if (s === 'sekarang') {
    const p = idParts();
    return p.y * 12 + p.m;
  }
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 1950 || y > 2100) return null;
  return y * 12 + mo;
}

/** Umur dari tanggal lahir. Format YYYY / YYYY-MM / YYYY-MM-DD. */
export function hitungUmur(tanggal_lahir: string | null, now: Date = new Date()): { umur: number | null; approx: boolean } {
  if (!tanggal_lahir) return { umur: null, approx: false };
  const p = idParts(now);
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(tanggal_lahir.trim());
  if (!m) return { umur: null, approx: false };
  const y = Number(m[1]);
  if (y < 1900 || y > p.y) return { umur: null, approx: false };
  let age = p.y - y;
  if (m[2]) {
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12) {
      if (mo > p.m) age -= 1;
      else if (mo === p.m && m[3] && Number(m[3]) > p.d) age -= 1;
    }
  }
  if (age < 10 || age > 100) return { umur: null, approx: false };
  return { umur: age, approx: !m[2] || !m[3] };
}

export function hitungPendidikanTertinggi(ex: Extraction): Derived['pendidikan_tertinggi'] {
  let best: string | null = null;
  let bestN = -1;
  for (const p of ex.pendidikan ?? []) {
    const n = EDU_ORDER[p.jenjang ?? ''] ?? 0;
    if (n > bestN) { bestN = n; best = p.jenjang ?? 'lainnya'; }
  }
  if (bestN <= 0 && (ex.pendidikan ?? []).length === 0) return null;
  return best as Derived['pendidikan_tertinggi'];
}

export function hitungIpkNorm(ex: Extraction): { value: number | null; assumed: boolean } {
  const withIpk = (ex.pendidikan ?? []).filter((p) => typeof p.ipk === 'number');
  if (withIpk.length === 0) return { value: null, assumed: false };
  // Ambil IPK dari jenjang tertinggi yang punya IPK.
  withIpk.sort((a, b) => (EDU_ORDER[b.jenjang ?? ''] ?? 0) - (EDU_ORDER[a.jenjang ?? ''] ?? 0));
  const p = withIpk[0];
  const skala = p.ipk_skala ?? 4;
  const assumed = p.ipk_skala == null;
  const v = (p.ipk as number) / skala * 4;
  if (!Number.isFinite(v) || v < 0 || v > 8) return { value: null, assumed };
  return { value: Math.round(v * 1000) / 1000, assumed };
}

/** Gabung rentang yang tumpang tindih supaya tidak double count. */
function mergeMonths(ranges: Array<[number, number]>): number {
  if (ranges.length === 0) return 0;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [cs, ce] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= ce + 1) ce = Math.max(ce, e);
    else { total += ce - cs + 1; cs = s; ce = e; }
  }
  total += ce - cs + 1;
  return Math.max(0, total);
}

export function hitungPengalaman(ex: Extraction, cfg: ExperienceConfig): { total: number; posisi: number | null } {
  const counted = new Set<string>(cfg.counted_types ?? ['full_time', 'kontrak', 'tidak_jelas']);
  const allRanges: Array<[number, number]> = [];
  const posRanges: Array<[number, number]> = [];
  const alias = cfg.position_alias ? canon(cfg.position_alias) : null;
  for (const p of ex.pengalaman ?? []) {
    // Tipe kosong = "tidak_jelas", bukan entri yang dibuang. Kalau tipe kosong
    // dianggap di luar hitungan, CV yang tidak menulis status kerja akan
    // dilaporkan 0 bulan walaupun jelas bekerja bertahun-tahun.
    const tipe = p.tipe ?? 'tidak_jelas';
    if (!counted.has(tipe)) continue;
    const s = parseMonth(p.mulai);
    const e = parseMonth(p.selesai);
    if (s == null || e == null || e < s) continue;
    allRanges.push([s, e]);
    if (alias) {
      const pos = canon(p.posisi);
      if (pos && (pos === alias || pos.includes(alias) || alias.includes(pos))) posRanges.push([s, e]);
    }
  }
  return { total: mergeMonths(allRanges), posisi: alias ? mergeMonths(posRanges) : null };
}

/** Semua nilai turunan. Dipanggil SETELAH AI, tidak pernah di dalam prompt AI. */
export function derive(ex: Extraction, cfg: ExperienceConfig, now: Date = new Date()): Derived {
  const u = hitungUmur(ex.tanggal_lahir, now);
  const ipk = hitungIpkNorm(ex);
  const exp = hitungPengalaman(ex, cfg);
  return {
    umur: u.umur,
    umur_approx: u.approx,
    pendidikan_tertinggi: hitungPendidikanTertinggi(ex),
    ipk_norm: ipk.value,
    ipk_assumed_skala: ipk.assumed,
    pengalaman_bulan: exp.total,
    pengalaman_posisi_bulan: exp.posisi,
  };
}

export const DEFAULT_EXPERIENCE_CONFIG: ExperienceConfig = {
  counted_types: ['full_time', 'kontrak', 'tidak_jelas'],
  position_alias: null,
};

/** Dipakai Fase 0 untuk sanity check: tanggal hari ini versi WIB. */
export function __todayForTest(): string { return todayID(); }
