import type { MetadataRoute } from 'next';

/** Manifest PWA ringan: cukup agar ikon dan nama aplikasi benar saat dipasang. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Seleksiin — Screening CV Otomatis',
    short_name: 'Seleksiin',
    description:
      'Screening CV massal untuk tim HRD: hasil per CV, bertahap, dan bisa diaudit.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f8fb',
    theme_color: '#005caa',
    lang: 'id',
    icons: [
      { src: '/logo-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/logo.png', sizes: '512x512', type: 'image/png' },
      { src: '/logo.png', sizes: 'any', type: 'image/png', purpose: 'maskable' },
    ],
  };
}