# Spesifikasi API (REST + SSE) — Seleksiin

Base path: `/api/v1`. Format JSON. Auth: cookie sesi `httpOnly` (`seleksiin_sid`).
Semua endpoint butuh login, kecuali yang ditandai publik.

Dokumen ini adalah **kontrak yang berlaku di kode**, bukan rencana. Setiap baris
di sini sudah dijalankan oleh `pnpm test:e2e` (39 pemeriksaan) dan `pnpm smoke`.

## 1. Konvensi

- **Peran:** `hrd` (pemilik data) dan `admin` (metadata & agregat saja).
  Admin **tidak** bisa membaca lowongan, kandidat, atau ekstraksi milik HRD —
  RLS menolaknya di lapisan database dan route mengembalikan `404`.
- **Paginasi:** cursor. `?limit=50&cursor=<opaque>` →
  `{ items: [...], nextCursor: string | null }`.
- **Kesalahan:** selalu berbentuk
  ```json
  { "error": { "code": "VALIDATION", "message": "teks", "details": {} } }
  ```
  Kode: `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404),
  `VALIDATION` (400), `CONFLICT` (409), `DISK_FULL` (507),
  `BUDGET_EXCEEDED` (402), `BATCH_PAUSED` (409).
- **Status:**
  - `candidate.process_status`: `queued | processing | done | failed`
  - `candidate.read_status`: `ok | low_quality | failed`
  - `candidate.final_status`: `lulus | tidak_lulus | review`
  - `batch.status`: `uploading | running | paused | done | cancelled`
  - `job.status`: `aktif | ditutup`
- **Waktu:** semua timestamp ISO-8601 UTC; tampilan dikonversi ke
  `Asia/Jakarta` (WIB) di sisi web. `?days=` dihitung terhadap tanggal WIB.

## 2. Kesehatan & Auth

| Method | Path | Ket | Kode sukses |
|---|---|---|---|
| GET | `/health` | publik | 200 `{ok, app, tz, dev_mode, sse_clients, uptime, version}` |
| GET | `/auth/google` | publik, mulai OAuth; `?origin=<origin>&next=<path>` (origin disaring daftar putih) | 302 ke Google |
| GET | `/auth/google/callback` | publik, alamat balik | 302 + set cookie |
| POST | `/auth/dev-role` | hanya `DEV_MODE=true` | 200 `{me}` |
| POST | `/auth/logout` | A,H | 200 |
| GET | `/me` | A,H | 200 `{id, email, name, role, google_linked}` |

`GET /auth/google` mengembalikan `302` ke `accounts.google.com`. `redirect_uri`
disusun dari `origin` pada query (bila termasuk daftar putih `APP_URL` +
`OAUTH_ORIGINS`), atau dari `X-Forwarded-Host`/`APP_URL`. `?next=` harus diawali
`/` agar tidak dipakai sebagai pengalihan keluar.

`POST /auth/dev-role` body `{ role: "hrd" | "admin" }`. Hanya aktif saat
`DEV_MODE=true`; di produksi (`NODE_ENV=production`) endpoint ini menjawab `404`.

## 3. Lowongan

| Method | Path | Peran | Ket |
|---|---|---|---|
| GET | `/jobs` | H | Daftar milik sendiri + ringkasan status (`?q=`, `?status=`) |
| POST | `/jobs` | H | Body `{title, deskripsi?, lokasi?}` → **200** `{id, title, ...}` |
| GET | `/jobs/:id` | H | Detail + hitungan lulus/review/tidak_lulus |
| PATCH | `/jobs/:id` | H | Ubah judul/deskripsi |
| DELETE | `/jobs/:id` | H | Hapus lowongan + seluruh data turunannya |
| GET | `/jobs/:id/events` | H | **SSE** — lihat §8 |

`POST /jobs` menjawab **200**, bukan 201.

## 4. Kriteria

| Method | Path | Peran | Ket |
|---|---|---|---|
| GET | `/criteria/catalog` | H | 10 bidang standar + tipe, operator, opsi enum |
| GET | `/jobs/:id/criteria` | H | Versi aktif `{version, rules}` |
| PUT | `/jobs/:id/criteria` | H | Simpan = **versi baru**. Body `{rules:[{field,op,value,required,weight}]}` |
| POST | `/jobs/:id/simulate` | H | Coba kriteria pada kandidat yang ada, **tanpa AI** |
| POST | `/jobs/:id/re-evaluate` | H | Nilai ulang semua kandidat dengan kriteria aktif, **tanpa AI** → `{dinilai: n, ai_calls: 0}`. Sekaligus menyegarkan `derived` tersimpan memakai `experience_config` lowongan |
| GET | `/jobs/:id/aliases` | H | `{items:[{alias_key, canonical}]}` — `alias_key` sudah lowercase |
| PUT | `/jobs/:id/aliases` | H | Body `{items:[{alias, canonical}]}` → `{items: <jumlah>}` |

Simpan kriteria selalu menaikkan versi; evaluasi lama tetap tersimpan bersama
`criteria_set_id`-nya sehingga hasil bisa direproduksi. Menyimpan kriteria
**tidak** otomatis menilai ulang kandidat: panggil `POST /jobs/:id/re-evaluate`
supaya keputusan ikut memakai versi baru.

Konfigurasi pengalaman hidup di `jobs.experience_config`:
`{counted_types: [...] , position_alias}`. `counted_types` menerima
`full_time | kontrak | magang | freelance | tidak_jelas`; hanya jenis yang
terdaftar yang menyumbang `pengalaman_bulan`. Bawaan proyek:
`["full_time","kontrak","tidak_jelas"]`.

Catatan pada `in_any` mengikuti hasil: cocok → `Cocok: <yang terbaca>.`,
tidak cocok → `Tidak cocok: <yang terbaca> — dicari <syarat>.`

## 5. Batch & unggah

| Method | Path | Ket |
|---|---|---|
| GET | `/jobs/:id/batches` | Riwayat batch |
| POST | `/jobs/:id/batches` | Body `{mode: "ats"\|"design"\|"scan", scan_ai_enabled?, consent: true}` → **201** `{id, status:"uploading", total, done, failed, consent_at}` |
| GET | `/batches/:id` | Status batch |
| POST | `/batches/:id/files` | multipart, field `files` → **201** `{hasil:[{candidate_id, duplicate, disk_warning}]}`. Duplikat → **200** dengan pesan |
| POST | `/batches/:id/start` | Antrekan kandidat `queued` → `{queued: n}` |
| POST | `/batches/:id/pause` | Body `{reason?}` |
| POST | `/batches/:id/resume` | Lanjut dari jeda |
| POST | `/batches/:id/cancel` | Batalkan sisa antrean |
| POST | `/batches/:id/retry` | Ulangi kandidat `failed` |
| POST | `/batches/:id/retry/:candidateId` | Ulangi satu kandidat |

`consent` wajib `true`; tanpanya → `400 VALIDATION`. Berkas non-CV ditolak
`400 VALIDATION`. Berkas dengan `content_hash` yang sama pada lowongan yang
sama **tidak** dibuatkan kandidat baru dan tidak masuk antrean.

## 6. Kandidat, override, ekspor

| Method | Path | Ket |
|---|---|---|
| GET | `/jobs/:id/candidates` | Filter `?status=lulus\|review\|tidak_lulus`, `?q=`, paginasi |
| GET | `/candidates/:id` | Detail: ekstraksi + evaluasi + jejak review + `experience_config` lowongan. `derived` pada respons **dihitung ulang saat dibaca**, bukan salinan hasil ekstraksi |
| POST | `/candidates/:id/override` | Body `{new_status, reason}` → `{ok:true}`; menulis `manual_reviews` |
| POST | `/candidates/bulk-override` | Body `{ids:[], new_status, reason}` → `{diubah: n}` |
| POST | `/candidates/:id/retry` | Baca ulang satu CV. Tanpa body: memakai file sementara yang masih ada. Dengan `multipart/form-data` `file=`: berkas dikirim ulang (dipakai bila file sementara sudah disapu) → `{id, batch_id, queued}`. `409 CONFLICT` bila tidak ada berkas dan file sementara sudah hilang |
| DELETE | `/candidates/:id` | Hapus kandidat + ekstraksi/evaluasi/review/berkas sementara → `{id, dihapus:true}` |
| POST | `/candidates/bulk-delete` | Body `{ids:[]}` (maks 500) → `{dihapus: n}` |
| GET | `/jobs/:id/review-queue` | Kandidat berstatus `review` |
| POST | `/jobs/:id/exports` | Buat berkas CSV → `{id, rows}` |
| GET | `/exports/:id` | Unduh CSV (`text/csv`) |

Format CSV: diawali BOM `EF BB BF`, baris dipisah `CRLF`, **setiap** sel
dikutip ganda. Header:
`"Nama","File Asli","Status","Skor","Stat…` — lihat `scripts/smoke.ts` untuk
daftar lengkap.

