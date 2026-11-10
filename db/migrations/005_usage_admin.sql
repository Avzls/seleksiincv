-- 005_usage_admin.sql
--
-- Masalah: policy p_usage_owner pada public.ai_usage hanya mengizinkan
-- app_role()='hrd' untuk baris miliknya sendiri. Akibatnya dashboard admin
-- (/admin/usage) selalu melihat nol pada `total` dan `per_lowongan`,
-- walaupun tabelnya berisi data.
--
-- Admin memang tidak boleh melihat data kandidat, tetapi agregat biaya
-- (jumlah panggilan, token, dan USD per model/route/lowongan) bukan data
-- pribadi. Solusinya: view SECURITY DEFINER yang hanya mengekspos agregat,
-- lalu beri akses SELECT ke admin. Tabel dasarnya tetap tertutup.

BEGIN;

-- ---------------------------------------------------------------- view agregat
CREATE OR REPLACE VIEW public.admin_usage_totals AS
SELECT COALESCE(SUM(au.cost_usd), 0)::float8      AS biaya_usd,
       COALESCE(SUM(au.tokens_in), 0)::bigint     AS tokens_in,
       COALESCE(SUM(au.tokens_out), 0)::bigint    AS tokens_out,
       COALESCE(SUM(au.reasoning_tokens), 0)::bigint AS reasoning_tokens,
       count(*)::bigint                           AS panggilan
FROM public.ai_usage au;

-- Biaya per lowongan, tanpa menyebut satu pun kandidat.
CREATE OR REPLACE VIEW public.admin_usage_per_job AS
SELECT j.id,
       j.title,
       COALESCE(SUM(au.cost_usd), 0)::float8   AS biaya_usd,
       count(au.id)::bigint                    AS panggilan
FROM public.jobs j
LEFT JOIN public.upload_batches b ON b.job_id = j.id
LEFT JOIN public.ai_usage au ON au.batch_id = b.id
GROUP BY j.id, j.title;

-- View dimiliki pemilik skema (bukan seleksiin_app), jadi RLS pada ai_usage
-- tidak berlaku saat view dieksekusi. Batasi hanya SELECT.
REVOKE ALL ON public.admin_usage_totals FROM PUBLIC;
REVOKE ALL ON public.admin_usage_per_job FROM PUBLIC;
GRANT SELECT ON public.admin_usage_totals, public.admin_usage_per_job TO seleksiin_app;

COMMIT;