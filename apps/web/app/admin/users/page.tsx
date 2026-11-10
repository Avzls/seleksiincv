'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, ShieldCheck, UserRound } from 'lucide-react';
import { Shell } from '@/components/Shell';
import { AdminNav } from '@/components/AdminNav';
import { AdminOnly, isDenied } from '@/components/AdminOnly';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import type { AdminUser, Role } from '@/lib/types';
import { fmtWIB } from '@/lib/ui';

export default function AdminUsersPage() {
  const toast = useToast();
  const [items, setItems] = useState<AdminUser[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<{ items: AdminUser[] }>('/admin/users');
      setItems(res.items);
    } catch (e) {
      if (isDenied(e)) {
        setDenied(true);
        return;
      }
      toast.push(messageOf(e), 'danger');
      setItems([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function patch(id: string, body: Record<string, unknown>) {
    setBusy(id);
    try {
      await api(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast.push('User diperbarui.', 'success');
      await load();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setBusy(null);
    }
  }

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
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">User</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">Kelola akun admin dan HRD.</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          Tambah user
        </Button>
      </div>

      <AdminNav />

      {!items ? (
        <Card className="space-y-2 p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<UserRound className="size-8" />}
          title="Belum ada user"
          description="Tambahkan akun HRD atau admin. Semua user masuk lewat Login Google dengan email yang didaftarkan di sini."
          action={
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              Tambah user
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-line">
            {items.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center gap-3 px-5 py-3.5 transition-colors hover:bg-surface/60"
              >
                <span className="flex size-9 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary ring-1 ring-primary/10">
                  {u.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{u.name}</p>
                  <p className="truncate text-xs text-muted">{u.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  {u.google_linked ? (
                    <Badge tone="info">Google</Badge>
                  ) : (
                    <Badge>Lokal</Badge>
                  )}
                  <Badge tone={u.role === 'admin' ? 'warning' : 'neutral'}>
                    {u.role === 'admin' ? (
                      <ShieldCheck className="size-3" />
                    ) : (
                      <UserRound className="size-3" />
                    )}
                    {u.role === 'admin' ? 'Admin' : 'HRD'}
                  </Badge>
                  <Badge tone={u.active ? 'success' : 'danger'}>
                    {u.active ? 'Aktif' : 'Nonaktif'}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    aria-label={`Peran ${u.name}`}
                    value={u.role}
                    disabled={busy === u.id}
                    onChange={(e) => void patch(u.id, { role: e.target.value as Role })}
                    className="h-9 w-28 text-sm"
                  >
                    <option value="hrd">HRD</option>
                    <option value="admin">Admin</option>
                  </Select>
                  <Button
                    size="sm"
                    variant={u.active ? 'secondary' : 'primary'}
                    loading={busy === u.id}
                    onClick={() => void patch(u.id, { active: !u.active })}
                  >
                    {u.active ? 'Nonaktifkan' : 'Aktifkan'}
                  </Button>
                </div>
                <span className="w-40 text-right text-xs whitespace-nowrap text-muted">
                  {u.created_at ? fmtWIB(u.created_at) : '—'}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <CreateUserModal
        open={open}
        onClose={() => setOpen(false)}
        onCreated={() => {
          setOpen(false);
          toast.push('User dibuat.', 'success');
          void load();
        }}
      />
    </Shell>
  );
}

function CreateUserModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('hrd');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api('/admin/users', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), name: name.trim(), role }),
      });
      setEmail('');
      setName('');
      setRole('hrd');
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
      title="Tambah user"
      description="User akan masuk lewat Login Google dengan email ini."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={submit} loading={busy} disabled={!email.includes('@') || name.length < 2}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label="Email"
          htmlFor="nu-email"
          hint="Harus sama dengan email Google yang akan dipakai login."
        >
          <Input
            id="nu-email"
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@perusahaan.id"
          />
        </Field>
        <Field label="Nama" htmlFor="nu-name" hint="Tampil di header dan audit log.">
          <Input
            id="nu-name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama lengkap"
          />
        </Field>
        <Field
          label="Peran"
          hint={
            role === 'admin'
              ? 'Admin bisa mengelola user, lowongan, dan pengaturan sistem.'
              : 'HRD mengelola lowongan dan data kandidat.'
          }
        >
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="hrd">HRD</option>
            <option value="admin">Admin</option>
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
