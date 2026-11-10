/**
 * PM2 — menjalankan Seleksiin di server tanpa Docker.
 *
 * Pakai:
 *   pnpm build:web
 *   pm2 start ecosystem.config.cjs
 *   pm2 save && pm2 startup
 *
 * Catatan penting:
 *  - web  memakai output standalone hasil `next build` (bukan `next dev`).
 *  - api dan worker berbagi kode yang sama tetapi proses terpisah, supaya
 *    pekerjaan AI yang lambat tidak menahan request HTTP.
 *  - worker sengaja `instances: 1`. Menjalankan dua worker membuat dua
 *    consumer pada antrean yang sama; konkurensi diatur lewat setting
 *    `concurrency` di database, bukan lewat jumlah proses.
 */
const path = require('node:path');

const ROOT = __dirname;
const LOGS = path.join(ROOT, 'logs');

/** Variabel dari berkas env; PM2 tidak membaca .env otomatis.
 *  Urutan: `.env.production` bila ada (produksi), kalau tidak ada `.env`. */
const fs = require('node:fs');
const ENV_FILE = fs.existsSync(path.join(ROOT, '.env.production'))
  ? path.join(ROOT, '.env.production')
  : path.join(ROOT, '.env');
const FILE_ENV = require('dotenv').config({ path: ENV_FILE }).parsed ?? {};

const common = {
  cwd: ROOT,
  interpreter: 'node',
  exec_mode: 'fork',
  autorestart: true,
  max_restarts: 10,
  min_uptime: '20s',
  restart_delay: 3000,
  kill_timeout: 10000,
  max_memory_restart: '700M',
  out_file: path.join(LOGS, 'out.log'),
  error_file: path.join(LOGS, 'err.log'),
  merge_logs: true,
  time: true,
  env: {
    // Seluruh isi berkas env diteruskan EKSPLISIT ke setiap proses: PM2 tidak
    // mewarisi .env, jadi tanpa ini DATABASE_URL/CONTACT_KEY/GOOGLE_* bisa kosong
    // dan aplikasi gagal start di server.
    ...FILE_ENV,
    NODE_ENV: 'production',
    TZ: process.env.TZ || FILE_ENV.TZ || 'Asia/Jakarta',
  },
};

module.exports = {
  apps: [
    {
      ...common,
      name: 'seleksiin-api',
      script: path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      args: path.join(ROOT, 'apps', 'api', 'src', 'main.ts'),
      env: { ...common.env, PORT: process.env.PORT || FILE_ENV.PORT || 3001 },
    },
    {
      ...common,
      name: 'seleksiin-worker',
      script: path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      args: path.join(ROOT, 'apps', 'api', 'src', 'worker.ts'),
      instances: 1,
    },
    {
      ...common,
      name: 'seleksiin-web',
      script: path.join(ROOT, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js'),
      env: {
        ...common.env,
        PORT: 3000,
        HOSTNAME: '127.0.0.1',
        API_ORIGIN: process.env.API_ORIGIN || FILE_ENV.API_ORIGIN || 'http://127.0.0.1:3001',
      },
    },
  ],
};