Tidak ada kolom `is_override`; sumber kebenaran override adalah baris di
`manual_reviews` (`id, candidate_id, user_id, old_status, new_status, reason, at`).

### Baca ulang & hapus

`POST /candidates/:id/retry` memanggil AI **sekali lagi** untuk satu CV. CV asli
tidak disimpan, jadi berkasnya hanya tersedia selama `TTL_TEMP_HOURS`. Bila file
sementara sudah disapu, endpoint menjawab `409` dan berkas harus dikirim ulang
lewat `multipart/form-data` (`file=`) dalam permintaan yang sama.

Sebelum bacaan baru masuk, ekstraksi dan evaluasi lama kandidat itu dihapus
(tidak ada dua kebenaran), lalu CV dipindah ke **batch baru berisi satu
kandidat** — batch lamanya sudah `done` dan worker menolak memproses batch yang
selesai. Riwayat `manual_reviews` tetap disimpan.

`DELETE /candidates/:id` menghapus kandidat beserta ekstraksi, evaluasi, detail,
riwayat review, dan berkas sementaranya; hitungan `upload_batches`
(`total/done/failed`) dikurangi agar progres tidak melebihi isinya.

### Gagal Baca dan penyebabnya

Kandidat dengan `process_status=failed` menyimpan dua teks:

