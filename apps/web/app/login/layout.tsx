import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/**
 * Halaman masuk tidak perlu diindeks mesin pencari: isinya satu tombol, dan
 * lebih baik pengunjung dari Google mendarat di halaman penjelasan.
 */
export const metadata: Metadata = {
  title: 'Masuk',
  description: 'Masuk ke Seleksiin dengan akun Google untuk mulai menyaring CV.',
  alternates: { canonical: '/login' },
  robots: { index: false, follow: false },
  openGraph: {
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Seleksiin' }],
    title: 'Masuk · Seleksiin',
    description: 'Masuk ke Seleksiin dengan akun Google.',
    url: '/login',
  },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}