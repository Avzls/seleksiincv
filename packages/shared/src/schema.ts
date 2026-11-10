import { z } from 'zod';

/** Skema ekstraksi — SATU-SATUNYA bentuk data yang boleh keluar dari AI. */
export const PendidikanSchema = z.object({
  jenjang: z.enum(['SMA', 'D3', 'S1', 'S2', 'S3', 'lainnya']).nullable().default(null),
  institusi: z.string().nullable().default(null),
  jurusan: z.string().nullable().default(null),
  ipk: z.number().min(0).max(20).nullable().default(null),
  ipk_skala: z.number().min(1).max(20).nullable().default(null),
  tahun_lulus: z.number().int().min(1950).max(2100).nullable().default(null),
  bukti: z.string().default(''),
});

export const PengalamanSchema = z.object({
  perusahaan: z.string().nullable().default(null),
  posisi: z.string().nullable().default(null),
  mulai: z.string().nullable().default(null), // YYYY-MM
  selesai: z.string().nullable().default(null), // YYYY-MM | 'sekarang'
  tipe: z.enum(['full_time', 'kontrak', 'magang', 'freelance', 'tidak_jelas']).default('tidak_jelas'),
  bukti: z.string().default(''),
});

export const BahasaSchema = z.object({
  nama: z.string(),
  level: z.string().nullable().default(null),
});

export const CustomValueSchema = z.object({
  nilai: z.union([z.boolean(), z.number(), z.string(), z.null()]).default(null),
  bukti: z.string().nullable().default(null),
});

export const ExtractionSchema = z.object({
  nama: z.string().nullable().default(null),
  tanggal_lahir: z.string().nullable().default(null), // YYYY-MM-DD | YYYY-MM | YYYY
  domisili: z.string().nullable().default(null),
  pendidikan: z.array(PendidikanSchema).default([]),
  pengalaman: z.array(PengalamanSchema).default([]),
  skills: z.array(z.string()).default([]),
  sertifikasi: z.array(z.string()).default([]),
  bahasa: z.array(BahasaSchema).default([]),
  custom: z.record(z.string(), CustomValueSchema).default({}),
});

export type Extraction = z.infer<typeof ExtractionSchema>;
export type Pendidikan = z.infer<typeof PendidikanSchema>;
export type Pengalaman = z.infer<typeof PengalamanSchema>;

/** Nilai turunan DIHITUNG KODE, tidak pernah dari AI. */
export const DerivedSchema = z.object({
  umur: z.number().nullable(),
  umur_approx: z.boolean().default(false),
  pendidikan_tertinggi: z.enum(['SMA', 'D3', 'S1', 'S2', 'S3', 'lainnya']).nullable(),
  ipk_norm: z.number().nullable(),
  ipk_assumed_skala: z.boolean().default(false),
  pengalaman_bulan: z.number(),
  pengalaman_posisi_bulan: z.number().nullable(),
});
export type Derived = z.infer<typeof DerivedSchema>;

export const ExtractResultSchema = z.object({
  data: ExtractionSchema,
  derived: DerivedSchema,
  evidence: z.array(z.string()).default([]),
  flags: z.array(z.string()).default([]),
  source: z.enum(['rule', 'ai']).default('ai'),
  confidence: z.number().min(0).max(1).nullable().default(null),
  model: z.string().nullable().default(null),
  prompt_version: z.string().default('v1'),
});
export type ExtractResult = z.infer<typeof ExtractResultSchema>;

export const RuleSchema = z.object({
  id: z.string().uuid().optional(),
  field: z.string().min(1),
  op: z.enum(['lte', 'gte', 'between', 'in_any', 'has_all', 'has_any', 'has_level_gte', 'eq']),
  value: z.any(),
  required: z.boolean().default(true),
  weight: z.number().min(0).default(0),
  sort: z.number().int().default(0),
});
export type Rule = z.infer<typeof RuleSchema>;

export const CriteriaSetSchema = z.object({
  version: z.number().int().positive(),
  rules: z.array(RuleSchema),
});

/** Jenis pekerjaan yang bisa dihitung sebagai bulan kerja. `tidak_jelas` ada
 *  di daftar ini karena banyak CV tidak menulis status kerja; entri seperti itu
 *  bukan berarti nol bulan. Bawaan: dihitung, dan HRD bisa mematikannya. */
export const COUNTED_TYPES = ['full_time', 'kontrak', 'magang', 'freelance', 'tidak_jelas'] as const;
export type CountedType = (typeof COUNTED_TYPES)[number];

export const ExperienceConfigSchema = z.object({
  counted_types: z.array(z.enum(COUNTED_TYPES))
    .default(['full_time', 'kontrak', 'tidak_jelas']),
  position_alias: z.string().nullable().default(null),
});
export type ExperienceConfig = z.infer<typeof ExperienceConfigSchema>;

export type FinalStatus = 'lulus' | 'tidak_lulus' | 'review';
export type RuleResult = 'pass' | 'fail' | 'unknown';

export const EvaluationSchema = z.object({
  status: z.enum(['lulus', 'tidak_lulus', 'review']),
  score: z.number(),
  details: z.array(z.object({
    rule_id: z.string().nullable(),
    field: z.string(),
    result: z.enum(['pass', 'fail', 'unknown']),
    note: z.string(),
  })),
  flags: z.array(z.string()),
});
export type Evaluation = z.infer<typeof EvaluationSchema>;

/** Status & error API. */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.any()).optional(),
  }),
});

export const BatchModeSchema = z.enum(['hemat', 'seimbang', 'akurat']);
export type BatchMode = z.infer<typeof BatchModeSchema>;
