'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Home, LogOut, ShieldCheck, UserRound, X } from 'lucide-react';
import type { Me } from '@/lib/types';
import { cx } from './ui';

/**
 * Navigasi bawah khusus layar sempit.
 *
 * Di ponsel menu pindah ke bilah bawah yang mengambang (bukan sidebar dan bukan
 * bilah atas yang sempit), karena itu area paling mudah dijangkau ibu jari.
 * Di layar lebar bilah ini disembunyikan dan navigasi kembali memakai header.
 *
 * Identitas pengguna turun ke tab "Akun": dari sana keluar dari sesi, supaya
 * tombol keluar tidak perlu menempel di header yang sudah sempit.
 */
export function BottomNav({
  me,
  isAdmin,
  onLogout,
}: {
  me: Me | null;
  isAdmin: boolean;
  onLogout: () => Promise<void> | void;
}) {
  const pathname = usePathname();
  const [akun, setAkun] = useState(false);
  const [keluar, setKeluar] = useState(false);

  useEffect(() => {
    setAkun(false);
  }, [pathname]);

  // Laci akun mengunci gulir latar supaya terasa seperti panel, bukan halaman.
  useEffect(() => {
    if (!akun) return;
    const sebelum = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = sebelum;
    };
  }, [akun]);

  useEffect(() => {
    if (!akun) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAkun(false);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [akun]);

  const diBeranda = pathname === '/dashboard' || pathname.startsWith('/jobs');
  const diAdmin = pathname.startsWith('/admin');

  return (
    <>
      <nav
        aria-label="Navigasi utama"
        className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden"
      >
        {/* Peredam di belakang bilah: konten yang tergulir tidak mengganggu bacaan. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-surface via-surface/70 to-transparent"
        />
        <div className="relative flex w-full max-w-sm items-stretch gap-1 rounded-2xl border border-line/80 bg-white/90 p-1.5 shadow-float backdrop-blur-xl">
          <Item
            href="/dashboard"
            active={diBeranda}
            icon={<Home className="size-[19px]" strokeWidth={diBeranda ? 2.4 : 2} />}
            label="Beranda"
          />
          {isAdmin ? (
            <Item
              href="/admin"
              active={diAdmin}
              icon={<ShieldCheck className="size-[19px]" strokeWidth={diAdmin ? 2.4 : 2} />}
              label="Admin"
            />
          ) : null}
          <button
            type="button"
            onClick={() => setAkun(true)}
            className={cx(
              'flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-2 text-[10.5px] font-medium transition-all duration-200 active:scale-[0.96]',
              akun ? 'bg-primary-soft text-primary' : 'text-muted hover:text-ink',
            )}
            aria-haspopup="dialog"
            aria-expanded={akun}
          >
            {me ? (
              <span
                className={cx(
                  'flex size-[19px] items-center justify-center rounded-full text-[10px] font-semibold transition-colors',
                  akun ? 'bg-primary text-white' : 'bg-primary-soft text-primary',
                )}
              >
                {me.name.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <UserRound className="size-[19px]" />
            )}
            Akun
          </button>
        </div>
      </nav>

      {akun ? (
        <div
          className="fixed inset-0 z-50 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Akun"
        >
          <button
            type="button"
            aria-label="Tutup"
            onClick={() => setAkun(false)}
            className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
          />
          <div className="sheet-up absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line bg-white px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 shadow-float">
            <span className="mx-auto mb-4 block h-1.5 w-10 rounded-full bg-line" aria-hidden />

            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-base font-semibold text-primary">
                {(me?.name ?? '?').slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold tracking-tight text-ink">
                  {me?.name ?? 'Tanpa nama'}
                </p>
                <p className="truncate text-xs text-muted">{me?.email ?? '—'}</p>
              </div>
              <button
                type="button"
                onClick={() => setAkun(false)}
                aria-label="Tutup panel akun"
                className="-mr-1 rounded-lg p-2 text-muted transition-colors hover:bg-surface hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-surface/70 px-3.5 py-2.5">
              <ShieldCheck className="size-4 shrink-0 text-primary" />
              <p className="text-xs leading-relaxed text-muted">
                Masuk sebagai{' '}
                <span className="font-medium text-ink">{isAdmin ? 'Admin' : 'HRD'}</span>. Peran
                diatur admin lewat menu User.
              </p>
            </div>

            <button
              type="button"
              disabled={keluar}
              onClick={async () => {
                setKeluar(true);
                await onLogout();
              }}
              className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-danger/25 bg-danger-soft text-sm font-medium text-danger transition-colors hover:bg-danger/10 disabled:opacity-60"
            >
              <LogOut className="size-4" />
              {keluar ? 'Mengeluarkan...' : 'Keluar'}
            </button>
            <p className="mt-3 text-center text-[11px] leading-relaxed text-muted">
              CV dan data kandidat hanya untuk keperluan rekrutmen di instansi Anda.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Item({
  href,
  active,
  icon,
  label,
}: {
  href: string;
  active: boolean;
  icon: ReactNode;
  label: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'group relative flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-2 text-[10.5px] font-medium transition-all duration-200 active:scale-[0.96]',
        active ? 'bg-primary-soft text-primary' : 'text-muted hover:text-ink',
      )}
    >
      {icon}
      {label}
    </Link>
  );
}