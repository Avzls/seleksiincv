'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Cpu,
  Database,
  HardDrive,
  Layers,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { Shell } from '@/components/Shell';
import { AdminNav } from '@/components/AdminNav';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  Progress,
  Skeleton,
  Stat,
  cx,
} from '@/components/ui';
import { ApiError, api, messageOf } from '@/lib/api';
import type { SystemReport, UsageReport } from '@/lib/types';
import { fileSize } from '@/lib/ui';

export default function AdminPage() {
  const toast = useToast();
  const [sys, setSys] = useState<SystemReport | null>(null);
  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, u] = await Promise.all([
        api<SystemReport>('/admin/system'),
        api<UsageReport>('/admin/usage?days=14'),
      ]);
      setSys(s);
      setUsage(u);
      setForbidden(false);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 401)) {
        setForbidden(true);
      } else {
        toast.push(messageOf(e), 'danger');
      }
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (forbidden) {
    return (
      <Shell>
        <Card className="p-10 text-center">
          <ShieldAlert className="mx-auto size-10 text-warning" />
          <h1 className="mt-3 text-lg font-semibold">Halaman khusus Admin</h1>
          <p className="mt-1 text-sm text-muted">
            Akun Anda hanya punya akses HRD. Hubungi admin lain bila Anda perlu
            membuka halaman ini.
          </p>
        </Card>
      </Shell>
    );
  }

  const disk = sys?.disk;
  const diskPct = disk?.used_pct ?? 0;

  const days = (() => {
    if (!usage) return [];
    const map = new Map<string, { date: string; cost: number; calls: number }>();
    usage.harian.forEach((h) => {
      const date = String(h.hari).slice(0, 10);
      const cur = map.get(date) ?? { date, cost: 0, calls: 0 };
      cur.cost += Number(h.biaya_usd) || 0;
      cur.calls += Number(h.panggilan) || 0;
      map.set(date, cur);
    });
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-14);
  })();
  const maxCost = Math.max(0.0001, ...days.map((d) => d.cost));

  return (
    <Shell>
      <div className="mb-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
          Admin
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Ringkasan</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Antrean, disk, dan pemakaian AI. Admin tidak dapat melihat data kandidat.
        </p>
      </div>

      <AdminNav />

      {!sys ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Menunggu di antrean"
              value={sys.antrean.menunggu}
              tone="info"
              icon={<Layers className="size-4" />}
            />
            <Stat
              label="Sedang diproses"
              value={sys.antrean.aktif}
              icon={<Cpu className="size-4" />}
            />
            <Stat
              label="Gagal"
              value={sys.antrean.gagal}
              tone={sys.antrean.gagal > 0 ? 'danger' : 'neutral'}
              icon={<AlertTriangle className="size-4" />}
            />
            <Stat
              label="Biaya AI total"
              value={`$${Number(usage?.total.biaya_usd ?? 0).toFixed(3)}`}
              icon={<Wallet className="size-4" />}
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <HardDrive className="size-4 text-primary" />
                  Pemakaian disk
                </h2>
                <Badge tone={diskPct >= 90 ? 'danger' : diskPct >= 80 ? 'warning' : 'success'}>
                  {diskPct}%
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted">
                Folder sementara: {sys.temp_files.n} file · {fileSize(Number(sys.temp_files.bytes))}
              </p>
              <Progress
                value={diskPct}
                tone={diskPct >= 90 ? 'danger' : diskPct >= 80 ? 'warning' : 'info'}
                className="mt-4 h-3"
              />
              {diskPct >= 80 ? (
                <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-ink">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  {diskPct >= 90
                    ? 'Upload dinonaktifkan karena disk penuh. Hapus data lama.'
                    : 'Disk hampir penuh. Upload masih berjalan, pantau terus.'}
                </div>
              ) : null}
              <div className="mt-4 flex items-center justify-between text-xs text-muted">
                <span>Worker: {sys.worker?.state ?? 'tidak diketahui'}</span>
                <span>{sys.mode}</span>
              </div>
            </Card>

            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <Database className="size-4 text-primary" />
                  Pemakaian AI
                </h2>
                <Button variant="ghost" size="sm" onClick={() => void load()}>
                  <RefreshCw className="size-3.5" />
                  Segarkan
                </Button>
              </div>
              <p className="mt-1 text-sm text-muted">
                {Number(usage?.total.panggilan ?? 0)} panggilan ·{' '}
                {Number(usage?.total.tokens_in ?? 0).toLocaleString('id-ID')} token masuk ·{' '}
                {Number(usage?.total.tokens_out ?? 0).toLocaleString('id-ID')} token keluar
              </p>

              <div className="mt-4 flex h-32 items-end gap-1.5">
                {days.length === 0 ? (
                  <p className="text-sm text-muted">Belum ada pemakaian tercatat.</p>
                ) : (
                  days.map((d) => (
                    <div key={d.date} className="group flex flex-1 flex-col items-center justify-end gap-1">
                      <span className="text-[10px] tabular-nums text-muted opacity-0 transition-opacity group-hover:opacity-100">
                        ${d.cost.toFixed(3)}
                      </span>
                      <div
                        className={cx(
                          'w-full rounded-t bg-primary/80 transition-all group-hover:bg-primary',
                        )}
                        style={{ height: `${Math.max(3, (d.cost / maxCost) * 100)}%` }}
                        title={`${d.date}: $${d.cost.toFixed(3)} (${d.calls} panggilan)`}
                      />
                      <span className="text-[9px] text-muted">{d.date.slice(5)}</span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          <Card className="mt-4 overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <h2 className="text-base font-semibold text-ink">Biaya per lowongan</h2>
              <span className="text-xs text-muted">20 teratas</span>
            </div>
            {!usage || usage.per_lowongan.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-sm font-medium text-ink">Belum ada biaya tercatat</p>
                <p className="mt-1 text-xs text-muted">
                  Biaya muncul setelah ada batch yang selesai diproses.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {usage.per_lowongan.map((j) => (
                  <li key={j.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{j.title}</span>
                    <span className="tabular-nums text-sm text-muted">
                      ${Number(j.biaya_usd).toFixed(4)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/admin/jobs">
              <Button variant="secondary" size="sm">
                Metadata lowongan
              </Button>
            </Link>
            <Link href="/admin/settings">
              <Button variant="secondary" size="sm">
                Pengaturan sistem
              </Button>
            </Link>
          </div>
        </>
      )}
    </Shell>
  );
}
