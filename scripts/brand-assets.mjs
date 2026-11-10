/**
 * Membuat turunan aset merek dari `icon.png` (1024x1024).
 *
 * Latar sumber hitam; lingkaran putihnya tidak menyentuh tepi. Skrip ini
 * mencari kotak pembatas piksel non-hitam, memotong tepat ke lingkaran itu,
 * lalu memberi topeng bulat supaya sudut hitam tidak ikut terbawa.
 *
 * Keluaran:
 *   apps/web/app/icon.png          512  (favicon, transparan di luar lingkaran)
 *   apps/web/app/apple-icon.png    180  (latar putih, sudut tetap diisi)
 *   apps/web/public/logo.png       512  (dipakai antarmuka)
 *   apps/web/public/logo-192.png   192  (manifest PWA)
 *   apps/web/public/og.png        1200x630 (kartu pratinjau tautan)
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ROOT = resolve(import.meta.dirname, '..');
const PORT = 8123;
const CDP = 9336;
const DIR = mkdtempSync(join(tmpdir(), 'oc-brand-'));

// --- server statis kecil: canvas harus same-origin agar tidak ter-taint ---
const TIPE = { '.png': 'image/png', '.html': 'text/html', '.jpg': 'image/jpeg' };
const server = createServer((req, res) => {
  const path = resolve(ROOT, decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, ''));
  if (!path.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const isi = readFileSync(path);
    res.writeHead(200, { 'content-type': TIPE[extname(path)] ?? 'application/octet-stream' });
    res.end(isi);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${CDP}`,
  `--user-data-dir=${join(DIR, 'profile')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  'about:blank',
], { stdio: 'ignore' });

const tidur = (ms) => new Promise((r) => setTimeout(r, ms));

let ws = null;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (page) { ws = page.webSocketDebuggerUrl; break; }
  } catch { /* belum siap */ }
  await tidur(250);
}
if (!ws) { chrome.kill(); server.close(); throw new Error('Chrome headless tidak siap.'); }

