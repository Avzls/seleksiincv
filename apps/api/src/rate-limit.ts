import type { Request, Response, NextFunction } from 'express';

/**
 * Pembatas laju sederhana, TANPA dependensi tambahan (tidak perlu Redis untuk
 * satu server). Menyimpan cap waktu permintaan per kunci di memori proses.
 *
 * Dipakai untuk melindungi endpoint yang mahal / sensitif — masuk (login),
 * unggah CV, impor, dan ekspor — dari banjir permintaan dan percobaan berulang.
 * Bukan pengganti WAF: kalau API nanti dijalankan di beberapa proses, batas ini
 * per proses. Untuk skala satu server (pm2, instance tunggal) ini cukup.
 */

interface Hit {
  /** Cap waktu (ms) tiap permintaan dalam jendela berjalan. */
  waktu: number[];
}

const jendela = new Map<string, Hit>();
let pembersih: NodeJS.Timeout | null = null;

/** Buang kunci yang tidak lagi punya cap waktu di dalam jendela terpanjang. */
function sapu(): void {
  const batas = Date.now() - 60 * 60 * 1000;
  for (const [k, v] of jendela) {
    v.waktu = v.waktu.filter((t) => t > batas);
    if (v.waktu.length === 0) jendela.delete(k);
  }
}

function pastikanPembersih(): void {
  if (pembersih) return;
  pembersih = setInterval(sapu, 5 * 60 * 1000);
  // Jangan menahan proses tetap hidup hanya demi pembersih.
  if (typeof pembersih.unref === 'function') pembersih.unref();
}

/** Ambil alamat klien; di balik nginx, X-Forwarded-For sudah diisi. */
function alamat(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'tidak-diketahui';
}

export interface OpsiBatas {
  /** Jendela waktu dalam milidetik. */
  windowMs: number;
  /** Jumlah maksimum permintaan per jendela untuk satu kunci. */
  max: number;
  /** Nama pengelompokan; dicampur dengan alamat klien. */
  nama: string;
  /** Pesan Indonesia ramah yang dikirim saat batas terlampaui. */
  pesan?: string;
  /** Tambahan kunci (mis. id user) bila sudah diketahui. */
  kunci?: (req: Request) => string | undefined;
}

/**
 * Middleware pembatas. Melewati permintaan bila `max` belum terlampaui;
 * selebihnya menjawab 429 dengan Retry-After.
 */
export function batasiLaju(opsi: OpsiBatas) {
  pastikanPembersih();
  const pesan = opsi.pesan ?? 'Terlalu banyak permintaan. Coba lagi sebentar lagi.';

  return (req: Request, res: Response, next: NextFunction): void => {
    const kunci = `${opsi.nama}:${opsi.kunci?.(req) ?? alamat(req)}`;
    const sekarang = Date.now();
    const mulai = sekarang - opsi.windowMs;

    let catat = jendela.get(kunci);
    if (!catat) { catat = { waktu: [] }; jendela.set(kunci, catat); }
    catat.waktu = catat.waktu.filter((t) => t > mulai);

    if (catat.waktu.length >= opsi.max) {
      const tertua = catat.waktu[0];
      const sisaDetik = Math.max(1, Math.ceil((opsi.windowMs - (sekarang - tertua)) / 1000));
      res.setHeader('Retry-After', String(sisaDetik));
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: pesan } });
      return;
    }

    catat.waktu.push(sekarang);
    next();
  };
}
