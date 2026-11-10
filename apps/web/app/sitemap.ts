import type { MetadataRoute } from 'next';

/** Halaman publik saja; sisanya butuh login sehingga tidak layak masuk peta situs. */
export default function sitemap(): MetadataRoute.Sitemap {
  const alamat = process.env.APP_URL?.startsWith('http')
    ? process.env.APP_URL.replace(/\/$/, '')
    : 'https://seleksi.buatincv.ai.id';
  const sekarang = new Date();

  return [
    { url: `${alamat}/landing`, lastModified: sekarang, changeFrequency: 'monthly', priority: 1 },
    { url: `${alamat}/`, lastModified: sekarang, changeFrequency: 'monthly', priority: 0.6 },
  ];
}