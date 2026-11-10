-- =====================================================================
-- Seleksiin — Skema awal (Fase 1)
-- PostgreSQL 18. Semua timestamp timestamptz, DB timezone = Asia/Jakarta.
--
-- Model keamanan:
--   * Migrasi dijalankan sebagai `seleksiin` (pemilik DB / bootstrap).
--   * Runtime (API + worker) connect sebagai `seleksiin_app` (BUKAN owner),
--     sehingga RLS AKTIF. Owner sengaja tidak di-FORCE agar view agregat
--     SECURITY DEFINER bisa menghitung metadata untuk Admin.
--   * Admin TIDAK punya policy atas tabel kandidat & turunannya.
--     Admin hanya bisa lewat view `admin_job_summary` (agregat, SECURITY
--     DEFINER) dan endpoint khusus.
--   * Tiap request HRD menjalankan: SET LOCAL app.user_id / app.role.
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seleksiin_app') THEN
    CREATE ROLE seleksiin_app LOGIN;
  END IF;
END $$;
GRANT CONNECT ON DATABASE seleksiin TO seleksiin_app;
GRANT CREATE ON DATABASE seleksiin TO seleksiin_app;  -- pg-boss butuh CREATE SCHEMA
GRANT USAGE, CREATE ON SCHEMA public TO seleksiin_app;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- helper RLS (SECURITY DEFINER -> bypass RLS, hanya metadata) ----------
CREATE OR REPLACE FUNCTION public.app_uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION public.app_role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.role', true), '')
$$;

-- Fungsi yang mereferensikan tabel didefinisikan SETELAH semua tabel dibuat
-- (PostgreSQL memvalidasi body LANGUAGE sql saat CREATE FUNCTION).

-- ---------- users & sessions ----------
CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  name text NOT NULL,
  password_hash text,                       -- null kalau login Google
  google_sub text UNIQUE,
  role text NOT NULL DEFAULT 'hrd' CHECK (role IN ('admin','hrd')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- sessions sengaja TANPA RLS: cuma token hash + user_id + expiry, tanpa data kandidat.
CREATE TABLE public.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'hrd' CHECK (role IN ('admin','hrd')),  -- peran dikunci di sesi
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_expiry_idx ON public.sessions(expires_at);

-- ---------- lowongan ----------
CREATE TABLE public.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  title text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  experience_config jsonb NOT NULL DEFAULT '{"counted_types":["full_time","kontrak"],"position_alias":null}'::jsonb,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_owner_idx ON public.jobs(owner_id);

CREATE TABLE public.ownership_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  from_user uuid REFERENCES public.users(id),
  to_user uuid NOT NULL REFERENCES public.users(id),
  by_admin uuid REFERENCES public.users(id),
  reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.custom_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  key text NOT NULL,
  question text NOT NULL,
  type text NOT NULL CHECK (type IN ('boolean','number','enum','text')),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (job_id, key)
);

CREATE TABLE public.job_aliases (
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  alias_key text NOT NULL,
  canonical text NOT NULL,
  PRIMARY KEY (job_id, alias_key)
);

-- ---------- kriteria berversi ----------
CREATE TABLE public.criteria_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  version int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, version)
);

CREATE TABLE public.criteria_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id uuid NOT NULL REFERENCES public.criteria_sets(id) ON DELETE CASCADE,
  field text NOT NULL,
  op text NOT NULL,
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  required boolean NOT NULL DEFAULT true,
  weight real NOT NULL DEFAULT 0,
  sort int NOT NULL DEFAULT 0
);
CREATE INDEX criteria_rules_set_idx ON public.criteria_rules(set_id, sort);

-- ---------- batch & kandidat ----------
CREATE TABLE public.upload_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'seimbang' CHECK (mode IN ('hemat','seimbang','akurat')),
  scan_ai_enabled boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','running','paused','done','cancelled')),
  pause_reason text,
  total int NOT NULL DEFAULT 0,
  done int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  consent_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX batches_job_idx ON public.upload_batches(job_id, created_at DESC);

