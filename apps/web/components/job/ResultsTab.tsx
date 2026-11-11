'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  FileUp,
  HelpCircle,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Drawer,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  Spinner,
  Textarea,
  cx,
} from '@/components/ui';
import { useToast } from '@/components/toast';
import { api, messageOf, ApiError } from '@/lib/api';
import type {
  Candidate,
  CandidateDetail,
  FinalStatus,
  JobDetail,
  Page,
  RuleResult,
} from '@/lib/types';
import { FINAL_STATUS, RESULT_LABEL, fmtWIB, statusLabel } from '@/lib/ui';
import { labelOf } from '@seleksiin/shared/catalog';

type Filter = 'semua' | FinalStatus | 'gagal_baca';

/** Balasan POST /jobs/:id/imports (lihat apps/api/src/excel.ts). */
type ImporResult = {
  pratinjau: boolean;
  total_baris: number;
  berubah: number;
  sama: number;
  asing: number;
  tanpa_status: number;
  issues: string[];
  changes?: Array<{ nama: string; dari: string; ke: string; catatan: string | null }>;
};

const TABS: Array<{ key: Filter; label: string }> = [
  { key: 'semua', label: 'Semua' },
  { key: 'lulus', label: 'Lulus' },
  { key: 'review', label: 'Perlu Review' },
  { key: 'tidak_lulus', label: 'Tidak Lulus' },
  { key: 'gagal_baca', label: 'Gagal Baca' },
];

const GRID = '40px minmax(170px,1.4fr) 132px 64px minmax(200px,2fr) 140px';

/**
 * Kegagalan karena penyedia AI menolak (403 "service disabled", 429, kunci
 * salah) berbeda artinya dari CV yang tidak terbaca: yang pertama tidak perlu
 * unggah ulang, cukup dicoba lagi nanti. Worker menandainya dengan kalimat
 * pembuka "Layanan AI…".
 */
export function gagalSistem(reason?: string | null): boolean {
  return Boolean(reason && /^layanan ai/i.test(reason));
}

