-- 009: relasi keahlian yang TIDAK diketahui tabel statis, dinilai AI sekali lalu
-- disimpan supaya panggilan berikutnya gratis dan hasilnya konsisten.
--
-- Latar: `packages/shared/src/skills.ts` memuat pengetahuan umum bidang IT
-- (Rust/Golang mencakup SQL/PHP, Kubernetes mencakup Docker, dan seterusnya).
-- Untuk bidang lain tabel itu kosong, sehingga sistem kembali membandingkan teks
-- apa adanya. Tabel ini adalah jalan tengah: hanya pasangan (syarat, keahlian)
-- yang benar-benar tidak bisa diputuskan tabel statis yang ditanyakan ke AI,
-- jawabannya disimpan di sini, dan penilaian berikutnya memakai jawaban itu.
--
-- Sifat tabel: pengetahuan GLOBAL, bukan milik pengguna. Karena itu RLS diberi
-- satu policy baca-saja untuk runtime; penulisan dilakukan koneksi owner
-- (systemPool) dari worker/API, bukan dari sesi HRD.

CREATE TABLE IF NOT EXISTS public.skill_relasi (
  syarat   text NOT NULL,
  milik    text NOT NULL,
  mencakup boolean NOT NULL,
  alasan   text,
  model    text,
  dibuat   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (syarat, milik)
);

COMMENT ON TABLE public.skill_relasi IS
  'Penilaian "apakah keahlian X mencakup Y" untuk pasangan yang tidak ada di tabel statis. Diisi otomatis (AI) dan dipakai ulang.';

ALTER TABLE public.skill_relasi ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_relasi_read ON public.skill_relasi;
CREATE POLICY p_relasi_read ON public.skill_relasi FOR SELECT TO seleksiin_app
  USING (true);

GRANT SELECT ON public.skill_relasi TO seleksiin_app;
