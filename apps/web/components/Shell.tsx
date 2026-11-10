'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { api } from '@/lib/api';
import type { Health, Me } from '@/lib/types';
import { BottomNav } from './BottomNav';
import { cx } from './ui';

/**
 * Ingatan singkat profil pengguna. Shell dipasang ulang setiap kali berpindah
 * halaman; tanpa cadangan ini navigasi berkedip — peran hilang sesaat sehingga
 * tab Admin sempat lenyap dari bilah bawah.
 */
let meTersimpan: Me | null = null;

export function Shell({
  children,
  max = 1240,
}: {
  children: ReactNode;
  max?: number;
}) {
  const [me, setMe] = useState<Me | null>(meTersimpan);
  const [health, setHealth] = useState<Health | null>(null);
  const [cekSelesai, setCekSelesai] = useState(meTersimpan !== null);
  const [busy, setBusy] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    let alive = true;
    api<Me>('/me')
      .then((m) => {
        meTersimpan = m;
        if (alive) setMe(m);
      })
      .catch(() => {
        meTersimpan = null;
        if (alive) setMe(null);
      })
      .finally(() => alive && setCekSelesai(true));
    api<Health>('/health')
      .then((h) => alive && setHealth(h))
      .catch(() => alive && setHealth(null));
    return () => {
      alive = false;
    };
  }, [pathname]);

  /**
   * Tanpa sesi dan server terjangkau -> halaman masuk. Pengalihan menunggu /me
   * selesai supaya pengguna tidak terlempar saat permintaan masih berjalan.
   * Bila server tidak terjangkau (health null) kartu di bawah yang tampil,
   * bukan pengalihan: halaman /login juga tidak akan bisa dipakai.
   */
  useEffect(() => {
    if (!cekSelesai || me !== null) return;
    if (pathname === '/login') return;
    if (health === null) return;
    window.location.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [cekSelesai, health, me, pathname]);

  const isAdmin = me?.role === 'admin';

  // Sesi tidak terbentuk: jangan tampilkan kerangka yang error di mana-mana.
  if (cekSelesai && !me) {
    const serverMati = health === null;
    return (
      <div className="flex min-h-dvh items-center justify-center bg-surface px-4">
        <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-8 text-center shadow-card">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
            <ShieldCheck className="size-6" />
          </span>
          <h1 className="mt-4 text-lg font-semibold tracking-tight text-ink">
            {serverMati ? 'Tidak dapat terhubung' : 'Sesi Anda sudah berakhir'}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            {serverMati
              ? 'Server belum bisa dihubungi. Periksa koneksi internet Anda, lalu muat ulang halaman.'
              : 'Demi keamanan data kandidat, silakan masuk kembali untuk melanjutkan.'}
          </p>
          {serverMati ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-medium text-white shadow-card transition-colors hover:bg-primary-hover"
            >
              Muat ulang
            </button>
          ) : (
            <a
              href={`/login?next=${encodeURIComponent(pathname)}`}
              className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-medium text-white shadow-card transition-colors hover:bg-primary-hover"
            >
              Masuk
            </a>
          )}
        </div>
      </div>
    );
  }

  async function logout() {
    setBusy(true);
    meTersimpan = null;
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      // Selalu ke halaman masuk: dengan Google, memuat ulang dashboard hanya
      // akan memantulkan pengguna kembali ke sini.
      window.location.href = '/login';
    }
  }

  return (
    <div className="min-h-dvh bg-surface">
      <header className="sticky top-0 z-40 border-b border-line bg-white/90 backdrop-blur-md">
        <div
          className="mx-auto flex h-14 w-full items-center gap-4 px-4 sm:px-6 md:h-16"
          style={{ maxWidth: max }}
        >
          <Link href="/" className="flex items-center gap-2 md:gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-white shadow-sm md:size-9">
              <Check className="size-[18px] md:size-5" strokeWidth={3} />
            </span>
            <span className="text-[17px] font-semibold tracking-tight text-ink md:text-lg">
              Seleksiin
            </span>
          </Link>

          <nav className="ml-6 hidden items-center gap-1 md:flex">
            <NavLink href="/" active={pathname === '/'} icon={<LayoutDashboard className="size-4" />}>
              Lowongan
            </NavLink>
            {isAdmin ? (
              <NavLink
                href="/admin"
                active={pathname.startsWith('/admin')}
                icon={<ShieldCheck className="size-4" />}
              >
                Admin
              </NavLink>
            ) : null}
          </nav>

          <div className="ml-auto hidden items-center gap-3 md:flex">
            {me ? (
              <div className="hidden items-center gap-2 text-right md:flex">
                <div>
                  <p className="text-sm font-medium leading-tight text-ink">{me.name}</p>
                  <p className="text-xs leading-tight text-muted">
                    {isAdmin ? 'Admin' : 'HRD'}
                  </p>
                </div>
                <span className="flex size-9 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary">
                  {me.name.slice(0, 1).toUpperCase()}
                </span>
              </div>
            ) : null}
            <span className="hidden h-7 w-px bg-line md:block" aria-hidden />
            <button
              type="button"
              onClick={logout}
              disabled={busy}
              className="rounded-lg p-2.5 text-muted transition-colors hover:bg-surface hover:text-danger disabled:opacity-50"
              aria-label="Keluar"
              title="Keluar"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </header>

      <main
        className="mx-auto w-full px-4 pb-28 pt-6 sm:px-6 md:pb-10 md:pt-8"
        style={{ maxWidth: max }}
      >
        <div className="page-in">{children}</div>
      </main>

      <BottomNav me={me} isAdmin={isAdmin} onLogout={logout} />
    </div>
  );
}

function NavLink({
  href,
  active,
  icon,
  children,
}: {
  href: string;
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cx(
        'inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
        active ? 'bg-primary-soft text-primary' : 'text-muted hover:bg-surface hover:text-ink',
      )}
      aria-current={active ? 'page' : undefined}
    >
      {icon}
      {children}
    </Link>
  );
}
