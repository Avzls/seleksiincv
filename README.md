# Seleksiin

Screening CV massal untuk HRD. Unggah sekumpulan CV, tentukan kriteria lowongan,
dan dapatkan hasil per kandidat — lengkap dengan alasan, skor, dan jejak audit
yang bisa dipertanggungjawabkan.

Tujuan desainnya satu: **keputusan tetap di tangan manusia, tetapi pekerjaan
membacanya diambil alih mesin.** AI hanya membaca CV menjadi data terstruktur;
penilaian terhadap kriteria dilakukan oleh kode deterministik, sehingga hasilnya
bisa dihitung ulang tanpa memanggil AI lagi dan bisa diuji ulang kapan pun.

---

## Daftar isi

- [Arsitektur](#arsitektur)
- [Kebutuhan](#kebutuhan)
- [Menjalankan di komputer sendiri](#menjalankan-di-komputer-sendiri)
- [Konfigurasi](#konfigurasi)
- [Alur pemakaian](#alur-pemakaian)
- [Peran & keamanan data](#peran--keamanan-data)
- [Kriteria penilaian](#kriteria-penilaian)
- [Pengujian](#pengujian)
- [Deploy ke server](#deploy-ke-server)
- [Operasional](#operasional)
- [Struktur berkas](#struktur-berkas)
- [Batasan yang diketahui](#batasan-yang-diketahui)

---

## Arsitektur

```
peramban
   │
   ├─ :3000  Next.js  ──rewrite /api/v1/*──►  :3001  Express  ──►  PostgreSQL :5432
   │                        (same-origin)              │            (data + pg-boss)
   │                                                   │
   └─ SSE  /jobs/:id/events ◄──────────────────────────┤
                                                       │
                                            :— worker proses terpisah
                                               (antrean extract-cv)
                                                       │
                                                       ▼
                                                9router → Gemini
```

Empat proses, satu database:

| Proses | Port | Tugas |
|---|---|---|
| `web` | 3000 | Antarmuka Next.js. Memproksi `/api/v1/*` ke API supaya cookie sesi tetap *same-origin*. |
| `api` | 3001 | HTTP API, autentikasi, SSE, ekspor CSV. |
| `worker` | — | Mengambil pekerjaan dari antrean `extract-cv`, memanggil AI, menyimpan hasil. |
| `postgres` | 5432 | Data aplikasi **dan** antrean pg-boss. |

Pemisahan **ekstraksi** dan **evaluasi** adalah inti sistem:

1. **Ekstraksi** (AI) — CV (PDF/DOCX/gambar) dibaca menjadi objek terstruktur:
   nama, kontak, pengalaman, pendidikan, keahlian, dan seterusnya.
2. **Evaluasi** (kode) — data itu dinilai terhadap kriteria lowongan oleh
   `@seleksiin/shared`. Tanpa AI. Deterministik.

Konsekuensinya: mengubah kriteria tidak memanggil AI sama sekali
(`POST /jobs/:id/re-evaluate`, `ai_calls = 0`), dan hasil lama bisa diperiksa
ulang kapan pun.

Nilai turunan (umur, total bulan pengalaman, pendidikan tertinggi, IPK
ternormalisasi) **selalu dihitung ulang saat dibaca**, memakai konfigurasi
lowongan yang berlaku saat itu — bukan hasil hitungan lama yang tersimpan.
Dengan begitu, memperbaiki konfigurasi pengalaman langsung terlihat efeknya
tanpa perlu membaca ulang CV dari AI.

### Antrean & ketahanan

Antrean memakai **pg-boss** di database yang sama, jadi tidak ada Redis. Setiap
CV adalah satu pekerjaan; batch punya gerbang (`pause`/`resume`/`cancel`) yang
diperiksa sebelum pekerjaan dijalankan. Kalau worker mati di tengah jalan,
pekerjaan yang belum selesai dikembalikan ke antrean saat worker hidup lagi.

Progres dikirim ke peramban lewat **SSE** (`GET /api/v1/jobs/:id/events`)
dengan event `batch.progress`, `batch.paused`, `candidate.done`, `batch.done`.

---

## Kebutuhan

- **Node.js ≥ 22.18** (memakai `node --experimental-strip-types`)
- **pnpm** (`corepack enable`)
- **PostgreSQL 14+** — di Windows bisa memakai binary embedded yang sudah
  disertakan (`pnpm pg:start`), di server memakai paket sistem
- **Python 3** — dipakai dua hal: membaca CV pindaian/desain (`render_pages.py`)
  dan membuat dataset uji Fase 0
- **PyMuPDF + Pillow** (`python3 -m pip install --break-system-packages pymupdf`,
  Pillow dari `python3-pil`) — **wajib**, kalau tidak ada setiap CV yang butuh
  jalur gambar berakhir *Gagal Baca*. `deploy/provision.sh` sudah memasangnya.
- **pdftotext** (poppler-utils) — jalur OCR teks PDF
- Kunci API untuk endpoint AI yang kompatibel OpenAI

---

## Menjalankan di komputer sendiri

```bash
pnpm install
cp .env.example .env      # lalu isi DATABASE_URL, AI_*, minimal itu
pnpm db:migrate
pnpm stack:up             # postgres + api + worker + web sekaligus
pnpm stack:status
```

Buka <http://127.0.0.1:3000>.

`pnpm stack:up` menjalankan semuanya sebagai proses latar tanpa jendela konsol
tambahan di Windows; PID dan log ada di `.stack/`. Untuk mematikan:

```bash
pnpm stack:down
```

Bila ingin menjalankan satu per satu:

```bash
pnpm pg:start
pnpm start:api
pnpm start:worker
pnpm dev:web              # mode pengembangan dengan hot reload
```

> **Catatan Windows.** Di Windows, `pnpm` selalu menaikkan rantai
> `pnpm.cmd → cmd.exe → node`, dan setiap mata rantai bisa mendapat jendela
> konsol sendiri. `scripts/stack.ts` menghindarinya dengan memanggil
> `node <entry>` langsung (`shell: false`, `windowsHide: true`). Postgres
> dinyalakan lewat `pg_ctl start` supaya proses anaknya tidak memunculkan
> jendela per koneksi.

### Mode pengembangan tanpa login

Dengan `DEV_MODE=true` (bawaan di `.env.example`), aplikasi masuk otomatis
sebagai HRD `hrd@seleksiin.local`. Peran admin bisa dicoba lewat tombol
**Jadi Admin / Jadi HRD** di antarmuka, atau:

```bash
curl -X POST http://127.0.0.1:3001/api/v1/auth/dev-role \
  -H 'content-type: application/json' \
  -d '{"role":"admin"}'
```

Di produksi `NODE_ENV=production` **selalu** mematikan DEV MODE, apa pun isi
`DEV_MODE`. Untuk mencoba halaman login di komputer sendiri, setel
`DEV_MODE=false` lalu buka <http://localhost:3000/login>.

### Login Google

Aplikasi memakai alur **authorization code dengan redirect** (bukan popup +
ID token), jadi tidak butuh skrip Google di sisi klien dan aman di domain
publik:

```
GET /api/v1/auth/google  ->  accounts.google.com  ->  GET /api/v1/auth/google/callback
```

Origin untuk `redirect_uri` diambil dari `APP_URL`, dan boleh ditimpa per
permintaan bila origin yang datang ada di `OAUTH_ORIGINS` — itulah cara login
yang sama bisa diuji dari `localhost:3000` maupun dari domain asli tanpa
`redirect_uri_mismatch`. Origin yang dipakai disimpan di cookie `seleksiin_oauth`
(base64url, berisi `state|next|origin`) supaya callback memakai nilai yang
persis sama.

Yang perlu didaftarkan di **Google Cloud Console → APIs & Services →
Credentials → OAuth client ID (Web application)**:

| Kolom | Isi |
|---|---|
| Authorized JavaScript origins | `http://localhost:3000`, `http://127.0.0.1:3000`, `https://seleksi.buatincv.ai.id` |
| Authorized redirect URIs | `http://localhost:3000/api/v1/auth/google/callback`, `http://127.0.0.1:3000/api/v1/auth/google/callback`, `https://seleksi.buatincv.ai.id/api/v1/auth/google/callback` |

`localhost` dan `127.0.0.1` dianggap dua origin berbeda oleh Google — daftarkan
keduanya bila ingin menguji dari dua alamat itu. Alamat balik harus lewat port
**3000** (web) karena web memproksi `/api/v1/*` ke API di port 3001; dengan
begitu cookie sesi `SameSite=Lax` tetap satu origin.

**Pendaftaran sengaja terbuka:** setiap akun Google dengan email terverifikasi
yang berhasil masuk otomatis dibuat sebagai **HRD** dan langsung bisa memakai
aplikasi. Tidak ada daftar putih email. Email di `ADMIN_EMAILS` dipaksa
berperan **admin** saat login; akun lain bisa dinaikkan menjadi admin secara
manual dari panel **User** (yang menentukan adalah kolom `role` di tabel
`users`, bukan berkas env — perubahan langsung berlaku tanpa perlu login ulang).

---

## Konfigurasi

Semua lewat `.env` di root. Yang paling sering disentuh:

| Kunci | Arti |
|---|---|
| `DATABASE_URL` | `postgres://user:pass@127.0.0.1:5432/seleksiin` |
| `AI_BASE_URL` | Akar endpoint kompatibel OpenAI, termasuk `/v1` |
| `AI_API_KEY` | Kunci endpoint AI |
| `AI_MODEL_FAST` | Model untuk pembacaan CV sehari-hari |
| `AI_MODEL_STRONG` | Model cadangan bila model cepat gagal; boleh beberapa, pisahkan koma dan dicoba berurutan |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Kredensial OAuth; alamat balik: `<APP_URL>/api/v1/auth/google/callback` |
| `APP_URL` | Alamat publik aplikasi; dasar penyusun `redirect_uri` (lokal `http://localhost:3000`, server `https://seleksi.buatincv.ai.id`) |
| `OAUTH_ORIGINS` | Origin tambahan yang boleh dipakai menyusun `redirect_uri`, dipisah koma |
| `ADMIN_EMAILS` | Bootstrap admin: email di daftar ini **dipaksa `admin` saat login**. Setelah itu peran diatur manual di tabel `users` (promosi hrd → admin), bukan di sini |
| `CONTACT_KEY` | Kunci enkripsi kolom kontak kandidat (AES-256-GCM, 64 karakter hex acak). **Wajib diganti** di produksi dan jangan pernah diubah setelah ada data |
| `CONCURRENCY` | Berapa CV diproses bersamaan (bawaan 3) |
| `MAX_FILE_MB` / `MAX_PAGES` | Batas ukuran berkas dan jumlah halaman |
| `TTL_TEMP_HOURS` | Umur berkas sementara sebelum dibersihkan (bawaan 48) |
| `RETENTION_DAYS` | Retensi data kandidat (bawaan 90) |
| `DEV_MODE` | `true` = login otomatis tanpa Google; **selalu mati saat `NODE_ENV=production`** |
| `NTFY_TOPIC` | Topik notifikasi penyelesaian fase. **Kosong = tidak mengirim notifikasi.** Jangan pakai topik ntfy publik |

Di produksi, salin `.env.production.example` menjadi `.env.production`, bukan `.env`.

Sebagian nilai juga bisa diubah saat berjalan lewat **Admin → Pengaturan**
(12 kunci: model, prompt version, concurrency, batas berkas/halaman, anggaran,
ambang disk, TTL, retensi, consent). Perubahan tercatat di audit log.

> Endpoint AI yang dipakai di proyek ini menolak `stream: true`. Klien
> mengirim `stream: false` dan mengirim gambar sebagai `image_url` data-URI;
> PDF lebih dulu dirender menjadi PNG.

---

## Alur pemakaian

1. **Buat lowongan** di dashboard — judul, deskripsi, kriteria.
2. **Susun kriteria** di tab *Kriteria*: pilih bidang yang dinilai, tentukan
   bobot, nilai wajib, dan ambang lulus. Tombol **Simulasi** mencoba kriteria
   pada kandidat yang sudah ada tanpa memanggil AI.
3. **Unggah CV** di tab *Upload*: buat batch, centang pernyataan consent, lalu
   tarik-lepas berkas. Berkas identik (hash sama) pada lowongan yang sama
   otomatis dilewati agar kuota AI tidak terbuang.
4. **Proses** — batch berjalan di latar; progres muncul langsung lewat SSE.
   Bisa dijeda, dilanjutkan, dibatalkan, atau diulang per berkas.
5. **Tinjau hasil** di tab *Hasil*: tabel kandidat dengan status **Lulus /
   Review / Tidak Lulus**, skor, dan alasan. Klik baris untuk melihat rincian
   ekstraksi dan perhitungan kriteria.
6. **Putuskan** — setujui atau ubah status dengan alasan; setiap perubahan
   masuk `manual_reviews` dan audit log.
7. **Mode geser** (`/jobs/:id/review`) untuk memutuskan cepat satu per satu.
8. **Baca ulang atau hapus** satu kandidat dari panel detail: **Baca ulang**
   memanggil AI sekali lagi untuk CV itu (butuh berkasnya dikirim ulang bila
   file sementara sudah terhapus), **Hapus** membuang kandidat beserta hasil
   bacanya. Pilihan massal di tabel juga bisa dihapus sekaligus.
9. **Ekspor CSV** untuk diserahkan ke tim lain.

---

## Peran & keamanan data

**HRD** hanya melihat lowongan miliknya. **Admin** melihat agregat lintas
lowongan (biaya AI, jumlah kandidat, kesehatan sistem), tetapi **tidak bisa
membaca data kandidat siapa pun** — daftar kandidat dan detail ekstraksi
mengembalikan 404 untuk admin. Ini bukan penyembunyian di antarmuka; RLS
PostgreSQL yang menolak di lapisan database, dan agregat admin dibuka lewat
view khusus (`admin_usage_totals`, `admin_usage_per_job`) yang hanya berisi
angka.

Hal lain yang dijaga:

- Kolom kontak kandidat disimpan terenkripsi (`CONTACT_KEY`).
- Consent wajib dicatat sebelum unggah (`consent_at`); tanpa itu API menolak
  dengan `400 VALIDATION`.
- Berkas sementara dihapus otomatis setelah `TTL_TEMP_HOURS`.
- Data kandidat disapu oleh pekerjaan retensi setelah `RETENTION_DAYS`.
- Audit log mencatat 29 jenis aksi: login, perubahan kriteria, unggah, override,
  serah terima lowongan, perubahan pengaturan, dan seterusnya.
- Setiap aksi admin di halaman admin memakai peran dari sesi, bukan dari
  parameter permintaan.

---

## Kriteria penilaian

Katalog standar berisi 10 bidang yang bisa dinilai dari CV:

| Bidang | Contoh pemakaian |
|---|---|
| `pengalaman_tahun` | Minimal 3 tahun di posisi serupa |
| `pendidikan` | Minimal S1 jurusan tertentu |
| `keahlian` | Wajib menguasai alat/bahasa tertentu |
| `sertifikasi` | Sertifikasi yang diminta regulator |
| `posisi_terakhir` | Kesinambungan jalur karier |
| `lokasi` | Kesesuaian domisili dengan penempatan |
| `bahasa` | Kemampuan bahasa yang dibutuhkan |
| `usia` | Batas usia bila relevan dan sah |
| `ketersediaan` | Tanggal mulai / status kerja |
| `gaji_diharapkan` | Kesesuaian dengan rentang anggaran |

Tiap bidang punya bobot dan bisa ditandai **wajib**. Bidang wajib yang tidak
terpenuhi langsung menggugurkan; sisanya dijumlahkan menjadi skor 0–100 yang
dibandingkan dengan ambang lulus. Ambang antara "lulus" dan "review" sengaja
dibuat longgar — masa bodoh pada kasus batas lebih berbahaya daripada satu
tinjauan manual tambahan.

Alias posisi (`PUT /jobs/:id/aliases`) membuat pencocokan jabatan toleran
terhadap penulisan berbeda: "Staff HRD", "HR Staff", dan "Staf SDM" bisa
disamakan. Katalog bawaan juga mengenali padanan Inggris yang umum untuk
jurusan ("Informatics Engineering" = "Teknik Informatika", "Accounting" =
"Akuntansi", dan seterusnya) supaya CV berbahasa Inggris tidak otomatis
dinyatakan tidak cocok.

### Perhitungan pengalaman

Total bulan pengalaman dijumlahkan dari tiap entri pengalaman di CV, tetapi
hanya untuk **jenis pekerjaan yang dicentang** di tab *Kriteria →
Konfigurasi pengalaman*. Pilihannya lima: Full-time, Kontrak, Magang,
Freelance, dan **Tidak jelas**.

Bawaan proyek: **Full-time, Kontrak, dan Tidak jelas dihitung**. "Tidak
jelas" sengaja ikut dihitung supaya CV yang menyebut perusahaan dan rentang
bulan tanpa keterangan status kerja (hal biasa pada CV berbahasa Indonesia)
tidak berakhir sebagai 0 bulan. Entri yang tidak dihitung tetap tampil di
rincian kandidat, hanya tidak menyumbang bulan.

Kalau hasilnya tidak sesuai harapan, rincian kandidat menampilkan kotak
peringatan pada kartu *Nilai turunan* yang menyebut berapa entri terlewat
karena jenisnya tidak dicentang, dan berapa entri yang bulan mulai/selesainya
tidak terbaca.

Menyimpan kriteria **tidak** langsung mengubah keputusan kandidat yang sudah
ada. Setelah menyimpan, tekan **Evaluasi ulang hasil lama** di tab *Kriteria*
supaya keputusan ikut memakai versi baru. Pemisahan ini disengaja: keputusan
yang pernah diubah manual tidak hilang diam-diam. Field daftar (Keahlian,
Jurusan, Sertifikasi, Bahasa, Domisili) menerima pemisah koma maupun titik
koma.

Prompt ekstraksi versi `extract-v2` mengisi jenis kerja secara tegas: entri
yang menyebut perusahaan dan rentang bulan tanpa keterangan status (hal biasa
pada CV Indonesia) ditandai **full-time**, bukan "tidak jelas". "Tidak jelas"
dipakai untuk kegiatan bukan pekerjaan (organisasi, kepanitiaan, volunteer).
CV yang diekstrak dengan prompt lama tetap membawa label lama; tekan **Ulangi**
pada berkas itu bila ingin dibaca ulang dengan prompt baru (memanggil AI
sekali lagi).

### Kalau sebuah CV berakhir "Gagal Baca"

Jalur pembacaan: teks PDF diambil `pdftotext` lebih dulu; kalau hasilnya terlalu
sedikit, terlalu banyak karakter aneh, atau tampak dua kolom, halamannya
dirender jadi gambar dan AI membacanya secara visual. AI **hanya** membaca;
semua hitungan dikerjakan kode.

Di server baru, penyebab paling sering sebuah CV berakhir **Gagal Baca** adalah
**PyMuPDF/Pillow belum terpasang** — jalur gambar tidak bisa berjalan sama sekali
(lihat **Kebutuhan**).

Kegagalan tidak lagi mudah terjadi karena dua hal:

1. **Bentuk keluaran AI dirapikan lebih dulu, tanpa menebak isi.** Jenjang
   `SMK`/`MA` dianggap `SMA`, jenis `organisasi`/`kepanitiaan` menjadi
   `tidak_jelas`, `"3,70"` menjadi `3.70`, bahasa berbentuk teks dijadikan
   `{nama, level}`, dan `JAN 2019` menjadi `2019-01`. Satu nilai yang tidak
   persis sama dengan enum tidak lagi membuang seluruh CV.
2. **Verifikasi kutipan bukti tidak lagi mutlak.** Bila hanya sebagian kutipan
   yang tidak ditemukan di teks CV, data tetap dipakai dan kandidat masuk
   **Perlu Review** dengan catatan berapa kutipan yang gagal dicek. Yang tetap
   ditolak hanya hasil yang *semua* kutipannya tidak ada di teks — itu tanda
   data dikarang.

Setiap kegagalan menyimpan dua keterangan: kalimat ramah di layar, dan penyebab
teknis di lipatan **"Kenapa gagal (teknis)"** pada rincian kandidat. Setelah
berkas sementara disapu (`TTL_TEMP_HOURS`), CV tidak bisa dibaca ulang tanpa
dikirim kembali — gunakan **Baca ulang** dan pilih berkasnya.

**"Gagal Sistem" bukan "Gagal Baca".** Kalau yang menolak justru penyedia AI —
kunci ditolak, kuota habis, atau model dimatikan (`403 This service has been
disabled…`) — kandidat diberi label *Gagal Sistem*: CV-nya tidak perlu diunggah
ulang, cukup tekan **Baca ulang** beberapa saat lagi. Model yang ditolak
seperti itu dilewati otomatis sampai worker di-restart, dan `AI_MODEL_STRONG`
boleh berisi beberapa model cadangan (dipisah koma) yang dicoba berurutan.

Membandingkan dengan menempel CV langsung ke Gemini tidak setara: Gemini bebas
menjawab prosa, sedangkan di sini keluarannya harus JSON yang ketat supaya bisa
dinilai kode. Itu sebabnya dulu ada CV yang "terbaca oleh Gemini" tetapi gagal
di aplikasi.

---

## Pengujian

```bash
pnpm phase0:generate      # buat 100 CV sintetis (40 ATS, 40 desain, 20 pindaian)
pnpm phase0:measure       # ukur akurasi terhadap ground truth
pnpm phase0:regression    # bandingkan dengan baseline, gagal bila menurun
pnpm test:e2e             # 39 pemeriksaan alur penuh lewat API dan proxy web
```

Dataset Fase 0 memakai CV sintetis dengan *ground truth* jujur, jadi angka
akurasinya mengukur sistem, bukan mengukur kebetulan pada data nyata. Rentang
yang harus dijaga: akurasi bidang kritis 100%, kesepakatan status 100%,
*false negative* ≤ 2%, porsi review ≤ 15%, gagal baca tak terencana 0%.

`pnpm test:e2e` menjalankan alur sungguhan — buat lowongan, kriteria, consent,
unggah tiga CV, jeda/lanjut, SSE, override, ekspor CSV, evaluasi ulang tanpa AI,
batas RLS admin, lalu bersih-bersih — dan memeriksa hasilnya langsung di
database, bukan hanya di response API.

---

## Deploy ke server

Ubuntu/Debian, sekali jalan:

```bash
git clone <repo> /var/www/seleksiin
sudo bash /var/www/seleksiin/deploy/provision.sh
```

Skrip itu memasang Node 22, pnpm, PostgreSQL, nginx, certbot, dan PM2;
membuat peran + basis data; menulis **`.env.production`** (dari
`.env.production.example`, dengan sandi database dan `CONTACT_KEY` acak);
menjalankan migrasi; membangun web; lalu menyalakan tiga proses lewat PM2
dengan `ecosystem.config.cjs`. Berkas `.env` (pengembangan lokal) tidak
disentuh; `ecosystem.config.cjs` memilih `.env.production` bila ada.

Domain bawaan sudah `seleksi.buatincv.ai.id` (bisa diganti lewat
`SELEKSIIN_DOMAIN=domain.lain sudo -E bash deploy/provision.sh`). Skrip
menyetel sendiri `NODE_ENV=production`, `DEV_MODE=false`,
`APP_URL`/`OAUTH_ORIGINS`/`WEB_ORIGIN`, dan mengganti `server_name` +
jalur sertifikat di `deploy/nginx.conf`.

Sisa langkah manual:

1. Isi `AI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, dan
   `ADMIN_EMAILS` di `/var/www/seleksiin/.env.production`, lalu
   `sudo -u seleksiin pm2 restart all`.
2. Pasang sertifikat:
   `certbot --nginx -d seleksi.buatincv.ai.id -m <email> --agree-tos --redirect`.
3. Pastikan Google Console memuat
   `https://seleksi.buatincv.ai.id/api/v1/auth/google/callback` sebagai
   Authorized redirect URI (lihat **Login Google** di atas).

Bagian nginx yang paling mudah salah adalah SSE. Tanpa `proxy_buffering off`
pada lokasi `/events`, event progres tertahan di buffer dan antarmuka terlihat
macet meski worker bekerja normal. `deploy/nginx.conf` sudah menanganinya,
termasuk pembatas laju terpisah untuk unggah (2 r/s) dan API (20 r/s).

> **Catatan build lokal.** `next dev` membersihkan isi `apps/web/.next` setiap
> kali dinyalakan, jadi hasil `pnpm build:web` — termasuk server standalone di
> `.next/standalone` — hilang begitu `stack:up` jalan. Di server tidak jadi
> masalah: PM2 hanya menjalankan server standalone, tidak pernah `next dev`.

> **Kalau halaman menampilkan galat aneh di mode pengembangan** —
> `Unexpected end of JSON input`, `Invalid or unexpected token` pada berkas
> `_next/static/chunks/...`, layar berkedip/memuat ulang sendiri, atau `500`
> yang hilang setelah refresh — penyebabnya hampir selalu cache `.next` yang
> rusak, bukan kode aplikasi. Hentikan web, hapus cache, nyalakan lagi:
>
> ```bash
> node --experimental-strip-types scripts/stack.ts down
> rm -rf apps/web/.next node_modules/.cache    # PowerShell: Remove-Item -Recurse -Force
> node --experimental-strip-types scripts/stack.ts up
> ```
>
> Jangan menghapus `.next` saat `next dev` masih hidup: server akan menyajikan
> potongan berkas yang sudah tidak ada dan gejalanya justru bertambah.

---

## Operasional

```bash
pm2 status                       # keadaan tiga proses
pm2 logs seleksiin-worker        # log worker
pm2 restart seleksiin-api        # mulai ulang satu proses saja
tail -f logs/err.log
```

Titik pantau yang tersedia di **Admin → Sistem**: kesehatan worker (dibaca dari
`heartbeat_on` di `pgboss.instance`), panjang antrean, sisa disk, jumlah berkas
sementara, dan biaya AI harian.

Bila worker tampak "mati" padahal prosesnya hidup, periksa `heartbeat_on` —
worker yang hidup tetapi tidak mendaftarkan antrean `extract-cv` akan tampil
sebagai *hidup (tanpa worker extract-cv)*, dan itu berarti ada yang salah pada
pendaftaran antrean, bukan pada database.

Mengubah `CONCURRENCY` sebaiknya lewat Admin → Pengaturan, bukan dengan
menambah jumlah proses worker: dua proses worker pada antrean yang sama akan
saling berebut pekerjaan tanpa menambah kapasitas berguna.

**Perawatan otomatis tanpa cron.** API membersihkan sesi kedaluwarsa
(`DELETE FROM public.sessions WHERE expires_at < now()`) sekali saat start dan
sekali tiap jam; berkas sementara yang tidak lagi terpakai disapu saat start
dan berkala oleh worker; retensi data kandidat dijalankan pekerjaan terjadwal.
Tidak ada berkas crontab yang perlu dirawat.

**Pembatas laju.** Selain pembatas di nginx, API punya pembatas laju in-memory
sendiri (`apps/api/src/rate-limit.ts`): login Google 40 permintaan / 10 menit
per IP, unggah berkas 1500 / 10 menit per pengguna, ekspor 60 / 10 menit,
impor Excel 30 / 10 menit, baca ulang 300 / 10 menit. Balasannya `429` dengan
pesan Indonesia yang ramah. Karena disimpan di memori, pembatas ini berlaku
per proses API — jalankan tepat satu proses API.

**Peringatan konfigurasi.** Saat `NODE_ENV=production`, API menulis peringatan
ke log bila `GOOGLE_CLIENT_ID`/`SECRET` kosong, `APP_URL` masih localhost,
`CONTACT_KEY` masih kunci nol, atau `NTFY_TOPIC` menunjuk topik ntfy publik.
Periksa `pm2 logs seleksiin-api` setelah deploy pertama.

---

## Struktur berkas

```
apps/
  api/src/
    main.ts            titik masuk HTTP
    worker.ts          titik masuk worker antrean
    routes/            auth, jobs, criteria, batches, candidates,
                       admin, exports, helpers
    lib/               ai, extract, eval, db, auth, storage, sse
  web/
    app/               halaman: /, /jobs/[id], /jobs/[id]/review,
                       /admin, /admin/{jobs,users,settings,audit}
    components/        Shell, AdminNav, toast, ui, tab job
    lib/               api client, tipe, util
packages/
  shared/              derive & evaluate — inti penilaian tanpa AI
db/
  migrations/          001…005 (skema, RLS, view agregat, cascade)
scripts/
  stack.ts             runner lokal satu pintu
  pg-start.ts          menyalakan Postgres embedded (Windows)
  standalone-fix.mjs   merapikan keluaran build Next
  smoke.ts, notify.ts
phase0/                dataset sintetis, pengukuran, gerbang regresi
tests/e2e.ts           uji alur penuh
deploy/                nginx.conf, provision.sh
ecosystem.config.cjs   konfigurasi PM2
```

---

## Batasan yang diketahui

- **Belum ada halaman pemasaran.** Halaman `/landing` ada sebagai perkenalan
  singkat, tetapi dashboard tetap halaman utama setelah masuk.
- **Login Google sudah diuji sampai batas yang bisa tanpa peramban asli** —
  kredensial asli sudah dipasang, dan alur `start → consent → callback` diuji
  pada tingkat HTTP: `redirect_uri` yang dibentuk, cookie `state`/origin,
  penolakan `state` yang tidak cocok, dan pengalihan ke `/login?login_gagal=…`
  semuanya benar. Yang masih perlu sekali diperiksa dengan akun Google
  sungguhan: penukaran `code` menjadi sesi, dan perilaku cookie di balik HTTPS.
- **Angka mutu masih dari dataset sintetis.** Ambang 95% akurasi bidang,
  FN ≤ 2%, dan review ≤ 15% adalah target sementara sampai ada CV nyata dari
  HRD untuk dijadikan patokan.
- **OCR bergantung pada kualitas berkas.** CV pindaian miring, buram, atau
  beresolusi rendah bisa berakhir sebagai *Gagal Baca* dengan alasan yang
  tercatat — bukan hasil yang dikarang.
- **Satu bahasa utama: Indonesia.** Prompt dan katalog kriteria dioptimalkan
  untuk CV berbahasa Indonesia; CV berbahasa Inggris masih terbaca tetapi belum
  diuji sistematis.
- **Retensi berjalan sebagai pekerjaan terjadwal**, jadi penghapusan data
  kandidat bisa tertunda hingga satu siklus.
- **Kontak kandidat belum disimpan.** Kolom `candidates.contact_enc`
  (AES-256-GCM dengan `CONTACT_KEY`) sudah ada dan dekripsinya dipakai panel
  detail, tetapi belum ada kode yang menulisnya — jadi panel kontak selalu
  kosong. Ini celah fungsional, bukan kebocoran data. `CONTACT_KEY` tetap
  wajib diisi acak agar siap saat pengisian diaktifkan.
