import { Router } from 'express';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { config } from '../../../../scripts/env.ts';
import { h, apiError, ownJob, activeCriteria, ruleFromRow, jobAliases, pageArgs, encodeCursor, deriveUlang } from './helpers.ts';
import { auditTx } from '../auth.ts';
import { getSetting, systemPool } from '../db.ts';
import { relasiUntuk, syaratSkill } from '../skill-ai.ts';
import {
  evaluate, ringkasAlasan, flagsForEval, FIELD_CATALOG, RuleSchema, ExperienceConfigSchema,
  DEFAULT_EXPERIENCE_CONFIG, plusDays, formatID, canon, type Rule,
} from '@seleksiin/shared';
import { mountBatches } from './batches.ts';
import { mountCandidates } from './candidates.ts';
import { mountAdmin } from './admin.ts';

export const api = Router();

// ============================ AUTH / ME ============================
api.get('/me', h(async (_req, _res, user, c) => {
  const r = await c.query('SELECT (google_sub IS NOT NULL) AS google_linked FROM public.users WHERE id=$1', [user.id]);
  return {
    id: user.id, email: user.email, name: user.name, role: user.role,
    google_linked: Boolean(r.rows[0]?.google_linked),
    app: 'Seleksiin', tz: 'Asia/Jakarta',
  };
}));

api.patch('/me/password', h(async (_req, _res, user, c) => {
  // Akun Google tidak punya password lokal. Jangan beri kesan bisa diganti.
  const r = await c.query('SELECT password_hash FROM public.users WHERE id=$1', [user.id]);
  if (!r.rows[0]?.password_hash) {
    throw apiError('CONFLICT', 'Akun ini memakai Login Google, tidak ada password lokal.');
  }
  throw apiError('CONFLICT', 'Password dikelola lewat penyedia identitas.');
}));

// ============================ LOWONGAN ============================
const jobBody = z.object({
  title: z.string().min(3).max(160),
  experience_config: ExperienceConfigSchema.optional().default(DEFAULT_EXPERIENCE_CONFIG),
});

