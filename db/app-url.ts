/**
 * URL koneksi RUNTIME (role `seleksiin_app`, bukan pemilik tabel).
 *
 * Dipisah dari `db/migrate.ts` dengan sengaja: `apps/api/src/db.ts` butuh
 * nilai ini, dan kalau diambil langsung dari modul migrasi maka setiap boot
 * API/worker ikut menjalankan migrasi database. Modul ini murni perhitungan,
 * tanpa efek samping.
 *
 * Prioritas: `APP_DATABASE_URL` eksplisit, lalu diturunkan dari `DATABASE_URL`.
 * Penurunan memakai URL, bukan `replace('postgres://seleksiin@', ...)`: di
 * server `DATABASE_URL` memuat sandi, sehingga replace berbasis string tidak
 * cocok dan runtime diam-diam memakai koneksi OWNER — RLS mati tanpa satu pun
 * pesan galat.
 */
import { config } from '../scripts/env.ts';

function urlRuntime(): string {
  if (process.env.APP_DATABASE_URL) return process.env.APP_DATABASE_URL;
  const u = new URL(config.DATABASE_URL);
  if (u.username === 'seleksiin_app') return u.toString();
  u.username = 'seleksiin_app';
  // Di produksi sandi kedua role berbeda; di dev trust auth memakai sandi kosong.
  if (process.env.APP_DATABASE_PASSWORD) u.password = process.env.APP_DATABASE_PASSWORD;
  return u.toString();
}

export const APP_DATABASE_URL = urlRuntime();