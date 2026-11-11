/**
 * Pengetahuan umum tentang keahlian: ranah, tingkat, dan keahlian yang tersirat.
 *
 * Alasannya ada berkas ini: membandingkan syarat keahlian sebagai teks membuat
 * hasil yang tidak masuk akal. Orang yang menulis "Golang" dan "Rust" di CV
 * tidak perlu menulis "SQL" untuk dianggap bisa SQL — sama seperti orang yang
 * bisa integral pasti bisa perkalian. Sebaliknya, menulis "PHP" tidak berarti
 * menguasai "Laravel", jadi implikasinya HARUS searah dan tidak pernah sekadar
 * "mirip".
 *
 * Semua data di sini statis dan bisa dibaca manusia, sehingga keputusan
 * screening tetap deterministik dan bisa diaudit — bukan tebakan model AI.
 */

export type Ranah = 'web' | 'bahasa' | 'data' | 'infra';

export interface SkillFakta {
  ranah: Ranah;
  /** 1 dasar, 2 menengah, 3 lanjut. */
  tingkat: 1 | 2 | 3;
  /** Keahlian lain yang otomatis dikuasai bila keahlian ini dikuasai. */
  menyiratkan?: string[];
}

/**
 * Kunci di sini adalah hasil `canon()` — huruf kecil, tanpa tanda baca. Jadi
 * "Node.js" menjadi `node js`, "C#" menjadi `c`, dan "MySQL" sudah dipetakan
 * alias menjadi `sql`.
 */
