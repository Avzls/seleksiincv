import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * Berkas env yang dipakai:
 *   produksi    -> .env.production, lalu .env
 *   pengembangan-> .env, lalu .env.production
 *
 * dotenv TIDAK menimpa variabel yang sudah ada di process.env, jadi nilai yang
 * diberikan PM2/systemd selalu menang. Urutan ini penting untuk skrip CLI
 * (`pnpm db:migrate`, `pnpm smoke`) yang berjalan di luar PM2 dan hanya punya
 * berkas, bukan process.env.
 */
const URUTAN_ENV = process.env.NODE_ENV === 'production'
  ? ['.env.production', '.env']
  : ['.env', '.env.production'];
const KANDIDAT_ENV = [
  process.env.DOTENV_CONFIG_PATH,
  ...URUTAN_ENV.map((n) => path.join(ROOT, n)),
].filter((p): p is string => typeof p === 'string' && p !== '');
const ENV_FILE = KANDIDAT_ENV.find((p) => fs.existsSync(p));
if (ENV_FILE) dotenv.config({ path: ENV_FILE });

function str(k: string, def = ''): string { return process.env[k] ?? def; }
function num(k: string, def: number): number { const v = Number(process.env[k]); return Number.isFinite(v) ? v : def; }
function bool(k: string, def: boolean): boolean {
  const v = process.env[k];
  if (v == null || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
  ROOT,
  isProd: process.env.NODE_ENV === 'production',
  TZ: 'Asia/Jakarta',
  PORT: num('PORT', 3001),
  WEB_ORIGIN: str('WEB_ORIGIN', 'http://localhost:3000'),
  DATABASE_URL: str('DATABASE_URL', 'postgres://seleksiin@127.0.0.1:5432/seleksiin'),

  AI_BASE_URL: str('AI_BASE_URL', 'https://9router.vinnnservices.my.id/v1').replace(/\/$/, ''),
  AI_API_KEY: str('AI_API_KEY'),
  AI_MODEL_FAST: str('AI_MODEL_FAST', 'ag/gemini-3.8-flash'),
  /** Boleh lebih dari satu model cadangan, dipisah koma; dicoba berurutan.
   *  Model dikembalikan sebagai string utuh — pipeline yang memecahnya, supaya
   *  admin bisa menambah cadangan tanpa mengubah kode. */
  AI_MODEL_STRONG: str('AI_MODEL_STRONG', 'ag/gemini-3.8-flash-high,b-ai/gemini-3.8-flash'),
  AI_MAX_RETRY: num('AI_MAX_RETRY', 1),
  AI_TIMEOUT_MS: num('AI_TIMEOUT_MS', 120_000),

  GOOGLE_CLIENT_ID: str('GOOGLE_CLIENT_ID'),
  GOOGLE_CLIENT_SECRET: str('GOOGLE_CLIENT_SECRET'),
  /** Alamat publik aplikasi (mis. https://seleksi.buatincv.ai.id). Dipakai
   *  menyusun redirect_uri OAuth supaya selalu sama persis dengan yang
   *  didaftarkan di Google Console — di balik nginx, req.host bisa 127.0.0.1. */
  APP_URL: str('APP_URL', str('WEB_ORIGIN', 'http://localhost:3000')).replace(/\/$/, ''),
  /** Origin tambahan yang boleh dipakai sebagai dasar redirect_uri (mis. alamat
   *  lokal saat menguji login Google di komputer sendiri). Setiap origin di sini
   *  HARUS juga terdaftar sebagai Authorized redirect URI di Google Console. */
  OAUTH_ORIGINS: str('OAUTH_ORIGINS', '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  ADMIN_EMAILS: str('ADMIN_EMAILS', 'admin@seleksiin.local').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  DEV_USER_EMAIL: str('DEV_USER_EMAIL', 'hrd@seleksiin.local').toLowerCase(),
  DEV_USER_NAME: str('DEV_USER_NAME', 'HRD Seleksiin'),
  /** DEV MODE aktif selama kredensial Google belum diisi (sesuai keputusan user @7@). */
  /** Aturan DEV MODE (fail-closed, produksi selalu menang):
   *  - NODE_ENV=production      -> OFF (wajib login Google)
   *  - DEV_MODE=1 eksplisit     -> ON  (auto-login lokal untuk uji UI)
   *  - selainnya                -> OFF (perilaku produksi: sesi lewat Google)
   *  Artinya tanpa setelan khusus aplikasi tidak pernah membuka auto-login.
   */
  get DEV_MODE(): boolean {
    if (this.isProd) return false;
    const v = String(process.env.DEV_MODE ?? '').trim().toLowerCase();
    return ['1', 'true', 'yes', 'on'].includes(v);
  },

  TEMP_DIR: path.resolve(ROOT, str('TEMP_DIR', '.data/temp')),
  MAX_FILE_MB: num('MAX_FILE_MB', 5),
  MAX_PAGES: num('MAX_PAGES', 8),
  TTL_TEMP_HOURS: num('TTL_TEMP_HOURS', 48),
  RETENTION_DAYS: num('RETENTION_DAYS', 90),
  DISK_WARN_PCT: num('DISK_WARN_PCT', 80),
  DISK_BLOCK_PCT: num('DISK_BLOCK_PCT', 90),
  BUDGET_LIMIT_USD: num('BUDGET_LIMIT_USD', 25),
  CONCURRENCY: num('CONCURRENCY', 3),
  CONSENT_REQUIRED: bool('CONSENT_REQUIRED', true),

  PDFTOTEXT_BIN: str('PDFTOTEXT_BIN', 'pdftotext'),
  PYTHON_BIN: str('PYTHON_BIN', 'python'),
  /** Topik ntfy untuk notifikasi fase. KOSONG = tidak mengirim notifikasi.
   *  Jangan memakai topik bawaan publik: notifikasi bisa dibaca siapa saja. */
  NTFY_TOPIC: str('NTFY_TOPIC'),
  CONTACT_KEY: str('CONTACT_KEY', '0'.repeat(64)),
  PG_BIN: str('PG_BIN', path.join(process.env.TEMP ?? ROOT, 'pgprobe', 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin')),
  PG_DATA: path.resolve(ROOT, '.data', 'pg'),
};

process.env.TZ = config.TZ;

export function ensureDirs(): void {
  fs.mkdirSync(config.TEMP_DIR, { recursive: true });
  fs.mkdirSync(path.resolve(config.ROOT, '.data'), { recursive: true });
}

export function requireAIKey(): void {
  if (!config.AI_API_KEY) throw new Error('AI_API_KEY kosong. Isi .env (lihat .env.example).');
}
