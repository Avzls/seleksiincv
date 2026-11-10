export type Role = 'admin' | 'hrd';
export type FinalStatus = 'lulus' | 'tidak_lulus' | 'review';
export type BatchMode = 'hemat' | 'seimbang' | 'akurat';
export type BatchStatus = 'uploading' | 'running' | 'paused' | 'done' | 'cancelled';
export type RuleResult = 'pass' | 'fail' | 'unknown';

export type Me = {
  id: string;
  email: string;
  name: string;
  role: Role;
  google_linked?: boolean;
  app?: string;
  tz?: string;
};

export type Health = {
  ok: boolean;
  app: string;
  tz: string;
  waktu: string;
};

export type TipeKerja = 'full_time' | 'kontrak' | 'magang' | 'freelance' | 'tidak_jelas';

export type ExperienceConfig = {
  counted_types: TipeKerja[];
  position_alias: string | null;
};

export type Job = {
  id: string;
  owner_id: string;
  title: string;
  status: 'open' | 'closed';
  experience_config: ExperienceConfig;
  closed_at: string | null;
  created_at: string;
  created_at_id: string;
};

export type JobSummary = {
  total: number;
  lulus: number;
  tidak_lulus: number;
  review: number;
  gagal_baca: number;
};

export type JobDetail = Job & {
  ringkasan: JobSummary;
  criteria_version: number;
  custom_fields: CustomField[];
};

export type CustomField = {
  id: string;
  job_id: string;
  key: string;
  question: string;
  type: 'boolean' | 'number' | 'enum' | 'text';
  options: string[] | null;
};

export type Rule = {
  id?: string;
  field: string;
  op: string;
  value: unknown;
  required: boolean;
  weight: number;
  sort: number;
};

export type Criteria = {
  version: number;
  id?: string;
  rules: Rule[];
};

export type CatalogField = {
  key: string;
  label: string;
  type: 'number' | 'enum' | 'list' | 'boolean' | 'text';
  ops: string[];
  source: 'turunan' | 'ai' | 'custom';
  sensitive?: boolean;
  hint?: string;
  options?: string[];
};

export type Batch = {
  id: string;
  job_id: string;
  mode: BatchMode;
  scan_ai_enabled: boolean;
  status: BatchStatus;
  pause_reason: string | null;
  total: number;
  done: number;
  failed: number;
  consent_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  biaya_usd?: number;
  started_at_id?: string | null;
};

export type Candidate = {
  id: string;
  source_filename: string;
  name: string | null;
  process_status: 'queued' | 'processing' | 'done' | 'failed' | string;
  read_route: 'text' | 'multimodal' | null;
  read_status: 'ok' | 'low_quality' | 'failed' | null;
  fail_reason: string | null;
  /** Penyebab teknis (bisa berisi potongan keluaran AI) — untuk penelusuran,
   *  bukan untuk ditampilkan menonjol. */
  fail_detail?: string | null;
  final_status: FinalStatus | null;
  score: number | null;
  summary: string | null;
  created_at: string;
  processed_at: string | null;
  created_at_id: string;
  processed_at_id: string | null;
};

export type Education = {
  jenjang: string | null;
  institusi: string | null;
  jurusan: string | null;
  ipk: number | null;
  ipk_skala: number | null;
  tahun_lulus: number | null;
  bukti: string;
};

export type Experience = {
  perusahaan: string | null;
  posisi: string | null;
  mulai: string | null;
  selesai: string | null;
  tipe: string;
  bukti: string;
};

export type ExtractionData = {
  nama: string | null;
  tanggal_lahir: string | null;
  domisili: string | null;
  pendidikan: Education[];
  pengalaman: Experience[];
  skills: string[];
  sertifikasi: string[];
  bahasa: Array<{ nama: string; level: string | null }>;
  custom: Record<string, { nilai: boolean | number | string | null; bukti: string | null }>;
};

export type Derived = {
  umur: number | null;
  umur_approx: boolean;
  pendidikan_tertinggi: string | null;
  ipk_norm: number | null;
  ipk_assumed_skala: boolean;
  pengalaman_bulan: number;
  pengalaman_posisi_bulan: number | null;
};

export type Ekstraksi = {
  data: ExtractionData;
  derived: Derived;
  evidence: string[];
  flags: string[];
  source: 'rule' | 'ai';
  confidence: number | null;
  model: string | null;
  prompt_version: string;
  created_at: string;
};

export type EvaluationDetail = {
  field: string;
  result: RuleResult;
  note: string | null;
};

export type Evaluasi = {
  id: string;
  criteria_set_id: string;
  status: FinalStatus;
  score: number | null;
  summary: string | null;
  evaluated_at: string;
  version: number | null;
  details: EvaluationDetail[];
};

export type ReviewHistory = {
  old_status: string | null;
  new_status: string;
  reason: string;
  at: string;
  oleh: string | null;
  at_id: string;
};

export type CandidateDetail = Candidate & {
  kontak: {
    email?: string[];
    telp?: string[];
    nik?: string[];
    alamat?: string[];
  } | null;
  ekstraksi: Ekstraksi | null;
  evaluasi: Evaluasi | null;
  experience_config?: ExperienceConfig | null;
  riwayat_review: ReviewHistory[];
  catatan_privasi: string;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type Settings = Record<string, unknown>;

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  created_at: string;
  created_at_id?: string;
  google_linked?: boolean;
};

export type AdminJobRow = {
  id: string;
  title: string;
  status: string;
  owner_email: string;
  owner_name: string;
  created_at: string;
  closed_at: string | null;
  total_kandidat: number;
  lulus: number;
  tidak_lulus: number;
  review: number;
  gagal_baca: number;
  biaya_usd: number;
};

export type UsageReport = {
  harian: Array<{
    hari: string;
    model: string;
    route: string;
    panggilan: number;
    tokens_in: number;
    tokens_out: number;
    biaya_usd: number;
  }>;
  total: { biaya_usd: number; tokens_in: number; tokens_out: number; panggilan: number };
  per_lowongan: Array<{ id: string; title: string; biaya_usd: number }>;
  hari: number;
  tz: string;
};

export type SystemReport = {
  disk: { used_pct: number; bytes: number; warn: boolean; block: boolean };
  temp_files: { n: number; bytes: number };
  worker: { state: string } | null;
  antrean: { menunggu: number; aktif: number; gagal: number };
  mesin: Record<string, unknown>;
  mode: string;
};

export type AuditRow = {
  id: string;
  user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  meta: Record<string, unknown> | null;
  at: string;
  email?: string | null;
  name?: string | null;
};
