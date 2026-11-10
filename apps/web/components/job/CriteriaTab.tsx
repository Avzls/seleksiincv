'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Gauge,
  HelpCircle,
  Info,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Field,
  Input,
  Modal,
  Select,
  Spinner,
  Textarea,
  cx,
} from '@/components/ui';
import { useToast } from '@/components/toast';
import { api, messageOf } from '@/lib/api';
import type {
  CatalogField,
  Criteria,
  CustomField,
  JobDetail,
  Rule,
  TipeKerja,
} from '@/lib/types';

/** Label chip "Jenis yang dihitung". `tidak_jelas` = CV tidak menyebut status
 *  kerja; bawaannya ikut dihitung supaya pengalaman seperti itu tidak jadi 0. */
const TIPE_KERJA_LABEL: Record<TipeKerja, string> = {
  full_time: 'Full-time',
  kontrak: 'Kontrak',
  magang: 'Magang',
  freelance: 'Freelance',
  tidak_jelas: 'Tidak jelas',
};

type EditableRule = {
  key: number;
  field: string;
  op: string;
  value: unknown;
  required: boolean;
  weight: number;
};

type SimResult = {
  lulus: number;
  tidak_lulus: number;
  review: number;
  total: number;
};

const OP_LABEL: Record<string, string> = {
  lte: 'maksimal',
  gte: 'minimal',
  between: 'antara',
  in_any: 'salah satu dari',
  has_all: 'memiliki semua',
  has_any: 'memiliki salah satu',
  has_level_gte: 'minimal level',
  eq: 'sama dengan',
};

let keySeq = 1;
const nextKey = () => keySeq++;

function defaultRule(field: string, catalog: CatalogField[]): EditableRule | null {
  const def = catalog.find((c) => c.key === field);
  if (!def) return null;
  const op = def.ops[0];
  let value: unknown = '';
  if (op === 'between') value = ['', ''];
  else if (op === 'has_level_gte') value = ['', 'menengah'];
  else if (def.type === 'list') value = [];
  else if (def.type === 'number') value = '';
  else if (def.type === 'boolean') value = false;
  else if (def.type === 'enum') value = def.options?.[0] ?? '';
  return { key: nextKey(), field, op, value, required: true, weight: 1 };
}

