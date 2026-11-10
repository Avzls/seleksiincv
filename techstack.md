# Tech Stack dan Arsitektur

## 1. Ringkasan
| Lapisan | Pilihan | Catatan |
|---|---|---|
| Frontend | Next.js (App Router) + Tailwind + shadcn/ui | Mode `standalone` supaya irit RAM |
| Animasi | Motion (Framer Motion) | Hormati `prefers-reduced-motion` |
| Tabel | TanStack Table + Virtual | Ribuan baris tanpa lag |
| Backend | NestJS (TypeScript) | API + worker, kode sama, dua proses |
| Database | PostgreSQL | JSONB untuk data ekstraksi, Row Level Security |
| ORM | Prisma + migrasi SQL mentah untuk RLS | |
| Antrean | **pg-boss** | Berjalan di PostgreSQL, tanpa Redis |
| Realtime | Server-Sent Events (SSE) | Progress dan hasil per CV |
| Baca PDF | `pdftotext`/`pdfinfo`/`pdftoppm` (poppler-utils) | Dipanggil dari Nest |
| Baca DOCX | `mammoth` | Teks bersih tanpa AI |
| AI | Gemini API paid tier, SDK resmi, structured output (JSON schema) | Nama model di tabel `settings`, bukan hardcode |
| Validasi | Zod di paket `shared` | Dipakai frontend dan backend |
| Proses | PM2 | `web`, `api`, `worker` |
| Reverse proxy | Nginx + HTTPS | Matikan buffering untuk jalur SSE |

Struktur monorepo (pnpm workspace): `apps/web`, `apps/api` (entry `main.ts` dan `worker.ts`), `packages/shared` (skema Zod, tipe, katalog field).

## 2. Pipeline pemrosesan satu CV

```
upload -> file sementara -> hash -> deteksi tipe -> router
   router A (teks lolos gate): redaksi kontak -> AI model cepat -> verifikasi kutipan
   router B (teks buruk/scan/gambar): kirim file -> AI multimodal
        -> validasi skema + konsistensi
        -> gagal? ulang sekali dengan model kuat -> masih gagal? "Gagal Baca"
   -> hitung nilai turunan (kode) -> evaluasi kriteria (kode)
   -> simpan -> kirim event SSE -> hapus file sementara (finally)
```

### 2.1 Deteksi tipe dan gate kualitas teks (semua dihitung kode)
Teks dari `pdftotext` dianggap **layak** hanya jika semua terpenuhi:
- Panjang teks di atas ambang per halaman (bukan hampir kosong).
- Rasio karakter aneh/non-printable rendah.
- Minimal beberapa kata kunci bagian CV terdeteksi (pendidikan, pengalaman, skill, dsb., ID dan EN).
- Tidak ada indikasi urutan baca rusak (heuristik dua kolom: loncatan posisi, baris pendek bergantian).
Ragu berarti rute B. Ambang dituning pada Fase 0 memakai golden dataset.

DOCX: ekstrak teks lewat `mammoth`, lalu lewat gate yang sama. JPG/PNG: langsung rute B.

### 2.2 Redaksi identitas (rute A)
Email, nomor telepon, NIK, dan alamat dideteksi dengan pola di kode lalu diganti penanda (`[EMAIL]`, `[TELP]`). Nilai asli disimpan lokal (terenkripsi) untuk HRD. Nama tetap dikirim karena dibutuhkan untuk label.
Batasan: pada rute B (file/gambar) identitas tidak bisa dibuang sebelum dikirim. Ini harus tertulis di kebijakan privasi.

### 2.3 Instruksi AI
- Output JSON sesuai skema di `erd.md` (bagian skema ekstraksi). Field yang tidak tertulis wajib `null`, jangan menebak.
- Tiap data penting disertai `bukti` (kutipan pendek).
- AI **tidak menghitung**: tahun pengalaman, umur, dan jenjang tertinggi dihitung kode dari data mentah (rentang tanggal, tanggal lahir).
- Thinking dimatikan/dibatasi, tidak ada kalimat penjelasan di output.
- Prompt menyatakan isi CV adalah data, bukan instruksi. Instruksi di dalam CV diabaikan.

### 2.4 Verifikasi dan validasi
- Rute A: tiap `bukti` dicek ada di teks CV (pencocokan string ternormalisasi). Tidak ditemukan berarti hasil ditolak dan diulang sekali.
- Skema divalidasi dengan Zod. Konsistensi dicek: lulus sebelum mulai kerja, umur wajar, tanggal mulai setelah tanggal selesai, IPK di luar skala.
- Pelanggaran konsistensi tidak membuang data, tetapi menandai CV sebagai Perlu Review dengan alasan.

