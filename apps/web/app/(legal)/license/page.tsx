import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Lisensi — Seleksiin',
  description:
    'Status hak cipta kode dan konten Seleksiin serta lisensi pustaka pihak ketiga yang dipakai di dalamnya.',
};

export default function LicensePage() {
  return (
    <article>
      <h1>Lisensi</h1>
      <p className="legal-tgl">Terakhir diperbarui: 11 November 2026</p>

      <h2>Hak cipta aplikasi</h2>
      <p>
        Seluruh kode sumber, desain, dan konten aplikasi Seleksiin adalah milik
        dan dilindungi hak cipta © 2026 <strong>Alvin Malik</strong>. Dilarang
        menyalin, memodifikasi, atau mendistribusikan bagian mana pun dari
        aplikasi ini tanpa izin tertulis dari pemiliknya.
      </p>

      <h2>Pustaka pihak ketiga</h2>
      <p>
        Aplikasi ini dibangun memakai pustaka sumber terbuka — antara lain
        Next.js, React, TypeScript, Express, PostgreSQL, dan pustaka pendukung
        lainnya. Pustaka tersebut tetap tunduk pada lisensinya masing-masing
        (umumnya MIT atau setara) dan tidak diubah keadaannya oleh halaman ini.
      </p>

      <h2>Merek dagang</h2>
      <p>
        Nama produk, layanan, dan merek lain yang disebut di dalam situs ini
        milik pemiliknya masing-masing.
      </p>

      <h2>Meminta izin</h2>
      <p>
        Pertanyaan soal penggunaan kode atau konten Seleksiin dapat ditujukan ke{' '}
        <a href="mailto:alvinaomi12@gmail.com">alvinaomi12@gmail.com</a>.
      </p>
    </article>
  );
}
