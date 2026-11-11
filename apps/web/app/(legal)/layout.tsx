import type { ReactNode } from 'react';
import Link from 'next/link';
import './legal.css';

/** Bingkai bersama untuk semua halaman legal: tenang, terbaca, dan ringan. */
export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="legal">
      <header className="legal-head">
        <Link href="/" className="legal-home">
          ← Seleksiin
        </Link>
      </header>
      <main className="legal-main">{children}</main>
      <footer className="legal-foot">
        <span>
          © 2026 Seleksiin · Dibuat oleh{' '}
          <a
            href="https://www.linkedin.com/in/alvinmalik/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Alvin Malik
          </a>
        </span>
      </footer>
    </div>
  );
}
