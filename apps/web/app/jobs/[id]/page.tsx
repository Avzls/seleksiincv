'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleSlash,
  Info,
  ListChecks,
  PauseCircle,
  Play,
  Upload,
  XCircle,
} from 'lucide-react';
import { Shell } from '@/components/Shell';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  Modal,
  Skeleton,
  Stat,
  cx,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { JobDetail } from '@/lib/types';
import { FINAL_STATUS, fmtWIB, statusLabel } from '@/lib/ui';
import { CriteriaTab } from '@/components/job/CriteriaTab';
import { UploadTab } from '@/components/job/UploadTab';
import { ResultsTab } from '@/components/job/ResultsTab';

type Tab = 'kriteria' | 'upload' | 'hasil';

type LiveEvent = {
  id: number;
  text: string;
  tone: 'success' | 'danger' | 'warning' | 'info';
  at: string;
};

type BatchProgress = { batch_id: string; done: number; failed: number; total: number };

/**
 * EventSource bisa menerima event tanpa isi: keep-alive dari proxy, sambungan
 * yang terputus di tengah potongan, atau balasan HTML dari server yang sedang
 * hidup ulang. `JSON.parse('')` melempar SyntaxError di dalam handler, dan
 * error itu memunculkan overlay merah Next sekaligus mematikan handler
 * berikutnya. Semua pembacaan event lewat sini; event kosong/rusak diabaikan.
 */
