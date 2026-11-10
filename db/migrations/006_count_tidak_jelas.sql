-- CV Indonesia sering tidak menulis status kerja (tetap/kontrak/magang/freelance).
-- Sebelum perubahan ini, entri seperti itu otomatis di luar hitungan sehingga
-- `pengalaman_bulan` bisa jadi 0 walaupun CV berisi bertahun-tahun kerja.
--
-- Sekarang `tidak_jelas` adalah jenis yang bisa dipilih HRD dan IKUT dihitung
-- secara bawaan. Tambahkan kunci itu ke konfigurasi lowongan yang sudah ada;
-- HRD tetap bisa mematikannya di tab Kriteria → Konfigurasi pengalaman.
--
-- Idempoten: baris yang sudah punya `tidak_jelas` tidak disentuh.

UPDATE public.jobs
SET experience_config = jsonb_set(
      experience_config,
      '{counted_types}',
      (experience_config -> 'counted_types') || '["tidak_jelas"]'::jsonb
    )
WHERE experience_config IS NOT NULL
  AND experience_config ? 'counted_types'
  AND jsonb_typeof(experience_config -> 'counted_types') = 'array'
  AND NOT (experience_config -> 'counted_types') ? 'tidak_jelas';
