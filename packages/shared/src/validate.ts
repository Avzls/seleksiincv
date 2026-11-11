import { ExtractionSchema, type Extraction } from './schema.ts';
import { normalize } from './catalog.ts';

/** Normalisasi agresif untuk pencocokan kutipan (verifikasi bukti rute A). */
function flat(s: string): string {
  return normalize(s).replace(/\s/g, '');
}

export interface EvidenceCheck {
  ok: boolean;
  missing: string[];
  checked: number;
}

/**
 * Verifikasi kutipan: tiap `bukti` di pendidikan/pengalaman/custom HARUS
 * benar-benar ada di teks CV. Tidak ditemukan = hasil ditolak, diulang sekali.
 * (techstack.md §2.4)
 */
export function verifyEvidence(ex: Extraction, cvText: string): EvidenceCheck {
  const hay = flat(cvText);
  const quotes: string[] = [];
  for (const p of ex.pendidikan ?? []) if (p.bukti?.trim()) quotes.push(p.bukti);
  for (const p of ex.pengalaman ?? []) if (p.bukti?.trim()) quotes.push(p.bukti);
  for (const v of Object.values(ex.custom ?? {})) if (v?.bukti?.trim()) quotes.push(v.bukti);

  const missing: string[] = [];
  for (const q of quotes) {
    const needle = flat(q);
    if (needle.length < 4) { missing.push(q); continue; }
    if (!hay.includes(needle)) missing.push(q);
  }
  return { ok: missing.length === 0, missing, checked: quotes.length };
}

/** Konsistensi: pelanggaran TIDAK membuang data, tapi menandai Perlu Review. */
export function checkConsistency(ex: Extraction): string[] {
  const flags: string[] = [];
  for (const p of ex.pendidikan ?? []) {
    if (p.ipk != null) {
      const skala = p.ipk_skala ?? 4;
      if (p.ipk > skala + 0.01) flags.push(`IPK ${p.ipk} di luar skala ${skala}.`);
      if (p.tahun_lulus != null && (p.tahun_lulus < 1950 || p.tahun_lulus > 2100)) {
        flags.push(`Tahun lulus tidak wajar: ${p.tahun_lulus}.`);
      }
    }
  }
  for (const p of ex.pengalaman ?? []) {
    const m = /^(\d{4})-(\d{2})$/.exec(p.mulai ?? '');
    const e = /^(\d{4})-(\d{2})$/.exec(p.selesai ?? '');
    if (m && e) {
      const a = Number(m[1]) * 12 + Number(m[2]);
      const b = Number(e[1]) * 12 + Number(e[2]);
      if (b < a) flags.push(`Tanggal selesai sebelum mulai: ${p.perusahaan ?? p.posisi ?? '—'}.`);
      if (a > new Date().getFullYear() * 12 + 12) flags.push(`Tanggal mulai di masa depan: ${p.mulai}.`);
    }
  }
  // Mulai bekerja SEBELUM lulus bukan kejanggalan. Kerja sambil kuliah, magang,
  // kuliah sambil bekerja, atau menempuh studi yang tertunda semua hal biasa —
  // dan aturan lama (`minMulai < maxLulus - 1`) menandai semuanya "Belum jelas",
  // sehingga CV yang sehat pun terlihat bermasalah. Yang benar-benar perlu
  // diperiksa hanya dua hal: usia yang mustahil saat mulai bekerja, dan selisih
  // yang terlalu besar untuk dijelaskan oleh kerja sambil kuliah (kemungkinan
  // tahun salah baca). Bila tanggal lahir tidak ada, usia tidak bisa dinilai.
  const lulus = (ex.pendidikan ?? []).map((p) => p.tahun_lulus).filter((x): x is number => x != null);
  const mulai = (ex.pengalaman ?? []).map((p) => /^(\d{4})/.exec(p.mulai ?? '')?.[1]).filter(Boolean).map(Number);
  if (lulus.length && mulai.length) {
    const maxLulus = Math.max(...lulus);
    const minMulai = Math.min(...mulai);
    const lahir = Number(/^(\d{4})/.exec(ex.tanggal_lahir ?? '')?.[1] ?? 0);
    const USIA_KERJA_WAJAR = 15;
    if (lahir && minMulai - lahir < USIA_KERJA_WAJAR) {
      flags.push(`Mulai bekerja (${minMulai}) pada usia ${minMulai - lahir} tahun — periksa tanggal lahir dan tanggal mulai.`);
    } else if (maxLulus - minMulai >= 8) {
      flags.push(`Pengalaman paling awal (${minMulai}) dimulai ${maxLulus - minMulai} tahun sebelum lulus (${maxLulus}) — periksa apakah tahunnya terbaca benar.`);
    }
  }
  if (ex.tanggal_lahir) {
    const y = Number(/^(\d{4})/.exec(ex.tanggal_lahir)?.[1] ?? 0);
    if (y && (y < 1900 || y > new Date().getFullYear())) flags.push(`Tanggal lahir tidak wajar: ${ex.tanggal_lahir}.`);
  }
  return [...new Set(flags)];
}