export function ResultsTab({
  job,
  refreshKey,
  onChanged,
}: {
  job: JobDetail;
  refreshKey: number;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('semua');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'waktu' | 'nama' | 'skor'>('waktu');
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CandidateDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  // Konfirmasi hapus: satu kandidat (dari panel detail) atau beberapa (dari
  // pilihan massal). `label` hanya untuk kalimat konfirmasi.
  const [confirmHapus, setConfirmHapus] = useState<{ ids: string[]; label: string } | null>(null);
  const [aksiBusy, setAksiBusy] = useState(false);
  // "Baca ulang" butuh berkas lagi bila file sementara sudah disapu server.
  const [perluBerkas, setPerluBerkas] = useState<{ id: string; pesan: string } | null>(null);
  const [berkasBaru, setBerkasBaru] = useState<File | null>(null);
  const [overrideFor, setOverrideFor] = useState<{
    ids: string[];
    next: FinalStatus;
  } | null>(null);

  // Impor balik: berkas Excel hasil ekspor yang sudah diubah HRD, ditahan di
  // sini setelah pratinjau supaya bisa diterapkan tanpa memilih berkas lagi.
  const [impor, setImpor] = useState<{ file: File; pratinjau: ImporResult } | null>(null);
  const [imporBusy, setImporBusy] = useState(false);
  const imporRef = useRef<HTMLInputElement>(null);

  const parentRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (append = false) => {
      try {
        const params = new URLSearchParams();
        params.set('limit', '200');
        params.set('sort', sort);
        if (filter === 'gagal_baca') params.set('read_status', 'failed');
        else if (filter !== 'semua') params.set('final_status', filter);
        if (q.trim()) params.set('q', q.trim());
        if (append && cursor) params.set('cursor', cursor);

        const res = await api<Page<Candidate>>(`/jobs/${job.id}/candidates?${params}`);
        setItems((prev) => (append && prev ? [...prev, ...res.items] : res.items));
        setCursor(res.nextCursor);
      } catch (e) {
        toast.push(messageOf(e), 'danger');
        if (!append) setItems([]);
      }
    },
    [job.id, filter, q, sort, cursor, toast],
  );

  // Muat ulang saat filter/refresh berubah.
  useEffect(() => {
    setItems(null);
    setSelected(new Set());
    const t = window.setTimeout(() => void load(false), 220);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, q, sort, refreshKey]);

  useEffect(() => {
    if (!detailId) return;
    let alive = true;
    setDetailBusy(true);
    setDetail(null);
    api<CandidateDetail>(`/candidates/${detailId}`)
      .then((d) => alive && setDetail(d))
      .catch((e) => toast.push(messageOf(e), 'danger'))
      .finally(() => alive && setDetailBusy(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);

  /* Jaring pengaman tabel: selama masih ada baris yang belum selesai, muat
     ulang tiap 5 detik. Event SSE bisa terlewat (API restart, proxy memutus
     sambungan), dan tanpa ini baris berstatus "Diaproses" berputar terus
     walaupun server sudah selesai menilai. */
  useEffect(() => {
    const adaYangJalan = (items ?? []).some(
      (c) => c.process_status === 'queued' || c.process_status === 'processing',
    );
    if (!adaYangJalan) return;
    const t = window.setInterval(() => void load(false), 5000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, load]);

  const virtualizer = useVirtualizer({
    count: items?.length ?? 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 64,
    overscan: 12,
  });

  const counts: Record<Filter, number> = {
    semua: job.ringkasan.total,
    lulus: job.ringkasan.lulus,
    review: job.ringkasan.review,
    tidak_lulus: job.ringkasan.tidak_lulus,
    gagal_baca: job.ringkasan.gagal_baca,
  };

  const allChecked =
    !!items && items.length > 0 && items.every((i) => selected.has(i.id));

  function toggleAll() {
    if (!items) return;
    setSelected(allChecked ? new Set() : new Set(items.map((i) => i.id)));
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function exportExcel() {
    try {
      const res = await api<{ rows: number; download_url: string }>(
        `/jobs/${job.id}/exports`,
        {
          method: 'POST',
          body: JSON.stringify({
            format: 'xlsx',
            ...(filter !== 'semua' && filter !== 'gagal_baca'
              ? { final_status: filter }
              : {}),
            ...(q.trim() ? { q: q.trim() } : {}),
          }),
        },
      );
      const a = document.createElement('a');
      a.href = res.download_url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast.push(`${res.rows} baris diekspor ke Excel.`, 'success');
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    }
  }

  /* Impor balik: kirim berkas Excel ke API. Dua langkah — `dryRun` untuk
     pratinjau, lalu tanpa `dry_run` untuk menerapkan. */
  async function kirimImpor(file: File, dryRun: boolean): Promise<ImporResult> {
    const fd = new FormData();
    fd.append('file', file);
    if (dryRun) fd.append('dry_run', '1');
    return api<ImporResult>(`/jobs/${job.id}/imports`, { method: 'POST', body: fd });
  }

  async function pilihBerkasImpor(f: File | null | undefined) {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) {
      toast.push('Pilih berkas .xlsx hasil ekspor dari Seleksiin.', 'warning');
      return;
    }
    setImporBusy(true);
    try {
      const res = await kirimImpor(f, true);
      if (!res.berubah) {
        const alasan =
          res.sama > 0
            ? 'semua baris yang statusnya diubah sudah sesuai dengan aplikasi'
            : res.asing > 0
              ? 'tidak ada baris yang cocok dengan kandidat di lowongan ini'
              : 'tidak ada status yang diubah di kolom Status';
        toast.push(`${res.total_baris} baris dibaca, ${alasan}.`, 'info');
        return;
      }
      setImpor({ file: f, pratinjau: res });
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setImporBusy(false);
    }
  }

  async function terapkanImpor() {
    if (!impor) return;
    setImporBusy(true);
    try {
      const res = await kirimImpor(impor.file, false);
      toast.push(`${res.berubah} status kandidat diperbarui dari Excel.`, 'success');
      setImpor(null);
      if (detailId) {
        const d = await api<CandidateDetail>(`/candidates/${detailId}`);
        setDetail(d);
      }
      setSelected(new Set());
      await load(false);
      onChanged?.();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setImporBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Tab status */}
      <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:px-0">
        {TABS.map((t) => {
          const active = filter === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              aria-pressed={active}
              className={cx(
                'inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors',
                active
                  ? 'border-primary bg-primary text-white'
                  : 'border-line bg-white text-muted hover:border-primary/40 hover:text-ink',
              )}
            >
              {t.label}
              <span
                className={cx(
                  'rounded-full px-1.5 text-xs tabular-nums',
                  active ? 'bg-white/20 text-white' : 'bg-surface text-muted',
                )}
              >
                {counts[t.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bar aksi */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari nama atau file…"
              className="h-10 pl-9 text-sm"
              aria-label="Cari kandidat"
            />
          </div>

          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSortOpen((v) => !v)}
              aria-expanded={sortOpen}
            >
              <ArrowDownUp className="size-3.5" />
              {sort === 'waktu' ? 'Terbaru' : sort === 'nama' ? 'Nama' : 'Skor'}
              <ChevronDown className="size-3.5" />
            </Button>
            {sortOpen ? (
              <div className="absolute right-0 top-11 z-20 w-40 overflow-hidden rounded-xl border border-line bg-white shadow-lg">
                {(
                  [
                    ['waktu', 'Terbaru'],
                    ['nama', 'Nama A–Z'],
                    ['skor', 'Skor tertinggi'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setSort(v);
                      setSortOpen(false);
                    }}
                    className={cx(
                      'block w-full px-3 py-2 text-left text-sm hover:bg-surface',
                      sort === v ? 'font-medium text-primary' : 'text-ink',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {selected.size > 0 ? (
            <>
              <Button size="sm" onClick={() => setBulkOpen(true)}>
                Ubah {selected.size} kandidat
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setConfirmHapus({ ids: [...selected], label: `${selected.size} kandidat terpilih` })
                }
              >
                <Trash2 className="size-3.5" />
                Hapus
              </Button>
            </>
          ) : null}

          <div className="ml-auto flex items-center gap-2">
            <input
              ref={imporRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void pilihBerkasImpor(f);
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => imporRef.current?.click()}
              loading={imporBusy}
            >
              <FileUp className="size-3.5" />
              Impor Excel
            </Button>
            <Button variant="secondary" size="sm" onClick={exportExcel}>
              <FileSpreadsheet className="size-3.5" />
              Unduh Excel
            </Button>
          </div>
        </div>
      </Card>

      {/* Tabel */}
      <Card className="overflow-hidden">
        <div
          className="grid items-center gap-3 border-b border-line bg-surface/70 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted"
          style={{ gridTemplateColumns: GRID }}
        >
          <input
            type="checkbox"
            checked={allChecked}
            onChange={toggleAll}
            aria-label="Pilih semua kandidat di halaman ini"
            className="size-4 accent-[#005CAA]"
          />
          <span>Kandidat</span>
          <span>Status</span>
          <span className="text-right">Skor</span>
          <span>Ringkasan alasan</span>
          <span>Diproses</span>
        </div>

        {!items ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <FileText className="mx-auto size-8 text-muted" />
            <p className="mt-3 text-sm font-medium text-ink">
              {q ? 'Tidak ada kandidat yang cocok' : 'Belum ada kandidat'}
            </p>
            <p className="mt-1 text-xs text-muted">
              {q
                ? 'Coba kata kunci lain atau ganti filter status.'
                : 'Unggah CV di tab Upload untuk memulai screening.'}
            </p>
          </div>
        ) : (
          <>
            <div ref={parentRef} className="thin-scroll max-h-[560px] overflow-auto">
              <div
                style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }}
              >
                {virtualizer.getVirtualItems().map((vi) => {
                  const c = items[vi.index];
                  const fs = c.final_status ? FINAL_STATUS[c.final_status] : null;
                  const checked = selected.has(c.id);
                  return (
                    <div
                      key={c.id}
                      role="row"
                      tabIndex={0}
                      onClick={() => setDetailId(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setDetailId(c.id);
                      }}
                      className={cx(
                        // `right-0` wajib: elemen absolut tanpa lebar akan
                        // menyusut selebar isinya, sehingga kolom grid tidak
                        // sejajar dengan baris judul di atasnya.
                        'absolute left-0 right-0 top-0 grid cursor-pointer items-center gap-3 border-b border-line/70 px-4 text-sm transition-colors hover:bg-surface/70',
                        checked && 'bg-primary-soft/50',
                      )}
                      style={{
                        gridTemplateColumns: GRID,
                        height: `${vi.size}px`,
                        transform: `translateY(${vi.start}px)`,
                      }}
                    >
                      <div onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(c.id)}
                          aria-label={`Pilih ${c.name ?? c.source_filename}`}
                          className="size-4 accent-[#005CAA]"
                        />
                      </div>

                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">
                          {c.name ?? 'Nama belum terbaca'}
                        </p>
                        <p className="truncate text-xs text-muted">{c.source_filename}</p>
                      </div>

                      <div>
                        {c.final_status ? (
                          <Badge tone={FINAL_STATUS[c.final_status].tone}>
                            {c.final_status === 'lulus' ? (
                              <CheckCircle2 className="size-3" />
                            ) : c.final_status === 'review' ? (
                              <AlertTriangle className="size-3" />
                            ) : (
                              <XCircle className="size-3" />
                            )}
                            {FINAL_STATUS[c.final_status].label}
                          </Badge>
                        ) : c.process_status === 'failed' ? (
                          <Badge tone={gagalSistem(c.fail_reason) ? 'warning' : 'danger'}>
                            {gagalSistem(c.fail_reason) ? (
                              <AlertTriangle className="size-3" />
                            ) : (
                              <XCircle className="size-3" />
                            )}
                            {gagalSistem(c.fail_reason) ? 'Gagal Sistem' : 'Gagal Baca'}
                          </Badge>
                        ) : (
                          <Badge tone="info">
                            <Loader2 className="size-3 animate-spin" />
                            {statusLabel(c.process_status)}
                          </Badge>
                        )}
                      </div>

                      <span className="text-right tabular-nums text-ink">
                        {c.score != null ? c.score : '—'}
                      </span>

                      <span className="truncate text-xs text-muted">
                        {c.fail_reason ?? c.summary ?? '—'}
                      </span>

                      <span className="text-xs text-muted">
                        {c.processed_at ? fmtWIB(c.processed_at) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-muted">
              <span>{items.length} baris dimuat</span>
              {cursor ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={loadingMore}
                  onClick={async () => {
                    setLoadingMore(true);
                    await load(true);
                    setLoadingMore(false);
                  }}
                >
                  Muat lebih banyak
                </Button>
              ) : (
                <span>Semua data sudah dimuat</span>
              )}
            </div>
          </>
        )}
      </Card>

      {/* Panel detail */}
      <Drawer
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetail(null);
        }}
        title={
          detail ? (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[17px] font-semibold leading-snug tracking-tight text-ink">
                  {detail.name ?? 'Nama belum terbaca'}
                </h2>
                {detail.final_status ? (
                  <Badge tone={FINAL_STATUS[detail.final_status].tone}>
                    {FINAL_STATUS[detail.final_status].label}
                  </Badge>
                ) : detail.process_status === 'failed' ? (
                  <Badge tone={gagalSistem(detail.fail_reason) ? 'warning' : 'danger'}>
                    {gagalSistem(detail.fail_reason) ? 'Gagal Sistem' : 'Gagal Baca'}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-1 truncate text-xs text-muted">{detail.source_filename}</p>
            </div>
          ) : (
            <div className="h-6 w-40 animate-pulse rounded bg-surface" />
          )
        }
        footer={
          detail ? (
            <div className="flex w-full flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-surface p-1">
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => setOverrideFor({ ids: [detail.id], next: 'lulus' })}
                >
                  <CheckCircle2 className="size-3.5" />
                  Setujui
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setOverrideFor({ ids: [detail.id], next: 'tidak_lulus' })}
                >
                  <XCircle className="size-3.5" />
                  Tolak
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setOverrideFor({ ids: [detail.id], next: 'review' })}
                >
                  <AlertTriangle className="size-3.5" />
                  Tandai Review
                </Button>
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={aksiBusy || detail.process_status === 'processing'}
                  onClick={() => void rescan(detail.id)}
                  title="Baca ulang CV ini dengan AI memakai file sementara yang masih tersimpan"
                >
                  <RefreshCw className={cx('size-3.5', aksiBusy && 'animate-spin')} />
                  Baca ulang
                </Button>
                <span className="mx-0.5 hidden h-6 w-px bg-line sm:block" aria-hidden />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={aksiBusy}
                  onClick={() =>
                    setConfirmHapus({
                      ids: [detail.id],
                      label: detail.name ?? detail.source_filename,
                    })
                  }
                  className="text-danger hover:bg-danger-soft"
                >
                  <Trash2 className="size-3.5" />
                  Hapus
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        {detailBusy ? (
          <Spinner />
        ) : detail ? (
          <CandidateBody detail={detail} />
        ) : (
          <p className="text-sm text-muted">Data tidak tersedia.</p>
        )}
      </Drawer>

      {/* Override massal */}
      <OverrideModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        count={selected.size}
        onConfirm={(next, reason) => {
          setSelected(new Set());
          setBulkOpen(false);
          void overrideMany([...selected], next, reason);
        }}
      />

      {/* Override satu kandidat */}
      <OverrideModal
        open={!!overrideFor}
        onClose={() => setOverrideFor(null)}
        count={overrideFor?.ids.length ?? 1}
        initialStatus={overrideFor?.next}
        onConfirm={(next, reason) => {
          const ids = overrideFor?.ids ?? [];
          setOverrideFor(null);
          if (ids.length) void overrideMany(ids, next, reason);
        }}
      />

      {/* Impor balik: berkas Excel yang sudah diubah HRD */}
      <Modal
        open={!!impor}
        onClose={() => {
          if (!imporBusy) setImpor(null);
        }}
        wide
        title="Terapkan perubahan dari Excel"
        description="Hanya baris yang statusnya berbeda dari aplikasi yang akan diubah. Setiap perubahan tercatat di riwayat review kandidat dan audit log."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setImpor(null)}
              disabled={imporBusy}
            >
              Batal
            </Button>
            <Button onClick={terapkanImpor} loading={imporBusy}>
              Terapkan {impor?.pratinjau.berubah ?? 0} perubahan
            </Button>
          </>
        }
      >
        {impor ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Diubah', value: impor.pratinjau.berubah, tone: 'text-primary' },
                { label: 'Sudah sama', value: impor.pratinjau.sama, tone: 'text-muted' },
                { label: 'Di luar lowongan', value: impor.pratinjau.asing, tone: 'text-warning' },
                { label: 'Tanpa status', value: impor.pratinjau.tanpa_status, tone: 'text-muted' },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-line bg-surface px-3 py-2.5">
                  <p className={cx('text-lg font-semibold tabular-nums', s.tone)}>{s.value}</p>
                  <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
                    {s.label}
                  </p>
                </div>
              ))}
            </div>

            <p className="text-xs text-muted">
              Berkas <span className="font-medium text-ink">{impor.file.name}</span> ·{' '}
              {impor.pratinjau.total_baris} baris dibaca
            </p>

            {impor.pratinjau.changes?.length ? (
              <div className="overflow-hidden rounded-xl border border-line">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-line bg-surface/70 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <span>Kandidat</span>
                  <span>Status baru</span>
                </div>
                <div className="thin-scroll max-h-64 divide-y divide-line overflow-y-auto">
                  {impor.pratinjau.changes.map((c, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{c.nama}</p>
                        {c.catatan ? (
                          <p className="mt-0.5 text-xs leading-relaxed text-muted">{c.catatan}</p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-xs">
                        <span className="text-muted">{c.dari}</span>
                        <span className="text-line">→</span>
                        <span className="font-medium text-ink">{c.ke}</span>
                      </div>
                    </div>
                  ))}
                </div>
                {impor.pratinjau.berubah > impor.pratinjau.changes.length ? (
                  <p className="border-t border-line bg-surface/60 px-3 py-2 text-xs text-muted">
                    +{impor.pratinjau.berubah - impor.pratinjau.changes.length} perubahan lain
                    tidak ditampilkan.
                  </p>
                ) : null}
              </div>
            ) : null}

            {impor.pratinjau.issues?.length ? (
              <ul className="space-y-1 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs text-ink">
                {impor.pratinjau.issues.map((it, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <span>{it}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Baca ulang: berkas perlu dikirim lagi */}
      <Modal
        open={!!perluBerkas}
        onClose={() => {
          setPerluBerkas(null);
          setBerkasBaru(null);
        }}
        title="Kirim ulang berkas CV"
        description={perluBerkas?.pesan}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={aksiBusy}
              onClick={() => {
                setPerluBerkas(null);
                setBerkasBaru(null);
              }}
            >
              Batal
            </Button>
            <Button
              loading={aksiBusy}
              disabled={!berkasBaru}
              onClick={() => perluBerkas && berkasBaru && void rescan(perluBerkas.id, berkasBaru)}
            >
              <RefreshCw className="size-4" />
              Baca ulang
            </Button>
          </>
        }
      >
        <label className="block text-sm font-medium text-ink" htmlFor="berkas-ulang">
          Berkas CV
        </label>
        <input
          id="berkas-ulang"
          type="file"
          accept=".pdf,.docx,.jpg,.jpeg,.png"
          onChange={(e) => setBerkasBaru(e.target.files?.[0] ?? null)}
          className="mt-2 block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium"
        />
        <p className="mt-3 text-xs leading-relaxed text-muted">
          CV asli tidak disimpan di server — hanya dibaca lalu dihapus. Berkas yang
          dikirim di sini dipakai sekali untuk membaca ulang, lalu dihapus lagi setelah
          selesai atau setelah masa simpan sementara habis (48 jam).
        </p>
      </Modal>

      {/* Konfirmasi hapus (satu atau beberapa kandidat) */}
      <Modal
        open={!!confirmHapus}
        onClose={() => setConfirmHapus(null)}
        title="Hapus kandidat?"
        description={
          confirmHapus
            ? `${confirmHapus.label} akan dihapus beserta hasil bacaan dan penilaiannya. Tindakan ini tidak bisa dibatalkan.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmHapus(null)} disabled={aksiBusy}>
              Batal
            </Button>
            <Button
              variant="danger"
              loading={aksiBusy}
              onClick={() => confirmHapus && void hapus(confirmHapus.ids)}
            >
              <Trash2 className="size-4" />
              Hapus
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          File CV asli tidak tersimpan di server, jadi tidak ada yang perlu dihapus di
          tempat lain. Data kandidat, ekstraksi, dan riwayat review ikut hilang dari
          daftar ini.
        </p>
      </Modal>
    </div>
  );

  /** Baca ulang satu CV. Tanpa berkas: memakai file sementara yang masih ada.
   *  Bila server menjawab 409 (file sudah disapu), minta berkasnya dikirim lagi. */
  async function rescan(id: string, file?: File) {
    setAksiBusy(true);
    try {
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        await api(`/candidates/${id}/retry`, { method: 'POST', body: fd });
      } else {
        await api(`/candidates/${id}/retry`, { method: 'POST' });
      }
      toast.push('CV diantrekan untuk dibaca ulang. Hasil baru muncul beberapa saat lagi.', 'success');
      setPerluBerkas(null);
      setBerkasBaru(null);
      setDetailId(null);
      setDetail(null);
      await load(false);
      onChanged?.();
    } catch (e) {
      if (!file && e instanceof ApiError && e.status === 409) {
        setBerkasBaru(null);
        setPerluBerkas({ id, pesan: e.message });
      } else {
        toast.push(messageOf(e), 'danger');
      }
    } finally {
      setAksiBusy(false);
    }
  }

  async function hapus(ids: string[]) {
    setAksiBusy(true);
    try {
      if (ids.length === 1) {
        await api(`/candidates/${ids[0]}`, { method: 'DELETE' });
      } else {
        await api('/candidates/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        });
      }
      toast.push(
        ids.length === 1 ? 'Kandidat dihapus.' : `${ids.length} kandidat dihapus.`,
        'success',
      );
      setSelected(new Set());
      setConfirmHapus(null);
      if (detailId && ids.includes(detailId)) {
        setDetailId(null);
        setDetail(null);
      }
      await load(false);
      onChanged?.();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setAksiBusy(false);
    }
  }

  async function overrideMany(ids: string[], next: FinalStatus, reason: string) {
    try {
      if (ids.length === 1) {
        await api(`/candidates/${ids[0]}/override`, {
          method: 'POST',
          body: JSON.stringify({ new_status: next, reason }),
        });
      } else {
        await api('/candidates/bulk-override', {
          method: 'POST',
          body: JSON.stringify({ ids, new_status: next, reason }),
        });
      }
      toast.push(
        `${ids.length} kandidat diubah menjadi ${FINAL_STATUS[next].label}.`,
        'success',
      );
      if (detailId && ids.includes(detailId)) {
        const d = await api<CandidateDetail>(`/candidates/${detailId}`);
        setDetail(d);
      }
      await load(false);
      onChanged?.();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    }
  }
}

/* ------------------------------ Isi panel ------------------------------ */

function CandidateBody({ detail }: { detail: CandidateDetail }) {
  const ex = detail.ekstraksi;
  const ev = detail.evaluasi;

  // Kenapa "Pengalaman 0 bulan" padahal CV berisi pekerjaan: jenis kerjanya
  // tidak dicentang di Konfigurasi pengalaman, atau tanggalnya tidak terbaca.
  // Ditampilkan apa adanya supaya angkanya tidak terlihat seperti salah hitung.
  const counted = new Set<string>(
    detail.experience_config?.counted_types ?? ['full_time', 'kontrak', 'tidak_jelas'],
  );
  const entri = ex?.data.pengalaman ?? [];
  const tanggalTerbaca = (s: string | null | undefined) =>
    s === 'sekarang' || /^\d{4}-\d{2}$/.test(s ?? '');
  const nJenisDiabaikan = entri.filter((p) => !counted.has(p.tipe)).length;
  const nTanggalKurang = entri.filter(
    (p) => !(tanggalTerbaca(p.mulai) && tanggalTerbaca(p.selesai)),
  ).length;
  const nolBulan = (ex?.derived.pengalaman_bulan ?? -1) === 0 && entri.length > 0;

  return (
    <div className="space-y-6">
      {ev ? (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">Keputusan sistem</h3>
            <span className="text-xs text-muted">
              Skor {ev.score ?? 0} · kriteria v{ev.version ?? '—'}
            </span>
          </div>
          <p className="rounded-xl bg-surface px-3.5 py-3 text-sm text-ink">
            {ev.summary ?? '—'}
          </p>
          <ul className="mt-3 space-y-2">
            {ev.details.map((d, i) => (
              <li
                key={`${d.field}-${i}`}
                className="flex items-start gap-2.5 rounded-lg border border-line px-3 py-2"
              >
                <ResultIcon result={d.result} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">
                    {labelOf(d.field)}
                  </p>
                  <p className="text-xs text-muted">{d.note || RESULT_LABEL[d.result]}</p>
                </div>
                <span className="shrink-0 text-xs text-muted">
                  {RESULT_LABEL[d.result]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : detail.fail_reason ? (
        <section
          className={
            gagalSistem(detail.fail_reason)
              ? 'rounded-xl border border-warning/30 bg-warning-soft px-4 py-3'
              : 'rounded-xl border border-danger/25 bg-danger-soft px-4 py-3'
          }
        >
          <p className="text-sm font-semibold text-ink">
            {gagalSistem(detail.fail_reason) ? 'Gagal Sistem' : 'Gagal Baca'}
          </p>
          <p className="mt-1 text-sm text-muted">{detail.fail_reason}</p>
          <p className="mt-2 text-xs text-muted">
            {gagalSistem(detail.fail_reason)
              ? 'File CV tidak perlu diunggah ulang. Tekan Baca ulang beberapa saat lagi; kalau tetap gagal, hubungi admin.'
              : `Periksa file asli di komputer Anda: ${detail.source_filename}`}
          </p>
          {detail.fail_detail ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-muted">Kenapa gagal (teknis)</summary>
              <p className="mt-1 break-words rounded-md bg-white/60 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-muted">
                {detail.fail_detail}
              </p>
            </details>
          ) : null}
        </section>
      ) : null}

      {ex ? (
        <>
          <section>
            <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Data terbaca</h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <Row label="Nama" value={ex.data.nama} />
              <Row label="Domisili" value={ex.data.domisili} />
              <Row label="Tanggal lahir" value={ex.data.tanggal_lahir} />
              <Row label="Model" value={ex.model} />
            </dl>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {ex.data.skills.length > 0 ? (
                ex.data.skills.map((s) => (
                  <Badge key={s} tone="info">
                    {s}
                  </Badge>
                ))
              ) : (
                <span className="text-xs text-muted">Keahlian tidak tertulis.</span>
              )}
            </div>
          </section>

          <section>
            <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Nilai turunan</h3>
            <div className="grid grid-cols-2 gap-2">
              <Derived label="Umur" value={ex.derived.umur ?? '—'} suffix="tahun" />
              <Derived
                label="Pendidikan tertinggi"
                value={ex.derived.pendidikan_tertinggi ?? '—'}
              />
              <Derived
                label="IPK ternormalisasi"
                value={ex.derived.ipk_norm != null ? ex.derived.ipk_norm.toFixed(2) : '—'}
              />
              <Derived
                label="Pengalaman"
                value={ex.derived.pengalaman_bulan}
                suffix="bulan"
              />
            </div>
            {nolBulan ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5 text-xs text-ink">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                <div>
                  <p className="font-medium">Pengalaman dihitung 0 bulan.</p>
                  <ul className="mt-1 list-disc pl-4 text-muted">
                    {nJenisDiabaikan > 0 ? (
                      <li>
                        {nJenisDiabaikan} entri jenis kerjanya tidak dicentang di tab
                        Kriteria → Konfigurasi pengalaman.
                      </li>
                    ) : null}
                    {nTanggalKurang > 0 ? (
                      <li>
                        {nTanggalKurang} entri tidak punya bulan mulai/selesai yang terbaca
                        di CV.
                      </li>
                    ) : null}
                  </ul>
                </div>
              </div>
            ) : null}
            <p className="mt-2 text-xs text-muted">
              Semua nilai di atas dihitung kode dari data mentah, bukan oleh AI.
            </p>
          </section>

          <section>
            <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Pendidikan</h3>
            {ex.data.pendidikan.length === 0 ? (
              <p className="text-sm text-muted">Tidak tertulis.</p>
            ) : (
              <ul className="space-y-2.5">
                {ex.data.pendidikan.map((p, i) => (
                  <li key={i} className="flex gap-3 rounded-xl border border-line px-3.5 py-3 text-sm">
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-surface text-[11px] font-semibold tabular-nums text-muted">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug text-ink">
                        {[p.jenjang, p.jurusan].filter(Boolean).join(' — ') || '—'}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">
                        {p.institusi ?? 'Institusi tidak tertulis'}
                        {p.tahun_lulus ? ` · lulus ${p.tahun_lulus}` : ''}
                        {p.ipk != null ? ` · IPK ${p.ipk}` : ''}
                      </p>
                      {p.bukti ? (
                        <p className="mt-2 rounded-md border-l-2 border-primary/30 bg-surface px-2.5 py-1.5 text-[11px] italic leading-snug text-muted">
                          “{p.bukti}”
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Pengalaman</h3>
            {ex.data.pengalaman.length === 0 ? (
              <p className="text-sm text-muted">Tidak tertulis.</p>
            ) : (
              <ul className="space-y-2.5">
                {ex.data.pengalaman.map((p, i) => (
                  <li key={i} className="flex gap-3 rounded-xl border border-line px-3.5 py-3 text-sm">
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-surface text-[11px] font-semibold tabular-nums text-muted">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug text-ink">
                        {[p.posisi, p.perusahaan].filter(Boolean).join(' · ') || '—'}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
                        <span className="tabular-nums">
                          {p.mulai ?? '?'} – {p.selesai ?? '?'}
                        </span>
                        <span className="text-line">·</span>
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">
                          {p.tipe.replace('_', ' ')}
                        </span>
                      </p>
                      {p.bukti ? (
                        <p className="mt-2 rounded-md border-l-2 border-primary/30 bg-surface px-2.5 py-1.5 text-[11px] italic leading-snug text-muted">
                          “{p.bukti}”
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {Object.keys(ex.data.custom).length > 0 ? (
            <section>
              <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Kriteria custom</h3>
              <ul className="space-y-1.5">
                {Object.entries(ex.data.custom).map(([k, v]) => (
                  <li key={k} className="flex items-start justify-between gap-3 text-sm">
                    <span className="font-mono text-xs text-muted">{k}</span>
                    <span className="text-right text-ink">
                      {v.nilai == null ? '—' : String(v.nilai)}
                      {v.bukti ? (
                        <span className="block text-xs italic text-muted">“{v.bukti}”</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {ex.evidence.length > 0 ? (
            <section>
              <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">Bukti kutipan</h3>
              <ul className="space-y-1.5">
                {ex.evidence.map((e, i) => (
                  <li
                    key={i}
                    className="rounded-lg bg-surface px-3 py-2 text-xs italic text-muted"
                  >
                    “{e}”
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {ex.flags.length > 0 ? (
            <section className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                <AlertTriangle className="size-4 text-warning" />
                Catatan konsistensi
              </p>
              <ul className="mt-1.5 list-disc pl-5 text-xs text-muted">
                {ex.flags.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      <section>
        <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">
          Kontak
        </h3>
        {detail.kontak ? (
          <div className="space-y-1.5 text-sm">
            <ContactLine icon={<Mail className="size-3.5" />} values={detail.kontak.email} />
            <ContactLine icon={<Phone className="size-3.5" />} values={detail.kontak.telp} />
            <ContactLine icon={<MapPin className="size-3.5" />} values={detail.kontak.alamat} />
          </div>
        ) : (
          <p className="text-sm text-muted">Tidak ada kontak yang terbaca.</p>
        )}
        <p className="mt-2 text-xs text-muted">{detail.catatan_privasi}</p>
      </section>

      <section>
        <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-muted">
          Riwayat review
        </h3>
        {detail.riwayat_review.length === 0 ? (
          <p className="text-sm text-muted">Belum ada review manual.</p>
        ) : (
          <ul className="space-y-2.5">
            {detail.riwayat_review.map((h, i) => (
              <li key={i} className="flex gap-3 rounded-xl border border-line px-3.5 py-3">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-surface text-[11px] font-semibold tabular-nums text-muted">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {h.old_status ? (
                      <>
                        <StatusPill status={h.old_status} />
                        <span className="text-xs text-muted">→</span>
                      </>
                    ) : null}
                    <StatusPill status={h.new_status} />
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    {h.reason} · {h.oleh ?? 'HRD'} · {fmtWIB(h.at)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const meta = FINAL_STATUS[status as FinalStatus];
  if (!meta) return <span className="text-sm text-ink">{statusLabel(status)}</span>;
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

function ResultIcon({ result }: { result: RuleResult }) {
  if (result === 'pass') return <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />;
  if (result === 'fail') return <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />;
  return <HelpCircle className="mt-0.5 size-4 shrink-0 text-warning" />;
}

function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="truncate font-medium text-ink">{value ?? '—'}</dd>
    </div>
  );
}

function Derived({
  label,
  value,
  suffix,
}: {
  label: string;
  value: string | number;
  suffix?: string;
}) {
  return (
    <div className="rounded-lg bg-surface px-3 py-2">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-base font-semibold text-ink">
        {value}
        {suffix ? <span className="ml-1 text-xs font-normal text-muted">{suffix}</span> : null}
      </p>
    </div>
  );
}

function ContactLine({
  icon,
  values,
}: {
  icon: React.ReactNode;
  values?: string[];
}) {
  if (!values || values.length === 0) return null;
  return (
    <p className="flex items-start gap-2 text-ink">
      <span className="mt-0.5 text-muted">{icon}</span>
      <span className="break-all">{values.join(', ')}</span>
    </p>
  );
}

/* ---------------------------- Modal override --------------------------- */

function OverrideModal({
  open,
  onClose,
  count,
  initialStatus = 'lulus',
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  count: number;
  initialStatus?: FinalStatus;
  onConfirm: (next: FinalStatus, reason: string) => void;
}) {
  const [next, setNext] = useState<FinalStatus>(initialStatus);
  const [reason, setReason] = useState('');
  const [preset, setPreset] = useState('');

  useEffect(() => {
    if (open) {
      setNext(initialStatus);
      setReason('');
      setPreset('');
    }
  }, [open, initialStatus]);

  const presets: Record<FinalStatus, string[]> = {
    lulus: ['Data sudah jelas dan kandidat memenuhi syarat.', 'Keputusan sistem keliru, kandidat layak.'],
    tidak_lulus: ['Ada syarat wajib yang tidak terpenuhi.', 'Data yang terbaca tidak sesuai dengan CV asli.'],
    review: ['Perlu diskusi dengan tim sebelum diputuskan.', 'Ada data yang perlu dikonfirmasi ke kandidat.'],
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={count > 1 ? `Ubah ${count} kandidat` : 'Ubah keputusan'}
      description="Alasan wajib diisi dan dicatat di audit log."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            onClick={() => {
              const finalReason = [preset, reason].filter(Boolean).join(' — ').trim();
              if (finalReason.length < 3) return;
              onConfirm(next, finalReason);
            }}
            disabled={!preset && reason.trim().length < 3}
          >
            Simpan keputusan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Status baru">
          <Select value={next} onChange={(e) => setNext(e.target.value as FinalStatus)}>
            <option value="lulus">Lulus</option>
            <option value="review">Perlu Review</option>
            <option value="tidak_lulus">Tidak Lulus</option>
          </Select>
        </Field>

        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">Pilihan alasan umum</p>
          <div className="flex flex-wrap gap-2">
            {presets[next].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset((cur) => (cur === p ? '' : p))}
                aria-pressed={preset === p}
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

        <Field label="Catatan tambahan" hint="Boleh dikosongkan bila memilih alasan umum.">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Tulis alasan spesifik…"
            maxLength={500}
          />
        </Field>
      </div>
    </Modal>
  );
}
