# UI/UX

## 1. Arah desain
- **Dasar putih, biru `#005caa` sebagai warna utama.** Warna lain hanya untuk makna (status, notifikasi, badge, tombol tertentu), bukan warna dasar.
- **Interaktif seperti kiosk:** layar besar, satu keputusan per layar, tombol besar ramah sentuh (target minimal 48 px), banyak animasi yang bermakna.
- Bahasa antarmuka: Indonesia. Desktop-first, tetap nyaman di tablet.

## 2. Token warna (usulan, sesuaikan saat implementasi)
| Token | Nilai | Pakai |
|---|---|---|
| `bg` | `#FFFFFF` | Latar utama |
| `surface` | `#F5F8FB` | Kartu, panel, latar bagian |
| `border` | `#DDE5EE` | Garis |
| `text` | `#0F1B2D` | Teks utama |
| `text-muted` | `#5B6B7F` | Teks sekunder |
| `primary` | `#005CAA` | Tombol utama, link, elemen aktif |
| `primary-hover` | `#004A88` | Hover/pressed |
| `primary-soft` | `#E6F0F9` | Latar badge/aktif lembut |
| `success` | `#1A7F4B` / soft `#E3F4EA` | Lulus |
| `warning` | `#B7791F` / soft `#FFF4DC` | Perlu Review, jeda |
| `danger` | `#C0392B` / soft `#FDE9E7` | Tidak Lulus, error, hapus |

Kontras `#005CAA` di atas putih sudah tinggi. Tetap cek tiap pasangan warna (WCAG AA). Status tidak boleh hanya dibedakan warna: selalu sertakan ikon dan label.

## 3. Struktur halaman

| Rute | Halaman | Role |
|---|---|---|
| `/login` | Login | semua |
| `/` | Beranda: daftar lowongan (kartu besar) + tombol "Lowongan baru" | HRD |
| `/jobs/:id` | Ruang lowongan, tab: **Kriteria, Upload, Hasil** | HRD |
| `/jobs/:id/review` | Mode review swipe (layar penuh) | HRD |
| `/admin` | Ringkasan: antrean, disk, pemakaian AI | Admin |
| `/admin/users` | Kelola user | Admin |
| `/admin/jobs` | Metadata lowongan + serah terima | Admin |
| `/admin/settings` | Retensi, model, batas biaya | Admin |
| `/admin/audit` | Audit log | Admin |

## 4. Alur utama HRD (wizard ala kiosk)
Pilih lowongan -> Atur kriteria -> Upload -> Proses -> Hasil -> Review. Satu langkah satu layar penuh dengan indikator langkah di atas, tombol "Lanjut" besar di bawah, dan bisa kembali kapan saja.

### 4.1 Layar Kriteria (rule builder)
- Baris kriteria: pilih field -> operator -> nilai -> saklar **Wajib / Nilai plus**.
- Tombol "Tambah kriteria custom": tulis pertanyaan ("Punya SIM A?") dan pilih tipe jawaban.
- **Pratinjau langsung:** panel "X dari Y kandidat lolos" dengan angka yang beranimasi setiap kriteria diubah (memakai data kandidat yang sudah diekstrak lewat endpoint `simulate`, tanpa AI).
- Kriteria sensitif (umur, dll.) memunculkan pengingat singkat untuk memastikan sesuai kebijakan perusahaan.
- Setiap simpan membuat versi baru, dengan opsi "Evaluasi ulang hasil sebelumnya".

### 4.2 Layar Upload
- Area drag and drop besar. Menerima PDF, DOCX, JPG, PNG. File ditolak langsung dengan alasan (tipe/ukuran).
- Pilih **Mode: Hemat / Seimbang / Akurat** (kartu besar dengan penjelasan satu kalimat) dan saklar **"Proses CV scan dengan AI"**.
- Daftar file dengan progress unggah per file. CV ganda ditandai.
- Tombol "Mulai screening" aktif setelah ada file.
- Indikator disk: peringatan jika hampir penuh, upload dinonaktifkan jika penuh dengan pesan jelas.

