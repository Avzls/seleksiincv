/**
 * Migrasi SQL mentah + RLS (techstack.md: "Prisma + migrasi SQL mentah untuk RLS").
 *
 * Kenapa 2 koneksi:
 *  - bootstrap sebagai `seleksiin` (owner DB) untuk membuat tabel/role/policy.
 *  - runtime sebagai `seleksiin_app` (non-owner) supaya RLS benar-benar aktif.
 *    Kalau runtime connect sebagai owner, RLS dilewati dan jaminan
 *    "lowongan cuma terlihat pemiliknya" jadi bohong.
 *
 * Berkas ini hanya boleh dijalankan sebagai perintah (`pnpm db:migrate`).
 * Derivasi URL runtime tinggal di `db/app-url.ts` supaya modul ini bisa diimpor
 * tanpa ikut menjalankan migrasi.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { config } from '../scripts/env.ts';
import { APP_DATABASE_URL } from './app-url.ts';

const { Client } = pg;
const MIG_DIR = path.join(config.ROOT, 'db/migrations');

async function main() {
  // Jangan pakai string replace: "postgres://seleksiin@" ikut rusak.
  const adminUrl = new URL(config.DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname='seleksiin'");
  if (exists.rowCount === 0) await admin.query('CREATE DATABASE seleksiin');
  await admin.end();

  const c = new Client({ connectionString: config.DATABASE_URL });
  await c.connect();
  await c.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const files = (await fs.readdir(MIG_DIR)).filter((f) => f.endsWith('.sql')).sort();

  for (const f of files) {
    const done = await c.query('SELECT 1 FROM public.schema_migrations WHERE filename=$1', [f]);
    if (done.rowCount) { console.log(`[migrate] lewati ${f}`); continue; }
    console.log(`[migrate] jalankan ${f} ...`);
    const sql = await fs.readFile(path.join(MIG_DIR, f), 'utf8');
    try {
      await c.query('BEGIN');
      await c.query(sql);
      await c.query('INSERT INTO public.schema_migrations(filename) VALUES($1)', [f]);
      await c.query('COMMIT');
      console.log(`[migrate] OK ${f}`);
    } catch (e) {
      await c.query('ROLLBACK');
      console.error(`[migrate] GAGAL ${f}:`, (e as Error).message);
      await c.end();
      process.exit(1);
    }
  }

  // Bootstrap user. Di produksi akun contoh dev TIDAK dibuat: login Google
  // terbuka, jadi siapa pun yang masuk otomatis menjadi HRD. ADMIN_EMAILS[0]
  // ditempatkan sebagai admin pertama supaya panel User bisa dibuka.
  if (!config.isProd) {
    await c.query(`INSERT INTO public.users (email, name, role) VALUES ($1,$2,'hrd') ON CONFLICT (email) DO NOTHING`,
      [config.DEV_USER_EMAIL, config.DEV_USER_NAME]);
  }
  const adminEmail = config.ADMIN_EMAILS[0];
  if (adminEmail) {
    await c.query(`INSERT INTO public.users (email, name, role) VALUES ($1,'Administrator','admin') ON CONFLICT (email) DO NOTHING`,
      [adminEmail]);
  }
  await c.end();

  // Verifikasi RLS aktif dengan koneksi non-owner.
  const app = new Client({ connectionString: APP_DATABASE_URL });
  await app.connect();
  const rls = await app.query(`SELECT relname, relrowsecurity FROM pg_class
    WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity ORDER BY relname`);
  console.log(`[migrate] RLS aktif pada ${rls.rowCount} tabel: ${rls.rows.map((r: any) => r.relname).join(', ')}`);
  await app.query(`SELECT set_config('app.user_id', '', false); SELECT set_config('app.role','hrd',false)`);
  const blocked = await app.query('SELECT count(*)::int AS n FROM public.candidates');
  console.log(`[migrate] uji RLS: kandidat terlihat tanpa app.user_id = ${blocked.rows[0].n} (harus 0)`);
  await app.end();
  console.log('[migrate] SELESAI');
}

// Hanya jalan bila berkas ini adalah titik masuk perintah. Tanpa penjaga ini,
// `import ... from 'db/migrate.ts'` di tempat lain akan mengeksekusi migrasi
// setiap kali proses dinyalakan.
const titikMasuk = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === titikMasuk) {
  main().catch((e) => { console.error(e); process.exit(1); });
}