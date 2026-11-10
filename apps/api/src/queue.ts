import { PgBoss } from 'pg-boss';
import { config } from '../../../scripts/env.ts';
import { systemPool } from './db.ts';
import { events } from './events.ts';

/**
 * pg-boss berjalan di PostgreSQL yang sama (tanpa Redis).
 * Queue: extract-cv (satu job = satu kandidat), cleanup-temp, retention.
 *
 * worker -> API lintas proses: LISTEN/NOTIFY. Worker mem-publish event SSE
 * lewat `pg_notify('seleksiin_event', json)`, API meneruskan ke EventBus.
 */
export const QUEUE = {
  EXTRACT: 'extract-cv',
  CLEANUP: 'cleanup-temp',
  RETENTION: 'retention',
} as const;

export interface ExtractJob {
  candidate_id: string;
  batch_id: string;
  job_id: string;
  owner_id: string;
}

// Pakai koneksi owner (boleh membuat schema pgboss). Role app juga boleh CREATE,
// tapi owner lebih aman untuk bootstrap schema pg-boss.
export const boss = new PgBoss({ connectionString: config.DATABASE_URL });

let listening = false;
let listenerClient: any = null;

/** Dipanggil sekali saat API start: mulai boss + dengarkan NOTIFY dari worker. */
export async function startBoss(): Promise<void> {
  boss.on('error', (e: Error) => console.error('[pg-boss]', e.message.slice(0, 200)));
  await boss.start();
  await Promise.all([
    // Retry exponential backoff untuk error sesaat (timeout / rate limit AI).
    // expireInSeconds 300 = job macet ditandai timeout lalu diulang.
    boss.createQueue(QUEUE.EXTRACT, {
      retryLimit: 3, retryDelay: 5, retryBackoff: true, retryDelayMax: 300,
      expireInSeconds: 300, retentionSeconds: 14 * 24 * 3600,
    }).catch(() => {}),
    boss.createQueue(QUEUE.CLEANUP, { retryLimit: 2, expireInSeconds: 120 }).catch(() => {}),
    boss.createQueue(QUEUE.RETENTION, { retryLimit: 2, expireInSeconds: 300 }).catch(() => {}),
  ]);
  await startNotifyListener();
  await scheduleMaintenance();
}

async function startNotifyListener(): Promise<void> {
  if (listening) return;
  listening = true;
  listenerClient = await systemPool.connect();
  await listenerClient.query('LISTEN seleksiin_event');
  listenerClient.on('notification', (msg: any) => {
    if (msg.channel !== 'seleksiin_event' || !msg.payload) return;
    try {
      const p = JSON.parse(msg.payload);
      events.emit(p.job_id, p.event, p.data);
    } catch { /* payload rusak diabaikan */ }
  });
  listenerClient.on('error', () => { listening = false; });
}

/** Jadwal sapuan file sementara & retensi (idempoten). */
async function scheduleMaintenance(): Promise<void> {
  await boss.schedule(QUEUE.CLEANUP, '*/30 * * * *', {}, { key: 'cleanup', singletonKey: 'cleanup' }).catch(() => {});
  await boss.schedule(QUEUE.RETENTION, '0 2 * * *', {}, { key: 'retention', singletonKey: 'retention', tz: 'Asia/Jakarta' }).catch(() => {});
}

/** Kirim event lintas proses (dipanggil worker). */
export async function publish(jobId: string, event: string, data: unknown): Promise<void> {
  // Emit lokal dulu (kalau API & worker satu proses saat dev).
  events.emit(jobId, event, data);
  try {
    await systemPool.query('SELECT pg_notify($1, $2)', [
      'seleksiin_event', JSON.stringify({ job_id: jobId, event, data }),
    ]);
  } catch { /* NOTIFY gagal tidak boleh menggagalkan pemrosesan CV */ }
}

export async function stopBoss(): Promise<void> {
  try { await listenerClient?.query('UNLISTEN seleksiin_event'); } catch { /* noop */ }
  try { listenerClient?.release(); } catch { /* noop */ }
  listening = false;
  await boss.stop({ graceful: false, timeout: 5000 }).catch(() => {});
}
