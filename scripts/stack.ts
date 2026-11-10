/**
 * Jalankan seluruh stack Seleksiin TANPA jendela konsol.
 *
 *   pnpm stack:up      -> nyalakan pg, api, worker, web
 *   pnpm stack:down    -> matikan semuanya
 *   pnpm stack:status  -> lihat keadaan
 *
 * Kenapa pakai node langsung (bukan pnpm/cnpm):
 *   Di Windows, memanggil `pnpm start:api` membuat rantai
 *   pnpm.cmd -> cmd.exe -> node -> tsx. Setiap mata rantainya
 *   membawa judul konsol sendiri, jadi `windowsHide` dan `detached`
 *   tetap memunculkan jendela CMD. Dengan men-spawn `node` secara
 *   langsung dan menyetel windowsHide:true, tidak ada satu pun
 *   jendela yang dibuka.
 *
 * Log: .stack/<nama>.log   PID: .stack/<nama>.pid
 */
import { spawn, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, '.stack');
const IS_WIN = process.platform === 'win32';

type Svc = {
  name: string;
  /** argv lengkap untuk node; dijalankan tanpa shell. */
  args: string[];
  wait: number;
};

/** Resolver ke binary node_modules agar tidak butuh pnpm/tsx di PATH. */
const NM = path.join(ROOT, 'node_modules', '.bin');

function bin(name: string): string {
  return IS_WIN ? path.join(NM, `${name}.cmd`) : path.join(NM, name);
}

/**
 * tsx punya shim .cmd yang lagi-lagi memanggil cmd.exe. Jadi kita
 * menunjuk langsung ke cli.mjs milik paket tsx.
 */
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const NEXT_CLI = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');

const SERVICES: Svc[] = [
  { name: 'pg', args: [path.join(ROOT, 'scripts', 'pg-start.ts')], wait: 7000 },
  { name: 'api', args: [path.join(ROOT, 'apps', 'api', 'src', 'main.ts')], wait: 5000 },
  { name: 'worker', args: [path.join(ROOT, 'apps', 'api', 'src', 'worker.ts')], wait: 3000 },
  { name: 'web', args: ['dev', path.join(ROOT, 'apps', 'web'), '-p', '3000'], wait: 9000 },
];

/** pg-start.ts & worker/main.ts dijalankan via tsx; web via next. */
function argvFor(svc: Svc): string[] {
  const first = svc.args[0] ?? '';
  if (first.endsWith('.ts')) {
    return [TSX_CLI, ...svc.args];
  }
  return [NEXT_CLI, ...svc.args];
}

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

const pidPath = (name: string) => path.join(DIR, `${name}.pid`);
const logPath = (name: string) => path.join(DIR, `${name}.log`);

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid(name: string): number | null {
  const f = pidPath(name);
  if (!existsSync(f)) return null;
  const pid = Number(readFileSync(f, 'utf8').trim());
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

function killTree(pid: number) {
  if (IS_WIN) {
    // spawn taskkill tanpa shell -> tidak ada jendela
    spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      detached: true,
    }).unref();
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* sudah mati */
      }
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function start(svc: Svc) {
  ensureDir();
  const old = readPid(svc.name);
  if (old && alive(old)) return { skipped: true, pid: old };

  // PG_LOG bisa dipakai untuk melihat log postgres; default ke .stack/pg.log
  const fd = openSync(logPath(svc.name), 'a');
  const child = spawn(process.execPath, argvFor(svc), {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    shell: false,
    env: { ...process.env, NO_COLOR: '1', TZ: process.env.TZ ?? 'Asia/Jakarta' },
  });
  child.unref();
  if (child.pid) writeFileSync(pidPath(svc.name), String(child.pid), 'utf8');
  return { skipped: false, pid: child.pid ?? 0 };
}

function stop(name: string) {
  const pid = readPid(name);
  if (!pid) return false;
  if (alive(pid)) killTree(pid);
  try {
    rmSync(pidPath(name));
  } catch {
    /* abaikan */
  }
  return true;
}

function size(name: string) {
  const f = logPath(name);
  return existsSync(f) ? statSync(f).size : 0;
}

async function up() {
  ensureDir();
  const only = process.argv[3];
  for (const svc of SERVICES) {
    if (only && svc.name !== only) continue;
    const r = start(svc);
    console.log(
      `  ${r.skipped ? 'sudah jalan' : 'dinyalakan '} ${svc.name.padEnd(7)} pid=${r.pid}`,
    );
    if (!r.skipped) await sleep(svc.wait);
  }
  console.log(`  log: ${DIR}`);
}

function down() {
  for (const name of ['web', 'worker', 'api', 'pg']) {
    console.log(`  ${stop(name) ? 'dimatikan  ' : 'tidak jalan'} ${name}`);
  }
}

function status() {
  // pg: script pg-start.ts selesai lebih dulu (pg_ctl mem-return), jadi PID
  // script bukan penanda hidup. Yang benar-benar dicek adalah proses postgres.
  const pgUp = (() => {
    try {
      const out = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq postgres.exe', '/NH'], {
        windowsHide: true,
        encoding: 'utf8',
      });
      return /postgres\.exe/i.test(out);
    } catch {
      return false;
    }
  })();
  console.log(`  ${'pg'.padEnd(7)} ${(pgUp ? 'HIDUP' : 'mati').padEnd(6)} pid=-  log=${size('pg')}B`);

  for (const svc of SERVICES) {
    if (svc.name === 'pg') continue;
    const pid = readPid(svc.name);
    const state = pid && alive(pid) ? 'HIDUP' : 'mati';
    console.log(`  ${svc.name.padEnd(7)} ${state.padEnd(6)} pid=${pid ?? '-'}  log=${size(svc.name)}B`);
  }
}

export { SERVICES, DIR as STACK_DIR, logPath };

const isMain = process.argv[1] && path.resolve(process.argv[1]).startsWith(ROOT);
if (isMain) {
  const action = process.argv[2] ?? 'status';
  if (action === 'up') await up();
  else if (action === 'down') down();
  else if (action === 'status') status();
  else {
    console.error('pakai: stack.ts up|down|status');
    process.exitCode = 1;
  }
}