### 4.3 Layar Proses ("pabrik hidup")
- Kartu CV masuk dari kiri, berhenti sebentar di "Membaca", lalu meluncur ke salah satu dari tiga jalur: **Lulus / Perlu Review / Tidak Lulus**.
- Penghitung di tiap jalur naik dengan animasi. Bar progress total + perkiraan sisa waktu.
- Untuk menjaga performa: maksimal sekitar 8 kartu beranimasi bersamaan, sisanya langsung menambah penghitung.
- Banner **"Dijeda"** (kuning) saat kuota habis atau batas biaya tercapai, dengan alasan dan tombol "Lanjutkan". Notifikasi toast untuk kejadian penting.
- Pengguna boleh meninggalkan layar. Proses tetap berjalan, dan saat kembali daftar langsung terbarui.

### 4.4 Layar Hasil
- Tab dengan penghitung: **Semua, Lulus, Perlu Review, Tidak Lulus, Gagal Baca**.
- Tabel virtual (ribuan baris): nama, file asli, status (badge), skor, ringkasan alasan. Filter, pencarian, urut.
- Klik baris membuka **panel samping**: data terbaca, nilai turunan, detail per aturan (pass/fail/unknown dengan ikon), kutipan bukti, riwayat review, kontak. Tidak ada preview CV asli, tampilkan nama file asli untuk dicari di komputer HRD.
- Aksi massal: ubah status banyak kandidat (alasan wajib), unduh CSV.
- Kandidat Gagal Baca menampilkan alasan (buram, miring, resolusi rendah, halaman kosong).

### 4.5 Mode Review (swipe card)
- Satu kandidat per layar. Kartu menampilkan ringkasan data, alasan "mengapa Review", dan bukti.
- Aksi: **Setujui (Lulus)**, **Tolak (Tidak Lulus)**, **Lewati**. Bisa digeser kartu atau pakai tombol, dan keyboard: `A` setujui, `R` tolak, `J/K` pindah, `Z` urungkan.
- Kartu keluar dengan animasi, kartu berikutnya masuk. Penghitung "sisa N".
- Alasan override wajib untuk keputusan yang membalik hasil sistem (isi cepat lewat pilihan alasan umum + teks bebas).

## 5. Halaman Admin
Gaya lebih sederhana (tanpa wizard), tetap satu bahasa visual.
- **Ringkasan:** kartu antrean (menunggu, aktif, gagal), pemakaian disk (gauge + peringatan 80%), pemakaian AI harian (grafik), status worker.
- **Lowongan:** tabel metadata, tanpa akses isi kandidat. Tombol "Serah terima" dengan alasan.
- **Pengaturan:** retensi data, TTL file sementara, model, batas biaya, concurrency, ukuran file maksimal.
- **Audit:** tabel terfilter.

## 6. Animasi dan aksesibilitas
- Durasi 150-300 ms untuk transisi UI, hingga ~600 ms untuk kartu di layar proses. Pakai easing yang konsisten.
- `prefers-reduced-motion`: ganti animasi besar dengan perubahan instan/fade, penghitung langsung ke angka akhir.
- Semua aksi bisa lewat keyboard, fokus terlihat jelas, label ARIA untuk badge status dan penghitung, pengumuman perubahan penting lewat `aria-live`.
- Jangan animasi per baris pada tabel besar. Gunakan virtualisasi.

## 7. State yang wajib dirancang
Kosong (belum ada lowongan/CV), memuat (skeleton), error jaringan, SSE terputus (banner "menyambung ulang"), batch dijeda, disk penuh, sesi habis, CV gagal baca, kriteria menghasilkan 0 lulus (saran melonggarkan).

## 8. Teks mikro (contoh)
- Perlu Review: "Data belum cukup jelas untuk diputuskan otomatis."
- Gagal Baca: "CV tidak dapat dibaca. Periksa file asli."
- Jeda: "Pemrosesan dijeda karena kuota AI habis. Hasil yang sudah selesai aman."
- Privasi di layar upload: "CV tidak disimpan di server dan dihapus segera setelah dibaca."
