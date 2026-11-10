-- 004: memperbaiki penghapusan lowongan.
--
-- `evaluations.criteria_set_id` semula REFERENCES criteria_sets(id) tanpa aksi
-- ON DELETE. Saat lowongan dihapus, criteria_sets ikut CASCADE, tetapi baris
-- evaluations masih menunjuk ke set tersebut sehingga Postgres menolak dengan
-- pelanggaran foreign key. Evaluasi memang milik kandidat (yang ikut terhapus),
-- jadi CASCADE di sini konsisten: hapus versi kriteria = hapus evaluasi versi itu.
--
-- Idempoten: hanya bertindak bila constraint lama masih ada.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.evaluations'::regclass
      AND conname = 'evaluations_criteria_set_id_fkey'
      AND confdeltype <> 'c'
  ) THEN
    ALTER TABLE public.evaluations DROP CONSTRAINT evaluations_criteria_set_id_fkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.evaluations'::regclass
      AND conname = 'evaluations_criteria_set_id_fkey'
  ) THEN
    ALTER TABLE public.evaluations
      ADD CONSTRAINT evaluations_criteria_set_id_fkey
      FOREIGN KEY (criteria_set_id) REFERENCES public.criteria_sets(id) ON DELETE CASCADE;
  END IF;
END $$;
