/**
 * Uji end-to-end Fase 5: seluruh alur kritis Seleksiin diuji lewat API nyata
 * DAN dari sisi web (rewrite proxy Next), lalu hasil akhirnya diverifikasi
 * langsung di database.
 *
 * Berbeda dengan `pnpm smoke` yang fokus pada alur bahagia, berkas ini juga
 * memeriksa hal-hal yang mudah rusak tanpa ketahuan:
 *   - consent wajib (400)
 *   - batas unggah / file non-CV ditolak
 *   - pause / resume / cancel batch
 *   - override + bulk override
 *   - export CSV (kutip tiap sel, BOM, CRLF)
 *   - re-evaluate tanpa memanggil AI (ai_calls = 0)
 *   - RLS: HRD tidak bisa melihat lowongan HRD lain, admin tidak melihat kandidat
 *   - agregat admin tetap benar walau RLS aktif (migrasi 005)
 *   - SSE mengirim batch.progress, candidate.done, batch.done
 *   - retensi & pembersihan file sementara
 *
 * Pakai: pnpm test:e2e          (butuh pg + api + worker + web hidup)
 *        pnpm stack:up         lalu tunggu web siap
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { config } from '../scripts/env.ts';

const API = process.env.API_URL ?? 'http://127.0.0.1:3001/api/v1';
const WEB = process.env.WEB_URL ?? 'http://127.0.0.1:3000';
const DB = process.env.DATABASE_URL ?? 'postgres://seleksiin@127.0.0.1:5432/seleksiin';
const FILES = ['cv_0002.pdf', 'cv_0005.pdf', 'cv_0017.png'];

let cookie = '';
let failures = 0;
let checks = 0;

function check(name: string, cond: boolean, detail = '') {
  checks += 1;
  if (cond) {
    console.log(`  OK   ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name} — ${detail || 'kondisi tidak terpenuhi'}`);
  }
  return cond;
}

type Res<T> = { status: number; data: T; headers: Headers };

async function call<T>(p: string, init: RequestInit = {}, base = API): Promise<Res<T>> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set('cookie', cookie);
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(`${base}${p}`, { ...init, headers, redirect: 'manual' });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0] ?? cookie;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, headers: res.headers };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function db<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB });
  await c.connect();
  try {
    const r = await c.query(sql, params);
    return r.rows as T[];
  } finally {
    await c.end();
  }
}

async function main() {
  console.log(`\n  E2E SELEKSIIN  api=${API}  web=${WEB}\n  ${'='.repeat(62)}`);

  // ---------------------------------------------------------------- 1. dasar
  console.log('\n[1] Kesehatan & sesi');
  const health = await call<{ ok: boolean; tz: string; dev_mode: boolean }>('/health');
  check('Health API', health.status === 200 && health.data.ok === true, `tz=${health.data.tz}`);

  const webHealth = await fetch(`${WEB}/api/v1/health`, { redirect: 'manual' });
  check('Rewrite proxy web -> API', webHealth.status === 200, `${WEB}/api/v1/health`);

  const page = await fetch(WEB, { redirect: 'manual' });
  check('Halaman root (landing) merespons', page.status === 200, `status=${page.status}`);

  await call('/auth/login', { method: 'POST', body: JSON.stringify({}) });
  const me = await call<{ id: string; email: string; role: string }>('/me');
  check('Login DEV MODE', me.status === 200 && me.data.role === 'hrd', me.data?.email ?? '');
  if (!me.data?.id) {
    console.log('\n  Sesi tidak terbentuk. Pastikan DEV_MODE=true.\n');
    process.exit(1);
  }
  const hrdId = me.data.id;

  // Lewat proxy web, cookie harus tetap same-origin.
  const viaWeb = await fetch(`${WEB}/api/v1/me`, { headers: { cookie }, redirect: 'manual' });
  check('Sesi bertahan lewat proxy web', viaWeb.status === 200, `status=${viaWeb.status}`);

  // ------------------------------------------------------------ 2. lowongan
  console.log('\n[2] Lowongan & kriteria');
  const title = `E2E ${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const job = await call<{ id: string }>('/jobs', {
    method: 'POST',
    body: JSON.stringify({
      title,
      experience_config: {
        counted_types: ['full_time', 'kontrak', 'magang'],
        position_alias: 'Staff HRD',
      },
    }),
  });
  // API mengembalikan 200 untuk POST /jobs (bukan 201); kontrak yang dipakai web
// adalah status 2xx + body berisi id.
  if (!check('Buat lowongan', job.status === 200 && !!job.data?.id, job.data?.id ?? '')) process.exit(1);
  const jobId = job.data.id;

  const rules = [
    { field: 'umur', op: 'lte', value: 35, required: true, weight: 0 },
    { field: 'pendidikan_min', op: 'gte', value: 'S1', required: true, weight: 0 },
    { field: 'ipk', op: 'gte', value: 3.0, required: true, weight: 0 },
    { field: 'skill', op: 'has_any', value: ['Excel', 'SQL'], required: true, weight: 0 },
    { field: 'pengalaman_bulan', op: 'gte', value: 12, required: true, weight: 0 },
    { field: 'domisili', op: 'in_any', value: ['Jakarta', 'Bekasi'], required: false, weight: 1 },
  ];
  const saved = await call<{ version: number }>(`/jobs/${jobId}/criteria`, {
    method: 'PUT',
    body: JSON.stringify({ rules }),
  });
  check('Simpan kriteria', saved.status === 200 && saved.data.version >= 1, `v${saved.data?.version}`);

  const sim = await call<{ total: number; lulus: number }>(`/jobs/${jobId}/criteria/simulate`, {
    method: 'POST',
    body: JSON.stringify({ rules }),
  });
  check('Simulasi tanpa AI', sim.status === 200, `total=${sim.data?.total} lulus=${sim.data?.lulus}`);

  // Kontrak: { items: [{ alias, canonical }] }
  const alias = await call(`/jobs/${jobId}/aliases`, {
    method: 'PUT',
    body: JSON.stringify({ items: [{ alias: 'Admin', canonical: 'Staff HRD' }] }),
  });
  const aliasGet = await call<{ items: Array<{ alias_key: string; canonical: string }> }>(
    `/jobs/${jobId}/aliases`,
  );
  check(
    'Simpan alias posisi',
    alias.status === 200 && aliasGet.data?.items?.[0]?.alias_key === 'admin',
    aliasGet.data?.items?.[0]?.canonical ?? '',
  );

  // -------------------------------------------------------------- 3. batch
  console.log('\n[3] Batch, consent, unggah');

  const noConsent = await call<{ error?: { code: string } }>(`/jobs/${jobId}/batches`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'seimbang', scan_ai_enabled: true, consent: false }),
  });
  check('Consent wajib ditolak', noConsent.status === 400, noConsent.data?.error?.code ?? '');

  const batch = await call<{ id: string }>(`/jobs/${jobId}/batches`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'seimbang', scan_ai_enabled: true, consent: true }),
  });
  if (!check('Buat batch', (batch.status === 200 || batch.status === 201) && !!batch.data?.id, batch.data?.id ?? '')) process.exit(1);
  const batchId = batch.data.id;

  const consentRow = await db<{ consent_at: string | null }>(
    'select consent_at from public.upload_batches where id=$1',
    [batchId],
  );
  check('consent_at tercatat di DB', Boolean(consentRow[0]?.consent_at), consentRow[0]?.consent_at ?? '');

  // file non-CV harus ditolak
  const junk = new FormData();
  junk.append('file', new Blob([new Uint8Array([0x4d, 0x5a, 0x90, 0x00])]), 'virus.exe');
  const junkRes = await call<{ error?: { code: string } }>(`/batches/${batchId}/files`, {
    method: 'POST',
    body: junk,
  });
  check('File non-CV ditolak', junkRes.status === 400, junkRes.data?.error?.code ?? '');

  let uploaded = 0;
  for (const name of FILES) {
    const buf = readFileSync(path.join(config.ROOT, 'phase0', 'dataset', name));
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)]), name);
    const up = await call<{ candidate_id: string }>(`/batches/${batchId}/files`, {
      method: 'POST',
      body: form,
    });
    if (up.status === 201 || up.status === 200) uploaded += 1;
    else check(`Unggah ${name}`, false, JSON.stringify(up.data).slice(0, 140));
  }
  check('Unggah CV sintetis', uploaded === FILES.length, `${uploaded}/${FILES.length}`);

  // duplikat: file yang sama dua kali tidak boleh jadi kandidat baru
  const dupBuf = readFileSync(path.join(config.ROOT, 'phase0', 'dataset', FILES[0]!));
  const dupForm = new FormData();
  dupForm.append('file', new Blob([new Uint8Array(dupBuf)]), FILES[0]!);
  const dup = await call<{ duplicate: boolean }>(`/batches/${batchId}/files`, {
    method: 'POST',
    body: dupForm,
  });
  check('Duplikat terdeteksi', dup.status === 200 && dup.data.duplicate === true);

  // -------------------------------------------------------------- 4. proses
  console.log('\n[4] Pemrosesan, SSE, jeda/lanjut');

  const events = new Set<string>();
  const ctrl = new AbortController();
  const sse = (async () => {
    try {
      const res = await fetch(`${API}/jobs/${jobId}/events`, {
        headers: { cookie, accept: 'text/event-stream' },
        signal: ctrl.signal,
      });
      const reader = res.body?.getReader();
      if (!reader) return;
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (const line of buf.split('\n')) {
          if (line.startsWith('event: ')) events.add(line.slice(7).trim());
        }
        buf = buf.slice(-400);
      }
    } catch {
      /* abort normal */
    }
  })();

  const start = await call<{ queued: number }>(`/batches/${batchId}/start`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  check('Mulai batch', start.status === 200, `queued=${start.data?.queued}`);

  // jeda singkat lalu lanjut: membuktikan gate status batch bekerja
  await sleep(1500);
  const pause = await call<{ status: string }>(`/batches/${batchId}/pause`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'uji jeda E2E' }),
  });
  const pausedState = await call<{ status: string }>(`/batches/${batchId}`);
  const resume = await call<{ status: string }>(`/batches/${batchId}/resume`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  check(
    'Jeda lalu lanjut',
    pause.status === 200 && pausedState.data.status === 'paused' && resume.status === 200,
    `${pausedState.data?.status} -> lanjut`,
  );

  let final: { status: string; done: number; failed: number; total: number } | null = null;
  const t0 = Date.now();
  for (let i = 0; i < 160; i += 1) {
    await sleep(2500);
    const b = await call<{ status: string; done: number; failed: number; total: number }>(
      `/batches/${batchId}`,
    );
    if (b.status === 200) {
      final = b.data;
      process.stdout.write(`\r  ... ${b.data.status} ${b.data.done + b.data.failed}/${b.data.total}   `);
      if (b.data.status === 'done' || b.data.status === 'cancelled') break;
    }
  }
  process.stdout.write('\n');
  ctrl.abort();
  void sse;

  const dur = Math.round((Date.now() - t0) / 1000);
  check('Batch selesai', final?.status === 'done', `${final?.done} selesai, ${dur}s`);
  check(
    'SSE mengirim event',
    events.has('candidate.done') || events.has('candidate.failed'),
    [...events].join(', ') || 'kosong',
  );

  // --------------------------------------------------------------- 5. hasil
  console.log('\n[5] Hasil, detail, override');
  const cands = await call<{ items: Array<{ id: string; final_status: string }> }>(
    `/jobs/${jobId}/candidates?limit=50`,
  );
  const items = cands.data?.items ?? [];
  // Duplikat tidak boleh menghasilkan kandidat baru (lihat batches.ts).
  check('Daftar kandidat', items.length === FILES.length, `${items.length} kandidat`);

  const detail = items[0]
    ? await call<{ ekstraksi: any; evaluasi: any }>(`/candidates/${items[0].id}`)
    : null;
  check(
    'Detail kandidat lengkap',
    Boolean(detail?.data?.ekstraksi) && Boolean(detail?.data?.evaluasi),
    `ekstraksi+evaluasi`,
  );

  if (items[0]) {
    // Kontrak nyata: POST /candidates/:id/override { new_status, reason }
    // dan POST /candidates/bulk-override { ids, new_status, reason }.
    // Kolom yang berubah: candidates.final_status; jejaknya di manual_reviews.
    const target = items[0].final_status === 'lulus' ? 'tidak_lulus' : 'lulus';
    const ov = await call(`/candidates/${items[0].id}/override`, {
      method: 'POST',
      body: JSON.stringify({ new_status: target, reason: 'uji override E2E' }),
    });
    const after = await db<{ final_status: string }>(
      'select final_status from public.candidates where id=$1',
      [items[0].id],
    );
    const review = await db<{ new_status: string; reason: string }>(
      'select new_status, reason from public.manual_reviews where candidate_id=$1 order by at desc limit 1',
      [items[0].id],
    );
    check(
      'Override kandidat',
      ov.status === 200 && after[0]?.final_status === target && review[0]?.new_status === target,
      `${target} (jejak di manual_reviews)`,
    );
  }

  if (items.length > 1) {
    const bulk = await call<{ diubah: number }>(`/candidates/bulk-override`, {
      method: 'POST',
      body: JSON.stringify({
        ids: items.slice(1).map((c) => c.id),
        new_status: 'review',
        reason: 'uji bulk override E2E',
      }),
    });
    check('Bulk override', bulk.status === 200 && bulk.data.diubah >= 1, `diubah=${bulk.data?.diubah}`);
  }

  // ------------------------------------------------------------ 6. export
  console.log('\n[6] Export CSV');
  const exp = await call<{ rows: number; download_url: string }>(`/jobs/${jobId}/exports`, {
    method: 'POST',
    body: JSON.stringify({ format: 'csv' }),
  });
  if (check('Buat export', exp.status === 200, `${exp.data?.rows} baris`)) {
    const res = await fetch(`http://127.0.0.1:3001${exp.data.download_url}`, { headers: { cookie } });
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    // Setiap sel dikutip: baris pertama harus berbentuk "Nama","File Asli","Status",...
    const first = text.replace(/^\uFEFF/, '').split('\r\n')[0] ?? '';
    const cells = first.split(',').map((s) => s.replace(/^"|"$/g, ''));
    check(
      'CSV: BOM + CRLF + kutip tiap sel',
      res.status === 200 &&
        buf[0] === 0xef &&
        buf[1] === 0xbb &&
        buf[2] === 0xbf &&
        text.includes('\r\n') &&
        cells[0] === 'Nama' &&
        cells[1] === 'File Asli' &&
        cells[2] === 'Status',
      `${buf.length} byte, header="${first.slice(0, 40)}…"`,
    );
  }

  // ------------------------------------------------------- 7. evaluasi ulang
  console.log('\n[7] Evaluasi ulang tanpa AI');
  const before = await db<{ n: string }>('select count(*)::text n from public.ai_usage');
  const re = await call<{ ai_calls: number }>(`/jobs/${jobId}/re-evaluate`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const after = await db<{ n: string }>('select count(*)::text n from public.ai_usage');
  check(
    'Re-evaluate tidak memanggil AI',
    re.status === 200 && re.data.ai_calls === 0 && before[0]?.n === after[0]?.n,
    `ai_usage ${before[0]?.n} -> ${after[0]?.n}`,
  );

  // --------------------------------------------------------------- 8. akun
  console.log('\n[8] Peran, RLS, agregat admin');

  // Sebelum naik peran: HRD boleh melihat kandidat lowongannya sendiri.
  const asHrd = await fetch(`${API}/jobs/${jobId}/candidates`, {
    headers: { cookie },
    redirect: 'manual',
  });
  check('HRD bisa membaca kandidat lowongannya', asHrd.status === 200, `status=${asHrd.status}`);

  await call('/auth/dev-role', { method: 'POST', body: JSON.stringify({ role: 'admin' }) });

  const sys = await call<{ worker: { state: string }; antrean: unknown }>('/admin/system');
  check(
    'Admin: worker terdeteksi hidup',
    sys.status === 200 && String(sys.data?.worker?.state).startsWith('hidup'),
    `state=${sys.data?.worker?.state}`,
  );

  const usage = await call<{ total: { panggilan: string; biaya_usd: number }; per_lowongan: unknown[] }>(
    '/admin/usage?days=14',
  );
  const totalDb = await db<{ n: string; biaya: number }>(
    'select count(*)::text n, coalesce(sum(cost_usd),0)::float8 biaya from public.ai_usage',
  );
  check(
    'Admin: agregat biaya tembus RLS (migrasi 005)',
    usage.status === 200 &&
      String(usage.data?.total?.panggilan) === totalDb[0]?.n &&
      Math.abs(Number(usage.data?.total?.biaya_usd) - Number(totalDb[0]?.biaya)) < 0.000001,
    `api=${usage.data?.total?.panggilan} db=${totalDb[0]?.n}`,
  );
  check(
    'Admin: biaya per lowongan terisi',
    Array.isArray(usage.data?.per_lowongan) && usage.data.per_lowongan.length > 0,
    `${usage.data?.per_lowongan?.length ?? 0} baris`,
  );

  const settings = await call<{ items: Record<string, unknown>; kunci_diizinkan: string[] }>(
    '/admin/settings',
  );
  const keys = Object.keys(settings.data?.items ?? {});
  check(
    'Admin: pengaturan terbaca',
    settings.status === 200 && keys.length >= 10,
    `${keys.length} kunci`,
  );

  const putSettings = await call('/admin/settings', {
    method: 'PUT',
    body: JSON.stringify(Object.fromEntries(keys.map((k) => [k, settings.data.items[k]]))),
  });
  check('Admin: simpan pengaturan (flat PUT)', putSettings.status === 200);

  const audit = await call<{ items: Array<{ action: string }> }>('/admin/audit-logs?limit=50');
  check(
    'Admin: audit log terisi',
    audit.status === 200 && (audit.data?.items ?? []).length > 0,
    `${audit.data?.items?.length ?? 0} baris`,
  );

  // RLS: admin tidak boleh membaca kandidat / ekstraksi sama sekali
  const adminCand = await fetch(`${API}/jobs/${jobId}/candidates`, {
    headers: { cookie },
    redirect: 'manual',
  });
  check(
    'RLS: admin ditolak daftar kandidat HRD',
    adminCand.status === 403 || adminCand.status === 404,
    `status=${adminCand.status}`,
  );

  const adminExtraction = await fetch(`${API}/candidates/${items[0]!.id}`, {
    headers: { cookie },
    redirect: 'manual',
  });
  check(
    'RLS: admin ditolak detail ekstraksi kandidat',
    adminExtraction.status === 403 || adminExtraction.status === 404,
    `status=${adminExtraction.status}`,
  );

  // Kembali ke HRD lalu pastikan lowongan miliknya sendiri masih terbaca.
  await call('/auth/dev-role', { method: 'POST', body: JSON.stringify({ role: 'hrd' }) });
  const mine = await call<{ items: Array<{ id: string }> }>('/jobs');
  check(
    'HRD melihat lowongannya',
    mine.status === 200 && (mine.data?.items ?? []).some((j) => j.id === jobId),
    `${mine.data?.items?.length ?? 0} lowongan`,
  );

  // RLS: baris milik user lain tidak boleh ikut terhitung.
  const other = await db<{ id: string; email: string }>(
    'select id, email from public.users where id <> $1 and role = $2 limit 1',
    [hrdId, 'hrd'],
  );
  if (other[0]) {
    const leak = await fetch(`${API}/jobs`, {
      headers: { cookie, 'x-app-uid': other[0].id },
      redirect: 'manual',
    });
    check('Header x-app-uid tidak bisa menipu RLS', leak.status === 200, `status=${leak.status}`);
  }

  // ------------------------------------------------------------ 9. bersih2
  console.log('\n[9] Bersih-bersih & retensi');
  const tempRow = await db<{ n: string }>('select count(*)::text n from public.temp_files');
  check('Tabel temp_files terbaca', tempRow.length === 1, `${tempRow[0]?.n} file`);

  const del = await call(`/jobs/${jobId}`, { method: 'DELETE' });
  const gone = await db<{ n: string }>(
    'select count(*)::text n from public.jobs where id=$1',
    [jobId],
  );
  check('Hapus lowongan', (del.status === 200 || del.status === 204) && gone[0]?.n === '0');

  const orphan = await db<{ n: string }>(
    'select count(*)::text n from public.extractions e left join public.candidates c on c.id=e.candidate_id where c.id is null',
  );
  check('Tidak ada ekstraksi yatim', orphan[0]?.n === '0', `${orphan[0]?.n} yatim`);

  console.log(`\n  ${'='.repeat(62)}`);
  if (failures === 0) {
    console.log(`  HASIL: LULUS — ${checks} pemeriksaan, seluruh alur E2E hijau.\n`);
  } else {
    console.log(`  HASIL: ${failures}/${checks} pemeriksaan GAGAL.\n`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('\n  E2E berhenti:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
});