function bacaEvent<T>(ev: Event): T | null {
  const raw = (ev as MessageEvent).data;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export default function JobPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const toast = useToast();

  const [job, setJob] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [live, setLive] = useState<LiveEvent[]>([]);
  const [sse, setSse] = useState<'connecting' | 'open' | 'reconnecting' | 'off'>('connecting');
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [paused, setPaused] = useState<{ reason: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const firstLoad = useRef(true);

  const load = useCallback(async () => {
    try {
      setError(null);
      const d = await api<JobDetail>(`/jobs/${id}`);
      setJob(d);
      if (firstLoad.current) {
        firstLoad.current = false;
        setTab(d.criteria_version > 0 ? 'hasil' : 'kriteria');
      }
    } catch (e) {
      setError(messageOf(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  /* SSE: hasil per CV muncul begitu selesai. */
  useEffect(() => {
    if (!id) return;
    let es: EventSource | null = null;
    let closed = false;

    try {
      es = new EventSource(`/api/v1/jobs/${id}/events`, { withCredentials: true });
    } catch {
      setSse('off');
      return;
    }

    es.onopen = () => setSse('open');
    es.onerror = () => {
      if (!closed) setSse('reconnecting');
    };

    const push = (text: string, tone: LiveEvent['tone']) => {
      setLive((prev) =>
        [
          { id: Date.now() + Math.random(), text, tone, at: new Date().toISOString() },
          ...prev,
        ].slice(0, 8),
      );
      toast.push(text, tone);
    };

    es.addEventListener('candidate.done', (ev) => {
      const d = bacaEvent<{
        id: string;
        nama: string | null;
        final_status: keyof typeof FINAL_STATUS;
        score: number;
        alasan_singkat: string;
      }>(ev);
      if (!d) return;
      const label = FINAL_STATUS[d.final_status]?.label ?? d.final_status;
      push(`${d.nama ?? 'Kandidat'} — ${label}`, d.final_status === 'lulus' ? 'success' : d.final_status === 'review' ? 'warning' : 'danger');
      setJob((prev) =>
        prev
          ? {
              ...prev,
              ringkasan: {
                ...prev.ringkasan,
                [d.final_status]: (prev.ringkasan[d.final_status] ?? 0) + 1,
              },
            }
          : prev,
      );
      setRefreshKey((k) => k + 1);
    });

    es.addEventListener('candidate.failed', (ev) => {
      const d = bacaEvent<{ source_filename: string; fail_reason: string }>(ev);
      if (!d) return;
      push(`${d.source_filename} — Gagal Baca`, 'danger');
      setJob((prev) =>
        prev
          ? { ...prev, ringkasan: { ...prev.ringkasan, gagal_baca: prev.ringkasan.gagal_baca + 1 } }
          : prev,
      );
      setRefreshKey((k) => k + 1);
    });

    es.addEventListener('batch.progress', (ev) => {
      const d = bacaEvent<BatchProgress>(ev);
      if (!d) return;
      setProgress(d);
      setPaused(null);
    });

    es.addEventListener('batch.paused', (ev) => {
      const d = bacaEvent<{ reason: string }>(ev);
      if (!d) return;
      setPaused({ reason: d.reason });
      push(`Pemrosesan dijeda: ${d.reason}`, 'warning');
    });

    es.addEventListener('batch.done', () => {
      push('Batch selesai diproses.', 'success');
      setProgress(null);
      setRefreshKey((k) => k + 1);
      void load();
    });

    es.addEventListener('disk.warning', (ev) => {
      const d = bacaEvent<{ used_pct: number }>(ev);
      if (!d) return;
      push(`Disk hampir penuh (${d.used_pct}%). Segera kosongkan ruang.`, 'warning');
    });

    return () => {
      closed = true;
      es?.close();
    };
  }, [id, toast, load]);

  /* Polling ringan sebagai jaring pengaman bila SSE terputus.
     Dulu syaratnya `progress` saja, jadi saat SSE mati sebelum batch.progress
     diterima tidak ada polling sama sekali — baris "Diaproses" berputar
     selamanya walau server sudah selesai. Sekarang polling hidup selama SSE
     tidak terbuka, atau selama masih ada batch yang berjalan. */
  useEffect(() => {
    if (!job) return;
    const perlu = sse !== 'open' || Boolean(progress);
    if (!perlu) return;
    const t = window.setInterval(() => {
      void api<JobDetail>(`/jobs/${id}`)
        .then((d) => setJob(d))
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(t);
  }, [job, progress, sse, id]);

  async function closeJob() {
    setBusy(true);
    try {
      await api(`/jobs/${id}/close`, { method: 'POST' });
      setConfirmClose(false);
      toast.push('Lowongan ditutup. Hitung mundur retensi dimulai.', 'success');
      void load();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function reopenJob() {
    setBusy(true);
    try {
      await api(`/jobs/${id}/reopen`, { method: 'POST' });
      toast.push('Lowongan dibuka kembali.', 'success');
      void load();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (error && !job) {
    return (
      <Shell>
        <Card className="p-8 text-center">
          <XCircle className="mx-auto size-10 text-danger" />
          <h1 className="mt-4 text-lg font-semibold">Lowongan tidak dapat dibuka</h1>
          <p className="mt-1 text-sm text-muted">{error}</p>
          <Link href="/dashboard" className="mt-5 inline-block">
            <Button variant="secondary">Kembali ke daftar</Button>
          </Link>
        </Card>
      </Shell>
    );
  }

  if (!job || !tab) {
    return (
      <Shell>
        <Skeleton className="mb-4 h-8 w-56" />
        <Skeleton className="mb-6 h-24 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </Shell>
    );
  }

  const r = job.ringkasan;
  const totalPct = progress && progress.total ? Math.round(((progress.done + progress.failed) / progress.total) * 100) : 0;

  return (
    <Shell>
      <Link
        href="/dashboard"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" />
        Semua lowongan
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {job.title}
            </h1>
            <Badge tone={job.status === 'open' ? 'success' : 'neutral'}>
              {job.status === 'open' ? 'Aktif' : 'Ditutup'}
            </Badge>
            {sse === 'reconnecting' ? (
              <Badge tone="warning">Menyambung ulang…</Badge>
            ) : sse === 'open' ? (
              <Badge tone="info">Realtime aktif</Badge>
            ) : null}
          </div>
          <p className="mt-1.5 text-sm text-muted">
            Dibuat {fmtWIB(job.created_at)}
            {job.closed_at ? ` · Ditutup ${fmtWIB(job.closed_at)}` : ''} · Kriteria v
            {job.criteria_version}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/jobs/${job.id}/review`}>
            <Button variant={r.review > 0 ? 'primary' : 'secondary'}>
              <ListChecks className="size-4" />
              Review ({r.review})
            </Button>
          </Link>
          {job.status === 'open' ? (
            <Button variant="secondary" onClick={() => setConfirmClose(true)} loading={busy}>
              <CircleSlash className="size-4" />
              Tutup lowongan
            </Button>
          ) : (
            <Button variant="secondary" onClick={reopenJob} loading={busy}>
              <Play className="size-4" />
              Buka lagi
            </Button>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <Stat
          label="Total kandidat"
          value={r.total}
          icon={<Upload className="size-4" />}
        />
        <Stat
          label="Lulus"
          value={r.lulus}
          tone="success"
          icon={<CheckCircle2 className="size-4" />}
        />
        <Stat
          label="Perlu Review"
          value={r.review}
          tone="warning"
          icon={<AlertTriangle className="size-4" />}
        />
        <Stat
          label="Tidak Lulus"
          value={r.tidak_lulus}
          tone="danger"
          icon={<XCircle className="size-4" />}
        />
        <Stat
          label="Gagal Baca"
          value={r.gagal_baca}
          tone="neutral"
          icon={<Info className="size-4" />}
          className="col-span-2 sm:col-span-1"
        />
      </div>

      {paused ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3">
          <PauseCircle className="size-5 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">Pemrosesan dijeda</p>
            <p className="text-xs text-muted">{paused.reason}</p>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const b = progress?.batch_id;
                if (!b) return;
                await api(`/batches/${b}/resume`, { method: 'POST' });
                setPaused(null);
                toast.push('Pemrosesan dilanjutkan.', 'success');
              } catch (e) {
                toast.push(messageOf(e), 'danger');
              }
            }}
          >
            Lanjutkan
          </Button>
        </div>
      ) : null}

      {progress ? (
        <Card className="mt-4 p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium text-ink">Batch berjalan</span>
            <span className="tabular-nums text-muted">
              {progress.done + progress.failed} / {progress.total} · {progress.failed} gagal
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-line/60">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${totalPct}%` }}
            />
          </div>
        </Card>
      ) : null}

      <div
        role="tablist"
        className="mt-7 flex w-full flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1 sm:w-auto sm:self-start"
      >
        <TabButton active={tab === 'kriteria'} onClick={() => setTab('kriteria')}>
          Kriteria
        </TabButton>
        <TabButton active={tab === 'upload'} onClick={() => setTab('upload')}>
          Upload
        </TabButton>
        <TabButton active={tab === 'hasil'} onClick={() => setTab('hasil')}>
          Hasil <Count n={r.total} active={tab === 'hasil'} />
        </TabButton>
      </div>

      <div className="mt-6">
        {tab === 'kriteria' ? (
          <CriteriaTab job={job} onSaved={() => void load()} />
        ) : tab === 'upload' ? (
          <UploadTab
            job={job}
            onChanged={() => void load()}
            onStarted={(b) => {
              setProgress({ batch_id: b, done: 0, failed: 0, total: 0 });
              setTab('hasil');
            }}
          />
        ) : (
          <ResultsTab job={job} refreshKey={refreshKey} onChanged={() => void load()} />
        )}
      </div>

      {live.length > 0 ? (
        <Card className="mt-8 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            Aktivitas terbaru
          </p>
          <ul className="space-y-1.5">
            {live.map((e) => (
              <li key={e.id} className="flex items-center gap-2 text-sm">
                <span
                  className={cx(
                    'size-1.5 shrink-0 rounded-full',
                    e.tone === 'success' && 'bg-success',
                    e.tone === 'danger' && 'bg-danger',
                    e.tone === 'warning' && 'bg-warning',
                    e.tone === 'info' && 'bg-primary',
                  )}
                />
                <span className="min-w-0 flex-1 truncate text-ink">{e.text}</span>
                <span className="shrink-0 text-xs text-muted">
                  {new Intl.DateTimeFormat('id-ID', {
                    timeZone: 'Asia/Jakarta',
                    hour: '2-digit',
                    minute: '2-digit',
                  }).format(new Date(e.at))}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Modal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Tutup lowongan?"
        description="Kandidat tidak lagi dapat diunggah. Hitung mundur retensi data dimulai dari sekarang."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmClose(false)}>
              Batal
            </Button>
            <Button variant="danger" onClick={closeJob} loading={busy}>
              Tutup lowongan
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Data kandidat akan dianonimkan otomatis setelah masa retensi berakhir.
          Anda dapat membuka kembali lowongan ini kapan saja sebelum itu.
        </p>
      </Modal>
    </Shell>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-selected={active}
      role="tab"
      className={cx(
        'inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-all duration-150 sm:flex-none',
        active ? 'bg-white text-primary shadow-card' : 'text-muted hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

function Count({ n, active }: { n: number; active?: boolean }) {
  return (
    <span
      className={cx(
        'rounded-full px-2 py-0.5 text-xs tabular-nums',
        active ? 'bg-primary-soft text-primary' : 'bg-line/60 text-muted',
      )}
    >
      {n}
    </span>
  );
}
