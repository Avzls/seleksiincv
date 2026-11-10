'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Building2, Info } from 'lucide-react';
import { Shell } from '@/components/Shell';
import { AdminNav } from '@/components/AdminNav';
import { AdminOnly, isDenied } from '@/components/AdminOnly';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { AdminJobRow, AdminUser } from '@/lib/types';
import { fmtDate, statusLabel } from '@/lib/ui';

export default function AdminJobsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<AdminJobRow[] | null>(null);
  const [catatan, setCatatan] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [transfer, setTransfer] = useState<AdminJobRow | null>(null);
  const [q, setQ] = useState('');
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      const [jobs, us] = await Promise.all([
        api<{ items: AdminJobRow[]; catatan?: string }>('/admin/jobs'),
        api<{ items: AdminUser[] }>('/admin/users').catch(() => ({ items: [] })),
      ]);
      setRows(jobs.items);
      setCatatan(jobs.catatan ?? '');
      setUsers(us.items);
    } catch (e) {
      if (isDenied(e)) {
        setDenied(true);
        return;
      }
      toast.push(messageOf(e), 'danger');
      setRows([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!rows) return null;
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (r) =>
        r.title.toLowerCase().includes(needle) ||
        (r.owner_email ?? '').toLowerCase().includes(needle) ||
        (r.owner_name ?? '').toLowerCase().includes(needle),
    );
  }, [rows, q]);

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
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Lowongan</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Metadata saja. Admin tidak dapat melihat data kandidat.
          </p>
        </div>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari judul atau pemilik…"
          className="w-full max-w-xs"
          aria-label="Cari lowongan"
        />
      </div>

      <AdminNav />

      {catatan ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-primary/15 bg-primary-soft px-4 py-3 text-sm text-primary">
          <Info className="mt-0.5 size-4 shrink-0" />
          <span>{catatan}</span>
        </div>
      ) : null}

      <Card className="overflow-hidden">
        {!filtered ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <p className="text-sm font-medium text-ink">Belum ada lowongan</p>
            <p className="mt-1 text-xs text-muted">
              Lowongan muncul di sini setelah dibuat dari dashboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-line bg-surface/60 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-3 font-semibold">Lowongan</th>
                  <th className="px-4 py-3 font-semibold">Pemilik</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Kandidat</th>
                  <th className="px-4 py-3 text-right font-semibold">Lulus</th>
                  <th className="px-4 py-3 text-right font-semibold">Review</th>
                  <th className="px-4 py-3 text-right font-semibold">Gagal</th>
                  <th className="px-4 py-3 text-right font-semibold">Biaya</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-surface/50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Building2 className="size-4 shrink-0 text-muted" />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">{r.title}</p>
                          <p className="text-xs text-muted">
                            Dibuat {r.created_at ? fmtDate(r.created_at) : '—'}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-ink">{r.owner_name || '—'}</p>
                      <p className="text-xs text-muted">{r.owner_email || '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={r.status === 'open' ? 'success' : 'neutral'}>
                        {statusLabel(r.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.total_kandidat}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-success">{r.lulus}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-warning">{r.review}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-danger">
                      {r.gagal_baca}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">
                      ${Number(r.biaya_usd ?? 0).toFixed(3)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setTransfer(r)}
                        disabled={users.length === 0}
                      >
                        <ArrowRightLeft className="size-3.5" />
                        Serah terima
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TransferModal
        job={transfer}
        users={users}
        onClose={() => setTransfer(null)}
        onDone={() => {
          setTransfer(null);
          toast.push('Kepemilikan lowongan dialihkan.', 'success');
          void load();
        }}
      />
    </Shell>
  );
}

function TransferModal({
  job,
  users,
  onClose,
  onDone,
}: {
  job: AdminJobRow | null;
  users: AdminUser[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [toUser, setToUser] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (job) {
      setToUser('');
      setReason('');
    }
  }, [job]);

  async function submit() {
    if (!job) return;
    setBusy(true);
    try {
      await api(`/admin/jobs/${job.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ to_user: toUser, reason: reason.trim() }),
      });
      onDone();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={!!job}
      onClose={onClose}
      title="Serah terima lowongan"
      description={job ? `Pindahkan "${job.title}" ke HRD lain.` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={!toUser || reason.trim().length < 3}
          >
            Serahkan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Kepada" hint="Pemilik baru akan melihat seluruh data lowongan ini.">
          <Select value={toUser} onChange={(e) => setToUser(e.target.value)}>
            <option value="">Pilih user…</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} — {u.email}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Alasan" hint="Wajib, minimal 3 karakter. Tercatat di audit log.">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: HRD sebelumnya pindah divisi."
          />
        </Field>
      </div>
    </Modal>
  );
}
