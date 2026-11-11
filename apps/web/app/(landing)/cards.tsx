/**
 * Isi ban berjalan di landing page: enam CV kandidat dan bentuk data yang
 * dibaca mesin dari masing-masing CV. Tampilan kartu sengaja berbeda-beda
 * supaya terlihat seperti dokumen asli, bukan template yang sama diulang.
 */

export type LpCard = {
  id: string;
  monogram: string;
  nama: string;
  /** Token versi "manusia" (markup halaman penuh). */
  asli: number;
  /** Token versi hasil ekstraksi. */
  hasil: number;
  /** Baris ketiga di blok meta. */
  sumber: string;
  /** Teks data terstruktur, dirender apa adanya (white-space: pre). */
  kode: string;
};

/**
 * Kelas latar per kartu. Dipasang pada elemen kartu itu sendiri — bukan di
 * dalam CardFace — supaya latar dan warna teks jatuh di elemen yang sama
 * dengan `.lp-card`.
 */
export const CARD_CLASS: Record<string, string> = {
  profil: 'kc-profile',
  skor: 'kc-score kc-light',
  batch: 'kc-batch',
  keputusan: 'kc-decision',
  siap: 'kc-ready',
  catatan: 'kc-notes kc-light',
};

export const CARDS: LpCard[] = [
  {
    id: 'profil',
    monogram: 'RK',
    nama: 'Rina Kusuma',
    asli: 70411,
    hasil: 6140,
    sumber: 'cv_0017.png',
    kode: `{
  "berkas": "cv_0017.png",
  "nama": "Rina Kusuma",
  "kota": "Bandung",
  "pendidikan": [
    { "jenjang": "S1",
      "jurusan": "Desain Komunikasi Visual",
      "institusi": "ITB",
      "lulus": 2016, "ipk": 3.42 }
  ],
  "pengalaman": [
    { "posisi": "Product Designer",
      "perusahaan": "Tokopedia",
      "mulai": "2021-03", "selesai": null,
      "tipe": "full_time" },
    { "posisi": "UI Designer",
      "perusahaan": "Bukalapak",
      "mulai": "2018-06", "selesai": "2021-02" }
  ],
  "skill": ["Figma", "Design System"],
  "turunan": {
    "umur": 31,
    "pendidikan_tertinggi": "S1",
    "ipk": 3.42,
    "pengalaman_bulan": 96
  }
}`,
  },
  {
    id: 'skor',
    monogram: 'BP',
    nama: 'Bagas Prasetyo',
    asli: 41208,
    hasil: 4960,
    sumber: 'cv_0005.pdf',
    kode: `{
  "berkas": "cv_0005.pdf",
  "nama": "Bagas Prasetyo",
  "skor": 92,
  "kriteria": [
    { "kode": "pendidikan_min",
      "hasil": "lulus", "nilai": "S1" },
    { "kode": "ipk",
      "hasil": "lulus", "nilai": 3.42 },
    { "kode": "pengalaman_bulan",
      "hasil": "lulus", "nilai": 96 },
    { "kode": "skill_wajib",
      "hasil": "lulus", "nilai": "2/2" }
  ],
  "keputusan": "lulus",
  "alasan": "Semua kriteria wajib terpenuhi."
}`,
  },
  {
    id: 'batch',
    monogram: 'B4',
    nama: 'Batch 04',
    asli: 98432,
    hasil: 6300,
    sumber: 'batch 2026-04 · 240 cv',
    kode: `{
  "batch": "2026-04",
  "berkas_dibaca": 240,
  "durasi_detik": 178,
  "kriteria": "v3",
  "ringkasan": [
    { "berkas": "cv_0002.pdf",
      "skor": 88, "keputusan": "lulus" },
    { "berkas": "cv_0007.docx",
      "skor": 74, "keputusan": "lulus" },
    { "berkas": "cv_0011.pdf",
      "skor": 41, "keputusan": "tidak_lulus" }
  ],
  "catatan": "3 CV perlu review manual."
}`,
  },
  {
    id: 'keputusan',
    monogram: 'DA',
    nama: 'Dimas Anggara',
    asli: 55870,
    hasil: 8215,
    sumber: 'cv_0044.jpg',
    kode: `{
  "berkas": "cv_0044.jpg",
  "nama": "Dimas Anggara",
  "keputusan": "perlu_review",
  "pemicu": [
    "pengalaman_bulan: 22 < 24",
    "ipk: tidak terbaca"
  ],
  "bukti": [
    { "field": "pengalaman_bulan",
      "kutipan": "Freelance 2023-2025" },
    { "field": "ipk",
      "kutipan": "IPK 3.1 (tidak jelas)" }
  ],
  "aksi": "Verifikasi manual oleh HRD."
}`,
  },
  {
    id: 'siap',
    monogram: 'SR',
    nama: 'Siti Rahmawati',
    asli: 63904,
    hasil: 5512,
    sumber: 'cv_0031.docx',
    kode: `{
  "berkas": "cv_0031.docx",
  "nama": "Siti Rahmawati",
  "posisi": "Product Designer",
  "pengalaman_bulan": 96,
  "keahlian": ["Figma", "Riset"],
  "status": "siap_wawancara",
  "catatan": [
    "Portofolio terlampir.",
    "Bersedia on-site, Jakarta."
  ],
  "berkas_cv": "/cv/0031.pdf"
}`,
  },
  {
    id: 'catatan',
    monogram: 'YH',
    nama: 'Yusuf Hidayat',
    asli: 47316,
    hasil: 7602,
    sumber: 'cv_0009.pdf',
    kode: `{
  "berkas": "cv_0009.pdf",
  "nama": "Yusuf Hidayat",
  "pendidikan": [
    { "jenjang": "S2",
      "jurusan": "Teknik Industri",
      "institusi": "ITB", "lulus": 2012 }
  ],
  "sertifikasi": [
    { "nama": "Google UX", "tahun": 2023 },
    { "nama": "TOEFL 580", "tahun": 2022 }
  ],
  "bahasa": ["Indonesia", "Inggris"],
  "catatan": "Jenjang lebih tinggi dari syarat."
}`,
  },
];

