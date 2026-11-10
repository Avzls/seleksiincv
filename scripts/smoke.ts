/**
 * Smoke test end-to-end lewat API nyata (bukan mock).
 *
 * Alur: login dev -> buat lowongan -> simpan kriteria -> buat batch ->
 * unggah 3 CV sintetis -> mulai -> dengar SSE -> tunggu selesai ->
 * cek hasil -> simulasi -> evaluasi ulang -> export CSV -> cek admin.
 *
 * CV yang dipakai berasal dari phase0/dataset (SINTETIS), bukan CV asli HRD.
 * Jalankan dengan API + worker hidup:
 *   pnpm start:api      (terminal 1)
 *   pnpm start:worker   (terminal 2)
 *   pnpm smoke          (terminal 3)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './env.ts';

const BASE = process.env.API_URL ?? 'http://127.0.0.1:3001/api/v1';
const FILES = ['cv_0002.pdf', 'cv_0005.pdf', 'cv_0017.png'];

let cookie = '';
let failures = 0;

function ok(name: string, detail = '') {
  console.log(`  OK   ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(name: string, detail: string) {
  failures += 1;
  console.log(`  FAIL ${name} — ${detail}`);
}

function check(name: string, cond: boolean, detail = '') {
  if (cond) ok(name, detail);
  else fail(name, detail || 'kondisi tidak terpenuhi');
  return cond;
}

type Res<T> = { status: number; data: T; headers: Headers };

async function call<T>(pathname: string, init: RequestInit = {}): Promise<Res<T>> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set('cookie', cookie);
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(`${BASE}${pathname}`, { ...init, headers, redirect: 'manual' });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0] ?? cookie;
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

async function main() {
  console.log(`\n  SMOKE TEST SELEKSIIN  ${BASE}\n  ${'-'.repeat(58)}`);

  // 1. Kesehatan
  const health = await call<{ ok: boolean; app: string; tz: string; dev_mode: boolean }>(
    '/health',
  );
  check('Health', health.status === 200 && health.data.ok === true, `tz=${health.data.tz}`);

  // 2. Login dev (DEV MODE otomatis membuat user HRD)
  const login = await call<{ id: string; role: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const me = await call<{ id: string; email: string; role: string }>('/me');
  check(
    'Login dev + sesi',
    (login.status === 200 || login.status === 201) && me.status === 200,
    `${me.data?.email ?? '?'} (${me.data?.role ?? '?'})`,
  );
  if (!me.data?.id) {
    console.log('\n  Tidak bisa lanjut tanpa sesi. Pastikan DEV_MODE=true.\n');
    process.exit(1);
  }

  // 3. Buat lowongan
  const job = await call<{ id: string; title: string }>('/jobs', {
    method: 'POST',
    body: JSON.stringify({
      title: `Smoke ${new Date().toISOString().slice(0, 19)}`,
      experience_config: {
        counted_types: ['full_time', 'kontrak', 'magang'],
        position_alias: 'Staff HRD',
      },
    }),
  });
  if (!check('Buat lowongan', job.status === 201 || job.status === 200, job.data?.id ?? '')) {
    process.exit(1);
  }
  const jobId = job.data.id;

  // 4. Simpan kriteria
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

  // 5. Simulasi tanpa AI
  const sim = await call<{ total: number; lulus: number }>(`/jobs/${jobId}/criteria/simulate`, {
    method: 'POST',
    body: JSON.stringify({ rules }),
  });
  check('Simulasi kriteria (tanpa AI)', sim.status === 200, `total=${sim.data?.total ?? 0} lulus=${sim.data?.lulus ?? 0}`);

  // 6. Batch + consent
  const batch = await call<{ id: string; status: string }>(`/jobs/${jobId}/batches`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'seimbang', scan_ai_enabled: true, consent: true }),
  });
  if (!check('Buat batch', batch.status === 201 || batch.status === 200, batch.data?.id ?? '')) {
    process.exit(1);
  }
  const batchId = batch.data.id;

  // Consent wajib: harus ditolak bila tidak dicentang
  const noConsent = await call<{ error?: { code: string } }>(`/jobs/${jobId}/batches`, {
    method: 'POST',
    body: JSON.stringify({ mode: 'seimbang', scan_ai_enabled: true, consent: false }),
  });
  check('Consent wajib ditolak', noConsent.status === 400, noConsent.data?.error?.code ?? '');

  // 7. Unggah file satu per satu
  let uploaded = 0;
  for (const name of FILES) {
    const abs = path.join(config.ROOT, 'phase0', 'dataset', name);
    const buf = readFileSync(abs);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)]), name);
    const up = await call<{ candidate_id: string; duplicate: boolean }>(
      `/batches/${batchId}/files`,
      { method: 'POST', body: form },
    );
    if (up.status === 201 || up.status === 200) uploaded += 1;
    else fail(`Unggah ${name}`, JSON.stringify(up.data).slice(0, 120));
  }
  check('Unggah CV', uploaded === FILES.length, `${uploaded}/${FILES.length} file`);

  // 8. Dengarkan SSE sambil memproses
  const controller = new AbortController();
  const seen = new Set<string>();
  const sse = (async () => {
    try {
      const res = await fetch(`${BASE}/jobs/${jobId}/events`, {
        headers: { cookie, accept: 'text/event-stream' },
        signal: controller.signal,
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
          if (line.startsWith('event: ')) seen.add(line.slice(7).trim());
        }
        buf = buf.slice(-400);
      }
    } catch {
      /* abort normal */
    }
  })();

  // 9. Mulai
  const start = await call<{ status: string; queued: number }>(
    `/batches/${batchId}/start`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  check('Mulai batch', start.status === 200, `status=${start.data?.status} queued=${start.data?.queued}`);

  // 10. Tunggu selesai
  let final: { status: string; done: number; failed: number; total: number } | null = null;
  const t0 = Date.now();
  for (let i = 0; i < 120; i += 1) {
    await sleep(2500);
    const b = await call<{ status: string; done: number; failed: number; total: number }>(
      `/batches/${batchId}`,
    );
    if (b.status === 200) {
      final = b.data;
      process.stdout.write(`\r  ... batch ${b.data.status} ${b.data.done + b.data.failed}/${b.data.total}   `);
      if (b.data.status === 'done' || b.data.status === 'cancelled') break;
      if (b.data.status === 'paused') {
        fail('Batch dijeda', 'periksa kuota/batas biaya');
        break;
      }
    }
  }
  process.stdout.write('\n');
  controller.abort();
  void sse;

  const dur = Math.round((Date.now() - t0) / 1000);
  check(
    'Batch selesai',
    final?.status === 'done',
    `${final?.done ?? 0} selesai, ${final?.failed ?? 0} gagal, ${dur}s`,
  );
  check(
    'SSE mengirim event',
    seen.has('candidate.done') || seen.has('candidate.failed'),
    [...seen].join(', ') || 'tidak ada event',
  );

  // 11. Hasil
  const cands = await call<{ items: Array<{ id: string; final_status: string; name: string }>; nextCursor: string | null }>(
    `/jobs/${jobId}/candidates?limit=50`,
  );
  const items = cands.data?.items ?? [];
  check('Daftar kandidat', items.length === FILES.length, `${items.length} kandidat`);
  if (items[0]) {
    const detail = await call<{ ekstraksi: unknown; evaluasi: unknown; kontak: unknown }>(
      `/candidates/${items[0].id}`,
    );
    check(
      'Detail kandidat lengkap',
      detail.status === 200 && !!detail.data.ekstraksi,
      `status=${items[0].final_status}`,
    );
  }

  // 12. Export CSV
  const exp = await call<{ id: string; rows: number; download_url: string }>(
    `/jobs/${jobId}/exports`,
    { method: 'POST', body: JSON.stringify({ format: 'csv' }) },
  );
  if (check('Buat export CSV', exp.status === 200, `${exp.data?.rows ?? 0} baris`)) {
    const res = await fetch(`http://127.0.0.1:3001${exp.data.download_url}`, {
      headers: { cookie },
    });
    const text = await res.text();
    const head = text.replace(/^\uFEFF/, '').split('\r\n')[0] ?? '';
    const cells = head.split(',').map((s) => s.replace(/^"|"$/g, ''));
    check(
      'Unduh CSV',
      res.status === 200 && cells[0] === 'Nama' && cells[1] === 'File Asli' && cells[2] === 'Status',
      `${text.length} byte, ${text.split('\r\n').length} baris`,
    );
  }

  // 13. Evaluasi ulang tanpa AI
  const re = await call<{ ai_calls: number; kandidat_dievaluasi: number }>(
    `/jobs/${jobId}/re-evaluate`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  check('Evaluasi ulang tanpa AI', re.status === 200 && re.data.ai_calls === 0, `${re.data?.kandidat_dievaluasi ?? 0} kandidat`);

  // 14. Admin
  const role = await call<{ role: string }>('/auth/dev-role', {
    method: 'POST',
    body: JSON.stringify({ role: 'admin' }),
  });
  const sys = await call<{ disk: { used_pct: number }; antrean: unknown }>('/admin/system');
  const usage = await call<{ total: { biaya_usd: number } }>('/admin/usage?days=7');
  check(
    'Admin: sistem + pemakaian',
    role.status === 200 && sys.status === 200 && usage.status === 200,
    `disk=${sys.data?.disk?.used_pct ?? '?'}% biaya=$${Number(usage.data?.total?.biaya_usd ?? 0).toFixed(4)}`,
  );
  const settings = await call<{ items: Record<string, unknown> }>('/admin/settings');
  check('Admin: pengaturan', settings.status === 200, `${Object.keys(settings.data?.items ?? {}).length} kunci`);

  // 15. Bersihkan: kembali ke HRD lalu hapus lowongan
  await call('/auth/dev-role', { method: 'POST', body: JSON.stringify({ role: 'hrd' }) });
  const del = await call(`/jobs/${jobId}`, { method: 'DELETE' });
  check('Hapus lowongan (bersih-bersih)', del.status === 200 || del.status === 204);

  console.log(`  ${'-'.repeat(58)}`);
  if (failures === 0) {
    console.log('  HASIL: LULUS — alur penuh berjalan di API nyata.\n');
  } else {
    console.log(`  HASIL: ${failures} pemeriksaan GAGAL.\n`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('\n  Smoke berhenti:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