/**
 * Flag yang dipakai saat MENILAI, bukan saat membaca berkas.
 *
 * Konsistensi selalu dihitung ulang: hasilnya bergantung pada data kandidat dan
 * tahun berjalan, jadi flag basi dari baris ekstraksi tidak boleh ikut terbawa
 * (pernah terjadi — aturan lama menandai "kerja sambil kuliah" sebagai
 * kejanggalan, dan evaluasi ulang tetap menampilkan tanda itu).
 *
 * Flag lain (mis. halaman terpotong, bentuk keluaran yang dirapikan) adalah
 * fakta saat berkas dibaca dan tidak bisa dihitung ulang, jadi tetap dipakai.
 */
const FLAG_KONSISTENSI_LAMA = /^Mulai bekerja \(\d{4}\) jauh sebelum lulus \(\d{4}\)\.$/;
export function flagsForEval(ex: Extraction, tersimpan: string[] = []): string[] {
  const lain = tersimpan.filter((f) => !FLAG_KONSISTENSI_LAMA.test(String(f).trim()));
  return [...new Set([...checkConsistency(ex), ...lain])];
}

// ---------------------------------------------------------------- perapian
// Model bahasa kadang mengirim bentuk yang benar MAKNA-nya tapi salah BENTUK:
// "SMK" untuk jenjang, "kepanitiaan" untuk jenis pengalaman, "3,70" untuk IPK,
// bahasa sebagai daftar teks. Dulu satu ketidakcocokan seperti itu membuang
// seluruh CV jadi "Gagal Baca". Perapian di bawah MEMPERTAHANKAN maknanya
// (SMK memang sederajat SMA, kepanitiaan memang bukan pekerjaan) tanpa
// menebak data yang tidak ada.

const angka = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const m = v.replace(/(\d)[.\s](\d{3})(?!\d)/g, '$1$2').replace(',', '.').match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
};

const tanpa = (v: string): string => v.toLowerCase().replace(/[\s_\-/]+/g, '').replace(/\./g, '');

const JENJANG: Record<string, 'SMA' | 'D3' | 'S1' | 'S2' | 'S3' | 'lainnya'> = {
  sma: 'SMA', smk: 'SMA', ma: 'SMA', smu: 'SMA', slta: 'SMA', smkk: 'SMA', sekolahmenengah: 'SMA',
  d3: 'D3', diploma3: 'D3', diplomaitiga: 'D3', ahlimadya: 'D3', vokasi: 'D3',
  s1: 'S1', strata1: 'S1', sarjana: 'S1', undergraduate: 'S1', bachelor: 'S1',
  d4: 'lainnya', diploma4: 'lainnya', sarjanaterapan: 'lainnya',
  s2: 'S2', strata2: 'S2', magister: 'S2', master: 'S2', pascasarjana: 'S2',
  s3: 'S3', strata3: 'S3', doktor: 'S3', doctoral: 'S3', phd: 'S3',
  lainnya: 'lainnya', lain: 'lainnya', other: 'lainnya', tidakjelas: 'lainnya',
};

