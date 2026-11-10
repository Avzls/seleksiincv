import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { ToastProvider } from '@/components/toast';

export const metadata: Metadata = {
  title: 'Seleksiin — Screening CV Otomatis',
  description:
    'Screening CV bulk untuk HRD. Hasil per CV, bertahap, dan bisa diaudit.',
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
  themeColor: '#ffffff',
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