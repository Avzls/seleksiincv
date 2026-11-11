import Link from 'next/link';
import { Compass } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-8 text-center shadow-float">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary">
          <Compass className="size-7" />
        </span>
        <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
          404
        </p>
        <h1 className="mt-2 text-xl font-semibold tracking-tight text-ink">
          Halaman tidak ditemukan
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Alamat yang dibuka tidak ada, atau lowongan yang dicari sudah dihapus.
        </p>
        <Link
          href="/dashboard"
          className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-medium text-white shadow-card transition-colors hover:bg-primary-hover"
        >
          Kembali ke dashboard
        </Link>
      </div>
    </main>
  );
}