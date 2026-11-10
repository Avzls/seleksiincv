import type { Router } from 'express';
import { z } from 'zod';
import { h, apiError, pageArgs } from './helpers.ts';
import { auditTx } from '../auth.ts';
import { boss, QUEUE } from '../queue.ts';
import { diskUsage, machineInfo, one } from '../system.ts';
import { config } from '../../../../scripts/env.ts';
import { formatID } from '@seleksiin/shared';

/**
 * Endpoint Admin (api.md §8).
 *
 * KERAHASIAAN: Admin TIDAK PERNAH membaca tabel `candidates` / turunannya.
 * Semua metadata lewat VIEW agregat `admin_job_summary` / `admin_usage_daily`
 * (security_barrier). RLS di 001_init.sql tidak memberi policy kandidat untuk
 * admin, jadi pelanggaran ini juga dicegah di lapis database.
 *
 * RBAC dua lapis: `requireRole('admin')` dipasang di main.ts untuk prefix
 * /api/v1/admin, DAN helper `mustAdmin()` di sini (pertahanan kalau router
 * dipasang ulang / dipakai dari konteks lain).
 */
function mustAdmin(user: { role: string }) {
  if (user.role !== 'admin') throw apiError('FORBIDDEN', 'Hanya admin.');
}

const SETTING_KEYS = [
  'model_fast', 'model_strong', 'concurrency', 'ttl_temp_hours', 'retention_days',
  'budget_limit', 'max_file_mb', 'max_pages', 'disk_warn_pct', 'disk_block_pct',
  'consent_required', 'prompt_version',
] as const;