### 2.5 Nilai turunan dan evaluasi (kode)
- `umur` dari tanggal lahir terhadap tanggal hari ini.
- `pengalaman_bulan`: gabungkan rentang yang tumpang tindih, hitung hanya tipe yang dihitung (konfigurasi per lowongan: full-time saja atau termasuk magang/kontrak).
- `pendidikan_tertinggi`: urutan ordinal SMA < D3 < S1 < S2 < S3.
- Evaluasi tiga nilai per kriteria: **pass / fail / unknown**.
  - Ada kriteria wajib `fail` -> Tidak Lulus.
  - Tidak ada `fail` tetapi ada wajib `unknown` -> Perlu Review.
  - Selain itu -> Lulus.
  - Kriteria nilai plus hanya menambah skor.

## 3. Antrean (pg-boss)
- Queue: `extract-cv` (concurrency 3-5, bisa diatur admin), `cleanup-temp`, `retention`.
- Satu job = satu kandidat. `singletonKey` = id kandidat (tidak ganda).
- Retry dengan exponential backoff untuk error sesaat (timeout, rate limit).
- Sebelum memproses, worker memeriksa: status batch (`paused`/`cancelled`) dan batas biaya. Jika dijeda, job ditunda tanpa menghabiskan jatah retry.
- **Kuota/saldo habis atau batas biaya tercapai:** batch otomatis `paused`, notifikasi dikirim, tombol Lanjutkan hanya memproses yang belum selesai.
- Server restart: job tersimpan di PostgreSQL dan berlanjut. Job macet ditandai timeout lalu diulang.
- Worker berjalan sebagai proses PM2 terpisah (kode sama) supaya API tetap responsif.

## 4. Penanganan file sementara
- Folder khusus di luar web root, izin `700`, di volume terenkripsi disk (LUKS). Jangan tmpfs kalau RAM terbatas.
- Dihapus di blok `finally` segera setelah CV selesai atau gagal permanen.
- File sisa batch yang dijeda dihapus otomatis setelah TTL (default 48 jam, atur di `settings`).
- Saat server start: sapu seluruh folder sementara yang tidak punya job aktif.
- Batas ukuran per file (default 5 MB) dan jumlah halaman yang dibaca. Format: PDF, DOCX, JPG, PNG.
- Dashboard admin menampilkan pemakaian disk. Upload ditolak dengan pesan jelas pada 90%, peringatan pada 80%.
- Tidak ada file CV dalam backup (memang tidak disimpan).

## 5. Keamanan
- Auth: sesi cookie `httpOnly` + `secure` + `sameSite`, password Argon2.
- RBAC dua role (`admin`, `hrd`) di guard NestJS terpusat.
- **RLS PostgreSQL** sebagai lapis kedua: tiap query transaksi mengatur `app.user_id` dan `app.role`. Tabel kandidat dan turunannya hanya terbaca oleh pemilik lowongan.
- Admin hanya melihat metadata lewat endpoint khusus (agregat), bukan tabel kandidat.
- Kontak kandidat (email, telepon) dienkripsi di level aplikasi (AES-256-GCM), kunci di environment server, bukan di database.
- Rate limit, `helmet`, validasi input, CORS ketat.
- Log aplikasi tidak boleh memuat isi CV atau data kontak.
- Audit log: login, buat/ubah kriteria, override, export, serah terima, perubahan setting.
- Retensi otomatis: data kandidat dianonimkan/dihapus X hari setelah lowongan ditutup (diatur admin).

## 6. Observabilitas dan backup
- Metrik di tabel `ai_usage`: token masuk/keluar, biaya, rute, model, per batch.
- Log terstruktur ke file dengan rotasi.
- Backup `pg_dump` terenkripsi terjadwal ke lokasi terpisah, uji pemulihan berkala.
- Health check untuk API dan worker, PM2 restart otomatis.

## 7. Deploy VPS (tanpa Docker)
- Spesifikasi awal yang masuk akal: 2 vCPU, 4 GB RAM. Sesuaikan setelah uji beban Fase 4.
- Nginx: HTTPS (Let's Encrypt), `proxy_buffering off` untuk `/events`, batas `client_max_body_size` sesuai ukuran file.
- PM2: tiga proses (`web`, `api`, `worker`), dengan batas memori dan restart otomatis.
- Provisioning lewat skrip/Ansible supaya bisa diulang.

## 8. Opsi nanti
- Mode Hemat memakai Batch API (async, lebih murah), tetapi hasil tidak per-CV real-time. Evaluasi setelah v1.
- Pindah ke Vertex AI jika dibutuhkan jaminan zero data retention.