api.get('/jobs', h(async (req, _res, _user, c) => {
  const { limit, cursor } = pageArgs(req);
  const params: any[] = [req.query.status ?? null, req.query.q ? `%${req.query.q}%` : null];
  let where = 'WHERE ($1::text IS NULL OR status=$1) AND ($2::text IS NULL OR title ILIKE $2)';
  if (cursor) { params.push(cursor.ts, cursor.id); where += ` AND (created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`; }
  params.push(limit + 1);
  const r = await c.query(`SELECT * FROM public.jobs ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, params);
  const items = r.rows.slice(0, limit);
  return {
    items: items.map((j: any) => ({ ...j, created_at_id: formatID(j.created_at) })),
    nextCursor: r.rows.length > limit ? encodeCursor(r.rows[limit - 1]) : null,
  };
}));

api.post('/jobs', h(async (req, _res, user, c) => {
  const b = jobBody.parse(req.body);
  const r = await c.query(
    'INSERT INTO public.jobs(owner_id,title,experience_config) VALUES($1,$2,$3) RETURNING *',
    [user.id, b.title, JSON.stringify(b.experience_config)],
  );
  // Versi kriteria 1 kosong (biar simulate/evaluate punya set_id).
  await c.query('INSERT INTO public.criteria_sets(job_id,version) VALUES($1,1)', [r.rows[0].id]);
  await auditTx(c, user.id, 'job.create', 'job', r.rows[0].id, { title: b.title });
  return r.rows[0];
}));

api.get('/jobs/:id', h(async (req, _res, _user, c) => {
  const j = await ownJob(c, req.params.id);
  const s = await c.query(
    `SELECT count(*)::int total,
            count(*) FILTER (WHERE final_status='lulus')::int lulus,
            count(*) FILTER (WHERE final_status='tidak_lulus')::int tidak_lulus,
            count(*) FILTER (WHERE final_status='review')::int review,
            count(*) FILTER (WHERE process_status='failed')::int gagal_baca
     FROM public.candidates WHERE job_id=$1`, [j.id]);
  const crit = await activeCriteria(c, j.id);
  const customs = await c.query('SELECT * FROM public.custom_fields WHERE job_id=$1 ORDER BY key', [j.id]);
  return { ...j, ringkasan: s.rows[0], criteria_version: crit?.set.version ?? null, custom_fields: customs.rows };
}));

api.patch('/jobs/:id', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const b = jobBody.partial().parse(req.body);
  const r = await c.query(
    `UPDATE public.jobs SET title=COALESCE($2,title), experience_config=COALESCE($3,experience_config) WHERE id=$1 RETURNING *`,
    [j.id, b.title ?? null, b.experience_config ? JSON.stringify(b.experience_config) : null],
  );
  await auditTx(c, user.id, 'job.update', 'job', j.id, { fields: Object.keys(b) });
  return r.rows[0];
}));

api.post('/jobs/:id/close', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const r = await c.query(`UPDATE public.jobs SET status='closed', closed_at=now() WHERE id=$1 RETURNING *`, [j.id]);
  const days = Number(await getSetting('retention_days', config.RETENTION_DAYS));
  await auditTx(c, user.id, 'job.close', 'job', j.id, { retention_days: days });
  return { ...r.rows[0], retention_until: plusDays(days).toISOString() };
}));

api.post('/jobs/:id/reopen', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const r = await c.query(`UPDATE public.jobs SET status='open', closed_at=NULL WHERE id=$1 RETURNING *`, [j.id]);
  await auditTx(c, user.id, 'job.reopen', 'job', j.id, {});
  return r.rows[0];
}));

api.delete('/jobs/:id', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const files = await c.query('SELECT path FROM public.temp_files WHERE candidate_id IN (SELECT id FROM public.candidates WHERE job_id=$1)', [j.id]);
  await c.query('DELETE FROM public.jobs WHERE id=$1', [j.id]);
  await auditTx(c, user.id, 'job.delete', 'job', j.id, { title: j.title });
  for (const f of files.rows) await fs.unlink(f.path).catch(() => {});
  return { ok: true };
}));

// ============================ KRITERIA ============================
api.get('/criteria/catalog', h(async () => ({ items: FIELD_CATALOG })));

const putCriteria = z.object({ rules: z.array(RuleSchema.omit({ id: true })).max(60) });

api.get('/jobs/:id/criteria', h(async (req, _res, _user, c) => {
  await ownJob(c, req.params.id);
  const crit = await activeCriteria(c, req.params.id);
  return crit ? { version: crit.set.version, id: crit.set.id, rules: crit.rules.map(ruleFromRow) } : { version: 0, rules: [] };
}));

api.put('/jobs/:id/criteria', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const b = putCriteria.parse(req.body);
  const prev = await activeCriteria(c, j.id);
  const version = (prev?.set.version ?? 0) + 1;
  const set = await c.query('INSERT INTO public.criteria_sets(job_id,version) VALUES($1,$2) RETURNING *', [j.id, version]);
  for (let i = 0; i < b.rules.length; i++) {
    const r = b.rules[i];
    await c.query(
      `INSERT INTO public.criteria_rules(set_id,field,op,value,required,weight,sort) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [set.rows[0].id, r.field, r.op, JSON.stringify(r.value), r.required, r.weight ?? 0, r.sort ?? i],
    );
  }
  await auditTx(c, user.id, 'criteria.save', 'criteria_set', set.rows[0].id, { version, rules: b.rules.length });
  return { version, id: set.rows[0].id, rules: b.rules.length, re_evaluate: '/jobs/' + j.id + '/re-evaluate' };
}));

api.get('/jobs/:id/criteria/versions', h(async (req, _res, _user, c) => {
  await ownJob(c, req.params.id);
  const r = await c.query('SELECT id,version,created_at FROM public.criteria_sets WHERE job_id=$1 ORDER BY version DESC', [req.params.id]);
  return { items: r.rows };
}));

/** Pratinjau langsung dari EKSTRAKSI TERSIMPAN. Tanpa panggilan AI: pratinjau
 *  hanya memakai relasi keahlian yang sudah tersimpan. */