export const SKILL_FAKTA: Record<string, SkillFakta> = {
  // ---------------------------------------------------------------- dasar
  html: { ranah: 'web', tingkat: 1 },
  css: { ranah: 'web', tingkat: 1 },
  javascript: { ranah: 'web', tingkat: 1 },
  php: { ranah: 'web', tingkat: 1 },
  sql: { ranah: 'data', tingkat: 1 },
  excel: { ranah: 'data', tingkat: 1 },
  git: { ranah: 'infra', tingkat: 1 },
  linux: { ranah: 'infra', tingkat: 1 },
  'rest api': { ranah: 'web', tingkat: 1 },

  // -------------------------------------------------------------- menengah
  laravel: { ranah: 'web', tingkat: 2, menyiratkan: ['php'] },
  codeigniter: { ranah: 'web', tingkat: 2, menyiratkan: ['php'] },
  symfony: { ranah: 'web', tingkat: 2, menyiratkan: ['php'] },
  wordpress: { ranah: 'web', tingkat: 2, menyiratkan: ['php'] },
  react: { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  'react native': { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  'next js': { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  vue: { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  angular: { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  'node js': { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  typescript: { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  express: { ranah: 'web', tingkat: 2, menyiratkan: ['javascript'] },
  django: { ranah: 'web', tingkat: 2, menyiratkan: ['python'] },
  flask: { ranah: 'web', tingkat: 2, menyiratkan: ['python'] },
  fastapi: { ranah: 'web', tingkat: 2, menyiratkan: ['python'] },
  spring: { ranah: 'web', tingkat: 2, menyiratkan: ['java'] },
  'spring boot': { ranah: 'web', tingkat: 2, menyiratkan: ['java'] },
  rails: { ranah: 'web', tingkat: 2, menyiratkan: ['ruby'] },
  python: { ranah: 'bahasa', tingkat: 2 },
  java: { ranah: 'bahasa', tingkat: 2 },
  c: { ranah: 'bahasa', tingkat: 2 },
  kotlin: { ranah: 'bahasa', tingkat: 2 },
  swift: { ranah: 'bahasa', tingkat: 2 },
  ruby: { ranah: 'bahasa', tingkat: 2 },
  mongodb: { ranah: 'data', tingkat: 2 },
  redis: { ranah: 'data', tingkat: 2 },
  'power bi': { ranah: 'data', tingkat: 2 },
  tableau: { ranah: 'data', tingkat: 2 },
  docker: { ranah: 'infra', tingkat: 2 },
  aws: { ranah: 'infra', tingkat: 2 },
  azure: { ranah: 'infra', tingkat: 2 },
  gcp: { ranah: 'infra', tingkat: 2 },
  nginx: { ranah: 'infra', tingkat: 2 },
  apache: { ranah: 'infra', tingkat: 2 },

  // --------------------------------------------------------------- lanjut
  golang: { ranah: 'bahasa', tingkat: 3 },
  rust: { ranah: 'bahasa', tingkat: 3 },
  scala: { ranah: 'bahasa', tingkat: 3 },
  haskell: { ranah: 'bahasa', tingkat: 3 },
  elixir: { ranah: 'bahasa', tingkat: 3 },
  kubernetes: { ranah: 'infra', tingkat: 3, menyiratkan: ['docker'] },
  terraform: { ranah: 'infra', tingkat: 3 },
  'machine learning': { ranah: 'data', tingkat: 3 },
};

export type StatusSkill =
  /** Tertulis apa adanya di CV (atau padanan aliasnya). */
  | 'langsung'
  /** Tidak tertulis, tapi tersirat oleh keahlian lain yang tertulis. */
  | 'tersirat'
  /** Syarat tingkat dasar, sementara kandidat sudah di tingkat menengah ke atas. */
  | 'dasar'
  /** Tidak tertulis, tapi kandidat punya keahlian lain di ranah yang sama. */
  | 'dekat'
  /** Tidak tertulis dan tabel statis tidak tahu; dinilai AI mencakup. */
  | 'ai'
  /** Sudah ditanyakan dan dinilai AI tidak mencakup: serahkan ke manusia. */
  | 'ragu'
  /** Tidak ada dasarnya sama sekali. */
  | 'tidak';

export interface HasilSkill {
  status: StatusSkill;
  /** Keahlian milik kandidat yang menjadi dasar status di atas. */
  lewat?: string;
}

/** Substring hanya dipakai untuk kata ≥3 huruf supaya "c" tidak cocok dengan "css". */
function cocok(a: string, b: string): boolean {
  if (a === b) return true;
  return a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
}

/** Tutup transitif: keahlian tertulis + semua yang tersirat darinya. */
export function tutupSkill(milik: string[]): Set<string> {
  const hasil = new Set(milik);
  let lapis = [...milik];
  for (let d = 0; d < 3 && lapis.length; d++) {
    const berikut: string[] = [];
    for (const s of lapis) {
      for (const t of SKILL_FAKTA[s]?.menyiratkan ?? []) {
        if (!hasil.has(t)) { hasil.add(t); berikut.push(t); }
      }
    }
    lapis = berikut;
  }
  return hasil;
}

/**
 * Status satu syarat keahlian terhadap daftar keahlian kandidat (keduanya sudah
 * melewati `canon()`).
 */
export function cekSkill(syarat: string, milik: string[]): HasilSkill {
  if (milik.some((m) => cocok(m, syarat))) return { status: 'langsung' };

  const turunan = [...tutupSkill(milik)].find((p) => cocok(p, syarat) && !milik.includes(p));
  if (turunan) {
    // `lewat` harus menyebut keahlian yang benar-benar TERTULIS di CV, bukan
    // turunannya: catatan berbunyi "kandidat menguasai <lewat>", jadi menyebut
    // 'php' padahal CV hanya menulis 'laravel' akan terdengar salah.
    const sumber = milik.find((m) => tutupSkill([m]).has(turunan));
    return { status: 'tersirat', lewat: sumber ?? turunan };
  }

  const fakta = SKILL_FAKTA[syarat];
  if (fakta) {
    // Syarat tingkat dasar dianggap sudah pasti dikuasai orang yang mengklaim
    // keahlian tingkat menengah/lanjut. Inilah yang membuat "Rust" menutup
    // syarat "SQL" tanpa kandidat perlu menuliskannya.
    if (fakta.tingkat === 1) {
      const naik = milik.find((m) => (SKILL_FAKTA[m]?.tingkat ?? 0) >= 2);
      if (naik) return { status: 'dasar', lewat: naik };
    }
    // Tidak tertulis, tapi ada keahlian lain di ranah yang sama: jangan
    // digagalkan, serahkan ke pemeriksaan manusia.
    const dekat = milik.find((m) => SKILL_FAKTA[m]?.ranah === fakta.ranah);
    if (dekat) return { status: 'dekat', lewat: dekat };
  }
  return { status: 'tidak' };
}

export function lulusSkill(s: StatusSkill): boolean {
  return s === 'langsung' || s === 'tersirat' || s === 'dasar' || s === 'ai';
}

// ---------------------------------------------------------------------------
// Relasi yang TIDAK diketahui tabel statis (dinilai AI sekali, lalu disimpan)
// ---------------------------------------------------------------------------

/** Hasil satu penilaian: apakah `syarat` dikuasai orang yang punya `milik`. */
export interface RelasiSkill {
  mencakup: boolean;
  alasan?: string | null;
  model?: string | null;
}

/** Peta relasi; kuncinya dibuat oleh `kunciRelasi()`. */
export type PetaRelasi = Record<string, RelasiSkill>;

export function kunciRelasi(syarat: string, milik: string): string {
  return `${syarat}|${milik}`;
}

/**
 * Pasangan (syarat, milik) yang belum bisa diputuskan tabel statis dan belum
 * cocok apa adanya. Hanya pasangan inilah yang boleh ditanyakan ke AI; sisanya
 * sudah pasti dan tidak perlu biaya.
 */
export function pasanganRagu(syarat: string[], milik: string[]): Array<[string, string]> {
  const hasil: Array<[string, string]> = [];
  for (const s of syarat) {
    if (SKILL_FAKTA[s]) continue;                     // tabel statis sudah tahu
    if (milik.some((m) => cocok(m, s))) continue;     // sudah cocok apa adanya
    for (const m of milik) {
      if (!m || m === s) continue;
      hasil.push([s, m]);
    }
  }
  return hasil;
}

/**
 * Seperti `cekSkill`, tetapi menambah dua jalan terakhir: relasi hasil penilaian
 * AI, dan pengaman terakhir untuk syarat di luar pengetahuan tabel statis.
 * AI hanya bisa MENOLONG - kalau ia menilai tidak mencakup (atau belum bisa
 * ditanya), statusnya `ragu` (masuk pemeriksaan manusia), bukan gagal.
 */
export function cekSkillRelasi(syarat: string, milik: string[], relasi?: PetaRelasi): HasilSkill {
  const dasar = cekSkill(syarat, milik);
  if (dasar.status !== 'tidak' || !relasi) return dasar;
  let dijawab: string | null = null;
  for (const m of milik) {
    const r = relasi[kunciRelasi(syarat, m)];
    if (!r) continue;
    if (r.mencakup) return { status: 'ai', lewat: m };
    if (!dijawab) dijawab = m;
  }
  if (dijawab) return { status: 'ragu', lewat: dijawab };
  // Syarat di luar pengetahuan tabel statis dan tidak cocok apa adanya: tanpa
  // jawaban AI pun jangan digagalkan. Tidak ditemukannya teks bukan bukti
  // ketidakmampuan - jalannya pemeriksaan manusia.
  if (!SKILL_FAKTA[syarat] && milik.length > 0) return { status: 'ragu' };
  return dasar;
}