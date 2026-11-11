/** Katalog 10 field kriteria baku (keputusan terbuka plan.md §7 ditutup di sini). */
export type FieldType = 'number' | 'enum' | 'list' | 'boolean' | 'text';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  ops: string[];
  source: 'turunan' | 'ai' | 'custom';
  sensitive?: boolean;
  hint?: string;
  options?: string[];
}

export const FIELD_CATALOG: FieldDef[] = [
  { key: 'umur', label: 'Umur', type: 'number', ops: ['lte', 'gte', 'between'], source: 'turunan', sensitive: true, hint: 'Kriteria sensitif: pastikan sesuai kebijakan perusahaan.' },
  { key: 'pendidikan_min', label: 'Pendidikan minimal', type: 'enum', ops: ['gte'], source: 'turunan', options: ['SMA', 'D3', 'S1', 'S2', 'S3'] },
  { key: 'jurusan', label: 'Jurusan', type: 'list', ops: ['in_any'], source: 'ai', hint: 'Pencocokan memakai tabel alias.' },
  { key: 'ipk', label: 'IPK (skala 4)', type: 'number', ops: ['gte'], source: 'turunan' },
  { key: 'pengalaman_bulan', label: 'Pengalaman (bulan)', type: 'number', ops: ['gte'], source: 'turunan' },
  { key: 'pengalaman_posisi_bulan', label: 'Bulan di posisi tertentu', type: 'number', ops: ['gte'], source: 'turunan', hint: 'Memakai alias posisi di konfigurasi lowongan.' },
  { key: 'skill', label: 'Keahlian', type: 'list', ops: ['has_all', 'has_any'], source: 'ai', hint: 'Pencocokan memakai tabel alias.' },
  { key: 'sertifikasi', label: 'Sertifikasi', type: 'list', ops: ['has_any'], source: 'ai' },
  { key: 'bahasa', label: 'Bahasa', type: 'list', ops: ['has_level_gte'], source: 'ai' },
  { key: 'domisili', label: 'Domisili', type: 'list', ops: ['in_any'], source: 'ai' },
];

export const FIELD_BY_KEY: Record<string, FieldDef> = Object.fromEntries(
  FIELD_CATALOG.map((f) => [f.key, f]),
);

/** Field turunan di luar katalog yang tetap muncul di panel keputusan. */
const EXTRA_LABEL: Record<string, string> = {
  _konsistensi: 'Konsistensi data',
};

/**
 * Label manusiawi untuk kunci field kriteria. Dipakai panel keputusan supaya
 * HRD membaca "Keahlian", bukan "skill". Kunci tak dikenal (field custom)
 * dikembalikan apa adanya.
 */
export function labelOf(key: string): string {
  return FIELD_BY_KEY[key]?.label ?? EXTRA_LABEL[key] ?? key;
}

/** Alias bawaan, bisa ditimpa per lowongan (tabel job_aliases). */
export const DEFAULT_ALIASES: Record<string, string> = {
  'ms excel': 'excel', 'microsoft excel': 'excel', 'ms. excel': 'excel',
  'excel': 'excel', 'sql': 'sql', 'mysql': 'sql', 'postgresql': 'sql',
  'teknik informatika': 'informatika', 'ti': 'informatika',
  'sistem informasi': 'sistem informasi', 'si': 'sistem informasi',
  'jakarta': 'jakarta', 'dki jakarta': 'jakarta', 'jakarta pusat': 'jakarta',
  'bekasi': 'bekasi', 'tangerang': 'tangerang', 'bandung': 'bandung',
  'inggris': 'inggris', 'english': 'inggris', 'bahasa inggris': 'inggris',
  'staf hrd': 'staff hrd', 'staff hrd': 'staff hrd', 'hrd': 'staff hrd',
  'sim a': 'sim a', 'brevet a': 'brevet a',
  // Padanan bahasa Inggris untuk jurusan. Tanpa ini, CV berbahasa Inggris
  // ("Informatics Engineering") dianggap TIDAK cocok dengan syarat Indonesia
  // ("Teknik Informatika") walaupun maksudnya sama — sumber false negative.
  'informatics engineering': 'informatika', 'informatics': 'informatika',
  'information systems': 'sistem informasi', 'information system': 'sistem informasi',
  'information technology': 'teknologi informasi',
  'computer engineering': 'teknik komputer', 'computer science': 'ilmu komputer',
  'software engineering': 'rekayasa perangkat lunak',
  'electrical engineering': 'teknik elektro', 'industrial engineering': 'teknik industri',
  'civil engineering': 'teknik sipil', 'mechanical engineering': 'teknik mesin',
  'accounting': 'akuntansi', 'management': 'manajemen', 'economics': 'ekonomi',
  'psychology': 'psikologi', 'law': 'ilmu hukum',
};

export const EDU_ORDER: Record<string, number> = {
  'lainnya': 0, 'SMA': 1, 'D3': 2, 'S1': 3, 'S2': 4, 'S3': 5,
};

export const BAHASA_LEVEL: Record<string, number> = {
  'pemula': 1, 'basic': 1, 'dasar': 1, 'menengah': 2, 'intermediate': 2,
  'mahir': 3, 'advanced': 3, 'fasih': 4, 'fluent': 4, 'native': 5,
};

export function normalize(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canon(s: unknown, aliases: Record<string, string> = {}): string {
  const n = normalize(s);
  const all = { ...DEFAULT_ALIASES, ...aliases };
  return (all[n] as string | undefined) ?? n;
}