CREATE TABLE public.candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES public.upload_batches(id) ON DELETE CASCADE,
  source_filename text NOT NULL,
  content_hash text NOT NULL,
  name text,
  contact_enc text,                         -- AES-256-GCM, kunci di env server
  process_status text NOT NULL DEFAULT 'queued' CHECK (process_status IN ('queued','processing','done','failed')),
  read_route text CHECK (read_route IN ('text','multimodal')),
  read_status text CHECK (read_status IN ('ok','low_quality','failed')),
  fail_reason text,
  final_status text CHECK (final_status IN ('lulus','tidak_lulus','review')),
  score real NOT NULL DEFAULT 0,
  summary text,
  criteria_set_id uuid REFERENCES public.criteria_sets(id),
  anonymized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX candidates_job_status_idx ON public.candidates(job_id, final_status, created_at DESC);
CREATE INDEX candidates_batch_idx ON public.candidates(batch_id);
CREATE INDEX candidates_hash_idx ON public.candidates(job_id, content_hash);

CREATE TABLE public.temp_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  path text NOT NULL,
  size_bytes int NOT NULL,
  mime text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX temp_files_expiry_idx ON public.temp_files(expires_at);

CREATE TABLE public.extractions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  derived jsonb NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  source text NOT NULL DEFAULT 'ai' CHECK (source IN ('rule','ai')),
  confidence real,
  model text,
  prompt_version text NOT NULL DEFAULT 'v1',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX extractions_candidate_idx ON public.extractions(candidate_id, created_at DESC);

CREATE TABLE public.evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  criteria_set_id uuid NOT NULL REFERENCES public.criteria_sets(id),
  status text NOT NULL CHECK (status IN ('lulus','tidak_lulus','review')),
  score real NOT NULL DEFAULT 0,
  summary text,
  evaluated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evaluations_candidate_idx ON public.evaluations(candidate_id, evaluated_at DESC);

CREATE TABLE public.evaluation_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id uuid NOT NULL REFERENCES public.evaluations(id) ON DELETE CASCADE,
  rule_id uuid,
  field text NOT NULL,
  result text NOT NULL CHECK (result IN ('pass','fail','unknown')),
  note text NOT NULL DEFAULT ''
);
CREATE INDEX evaluation_details_eval_idx ON public.evaluation_details(evaluation_id);

CREATE TABLE public.manual_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id),
  old_status text,
  new_status text NOT NULL,
  reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reviews_candidate_idx ON public.manual_reviews(candidate_id, at DESC);

CREATE TABLE public.ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.upload_batches(id) ON DELETE CASCADE,
  candidate_id uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
  model text NOT NULL,
  route text NOT NULL CHECK (route IN ('text','multimodal')),
  tokens_in int NOT NULL DEFAULT 0,
  tokens_out int NOT NULL DEFAULT 0,
  reasoning_tokens int NOT NULL DEFAULT 0,
  cost_usd numeric(12,6) NOT NULL DEFAULT 0,
  attempt int NOT NULL DEFAULT 1,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_batch_idx ON public.ai_usage(batch_id);
CREATE INDEX ai_usage_day_idx ON public.ai_usage(at);

CREATE TABLE public.settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_at_idx ON public.audit_logs(at DESC);
CREATE INDEX audit_action_idx ON public.audit_logs(action, at DESC);