const TIPE: Record<string, 'full_time' | 'kontrak' | 'magang' | 'freelance' | 'tidak_jelas'> = {
  fulltime: 'full_time', tetap: 'full_time', karyawantetap: 'full_time', pegawaitetap: 'full_time',
  permanent: 'full_time', pkwtt: 'full_time',
  kontrak: 'kontrak', contract: 'kontrak', pkwt: 'kontrak', kontrakproyek: 'kontrak', kontrakkerja: 'kontrak',
  magang: 'magang', intern: 'magang', internship: 'magang', apprentice: 'magang', pkl: 'magang',
  freelance: 'freelance', freelancer: 'freelance', lepas: 'freelance', paruhwaktu: 'freelance',
  parttime: 'freelance', harian: 'freelance',
  tidakjelas: 'tidak_jelas', tidakdiketahui: 'tidak_jelas', unknown: 'tidak_jelas',
  // Kegiatan yang bukan pekerjaan: tetap dihitung sebagai pengalaman organisasi,
  // tetapi tidak boleh membingungkan pembaca (dan tidak menambah bulan kerja).
  organisasi: 'tidak_jelas', kepanitiaan: 'tidak_jelas', panitia: 'tidak_jelas',
  volunteer: 'tidak_jelas', relawan: 'tidak_jelas', kegiatankampus: 'tidak_jelas',
};

const BULAN: Record<string, string> = {
  jan: '01', january: '01', januari: '01',
  feb: '02', february: '02', februari: '02', pebruari: '02',
  mar: '03', march: '03', maret: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', june: '06', juni: '06',
  jul: '07', july: '07', juli: '07',
  agu: '08', agt: '08', aug: '08', august: '08', agustus: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oct: '10', october: '10', oktober: '10',
  nov: '11', november: '11', nopember: '11',
  des: '12', dec: '12', december: '12', desember: '12',
};

/**
 * Samakan penulisan bulan ke `YYYY-MM` (atau `sekarang`). Kalau tidak dikenali,
 * nilai aslinya DIKEMBALIKAN apa adanya — lebih jujur daripada mengarang bulan,
 * dan HRD tetap bisa melihat tulisan aslinya di layar.
 */
function bulan(v: unknown): string | null {
  if (v == null) return null;
  const asli = String(v).trim();
  if (!asli) return null;
  const s = asli.toLowerCase();
  if (/^(sekarang|saat ini|present|now|current|s\.d\.? sekarang)$/.test(s)) return 'sekarang';
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?(?:[t ].*)?$/);
  if (m) {
    const bl = Number(m[2]);
    return bl >= 1 && bl <= 12 ? `${m[1]}-${String(bl).padStart(2, '0')}` : asli;
  }
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) {
    const bl = Number(m[1]);
    return bl >= 1 && bl <= 12 ? `${m[2]}-${String(bl).padStart(2, '0')}` : asli;
  }
  m = s.match(/^([a-z]+)\.?[\s,]+(\d{4})$/);
  if (m && BULAN[m[1]]) return `${m[2]}-${BULAN[m[1]]}`;
  m = s.match(/^(\d{4})[\s,]+([a-z]+)\.?$/);
  if (m && BULAN[m[2]]) return `${m[1]}-${BULAN[m[2]]}`;
  return asli;
}

const teks = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() ? v.trim() : null;
  if (typeof v === 'number') return String(v);
  return null;
};

const daftarTeks = (v: unknown): string[] => {
  const isi = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : [];
  return isi.map((x) => (typeof x === 'string' ? x.trim() : teks((x as any)?.nama) ?? '')).filter(Boolean);
};

