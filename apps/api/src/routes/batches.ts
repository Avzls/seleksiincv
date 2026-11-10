import type { Router, Request, Response } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../../../../scripts/env.ts';
import { h, param, apiError, ownJob, pageArgs, encodeCursor } from './helpers.ts';
import { auditTx } from '../auth.ts';
import { withUser } from '../db.ts';
import { contentHash, plusHours, formatID, BatchModeSchema } from '@seleksiin/shared';
import { mimeFromName, ALLOWED_EXT } from '../reader.ts';
import { events } from '../events.ts';
import { boss, QUEUE, publish, type ExtractJob } from '../queue.ts';
import { diskUsage, batchCost } from '../system.ts';
import { batasiLaju } from '../rate-limit.ts';

/**
 * Upload & batch (api.md §5) + SSE (api.md §6).
 *
 * Satu file = satu request (progress per file di klien). File DISIMPAN
 * SEMENTARA di luar web root, dihapus worker di `finally`. Tidak ada endpoint
 * untuk mengunduh/melihat CV asli.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_FILE_MB * 1024 * 1024, files: 1 },
});

const batchBody = z.object({
  mode: BatchModeSchema.default('seimbang'),
  scan_ai_enabled: z.boolean().default(true),
  /** Persetujuan pemrosesan AI (keputusan terbuka plan.md §7, catatan legal/DPO). */
  consent: z.boolean().optional().default(false),
});

async function ownBatch(c: any, id: string) {
  const r = await c.query('SELECT * FROM public.upload_batches WHERE id=$1', [id]);
  if (!r.rows[0]) throw apiError('NOT_FOUND', 'Batch tidak ditemukan.');
  return r.rows[0];
}

