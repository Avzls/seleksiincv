'use client';

import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Batas galat tingkat aplikasi.
 *
 * Kegagalan sesaat — API sedang hidup ulang, sambungan SSE terputus di tengah
 * potongan data, atau satu halaman gagal dirender — tidak boleh meninggalkan
 * pengguna di layar kosong. Halaman ini menggantikan overlay galat Next dengan
 * penjelasan singkat dan dua jalan keluar: coba render ulang, atau kembali ke
 * dashboard.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Tetap tampilkan di konsol supaya bisa dilacak; tidak ditampilkan ke layar
    // karena pesan internal (mis. "Unexpected end of JSON input") tidak berarti
    // apa pun bagi HRD.
    console.error('[web] galat halaman:', error);
  }, [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-8 text-center shadow-float">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-danger-soft text-danger">
          <AlertTriangle className="size-7" />
        </span>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-ink">
          Halaman gagal dimuat
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Ini biasanya sesaat — server sedang memuat ulang atau sambungan ke API
          terputus. Coba lagi; data Anda tidak hilang.
        </p>

        {error.digest ? (
          <p className="mt-4 rounded-lg bg-surface px-3 py-2 text-xs leading-relaxed text-muted">
            Bila masalah berlanjut, hubungi admin dan sebutkan waktu kejadiannya.
          </p>
        ) : null}

        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-medium text-white shadow-card transition-colors hover:bg-primary-hover"
        >
          Coba lagi
        </button>
        <a
          href="/dashboard"
          className="mt-2 inline-flex h-11 w-full items-center justify-center rounded-xl border border-line bg-white text-sm font-medium text-ink shadow-card transition-colors hover:bg-surface"
        >
          Kembali ke dashboard
        </a>
      </div>
    </main>
  );
}