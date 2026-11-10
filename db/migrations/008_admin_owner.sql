-- 008: akun berperan ADMIN juga boleh menggarap lowongan MILIKNYA SENDIRI.
--
-- Sebelum ini semua policy pemilik mensyaratkan `app_role() = 'hrd'`, sehingga
-- akun admin tidak bisa membuat lowongan sama sekali: antarmuka tetap
-- menampilkan tombolnya, tetapi INSERT ditolak RLS dan berakhir sebagai 500.
-- Persis itu yang terjadi di produksi (log: `new row violates row-level
-- security policy for table "jobs"`) karena kedua akun di sana berperan admin.
--
-- Yang berubah HANYA daftar peran yang diizinkan. Syarat kepemilikan
-- (`owner_id = app_uid()`, `job_owner(job_id) = app_uid()`, dan seterusnya)
-- tetap utuh, jadi admin tetap TIDAK bisa membaca lowongan/kandidat milik HRD
-- lain: pemisahan data antar-pengguna masih dijamin database, bukan sekadar
-- disembunyikan di antarmuka.

DROP POLICY IF EXISTS p_jobs_owner ON public.jobs;
CREATE POLICY p_jobs_owner ON public.jobs FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND owner_id = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND owner_id = public.app_uid());

DROP POLICY IF EXISTS p_transfers_owner ON public.ownership_transfers;
CREATE POLICY p_transfers_owner ON public.ownership_transfers FOR SELECT TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_custom_owner ON public.custom_fields;
CREATE POLICY p_custom_owner ON public.custom_fields FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_aliases_owner ON public.job_aliases;
CREATE POLICY p_aliases_owner ON public.job_aliases FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_sets_owner ON public.criteria_sets;
CREATE POLICY p_sets_owner ON public.criteria_sets FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_rules_owner ON public.criteria_rules;
CREATE POLICY p_rules_owner ON public.criteria_rules FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND EXISTS (
    SELECT 1 FROM public.criteria_sets s WHERE s.id = set_id
      AND public.job_owner(s.job_id) = public.app_uid()))
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND EXISTS (
    SELECT 1 FROM public.criteria_sets s WHERE s.id = set_id
      AND public.job_owner(s.job_id) = public.app_uid()));

DROP POLICY IF EXISTS p_batches_owner ON public.upload_batches;
CREATE POLICY p_batches_owner ON public.upload_batches FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_candidates_owner ON public.candidates;
CREATE POLICY p_candidates_owner ON public.candidates FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(job_id) = public.app_uid());

DROP POLICY IF EXISTS p_temp_owner ON public.temp_files;
CREATE POLICY p_temp_owner ON public.temp_files FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

DROP POLICY IF EXISTS p_extractions_owner ON public.extractions;
CREATE POLICY p_extractions_owner ON public.extractions FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

DROP POLICY IF EXISTS p_evaluations_owner ON public.evaluations;
CREATE POLICY p_evaluations_owner ON public.evaluations FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

DROP POLICY IF EXISTS p_details_owner ON public.evaluation_details;
CREATE POLICY p_details_owner ON public.evaluation_details FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND EXISTS (
    SELECT 1 FROM public.evaluations e WHERE e.id = evaluation_id
      AND public.job_owner(public.candidate_job(e.candidate_id)) = public.app_uid()))
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND EXISTS (
    SELECT 1 FROM public.evaluations e WHERE e.id = evaluation_id
      AND public.job_owner(public.candidate_job(e.candidate_id)) = public.app_uid()));

DROP POLICY IF EXISTS p_reviews_owner ON public.manual_reviews;
CREATE POLICY p_reviews_owner ON public.manual_reviews FOR ALL TO seleksiin_app
  USING (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() IN ('hrd', 'admin') AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());
