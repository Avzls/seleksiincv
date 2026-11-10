'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  RotateCcw,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { Shell } from '@/components/Shell';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  Field,
  Modal,
  Skeleton,
  Textarea,
  cx,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { FinalStatus, JobDetail, Page, RuleResult } from '@/lib/types';
import { FINAL_STATUS, RESULT_LABEL, fmtWIB } from '@/lib/ui';

type QueueItem = {
  id: string;
  name: string | null;
  source_filename: string;
  score: number | null;
  summary: string | null;
  created_at: string;
  created_at_id: string;
  data: {
    nama: string | null;
    domisili: string | null;
    tanggal_lahir: string | null;
    pendidikan: Array<{ jenjang: string | null; jurusan: string | null; ipk: number | null; institusi: string | null }>;
    pengalaman: Array<{ posisi: string | null; perusahaan: string | null; mulai: string | null; selesai: string | null; tipe: string }>;
    skills: string[];
    custom: Record<string, { nilai: unknown; bukti: string | null }>;
  };
  derived: {
    umur: number | null;
    pendidikan_tertinggi: string | null;
    ipk_norm: number | null;
    pengalaman_bulan: number;
  };
  evidence: string[];
  flags: string[];
};

type Queue = { items: QueueItem[]; sisa: number; nextCursor: string | null };