const nf = new Intl.NumberFormat('id-ID');

export function metaOf(card: LpCard): string {
  return [
    `// hasil: ${nf.format(card.hasil)} token`,
    `// asli: ${nf.format(card.asli)} token`,
    `// ${card.sumber}`,
  ].join('\n');
}

function CardNav({
  card,
  menu,
  here,
}: {
  card: LpCard;
  menu: string[];
  here: string;
}) {
  return (
    <div className="kc-nav">
      <div className="kc-id">
        <span className="kc-mark">{card.monogram}</span>
        <span className="kc-name">{card.nama}</span>
      </div>
      <div className="kc-menu">
        {menu.map((m) => (
          <span key={m} className={m === here ? 'kc-item kc-here' : 'kc-item'}>
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}

function CheckMark() {
  return (
    <svg width="34%" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12.5 10 17.5 19 7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CardFace({ card }: { card: LpCard }) {
  switch (card.id) {
    case 'profil':
      return (
        <>
          <CardNav card={card} menu={['Ringkasan', 'Pengalaman', 'Skill']} here="Ringkasan" />
          <div className="kc-stats">
            <div className="kc-stat">
              <span className="kc-num-big">8 th</span>
              <span className="kc-stat-label">pengalaman</span>
            </div>
            <span className="kc-rule" />
            <div className="kc-stat">
              <span className="kc-num-big">S1</span>
              <span className="kc-stat-label">pendidikan</span>
            </div>
          </div>
          <p className="kc-tag">
            Product designer yang biasa memimpin tim lintas fungsi.
          </p>
        </>
      );

    case 'skor':
      return (
        <>
          <CardNav card={card} menu={['Ringkasan', 'Skor', 'Catatan']} here="Skor" />
          <div className="kc-big">
            92<sup>/100</sup>
          </div>
          <div className="kc-sub">SKOR AKHIR · KRITERIA V3</div>
          <div className="kc-list">
            <div className="kc-row">
              <span>Pendidikan</span>
              <span>S1 · lulus</span>
            </div>
            <div className="kc-row">
              <span>IPK</span>
              <span>3.42 · lulus</span>
            </div>
            <div className="kc-row">
              <span>Pengalaman</span>
              <span>8 tahun · lulus</span>
            </div>
            <div className="kc-row">
              <span>Skill inti</span>
              <span>2/2 · lulus</span>
            </div>
          </div>
          <span className="kc-cta">Lihat keputusan →</span>
        </>
      );

    case 'batch':
      return (
        <>
          <CardNav card={card} menu={['Proses', 'Hasil', 'Audit']} here="Batch" />
          <p className="kc-kicker">RINGKASAN BATCH · 240 CV</p>
          <h3 className="kc-title">
            Dari 240 CV jadi 18 kandidat lolos dalam satu sore
          </h3>
          <div className="kc-cols">
            <div className="kc-col">
              <b>240</b>
              <span>CV diproses</span>
            </div>
            <div className="kc-col">
              <b>3 mnt</b>
              <span>waktu proses</span>
            </div>
            <div className="kc-col">
              <b>0</b>
              <span>CV terlewat</span>
            </div>
          </div>
        </>
      );

    case 'keputusan':
      return (
        <>
          <CardNav card={card} menu={['Ringkasan', 'Keputusan', 'Bukti']} here="Keputusan" />
          <div className="kc-tiles">
            <div className="kc-tile" />
            <div className="kc-tile kc-tile-light">
              <CheckMark />
            </div>
            <p className="kc-quote">
              Setiap keputusan menyimpan <em>bukti kutipannya.</em>
            </p>
          </div>
          <div className="kc-foot">
            <span>Kenapa kandidat ini perlu review</span>
            <span>Audit · 6 menit</span>
          </div>
        </>
      );

    case 'siap':
      return (
        <>
          <CardNav card={card} menu={['Ringkasan', 'Pengalaman', 'Skill']} here="Pengalaman" />
          <div className="kc-word">
            Kandidat
            <em>siap wawancara.</em>
          </div>
          <div className="kc-spec">
            <div className="kc-row">
              <span>Posisi</span>
              <span>Product Designer</span>
            </div>
            <div className="kc-row">
              <span>Pengalaman</span>
              <span>8 tahun</span>
            </div>
            <div className="kc-row">
              <span>CV</span>
              <span>PDF ↗</span>
            </div>
          </div>
        </>
      );

    case 'catatan':
      return (
        <>
          <div className="kc-light">
            <CardNav card={card} menu={['Ringkasan', 'Catatan', 'Skill']} here="Catatan" />
          </div>
          <div className="kc-notes-title">
            Catatan
            <em>yang dibaca mesin</em>
          </div>
          <div className="kc-posts">
            <article className="kc-post">
              <div className="kc-thumb" />
              <div className="kc-k">Pendidikan</div>
              <div className="kc-t">S2 Teknik Industri, ITB</div>
            </article>
            <article className="kc-post">
              <div className="kc-thumb" />
              <div className="kc-k">Sertifikasi</div>
              <div className="kc-t">Google UX · 2023</div>
            </article>
            <article className="kc-post">
              <div className="kc-thumb" />
              <div className="kc-k">Bahasa</div>
              <div className="kc-t">Indonesia, Inggris</div>
            </article>
          </div>
        </>
      );

    default:
      return null;
  }
}