export function mountAdmin(api: Router): void {
  // ------------------------------------------------------------- USERS
  api.get('/admin/users', h(async (_req, _res, user, c) => {
    mustAdmin(user);
    const r = await c.query(
      `SELECT id,email,name,role,active,created_at,
              (google_sub IS NOT NULL) AS google_linked
       FROM public.users ORDER BY created_at DESC`);
    return { items: r.rows.map((x: any) => ({ ...x, created_at_id: formatID(x.created_at) })) };
  }));

  api.post('/admin/users', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const b = z.object({
      email: z.string().email().max(200),
      name: z.string().min(2).max(160),
      role: z.enum(['admin', 'hrd']).default('hrd'),
    }).parse(req.body);
    const r = await c.query(
      `INSERT INTO public.users(email,name,role) VALUES($1,$2,$3)
       ON CONFLICT (email) DO NOTHING RETURNING id,email,name,role,active`,
      [b.email.toLowerCase(), b.name, b.role],
    );
    if (!r.rows[0]) throw apiError('CONFLICT', 'Email sudah terdaftar.');
    await auditTx(c, user.id, 'user.create', 'user', r.rows[0].id, { role: b.role });
    return r.rows[0];
  }));

  api.patch('/admin/users/:id', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const b = z.object({
      name: z.string().min(2).max(160).optional(),
      role: z.enum(['admin', 'hrd']).optional(),
      active: z.boolean().optional(),
    }).parse(req.body);
    const r = await c.query(
      `UPDATE public.users SET name=COALESCE($2,name), role=COALESCE($3,role), active=COALESCE($4,active)
       WHERE id=$1 RETURNING id,email,name,role,active`,
      [req.params.id, b.name ?? null, b.role ?? null, b.active ?? null],
    );
    if (!r.rows[0]) throw apiError('NOT_FOUND', 'User tidak ditemukan.');
    await auditTx(c, user.id, 'user.update', 'user', r.rows[0].id, { fields: Object.keys(b) });
    return r.rows[0];
  }));

  // ------------------------------------------------------------- LOWONGAN (metadata)
  api.get('/admin/jobs', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const { limit } = pageArgs(req);
    const r = await c.query(
      `SELECT * FROM public.admin_job_summary ORDER BY created_at DESC LIMIT $1`, [limit]);
    return {
      items: r.rows.map((x: any) => ({ ...x, created_at_id: formatID(x.created_at) })),
      catatan: 'Metadata saja. Admin tidak dapat melihat data kandidat.',
    };
  }));

  api.post('/admin/jobs/:id/transfer', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const b = z.object({
      to_user: z.string().uuid(),
      reason: z.string().trim().min(3).max(500),
    }).parse(req.body);
    await c.query('SELECT public.transfer_job($1,$2,$3,$4)', [req.params.id, b.to_user, b.reason, user.id]);
    return { ok: true };
  }));

  // ------------------------------------------------------------- PEMAKAIAN AI
  api.get('/admin/usage', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30)));
    const r = await c.query(
      `SELECT * FROM public.admin_usage_daily
       WHERE hari >= ((now() AT TIME ZONE 'Asia/Jakarta')::date - $1::int)
       ORDER BY hari DESC, model, route`, [days]);
    // ai_usage dijaga RLS per-pemilik (p_usage_owner), jadi admin membaca
    // agregatnya lewat view SECURITY DEFINER di migrasi 005 — angka total dan
    // biaya per lowongan tetap benar tanpa membuka data kandidat.
    const total = await c.query(
      `SELECT biaya_usd, tokens_in, tokens_out, reasoning_tokens, panggilan
       FROM public.admin_usage_totals`);
    const perJob = await c.query(
      `SELECT id, title, biaya_usd, panggilan FROM public.admin_usage_per_job
       ORDER BY biaya_usd DESC, title ASC LIMIT 20`);
    return { harian: r.rows, total: total.rows[0], per_lowongan: perJob.rows, hari: days, tz: 'Asia/Jakarta' };
  }));

  // ------------------------------------------------------------- SISTEM
  api.get('/admin/system', h(async (_req, _res, user) => {
    mustAdmin(user);
    const disk = await diskUsage();
    const stats: Record<string, any> = {};
    for (const q of [QUEUE.EXTRACT, QUEUE.CLEANUP, QUEUE.RETENTION]) {
      try { stats[q] = (await boss.getQueueStats(q)).at(-1) ?? null; } catch { stats[q] = null; }
    }
    // pg-boss v12 tidak punya tabel `workers`: pendaftaran worker ada di dalam
    // kolom jsonb `pgboss.instance.workers` (array) dan instance dianggap hidup
    // bila heartbeet-nya masih segar. Dulu query di sini menunjuk pgboss.workers
    // sehingga selalu gagal dan dashboard menampilkan "tidak diketahui".
    const worker = await one<{ workers: any[]; heartbeat_on: string; host: string; pid: number }>(
      `SELECT workers, heartbeat_on, host, pid FROM pgboss.instance
       WHERE stopped_on IS NULL AND heartbeat_on > now() - interval '2 minutes'
       ORDER BY heartbeat_on DESC LIMIT 1`).catch(() => null);
    const meja = Array.isArray(worker?.workers)
      ? worker.workers.find((w: any) => w?.queue === QUEUE.EXTRACT) ?? null
      : null;
    const workerInfo = worker
      ? {
          state: meja ? 'hidup' : 'hidup (tanpa worker extract-cv)',
          host: worker.host,
          pid: worker.pid,
          heartbeat: worker.heartbeat_on,
          concurrency: meja?.localConcurrency ?? null,
          aktif: meja?.active ?? null,
        }
      : { state: 'mati' };
    const temp = await one<{ n: number; bytes: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(size_bytes),0)::bigint AS bytes FROM public.temp_files`);
    return {
      disk, temp_files: temp, worker: workerInfo,
      antrean: {
        menunggu: Number(stats[QUEUE.EXTRACT]?.queuedCount ?? 0),
        aktif: Number(stats[QUEUE.EXTRACT]?.activeCount ?? 0),
        gagal: Number(stats[QUEUE.EXTRACT]?.failedCount ?? 0),
      },
      mesin: machineInfo(),
      mode: config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET ? 'Login Google aktif' : 'Login Google belum diatur',
    };
  }));

  // ------------------------------------------------------------- SETTINGS
  api.get('/admin/settings', h(async (_req, _res, user, c) => {
    mustAdmin(user);
    const r = await c.query('SELECT key,value,updated_at FROM public.settings ORDER BY key');
    const out: Record<string, unknown> = {};
    for (const row of r.rows) out[row.key] = row.value;
    return { items: out, kunci_diizinkan: SETTING_KEYS, tz: 'Asia/Jakarta' };
  }));

  api.put('/admin/settings', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const b = z.record(z.string(), z.unknown()).parse(req.body ?? {});
    const keys = Object.keys(b).filter((k) => (SETTING_KEYS as readonly string[]).includes(k));
    if (!keys.length) throw apiError('VALIDATION', 'Tidak ada pengaturan yang dikenal.');
    for (const k of keys) {
      await c.query(
        `INSERT INTO public.settings(key,value,updated_by) VALUES($1,$2,$3)
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [k, JSON.stringify(b[k]), user.id],
      );
    }
    await auditTx(c, user.id, 'settings.update', 'setting', null, { keys });
    return { diubah: keys, catatan: 'Concurrency & model dibaca worker saat start ulang; TTL/retensi langsung dipakai job berikutnya.' };
  }));

  // ------------------------------------------------------------- AUDIT
  api.get('/admin/audit-logs', h(async (req, _res, user, c) => {
    mustAdmin(user);
    const { limit, cursor } = pageArgs(req);
    const params: any[] = [];
    let where = 'WHERE 1=1';
    if (req.query.user) { params.push(req.query.user); where += ` AND a.user_id=$${params.length}::uuid`; }
    if (req.query.action) { params.push(`%${req.query.action}%`); where += ` AND a.action ILIKE $${params.length}`; }
    if (cursor) { params.push(cursor.ts, cursor.id); where += ` AND (a.at, a.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`; }
    params.push(limit + 1);
    const r = await c.query(
      `SELECT a.id,a.action,a.entity,a.entity_id,a.meta,a.at,u.email,u.name
       FROM public.audit_logs a LEFT JOIN public.users u ON u.id=a.user_id
       ${where} ORDER BY a.at DESC, a.id DESC LIMIT $${params.length}`, params);
    const items = r.rows.slice(0, limit);
    const next = r.rows.length > limit ? r.rows[limit - 1] : null;
    return {
      items: items.map((x: any) => ({ ...x, at_id: formatID(x.at) })),
      nextCursor: next ? Buffer.from(`${new Date(next.at).toISOString()}|${next.id}`).toString('base64url') : null,
    };
  }));
}
