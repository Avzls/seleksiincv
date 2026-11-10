import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './env.ts';

/**
 * Menjalankan PostgreSQL 18 embedded TANPA Docker.
 *
 * Dua masalah Windows yang diatasi:
 *  1) autovacuum worker crash 0xC0000142 (STATUS_DLL_INIT_FAILED) -> server
 *     terminate semua koneksi tiap ~2 menit. Solusi: -c autovacuum=off.
 *  2) pg_ctl.exe / Start-Process dengan redirect menggantung shell tool karena
 *     postgres anak mewarisi handle stdout. Solusi: spawn detached + stdio ignore.
 *
 * Cek koneksi memakai client `pg` (pg_isready/psql TIDAK ada di paket ini).
 */
const bin = config.PG_BIN;
const data = config.PG_DATA;
const log = path.join(data, 'server.log');

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

async function isUp(): Promise<boolean> {
  try {
    const { default: pg } = await import('pg');
    const c = new pg.Client({ connectionString: 'postgres://seleksiin@127.0.0.1:5432/postgres', connectionTimeoutMillis: 1500 });
    await c.connect();
    await c.query('select 1');
    await c.end();
    return true;
  } catch { return false; }
}

async function main() {
  if (await isUp()) { console.log('[pg] sudah jalan di 127.0.0.1:5432'); return; }

  if (!fs.existsSync(path.join(data, 'PG_VERSION'))) {
    const initdb = path.join(bin, 'initdb.exe');
    if (!fs.existsSync(initdb)) throw new Error(`initdb tidak ketemu di ${bin}. Jalankan instalasi @embedded-postgres/windows-x64 dulu.`);
    fs.mkdirSync(data, { recursive: true });
    console.log('[pg] initdb ...');
    execFileSync(initdb, ['-D', data, '-U', 'seleksiin', '--auth=trust', '-E', 'UTF8', '--locale=C'], { stdio: 'inherit' });
  }

  const confPath = path.join(data, 'postgresql.conf');
  let conf = fs.readFileSync(confPath, 'utf8');
  const set = (key: string, val: string) => {
    const re = new RegExp(`^#?\\s*${key}\\s*=.*$`, 'm');
    conf = re.test(conf) ? conf.replace(re, `${key} = ${val}`) : `${conf}\n${key} = ${val}\n`;
  };
  set('timezone', "'Asia/Jakarta'");
  set('log_timezone', "'Asia/Jakarta'");
  set('listen_addresses', "'127.0.0.1'");
  set('port', '5432');
  set('autovacuum', 'off');           // <- kunci stabilitas di Windows
  set('max_connections', '60');
  fs.writeFileSync(confPath, conf);

  // Catatan Windows: memanggil postgres.exe langsung membuat SEMUA backend
  // hasil fork mendapat console host sendiri (jendela hitam bertumpuk, satu
  // per koneksi). windowsHide hanya menyembunyikan jendela proses induk,
  // bukan anak-anaknya. pg_ctl start melepas server dari console pemanggil
  // (DETACHED_PROCESS), sehingga tidak ada satu pun jendela yang dibuka.
  const pgctl = path.join(bin, 'pg_ctl.exe');
  set('autovacuum', 'off');
  fs.writeFileSync(confPath, conf);

  if (fs.existsSync(pgctl)) {
    const r = spawnSync(
      pgctl,
      ['start', '-D', data, '-l', log, '-w', '-t', '30', '-o', '-c autovacuum=off -c logging_collector=off'],
      { stdio: 'ignore', windowsHide: true, env: { ...process.env, TZ: 'Asia/Jakarta' } },
    );
    console.log(`[pg] pg_ctl start selesai (exit=${r.status}), autovacuum=off, TZ=Asia/Jakarta`);
  } else {
    // Fallback: tanpa conhost baru pun lebih baik daripada tidak jalan.
    const postgres = path.join(bin, 'postgres.exe');
    const child = spawn(postgres, ['-D', data, '-c', 'autovacuum=off', '-c', 'logging_collector=off'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, TZ: 'Asia/Jakarta' },
    });
    child.unref();
    console.log(`[pg] spawn postgres pid=${child.pid}, autovacuum=off, TZ=Asia/Jakarta`);
  }

  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (await isUp()) {
      console.log('[pg] SIAP di 127.0.0.1:5432');
      // Buat database aplikasi kalau belum ada.
      const { default: pg } = await import('pg');
      const c = new pg.Client({ connectionString: 'postgres://seleksiin@127.0.0.1:5432/postgres' });
      await c.connect();
      const exists = await c.query("select 1 from pg_database where datname='seleksiin'");
      if (exists.rowCount === 0) { await c.query('create database seleksiin'); console.log('[pg] database seleksiin dibuat'); }
      await c.end();
      return;
    }
  }
  const tail = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').slice(-15).join('\n') : '(log kosong)';
  throw new Error(`[pg] gagal start. Log:\n${tail}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
