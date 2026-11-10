import type { Response } from 'express';

/**
 * Server-Sent Events. Satu koneksi per lowongan, banyak subscriber.
 *
 * Catatan arsitektur: API dan worker adalah PROSES TERPISAH (PM2). Supaya
 * event worker tetap sampai ke klien tanpa Redis, worker mengirim NOTIFY
 * `seleksiin_event` via PostgreSQL LISTEN/NOTIFY; API mendengarkan dan
 * meneruskan ke koneksi SSE. Lihat queue.ts / worker.ts.
 */
type Client = { jobId: string; res: Response; id: number };

class EventBus {
  private clients = new Map<number, Client>();
  private seq = 0;

  add(jobId: string, res: Response): () => void {
    const id = ++this.seq;
    this.clients.set(id, { jobId, res, id });
    res.write(': connected\n\n');
    return () => {
      this.clients.delete(id);
      try { res.end(); } catch { /* sudah putus */ }
    };
  }

  /** Kirim ke semua subscriber lowongan. Abaikan koneksi yang sudah putus. */
  emit(jobId: string, event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of [...this.clients.values()]) {
      if (c.jobId !== jobId) continue;
      try { c.res.write(payload); } catch { this.clients.delete(c.id); }
    }
  }

  /** Heartbeat 20 detik supaya proxy tidak memutus koneksi diam. */
  startHeartbeat(): NodeJS.Timeout {
    return setInterval(() => {
      for (const c of [...this.clients.values()]) {
        try { c.res.write(': ping\n\n'); } catch { this.clients.delete(c.id); }
      }
    }, 20_000).unref();
  }

  count(): number { return this.clients.size; }
}

export const events = new EventBus();
