import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'DMCA — Seleksiin',
  description:
    'Kebijakan DMCA Seleksiin: cara mengajukan pemberitahuan pelanggaran hak cipta dan prosedur tindak lanjutnya.',
};

export default function DmcaPage() {
  return (
    <article>
      <h1>Kebijakan DMCA</h1>
      <p className="legal-tgl">Terakhir diperbarui: 11 November 2026</p>

      <p>
        Seleksiin menghormati hak kekayaan intelektual orang lain dan mengharap
        hal yang sama dari penggunanya. Bila Anda yakin materi yang tersimpan
        atau ditampilkan lewat layanan ini melanggar hak cipta Anda, kirimkan
        pemberitahuan tertulis ke{' '}
        <a href="mailto:alvinaomi12@gmail.com">alvinaomi12@gmail.com</a> dengan
        subjek <strong>&ldquo;DMCA&rdquo;</strong>.
      </p>

      <h2>Isi pemberitahuan</h2>
      <ul>
        <li>Identitas dan kontak Anda (nama, email, nomor yang bisa dihubungi).</li>
        <li>
          Uraian karya yang Anda klaim dilanggar, serta bukti bahwa Anda pemilik
          atau pihak yang disahkan bertindak atas nama pemilik.
        </li>
        <li>
          Tautan atau lokasi materi yang dilanggar di layanan ini, cukup
          spesifik agar bisa kami temukan.
        </li>
        <li>
          Pernyataan iktikad baik bahwa penggunaan itu tidak diizinkan oleh
          pemilik hak, agennya, atau hukum.
        </li>
        <li>
          Pernyataan bahwa informasi di pemberitahuan Anda benar dan Anda sadar
          sumpah palsu dapat dikenai sanksi.
        </li>
      </ul>

      <h2>Tindak lanjut</h2>
      <p>
        Pemberitahuan yang lengkap dan sah kami tanggapi dalam waktu wajar:
        materi yang dikeluhkan dapat ditangguhkan atau dihapus semantara proses
        berjalan, dan pihak pengunggah diberi tahu. Pihak pengunggah yang
        yakin materinya sah dapat mengirim <em>counter notice</em> lewat jalur
        yang sama; bila kedua pihak tidak menyepakati, sengketa diselesaikan
        lewat jalur hukum yang berlaku.
      </p>

      <p>
        Pemberitahuan yang diketahui tidak benar secara sengaja dapat menimbulkan
        tanggung jawab bagi pengirimnya.
      </p>
    </article>
  );
}
