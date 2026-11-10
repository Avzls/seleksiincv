import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { NextConfig } from 'next';

// API berjalan sebagai proses terpisah (port 3001). Semua request /api/v1
// diproksi lewat Next supaya cookie sesi tetap same-origin di browser.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://127.0.0.1:3001';

// Monorepo: tanpa root yang benar, `output: standalone` menyalin dependency
// workspace ke jalur yang salah dan server.js hasil build gagal start.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: ROOT,
  reactStrictMode: true,
  poweredByHeader: false,
  // Badge alat pengembang Next tidak perlu muncul saat pratinjau lokal.
  devIndicators: false,
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${API_ORIGIN}/api/v1/:path*` },
    ];
  },
};

export default nextConfig;