-- Peran dikunci di sesi (mencegah privilege escalation lewat path/query di DEV MODE).
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'hrd'
  CHECK (role IN ('admin','hrd'));

-- Sesama lama (sebelum kolom ada) diberi peran dari tabel users.
UPDATE public.sessions s SET role = u.role FROM public.users u WHERE u.id = s.user_id AND s.role = 'hrd';
