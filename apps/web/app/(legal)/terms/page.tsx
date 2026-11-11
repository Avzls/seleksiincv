import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Ketentuan Layanan — Seleksiin',
  description:
    'Ketentuan layanan penggunaan Seleksiin: akun, data CV, larangan pemakaian, dan perubahan layanan.',
};

export default function TermsPage() {
  return (
    <article>
      <h1>Ketentuan Layanan</h1>
      <p className="legal-tgl">Terakhir diperbarui: 11 November 2026</p>

      <p>
        Dengan memakai Seleksiin Anda menyetujui ketentuan berikut. Bila tidak
        setuju, mohon berhenti memakai layanan ini.
      </p>

      <h2>1. Akun dan tanggung jawab Anda</h2>
      <ul>
        <li>Jaga kerahasiaan akun Anda; semua tindakan lewat akun Anda dianggap tindakan Anda.</li>
        <li>
          Anda wajib memiliki izin sah atas setiap CV yang diunggah — rutin
          dalam proses rekrutmen, kandidat yang melamar memang mengizinkan
          CV-nya diproses untuk seleksi.
        </li>
      </ul>

      <h2>2. Pemakaian yang dilarang</h2>
      <ul>
        <li>Mengunggah data pribadi tanpa izin pemilik datanya.</li>
        <li>Menggunakan layanan untuk diskriminasi yang melanggar hukum.</li>
        <li>Mencoba mengakses, menguji, atau mengganggu sistem tanpa izin tertulis.</li>
      </ul>

      <h2>3. Keputusan hasil screening</h2>
      <p>
        Hasil screening Seleksiin adalah alat bantu keputusan, bukan keputusan
        akhir. Keputusan penerimaan atau penolakan kandidat tetap tanggung
        jawab HRD dan organisasinya. Status &ldquo;perlu review&rdquo; sengaja
        disediakan supaya keputusan penting selalu diperiksa manusia.
      </p>

      <h2>4. Ketersediaan dan perubahan</h2>
      <p>
        Layanan diberikan &ldquo;sebagaimana adanya&rdquo; tanpa jaminan
        ketersediaan tanpa putus. Kami dapat memperbarui ketentuan ini dari
        waktu ke waktu; versi terbaru selalu ada di halaman ini.
      </p>

      <h2>5. Kontak</h2>
      <p>
        Pertanyaan tentang ketentuan ini:{' '}
        <a href="mailto:alvinaomi12@gmail.com">alvinaomi12@gmail.com</a>.
      </p>
    </article>
  );
}
