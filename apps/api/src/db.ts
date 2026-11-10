import pg from 'pg';
import { APP_DATABASE_URL } from '../../../db/migrate.ts';
import { config } from '../../../scripts/env.ts';

/**
 * Koneksi RUNTIME memakai role `seleksiin_app` (BUKAN owner) supaya RLS aktif.
 * Semua query HRD harus lewat `withUser()` yang mengatur app.user_id / app.role
 * di dalam transaksi (SET LOCAL), sesuai api.md §9.
 *
 * `systemPool` = koneksi OWNER, KHUSUS untuk kerja sistem yang tidak punya
 * konteks user: worker antrean (pg-boss), cleanup/retention, dan audit saat
 * login (belum ada sesi). Owner sengaja tidak di-FORCE RLS di 001_init.sql.
 * JANGAN dipakai untuk melayani request HRD.
 */
const { Pool } = pg;
export const pool = new Pool({ connectionString: APP_DATABASE_URL, max: 12, idleTimeoutMillis: 30_000 });
export const systemPool = new Pool({ connectionString: config.DATABASE_URL, max: 8, idleTimeoutMillis: 30_000 });

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'hrd';
}

/** Pool khusus worker/admin-query yang tidak perlu konteks user (hati-hati: RLS = 0 baris). */
export async function withUser<T>(user: SessionUser, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true)`, [user.id, user.role]);
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Query agregat Admin lewat view SECURITY DEFINER (tanpa akses baris kandidat). */
export async function withAdmin<T>(user: SessionUser, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  if (user.role !== 'admin') throw new Error('FORBIDDEN');
  return withUser(user, fn);
}

/** Query sistem (retention, cleanup, SSE) tanpa user; hanya tabel non-RLS / agregat. */
export async function query<T extends pg.QueryResultRow = any>(sql: string, params: any[] = []): Promise<pg.QueryResult<T>> {
  return pool.query<T>(sql, params);
}

export async function closePool(): Promise<void> { await Promise.all([pool.end(), systemPool.end()]); }

/** Ambil setting JSONB (default dari argumen bila belum ada). */
export async function getSetting<T = any>(key: string, fallback: T): Promise<T> {
  const r = await pool.query('SELECT value FROM public.settings WHERE key=$1', [key]);
  return (r.rows[0]?.value ?? fallback) as T;
}
