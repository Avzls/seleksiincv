/**
 * `next build` menyalin package.json root ke folder standalone. Karena root
 * memakai `"type": "module"` (dibutuhkan oleh skrip tsx/ESM), salinan itu
 * membuat server.js — yang ditulis sebagai CommonJS — dianggap ESM dan gagal
 * di baris pertama dengan "require is not defined in ES module scope".
 *
 * Skrip ini membuang `type` dari package.json hasil salinan supaya folder
 * standalone tetap CommonJS, lalu menyalin aset statis dan folder public ke
 * sebelah server.js (keduanya tidak ikut tersalin oleh Next).
 */
import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const WEB = path.join(ROOT, 'apps', 'web');
const STANDALONE = path.join(WEB, '.next', 'standalone');
const APP_OUT = path.join(STANDALONE, 'apps', 'web');
const PKG = path.join(STANDALONE, 'package.json');

if (!existsSync(path.join(APP_OUT, 'server.js'))) {
  console.error('[standalone] server.js tidak ada — jalankan `pnpm build:web` lebih dulu.');
  process.exit(1);
}

// 1. package.json: buang "type": "module" dan workspace protocol.
const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
delete pkg.type;
delete pkg.scripts;
delete pkg.devDependencies;
pkg.dependencies = {};
pkg.private = true;
writeFileSync(PKG, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.log('[standalone] package.json dibersihkan (tanpa "type": "module")');

// 2. Aset statis Next.
const staticSrc = path.join(WEB, '.next', 'static');
const staticDst = path.join(APP_OUT, '.next', 'static');
if (existsSync(staticSrc)) {
  cpSync(staticSrc, staticDst, { recursive: true, force: true });
  console.log('[standalone] .next/static disalin');
}

// 3. Folder public (kalau ada).
const publicSrc = path.join(WEB, 'public');
if (existsSync(publicSrc)) {
  cpSync(publicSrc, path.join(APP_OUT, 'public'), { recursive: true, force: true });
  console.log('[standalone] public disalin');
}

// 4. .env: server.js memuat dotenv dari cwd-nya sendiri; sediakan salinan
//    supaya PM2 bisa menjalankan folder ini langsung bila diinginkan.
//    Di server yang ada adalah .env.production, bukan .env.
const envSrc = ['.env.production', '.env']
  .map((n) => path.join(ROOT, n))
  .find((p) => existsSync(p));
if (envSrc) {
  copyFileSync(envSrc, path.join(STANDALONE, '.env'));
  console.log(`[standalone] ${path.basename(envSrc)} disalin sebagai .env`);
}

mkdirSync(APP_OUT, { recursive: true });
console.log('[standalone] siap:', path.join(APP_OUT, 'server.js'));
