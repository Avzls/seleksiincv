import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Kebijakan Privasi — Seleksiin',
  description:
    'Kebijakan privasi Seleksiin: data apa yang diproses, untuk apa, berapa lama disimpan, dan bagaimana memintanya dihapus.',
};

export default function PrivacyPage() {
  return (
    <article>
      <h1>Kebijakan Privasi</h1>
      <p className="legal-tgl">Terakhir diperbarui: 11 November 2026</p>

      <h2>Data yang kami proses</h2>
      <ul>
        <li>CV yang Anda unggah (berkas PDF/gambar) dan hasil ekstraksi terstrukturnya.</li>
        <li>Data akun: nama, email, dan sesi login.</li>
        <li>Catatan teknis mutlak diperlukan untuk keamanan dan penagihan pemakaian AI.</li>
      </ul>

      <h2>Untuk apa datanya</h2>
      <p>
        Semata-mata untuk proses seleksi lowongan yang Anda buat: membaca CV,
        menghitung kecocokan kriteria yang Anda tetapkan, dan menampilkannya ke
        tim rekrutmen Anda. Kami tidak menjual data Anda dan tidak memakainya
        untuk iklan.
      </p>

      <h2>Pemrosesan otomatis</h2>
      <p>
        Pembacaan CV memakai model AI pihak ketiga. Sebelum dikirim, kontak
        pribadi seperti email dan nomor telepon di dalam CV <strong>disensor
        otomatis</strong> dan tidak ikut terkirim. Hasil ekstraksi ditampilkan
        beserta kutipan sumbernya supaya setiap keputusan bisa diperiksa manusia.
      </p>

      <h2>Penyimpanan dan retensi</h2>
      <p>
        Data disimpan di server kriptografi standar dan hanya bisa dilihat oleh
        akun pemilik lowongan terkait. Anda dapat menghapus lowongan beserta
        seluruh CV-nya kapan saja dari dashboard; file sementara hasil
        pemrosesan dihapus otomatis setelah diproses.
      </p>

      <h2>Hak Anda</h2>
      <p>
        Permintaan akses, koreksi, atau penghapusan data dapat dikirim ke{' '}
        <a href="mailto:alvinaomi12@gmail.com">alvinaomi12@gmail.com</a> — kami
        tanggapi dalam waktu wajar.
      </p>
    </article>
  );
}
