'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Filter, History, RotateCcw } from 'lucide-react';
import { Shell } from '@/components/Shell';
import { AdminNav } from '@/components/AdminNav';
import { AdminOnly, isDenied } from '@/components/AdminOnly';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, Field, Input, Select, Skeleton } from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { AuditRow } from '@/lib/types';
import { fmtWIB } from '@/lib/ui';

const ACTIONS = [
  '',
  'login',
  'logout',
  'dev_role',
  'job.create',
  'job.update',
  'job.close',
  'job.reopen',
  'job.delete',
  'job.transfer',
  'criteria.save',
  'criteria.re_evaluate',
  'custom_field.create',
  'custom_field.update',
  'custom_field.delete',
  'aliases.update',
  'batch.create',
  'batch.file',
  'batch.start',
  'batch.pause',
  'batch.resume',
  'batch.cancel',
  'batch.retry',
  'candidate.override',
  'candidate.bulk_override',
  'export.create',
  'settings.update',
  'user.create',
  'user.update',
];

type Filters = { user: string; action: string; from: string; to: string };

const EMPTY: Filters = { user: '', action: '', from: '', to: '' };

export default function AdminAuditPage() {
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const load = useCallback(
    async (cursor?: string | null, append = false) => {
      setBusy(true);
      try {
        const qs = new URLSearchParams({ limit: '80' });
        if (applied.user.trim()) qs.set('user', applied.user.trim());
        if (applied.action) qs.set('action', applied.action);
        if (applied.from) qs.set('from', new Date(`${applied.from}T00:00:00+07:00`).toISOString());
        if (applied.to) qs.set('to', new Date(`${applied.to}T23:59:59+07:00`).toISOString());
        if (cursor) qs.set('cursor', cursor);

        const res = await api<{ items: AuditRow[]; nextCursor: string | null }>(
          `/admin/audit-logs?${qs.toString()}`,
        );
        setRows((prev) => (append && prev ? [...prev, ...res.items] : res.items));
        setNext(res.nextCursor ?? null);
      } catch (e) {
        if (isDenied(e)) {
          setDenied(true);
          return;
        }
        toast.push(messageOf(e), 'danger');
        if (!append) setRows([]);
      } finally {
        setBusy(false);
      }
    },
    [applied, toast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (denied) {
    return (
      <Shell>
        <AdminOnly />
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">Admin</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Audit log</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Jejak aksi penting: login, kriteria, override, export, serah terima, pengaturan.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setFilters(EMPTY);
              setApplied(EMPTY);
            }}
            disabled={busy}
          >
            <RotateCcw className="size-4" />
            Reset
          </Button>
          <Button onClick={() => setApplied(filters)} loading={busy}>
            <Filter className="size-4" />
            Terapkan
          </Button>
        </div>
      </div>

      <AdminNav />

      <Card className="mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="User (email)">
            <Input
              value={filters.user}
              onChange={(e) => setFilters((f) => ({ ...f, user: e.target.value }))}
              placeholder="hrd@seleksiin.local"
            />
          </Field>
          <Field label="Aksi">
            <Select
              value={filters.action}
              onChange={(e) => setFilters((f) => ({ ...f, action: e.target.value }))}
            >
              {ACTIONS.map((a) => (
                <option key={a || 'all'} value={a}>
                  {a || 'Semua aksi'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Dari tanggal">
            <Input
              type="date"
              value={filters.from}
              onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
            />
          </Field>
          <Field label="Sampai tanggal">
            <Input
              type="date"
              value={filters.to}
              onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
            />
          </Field>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {!rows ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
            <History className="size-8 text-muted" />
            <p className="text-sm font-medium text-ink">Tidak ada aktivitas</p>
            <p className="max-w-sm text-xs leading-relaxed text-muted">
              Tidak ada log yang cocok dengan filter ini. Coba longgarkan filter
              atau tekan Reset.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-line bg-surface text-left text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-4 py-3 font-semibold">Waktu</th>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Aksi</th>
                  <th className="px-4 py-3 font-semibold">Entitas</th>
                  <th className="px-4 py-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top transition-colors hover:bg-surface/60">
                    <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-muted">
                      {r.at ? fmtWIB(r.at) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium leading-snug text-ink">{r.name || '—'}</p>
                      <p className="mt-0.5 text-xs text-muted">{r.email || '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={r.action.startsWith('admin') ? 'warning' : 'info'}
                        className="font-mono"
                      >
                        {r.action}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      <p className="text-ink">{r.entity || '—'}</p>
                      <p className="font-mono" title={r.entity_id ?? undefined}>
                        {r.entity_id ? r.entity_id.slice(0, 8) : '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      {r.meta && Object.keys(r.meta).length > 0 ? (
                        <details className="group">
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:border-primary/40 hover:text-primary">
                            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                            Lihat
                          </summary>
                          <pre className="thin-scroll mt-2 max-w-md overflow-x-auto rounded-lg border border-line bg-surface p-2.5 text-[11px] leading-relaxed text-ink">
                            {JSON.stringify(r.meta, null, 2)}
                          </pre>
                        </details>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {next ? (
        <div className="mt-4 flex justify-center">
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => void load(next, true)}
          >
            Muat lebih banyak
          </Button>
        </div>
      ) : null}
    </Shell>
  );
}
