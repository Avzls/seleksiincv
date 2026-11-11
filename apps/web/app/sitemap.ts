import type { MetadataRoute } from 'next';

/** Halaman publik saja; sisanya butuh login sehingga tidak layak masuk peta situs. */
export default function sitemap(): MetadataRoute.Sitemap {
  const alamat = process.env.APP_URL?.startsWith('http')
    ? process.env.APP_URL.replace(/\/$/, '')
    : 'https://seleksi.buatincv.ai.id';
  const sekarang = new Date();

  return [
    { url: alamat, lastModified: sekarang, changeFrequency: 'monthly', priority: 1 },
    { url: `${alamat}/license`, lastModified: sekarang, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${alamat}/dmca`, lastModified: sekarang, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${alamat}/terms`, lastModified: sekarang, changeFrequency: 'yearly', priority: 0.4 },
    { url: `${alamat}/privacy`, lastModified: sekarang, changeFrequency: 'yearly', priority: 0.4 },
  ];
}