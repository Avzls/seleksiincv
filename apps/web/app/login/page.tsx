'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';

/**
 * Halaman masuk produksi: satu-satunya pintu masuk aplikasi lewat Google.
 *
 * Alur memakai redirect authorization-code (bukan popup + ID token) supaya
 * tidak butuh skrip Google di sisi klien dan aman di domain publik.
 *
 * API tidak pernah mengirim pesan mentah dari Google ("invalid_grant",
 * "redirect_uri_mismatch"). Ia mengirim KODE; peta di bawah ini yang
 * menerjemahkannya menjadi kalimat untuk pengguna.
 */
const PESAN_GALAT: Record<string, { judul: string; isi: string }> = {
  belum_diatur: {
    judul: 'Masuk dengan Google belum aktif',
    isi: 'Pengaturan login Google di server ini belum lengkap. Hubungi admin agar akses dibuka.',
  },
  dibatalkan: {
    judul: 'Masuk dibatalkan',
    isi: 'Jendela Google ditutup sebelum proses selesai. Anda bisa mencoba lagi kapan saja.',
  },
  kedaluwarsa: {
    judul: 'Waktu masuk habis',
    isi: 'Halaman masuk terlalu lama terbuka. Silakan coba sekali lagi.',
  },
  nonaktif: {
    judul: 'Akun dinonaktifkan',
    isi: 'Akun Anda sedang tidak aktif. Hubungi admin untuk mengaktifkan kembali.',
  },
  email_tidak_terverifikasi: {
    judul: 'Email belum terverifikasi',
    isi: 'Google belum memverifikasi email akun ini. Masuk dengan akun Google kantor Anda.',
  },
  gagal: {
    judul: 'Masuk belum berhasil',
    isi: 'Kami tidak bisa menyelesaikan proses masuk. Coba lagi beberapa saat lagi; bila masih gagal, hubungi admin.',
  },
};

const NILAI = [
  'Baca ratusan CV sekaligus, bukan satu per satu.',
  'Setiap keputusan membawa bukti kutipan dari CV.',
  'Riwayat review dan audit lengkap untuk setiap perubahan.',
];

function GoogleMark({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.58v2.98h3.86c2.26-2.09 3.56-5.17 3.56-8.8Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-2.98c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.27 14.31a7.2 7.2 0 0 1 0-4.62V6.6H1.29a11.99 11.99 0 0 0 0 10.8l3.98-3.09Z" />
      <path fill="#EA4335" d="M12 4.73c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.29 6.6l3.98 3.09C6.22 6.84 8.87 4.73 12 4.73Z" />
    </svg>
  );
}

function LoginCard() {
  const router = useRouter();
  const params = useSearchParams();
  const [cek, setCek] = useState(true);
  const [lanjut, setLanjut] = useState(false);

  const kode = params.get('error');
  const galat = kode ? (PESAN_GALAT[kode] ?? PESAN_GALAT.gagal) : null;

  // Hanya izinkan tujuan internal; "//evil.com" diperlakukan sebagai "/".
  const mentah = params.get('next') ?? '/';
  const next = mentah.startsWith('/') && !mentah.startsWith('//') ? mentah : '/';

  useEffect(() => {
    let alive = true;
    // Sudah punya sesi (mis. membuka /login dari tautan lama) -> langsung masuk.
    fetch('/api/v1/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (alive && me) router.replace(next);
        else if (alive) setCek(false);
      })
      .catch(() => alive && setCek(false));
    return () => {
      alive = false;
    };
  }, [router, next]);

  function masuk() {
    setLanjut(true);
    // Sampaikan origin yang terlihat di peramban: API berada di balik proxy dan
    // tidak bisa menebaknya dari header Host.
    const origin = window.location.origin;
    window.location.href =
      `/api/v1/auth/google?origin=${encodeURIComponent(origin)}&next=${encodeURIComponent(next)}`;
  }

  const sibuk = cek || lanjut;

  return (
    <>
      {/* Panel merek: hanya tampil di layar lebar, isinya ringkasan nilai produk. */}
      <aside className="relative hidden overflow-hidden bg-primary px-12 py-14 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_100%_at_0%_0%,#0a3d70_0%,#005caa_45%,#0f1b2d_100%)]"
        />
        <div className="relative">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/25">
              <Check className="size-5" strokeWidth={3} />
            </span>
            <span className="text-lg font-semibold tracking-tight">Seleksiin</span>
          </div>
          <h2 className="mt-16 max-w-sm text-[28px] font-semibold leading-tight tracking-tight">
            Screening CV otomatis untuk tim HRD.
          </h2>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-white/70">
            Unggah sekumpulan CV, biarkan sistem membaca dan menilai, lalu ambil
            keputusan akhir dengan bukti yang bisa diperiksa.
          </p>
          <ul className="mt-8 space-y-3">
            {NILAI.map((t) => (
              <li key={t} className="flex items-start gap-2.5 text-sm leading-relaxed text-white/85">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-white/70" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-xs text-white/60">
          <ShieldCheck className="size-4 shrink-0" />
          CV hanya berada di folder sementara dan dihapus setelah dibaca.
        </p>
      </aside>

      <div className="flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-white shadow-card">
              <Check className="size-5" strokeWidth={3} />
            </span>
            <span className="text-xl font-semibold tracking-tight text-ink">Seleksiin</span>
          </div>

          <h1 className="mt-8 text-2xl font-semibold tracking-tight text-ink lg:mt-0">
            Masuk ke akun Anda
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Masuk dengan akun Google Anda. Belum pernah masuk? Akun langsung
            dibuat otomatis dengan akses HRD. Tidak perlu kata sandi baru.
          </p>

          {galat ? (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <div className="text-sm text-danger">
                <p className="font-medium">{galat.judul}</p>
                <p className="mt-0.5 leading-relaxed text-danger/90">{galat.isi}</p>
              </div>
            </div>
          ) : null}

          <button
            type="button"
            onClick={masuk}
            disabled={sibuk}
            className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-line bg-white text-sm font-medium text-ink shadow-card transition-colors hover:border-muted/40 hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sibuk ? <Loader2 className="size-4 animate-spin" /> : <GoogleMark className="size-[18px]" />}
            {cek ? 'Memeriksa sesi…' : lanjut ? 'Mengalihkan ke Google…' : 'Masuk dengan Google'}
          </button>

          <p className="mt-5 text-xs leading-relaxed text-muted">
            Dengan masuk, Anda menyetujui pemrosesan data CV kandidat sesuai
            kebijakan privasi perusahaan. Data disimpan terbatas dan dihapus
            otomatis setelah masa retensi.
          </p>

          <div className="mt-6 border-t border-line pt-5">
            <p className="text-xs leading-relaxed text-muted">
              Akun baru otomatis mendapat akses HRD. Butuh akses admin (kelola
              user, lowongan, audit)? Hubungi admin untuk dinaikkan perannya.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

// useSearchParams() wajib dibungkus Suspense agar halaman bisa diprerender.
export default function LoginPage() {
  return (
    <main className="min-h-dvh bg-surface">
      <div className="mx-auto grid min-h-dvh w-full max-w-6xl lg:grid-cols-2">
        <Suspense
          fallback={
            <div className="flex min-h-dvh items-center justify-center lg:col-span-2">
              <Loader2 className="size-5 animate-spin text-muted" />
            </div>
          }
        >
          <LoginCard />
        </Suspense>
      </div>
    </main>
  );
}