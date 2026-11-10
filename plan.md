# Plan: Sistem Screening CV Otomatis (Bulk)

Status: perencanaan. Dokumen terkait: `techstack.md`, `uiux.md`, `erd.md`, `api.md`.

## 1. Tujuan
HRD mengunggah ratusan sampai ribuan CV sekaligus. Sistem membaca tiap CV, mencocokkannya dengan kriteria lowongan, lalu memberi status **Lulus**, **Tidak Lulus**, atau **Perlu Review**. Hasil muncul per CV begitu selesai, tanpa menunggu seluruh batch.

## 2. Prinsip desain (keputusan terkunci)
1. **Ekstraksi dipisah dari evaluasi.** AI hanya membaca CV dan mengisi data terstruktur. Keputusan lulus/tidak dihitung oleh kode. Hasilnya konsisten, bisa diaudit, dan ganti kriteria tidak memanggil AI lagi.
2. **Akurasi di atas biaya.** Teks dari `pdftotext` dipakai hanya jika lolos pemeriksaan kualitas yang ketat. Selain itu file dikirim ke AI multimodal.
3. **Hasil bertahap.** Tiap CV adalah satu job mandiri. Satu gagal tidak menggagalkan yang lain.
4. **CV tidak disimpan.** File hanya sementara, dihapus segera setelah diproses. Tidak ada preview CV asli di UI.
5. **Kerahasiaan per HRD.** Lowongan hanya terlihat oleh pemiliknya. Admin hanya melihat metadata.
6. **Satu lingkungan, tanpa Docker.** Next.js, NestJS, PostgreSQL, dan pg-boss di satu VPS.
7. **Tidak ada data yang diklaim "tidak tersimpan di Google".** Pakai Gemini API paid tier (tidak dipakai training), tetapi ada logging untuk deteksi penyalahgunaan. Cek ketentuan resmi Google sebelum menulis kebijakan privasi.

## 3. Ruang lingkup

**Masuk (v1):** login 2 role (Admin, HRD), lowongan, rule builder, kriteria custom, upload bulk, antrean + jeda/lanjut, hasil real-time, review manual, override beserta alasan, export CSV, dashboard pemakaian AI dan disk, retensi otomatis, audit log, serah terima lowongan.

**Tidak masuk (v1):** preview CV asli, talent pool lintas lowongan, kirim email ke kandidat, integrasi ATS, ranking skor lanjutan (hanya skor sederhana dari kriteria nilai plus).

## 4. Roadmap

Estimasi berikut mengasumsikan 1 developer full-stack. Angkanya perkiraan awal, bukan komitmen. Revisi setelah Fase 0.

| Fase | Isi | Estimasi |
|---|---|---|
| **0. Validasi** | Kumpulkan golden dataset, tulis prompt dan skema ekstraksi, ukur akurasi awal di skrip sederhana | 1 minggu |
| **1. Fondasi** | Monorepo, auth 2 role, RLS PostgreSQL, CRUD lowongan, rule builder, kriteria custom, audit log | 2 minggu |
| **2. Pipeline** | Upload ke folder sementara, router tipe CV, ekstraksi AI, verifikasi kutipan, evaluator, pg-boss, jeda/lanjut, SSE | 3 minggu |
| **3. UI interaktif** | Layar kiosk, layar proses, daftar hasil, mode review swipe, animasi | 3 minggu |
| **4. Admin dan hardening** | Dashboard AI/disk, retensi, enkripsi kontak, rate limit, backup, deploy VPS | 2 minggu |
| **5. UAT** | Uji dengan HRD dan CV asli, perbaiki prompt, tuning ambang | 1-2 minggu |

Total sekitar 12-13 minggu. Fase 2 dan 3 bisa paralel kalau ada developer kedua.

## 5. Rencana pengujian akurasi

**Golden dataset**
- 100 CV asli pelamar (izin penggunaan dan anonimisasi dulu), campuran: ~40 ATS friendly, ~40 full design, ~20 scan.
- Tiap CV dilabeli HRD: data benar (umur, pendidikan, jurusan, IPK, pengalaman, skill, domisili) dan keputusan untuk satu set kriteria contoh.
- Dataset disimpan terpisah dari sistem produksi dan tidak dikirim ke luar tanpa identitas dibuang.

**Metrik**
| Metrik | Arti | Target awal (usulan) |
|---|---|---|
| Akurasi field kritis | Umur, pendidikan, pengalaman, IPK sesuai label HRD | >= 95% |
| False negative | Kandidat yang HRD nyatakan layak tetapi sistem beri Tidak Lulus | <= 2% |
| Kesepakatan status | Status sistem sama dengan HRD, di luar yang Review | >= 95% |
| Review rate | Persentase masuk Perlu Review | <= 15% |
| Gagal Baca | Persentase CV tidak terbaca | dicatat per tipe CV |

Target di atas adalah usulan. Tetapkan angka final bersama HRD setelah hasil pertama keluar.

**Prosedur**
1. Jalankan pipeline pada golden dataset, hitung semua metrik per tipe CV.
2. Analisis kesalahan: kelompokkan (format, urutan kolom, tanggal, singkatan) lalu perbaiki prompt atau aturan.
3. **Regression test** tiap kali `prompt_version` atau model berubah. Rilis hanya jika metrik tidak turun.
4. Di produksi: **sampling 5% hasil Tidak Lulus** per batch untuk diperiksa HRD, dan hasilnya dicatat untuk memantau false negative.

## 6. Risiko dan mitigasi

| Risiko | Mitigasi |
|---|---|
| Salah baca CV desain rumit | Router ketat ke multimodal, verifikasi kutipan, Review untuk kasus ragu |
| Kuota/saldo AI habis di tengah batch | Jeda otomatis, lanjutkan tanpa kehilangan hasil |
| Biaya naik (harga promo Gemini 3.8 Flash naik 2x per 1 Jan 2027) | Mode Hemat/Seimbang/Akurat, batas biaya, cache berdasarkan hash |
| Kebocoran data pribadi | Tidak simpan CV, buang identitas sebelum AI (jalur teks), enkripsi kontak, retensi otomatis, RLS |
| Prompt injection di isi CV | Prompt menolak instruksi dari CV, keputusan akhir di kode |
| Kriteria sensitif (umur, dll.) | Konfirmasi ke legal/kebijakan HR perusahaan |
| Disk penuh oleh file sementara | TTL pendek, hapus di `finally`, sapu saat start, peringatan 80% |
| Batas jalur multimodal: identitas tidak bisa dibuang dari gambar | Didokumentasikan, tampilkan di kebijakan privasi |

## 7. Keputusan terbuka
- Daftar kriteria baku yang paling sering dipakai HRD (untuk katalog awal).
- Lama retensi default data kandidat dan TTL file sementara.
- Kebijakan persetujuan pelamar atas pemrosesan AI (konfirmasi legal/DPO).
