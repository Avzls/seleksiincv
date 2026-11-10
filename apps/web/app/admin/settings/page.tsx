'use client';

import { useCallback, useEffect, useState } from 'react';
import { Clock, Gauge, Save, ShieldCheck, Sparkles } from 'lucide-react';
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
  Skeleton,
  Toggle,
} from '@/components/ui';
import { api, messageOf } from '@/lib/api';

type KeyKind = 'number' | 'text' | 'boolean';

type KeyDef = {
  key: string;
  label: string;
  hint: string;
  kind: KeyKind;
  group: 'ai' | 'proses' | 'data' | 'privasi';
  min?: number;
  max?: number;
  step?: number;
};

const KEYS: KeyDef[] = [
  {
    key: 'model_fast',
    label: 'Model cepat',
    hint: 'Dipakai untuk percobaan pertama. Contoh: ag/gemini-3.8-flash',
    kind: 'text',
    group: 'ai',
  },
  {
    key: 'model_strong',
    label: 'Model kuat',
    hint: 'Dipakai saat percobaan pertama gagal. Contoh: ag/gemini-3.1-pro-high',
    kind: 'text',
    group: 'ai',
  },
  {
    key: 'prompt_version',
    label: 'Versi prompt',
    hint: 'Naikkan hanya bersama regression test. Dipakai untuk melacak hasil ekstraksi.',
    kind: 'text',
    group: 'ai',
  },
  {
    key: 'concurrency',
    label: 'Concurrency worker',
    hint: 'Jumlah CV diproses bersamaan. 3–5 aman untuk 2 vCPU.',
    kind: 'number',
    group: 'proses',
    min: 1,
    max: 10,
  },
  {
    key: 'max_file_mb',
    label: 'Ukuran file maksimal (MB)',
    hint: 'File lebih besar ditolak saat upload.',
    kind: 'number',
    group: 'proses',
    min: 1,
    max: 25,
  },
  {
    key: 'max_pages',
    label: 'Halaman maksimal dibaca',
    hint: 'Halaman selebihnya diabaikan saat render multimodal.',
    kind: 'number',
    group: 'proses',
    min: 1,
    max: 30,
  },
  {
    key: 'budget_limit',
    label: 'Batas biaya per batch (USD)',
    hint: 'Batch otomatis dijeda saat biaya mencapai angka ini.',
    kind: 'number',
    group: 'proses',
    min: 0,
    step: 0.5,
  },
  {
    key: 'disk_warn_pct',
    label: 'Peringatan disk (%)',
    hint: 'Banner peringatan muncul di atas angka ini.',
    kind: 'number',
    group: 'data',
    min: 50,
    max: 99,
  },
  {
    key: 'disk_block_pct',
    label: 'Blokir upload disk (%)',
    hint: 'Upload ditolak saat pemakaian mencapai angka ini. Harus di atas peringatan.',
    kind: 'number',
    group: 'data',
    min: 51,
    max: 100,
  },
  {
    key: 'ttl_temp_hours',
    label: 'TTL file sementara (jam)',
    hint: 'CV dihapus otomatis setelah ini walau batch dijeda.',
    kind: 'number',
    group: 'data',
    min: 1,
  },
  {
    key: 'retention_days',
    label: 'Retensi data (hari)',
    hint: 'Setelah lowongan ditutup, data kandidat dianonimkan.',
    kind: 'number',
    group: 'data',
    min: 1,
  },
  {
    key: 'consent_required',
    label: 'Wajib persetujuan pemrosesan AI',
    hint: 'HRD harus mencentang persetujuan sebelum memulai batch.',
    kind: 'boolean',
    group: 'privasi',
  },
];

const GROUP_META: Record<
  KeyDef['group'],
  { title: string; icon: typeof Sparkles; description: string }
