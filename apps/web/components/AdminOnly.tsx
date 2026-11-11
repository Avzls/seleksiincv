'use client';

import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { Card } from './ui';
import { ApiError } from '@/lib/api';

/** API menolak karena akun ini bukan admin (bukan karena sesi habis). */
export function isDenied(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403;
}

/**
 * Kartu pengganti isi halaman admin untuk akun HRD.
 *
 * Tanpa kartu ini, permintaan yang ditolak API membuat halaman tampil seolah
 * datanya kosong ("Belum ada lowongan") padahal sebenarnya akun tidak berhak.
 */
export function AdminOnly() {
  return (
    <Card className="px-6 py-12 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-warning-soft text-warning">
        <ShieldAlert className="size-6" />
      </span>
      <h2 className="mt-4 text-base font-semibold tracking-tight text-ink">
        Halaman khusus Admin
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">
        Akun Anda hanya punya akses HRD. Hubungi admin lain bila Anda perlu membuka
        halaman ini.
      </p>
      <Link
        href="/dashboard"
        className="mt-5 inline-flex h-10 items-center rounded-xl border border-line bg-white px-4 text-sm font-medium text-ink shadow-card transition-colors hover:bg-surface"
      >
        Kembali ke dashboard
      </Link>
    </Card>
  );
}