export function mountBatches(api: Router): void {
  // Batas per pengguna (bukan per IP) supaya satu orang tidak bisa membanjiri
  // antrean. Unggahan bersifat satu berkas per request, jadi batasnya longgar
  // tetapi tetap ada plafonnya.
  const batasBerkas = batasiLaju({
    nama: 'unggah-berkas', windowMs: 10 * 60 * 1000, max: 1500,
    kunci: (req) => req.user?.id,
    pesan: 'Unggahan terlalu cepat. Tunggu sebentar, lalu lanjutkan lagi.',
  });
  const batasBatch = batasiLaju({
    nama: 'buat-batch', windowMs: 60 * 60 * 1000, max: 120,
    kunci: (req) => req.user?.id,
    pesan: 'Terlalu banyak batch baru dalam waktu singkat. Coba lagi nanti.',
  });

  // ---------------------------------------------------------------- BATCH
  api.post('/jobs/:id/batches', batasBatch, h(async (req, _res, user, c) => {
    const j = await ownJob(c, req.params.id);
    const b = batchBody.parse(req.body ?? {});
    if (config.CONSENT_REQUIRED && !b.consent) {
      throw apiError('VALIDATION', 'Persetujuan pemrosesan CV dengan AI wajib dicentang.');
    }
    const r = await c.query(
      `INSERT INTO public.upload_batches(job_id,mode,scan_ai_enabled,consent_at)
       VALUES($1,$2,$3, CASE WHEN $4::boolean THEN now() ELSE NULL END) RETURNING *`,
      [j.id, b.mode, b.scan_ai_enabled, b.consent],
    );
    await auditTx(c, user.id, 'batch.create', 'upload_batch', r.rows[0].id,
      { mode: b.mode, scan_ai_enabled: b.scan_ai_enabled, consent: b.consent });
    return r.rows[0];
  }));

  /** Satu file per request. Validasi tipe + ukuran + disk, lalu simpan sementara. */
  api.post('/batches/:id/files', batasBerkas, upload.single('file'), h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    if (b.status !== 'uploading') throw apiError('CONFLICT', 'Batch sudah dimulai, tidak bisa ditambah file.');
    const f = (req as any).file as Express.Multer.File | undefined;
    if (!f) throw apiError('VALIDATION', 'File wajib dikirim dengan field "file".');

    const ext = path.extname(f.originalname).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      throw apiError('VALIDATION', `Jenis file tidak didukung (${ext || 'tanpa ekstensi'}). Pakai PDF, DOCX, JPG, atau PNG.`);
    }
    const maxBytes = config.MAX_FILE_MB * 1024 * 1024;
    if (f.size > maxBytes) throw apiError('VALIDATION', `Ukuran melebihi ${config.MAX_FILE_MB} MB.`);

    const disk = await diskUsage();
    if (disk.used_pct >= disk.block) {
      throw apiError('DISK_FULL', 'Penyimpanan sementara penuh. Hapus batch lama atau tunggu pembersihan otomatis.');
    }

    const hash = contentHash(f.buffer);
    const dup = await c.query(
      'SELECT id FROM public.candidates WHERE job_id=$1 AND content_hash=$2 LIMIT 1',
      [b.job_id, hash],
    );
    const duplicate = dup.rows.length > 0;

    // Duplikat tidak dibuatkan kandidat baru: file yang sama persis
    // (content_hash) dalam satu lowongan hanya diproses sekali. Tanpa ini,
    // setiap unggahan ulang memakan satu slot antrean dan satu panggilan AI.
    if (duplicate) {
      return {
        candidate_id: dup.rows[0].id,
        duplicate: true,
        disk_warning: null,
        message: 'File ini sudah pernah diunggah untuk lowongan ini.',
      };
    }

    await fs.mkdir(config.TEMP_DIR, { recursive: true });
    const stored = path.join(config.TEMP_DIR, `${randomUUID()}${ext}`);
    await fs.writeFile(stored, f.buffer, { mode: 0o600 });

    const mime = mimeFromName(f.originalname);
    const cand = await c.query(
      `INSERT INTO public.candidates(job_id,batch_id,source_filename,content_hash,process_status)
       VALUES($1,$2,$3,$4,'queued') RETURNING id`,
      [b.job_id, b.id, f.originalname.slice(0, 255), hash],
    );
    const candidateId: string = cand.rows[0].id;
    await c.query(
      `INSERT INTO public.temp_files(candidate_id,path,size_bytes,mime,expires_at)
       VALUES($1,$2,$3,$4,$5)`,
      [candidateId, stored, f.size, mime, plusHours(config.TTL_TEMP_HOURS)],
    );
    await c.query('UPDATE public.upload_batches SET total = total + 1 WHERE id=$1', [b.id]);
    await auditTx(c, user.id, 'batch.file', 'candidate', candidateId,
      { duplicate, size: f.size, ext });

    return { candidate_id: candidateId, duplicate, disk_warning: disk.used_pct >= disk.warn ? disk.used_pct : null };
  }));

  /** Mulai: antrekan SEMUA kandidat queued. Satu job = satu kandidat. */
  api.post('/batches/:id/start', h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    if (b.status === 'running') throw apiError('CONFLICT', 'Batch sudah berjalan.');
    if (b.status === 'cancelled' || b.status === 'done') throw apiError('CONFLICT', 'Batch sudah selesai/dibatalkan.');
    const rows = await c.query(
      `SELECT id FROM public.candidates WHERE batch_id=$1 AND process_status='queued' ORDER BY created_at, id`, [b.id]);
    if (!rows.rowCount) throw apiError('CONFLICT', 'Belum ada CV yang diunggah.');

    await c.query(
      `UPDATE public.upload_batches SET status='running', pause_reason=NULL, started_at=now(), total=$2 WHERE id=$1`,
      [b.id, rows.rowCount],
    );
    await auditTx(c, user.id, 'batch.start', 'upload_batch', b.id, { total: rows.rowCount, mode: b.mode });

    // Kirim setelah transaksi commit terasa lebih aman, tapi boss.send di sini
    // sudah cukup: kalau ada yang gagal, kandidat tetap 'queued' dan bisa
    // diulang lewat /retry-failed atau /resume.
    let queued = 0;
    for (const row of rows.rows) {
      const payload: ExtractJob = {
        candidate_id: row.id, batch_id: b.id, job_id: b.job_id, owner_id: user.id,
      };
      const id = await boss.send(QUEUE.EXTRACT, payload, { singletonKey: `cand:${row.id}` });
      if (id) queued++;
    }
    await publish(b.job_id, 'batch.progress', { batch_id: b.id, done: b.done, failed: b.failed, total: rows.rowCount });
    return { batch_id: b.id, status: 'running', total: rows.rowCount, queued };
  }));

  api.post('/batches/:id/pause', h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    if (b.status === 'done' || b.status === 'cancelled') throw apiError('CONFLICT', 'Batch sudah selesai.');
    const reason = String(req.body?.reason ?? 'Dijeda manual oleh HRD.');
    await c.query(`UPDATE public.upload_batches SET status='paused', pause_reason=$2 WHERE id=$1`, [b.id, reason]);
    await publish(b.job_id, 'batch.paused', { batch_id: b.id, reason });
    await auditTx(c, user.id, 'batch.pause', 'upload_batch', b.id, { reason });
    return { status: 'paused', reason };
  }));

  api.post('/batches/:id/resume', h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    if (b.status !== 'paused') throw apiError('CONFLICT', 'Batch tidak sedang dijeda.');
    await c.query(`UPDATE public.upload_batches SET status='running', pause_reason=NULL WHERE id=$1`, [b.id]);
    // Antrekan ULANG hanya yang belum selesai (hasil yang sudah ada aman).
    const rows = await c.query(
      `SELECT id FROM public.candidates WHERE batch_id=$1 AND process_status='queued' ORDER BY created_at, id`, [b.id]);
    let queued = 0;
    for (const row of rows.rows) {
      const payload: ExtractJob = { candidate_id: row.id, batch_id: b.id, job_id: b.job_id, owner_id: user.id };
      const id = await boss.send(QUEUE.EXTRACT, payload, { singletonKey: `cand:${row.id}` });
      if (id) queued++;
    }
    await publish(b.job_id, 'batch.progress', { batch_id: b.id, done: b.done, failed: b.failed, total: b.total });
    await auditTx(c, user.id, 'batch.resume', 'upload_batch', b.id, { queued });
    return { status: 'running', queued };
  }));

  api.post('/batches/:id/cancel', h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    if (b.status === 'done') throw apiError('CONFLICT', 'Batch sudah selesai.');
    const files = await c.query(
      'SELECT t.id,t.path FROM public.temp_files t JOIN public.candidates cd ON cd.id=t.candidate_id WHERE cd.batch_id=$1', [b.id]);
    await c.query(`UPDATE public.upload_batches SET status='cancelled', finished_at=now() WHERE id=$1`, [b.id]);
    await c.query(
      `UPDATE public.candidates SET process_status='failed', read_status='failed', fail_reason='Batch dibatalkan.'
       WHERE batch_id=$1 AND process_status='queued'`, [b.id]);
    await c.query('DELETE FROM public.temp_files WHERE id = ANY($1::uuid[])', [files.rows.map((x: any) => x.id)]);
    await auditTx(c, user.id, 'batch.cancel', 'upload_batch', b.id, { files: files.rowCount });
    for (const f of files.rows) await fs.unlink(f.path).catch(() => {});
    return { ok: true, files_dihapus: files.rowCount };
  }));

  /** Ulangi yang failed dan MASIH punya file sementara (tidak butuh upload ulang). */
  api.post('/batches/:id/retry-failed', h(async (req, _res, user, c) => {
    const b = await ownBatch(c, req.params.id);
    const rows = await c.query(
      `SELECT cd.id FROM public.candidates cd
       WHERE cd.batch_id=$1 AND cd.process_status='failed'
         AND EXISTS (SELECT 1 FROM public.temp_files t WHERE t.candidate_id=cd.id)
       ORDER BY cd.created_at, cd.id`, [b.id]);
    if (!rows.rowCount) {
      throw apiError('CONFLICT', 'Tidak ada CV gagal yang masih punya file sementara. Upload ulang diperlukan (file tidak disimpan).');
    }
    await c.query(
      `UPDATE public.candidates SET process_status='queued', read_status=NULL, fail_reason=NULL
       WHERE id = ANY($1::uuid[])`, [rows.rows.map((x: any) => x.id)]);
    await c.query(`UPDATE public.upload_batches SET status='running', pause_reason=NULL WHERE id=$1`, [b.id]);
    let queued = 0;
    for (const row of rows.rows) {
      const payload: ExtractJob = { candidate_id: row.id, batch_id: b.id, job_id: b.job_id, owner_id: user.id };
      const id = await boss.send(QUEUE.EXTRACT, payload, { singletonKey: `cand:${row.id}` });
      if (id) queued++;
    }
    await auditTx(c, user.id, 'batch.retry', 'upload_batch', b.id, { queued });
    return { queued };
  }));

  api.get('/batches/:id', h(async (req, _res, _user, c) => {
    const b = await ownBatch(c, req.params.id);
    const cost = await batchCost(b.id);
    return { ...b, biaya_usd: cost, started_at_id: b.started_at ? formatID(b.started_at) : null };
  }));

  api.get('/jobs/:id/batches', h(async (req, _res, _user, c) => {
    const j = await ownJob(c, req.params.id);
    const { limit, cursor } = pageArgs(req);
    const params: any[] = [j.id];
    let where = 'WHERE job_id=$1';
    if (cursor) { params.push(cursor.ts, cursor.id); where += ` AND (created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`; }
    params.push(limit + 1);
    const r = await c.query(`SELECT * FROM public.upload_batches ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, params);
    const items = r.rows.slice(0, limit);
    return {
      items: items.map((b: any) => ({ ...b, created_at_id: formatID(b.created_at) })),
      nextCursor: r.rows.length > limit ? encodeCursor(r.rows[limit - 1]) : null,
    };
  }));

  // ---------------------------------------------------------------- SSE
  /**
   * Satu koneksi per lowongan. `h()` tidak dipakai karena response-nya
   * streaming (bukan JSON) dan transaksi tidak boleh ditahan lama.
   */
  api.get('/jobs/:id/events', async (req: Request, res: Response) => {
    const user = req.user!;
    try {
      const j = await withUser(user, (c) => ownJob(c, param(req, 'id')));
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');   // Nginx: matikan buffering di /events
      res.flushHeaders?.();
      const cleanup = events.add(j.id, res);
      req.on('close', cleanup);
    } catch (e: any) {
      if (!res.headersSent) {
        res.status(e?.code === 'NOT_FOUND' ? 404 : 500)
          .json({ error: { code: e?.code ?? 'INTERNAL', message: e?.message ?? 'Gagal membuka aliran.' } });
      }
    }
  });
}