- `fail_reason` — kalimat ramah untuk HRD ("CV tidak dapat dibaca…").
- `fail_detail` — penyebab teknis tiap percobaan, berurutan:
  `percobaan 1 (<model>): … | percobaan 2 (<model>): …`. Bisa berisi potongan
  keluaran AI, jadi jangan pernah diteruskan ke notifikasi. Hanya dikirim pada
  `GET /candidates/:id` dan ditampilkan di layar sebagai lipatan "Kenapa gagal
  (teknis)".

Kalau **semua** percobaan gagal karena penyedia menolak (401/403/404/429,
"service has been disabled", model tidak ada), `fail_reason` berbunyi
"Layanan AI sedang menolak permintaan…" dan antarmuka memberi label
**Gagal Sistem**, bukan Gagal Baca — CV-nya tidak perlu diunggah ulang. Model
yang ditolak permanen tidak dicoba lagi sampai proses worker dimulai ulang;
`AI_MODEL_STRONG` boleh berisi beberapa model dipisah koma dan dicoba
berurutan.

Sebelum disimpan, keluaran AI **dirapikan bentuknya** tanpa menebak isi: jenjang
`SMK`/`MA` → `SMA`, jenis pekerjaan `organisasi`/`kepanitiaan` → `tidak_jelas`,
`"3,70"` → `3.70`, bahasa berbentuk teks → `{nama, level}`, tanggal
`JAN 2019` → `2019-01`. Ini yang dulu membuat CV yang isinya jelas tetap
berakhir *Gagal Baca* hanya karena satu nilai tidak persis sama dengan enum.

