'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Plus,
  Search,
  Users,
  XCircle,
} from 'lucide-react';
import { Shell } from '@/components/Shell';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Skeleton,
  cx,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { Job, JobDetail, JobSummary, Page } from '@/lib/types';
import { fmtDate } from '@/lib/ui';

const EXPERIENCE_TYPES = [
  { key: 'full_time', label: 'Full-time' },
  { key: 'kontrak', label: 'Kontrak' },
  { key: 'magang', label: 'Magang' },
  { key: 'freelance', label: 'Freelance' },
] as const;

type ExpKey = (typeof EXPERIENCE_TYPES)[number]['key'];

export default function DashboardPage() {
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [summaries, setSummaries] = useState<Record<string, JobSummary>>({});
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const page = await api<Page<Job>>(`/jobs?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      setJobs(page.items);
      const details = await Promise.all(
        page.items.slice(0, 24).map((j) =>
          api<JobDetail>(`/jobs/${j.id}`).catch(() => null),
        ),
      );
      const map: Record<string, JobSummary> = {};
      details.forEach((d) => {
        if (d) map[d.id] = d.ringkasan;
      });
      setSummaries(map);
    } catch (e) {
      setError(messageOf(e));
      setJobs([]);
    }
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Angka ringkas di atas daftar. `summaries` hanya dimuat untuk 24 lowongan
   *  pertama, jadi strip ini disembunyikan kalau daftarnya lebih panjang
   *  daripada itu — lebih baik tidak tampil daripada tampil salah. */
  const agg = Object.values(summaries).reduce(
    (a, s) => ({
      kandidat: a.kandidat + s.total,
      lulus: a.lulus + s.lulus,
      review: a.review + s.review,
    }),
    { kandidat: 0, lulus: 0, review: 0 },
  );
  const aktif = jobs?.filter((j) => j.status === 'open').length ?? 0;
  const tampilkanRingkasan = !!jobs && jobs.length > 0 && jobs.length <= 24;

  return (
    <Shell>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
            Dashboard
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">
            Lowongan
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Kelola screening CV per lowongan. Hasil muncul per CV tanpa menunggu
            seluruh batch.
          </p>
        </div>
        <Button onClick={() => setOpen(true)} size="lg">
          <Plus className="size-5" />
          Lowongan baru
        </Button>
      </div>

      {tampilkanRingkasan ? (
        <div className="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Kpi
            icon={<Briefcase className="size-4" />}
            label="Lowongan aktif"
            value={aktif}
          />
          <Kpi
            icon={<Users className="size-4" />}
            label="Kandidat"
            value={agg.kandidat}
          />
          <Kpi
            icon={<CheckCircle2 className="size-4" />}
            label="Lulus"
            value={agg.lulus}
            tone="success"
          />
          <Kpi
            icon={<AlertTriangle className="size-4" />}
            label="Perlu review"
            value={agg.review}
            tone="warning"
          />
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-64 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari lowongan…"
            className="pl-10"
            aria-label="Cari lowongan"
          />
        </div>
        <p className="text-sm text-muted">
          {jobs ? `${jobs.length} lowongan` : 'Memuat…'}
        </p>
      </div>

      {error ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          <div>
            <p className="font-medium">Gagal memuat lowongan</p>
            <p className="text-muted">{error}</p>
          </div>
          <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void load()}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {!jobs ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56 rounded-2xl" />
          ))}
        </div>
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={<Briefcase className="size-10" />}
          title={q ? 'Lowongan tidak ditemukan' : 'Belum ada lowongan'}
          description={
            q
              ? 'Coba kata kunci lain.'
              : 'Buat lowongan pertama, atur kriteria, lalu unggah CV. Semua proses berjalan di latar belakang.'
          }
          action={
            q ? null : (
              <Button size="lg" onClick={() => setOpen(true)}>
                <Plus className="size-5" />
                Buat lowongan pertama
              </Button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {jobs.map((job) => {
            const s = summaries[job.id];
            return (
              <Link key={job.id} href={`/jobs/${job.id}`} className="group block">
                <Card className="relative flex h-full flex-col overflow-hidden p-5 transition-all duration-200 group-hover:-translate-y-1 group-hover:border-primary/40 group-hover:shadow-pop">
                  <span
                    className={cx(
                      'absolute inset-x-0 top-0 h-1',
                      job.status === 'open' ? 'bg-primary' : 'bg-line',
                    )}
                    aria-hidden
                  />
                  <div className="mb-5 flex items-start justify-between gap-3">
                    <h2 className="line-clamp-2 text-[17px] font-semibold leading-snug text-ink transition-colors group-hover:text-primary">
                      {job.title}
                    </h2>
                    <Badge tone={job.status === 'open' ? 'success' : 'neutral'}>
                      {job.status === 'open' ? 'Aktif' : 'Ditutup'}
                    </Badge>
                  </div>

                  <div className="mt-auto grid grid-cols-3 gap-2">
                    <MiniStat label="Kandidat" value={s ? s.total : '—'} tone="neutral" />
                    <MiniStat label="Lulus" value={s ? s.lulus : '—'} tone="success" />
                    <MiniStat label="Review" value={s ? s.review : '—'} tone="warning" />
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line pt-3.5 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarDays className="size-3.5" />
                      {fmtDate(job.created_at)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary">
                      Buka
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      <CreateJobModal
        open={open}
        onClose={() => setOpen(false)}
        onCreated={() => {
          setOpen(false);
          toast.push('Lowongan dibuat.', 'success');
          void load();
        }}
      />
    </Shell>
  );
}

function MiniStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone: 'neutral' | 'success' | 'warning' | 'danger';
}) {
  const color = {
    neutral: 'text-ink',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
  }[tone];
  const dot = {
    neutral: 'bg-muted/40',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
  }[tone];
  return (
    <div className="rounded-xl bg-surface px-3 py-2.5">
      <p className={cx('text-lg font-semibold leading-none tabular-nums', color)}>
        {value}
      </p>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-muted">
        <span className={cx('size-1.5 shrink-0 rounded-full', dot)} aria-hidden />
        {label}
      </p>
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  tone = 'neutral',
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning';
}) {
  const badge = {
    neutral: 'bg-primary-soft text-primary',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
  }[tone];
  const num = {
    neutral: 'text-ink',
    success: 'text-success',
    warning: 'text-warning',
  }[tone];
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-white px-4 py-3.5 shadow-card">
      <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-xl', badge)}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className={cx('text-xl font-semibold leading-none tabular-nums', num)}>
          {value}
        </p>
        <p className="mt-1.5 truncate text-xs text-muted">{label}</p>
      </div>
    </div>
  );
}

function CreateJobModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [types, setTypes] = useState<ExpKey[]>(['full_time', 'kontrak']);
  const [alias, setAlias] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (title.trim().length < 3) {
      toast.push('Judul lowongan minimal 3 karakter.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/jobs', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          experience_config: {
            counted_types: types,
            position_alias: alias.trim() || null,
          },
        }),
      });
      setTitle('');
      setTypes(['full_time', 'kontrak']);
      setAlias('');
      onCreated();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Lowongan baru"
      description="Beri nama posisi. Kriteria diatur setelah lowongan dibuat."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={submit} loading={busy} disabled={title.trim().length < 3}>
            Buat lowongan
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field
          label="Judul lowongan"
          htmlFor="job-title"
          hint="Nama posisi yang dilihat HRD. Bisa diubah nanti."
        >
          <Input
            id="job-title"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Contoh: Staff HRD — Jakarta"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
            }}
          />
        </Field>

        <div>
          <p className="mb-2 text-sm font-medium text-ink">
            Jenis pengalaman yang dihitung
          </p>
          <div className="grid grid-cols-2 gap-2">
            {EXPERIENCE_TYPES.map((t) => {
              const active = types.includes(t.key);
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setTypes((prev) =>
                      prev.includes(t.key)
                        ? prev.filter((x) => x !== t.key)
                        : [...prev, t.key],
                    )
                  }
                  className={cx(
                    'flex h-11 items-center justify-between rounded-xl border px-3.5 text-sm font-medium transition-colors',
                    active
                      ? 'border-primary bg-primary-soft text-primary'
                      : 'border-line text-muted hover:bg-surface',
                  )}
                >
                  {t.label}
                  {active ? <CheckCircle2 className="size-4" /> : null}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Bulan pengalaman dihitung hanya dari jenis yang dipilih.
          </p>
        </div>

        <Field
          label="Alias posisi (opsional)"
          hint='Untuk kriteria "bulan di posisi tertentu". Contoh: Staff HRD.'
          htmlFor="job-alias"
        >
          <Input
            id="job-alias"
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="Staff HRD"
          />
        </Field>
      </div>
    </Modal>
  );
}