-- ---------- helper yang butuh tabel sudah ada ----------
CREATE OR REPLACE FUNCTION public.job_owner(p_job_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT owner_id FROM public.jobs WHERE id = p_job_id
$$;

CREATE OR REPLACE FUNCTION public.batch_job(p_batch_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT job_id FROM public.upload_batches WHERE id = p_batch_id
$$;

CREATE OR REPLACE FUNCTION public.candidate_job(p_candidate_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT job_id FROM public.candidates WHERE id = p_candidate_id
$$;

-- ---------- VIEW AGREGAT untuk Admin (tidak mengekspos baris kandidat) ----------
CREATE VIEW public.admin_job_summary WITH (security_barrier = true) AS
SELECT
  j.id,
  j.title,
  j.status,
  u.email AS owner_email,
  u.name AS owner_name,
  j.created_at,
  j.closed_at,
  COUNT(c.id)::bigint AS total_kandidat,
  COUNT(c.id) FILTER (WHERE c.final_status = 'lulus')::bigint AS lulus,
  COUNT(c.id) FILTER (WHERE c.final_status = 'tidak_lulus')::bigint AS tidak_lulus,
  COUNT(c.id) FILTER (WHERE c.final_status = 'review')::bigint AS review,
  COUNT(c.id) FILTER (WHERE c.process_status = 'failed')::bigint AS gagal_baca,
  COALESCE(SUM(au.cost_usd), 0)::numeric(12,6) AS biaya_usd
FROM public.jobs j
JOIN public.users u ON u.id = j.owner_id
LEFT JOIN public.candidates c ON c.job_id = j.id
LEFT JOIN public.ai_usage au ON au.batch_id = c.batch_id AND au.candidate_id = c.id
GROUP BY j.id, j.title, j.status, u.email, u.name, j.created_at, j.closed_at;

CREATE VIEW public.admin_usage_daily WITH (security_barrier = true) AS
SELECT
  (at AT TIME ZONE 'Asia/Jakarta')::date AS hari,
  model,
  route,
  COUNT(*)::bigint AS panggilan,
  SUM(tokens_in)::bigint AS tokens_in,
  SUM(tokens_out)::bigint AS tokens_out,
  SUM(reasoning_tokens)::bigint AS reasoning_tokens,
  SUM(cost_usd)::numeric(12,6) AS biaya_usd
FROM public.ai_usage
GROUP BY 1, 2, 3;

-- ---------- serah terima lowongan (SECURITY DEFINER) ----------
CREATE OR REPLACE FUNCTION public.transfer_job(
  p_job_id uuid, p_to_user uuid, p_reason text, p_admin uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_from uuid;
BEGIN
  IF public.app_role() <> 'admin' THEN
    RAISE EXCEPTION 'Hanya admin yang boleh serah terima lowongan' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Alasan serah terima wajib diisi';
  END IF;
  SELECT owner_id INTO v_from FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lowongan tidak ditemukan'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_to_user AND active) THEN
    RAISE EXCEPTION 'User tujuan tidak aktif';
  END IF;
  UPDATE public.jobs SET owner_id = p_to_user WHERE id = p_job_id;
  INSERT INTO public.ownership_transfers (job_id, from_user, to_user, by_admin, reason)
    VALUES (p_job_id, v_from, p_to_user, p_admin, p_reason);
  INSERT INTO public.audit_logs (user_id, action, entity, entity_id, meta)
    VALUES (p_admin, 'job.transfer', 'job', p_job_id,
            jsonb_build_object('from', v_from, 'to', p_to_user, 'reason', p_reason));
END;
$$;

-- ---------- RLS ----------
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.criteria_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.criteria_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upload_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.temp_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- Policy umum: pemilik lowongan (HRD) penuh; Admin tidak punya akses baris.
CREATE POLICY p_jobs_owner ON public.jobs FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND owner_id = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND owner_id = public.app_uid());

CREATE POLICY p_transfers_owner ON public.ownership_transfers FOR SELECT TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_custom_owner ON public.custom_fields FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_aliases_owner ON public.job_aliases FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_sets_owner ON public.criteria_sets FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_rules_owner ON public.criteria_rules FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND EXISTS (
    SELECT 1 FROM public.criteria_sets s WHERE s.id = set_id
      AND public.job_owner(s.job_id) = public.app_uid()))
  WITH CHECK (public.app_role() = 'hrd' AND EXISTS (
    SELECT 1 FROM public.criteria_sets s WHERE s.id = set_id
      AND public.job_owner(s.job_id) = public.app_uid()));

CREATE POLICY p_batches_owner ON public.upload_batches FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_candidates_owner ON public.candidates FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(job_id) = public.app_uid());

CREATE POLICY p_temp_owner ON public.temp_files FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

CREATE POLICY p_extractions_owner ON public.extractions FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

CREATE POLICY p_evaluations_owner ON public.evaluations FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

CREATE POLICY p_details_owner ON public.evaluation_details FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND EXISTS (
    SELECT 1 FROM public.evaluations e WHERE e.id = evaluation_id
      AND public.job_owner(public.candidate_job(e.candidate_id)) = public.app_uid()))
  WITH CHECK (public.app_role() = 'hrd' AND EXISTS (
    SELECT 1 FROM public.evaluations e WHERE e.id = evaluation_id
      AND public.job_owner(public.candidate_job(e.candidate_id)) = public.app_uid()));

