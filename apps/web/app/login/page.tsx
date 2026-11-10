'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import LoginScene from '../../components/LoginScene';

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

function GoogleMark({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.58v2.98h3.86c2.26-2.09 3.56-5.17 3.56-8.8Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-2.98c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.27 14.31a7.2 7.2 0 0 1 0-4.62V6.6H1.29a11.99 11.99 0 0 0 0 10.8l3.98-3.09Z" />
      <path fill="#EA4335" d="M12 4.73c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.29 6.6l3.98 3.09C6.22 6.84 8.87 4.73 12 4.73Z" />
    </svg>
  );
}

/** Lambang merek: kotak biru dengan tanda centang, dipakai di kartu dan kerangka. */
function Lambang({ className = 'size-14' }: { className?: string }) {
  return (
    <span
      className={`relative flex items-center justify-center rounded-2xl bg-gradient-to-br from-[#37a0ff] via-[#0a74d0] to-[#004d8f] shadow-[0_20px_50px_-14px_rgba(55,160,255,0.85)] ring-1 ring-white/25 ${className}`}
    >
      <Check className="size-1/2 text-white" strokeWidth={3} />
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-b from-white/35 to-transparent opacity-60" />
    </span>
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
    <div className="relative z-10 w-full max-w-[23rem]">
      <div className="rise flex flex-col items-center text-center">
        <Lambang className="size-16" />
        <h1 className="mt-6 text-[30px] font-semibold leading-none tracking-tight text-white drop-shadow-[0_2px_20px_rgba(0,0,0,0.6)]">
          Seleksiin
        </h1>
        <p className="mt-2.5 text-sm text-white/60">Screening CV otomatis untuk tim HRD</p>
      </div>

      <div className="mt-8 rounded-3xl border border-white/10 bg-white/[0.045] p-6 shadow-[0_40px_120px_-45px_rgba(0,0,0,0.95)] backdrop-blur-xl">
        {galat ? (
          <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-[#ff7a6b]/30 bg-[#ff7a6b]/10 px-3.5 py-3 text-left">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#ff9d92]" />
            <div className="text-sm">
              <p className="font-medium text-[#ffc4bc]">{galat.judul}</p>
              <p className="mt-0.5 leading-relaxed text-[#ffd9d3]/80">{galat.isi}</p>
            </div>
          </div>
        ) : null}

        <button
          type="button"
          onClick={masuk}
          disabled={sibuk}
          className="group relative inline-flex h-14 w-full items-center justify-center gap-3 overflow-hidden rounded-2xl bg-white text-[15px] font-semibold text-[#0f1b2d] shadow-[0_24px_60px_-22px_rgba(0,0,0,0.9)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_0_0_1px_rgba(255,255,255,0.85),0_28px_70px_-20px_rgba(55,160,255,0.95)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37a0ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#050c17] active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {/* Kilau yang menyapu tombol saat disorot — satu-satunya hiasan tambahan. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 -left-full w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-[#37a0ff]/25 to-transparent transition-transform duration-700 group-hover:translate-x-[320%]"
          />
          {sibuk ? (
            <Loader2 className="size-5 animate-spin text-[#0f1b2d]" />
          ) : (
            <GoogleMark className="size-5" />
          )}
          <span>{cek ? 'Memeriksa sesi...' : lanjut ? 'Mengalihkan ke Google...' : 'Masuk dengan Google'}</span>
        </button>
      </div>
    </div>
  );
}

/** Kerangka saat useSearchParams() masih menunggu: kartu yang sama, tanpa tombol aktif. */
function Kerangka() {
  return (
    <div className="relative z-10 flex w-full max-w-[23rem] flex-col items-center">
      <Lambang className="size-16" />
      <h1 className="mt-6 text-[30px] font-semibold leading-none tracking-tight text-white">Seleksiin</h1>
      <div className="mt-8 flex h-[124px] w-full items-center justify-center rounded-3xl border border-white/10 bg-white/[0.045] backdrop-blur-xl">
        <Loader2 className="size-5 animate-spin text-white/70" />
      </div>
    </div>
  );
}

// useSearchParams() wajib dibungkus Suspense agar halaman bisa diprerender.
export default function LoginPage() {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#050c17] px-5 py-12">
      <LoginScene className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Tiga lapisan cahaya: sorot merek di atas, pantulan di bawah, dan bayangan
          gelap di tepi supaya kartu tetap jadi titik terang. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_-15%,rgba(0,92,170,0.55)_0%,rgba(5,12,23,0)_58%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(85%_55%_at_50%_118%,rgba(0,150,255,0.22)_0%,rgba(5,12,23,0)_62%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(5,12,23,0.65)_0%,rgba(5,12,23,0)_30%,rgba(5,12,23,0.55)_100%)]"
      />

      <Suspense fallback={<Kerangka />}>
        <LoginCard />
      </Suspense>
    </main>
  );
}
