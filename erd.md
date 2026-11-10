# ERD, Skema Ekstraksi, dan Katalog Field

## 1. ERD

```mermaid
erDiagram
  users ||--o{ jobs : memiliki
  jobs ||--o{ ownership_transfers : riwayat
  jobs ||--o{ criteria_sets : versi
  jobs ||--o{ custom_fields : mendefinisikan
  criteria_sets ||--o{ criteria_rules : berisi
  jobs ||--o{ upload_batches : menerima
  upload_batches ||--o{ candidates : berisi
  candidates ||--o| temp_files : sementara
  candidates ||--o{ extractions : diekstrak
  candidates ||--o{ evaluations : dievaluasi
  criteria_sets ||--o{ evaluations : dipakai
  evaluations ||--o{ evaluation_details : rinci
  criteria_rules ||--o{ evaluation_details : untuk
  candidates ||--o{ manual_reviews : ditinjau
  users ||--o{ manual_reviews : oleh
  upload_batches ||--o{ ai_usage : biaya
  users ||--o{ audit_logs : aksi

  users {
    uuid id PK
    string email UK
    string name
    string password_hash
    string role "admin | hrd"
    bool active
    timestamp created_at
  }
  jobs {
    uuid id PK
    uuid owner_id FK
    string title
    string status "open | closed"
    jsonb experience_config "tipe pengalaman yang dihitung"
    timestamp closed_at
    timestamp created_at
  }
  ownership_transfers {
    uuid id PK
    uuid job_id FK
    uuid from_user FK
    uuid to_user FK
    uuid by_admin FK
    string reason
    timestamp at
  }
  custom_fields {
    uuid id PK
    uuid job_id FK
    string key
    string question
    string type "boolean | number | enum | text"
    jsonb options
  }
  criteria_sets {
    uuid id PK
    uuid job_id FK
    int version
    timestamp created_at
  }
  criteria_rules {
    uuid id PK
    uuid set_id FK
    string field
    string op
    jsonb value
    bool required
    float weight
    int sort
  }
  upload_batches {
    uuid id PK
    uuid job_id FK
    string mode "hemat | seimbang | akurat"
    bool scan_ai_enabled
    string status "uploading | running | paused | done | cancelled"
    string pause_reason
    int total
    int done
    int failed
    timestamp started_at
    timestamp finished_at
  }
  candidates {
    uuid id PK
    uuid job_id FK
    uuid batch_id FK
    string source_filename
    string content_hash
    string name
    bytea contact_enc "email, telepon terenkripsi"
    string process_status "queued | processing | done | failed"
    string read_route "text | multimodal"
    string read_status "ok | low_quality | failed"
    string fail_reason
    string final_status "lulus | tidak_lulus | review"
    float score
    timestamp anonymized_at
  }
  temp_files {
    uuid id PK
    uuid candidate_id FK
    string path
    int size_bytes
    string mime
    timestamp expires_at
  }
  extractions {
    uuid id PK
    uuid candidate_id FK
    jsonb data "skema ekstraksi"
    jsonb derived "umur, pengalaman_bulan, pendidikan_tertinggi"
    jsonb evidence
    jsonb flags "pelanggaran konsistensi"
    string source "rule | ai"
    float confidence
    string model
    string prompt_version
  }
  evaluations {
    uuid id PK
    uuid candidate_id FK
    uuid criteria_set_id FK
    string status "lulus | tidak_lulus | review"
    float score
    timestamp evaluated_at
  }
  evaluation_details {
    uuid id PK
    uuid evaluation_id FK
    uuid rule_id FK
    string result "pass | fail | unknown"
    string note
  }
  manual_reviews {
    uuid id PK
    uuid candidate_id FK
    uuid user_id FK
    string old_status
    string new_status
    string reason
    timestamp at
  }
  ai_usage {
    uuid id PK
    uuid batch_id FK
    uuid candidate_id FK
    string model
    string route
    int tokens_in
    int tokens_out
    numeric cost_usd
    timestamp at
  }
  settings {
    string key PK
    jsonb value "model_fast, model_strong, retensi, TTL, batas biaya, concurrency"
    uuid updated_by FK
  }
  audit_logs {
    uuid id PK
    uuid user_id FK
    string action
    string entity
    uuid entity_id
    jsonb meta
    timestamp at
  }
```

Catatan desain:
- `extractions` terpisah dari `evaluations`. Ganti kriteria = buat `criteria_sets` versi baru + evaluasi ulang dari `extractions`, tanpa AI.
- `criteria_sets` berversi. Hasil lama tetap bisa dilacak kriteria mana yang dipakai.
- Tidak ada tabel `cv_files`. File hanya ada di `temp_files` dan barisnya dihapus bersama file.
- `content_hash` dipakai mendeteksi CV ganda **di dalam satu lowongan** (cache lintas lowongan hanya untuk pemilik yang sama, demi kerahasiaan).
- `candidates.final_status` adalah status akhir (hasil evaluasi, lalu bisa diubah `manual_reviews`).
- Tabel antrean dikelola pg-boss sendiri (skema `pgboss`).
- `settings` bukan data per-user. Hanya admin yang bisa mengubah.

