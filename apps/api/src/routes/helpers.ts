import type { Request, Response } from 'express';
import type pg from 'pg';
import { withUser, type SessionUser } from '../db.ts';
import { z } from 'zod';
import {
  derive, DEFAULT_EXPERIENCE_CONFIG,
  type Derived, type ExperienceConfig, type Extraction,
} from '@seleksiin/shared';

/**
 * Express 5 (@types/express-serve-static-core 5.1.x) mengetik `req.params`
 * sebagai `string | string[]`. Route param pada praktiknya selalu satu string,
 * jadi handler `h()` menerima tipe yang sudah dinormalisasi. Ini menghindari
 * pemanggilan `String(...)` di puluhan endpoint.
 */
export type ApiRequest = Omit<Request, 'params'> & { params: Record<string, string> };

/** Untuk handler manual (SSE / unduh CSV) yang tidak lewat `h()`. */
export function param(req: { params: Record<string, unknown> }, key: string): string {
  const v = req.params[key];
  return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
}

/** Bungkus handler: tangkap error Zod -> VALIDATION, error biasa -> 500 terstruktur. */
export function h<T>(
  fn: (req: ApiRequest, res: Response, user: SessionUser, c: pg.PoolClient) => Promise<T>,
) {
  return async (req: Request, res: Response) => {
    const user = req.user!;
    const areq = req as unknown as ApiRequest;
    try {
      const out = await withUser(user, (c) => fn(areq, res, user, c));
      if (!res.headersSent && out !== undefined) res.json(out);
    } catch (e: any) {
      if (res.headersSent) return;
      const code = e?.code as string | undefined;
      if (e instanceof z.ZodError) {
        res.status(400).json({ error: { code: 'VALIDATION', message: 'Input tidak valid.', details: z.treeifyError(e) } });
        return;
      }
      if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN' || code === 'NOT_FOUND' || code === 'VALIDATION'
        || code === 'CONFLICT' || code === 'DISK_FULL' || code === 'BUDGET_EXCEEDED' || code === 'BATCH_PAUSED') {
        const status = code === 'UNAUTHORIZED' ? 401
          : code === 'FORBIDDEN' ? 403
          : code === 'NOT_FOUND' ? 404
          : code === 'VALIDATION' ? 400
          : 409;
        res.status(status).json({ error: { code, message: e.message } });
        return;
      }
      if (code === '42501') {
        // Pelanggaran kebijakan RLS: pengguna mencoba menyentuh baris yang bukan
        // miliknya. Bukan kesalahan server — jawab 403 dengan pesan yang jelas.
        console.error('[api] rls ditolak', e?.message?.slice(0, 200));
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Anda tidak punya akses ke data ini.' } });
        return;
      }
      // Jangan pernah membocorkan isi CV / kunci API lewat log error.
      console.error('[api] error', e?.message?.slice(0, 200));
      res.status(500).json({ error: { code: 'INTERNAL', message: 'Terjadi kesalahan pada server.' } });
    }
  };
}

export function apiError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string };
  e.code = code;
  return e;
}

/** Cursor pagination sederhana (base64 dari created_at|id). */
export function encodeCursor(row: { created_at: string | Date; id: string }): string {
  return Buffer.from(`${new Date(row.created_at).toISOString()}|${row.id}`).toString('base64url');
}
export function decodeCursor(cur?: string): { ts: string; id: string } | null {
  if (!cur) return null;
  try {
    const [ts, id] = Buffer.from(cur, 'base64url').toString('utf8').split('|');
    if (!ts || !id) return null;
    return { ts, id };
  } catch { return null; }
}

export function pageArgs(req: { query: Request['query'] }): { limit: number; cursor: { ts: string; id: string } | null } {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
  return { limit, cursor: decodeCursor(req.query.cursor as string | undefined) };
}

/** Ambil milik sendiri atau 404 (RLS sudah jadi lapis kedua). */
export async function ownJob(c: pg.PoolClient, id: string): Promise<any> {
  const r = await c.query('SELECT * FROM public.jobs WHERE id=$1', [id]);
  if (!r.rows[0]) throw apiError('NOT_FOUND', 'Lowongan tidak ditemukan.');
  return r.rows[0];
}

/**
 * Hitung ULANG nilai turunan (umur, pengalaman, IPK, pendidikan) dari data
 * ekstraksi memakai konfigurasi pengalaman lowongan yang berlaku SEKARANG.
 *
 * Kenapa perlu: `derived` disimpan sekali saat ekstraksi, padahal hasilnya
 * bergantung pada `jobs.experience_config`. Kalau HRD mengubah "Jenis yang
 * dihitung" sesudahnya, angka tersimpan jadi basi — dulu itu membuat CV
 * dengan pengalaman bertahun-tahun tetap tampil 0 bulan. Semua pembacaan
 * (pratinjau, evaluasi ulang, detail kandidat, antrean review) memakai
 * fungsi ini supaya angka yang dilihat HRD selalu cocok dengan keputusan.
 */
export function deriveUlang(job: { experience_config?: unknown } | null, data: unknown): Derived {
  const cfg = (job?.experience_config ?? DEFAULT_EXPERIENCE_CONFIG) as ExperienceConfig;
  return derive(data as Extraction, cfg);
}

/** Versi kriteria aktif + rules-nya. */
export async function activeCriteria(c: pg.PoolClient, jobId: string): Promise<{ set: any; rules: any[] } | null> {
  const s = await c.query('SELECT * FROM public.criteria_sets WHERE job_id=$1 ORDER BY version DESC LIMIT 1', [jobId]);
  if (!s.rows[0]) return null;
  const r = await c.query('SELECT * FROM public.criteria_rules WHERE set_id=$1 ORDER BY sort, field', [s.rows[0].id]);
  return { set: s.rows[0], rules: r.rows };
}

export function ruleFromRow(row: any) {
  return {
    id: row.id,
    field: row.field,
    op: row.op,
    value: row.value,
    required: row.required,
    weight: Number(row.weight),
    sort: row.sort,
  };
}

/**
 * Tabel alias per lowongan.
 * Bentuk yang dipakai `canon()` adalah Record<aliasNormalized, canonical>.
 * Baris DB: (alias_key, canonical) -> { [normalize(alias_key)]: canonical }.
 */
export async function jobAliases(c: pg.PoolClient, jobId: string): Promise<Record<string, string>> {
  const r = await c.query('SELECT alias_key, canonical FROM public.job_aliases WHERE job_id=$1', [jobId]);
  const out: Record<string, string> = {};
  for (const row of r.rows) {
    const key = String(row.alias_key).toLowerCase().trim();
    if (key) out[key] = String(row.canonical);
  }
  return out;
}