export function CriteriaTab({
  job,
  onSaved,
}: {
  job: JobDetail;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [catalog, setCatalog] = useState<CatalogField[] | null>(null);
  const [rules, setRules] = useState<EditableRule[] | null>(null);
  const [version, setVersion] = useState(0);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [customs, setCustoms] = useState<CustomField[]>(job.custom_fields ?? []);
  const [customOpen, setCustomOpen] = useState(false);
  const [exp, setExp] = useState(job.experience_config);
  const [expBusy, setExpBusy] = useState(false);
  const [aliasesText, setAliasesText] = useState('');
  const [aliasBusy, setAliasBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [cat, crit, ali] = await Promise.all([
        api<{ items: CatalogField[] }>('/criteria/catalog'),
        api<Criteria>(`/jobs/${job.id}/criteria`),
        api<{ items: Array<{ alias_key: string; canonical: string }> }>(
          `/jobs/${job.id}/aliases`,
        ).catch(() => ({ items: [] })),
      ]);
      setCatalog(cat.items);
      setVersion(crit.version);
      setRules(
        (crit.rules ?? []).map((r) => ({
          key: nextKey(),
          field: r.field,
          op: r.op,
          value: r.value,
          required: r.required,
          weight: r.weight || 1,
        })),
      );
      setAliasesText(
        (ali.items ?? []).map((a) => `${a.alias_key} = ${a.canonical}`).join('\n'),
      );
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    }
  }, [job.id, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const allFields = useMemo(() => {
    const base = catalog ?? [];
    const extra: CatalogField[] = customs.map((c) => ({
      key: `custom.${c.key}`,
      label: c.question,
      type: c.type,
      ops: c.type === 'number' ? ['gte', 'lte', 'between', 'eq'] : ['eq'],
      source: 'custom',
      options: c.options ?? undefined,
    }));
    return [...base, ...extra];
  }, [catalog, customs]);

  const payload = useMemo(
    () =>
      (rules ?? []).map((r, i) => ({
        field: r.field,
        op: r.op,
        value: r.value,
        required: r.required,
        weight: r.required ? 0 : r.weight,
        sort: i,
      })),
    [rules],
  );

  /* Pratinjau langsung: hitung dari data tersimpan, tanpa AI. */
  useEffect(() => {
    if (!rules) return;
    let alive = true;
    setSimBusy(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await api<SimResult>(`/jobs/${job.id}/criteria/simulate`, {
          method: 'POST',
          body: JSON.stringify({ rules: payload }),
        });
        if (alive) setSim(res);
      } catch {
        /* pratinjau gagal tidak memblokir penyimpanan */
      } finally {
        if (alive) setSimBusy(false);
      }
    }, 550);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [payload, rules, job.id]);

  function patch(key: number, change: Partial<EditableRule>) {
    setRules((prev) =>
      prev ? prev.map((r) => (r.key === key ? { ...r, ...change } : r)) : prev,
    );
    setDirty(true);
  }

  function addRule(field?: string) {
    const f = field ?? catalog?.[0]?.key;
    if (!f) return;
    const r = defaultRule(f, allFields);
    if (!r) return;
    setRules((prev) => [...(prev ?? []), r]);
    setDirty(true);
  }

  function removeRule(key: number) {
    setRules((prev) => (prev ? prev.filter((r) => r.key !== key) : prev));
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await api<{ version: number; rules: number; re_evaluate?: boolean }>(
        `/jobs/${job.id}/criteria`,
        { method: 'PUT', body: JSON.stringify({ rules: payload }) },
      );
      setVersion(res.version);
      setDirty(false);
      toast.push(
        `Kriteria tersimpan sebagai versi ${res.version}. Keputusan kandidat belum berubah — tekan "Evaluasi ulang hasil lama" bila ingin memakai versi ini.`,
        'success',
      );
      onSaved();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function reEvaluate() {
    setSaving(true);
    try {
      const res = await api<{ kandidat_dievaluasi: number; version: number }>(
        `/jobs/${job.id}/re-evaluate`,
        { method: 'POST' },
      );
      toast.push(
        `${res.kandidat_dievaluasi} kandidat dievaluasi ulang tanpa memanggil AI.`,
        'success',
      );
      onSaved();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function saveExperience() {
    setExpBusy(true);
    try {
      await api(`/jobs/${job.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ experience_config: exp }),
      });
      toast.push('Konfigurasi pengalaman tersimpan.', 'success');
      onSaved();
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setExpBusy(false);
    }
  }

  async function saveAliases() {
    setAliasBusy(true);
    try {
      const items = aliasesText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [alias, ...rest] = line.split('=');
          return { alias: alias.trim(), canonical: rest.join('=').trim() };
        })
        .filter((x) => x.alias && x.canonical);
      await api(`/jobs/${job.id}/aliases`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      });
      toast.push(`${items.length} alias tersimpan.`, 'success');
    } catch (e) {
      toast.push(messageOf(e), 'danger');
    } finally {
      setAliasBusy(false);
    }
  }

  const anySensitive = (rules ?? []).some(
    (r) => allFields.find((f) => f.key === r.field)?.sensitive,
  );

  if (!catalog || !rules) return <Spinner label="Memuat kriteria…" />;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-5">
        <Card className="p-5">
          <CardHead
            icon={<BarChart3 className="size-5" />}
            title="Aturan kriteria"
            description={`Versi ${version > 0 ? version : 'belum ada'} · ${rules.length} aturan`}
            action={
              <Button variant="secondary" size="sm" onClick={() => addRule()}>
                <Plus className="size-4" />
                Tambah kriteria
              </Button>
            }
          />

          {rules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface/60 px-4 py-8 text-center">
              <Wand2 className="mx-auto size-7 text-primary" />
              <p className="mt-2 text-sm font-medium text-ink">Belum ada kriteria</p>
              <p className="mt-1 text-xs text-muted">
                Mulai dari yang paling sering dipakai: umur, pendidikan minimal, IPK,
                pengalaman, dan keahlian.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {['umur', 'pendidikan_min', 'ipk', 'pengalaman_bulan', 'skill'].map(
                  (f) => (
                    <Button
                      key={f}
                      size="sm"
                      variant="secondary"
                      onClick={() => addRule(f)}
                    >
                      <Plus className="size-3.5" />
                      {allFields.find((x) => x.key === f)?.label ?? f}
                    </Button>
                  ),
                )}
              </div>
            </div>
          ) : (
            <ul className="space-y-3">
              {rules.map((rule, idx) => {
                const def = allFields.find((f) => f.key === rule.field);
                return (
                  <li
                    key={rule.key}
                    className="rounded-xl border border-line bg-surface/40 p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-semibold text-muted ring-1 ring-line">
                        {idx + 1}
                      </span>
                      <Select
                        aria-label={`Field aturan ${idx + 1}`}
                        value={rule.field}
                        onChange={(e) => {
                          const f = e.target.value;
                          const nr = defaultRule(f, allFields);
                          if (nr) {
                            patch(rule.key, {
                              field: nr.field,
                              op: nr.op,
                              value: nr.value,
                            });
                          }
                        }}
                        className="h-10 w-auto min-w-40 flex-1 text-sm"
                      >
                        <optgroup label="Baku">
                          {catalog.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label}
                            </option>
                          ))}
                        </optgroup>
                        {customs.length > 0 ? (
                          <optgroup label="Custom">
                            {customs.map((c) => (
                              <option key={c.key} value={`custom.${c.key}`}>
                                {c.question}
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                      </Select>

                      <Select
                        aria-label={`Operator aturan ${idx + 1}`}
                        value={rule.op}
                        onChange={(e) =>
                          patch(rule.key, {
                            op: e.target.value,
                            value:
                              e.target.value === 'between'
                                ? ['', '']
                                : e.target.value === 'has_level_gte'
                                  ? ['', 'menengah']
                                  : def?.type === 'list'
                                    ? []
                                    : rule.value,
                          })
                        }
                        className="h-10 w-auto min-w-32 text-sm"
                      >
                        {(def?.ops ?? ['gte']).map((op) => (
                          <option key={op} value={op}>
                            {OP_LABEL[op] ?? op}
                          </option>
                        ))}
                      </Select>

                      <ValueEditor
                        def={def}
                        op={rule.op}
                        value={rule.value}
                        onChange={(v) => patch(rule.key, { value: v })}
                      />

                      <div className="ml-auto flex items-center gap-1">
                        <div
                          className="flex items-center gap-0.5 rounded-lg bg-surface p-0.5"
                          role="group"
                          aria-label="Jenis aturan"
                        >
                          <button
                            type="button"
                            onClick={() => patch(rule.key, { required: true })}
                            className={cx(
                              'h-8 rounded-md px-2.5 text-xs font-medium transition-all',
                              rule.required
                                ? 'bg-white text-primary shadow-card'
                                : 'text-muted hover:text-ink',
                            )}
                          >
                            Wajib
                          </button>
                          <button
                            type="button"
                            onClick={() => patch(rule.key, { required: false })}
                            className={cx(
                              'h-8 rounded-md px-2.5 text-xs font-medium transition-all',
                              !rule.required
                                ? 'bg-white text-primary shadow-card'
                                : 'text-muted hover:text-ink',
                            )}
                          >
                            Nilai plus
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeRule(rule.key)}
                          className="rounded-lg p-2 text-muted transition-colors hover:bg-danger-soft hover:text-danger"
                          aria-label="Hapus aturan"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>

                    {!rule.required ? (
                      <div className="mt-2 flex items-center gap-2 pl-8">
                        <span className="text-xs text-muted">Bobot skor</span>
                        <Input
                          type="number"
                          min={0}
                          step={0.5}
                          value={rule.weight}
                          onChange={(e) =>
                            patch(rule.key, { weight: Number(e.target.value) || 0 })
                          }
                          className="h-8 w-20 text-sm"
                          aria-label="Bobot skor"
                        />
                        <span className="text-xs text-muted">
                          hanya menambah skor, tidak menggagalkan
                        </span>
                      </div>
                    ) : null}

                    {def?.hint ? (
                      <p className="mt-2 pl-8 text-xs text-muted">{def.hint}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          {anySensitive ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
              <p className="text-xs text-ink">
                Ada kriteria sensitif (mis. umur). Pastikan penggunaannya sesuai
                kebijakan perusahaan dan peraturan yang berlaku.
              </p>
            </div>
          ) : null}
        </Card>

        <CustomFieldsCard
          jobId={job.id}
          items={customs}
          onOpen={() => setCustomOpen(true)}
          onDeleted={async (fid) => {
            try {
              await api(`/jobs/${job.id}/custom-fields/${fid}`, { method: 'DELETE' });
              setCustoms((prev) => prev.filter((c) => c.id !== fid));
              setRules((prev) =>
                prev ? prev.filter((r) => !r.field.startsWith(`custom.${customs.find((c) => c.id === fid)?.key}`)) : prev,
              );
              toast.push('Kriteria custom dihapus.', 'success');
            } catch (e) {
              toast.push(messageOf(e), 'danger');
            }
          }}
        />

        <Card className="p-5">
          <CardHead
            icon={<SlidersHorizontal className="size-5" />}
            title="Konfigurasi pengalaman"
            description={
              <>
                Hanya jenis pengalaman yang dipilih yang dihitung sebagai bulan kerja.
                Biarkan <span className="font-medium text-ink">Tidak jelas</span>{' '}
                terpilih kalau CV yang tidak menyebut status kerja tetap ingin dihitung.
              </>
            }
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium">Jenis yang dihitung</p>
              <div className="grid grid-cols-2 gap-2">
                {(['full_time', 'kontrak', 'magang', 'freelance', 'tidak_jelas'] as const).map((t) => {
                  const active = exp.counted_types.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setExp((prev) => ({
                          ...prev,
                          counted_types: active
                            ? prev.counted_types.filter((x) => x !== t)
                            : [...prev.counted_types, t],
                        }))
                      }
                      className={cx(
                        'h-10 rounded-lg border text-sm font-medium transition-colors',
                        active
                          ? 'border-primary bg-primary-soft text-primary'
                          : 'border-line text-muted hover:bg-surface',
                      )}
                    >
                      {TIPE_KERJA_LABEL[t]}
                    </button>
                  );
                })}
              </div>
            </div>

            <Field label="Alias posisi" hint="Untuk kriteria bulan di posisi tertentu.">
              <Input
                value={exp.position_alias ?? ''}
                onChange={(e) =>
                  setExp((prev) => ({ ...prev, position_alias: e.target.value || null }))
                }
                placeholder="Staff HRD"
              />
            </Field>
          </div>

          <div className="mt-4">
            <Button variant="secondary" onClick={saveExperience} loading={expBusy}>
              <Save className="size-4" />
              Simpan konfigurasi
            </Button>
          </div>

          <details className="mt-5 rounded-xl border border-line bg-surface/40 px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-ink">
              Tabel alias (skill, jurusan, domisili)
            </summary>
            <p className="mt-1.5 text-xs text-muted">
              Satu alias per baris dengan format <code>alias = nilai baku</code>.
            </p>
            <Textarea
              value={aliasesText}
              onChange={(e) => setAliasesText(e.target.value)}
              rows={6}
              className="mt-2 font-mono text-xs"
              placeholder={'ms excel = excel\nteknik informatika = informatika'}
              aria-label="Tabel alias"
            />
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={saveAliases}
              loading={aliasBusy}
            >
              Simpan alias
            </Button>
          </details>
        </Card>
      </div>

      {/* Panel pratinjau */}
      <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <Card className="overflow-hidden">
          <div className="border-b border-line bg-primary px-5 py-4 text-white">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-white/80">
              <Gauge className="size-4" />
              Pratinjau langsung
            </p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              {sim ? sim.lulus : '—'}
              <span className="text-lg font-normal text-white/70">
                {' '}
                dari {sim ? sim.total : '—'} kandidat lolos
              </span>
            </p>
            <p className="mt-1 text-xs text-white/70">
              Dihitung dari data yang sudah terbaca, tanpa memanggil AI.
            </p>
          </div>

          <div className="space-y-2.5 p-5">
            {sim ? (
              <>
                <BarRow label="Lulus" value={sim.lulus} total={sim.total} tone="success" />
                <BarRow
                  label="Perlu Review"
                  value={sim.review}
                  total={sim.total}
                  tone="warning"
                />
                <BarRow
                  label="Tidak Lulus"
                  value={sim.tidak_lulus}
                  total={sim.total}
                  tone="danger"
                />
              </>
            ) : (
              <p className="text-sm text-muted">
                Pratinjau muncul setelah ada aturan dan data kandidat.
              </p>
            )}

            {simBusy ? (
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <RefreshCw className="size-3 animate-spin" />
                Menghitung…
              </p>
            ) : null}
          </div>

          <div className="space-y-2 border-t border-line bg-surface/60 p-4">
            <Button className="w-full" onClick={save} loading={saving} disabled={!dirty}>
              <Save className="size-4" />
              {dirty ? 'Simpan kriteria' : 'Tersimpan'}
            </Button>
            {version > 0 ? (
              <Button
                variant="secondary"
                className="w-full"
                onClick={reEvaluate}
                loading={saving}
              >
                <RefreshCw className="size-4" />
                Evaluasi ulang hasil lama
              </Button>
            ) : null}
            <p className="pt-1 text-center text-xs text-muted">
              Versi baru hanya menambah riwayat. Evaluasi ulang tidak memakai AI.
            </p>
          </div>
        </Card>

        <Card className="p-5">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
            <Info className="size-4 text-primary" />
            Cara kerja keputusan
          </p>
          <ul className="space-y-2.5">
            <li className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
              <XCircle className="mt-0.5 size-3.5 shrink-0 text-danger" aria-hidden />
              <span>
                Ada kriteria wajib tidak terpenuhi → <span className="font-medium text-ink">Tidak Lulus</span>.
              </span>
            </li>
            <li className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
              <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              <span>
                Data wajib belum jelas → <span className="font-medium text-ink">Perlu Review</span>.
              </span>
            </li>
            <li className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
              <span>
                Selain itu → <span className="font-medium text-ink">Lulus</span>. Nilai plus
                hanya menambah skor.
              </span>
            </li>
          </ul>
        </Card>
      </div>

      <AddCustomFieldModal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        jobId={job.id}
        onCreated={(f) => {
          setCustoms((prev) => [...prev, f]);
          setCustomOpen(false);
          toast.push('Kriteria custom ditambahkan.', 'success');
          onSaved();
        }}
      />
    </div>
  );
}

/** Pecah teks daftar. Pemisahnya koma, titik koma, atau baris baru — titik
 *  koma ikut diterima karena koma sering sulit diketik. */
export const pisahDaftar = (s: string): string[] =>
  s
    .split(/[,;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Input untuk kriteria bertipe daftar (keahlian, jurusan, sertifikasi, bahasa,
 * domisili).
 *
 * Teks mentah dipegang di state lokal, bukan langsung di-join ulang dari
 * nilai. Kalau nilai di-join ulang setiap ketikan, koma yang baru diketik
 * hilang sebelum spasi berikutnya sempat masuk — pengguna jadi seperti tidak
 * bisa mengetik koma sama sekali.
 */
function ListInput({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (v: string[]) => void;
}) {
  const teks = (Array.isArray(value) ? (value as string[]) : []).join(', ');
  const [raw, setRaw] = useState(teks);
  // Nilai bisa berubah dari luar (simpan, muat ulang, saran AI). Sinkronkan
  // hanya kalau nilai itu bukan hasil penguraian dari yang sedang diketik.
  useEffect(() => {
    if (teks !== pisahDaftar(raw).join(', ')) setRaw(teks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teks]);

  return (
    <Input
      aria-label="Nilai kriteria"
      value={raw}
      onChange={(e) => {
        setRaw(e.target.value);
        onChange(pisahDaftar(e.target.value));
      }}
      placeholder="Pisahkan dengan koma atau titik koma"
      className="h-10 min-w-40 flex-1 text-sm"
    />
  );
}

function ValueEditor({
  def,
  op,
  value,
  onChange,
}: {
  def?: CatalogField;
  op: string;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  if (op === 'between') {
    const arr = Array.isArray(value) ? value : ['', ''];
    return (
      <div className="flex min-w-40 flex-1 items-center gap-1.5">
        <Input
          type="number"
          aria-label="Batas bawah"
          value={String(arr[0] ?? '')}
          onChange={(e) => onChange([e.target.value, arr[1] ?? ''])}
          className="h-10 text-sm"
        />
        <span className="text-xs text-muted">s.d.</span>
        <Input
          type="number"
          aria-label="Batas atas"
          value={String(arr[1] ?? '')}
          onChange={(e) => onChange([arr[0] ?? '', e.target.value])}
          className="h-10 text-sm"
        />
      </div>
    );
  }

  if (op === 'has_level_gte') {
    const arr = Array.isArray(value) ? value : ['', 'menengah'];
    return (
      <div className="flex min-w-40 flex-1 items-center gap-1.5">
        <Input
          aria-label="Nama bahasa"
          value={String(arr[0] ?? '')}
          onChange={(e) => onChange([e.target.value, arr[1] ?? 'menengah'])}
          placeholder="Inggris"
          className="h-10 text-sm"
        />
        <Select
          aria-label="Level minimal"
          value={String(arr[1] ?? 'menengah')}
          onChange={(e) => onChange([arr[0] ?? '', e.target.value])}
          className="h-10 w-32 text-sm"
        >
          {['pemula', 'menengah', 'mahir', 'fasih'].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </Select>
      </div>
    );
  }

  if (def?.type === 'enum' && def.options?.length) {
    return (
      <Select
        aria-label="Nilai kriteria"
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 min-w-32 flex-1 text-sm"
      >
        {def.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  }

  if (def?.type === 'list') {
    return <ListInput value={value} onChange={onChange} />;
  }

  if (def?.type === 'boolean') {
    return (
      <Select
        aria-label="Nilai kriteria"
        value={String(value ?? false)}
        onChange={(e) => onChange(e.target.value === 'true')}
        className="h-10 min-w-32 flex-1 text-sm"
      >
        <option value="true">Ya</option>
        <option value="false">Tidak</option>
      </Select>
    );
  }

  return (
    <Input
      aria-label="Nilai kriteria"
      type={def?.type === 'number' ? 'number' : 'text'}
      value={String(value ?? '')}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Nilai"
      className="h-10 min-w-32 flex-1 text-sm"
    />
  );
}

function BarRow({
  label,
  value,
  total,
  tone,
}: {
  label: string;
  value: number;
  total: number;
  tone: 'success' | 'warning' | 'danger';
}) {
  const width = total ? Math.round((value / total) * 100) : 0;
  const color = {
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
  }[tone];
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-medium tabular-nums text-ink">
          {value} <span className="text-muted">({width}%)</span>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line/70">
        <div className={cx('h-full rounded-full transition-[width] duration-500', color)} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function CustomFieldsCard({
  jobId,
  items,
  onOpen,
  onDeleted,
}: {
  jobId: string;
  items: CustomField[];
  onOpen: () => void;
  onDeleted: (id: string) => void;
}) {
  return (
    <Card className="p-5">
      <CardHead
        icon={<Sparkles className="size-5" />}
        title="Kriteria custom"
        description="Pertanyaan tambahan yang dibaca AI dari CV."
        action={
          <Button variant="secondary" size="sm" onClick={onOpen}>
            <Sparkles className="size-4" />
            Tambah custom
          </Button>
        }
      />

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface/40 px-4 py-8 text-center">
          <Sparkles className="mx-auto size-6 text-primary/70" />
          <p className="mt-2 text-sm font-medium text-ink">Belum ada kriteria custom</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">
            Tambahkan pertanyaan yang hanya berlaku di lowongan ini, misalnya
            kepemilikan SIM A atau kesediaan shift malam.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {items.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{c.question}</p>
                <p className="mt-0.5 font-mono text-xs text-muted">
                  custom.{c.key} · {c.type}
                  {c.options?.length ? ` · ${c.options.join(', ')}` : ''}
                </p>
              </div>
              <Badge tone="info">custom</Badge>
              <button
                type="button"
                onClick={() => onDeleted(c.id)}
                className="rounded-lg p-2 text-muted transition-colors hover:bg-danger-soft hover:text-danger"
                aria-label={`Hapus ${c.question}`}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-muted">
        CV yang sudah diekstrak tanpa kunci ini menjadi <strong>unknown</strong> sampai
        diekstrak ulang.
      </p>
    </Card>
  );
}

function AddCustomFieldModal({
  open,
  onClose,
  jobId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  jobId: string;
  onCreated: (f: CustomField) => void;
}) {
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [key, setKey] = useState('');
  const [type, setType] = useState<CustomField['type']>('boolean');
  const [options, setOptions] = useState('');
  const [busy, setBusy] = useState(false);

  function autoKey(q: string) {
    const k = q
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    return /^[a-z]/.test(k) ? k : `f_${k}`;
  }

  async function submit() {
    if (question.trim().length < 5) {
      toast.push('Pertanyaan minimal 5 karakter.', 'danger');
      return;
    }
    setBusy(true);
    try {
      const res = await api<CustomField>(`/jobs/${jobId}/custom-fields`, {
        method: 'POST',
        body: JSON.stringify({
          key: key.trim() || autoKey(question),
          question: question.trim(),
          type,
          options: type === 'enum' ? pisahDaftar(options) : undefined,
        }),
      });
      setQuestion('');
      setKey('');
      setOptions('');
      onCreated(res);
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
      title="Kriteria custom"
      description="AI akan mencari jawaban ini di CV dan menyertakan kutipannya."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={submit} loading={busy}>
            Tambah
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Pertanyaan" htmlFor="cf-q">
          <Input
            id="cf-q"
            autoFocus
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (!key) setKey(autoKey(e.target.value));
            }}
            placeholder="Punya SIM A?"
          />
        </Field>

        <Field label="Kunci" hint="Huruf kecil, angka, garis bawah. Otomatis dari pertanyaan.">
          <Input value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>

        <Field label="Tipe jawaban">
          <Select value={type} onChange={(e) => setType(e.target.value as CustomField['type'])}>
            <option value="boolean">Ya / Tidak</option>
            <option value="number">Angka</option>
            <option value="enum">Pilihan</option>
            <option value="text">Teks</option>
          </Select>
        </Field>

        {type === 'enum' ? (
          <Field label="Pilihan" hint="Pisahkan dengan koma atau titik koma.">
            <Input
              value={options}
              onChange={(e) => setOptions(e.target.value)}
              placeholder="A, B, C"
            />
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}
