'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  FileText,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Checkbox,
  Progress,
  Toggle,
  cx,
} from '@/components/ui';
import { useToast } from '@/components/toast';
import { api, messageOf, uploadFile } from '@/lib/api';
import type { Batch, BatchMode, JobDetail, Page } from '@/lib/types';
import { MODE_INFO, batchTone, fileSize, statusLabel } from '@/lib/ui';

const ACCEPT = ['pdf', 'docx', 'png', 'jpg', 'jpeg'];
const MAX_MB = 5;

type RowStatus = 'idle' | 'uploading' | 'done' | 'duplicate' | 'error';

type Row = {
  id: string;
  file: File;
  status: RowStatus;
  progress: number;
  message?: string;
};

let rowSeq = 1;

export function UploadTab({
  job,
  onChanged,
  onStarted,
}: {
  job: JobDetail;
  onChanged: () => void;
  onStarted: (batchId: string) => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<BatchMode>('seimbang');
  const [scanAi, setScanAi] = useState(true);
  const [consent, setConsent] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [batch, setBatch] = useState<Batch | null>(null);

  const loadBatch = useCallback(async () => {
    try {
      const res = await api<Page<Batch>>(`/jobs/${job.id}/batches?limit=5`);
      setBatch(res.items[0] ?? null);
    } catch {
      /* diamkan */
    }
  }, [job.id]);

  useEffect(() => {
    void loadBatch();
  }, [loadBatch]);

  // Pantau batch aktif.
  useEffect(() => {
    if (!batch) return;
    if (!['uploading', 'running', 'paused'].includes(batch.status)) return;
    const t = window.setInterval(async () => {
      try {
        const b = await api<Batch>(`/batches/${batch.id}`);
        setBatch(b);
        if (b.status === 'done' || b.status === 'cancelled') {
          onChanged();
        }
      } catch {
        /* diamkan */
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [batch, onChanged]);

  function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list);
    const next: Row[] = [];
    for (const file of incoming) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!ACCEPT.includes(ext)) {
        next.push({
          id: `r${rowSeq++}`,
          file,
          status: 'error',
          progress: 0,
          message: `Format .${ext} tidak didukung. Gunakan PDF, DOCX, JPG, atau PNG.`,
        });
        continue;
      }
      if (file.size > MAX_MB * 1024 * 1024) {
        next.push({
          id: `r${rowSeq++}`,
          file,
          status: 'error',
          progress: 0,
          message: `Ukuran ${fileSize(file.size)} melebihi batas ${MAX_MB} MB.`,
        });
        continue;
      }
      if (file.size === 0) {
        next.push({
          id: `r${rowSeq++}`,
          file,
          status: 'error',
          progress: 0,
          message: 'File kosong.',
        });
        continue;
      }
      next.push({ id: `r${rowSeq++}`, file, status: 'idle', progress: 0 });
    }
    setRows((prev) => [...prev, ...next]);
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }

  const pending = rows.filter((r) => r.status === 'idle');
  const ready = pending.length > 0;

  async function startScreening() {
    if (!consent) {
      toast.push('Centang persetujuan pemrosesan CV terlebih dahulu.', 'danger');
      return;
    }
    if (pending.length === 0) {
      toast.push('Belum ada file yang siap diunggah.', 'warning');
      return;
    }

    setBusy(true);
    try {
      const created = await api<{ id: string }>(`/jobs/${job.id}/batches`, {
        method: 'POST',
        body: JSON.stringify({
          mode,
          scan_ai_enabled: scanAi,
          consent: true,
        }),
      });

      let ok = 0;
      let dup = 0;
      let fail = 0;

      for (const row of pending) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, status: 'uploading', progress: 0 } : r,
          ),
        );
        try {
          const res = await uploadFile<{ candidate_id: string; duplicate: boolean }>(
            `/batches/${created.id}/files`,
            row.file,
            (pct) =>
              setRows((prev) =>
                prev.map((r) => (r.id === row.id ? { ...r, progress: pct } : r)),
              ),
          );
          if (res.duplicate) {
            dup++;
            setRows((prev) =>
              prev.map((r) =>
                r.id === row.id
                  ? { ...r, status: 'duplicate', progress: 100, message: 'Duplikat dalam lowongan ini.' }
                  : r,
              ),
            );
          } else {
            ok++;
            setRows((prev) =>
              prev.map((r) =>
                r.id === row.id ? { ...r, status: 'done', progress: 100 } : r,
              ),
            );
          }
        } catch (e) {
          fail++;
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id
                ? { ...r, status: 'error', message: messageOf(e) }
                : r,
            ),
          );
        }
      }

      const b = await api<Batch>(`/batches/${created.id}`);
      setBatch(b);

      if (ok > 0) {
        await api(`/batches/${created.id}/start`, { method: 'POST' });
        toast.push(
          `${ok} CV masuk antrean${dup ? `, ${dup} duplikat dilewati` : ''}${
            fail ? `, ${fail} gagal` : ''
          }.`,
          'success',
        );
        onStarted(created.id);
        onChanged();
      } else {
        toast.push(
          `Tidak ada file yang berhasil diunggah${fail ? ` (${fail} gagal)` : ''}.`,
          'danger',
        );
      }

      setRows((prev) => prev.filter((r) => r.status !== 'done' && r.status !== 'duplicate'));
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function batchAction(action: 'pause' | 'resume' | 'cancel' | 'retry-failed') {
    if (!batch) return;
    try {
      const res = await api<Batch>(`/batches/${batch.id}/${action}`, {
        method: 'POST',
        body: action === 'pause' ? JSON.stringify({ reason: 'Dijeda manual oleh HRD.' }) : undefined,
      });
      toast.push(
        action === 'pause'
          ? 'Pemrosesan dijeda.'
          : action === 'resume'
            ? 'Pemrosesan dilanjutkan.'
            : action === 'cancel'
              ? 'Batch dibatalkan dan file sementara dihapus.'
              : 'Kandidat gagal dimasukkan kembali ke antrean.',
        action === 'cancel' ? 'warning' : 'success',
      );
      if (res && res.status) setBatch(res);
      else void loadBatch();
      onChanged();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    }
  }

  const activeProgress = batch && batch.total ? Math.round(((batch.done + batch.failed) / batch.total) * 100) : 0;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-5">
        <Card className="p-5">
          <CardHead
            icon={<CloudUpload className="size-5" />}
            title="Unggah CV"
            description={`PDF, DOCX, JPG, atau PNG. Maksimal ${MAX_MB} MB per file.`}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
            }}
            className={cx(
              'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
              dragging
                ? 'border-primary bg-primary-soft'
                : 'border-line bg-surface/50 hover:border-primary/50 hover:bg-primary-soft/40',
            )}
          >
            <CloudUpload className="size-9 text-primary" />
            <p className="mt-3 text-sm font-medium text-ink">
              Tarik file ke sini, atau klik untuk memilih
            </p>
            <p className="mt-1 text-xs text-muted">
              Bisa banyak file sekaligus. CV ganda ditandai otomatis.
            </p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {rows.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {rows.map((r) => (
                <li
                  key={r.id}
                  className="flex min-w-0 items-center gap-3 rounded-xl border border-line px-3.5 py-2.5"
                >
                  <FileText className="size-4 shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{r.file.name}</p>
                    <p className="text-xs text-muted">{fileSize(r.file.size)}</p>
                    {r.status === 'uploading' ? (
                      <Progress value={r.progress} className="mt-1.5 h-1" />
                    ) : null}
                    {r.message ? (
                      <p className="mt-0.5 text-xs text-danger">{r.message}</p>
                    ) : null}
                  </div>
                  {r.status === 'idle' ? (
                    <Badge>Menunggu</Badge>
                  ) : r.status === 'uploading' ? (
                    <Badge tone="info">{r.progress}%</Badge>
                  ) : r.status === 'done' ? (
                    <Badge tone="success">
                      <CheckCircle2 className="size-3" />
                      Siap
                    </Badge>
                  ) : r.status === 'duplicate' ? (
                    <Badge tone="warning">Duplikat</Badge>
                  ) : (
                    <Badge tone="danger">
                      <XCircle className="size-3" />
                      Gagal
                    </Badge>
                  )}
                  <button
                    type="button"
                    onClick={() => removeRow(r.id)}
                    className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-surface hover:text-danger"
                    aria-label={`Hapus ${r.file.name} dari daftar`}
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>

        <Card className="p-5">
          <CardHead
            icon={<Settings2 className="size-5" />}
            title="Mode pemrosesan"
            description="Menentukan seberapa dalam tiap CV dibaca dan berapa biayanya."
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(Object.keys(MODE_INFO) as BatchMode[]).map((m) => {
              const active = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(m)}
                  className={cx(
                    'rounded-xl border p-4 text-left transition-all',
                    active
                      ? 'border-primary bg-primary-soft shadow-card'
                      : 'border-line hover:border-primary/40 hover:bg-surface',
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span
                      className={cx(
                        'text-sm font-semibold',
                        active ? 'text-primary' : 'text-ink',
                      )}
                    >
                      {MODE_INFO[m].label}
                    </span>
                    <span
                      className={cx(
                        'flex size-4 shrink-0 items-center justify-center rounded-full border',
                        active ? 'border-primary' : 'border-line',
                      )}
                      aria-hidden
                    >
                      {active ? <span className="size-2 rounded-full bg-primary" /> : null}
                    </span>
                  </span>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {MODE_INFO[m].desc}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="mt-5 space-y-4">
            <Toggle
              checked={scanAi}
              onChange={setScanAi}
              label="Proses CV scan dengan AI"
              description="Kalau dimatikan, file gambar/scan akan ditandai Gagal Baca. PDF berlayout rumit tetap diproses."
            />

            <Checkbox
              checked={consent}
              onChange={setConsent}
              label="Saya memastikan pemrosesan CV ini sesuai kebijakan perusahaan dan kewajiban persetujuan pelamar."
              description="CV tidak disimpan di server dan dihapus segera setelah dibaca. Pada jalur gambar, identitas tidak dapat dibuang sebelum dikirim ke AI."
            />
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={startScreening} loading={busy} disabled={!ready || !consent}>
              <Sparkles className="size-5" />
              Mulai screening
            </Button>
            <p className="text-sm text-muted">
              {pending.length > 0
                ? `${pending.length} file siap diunggah`
                : 'Pilih file terlebih dahulu'}
            </p>
          </div>
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <Card className="p-5">
          <CardHead
            icon={<Layers className="size-5" />}
            title="Batch terakhir"
            action={
              batch ? (
                <Badge tone={batchTone(batch.status)}>{statusLabel(batch.status)}</Badge>
              ) : undefined
            }
          />

          {!batch ? (
            <p className="text-sm text-muted">Belum ada batch untuk lowongan ini.</p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <MiniBox label="Total" value={batch.total} />
                <MiniBox label="Selesai" value={batch.done} tone="text-success" />
                <MiniBox label="Gagal" value={batch.failed} tone="text-danger" />
              </div>
              <Progress
                value={batch.done + batch.failed}
                max={Math.max(batch.total, 1)}
                tone={batch.status === 'paused' ? 'warning' : 'info'}
              />
              <p className="text-xs text-muted">
                Mode {MODE_INFO[batch.mode].label} · Scan AI{' '}
                {batch.scan_ai_enabled ? 'aktif' : 'nonaktif'} · {activeProgress}%
              </p>
              {batch.pause_reason ? (
                <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-ink">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  {batch.pause_reason}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                {batch.status === 'running' ? (
                  <Button size="sm" variant="secondary" onClick={() => batchAction('pause')}>
                    <Pause className="size-3.5" />
                    Jeda
                  </Button>
                ) : null}
                {batch.status === 'paused' ? (
                  <Button size="sm" onClick={() => batchAction('resume')}>
                    <Play className="size-3.5" />
                    Lanjutkan
                  </Button>
                ) : null}
                {batch.failed > 0 ? (
                  <Button size="sm" variant="secondary" onClick={() => batchAction('retry-failed')}>
                    <RotateCcw className="size-3.5" />
                    Ulangi gagal
                  </Button>
                ) : null}
                {['running', 'paused', 'uploading'].includes(batch.status) ? (
                  <Button size="sm" variant="ghost" onClick={() => batchAction('cancel')}>
                    <Trash2 className="size-3.5" />
                    Batalkan
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </Card>

        <Card className="p-5">
          <CardHead
            icon={<ShieldCheck className="size-5" />}
            title="Privasi CV"
            description="File hanya ada di folder sementara dan dihapus segera setelah CV selesai dibaca. Tidak ada tombol untuk melihat atau mengunduh CV asli."
          />
        </Card>
      </div>
    </div>
  );
}

function MiniBox({
  label,
  value,
  tone = 'text-ink',
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div className="rounded-lg bg-surface px-2 py-2">
      <p className={cx('text-lg font-semibold tabular-nums leading-none', tone)}>{value}</p>
      <p className="mt-1 text-xs text-muted">{label}</p>
    </div>
  );
}
