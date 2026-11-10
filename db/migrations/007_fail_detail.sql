-- Alasan teknis kegagalan baca, dipisah dari `fail_reason`.
--
-- `fail_reason` sengaja ramah HRD ("CV tidak dapat dibaca. Periksa file asli."),
-- tetapi teks itu menyembunyikan penyebab sebenarnya: halaman gagal dirender,
-- AI membalas bentuk data yang tidak sesuai skema, kutipan bukti tidak ada di
-- teks, dan seterusnya. Tanpa detail, kegagalan tidak bisa ditelusuri setelah
-- berkas sementara dihapus.
--
-- `fail_detail` menyimpan penyebab persisnya untuk diagnosis. Boleh berisi
-- potongan keluaran AI, jadi JANGAN pernah dikirim ke notifikasi/ntfy.

ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS fail_detail text;