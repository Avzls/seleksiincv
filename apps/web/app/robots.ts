import type { MetadataRoute } from 'next';

/**
 * Hanya halaman publik yang boleh dirayapi. Dashboard, lowongan, dan panel
 * admin semuanya di balik login Google, jadi tidak ada gunanya diindeks —
 * dan isinya memang data kandidat yang tidak boleh masuk mesin pencari.
 */
export default function robots(): MetadataRoute.Robots {
  const alamat = process.env.APP_URL?.startsWith('http')
    ? process.env.APP_URL.replace(/\/$/, '')
    : 'https://seleksi.buatincv.ai.id';

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/admin/', '/jobs/', '/login', '/api/'],
      },
    ],
    sitemap: `${alamat}/sitemap.xml`,
    // `host` hanya menerima nama host, tanpa skema (spesifikasi Yandex).
    host: new URL(alamat).host,
  };
}