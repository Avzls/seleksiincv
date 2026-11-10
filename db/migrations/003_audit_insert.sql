-- =====================================================================
-- Seleksiin — policy INSERT untuk audit_logs (Fase 1)
--
-- 001_init.sql hanya memberi policy SELECT pada audit_logs. Padahal
-- `auditTx()` (dipanggil di dalam transaksi ber-RLS `withUser`) melakukan
-- INSERT. Tanpa policy INSERT, SETIAP aksi HRD yang diaudit (buat lowongan,
-- simpan kriteria, override, dll.) gagal dengan "new row violates row-level
-- security policy". Bug ini baru ketahuan saat route Fase 1 dipasang.
--
-- Aturan: user hanya boleh mencatat aksi atas dirinya sendiri; admin boleh
-- mencatat aksi apa pun (termasuk aksi sistem dengan user_id NULL tidak
-- dipakai di sini — aksi sistem lewat systemPool/owner).
-- =====================================================================

CREATE POLICY p_audit_insert ON public.audit_logs FOR INSERT TO seleksiin_app
  WITH CHECK (
    public.app_role() = 'admin'
    OR (public.app_role() = 'hrd' AND user_id = public.app_uid())
  );

-- Worker menulis ai_usage lewat koneksi owner (systemPool), tapi siapkan
-- policy INSERT juga supaya RLS tetap konsisten kalau suatu hari worker
-- dipindah ke role app.
CREATE POLICY p_usage_insert ON public.ai_usage FOR INSERT TO seleksiin_app
  WITH CHECK (true);

-- Session cleanup (retention) menghapus sesi kadaluarsa lewat systemPool.
-- Tidak ada RLS pada sessions, jadi tidak perlu policy.
