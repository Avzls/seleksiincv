import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../../../scripts/env.ts';
import { systemPool } from './db.ts';
import { publish } from './queue.ts';
import { audit } from './auth.ts';
/**
 * Kerja sistem yang TIDAK punya konteks user HRD: worker antrean, disk,
 * cleanup file sementara, retensi. Semua query lewat `systemPool` (owner),
 * bukan `pool` ber-RLS — sesuai catatan di db.ts.
 */

export async function diskUsage(): Promise<{ used_pct: number; bytes: number; warn: number; block: number }> {
  const warn = Number(await getSettingNum('disk_warn_pct', config.DISK_WARN_PCT));
  const block = Number(await getSettingNum('disk_block_pct', config.DISK_BLOCK_PCT));
  let bytes = 0;
  try {
    const entries = await fs.readdir(config.TEMP_DIR, { withFileTypes: true });
    for (const e of entries) if (e.isFile()) bytes += (await fs.stat(path.join(config.TEMP_DIR, e.name))).size;
  } catch { /* folder belum ada = 0 */ }
  // Pakai kapasitas volume sebagai dasar persentase (batas kuota folder
  // sementara dihitung terpisah lewat MAX_FILE_MB * jumlah file).
  let total = 0;
  try { const st = await fs.statfs?.(config.TEMP_DIR); total = st ? Number(st.blocks) * Number(st.bsize) : 0; } catch { /* noop */ }
  const pct = total > 0 ? Math.min(100, (bytes / total) * 100) : 0;
  return { used_pct: Math.round(pct * 10) / 10, bytes, warn, block };
}

async function getSettingNum(key: string, fallback: number): Promise<number> {
  const r = await systemPool.query('SELECT value FROM public.settings WHERE key=$1', [key]);
  return Number(r.rows[0]?.value ?? fallback);
}

export async function getSetting<T = any>(key: string, fallback: T): Promise<T> {
  const r = await systemPool.query('SELECT value FROM public.settings WHERE key=$1', [key]);
  return (r.rows[0]?.value ?? fallback) as T;
}

/** Ambil satu baris lengkap (owner, tanpa RLS). */
export async function one<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const r = await systemPool.query(sql, params);
  return (r.rows[0] ?? null) as T | null;
}

export async function all<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const r = await systemPool.query(sql, params);
  return r.rows as T[];
}

/** Biaya AI per batch (numeric -> number). */
export async function batchCost(batchId: string): Promise<number> {
  const r = await systemPool.query('SELECT COALESCE(SUM(cost_usd),0)::float8 AS c FROM public.ai_usage WHERE batch_id=$1', [batchId]);
  return Number(r.rows[0]?.c ?? 0);
}

/** Tandai batch paused + notifikasi SSE + audit (alasan wajib, jujur). */
export async function pauseBatch(batchId: string, reason: string): Promise<void> {
  const b = await one<{ job_id: string; status: string }>(
    'SELECT job_id,status FROM public.upload_batches WHERE id=$1', [batchId]);
  if (!b || b.status === 'done' || b.status === 'cancelled') return;
  await systemPool.query(
    `UPDATE public.upload_batches SET status='paused', pause_reason=$2 WHERE id=$1 AND status NOT IN ('done','cancelled')`,
    [batchId, reason],
  );
  await publish(b.job_id, 'batch.paused', { batch_id: batchId, reason });
  const admin = await one<{ id: string }>("SELECT id FROM public.users WHERE role='admin' ORDER BY created_at LIMIT 1");
  await audit(admin?.id ?? null, 'batch.auto_pause', 'upload_batch', batchId, { reason });
}

/** Hapus file sementara yang sudah lewat TTL atau tidak punya job aktif. */
export async function cleanupTemp(sweepAll = false): Promise<{ deleted: number; bytes: number }> {
  await fs.mkdir(config.TEMP_DIR, { recursive: true });
  const rows = sweepAll
    ? await all<{ id: string; path: string; candidate_id: string }>('SELECT id,path,candidate_id FROM public.temp_files')
    : await all<{ id: string; path: string; candidate_id: string }>(
      'SELECT id,path,candidate_id FROM public.temp_files WHERE expires_at < now()');
  let deleted = 0, bytes = 0;
  for (const r of rows) {
    // Kalau sapu saat start, jangan hapus file milik kandidat yang masih antre/diproses.
    if (sweepAll) {
      const c = await one<{ process_status: string }>('SELECT process_status FROM public.candidates WHERE id=$1', [r.candidate_id]);
      if (c && (c.process_status === 'queued' || c.process_status === 'processing')) continue;
    }
    try { const st = await fs.stat(r.path); bytes += st.size; await fs.unlink(r.path); } catch { /* sudah hilang */ }
    await systemPool.query('DELETE FROM public.temp_files WHERE id=$1', [r.id]);
    deleted++;
  }
  return { deleted, bytes };
}

/** Retensi: anonimkan kandidat X hari setelah lowongan ditutup. */
export async function runRetention(): Promise<{ anonim: number }> {
  const days = Number(await getSettingNum('retention_days', config.RETENTION_DAYS));
  const r = await systemPool.query(
    `UPDATE public.candidates c
     SET name = '[Dihapus]', source_filename = '[Dihapus]', contact_enc = NULL,
         content_hash = '', anonymized_at = now()
     FROM public.jobs j
     WHERE j.id = c.job_id AND j.status = 'closed'
       AND j.closed_at < now() - ($1::int * interval '1 day')
       AND c.anonymized_at IS NULL`, [days]);
  const admin = await one<{ id: string }>("SELECT id FROM public.users WHERE role='admin' ORDER BY created_at LIMIT 1");
  await audit(admin?.id ?? null, 'retention.run', 'system', null, { anonim: r.rowCount ?? 0, days });
  return { anonim: r.rowCount ?? 0 };
}

/** Info mesin untuk dashboard Admin. */
export function machineInfo() {
  return {
    host: os.hostname(), platform: process.platform, node: process.version,
    tz: config.TZ, mem_total_mb: Math.round(os.totalmem() / 1048576),
    mem_free_mb: Math.round(os.freemem() / 1048576),
    uptime_s: Math.round(process.uptime()),
  };
}
