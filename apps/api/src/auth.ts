import { randomBytes, createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type pg from 'pg';
import { OAuth2Client } from 'google-auth-library';
import { config } from '../../../scripts/env.ts';
import { systemPool, type SessionUser } from './db.ts';
import { plusHours } from '@seleksiin/shared';

/**
 * Auth: cookie sesi httpOnly + secure + sameSite (techstack.md §5).
 *
 * DEV MODE (GOOGLE_CLIENT_ID kosong, sesuai keputusan user @7@):
 *   auto-login sebagai 1 HRD dev. Sesi menyimpan salinan peran untuk jejak, tapi
 *   peran OTORITATIF selalu dibaca dari tabel users (lihat resolveSession) —
 *   tidak pernah ditebak dari path/query, kalau tidak request ke
 *   /admin bisa memaksa jadi admin dan melewati RBAC. Ganti peran hanya lewat
 *   endpoint eksplisit POST /auth/dev-role yang sengaja ada cuma di DEV MODE.
 *   TIDAK ADA mode tamu / localStorage — data tetap di Postgres, history
 *   nempel di akun, RLS tetap aktif.
 *
 * Jalur produksi (tanpa DEV_MODE): semua sesi lewat Google OAuth. Pesan galat
 * yang dikirim ke peramban sengaja berupa KODE, bukan pesan mentah dari Google
 * (mis. "invalid_grant", "redirect_uri_mismatch"); halaman /login yang
 * menerjemahkannya menjadi kalimat untuk pengguna.
 */

const COOKIE = 'seleksiin_sid';
const SESSION_DAYS = 7;

/** Kode kegagalan masuk yang dikenali halaman /login. */
export type LoginErrorCode =
  | 'belum_diatur'
  | 'dibatalkan'
  | 'kedaluwarsa'
  | 'nonaktif'
  | 'email_tidak_terverifikasi'
  | 'gagal';

function loginGagal(res: Response, kode: LoginErrorCode, next?: string): void {
  const q = new URLSearchParams({ error: kode });
  if (next && next.startsWith('/')) q.set('next', next);
  res.redirect(302, `/login?${q.toString()}`);
}

export function devMode(): boolean { return config.DEV_MODE; }

function hash(token: string): string { return createHash('sha256').update(token).digest('hex'); }

async function createSession(res: Response, user: SessionUser): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expires = plusHours(SESSION_DAYS * 24);
  await systemPool.query(
    'INSERT INTO public.sessions(token_hash,user_id,role,expires_at) VALUES($1,$2,$3,$4)',
    [hash(token), user.id, user.role, expires],
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    path: '/',
    expires,
  });
}

async function findOrCreateDevUser(email: string, name: string, role: 'admin' | 'hrd'): Promise<SessionUser> {
  const r = await systemPool.query(
    `INSERT INTO public.users(email,name,role) VALUES($1,$2,$3)
     ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name
     RETURNING id,email,name,role`, [email, name, role],
  );
  return r.rows[0] as SessionUser;
}

export async function loginDev(req: Request, res: Response): Promise<void> {
  if (!devMode()) { res.status(400).json({ error: { code: 'VALIDATION', message: 'Masuk otomatis tidak tersedia. Silakan masuk dengan Google.' } }); return; }
  const wantAdmin = req.query.dev_role === 'admin' || req.body?.dev_role === 'admin';
  const u = wantAdmin
    ? await findOrCreateDevUser(config.ADMIN_EMAILS[0] ?? 'admin@seleksiin.local', 'Administrator', 'admin')
    : await findOrCreateDevUser(config.DEV_USER_EMAIL, config.DEV_USER_NAME, 'hrd');
  await createSession(res, u);
  await audit(u.id, 'auth.login_dev', 'user', u.id, { role: u.role });
  res.json({ ok: true, user: u });
}

/** Daftar origin yang boleh dipakai menyusun redirect_uri. APP_URL selalu ikut,
 *  ditambah OAUTH_ORIGINS. Google menolak redirect_uri yang tidak persis sama
 *  dengan yang didaftarkan, jadi origin yang tidak ada di sini tidak boleh
 *  dipakai walau datang dari query / header Host. */
function allowedOrigins(): string[] {
  return [config.APP_URL, ...config.OAUTH_ORIGINS];
}

const norm = (o: string) => o.trim().replace(/\/$/, '').toLowerCase();