## 2. Row Level Security
Tabel `jobs`, `custom_fields`, `criteria_*`, `upload_batches`, `candidates`, `temp_files`, `extractions`, `evaluations`, `evaluation_details`, `manual_reviews`, `ai_usage`:
- Policy: baris hanya terbaca/tertulis jika `jobs.owner_id = current_setting('app.user_id')`.
- Admin tidak punya policy baca atas tabel kandidat dan turunannya. Metadata admin diambil lewat **view agregat** (jumlah per lowongan, pemakaian AI, status batch).
- Serah terima: Admin menjalankan fungsi `transfer_job()` (SECURITY DEFINER) yang hanya mengubah `owner_id` dan mencatat `ownership_transfers` + `audit_logs`.

## 3. Skema ekstraksi (output AI)

```json
{
  "nama": "string | null",
  "tanggal_lahir": "YYYY-MM-DD | YYYY-MM | YYYY | null",
  "domisili": "string (kota) | null",
  "pendidikan": [
    {
      "jenjang": "SMA | D3 | S1 | S2 | S3 | lainnya",
      "institusi": "string | null",
      "jurusan": "string | null",
      "ipk": "number | null",
      "ipk_skala": "number | null",
      "tahun_lulus": "number | null",
      "bukti": "kutipan pendek"
    }
  ],
  "pengalaman": [
    {
      "perusahaan": "string | null",
      "posisi": "string | null",
      "mulai": "YYYY-MM | null",
      "selesai": "YYYY-MM | 'sekarang' | null",
      "tipe": "full_time | kontrak | magang | freelance | tidak_jelas",
      "bukti": "kutipan pendek"
    }
  ],
  "skills": ["string"],
  "sertifikasi": ["string"],
  "bahasa": [{ "nama": "string", "level": "string | null" }],
  "custom": {
    "<key>": { "nilai": "sesuai tipe | null", "bukti": "string | null" }
  }
}
```

Aturan:
- Tidak tertulis berarti `null` (atau array kosong). Dilarang menebak.
- `bukti` wajib untuk tiap elemen `pendidikan` dan `pengalaman` dan tiap nilai `custom`.
- Tidak ada angka hasil hitungan di output AI (umur, total pengalaman).
- Bagian `custom` dibangun dinamis dari `custom_fields` lowongan.

## 4. Nilai turunan (dihitung kode)
| Nilai | Cara |
|---|---|
| `umur` | Dari `tanggal_lahir`. Jika hanya tahun, hitung dari tahun dan tandai `approx` |
| `pendidikan_tertinggi` | Jenjang ordinal tertinggi di `pendidikan` |
| `ipk_norm` | `ipk / ipk_skala * 4` untuk perbandingan (skala tidak tertulis: asumsi 4.0, tandai) |
| `pengalaman_bulan` | Gabung rentang tumpang tindih, hanya tipe yang dihitung di `jobs.experience_config`. "sekarang" = tanggal hari ini |
| `pengalaman_posisi_bulan` | Opsional: bulan pada posisi yang cocok kata kunci (alias) |

## 5. Katalog field kriteria

| Field | Tipe | Operator | Sumber | Contoh |
|---|---|---|---|---|
| `umur` | number | `lte`, `gte`, `between` | turunan | umur <= 30 |
| `pendidikan_min` | enum ordinal | `gte` | turunan | minimal S1 |
| `jurusan` | list teks | `in_any` | AI + alias | Teknik Informatika, Sistem Informasi |
| `ipk` | number | `gte` | turunan | >= 3.0 |
| `pengalaman_bulan` | number | `gte` | turunan | >= 24 |
| `pengalaman_posisi_bulan` | number | `gte` | turunan | >= 12 sebagai "Staff HRD" |
| `skill` | list teks | `has_all`, `has_any` | AI + alias | Excel, SQL |
| `sertifikasi` | list teks | `has_any` | AI | Brevet A |
| `bahasa` | list | `has_level_gte` | AI | Inggris aktif |
| `domisili` | list teks | `in_any` | AI | Jakarta, Bekasi |
| `custom.<key>` | boolean/number/enum/text | sesuai tipe | AI | "Punya SIM A?" |

Aturan umum:
- Tiap aturan punya `required` (wajib) atau tidak (nilai plus, ada `weight`).
- Hasil per aturan: `pass`, `fail`, `unknown`. Logika status ada di `techstack.md` bagian 2.5.
- Pencocokan teks (skill, jurusan, domisili) memakai normalisasi huruf dan **tabel alias** (misal "MS Excel" = "Excel", "Teknik Informatika" = "Informatika"). Alias dikelola per lowongan dan ada daftar bawaan.
- Kriteria custom: HRD menulis pertanyaan dan tipe jawaban. Sistem menambahkan kunci itu ke bagian `custom` di skema ekstraksi untuk batch berikutnya. CV yang sudah diekstrak tanpa kunci itu menjadi `unknown`, dan HRD bisa memilih "ekstrak ulang" (butuh upload ulang karena file tidak disimpan).
