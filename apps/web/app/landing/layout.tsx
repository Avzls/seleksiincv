import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Seleksiin — CV dibuat untuk manusia, dibaca mesin',
  description:
    'Seleksiin mengubah tiap CV jadi data terstruktur yang bisa diaudit: hemat token 84–94%, hasil per CV, dan setiap keputusan menyimpan buktinya.',
};

export default function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {/* Font khusus halaman ini: Inter untuk UI, Newsreader untuk judul,
          IBM Plex Mono untuk kode dan label kecil. */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link
        rel="preconnect"
        href="https://fonts.gstatic.com"
        crossOrigin="anonymous"
      />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Inter:wght@300;400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap"
      />
      {children}
    </>
  );
}