/**
 * Tentukan origin yang dipakai untuk redirect_uri.
 *
 * Web memproksi /api/v1/* ke API, jadi `req.headers.host` di sisi API biasanya
 * berisi 127.0.0.1:3001, BUKAN alamat yang terlihat di peramban. Karena itu
 * halaman login mengirim `origin` secara eksplisit, dan nilainya tetap
 * disaring terhadap daftar putih. Header X-Forwarded-* jadi cadangan.
 */
export function resolveOrigin(req?: Request): string {
  const daftar = allowedOrigins();
  const kandidat: string[] = [];
  const q = req?.query?.origin;
  if (typeof q === 'string') kandidat.push(q);
  const fwdHost = req?.get('x-forwarded-host');
  const fwdProto = req?.get('x-forwarded-proto');
  if (fwdHost) kandidat.push(`${fwdProto ?? 'https'}://${fwdHost}`);
  const host = req?.get('host');
  if (host) kandidat.push(host);
  for (const k of kandidat) {
    const n = norm(k);
    const cocok = daftar.find((o) => norm(o) === n || norm(o.replace(/^https?:\/\//, '')) === n);
    if (cocok) return cocok;
  }
  return config.APP_URL;
}

function redirectUri(origin: string): string {
  return `${origin}/api/v1/auth/google/callback`;
}

/** Alamat login Google penuh; web memakai ini untuk mengalihkan peramban. */
export function googleAuthUrl(origin: string, state?: string): string {
  const p = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    include_granted_scopes: 'true',
    prompt: 'select_account',
  });
  if (state) p.set('state', state);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

type UserRow = SessionUser & { active: boolean };

/**
 * Upsert user dari identitas Google. Pendaftaran TERBUKA by design: akun Google
 * baru (email terverifikasi) langsung dibuat sebagai `hrd`. `ADMIN_EMAILS` hanya
 * bootstrap — email di daftar itu dipaksa `admin`, dan hanya itu yang boleh
 * mengubah peran saat login.
 *
 * Peran SELANJUTNYA TIDAK ditimpa setiap login: setelah baris ada, kolom role
 * di tabel `users` yang menentukan, sehingga promosi hrd -> admin yang dilakukan
 * manual di panel User tetap berlaku dan tidak kembali saat user login lagi.
 */
async function upsertGoogleUser(sub: string, email: string, name: string): Promise<UserRow> {
  const bootstrapAdmin = config.ADMIN_EMAILS.includes(email);
  const r = await systemPool.query(
    `INSERT INTO public.users(email,name,google_sub,role) VALUES($1,$2,$3,$4)
     ON CONFLICT (email) DO UPDATE SET
       name = EXCLUDED.name,
       google_sub = EXCLUDED.google_sub,
       role = CASE WHEN $5::boolean THEN 'admin' ELSE public.users.role END
     RETURNING id,email,name,role,active`,
    [email, name, sub, bootstrapAdmin ? 'admin' : 'hrd', bootstrapAdmin],
  );
  return r.rows[0] as UserRow;
}

/** Verifikasi Google ID token lalu upsert user (dipakai saat kredensial sudah ada). */
export async function loginGoogle(req: Request, res: Response): Promise<void> {
  if (devMode()) { await loginDev(req, res); return; }
  const credential = req.body?.credential;
  if (!credential) { res.status(400).json({ error: { code: 'VALIDATION', message: 'Permintaan masuk tidak lengkap.' } }); return; }
  try {
    const client = new OAuth2Client(config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET);
    const ticket = await client.verifyIdToken({ idToken: credential, audience: config.GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    if (!p?.email || !p.email_verified) throw new Error('Email Google tidak terverifikasi');
    const email = p.email.toLowerCase();
    const u = await upsertGoogleUser(p.sub, email, p.name ?? email.split('@')[0]);
    if (!u.active) { res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Akun dinonaktifkan.' } }); return; }
    await createSession(res, u);
    await audit(u.id, 'auth.login_google', 'user', u.id, { role: u.role });
    res.json({ ok: true, user: { id: u.id, email: u.email, name: u.name, role: u.role } });
  } catch (e) {
    // Pesan teknis Google (mis. "Token used too late") hanya ke log server;
    // pengguna menerima kalimat yang bisa ditindaklanjuti.
    console.error('[auth] verifikasi ID token gagal:', (e as Error).message);
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Masuk dengan Google gagal. Coba lagi, atau hubungi admin bila masih gagal.',
      },
    });
  }
}

/** Upsert user Google lalu buat sesi. Dipakai oleh alur authorization-code. */
async function signInWithGoogle(sub: string, email: string, name: string): Promise<{ user: SessionUser; ok: boolean; alasan?: string }> {
  const u = await upsertGoogleUser(sub, email, name);
  if (!u.active) return { user: u, ok: false, alasan: 'Akun dinonaktifkan.' };
  return { user: u, ok: true };
}

/**
 * GET /auth/google — mulai login. Memakai alur authorization code dengan
 * redirect (bukan popup + ID token), karena itu yang cocok untuk domain publik
 * dan tidak butuh JavaScript tambahan di sisi klien.
 */
export async function googleStart(req: Request, res: Response): Promise<void> {
  if (devMode()) { res.redirect(302, '/'); return; }
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
    // Salah konfigurasi server, bukan salah pengguna: tampilkan pesan yang
    // menyuruh menghubungi admin, jangan melempar peramban ke Google.
    console.error('[auth] GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diisi; login Google tidak bisa dimulai.');
    loginGagal(res, 'belum_diatur');
    return;
  }
  const state = randomBytes(16).toString('base64url');
  const kembali = typeof req.query.next === 'string' && req.query.next.startsWith('/') ? req.query.next : '/';
  const origin = resolveOrigin(req);
  const cookieOpts = { httpOnly: true, secure: config.isProd, sameSite: 'lax' as const, path: '/', maxAge: 10 * 60 * 1000 };
  // Disimpan sebagai satu blob base64url, bukan join('|'): `next` boleh berisi
  // karakter apa pun tanpa merusak pemisah. Origin ikut disimpan supaya
  // callback memakai redirect_uri yang sama persis dengan saat memulai alur —
  // beda satu karakter saja dan Google menolak dengan redirect_uri_mismatch.
  const stateBlob = Buffer.from(JSON.stringify({ state, kembali, origin })).toString('base64url');
  res.cookie('seleksiin_oauth', stateBlob, cookieOpts);
  res.redirect(302, googleAuthUrl(origin, state));
}

/** GET /auth/google/callback — tukar code, buat sesi, kembali ke aplikasi. */
export async function googleCallback(req: Request, res: Response): Promise<void> {
  if (devMode()) { res.redirect(302, '/'); return; }
  const { code, state, error } = req.query as Record<string, string | undefined>;
  if (error) { loginGagal(res, error === 'access_denied' ? 'dibatalkan' : 'gagal'); return; }
  if (!code) { loginGagal(res, 'gagal'); return; }

  // state harus cocok dengan cookie — mencegah CSRF pada alur OAuth.
  let simpan: { state: string; kembali: string; origin: string };
  try {
    simpan = JSON.parse(Buffer.from(String(req.cookies?.seleksiin_oauth ?? ''), 'base64url').toString('utf8'));
  } catch {
    loginGagal(res, 'kedaluwarsa'); return;
  }
  if (!simpan?.state || simpan.state !== state) { loginGagal(res, 'kedaluwarsa'); return; }
  res.clearCookie('seleksiin_oauth', { path: '/' });
  const origin = simpan.origin || resolveOrigin(req);

  try {
    const client = new OAuth2Client(config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET);
    const { tokens } = await client.getToken({ code, redirect_uri: redirectUri(origin) });
    if (!tokens.id_token) throw new Error('Google tidak mengirim id_token');
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    if (!p?.email || !p.email_verified) throw new Error('Email Google tidak terverifikasi');
    const email = p.email.toLowerCase();
    const hasil = await signInWithGoogle(p.sub, email, p.name ?? email.split('@')[0]);
    if (!hasil.ok) { loginGagal(res, 'nonaktif', simpan.kembali); return; }
    await createSession(res, hasil.user);
    await audit(hasil.user.id, 'auth.login_google', 'user', hasil.user.id, { role: hasil.user.role, via: 'redirect' });
    res.redirect(302, simpan.kembali || '/');
  } catch (e) {
    // Alasan sebenarnya (mis. invalid_grant, redirect_uri_mismatch) hanya untuk
    // log server; pengguna cukup diberi tahu bahwa masuk gagal.
    console.error('[auth] callback google gagal:', (e as Error).message);
    loginGagal(res, 'gagal', simpan.kembali);
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  const token = req.cookies?.[COOKIE];
  if (token) await systemPool.query('DELETE FROM public.sessions WHERE token_hash=$1', [hash(token)]);
  res.clearCookie(COOKIE, { path: '/' });

  // Peramban memanggil ini lewat fetch, jadi balasan JSON adalah yang utama.
  // Saat dibuka langsung (mis. tautan "keluar"), arahkan ke halaman masuk.
  const mauRedirect = req.method === 'GET' || String(req.headers.accept ?? '').includes('text/html');
  if (mauRedirect) { res.redirect(302, '/login'); return; }
  res.json({ ok: true });
}

export async function resolveSession(req: Request): Promise<SessionUser | null> {
  const token = req.cookies?.[COOKIE];
  if (token) {
    const r = await systemPool.query(
      `SELECT u.id,u.email,u.name,u.role,u.active FROM public.sessions s
       JOIN public.users u ON u.id=s.user_id
       WHERE s.token_hash=$1 AND s.expires_at > now()`, [hash(token)],
    );
    // Peran diambil DARI TABEL USERS, bukan dari salinan di sesi: promosi
    // hrd -> admin (manual di panel User) langsung berlaku tanpa login ulang,
    // dan penurunan peran / penonaktifan juga berefek seketika.
    if (r.rows[0]?.active) return r.rows[0] as SessionUser;
  }
  // DEV MODE: auto-login transparan SELALU sebagai HRD (peran terkunci).
  // Naik ke Admin hanya lewat POST /auth/dev-role (eksplisit, tercatat audit).
  if (devMode()) {
    const r = await systemPool.query('SELECT id,email,name,role FROM public.users WHERE email=$1', [config.DEV_USER_EMAIL]);
    if (r.rows[0]) return r.rows[0] as SessionUser;
  }
  return null;
}

/** Khusus DEV MODE: ganti peran secara eksplisit (untuk menguji panel /admin). */
export async function switchDevRole(req: Request, res: Response): Promise<void> {
  if (!devMode()) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Halaman tidak ditemukan.' } }); return; }
  const want: 'admin' | 'hrd' = req.body?.role === 'admin' ? 'admin' : 'hrd';
  const email = want === 'admin' ? (config.ADMIN_EMAILS[0] ?? 'admin@seleksiin.local') : config.DEV_USER_EMAIL;
  const u = want === 'admin'
    ? await findOrCreateDevUser(email, 'Administrator', 'admin')
    : await findOrCreateDevUser(email, config.DEV_USER_NAME, 'hrd');
  await createSession(res, u);
  await audit(u.id, 'auth.dev_role', 'user', u.id, { role: want });
  res.json({ ok: true, user: u });
}

declare global {
  namespace Express { interface Request { user?: SessionUser } }
}

export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Endpoint publik: health, halaman login, dan alur OAuth (mulai + callback)
  // tidak boleh disaring sesi — kalau disaring, pengguna tak bisa login sama sekali.
  const publik =
    req.path === '/api/v1/health' || req.path === '/health' ||
    req.path === '/api/v1/auth/login' || req.path === '/api/v1/auth/google' ||
    req.path === '/api/v1/auth/google/callback' || req.path === '/api/v1/auth/dev-role';
  if (publik) { next(); return; }
  try {
    const u = await resolveSession(req);
    if (!u) { res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Sesi Anda sudah berakhir. Silakan masuk kembali.' } }); return; }
    req.user = u;
    next();
  } catch (e) { next(e); }
}

export function requireRole(...roles: Array<'admin' | 'hrd'>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Akses ditolak untuk peran ini.' } });
      return;
    }
    next();
  };
}

/** Audit log (login, kriteria, override, export, transfer, setting, dll). */
export async function audit(userId: string | null, action: string, entity: string, entityId: string | null, meta: object = {}): Promise<void> {
  try {
    // INSERT bypass RLS lewat owner pool? Tidak: policy p_audit_* mengizinkan
    // user yang bersangkutan. Untuk aksi sistem (retention) pakai admin pertama.
    await systemPool.query(
      'INSERT INTO public.audit_logs(user_id,action,entity,entity_id,meta) VALUES($1,$2,$3,$4,$5)',
      [userId, action, entity, entityId, JSON.stringify(meta)],
    );
  } catch { /* audit gagal tidak boleh menggagalkan aksi utama */ }
}

/** Audit yang dijalankan di dalam transaksi ber-RLS. */
export async function auditTx(c: pg.PoolClient, userId: string, action: string, entity: string, entityId: string | null, meta: object = {}): Promise<void> {
  await c.query('INSERT INTO public.audit_logs(user_id,action,entity,entity_id,meta) VALUES($1,$2,$3,$4,$5)',
    [userId, action, entity, entityId, JSON.stringify(meta)]);
}
