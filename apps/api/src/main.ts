import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { config, ensureDirs } from '../../../scripts/env.ts';
import {
  authMiddleware, requireRole, loginDev, loginGoogle, logout, switchDevRole, devMode,
  googleStart, googleCallback,
} from './auth.ts';
import { api } from './routes/index.ts';
import { startBoss, stopBoss } from './queue.ts';
import { events } from './events.ts';
import { closePool, systemPool } from './db.ts';
import { cleanupTemp } from './system.ts';
import { batasiLaju } from './rate-limit.ts';

/**
 * API Seleksiin (proses PM2 `api`). Worker dijalankan TERPISAH (worker.ts)
 * supaya API tetap responsif saat ratusan CV diproses.
 *
 * Urutan middleware PENTING:
 *   1. health + auth endpoints (tanpa sesi)
 *   2. authMiddleware (resolve sesi; DEV MODE auto-login HRD)
 *   3. requireRole('admin') untuk prefix /api/v1/admin
 *   4. router /api/v1 (semua endpoint lain)
 */
ensureDirs();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ---------- keamanan dasar (tanpa dependency helmet: header manual) ----------
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Isi CV / kunci API tidak pernah boleh masuk log atau cache.
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use((req, res, next) => {
  const origin = req.headers.origin;
  // Origin yang boleh mengakses API: alamat web utama, seluruh origin OAuth
  // (untuk uji lokal dari 127.0.0.1), dan APP_URL produksi. Tanpa ini,
  // permintaan dari origin lain akan ditolak peramban walau API sehat.
  const diizinkan = [config.WEB_ORIGIN, config.APP_URL, ...config.OAUTH_ORIGINS];
  if (!origin || diizinkan.some((o) => o.replace(/\/$/, '') === origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin ?? config.WEB_ORIGIN);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Last-Event-ID');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));

// ---------- health (tanpa auth, untuk PM2 / Nginx) ----------
// Sengaja hanya berisi informasi yang aman dilihat publik: status hidup dan
// zona waktu. Detail mesin, jumlah klien, dan status mode pengembangan tidak
// pernah ikut, karena endpoint ini terbuka tanpa sesi.
const health = (_req: Request, res: Response) => res.json({
  ok: true, app: 'Seleksiin', tz: config.TZ,
  waktu: new Date().toLocaleString('id-ID', { timeZone: config.TZ }),
});
app.get('/health', health);
app.get('/api/v1/health', health);

// ---------- auth ----------
// Batas laju per ALAMAT (bukan per akun — saat login belum tentu tahu siapa
// penggunanya). Mencegah percobaan berulang dan membanjiri alur OAuth.
const batasLogin = batasiLaju({
  nama: 'login', windowMs: 10 * 60 * 1000, max: 40,
  pesan: 'Terlalu banyak percobaan masuk dari jaringan ini. Tunggu beberapa menit, lalu coba lagi.',
});
// Rute auto-login hanya didaftarkan saat mode pengembangan menyala eksplisit.
// Di produksi rute ini tidak ada sama sekali (404 dari penangan umum), bukan
// sekadar ditolak isinya.
if (devMode()) {
  app.post('/api/v1/auth/login', batasLogin, loginDev);
  app.post('/api/v1/auth/dev-role', switchDevRole);
}
app.post('/api/v1/auth/google', batasLogin, loginGoogle);
app.get('/api/v1/auth/google', batasLogin, googleStart);
app.get('/api/v1/auth/google/callback', batasLogin, googleCallback);
app.post('/api/v1/auth/logout', logout);

// ---------- sesi + RBAC ----------
app.use(authMiddleware);
app.use('/api/v1/admin', requireRole('admin'));
app.use('/api/v1', api);

// ---------- 404 & error terstruktur (api.md §1) ----------
app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' } });
});

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  // Jangan pernah membocorkan isi CV / kunci API / detail upstream AI.
  const msg = String(err?.message ?? '').slice(0, 200);
  console.error('[api] unhandled', err?.code ?? '', msg);
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: { code: 'VALIDATION', message: `Ukuran file melebihi ${config.MAX_FILE_MB} MB.` } });
    return;
  }
  if (err?.code === 'LIMIT_UNEXPECTED_FILE') {
    res.status(400).json({ error: { code: 'VALIDATION', message: 'Kirim satu file dengan field "file".' } });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(400).json({ error: { code: 'VALIDATION', message: 'Body terlalu besar.' } });
    return;
  }
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Terjadi kesalahan pada server.' } });
});

/** Hapus sesi yang sudah kedaluwarsa, lalu ulangi tiap jam. */
async function sweepSessions(): Promise<number> {
  try {
    const r = await systemPool.query(`DELETE FROM public.sessions WHERE expires_at < now()`);
    return r.rowCount ?? 0;
  } catch (e) {
    console.error('[api] gagal menyapu sesi kedaluwarsa:', (e as Error).message);
    return 0;
  }
}

/** Peringatan konfigurasi produksi — server tetap jalan, tapi jejaknya dicatat. */
function periksaKonfigurasi(): void {
  if (!config.isProd) return;
  const keluhan: string[] = [];
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) keluhan.push('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET kosong (login Google tidak akan jalan)');
  if (/localhost|127\.0\.0\.1/.test(config.APP_URL)) keluhan.push(`APP_URL masih lokal (${config.APP_URL})`);
  if (config.CONTACT_KEY === '0'.repeat(64)) keluhan.push('CONTACT_KEY masih kunci nol (data kontak kandidat tidak terlindungi)');
  if (/^https:\/\/ntfy\.sh\//.test(config.NTFY_TOPIC)) keluhan.push(`NTFY_TOPIC memakai topik publik (${config.NTFY_TOPIC})`);
  for (const k of keluhan) console.warn('[api] PERINGATAN PRODUKSI:', k);
  if (keluhan.length) console.warn('[api] perbaiki .env sebelum melayani pengguna sungguhan.');
}

async function boot(): Promise<void> {
  // Sapu sisa file sementara yang tidak punya job aktif saat start.
  const sweep = await cleanupTemp(true).catch(() => ({ deleted: 0, bytes: 0 }));
  if (sweep.deleted) console.log(`[api] sapu awal: ${sweep.deleted} file sementara dihapus`);

  periksaKonfigurasi();

  // Bersihkan sesi kedaluwarsa saat start, lalu tiap jam. Tidak menahan proses
  // hidup (unref) supaya SIGTERM tetap bisa menutup API.
  const sisaSesi = await sweepSessions();
  if (sisaSesi) console.log(`[api] sapu sesi: ${sisaSesi} sesi kedaluwarsa dihapus`);
  const pembersihSesi = setInterval(() => { void sweepSessions(); }, 60 * 60 * 1000);
  if (typeof pembersihSesi.unref === 'function') pembersihSesi.unref();

  await startBoss();
  events.startHeartbeat();

  const server = app.listen(config.PORT, '127.0.0.1', () => {
    console.log(
      `[api] Seleksiin SIAP di http://127.0.0.1:${config.PORT}/api/v1 (TZ ${config.TZ}, login Google${config.GOOGLE_CLIENT_ID ? '' : ' BELUM diatur'})`,
    );
  });
  // SSE butuh koneksi panjang; jangan diputus timeout default Node.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;

  const shutdown = async () => {
    console.log('[api] berhenti ...');
    server.close();
    await stopBoss();
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

boot().catch((e) => { console.error('[api] FATAL', e); process.exit(1); });