api.post('/jobs/:id/criteria/simulate', h(async (req, _res, _user, c) => {
  const j = await ownJob(c, req.params.id);
  const rules: Rule[] = z.array(RuleSchema).parse(req.body.rules ?? []);
  const aliases = await jobAliases(c, j.id);
  const rows = await c.query(
    `SELECT DISTINCT ON (e.candidate_id) e.data, e.derived, e.flags
     FROM public.extractions e JOIN public.candidates cd ON cd.id=e.candidate_id
     WHERE cd.job_id=$1 ORDER BY e.candidate_id, e.created_at DESC`, [j.id]);
  const out = { lulus: 0, tidak_lulus: 0, review: 0, total: rows.rowCount ?? 0 };
  // Pratinjau TIDAK memanggil AI (izinkanAI:false) — ia cuma memanfaatkan
  // relasi yang sudah tersimpan, jadi pratinjau tetap gratis.
  const syarat = syaratSkill(rules).map((x) => canon(x, aliases));
  const milik = [...new Set(rows.rows.flatMap((row) =>
    ((row.data?.skills ?? []) as unknown[]).map((x) => canon(String(x), aliases))))];
  const relasi = syarat.length > 0
    ? await relasiUntuk(systemPool, syarat, milik, { izinkanAI: false }).catch(() => ({ peta: {}, usage: null }))
    : { peta: {}, usage: null };
  for (const row of rows.rows) {
    // Nilai turunan dihitung ulang dengan konfigurasi pengalaman yang berlaku
    // sekarang, bukan angka basi dari saat ekstraksi.
    const derived = deriveUlang(j, row.data);
    const ev = evaluate(row.data, derived, rules, { aliases, flags: flagsForEval(row.data, row.flags ?? []), relasi: relasi.peta });
    out[ev.status === 'lulus' ? 'lulus' : ev.status === 'tidak_lulus' ? 'tidak_lulus' : 'review']++;
  }
  return out;
}));

api.get('/jobs/:id/custom-fields', h(async (req, _res, _user, c) => {
  await ownJob(c, req.params.id);
  const r = await c.query('SELECT * FROM public.custom_fields WHERE job_id=$1 ORDER BY key', [req.params.id]);
  return { items: r.rows };
}));

const customBody = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  question: z.string().min(5).max(200),
  type: z.enum(['boolean', 'number', 'enum', 'text']),
  options: z.array(z.string()).optional().default([]),
});

api.post('/jobs/:id/custom-fields', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const b = customBody.parse(req.body);
  const r = await c.query(
    'INSERT INTO public.custom_fields(job_id,key,question,type,options) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [j.id, b.key, b.question, b.type, JSON.stringify(b.options)],
  );
  await auditTx(c, user.id, 'custom_field.create', 'custom_field', r.rows[0].id, { key: b.key });
  return r.rows[0];
}));

api.patch('/jobs/:id/custom-fields/:fid', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const b = customBody.partial().parse(req.body);
  const r = await c.query(
    `UPDATE public.custom_fields SET question=COALESCE($3,question), type=COALESCE($4,type), options=COALESCE($5,options)
     WHERE id=$1 AND job_id=$2 RETURNING *`,
    [req.params.fid, j.id, b.question ?? null, b.type ?? null, b.options ? JSON.stringify(b.options) : null],
  );
  if (!r.rows[0]) throw apiError('NOT_FOUND', 'Kriteria custom tidak ditemukan.');
  await auditTx(c, user.id, 'custom_field.update', 'custom_field', r.rows[0].id, {});
  return r.rows[0];
}));

api.delete('/jobs/:id/custom-fields/:fid', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  await c.query('DELETE FROM public.custom_fields WHERE id=$1 AND job_id=$2', [req.params.fid, j.id]);
  await auditTx(c, user.id, 'custom_field.delete', 'custom_field', req.params.fid, {});
  return { ok: true };
}));

api.get('/jobs/:id/aliases', h(async (req, _res, _user, c) => {
  await ownJob(c, req.params.id);
  const r = await c.query('SELECT alias_key,canonical FROM public.job_aliases WHERE job_id=$1 ORDER BY alias_key', [req.params.id]);
  return { items: r.rows };
}));

api.put('/jobs/:id/aliases', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const b = z.object({ items: z.array(z.object({ alias: z.string().min(1), canonical: z.string().min(1) })).max(500) }).parse(req.body);
  await c.query('DELETE FROM public.job_aliases WHERE job_id=$1', [j.id]);
  for (const a of b.items) {
    await c.query('INSERT INTO public.job_aliases(job_id,alias_key,canonical) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [j.id, a.alias.toLowerCase().trim(), a.canonical]);
  }
  await auditTx(c, user.id, 'aliases.update', 'job', j.id, { count: b.items.length });
  return { items: b.items.length };
}));

/** Evaluasi ulang SEMUA kandidat dari ekstraksi tersimpan. AI hanya dipanggil
 *  untuk relasi keahlian yang belum diketahui tabel statis dan belum tersimpan;
 *  hasilnya disimpan, jadi evaluasi ulang berikutnya kembali bebas AI. */