const sock = new WebSocket(ws);
await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });
let seq = 0;
const tunggu = new Map();
sock.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && tunggu.has(m.id)) {
    const { res, rej } = tunggu.get(m.id);
    tunggu.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  }
};
const cmd = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  tunggu.set(id, { res, rej });
  sock.send(JSON.stringify({ id, method, params }));
});
const evalJs = async (fn, ...args) => {
  const r = await cmd('Runtime.evaluate', {
    expression: `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`,
    returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
};

await cmd('Page.enable');
await cmd('Runtime.enable');

// ------------------------------------------------------------------ ikon
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/icon.png` });
await tidur(1200);

const bikin = async (ukuran, latarPutih) => evalJs(
  async (ukuran, latarPutih) => {
    const img = document.images[0];
    await img.decode();

    // Kotak pembatas lingkaran putih: abaikan piksel yang nyaris hitam.
    const asal = document.createElement('canvas');
    asal.width = img.naturalWidth;
    asal.height = img.naturalHeight;
    const ka = asal.getContext('2d');
    ka.drawImage(img, 0, 0);
    const data = ka.getImageData(0, 0, asal.width, asal.height).data;
    let x0 = asal.width, y0 = asal.height, x1 = 0, y1 = 0;
    for (let y = 0; y < asal.height; y++) {
      for (let x = 0; x < asal.width; x++) {
        const i = (y * asal.width + x) * 4;
        if (data[i] + data[i + 1] + data[i + 2] > 48) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    const sisi = Math.max(x1 - x0, y1 - y0);
    const cx = (x0 + x1) / 2 - sisi / 2;
    const cy = (y0 + y1) / 2 - sisi / 2;

    const out = document.createElement('canvas');
    out.width = out.height = ukuran;
    const k = out.getContext('2d');
    if (latarPutih) {
      k.fillStyle = '#ffffff';
      k.fillRect(0, 0, ukuran, ukuran);
    }
    k.beginPath();
    k.arc(ukuran / 2, ukuran / 2, ukuran / 2, 0, Math.PI * 2);
    k.closePath();
    k.save();
    k.clip();
    k.imageSmoothingQuality = 'high';
    k.drawImage(asal, cx, cy, sisi, sisi, 0, 0, ukuran, ukuran);
    k.restore();
    return { data: out.toDataURL('image/png'), kotak: { x0, y0, x1, y1, sisi } };
  },
  ukuran, latarPutih,
);

const simpan = (path, dataUrl) => {
  writeFileSync(resolve(ROOT, path), Buffer.from(dataUrl.split(',')[1], 'base64'));
};

const r512 = await bikin(512, false);
console.log('kotak sumber:', JSON.stringify(r512.kotak));
simpan('apps/web/app/icon.png', r512.data);
simpan('apps/web/public/logo.png', r512.data);
simpan('apps/web/public/logo-192.png', (await bikin(192, false)).data);
simpan('apps/web/app/apple-icon.png', (await bikin(180, true)).data);

// --------------------------------------------------------------- kartu OG
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:1200px;height:630px;overflow:hidden;background:#050c17;
       font-family:'Segoe UI',system-ui,-apple-system,sans-serif;color:#fff}
  .g{position:absolute;inset:0;background:
     radial-gradient(900px 500px at 18% -12%,rgba(0,92,170,.62),transparent 62%),
     radial-gradient(700px 460px at 92% 118%,rgba(0,150,255,.30),transparent 60%),
     linear-gradient(180deg,rgba(5,12,23,.2),#050c17)}
  .w{position:relative;display:flex;align-items:center;gap:64px;height:100%;padding:0 84px}
  .l{width:250px;height:250px;border-radius:50%;overflow:hidden;flex:none;
     box-shadow:0 40px 90px -30px rgba(55,160,255,.85),0 0 0 1px rgba(255,255,255,.14)}
  .l img{width:100%;height:100%;display:block}
  h1{font-size:96px;line-height:1;letter-spacing:-.045em;font-weight:700}
  p{margin-top:22px;font-size:33px;line-height:1.32;color:rgba(255,255,255,.66);max-width:640px}
  .u{margin-top:34px;display:inline-flex;align-items:center;gap:10px;font-size:22px;
     color:#8fd0ff;border:1px solid rgba(143,208,255,.32);border-radius:999px;padding:10px 20px}
  .d{width:9px;height:9px;border-radius:50%;background:#37a0ff}
</style></head><body>
  <div class="g"></div>
  <div class="w">
    <div class="l"><img src="http://127.0.0.1:${PORT}/apps/web/public/logo.png"></div>
    <div>
      <h1>Seleksiin</h1>
      <p>Screening CV otomatis untuk tim HRD — hasil per CV, bertahap, bisa diaudit.</p>
      <div class="u"><span class="d"></span>seleksi.buatincv.ai.id</div>
    </div>
  </div>
</body></html>`;

// Halaman OG ditulis sebagai berkas di dalam ROOT dan dibuka lewat server yang
// sama; halaman data: tidak bisa memuat gambar http dengan andal.
const halamanOg = resolve(ROOT, '.__og.html');
writeFileSync(halamanOg, html);

await cmd('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/.__og.html` });
await tidur(1800);
console.log('logo termuat di halaman OG:', await evalJs(() => {
  const im = document.images[0];
  return { selesai: im?.complete, lebar: im?.naturalWidth };
}));
const shot = await cmd('Page.captureScreenshot', {
  format: 'png',
  clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 },
});
writeFileSync(resolve(ROOT, 'apps/web/public/og.png'), Buffer.from(shot.data, 'base64'));
rmSync(halamanOg, { force: true });

for (const f of ['apps/web/app/icon.png', 'apps/web/app/apple-icon.png', 'apps/web/public/logo.png', 'apps/web/public/logo-192.png', 'apps/web/public/og.png']) {
  const b = readFileSync(resolve(ROOT, f));
  console.log(`${f.padEnd(34)} ${(b.length / 1024).toFixed(1)} KB`);
}

sock.close();
chrome.kill();
server.close();