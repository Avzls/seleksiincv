import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { ToastProvider } from '@/components/toast';

/**
 * Alamat publik. Saat build di server nilainya datang dari `.env.production`;
 * di komputer sendiri jatuh ke domain produksi supaya tautan absolut pada kartu
 * pratinjau tetap benar.
 */
const ALAMAT = process.env.APP_URL?.startsWith('http')
  ? process.env.APP_URL.replace(/\/$/, '')
  : 'https://seleksi.buatincv.ai.id';

const JUDUL = 'Seleksiin — Screening CV Otomatis untuk HRD';
const RINGKASAN =
  'Seleksiin menyaring CV secara massal: tiap berkas dinilai terhadap kriteria lowongan, hasilnya bertahap, dan setiap keputusan menyimpan buktinya. Menghemat token AI 84–94% dibanding membaca ulang seluruh CV.';

export const metadata: Metadata = {
  metadataBase: new URL(ALAMAT),
  title: {
    default: JUDUL,
    template: '%s · Seleksiin',
  },
  description: RINGKASAN,
  applicationName: 'Seleksiin',
  generator: 'Next.js',
  keywords: [
    'screening CV',
    'seleksi kandidat',
    'rekrutmen otomatis',
    'HRD',
    'ATS Indonesia',
    'penilaian CV',
    'sistem seleksi karyawan',
  ],
  authors: [{ name: 'Seleksiin' }],
  creator: 'Seleksiin',
  publisher: 'Seleksiin',
  category: 'business',
  alternates: { canonical: '/' },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'id_ID',
    url: '/',
    siteName: 'Seleksiin',
    title: JUDUL,
    description: RINGKASAN,
    images: [
      {
        url: '/og.png',
        width: 1200,
        height: 630,
        alt: 'Seleksiin — screening CV otomatis untuk tim HRD',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: JUDUL,
    description: RINGKASAN,
    images: ['/og.png'],
  },
  appleWebApp: {
    capable: true,
    title: 'Seleksiin',
    statusBarStyle: 'default',
  },
  formatDetection: { telephone: false, email: false, address: false },
};

/**
 * `viewportFit: 'cover'` memberi tahu peramban ponsel untuk memakai seluruh
 * layar; tanpa itu `env(safe-area-inset-*)` selalu 0 dan bilah navigasi bawah
 * bisa tertutup garis gestur iPhone.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#050c17' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}