api.post('/jobs/:id/re-evaluate', h(async (req, _res, user, c) => {
  const j = await ownJob(c, req.params.id);
  const crit = await activeCriteria(c, j.id);
  if (!crit) throw apiError('CONFLICT', 'Belum ada kriteria tersimpan.');
  const rules = crit.rules.map(ruleFromRow);
  const aliases = await jobAliases(c, j.id);
  const rows = await c.query(
    `SELECT DISTINCT ON (e.candidate_id) e.candidate_id, e.id AS extraction_id, e.data, e.flags
     FROM public.extractions e JOIN public.candidates cd ON cd.id=e.candidate_id
     WHERE cd.job_id=$1 ORDER BY e.candidate_id, e.created_at DESC`, [j.id]);
  // Relasi keahlian yang tidak dikenal tabel statis ditanyakan AI SEKALI untuk
  // semua kandidat sebelum evaluasi; jawabannya tersimpan, jadi pemanggilan
  // ulang berikutnya tidak berbiaya. Kegagalan AI hanya berarti relasi kosong.
  const syarat = syaratSkill(crit.rules).map((x) => canon(x, aliases));
  const milik = [...new Set(rows.rows.flatMap((row) =>
    ((row.data?.skills ?? []) as unknown[]).map((x) => canon(String(x), aliases))))];
  const relasi = syarat.length > 0
    ? await relasiUntuk(systemPool, syarat, milik, { izinkanAI: true }).catch(() => ({ peta: {}, usage: null }))
    : { peta: {}, usage: null };
  if (relasi.usage) {
    // Catat biaya SEKALI per panggilan (bukan per kandidat). batch_id wajib di
    // ai_usage, jadi pakai batch dari kandidat pertama yang terlibat.
    const first = rows.rows[0]?.candidate_id
      ? await systemPool.query('SELECT batch_id FROM public.candidates WHERE id=$1', [rows.rows[0].candidate_id])
      : null;
    const batchId: string | undefined = first?.rows[0]?.batch_id;
    if (batchId) {
      await systemPool.query(
        `INSERT INTO public.ai_usage(batch_id,candidate_id,model,route,tokens_in,tokens_out,reasoning_tokens,cost_usd,attempt)
         VALUES($1,$2,$3,'text',$4,$5,$6,$7,1)`,
        [batchId, null, relasi.usage.model, relasi.usage.tokens_in, relasi.usage.tokens_out,
          relasi.usage.reasoning_tokens, relasi.usage.cost_usd],
      ).catch(() => {});
    }
  }
  let n = 0;
  for (const row of rows.rows) {
    // Hitung ulang turunan dengan konfigurasi pengalaman yang berlaku sekarang,
    // lalu simpan hasil segarnya supaya angka di halaman kandidat ikut berubah.
    const derived = deriveUlang(j, row.data);
    const ev = evaluate(row.data, derived, rules, { aliases, flags: flagsForEval(row.data, row.flags ?? []), relasi: relasi.peta });
    const summary = ringkasAlasan(ev);
    await c.query('UPDATE public.extractions SET derived=$2 WHERE id=$1',
      [row.extraction_id, JSON.stringify(derived)]);
    await c.query(`UPDATE public.candidates SET final_status=$2, score=$3, summary=$4, criteria_set_id=$5 WHERE id=$1`,
      [row.candidate_id, ev.status, ev.score, summary, crit.set.id]);
    const evr = await c.query(
      'INSERT INTO public.evaluations(candidate_id,criteria_set_id,status,score,summary) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [row.candidate_id, crit.set.id, ev.status, ev.score, summary]);
    for (const d of ev.details) {
      await c.query('INSERT INTO public.evaluation_details(evaluation_id,rule_id,field,result,note) VALUES($1,$2,$3,$4,$5)',
        [evr.rows[0].id, d.rule_id, d.field, d.result, d.note]);
    }
    n++;
  }
  await auditTx(c, user.id, 'criteria.re_evaluate', 'criteria_set', crit.set.id, { kandidat: n, version: crit.set.version });
  return { kandidat_dievaluasi: n, version: crit.set.version, ai_calls: relasi.usage ? 1 : 0 };
}));

// ===================================================================
// Fase 2/3: upload + antrean + SSE, kandidat + review + export, Admin.
// Dipisah ke modul sendiri supaya file ini tetap terbaca. Urutan mount
// PENTING: /candidates/:id dan /batches/:id harus didaftarkan SEBELUM
// rute generik yang bisa menangkap pola serupa.
// ===================================================================
mountBatches(api);
mountCandidates(api);
mountAdmin(api);