Verifikasi kutipan bukti kini tidak lagi membuang seluruh CV: bila **sebagian**
kutipan tidak ditemukan, data tetap dipakai dan diberi catatan yang membuat
kandidat masuk **Perlu Review**. Yang tetap ditolak hanya hasil yang **semua**
kutipannya tidak ada di teks CV — itu tanda data dikarang.

## 7. Admin (peran `admin`)

| Method | Path | Ket |
|---|---|---|
| GET | `/admin/summary` | Ringkasan: lowongan, kandidat, biaya, disk |
| GET | `/admin/usage` | `?days=30` → `{harian:[], total:{biaya_usd, tokens_in, tokens_out, reasoning_tokens, panggilan}, per_lowongan:[]}` |
| GET | `/admin/system` | `{queue, disk, temp_files, worker:{state, host, pid, heartbeat, concurrency, aktif}}` |
| GET | `/admin/jobs` | Semua lowongan lintas pemilik (metadata: pemilik, status, hitungan, biaya) |
| POST | `/admin/jobs/:id/transfer` | Body `{to_user_id, reason}` → memindah kepemilikan (`transfer_job()` + audit `job.transfer`) |
| GET | `/admin/users` | Daftar pengguna |
| POST | `/admin/users/:id/role` | Ubah peran |
| GET | `/admin/settings` | `{items, kunci_diizinkan, tz}` — 12 kunci |
| PUT | `/admin/settings` | Body **flat** `{kunci: nilai, ...}` → diterapkan + audit `settings.update` |
| GET | `/admin/audit-logs` | `?limit=&aksi=&from=&to=` — **bukan** `/admin/audit` |

Kunci settings yang diizinkan: `model_fast`, `model_strong`, `prompt_version`,
`concurrency`, `max_file_mb`, `max_pages`, `budget_limit_usd`, `disk_warn_pct`,
`disk_block_pct`, `ttl_temp_hours`, `retention_days`, `consent_required`.

`worker.state` bernilai `hidup`, `hidup (tanpa worker extract-cv)`, atau
`mati` — dibaca dari `pgboss.instance.workers` (jsonb) + kesegaran
`heartbeat_on`, bukan dari tabel `workers` yang tidak ada di pg-boss v12.

Agregat biaya dibaca dari view `admin_usage_totals` dan `admin_usage_per_job`
(migrasi 005) karena RLS `ai_usage` tidak memberi baris apa pun kepada admin.

## 8. SSE — `GET /jobs/:id/events`

`Content-Type: text/event-stream`. Kirim ulang otomatis di sisi klien.
Event yang dikirim:

| Event | Data |
|---|---|
| `hello` | `{job_id, awal: true}` saat koneksi dibuka |
| `batch.progress` | `{batch_id, total, done, failed, status}` |
| `batch.paused` | `{batch_id, reason}` |
| `candidate.done` | `{candidate_id, final_status, score}` |
| `batch.done` | `{batch_id, total, done, failed}` |

Di balik nginx wajib `proxy_buffering off` (lihat `deploy/nginx.conf`),
kalau tidak event tertahan dan UI terlihat macet.

## 9. Ringkasan alur satu screening

```
POST /jobs                       → 200 {id}
PUT  /jobs/:id/criteria          → versi 1
POST /jobs/:id/batches           → 201 {id}
POST /batches/:id/files          → 201, kandidat queued
POST /batches/:id/start          → {queued:n}
GET  /jobs/:id/events            → SSE progress … batch.done
GET  /jobs/:id/candidates        → hasil
POST /candidates/:id/override    → keputusan manusia
GET  /jobs/:id/exports + /exports/:id → CSV
```