> = {
  ai: {
    title: 'Model AI',
    icon: Sparkles,
    description: 'Nama model disimpan di database, bukan di kode.',
  },
  proses: {
    title: 'Pemrosesan',
    icon: Gauge,
    description: 'Beban worker, batas file, dan biaya.',
  },
  data: {
    title: 'Data dan disk',
    icon: Clock,
    description: 'Retensi, file sementara, dan ambang disk.',
  },
  privasi: {
    title: 'Privasi',
    icon: ShieldCheck,
    description: 'Persetujuan dan kebijakan pemrosesan.',
  },
};

export default function AdminSettingsPage() {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tz, setTz] = useState('Asia/Jakarta');
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ items: Record<string, unknown>; tz?: string }>(
        '/admin/settings',
      );
      const next: Record<string, string | boolean> = {};
      for (const def of KEYS) {
        const raw = res.items?.[def.key];
        if (def.kind === 'boolean') next[def.key] = raw === true;
        else next[def.key] = raw === null || raw === undefined ? '' : String(raw);
      }
      setValues(next);
      if (res.tz) setTz(res.tz);
    } catch (e) {
      if (isDenied(e)) {
        setDenied(true);
        return;
      }
      toast.push(messageOf(e), 'danger');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  function set(key: string, v: string | boolean) {
    setValues((prev) => ({ ...prev, [key]: v }));
  }

  async function save() {
    setSaving(true);
    try {
      const body: Record<string, unknown> = {};
      for (const def of KEYS) {
        const v = values[def.key];
        if (def.kind === 'boolean') {
          body[def.key] = v === true;
        } else if (def.kind === 'number') {
          const n = Number(v);
          if (v === '' || Number.isNaN(n)) {
            toast.push(`${def.label} harus berupa angka.`, 'danger');
            setSaving(false);
            return;
          }
          body[def.key] = n;
        } else {
          const s = String(v ?? '').trim();
          if (!s) {
            toast.push(`${def.label} tidak boleh kosong.`, 'danger');
            setSaving(false);
            return;
          }
          body[def.key] = s;
        }
      }
      await api('/admin/settings', { method: 'PUT', body: JSON.stringify(body) });
      toast.push('Pengaturan disimpan.', 'success');
      await load();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setSaving(false);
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
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Pengaturan</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Berlaku untuk seluruh sistem. Waktu acuan {tz}.
          </p>
        </div>
        <Button onClick={save} loading={saving} disabled={loading}>
          <Save className="size-4" />
          Simpan
        </Button>
      </div>

      <AdminNav />

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          {(Object.keys(GROUP_META) as KeyDef['group'][]).map((group) => {
            const meta = GROUP_META[group];
            const Icon = meta.icon;
            const defs = KEYS.filter((d) => d.group === group);
            return (
              <Card key={group} className="p-5 sm:p-6">
                <div className="mb-5 flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                    <Icon className="size-5" />
                  </span>
                  <div>
                    <h2 className="text-base font-semibold text-ink">{meta.title}</h2>
                    <p className="text-sm text-muted">{meta.description}</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {defs.map((def) =>
                    def.kind === 'boolean' ? (
                      <div
                        key={def.key}
                        className="rounded-xl border border-line bg-surface/50 px-4 py-3.5 sm:col-span-2"
                      >
                        <Toggle
                          checked={values[def.key] === true}
                          onChange={(v) => set(def.key, v)}
                          label={def.label}
                          description={def.hint}
                        />
                      </div>
                    ) : (
                      <Field key={def.key} label={def.label} hint={def.hint}>
                        <Input
                          type={def.kind === 'number' ? 'number' : 'text'}
                          inputMode={def.kind === 'number' ? 'decimal' : undefined}
                          min={def.min}
                          max={def.max}
                          step={def.step}
                          value={String(values[def.key] ?? '')}
                          onChange={(e) => set(def.key, e.target.value)}
                        />
                      </Field>
                    ),
                  )}
                </div>
              </Card>
            );
          })}

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge tone="info">Perubahan dicatat di audit log</Badge>
            <span>
              Model AI hanya dipanggil dari server. Kunci API tidak pernah dikirim ke browser.
            </span>
          </div>
        </div>
      )}
    </Shell>
  );
}