/** Rapikan bentuk tanpa mengubah makna. Aman dipanggil pada input apa pun. */
export function perbaikiEkstraksi(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o = raw as Record<string, any>;

  const pendidikan = (Array.isArray(o.pendidikan) ? o.pendidikan : []).map((p: any) => {
    if (!p || typeof p !== 'object') return null;
    const jenjang = p.jenjang == null ? null : JENJANG[tanpa(String(p.jenjang))] ?? 'lainnya';
    return {
      ...p,
      jenjang,
      institusi: teks(p.institusi),
      jurusan: teks(p.jurusan),
      ipk: angka(p.ipk),
      ipk_skala: angka(p.ipk_skala),
      tahun_lulus: (() => { const n = angka(p.tahun_lulus); return n == null ? null : Math.trunc(n); })(),
      bukti: typeof p.bukti === 'string' ? p.bukti : '',
    };
  }).filter(Boolean);

  const pengalaman = (Array.isArray(o.pengalaman) ? o.pengalaman : []).map((p: any) => {
    if (!p || typeof p !== 'object') return null;
    const tipe = p.tipe == null ? 'tidak_jelas' : TIPE[tanpa(String(p.tipe))] ?? 'tidak_jelas';
    return {
      ...p,
      perusahaan: teks(p.perusahaan),
      posisi: teks(p.posisi),
      mulai: bulan(p.mulai),
      selesai: bulan(p.selesai),
      tipe,
      bukti: typeof p.bukti === 'string' ? p.bukti : '',
    };
  }).filter(Boolean);

  const bahasa = (Array.isArray(o.bahasa) ? o.bahasa : []).map((b: any) => {
    if (typeof b === 'string') {
      const m = b.match(/^(.*?)\s*[（(]\s*(.+?)\s*[)）]\s*$/);
      return { nama: (m?.[1] ?? b).trim(), level: m?.[2]?.trim() ?? null };
    }
    if (b && typeof b === 'object') {
      const nama = teks(b.nama) ?? teks(b.bahasa) ?? teks(b.name) ?? '';
      if (!nama) return null;
      return { nama, level: teks(b.level) ?? teks(b.tingkat) ?? null };
    }
    return null;
  }).filter(Boolean);

  const custom: Record<string, { nilai: unknown; bukti: string | null }> = {};
  const customAsal = o.custom && typeof o.custom === 'object' && !Array.isArray(o.custom) ? o.custom : {};
  for (const [k, v] of Object.entries<any>(customAsal)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      custom[k] = { nilai: v.nilai ?? null, bukti: typeof v.bukti === 'string' ? v.bukti : null };
    } else {
      custom[k] = { nilai: v ?? null, bukti: null };
    }
  }

  return {
    ...o,
    nama: teks(o.nama),
    tanggal_lahir: teks(o.tanggal_lahir),
    domisili: teks(o.domisili),
    pendidikan,
    pengalaman,
    skills: daftarTeks(o.skills),
    sertifikasi: daftarTeks(o.sertifikasi),
    bahasa,
    custom,
  };
}

/** Parse & validasi output AI. Bentuk yang bisa dirapikan tanpa menebak
 *  dirapikan dulu; skema tetap menolak yang benar-benar tidak masuk akal. */
export function parseExtraction(raw: string | object): Extraction {
  const obj = typeof raw === 'string' ? JSON.parse(stripFence(raw)) : raw;
  return ExtractionSchema.parse(perbaikiEkstraksi(obj));
}

export function stripFence(s: string): string {
  const t = s.trim();
  if (t.startsWith('```')) {
    return t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return t;
}

/** Sanity: AI dilarang mengirim angka hasil hitungan sebagai field utama.
 *  Hanya kunci TINGKAT ATAS yang diperiksa: kolom custom milik HRD boleh saja
 *  bernama "umur" (isinya ada di dalam `custom`), dan dulu nama itu membuat
 *  seluruh CV dibuang. */
const TERLARANG = ['umur', 'pengalaman_bulan', 'pendidikan_tertinggi', 'ipk_norm', 'total_pengalaman', 'pengalaman_tahun'];

export function hasForbiddenComputed(raw: unknown): string[] {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(stripFence(raw)); } catch { return []; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const keys = new Set(Object.keys(obj as Record<string, unknown>).map((k) => k.toLowerCase()));
  return TERLARANG.filter((k) => keys.has(k));
}