CREATE POLICY p_reviews_owner ON public.manual_reviews FOR ALL TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid())
  WITH CHECK (public.app_role() = 'hrd' AND public.job_owner(public.candidate_job(candidate_id)) = public.app_uid());

CREATE POLICY p_usage_owner ON public.ai_usage FOR SELECT TO seleksiin_app
  USING (public.app_role() = 'hrd' AND public.job_owner(public.batch_job(batch_id)) = public.app_uid());

-- Admin: metadata + kelola user + settings + audit. TIDAK ada policy kandidat.
CREATE POLICY p_users_self ON public.users FOR SELECT TO seleksiin_app
  USING (id = public.app_uid());
CREATE POLICY p_users_admin ON public.users FOR ALL TO seleksiin_app
  USING (public.app_role() = 'admin') WITH CHECK (public.app_role() = 'admin');

CREATE POLICY p_settings_read ON public.settings FOR SELECT TO seleksiin_app
  USING (true);
CREATE POLICY p_settings_admin ON public.settings FOR ALL TO seleksiin_app
  USING (public.app_role() = 'admin') WITH CHECK (public.app_role() = 'admin');

CREATE POLICY p_audit_admin ON public.audit_logs FOR SELECT TO seleksiin_app
  USING (public.app_role() = 'admin');
CREATE POLICY p_audit_self ON public.audit_logs FOR SELECT TO seleksiin_app
  USING (public.app_role() = 'hrd' AND user_id = public.app_uid());

-- ---------- grants ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO seleksiin_app;
GRANT SELECT ON public.admin_job_summary, public.admin_usage_daily TO seleksiin_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO seleksiin_app;
GRANT EXECUTE ON FUNCTION public.app_uid(), public.app_role(), public.job_owner(uuid),
  public.batch_job(uuid), public.candidate_job(uuid), public.transfer_job(uuid, uuid, text, uuid) TO seleksiin_app;

-- ---------- settings awal (keputusan terbuka plan.md §7) ----------
INSERT INTO public.settings (key, value) VALUES
  ('model_fast', '"ag/gemini-3.8-flash"'::jsonb),
  ('model_strong', '"ag/gemini-3.1-pro-high"'::jsonb),
  ('concurrency', '3'::jsonb),
  ('ttl_temp_hours', '48'::jsonb),
  ('retention_days', '90'::jsonb),
  ('budget_limit', '25'::jsonb),
  ('max_file_mb', '5'::jsonb),
  ('max_pages', '8'::jsonb),
  ('disk_warn_pct', '80'::jsonb),
  ('disk_block_pct', '90'::jsonb),
  ('consent_required', 'true'::jsonb),
  ('prompt_version', '"extract-v1"'::jsonb)
ON CONFLICT (key) DO NOTHING;