export default function ReviewPage() {
  const params = useParams<{ id: string }>();
  const jobId = params.id;
  const router = useRouter();
  const toast = useToast();

  const [job, setJob] = useState<JobDetail | null>(null);
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [sisa, setSisa] = useState(0);
  const [pending, setPending] = useState<{ item: QueueItem; next: FinalStatus } | null>(null);
  const [last, setLast] = useState<{ item: QueueItem; prev: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [j, q] = await Promise.all([
        api<JobDetail>(`/jobs/${jobId}`),
        api<Queue>(`/jobs/${jobId}/review-queue?limit=50`),
      ]);
      setJob(j);
      setQueue(q.items);
      setSisa(q.sisa ?? q.items.length);
      setIdx(0);
    } catch (e) {
      toast.push(messageOf(e), 'danger');
      setQueue([]);
    }
  }, [jobId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const current = queue?.[idx] ?? null;

  const decide = useCallback(
    async (item: QueueItem, next: FinalStatus, reason: string) => {
      setBusy(true);
      try {
        await api(`/candidates/${item.id}/override`, {
          method: 'POST',
          body: JSON.stringify({ new_status: next, reason }),
        });
        setLast({ item, prev: 'review' });
        setSisa((s) => Math.max(0, s - 1));
        toast.push(`${item.name ?? item.source_filename} → ${FINAL_STATUS[next].label}`, 'success');
        // Keluarkan kartu dari antrean; indeks tetap menunjuk kartu berikutnya.
        setQueue((prev) => (prev ? prev.filter((x) => x.id !== item.id) : prev));
        // Kalau sudah habis, coba muat lagi.
        setQueue((prev) => {
          if (prev && prev.length === 0) void load();
          return prev;
        });
      } catch (e) {
        toast.push(messageOf(e), 'danger');
      } finally {
        setBusy(false);
      }
    },
    [load, toast],
  );

  const act = useCallback(
    (next: FinalStatus) => {
      if (!current) return;
      setPending({ item: current, next });
    },
    [current],
  );

  const skip = useCallback(() => {
    if (!queue || queue.length === 0) return;
    setIdx((i) => (i + 1) % queue.length);
  }, [queue]);

  async function undo() {
    if (!last) return;
    try {
      await api(`/candidates/${last.item.id}/override`, {
        method: 'POST',
        body: JSON.stringify({
          new_status: 'review',
          reason: 'Urungkan keputusan review manual.',
        }),
      });
      setQueue((prev) => (prev ? [last.item, ...prev] : [last.item]));
      setIdx(0);
      setSisa((s) => s + 1);
      setLast(null);
      toast.push('Keputusan diurungkan, kandidat kembali ke antrean.', 'info');
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    }
  }

  /* Keyboard: A setujui, R tolak, J/K pindah, Z urungkan. */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (pending) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'a' || e.key === 'A') act('lulus');
      else if (e.key === 'r' || e.key === 'R') act('tidak_lulus');
      else if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowRight') skip();
      else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowLeft')
        setIdx((i) => (queue && queue.length ? (i - 1 + queue.length) % queue.length : 0));
      else if (e.key === 'z' || e.key === 'Z') void undo();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act, skip, pending, queue, last]);

  return (
    <Shell max={980}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/jobs/${jobId}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-primary"
        >
          <ArrowLeft className="size-4" />
          Kembali ke lowongan
        </Link>
        <div className="flex items-center gap-2">
          <Badge tone="warning">
            <AlertTriangle className="size-3" />
            Sisa {sisa}
          </Badge>
          <Button variant="secondary" size="sm" onClick={() => void load()} loading={busy}>
            <RotateCcw className="size-3.5" />
            Muat ulang
          </Button>
        </div>
      </div>

      <div className="mb-4">
        <h1 className="text-xl font-semibold text-ink">Mode review</h1>
        <p className="mt-1 text-sm text-muted">
          {job?.title ?? 'Memuat…'} · satu kandidat per layar. Keyboard:{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">A</kbd>{' '}
          setujui,{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">R</kbd>{' '}
          tolak,{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">J</kbd>/
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">K</kbd>{' '}
          pindah,{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">Z</kbd>{' '}
          urungkan.
        </p>
      </div>

      {!queue ? (
        <Skeleton className="h-[520px] rounded-3xl" />
      ) : !current ? (
        <Card className="flex flex-col items-center justify-center px-6 py-24 text-center">
          <CheckCircle2 className="size-12 text-success" />
          <h2 className="mt-4 text-lg font-semibold text-ink">Antrean review kosong</h2>
          <p className="mt-1 max-w-md text-sm text-muted">
            Semua kandidat yang perlu review sudah diputuskan. Hasil terbaru ada di
            tab Hasil.
          </p>
          <Link href={`/jobs/${jobId}`} className="mt-6">
            <Button variant="secondary">Lihat hasil</Button>
          </Link>
        </Card>
      ) : (
        <>
          <div className="relative">
            <Card
              key={current.id}
              className="lane-in flex min-h-[520px] flex-col overflow-hidden rounded-3xl"
            >
              <div className="border-b border-line bg-surface/60 px-6 py-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-semibold text-ink">
                      {current.name ?? current.data.nama ?? 'Nama belum terbaca'}
                    </h2>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
                      <FileText className="size-3.5" />
                      {current.source_filename}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone="warning">Perlu Review</Badge>
                    <Badge tone="neutral">Skor {current.score ?? 0}</Badge>
                  </div>
                </div>
                {current.summary ? (
                  <p className="mt-3 rounded-lg bg-white px-3 py-2 text-sm text-ink ring-1 ring-line">
                    {current.summary}
                  </p>
                ) : null}
              </div>

              <div className="thin-scroll flex-1 overflow-y-auto px-6 py-5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <Metric label="Umur" value={current.derived.umur ?? '—'} />
                  <Metric label="Pendidikan" value={current.derived.pendidikan_tertinggi ?? '—'} />
                  <Metric
                    label="IPK (4)"
                    value={
                      current.derived.ipk_norm != null
                        ? current.derived.ipk_norm.toFixed(2)
                        : '—'
                    }
                  />
                  <Metric label="Pengalaman" value={`${current.derived.pengalaman_bulan} bln`} />
                </div>

                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Domisili
                    </p>
                    <p className="mt-0.5 text-sm text-ink">{current.data.domisili ?? '—'}</p>
                    <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">
                      Keahlian
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {current.data.skills.length ? (
                        current.data.skills.map((s) => (
                          <Badge key={s} tone="info">
                            {s}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-sm text-muted">—</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Pengalaman terakhir
                    </p>
                    {current.data.pengalaman.slice(0, 2).map((p, i) => (
                      <p key={i} className="mt-1 text-sm text-ink">
                        {[p.posisi, p.perusahaan].filter(Boolean).join(' · ') || '—'}
                        <span className="block text-xs text-muted">
                          {p.mulai ?? '?'}–{p.selesai ?? '?'} · {p.tipe.replace('_', ' ')}
                        </span>
                      </p>
                    ))}
                  </div>
                </div>

                {Object.keys(current.data.custom).length > 0 ? (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Kriteria custom
                    </p>
                    <ul className="mt-1 space-y-1">
                      {Object.entries(current.data.custom).map(([k, v]) => (
                        <li key={k} className="flex justify-between text-sm">
                          <span className="font-mono text-xs text-muted">{k}</span>
                          <span className="text-ink">{v.nilai == null ? '—' : String(v.nilai)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {current.evidence.length > 0 ? (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Bukti kutipan
                    </p>
                    <ul className="mt-1 space-y-1">
                      {current.evidence.slice(0, 4).map((e, i) => (
                        <li key={i} className="rounded bg-surface px-2.5 py-1.5 text-xs italic text-muted">
                          “{e}”
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {current.flags.length > 0 ? (
                  <div className="mt-4 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2">
                    <p className="text-xs font-semibold text-ink">Catatan konsistensi</p>
                    <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                      {current.flags.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              <div className="border-t border-line bg-surface/60 px-4 py-4">
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Button
                    size="lg"
                    variant="success"
                    onClick={() => act('lulus')}
                    disabled={busy}
                    className="min-w-36"
                  >
                    <CheckCircle2 className="size-5" />
                    Setujui
                  </Button>
                  <Button
                    size="lg"
                    variant="danger"
                    onClick={() => act('tidak_lulus')}
                    disabled={busy}
                    className="min-w-36"
                  >
                    <XCircle className="size-5" />
                    Tolak
                  </Button>
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={skip}
                    disabled={busy}
                    className="min-w-32"
                  >
                    <SkipForward className="size-5" />
                    Lewati
                  </Button>
                </div>
              </div>
            </Card>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setIdx((i) => (queue.length ? (i - 1 + queue.length) % queue.length : 0))}>
                <ChevronLeft className="size-4" />
                Sebelumnya
              </Button>
              <Button variant="secondary" size="sm" onClick={skip}>
                Berikutnya
                <ChevronRight className="size-4" />
              </Button>
            </div>
            <p className="text-xs text-muted">
              Kartu {idx + 1} dari {queue.length} yang dimuat
            </p>
          </div>
        </>
      )}

      <ReviewReasonModal
        open={!!pending}
        onClose={() => setPending(null)}
        next={pending?.next ?? 'lulus'}
        name={pending?.item.name ?? pending?.item.source_filename ?? ''}
        onConfirm={(reason) => {
          if (!pending) return;
          const p = pending;
          setPending(null);
          void decide(p.item, p.next, reason);
        }}
      />
    </Shell>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-surface px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-base font-semibold text-ink">{value}</p>
    </div>
  );
}

function ReviewReasonModal({
  open,
  onClose,
  next,
  name,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  next: FinalStatus;
  name: string;
  onConfirm: (reason: string) => void;
}) {
  const [preset, setPreset] = useState('');
  const [text, setText] = useState('');

  useEffect(() => {
    if (open) {
      setPreset('');
      setText('');
    }
  }, [open]);

  const presets: Record<FinalStatus, string[]> = {
    lulus: ['Data sudah jelas dan kandidat memenuhi syarat.', 'Keputusan sistem keliru, kandidat layak.'],
    tidak_lulus: ['Ada syarat wajib yang tidak terpenuhi.', 'Data yang terbaca tidak sesuai CV asli.'],
    review: ['Perlu diskusi dengan tim.'],
  };

  const reason = [preset, text].filter(Boolean).join(' — ').trim();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${next === 'lulus' ? 'Setujui' : next === 'tidak_lulus' ? 'Tolak' : 'Tandai review'} — ${name}`}
      description="Alasan wajib dicatat untuk audit."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant={next === 'lulus' ? 'success' : next === 'tidak_lulus' ? 'danger' : 'primary'}
            onClick={() => onConfirm(reason)}
            disabled={reason.length < 3}
          >
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">Alasan umum</p>
          <div className="flex flex-wrap gap-2">
            {presets[next].map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={preset === p}
                onClick={() => setPreset((cur) => (cur === p ? '' : p))}
                className={cx(
                  'rounded-full border px-3 py-1.5 text-xs transition-colors',
                  preset === p
                    ? 'border-primary bg-primary-soft text-primary'
                    : 'border-line text-muted hover:bg-surface',
                )}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <Field label="Catatan tambahan">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Opsional…"
            maxLength={500}
          />
        </Field>
      </div>
    </Modal>
  );
}
