import type { Extraction, Derived, Rule, Evaluation, RuleResult } from './schema.ts';
import { EDU_ORDER, BAHASA_LEVEL, canon, normalize, FIELD_BY_KEY, labelOf } from './catalog.ts';
import { cekSkillRelasi, lulusSkill, type PetaRelasi } from './skills.ts';

export interface EvaluateContext {
  aliases?: Record<string, string>;
  /** Flag konsistensi dari ekstraksi: tidak membuang data, tapi memaksa Review. */
  flags?: string[];
  /**
   * Relasi keahlian hasil penilaian AI, hanya untuk pasangan yang tidak diketahui
   * tabel statis. Boleh kosong; tanpa itu penilaian berjalan seperti biasa.
   */
  relasi?: PetaRelasi;
}

interface Detail {
  rule_id: string | null;
  field: string;
  result: RuleResult;
  note: string;
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') return v.split(/[;,|]/).map((s) => s.trim()).filter(Boolean);
  if (v == null) return [];
  return [String(v)];
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function getField(field: string, ex: Extraction, d: Derived, aliases: Record<string, string>): unknown {
  switch (field) {
    case 'umur': return d.umur;
    case 'pendidikan_min': return d.pendidikan_tertinggi;
    case 'ipk': return d.ipk_norm;
    case 'pengalaman_bulan': return d.pengalaman_bulan;
    case 'pengalaman_posisi_bulan': return d.pengalaman_posisi_bulan;
    case 'jurusan': return (ex.pendidikan ?? []).map((p) => p.jurusan).filter(Boolean);
    case 'skill': return ex.skills ?? [];
    case 'sertifikasi': return ex.sertifikasi ?? [];
    case 'bahasa': return ex.bahasa ?? [];
    case 'domisili': return ex.domisili ? [ex.domisili] : [];
    default:
      if (field.startsWith('custom.')) {
        const key = field.slice(7);
        return ex.custom?.[key]?.nilai ?? null;
      }
      return undefined;
  }
}

function evaluateOne(rule: Rule, ex: Extraction, d: Derived, aliases: Record<string, string>, relasi?: PetaRelasi): Detail {
  const base: Detail = { rule_id: rule.id ?? null, field: rule.field, result: 'unknown', note: '' };
  const raw = getField(rule.field, ex, d, aliases);
  const def = FIELD_BY_KEY[rule.field];
  const isCustom = rule.field.startsWith('custom.');

  // Kalau field tidak dikenal dan bukan custom -> unknown (jangan pernah menebak).
  if (!def && !isCustom) return { ...base, note: 'Field kriteria tidak dikenal.' };

  // Data tidak tersedia -> unknown, BUKAN fail. Ini kunci false-negative rendah.
  const missing = raw == null
    || (typeof raw === 'number' && Number.isNaN(raw))
    || (Array.isArray(raw) && raw.length === 0 && ['jurusan', 'skill', 'sertifikasi', 'bahasa', 'domisili'].includes(rule.field));
  if (missing) {
    return { ...base, note: 'Data tidak terbaca / tidak tertulis di CV.' };
  }

  const value = rule.value;
  switch (rule.op) {
    case 'gte': {
      if (rule.field === 'pendidikan_min') {
        const need = EDU_ORDER[String(value)] ?? null;
        const have = EDU_ORDER[String(raw)] ?? null;
        if (need == null || have == null) return { ...base, note: 'Jenjang tidak valid.' };
        return { ...base, result: have >= need ? 'pass' : 'fail', note: `Memiliki ${raw}, syarat ${value}.` };
      }
      const a = num(raw), b = num(value);
      if (a == null || b == null) return { ...base, note: 'Nilai bukan angka.' };
      return { ...base, result: a >= b ? 'pass' : 'fail', note: `${a} vs syarat >= ${b}.` };
    }
    case 'lte': {
      const a = num(raw), b = num(value);
      if (a == null || b == null) return { ...base, note: 'Nilai bukan angka.' };
      return { ...base, result: a <= b ? 'pass' : 'fail', note: `${a} vs syarat <= ${b}.` };
    }
    case 'between': {
      const a = num(raw);
      const [lo, hi] = asList(value).map(num);
      if (a == null || lo == null || hi == null) return { ...base, note: 'Rentang tidak valid.' };
      return { ...base, result: a >= lo && a <= hi ? 'pass' : 'fail', note: `${a} vs ${lo}–${hi}.` };
    }
    case 'eq': {
      const ok = normalize(raw) === normalize(value);
      return { ...base, result: ok ? 'pass' : 'fail', note: `${String(raw)} vs ${String(value)}.` };
    }
    case 'in_any': {
      const syarat = asList(value);
      const wanted = syarat.map((x) => canon(x, aliases));
      const have = asList(raw).map((x) => canon(x, aliases));
      const ok = wanted.some((w) => have.some((h) => h === w || h.includes(w) || w.includes(h)));
      // Catatan wajib setia pada hasil: tulisan "Cocok" pada hasil gagal pernah
      // membuat HRD mengira syaratnya sudah terpenuhi.
      const terlihat = asList(raw).slice(0, 4).join(', ') || '—';
      return {
        ...base,
        result: ok ? 'pass' : 'fail',
        note: ok
          ? `Cocok: ${terlihat}.`
          : `Tidak cocok: ${terlihat} — dicari ${syarat.join(' / ')}.`,
      };
    }
    case 'has_any':
    case 'has_all': {
      const syarat = asList(value);
      const wanted = syarat.map((x) => canon(x, aliases));
      const have = asList(raw).map((x) => canon(x, aliases));
      if (wanted.length === 0) return { ...base, note: 'Daftar syarat kosong.' };
      // Keahlian TIDAK dibandingkan sebagai teks semata. Framework menutup
      // bahasa induknya (Laravel -> PHP), dan pemegang keahlian tingkat lanjut
      // sudah tentu menguasai yang tingkat dasar (Rust -> SQL). Aturannya ada di
      // skills.ts, statis dan bisa dibaca manusia, supaya keputusan tetap
      // deterministik. Yang tidak tertulis dan tidak bisa disimpulkan tetap
      // diserahkan ke pemeriksaan manusia, bukan langsung digagalkan.
      const hasil = wanted.map((w) => cekSkillRelasi(w, have, relasi));
      const lulus = hasil.map((h) => lulusSkill(h.status));
      const dekat = syarat.filter((_, i) => hasil[i].status === 'dekat');
      const ragu = syarat.filter((_, i) => hasil[i].status === 'ragu');
      const kosong = syarat.filter((_, i) => hasil[i].status === 'tidak');
      const jumlah = lulus.filter(Boolean).length;
      let result: RuleResult;
      if (rule.op === 'has_all') {
        // Semua terpenuhi -> lulus. Ada yang benar-benar tidak ada dasarnya ->
        // gagal. Sisanya (hanya "dekat" atau "ragu") bukan bukti gagal, jadi
        // unknown supaya manusia yang memutuskan.
        result = jumlah === wanted.length ? 'pass' : kosong.length > 0 ? 'fail' : 'unknown';
      } else {
        result = jumlah > 0 ? 'pass' : dekat.length > 0 || ragu.length > 0 ? 'unknown' : 'fail';
      }
      // Catatan memakai istilah yang persis diketik HRD ("Mysql" jangan
      // berubah jadi "sql") dan menyebut ALASAN setiap keputusan.
      const ketemu = syarat.filter((_, i) => lulus[i]);
      const rinci: string[] = [];
      syarat.forEach((s, i) => {
        const h = hasil[i];
        if (h.status === 'tersirat') rinci.push(`${s} dianggap terpenuhi karena kandidat menguasai ${h.lewat}.`);
        else if (h.status === 'dasar') rinci.push(`${s} termasuk keahlian dasar yang sudah pasti dikuasai pemegang ${h.lewat}.`);
        else if (h.status === 'ai') rinci.push(`${s} dianggap terpenuhi karena penilaian AI menyatakan ${h.lewat} mencakupnya.`);
        else if (h.status === 'dekat') rinci.push(`${s} tidak tertulis, tapi kandidat punya ${h.lewat} - perlu dicek manual.`);
        else if (h.status === 'ragu') rinci.push(h.lewat
          ? `${s} belum pasti: penilaian AI menyatakan ${h.lewat} belum tentu mencakupnya - perlu dicek manual.`
          : `${s} tidak tertulis di CV dan di luar pengetahuan dasar sistem - perlu dicek manual.`);
      });
      const parts = [`Ditemukan ${jumlah}/${wanted.length}: ${ketemu.join(', ') || '-'} (dicari ${syarat.join(', ')}).`];
      if (rinci.length) parts.push(rinci.join(' '));
      if (jumlah === 0) {
        const punya = asList(raw);
        const daftarPunya = punya.slice(0, 10).join(', ') + (punya.length > 10 ? ', ...' : '');
        parts.push(`Kandidat punya: ${daftarPunya || '-'}.`);
      }
      return { ...base, result, note: parts.join(' ') };
    }
    case 'has_level_gte': {
      const wantName = normalize(asList(value)[0] ?? value);
      const wantLevel = normalize(asList(value)[1] ?? 'menengah');
      const need = BAHASA_LEVEL[wantLevel] ?? 2;
      const items = Array.isArray(raw) ? raw as Array<{ nama: string; level: string | null }> : [];
      const hit = items.find((b) => normalize(b.nama) === wantName || normalize(b.nama).includes(wantName));
      if (!hit) return { ...base, result: 'fail', note: `Bahasa ${wantName} tidak tercantum.` };
      const lvl = BAHASA_LEVEL[normalize(hit.level)] ?? null;
      if (lvl == null) return { ...base, note: `Level bahasa ${hit.nama} tidak jelas.` };
      return { ...base, result: lvl >= need ? 'pass' : 'fail', note: `${hit.nama}: ${hit.level} (butuh ${wantLevel}).` };
    }
    default:
      return { ...base, note: `Operator ${rule.op} belum didukung.` };
  }
}

/**
 * Evaluasi TIGA NILAI: pass / fail / unknown.
 * - Ada kriteria WAJIB fail          -> tidak_lulus
 * - Tidak ada fail, ada WAJIB unknown -> review
 * - Selain itu                       -> lulus
 * - Kriteria nilai plus HANYA menambah skor, tidak pernah menggagalkan.
 * - Flag konsistensi (dari validator) tidak membuang data, memaksa Review bila belum gagal.
 */
export function evaluate(ex: Extraction, d: Derived, rules: Rule[], ctx: EvaluateContext = {}): Evaluation {
  const aliases = ctx.aliases ?? {};
  const details: Detail[] = rules.map((r) => evaluateOne(r, ex, d, aliases, ctx.relasi));
  let score = 0;
  let requiredFail = false;
  let requiredUnknown = false;

  rules.forEach((r, i) => {
    const res = details[i].result;
    if (r.required) {
      if (res === 'fail') requiredFail = true;
      else if (res === 'unknown') requiredUnknown = true;
      if (res === 'pass') score += 1;
    } else if (res === 'pass') {
      score += Math.max(0, r.weight || 1);
    }
  });

  const flags = ctx.flags ?? [];
  let status: Evaluation['status'];
  if (requiredFail) status = 'tidak_lulus';
  else if (requiredUnknown || flags.length > 0) status = 'review';
  else status = 'lulus';

  return {
    status,
    score: Math.round(score * 100) / 100,
    details: [...flagDetails(flags), ...details],
    flags,
  };
}

function flagDetails(flags: string[]): Detail[] {
  return flags.map((f) => ({ rule_id: null, field: '_konsistensi', result: 'unknown', note: f }));
}

/** Ringkasan alasan singkat untuk SSE / tabel. */
export function ringkasAlasan(ev: Evaluation): string {
  const fails = ev.details.filter((x) => x.result === 'fail');
  const unk = ev.details.filter((x) => x.result === 'unknown');
  if (fails.length) return `${fails.length} kriteria wajib tidak terpenuhi: ${fails.slice(0, 2).map((f) => labelOf(f.field)).join(', ')}`;
  if (unk.length) return `${unk.length} data belum jelas: ${unk.slice(0, 2).map((f) => f.note).join('; ')}`;
  if (ev.status === 'lulus') return 'Semua kriteria wajib terpenuhi.';
  return 'Perlu pemeriksaan manual.';
}
