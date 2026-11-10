import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../../scripts/env.ts';
import { redact, type RedactionResult } from '@seleksiin/shared';

const exec = promisify(execFile);

export type ReadRoute = 'text' | 'multimodal';
export type Mime = 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' | 'image/png' | 'image/jpeg';

export interface ReadResult {
  route: ReadRoute;
  text: string;
  images: string[];
  pages: number;
  /** true = sebagian halaman tidak ikut dikirim karena batas ukuran payload. */
  truncated: boolean;
  redaction: RedactionResult | null;
  gate: GateResult;
}

export interface GateResult {
  layak: boolean;
  alasan: string;
  panjang: number;
  rasioAneh: number;
  keyword: number;
  indikasiDuaKolom: boolean;
}

/** Keyword bagian CV (ID + EN) untuk gate kualitas teks. */
const CV_KEYWORDS = [
  'pendidikan', 'education', 'pengalaman', 'experience', 'keahlian', 'skill',
  'kemampuan', 'riwayat', 'pekerjaan', 'work', 'jurusan', 'major', 'ipk', 'gpa',
  'sertifik', 'certif', 'bahasa', 'language', 'domisili', 'alamat', 'kontak',
  'contact', 'profil', 'profile', 'summary', 'ringkasan', 'universitas', 'university',
];

/**
 * Gate kualitas teks: SEMUA harus terpenuhi, ragu = rute B (akurasi di atas biaya).
 *
 * `source` PENTING: heuristik "dua kolom" hanya masuk akal untuk output
 * `pdftotext -layout` (ada pemisah kolom berupa deretan spasi). Teks DOCX
 * dari mammoth berupa paragraf-per-paragraf yang pendek, tapi SATU kolom dan
 * urutan bacanya benar. Kalau heuristik itu diterapkan ke DOCX, CV bersih
 * malah ditolak -> pipeline mencoba render DOCX sbg gambar (gagal) -> Gagal
 * Baca palsu. Ini bug nyata yang ditemukan Fase 0.
 */
export function qualityGate(text: string, source: 'pdf' | 'docx' = 'pdf'): GateResult {
  const base = (alasan: string, extra: Partial<GateResult> = {}): GateResult => ({
    layak: false, alasan, panjang: 0, rasioAneh: 0, keyword: 0, indikasiDuaKolom: false, ...extra,
  });
  const panjang = text.trim().length;
  if (panjang < 180) return base('Teks terlalu sedikit (kemungkinan scan/kosong).', { panjang });
  const aneh = (text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/g) ?? []).length;
  const rasioAneh = aneh / Math.max(1, panjang);
  if (rasioAneh > 0.02) return base('Terlalu banyak karakter aneh/non-printable.', { panjang, rasioAneh });

  const lower = text.toLowerCase();
  const keyword = CV_KEYWORDS.filter((k) => lower.includes(k)).length;
  if (keyword < 3) return base('Bagian CV tidak terdeteksi (urutan baca rusak / layout kompleks).', { panjang, rasioAneh, keyword });

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  if (source === 'pdf') {
    // Ciri khas pdftotext -layout dua kolom: ada deretan spasi di TENGAH baris
    // (pemisah kolom), disertai banyak baris pendek bergantian (loncatan posisi).
    const pemisahKolom = lines.filter((l) => /[\w,.] {6,}[\w]/.test(l)).length;
    const pendek = lines.filter((l) => l.length > 0 && l.length < 24).length;
    const rasioPendek = lines.length ? pendek / lines.length : 0;
    const indikasiDuaKolom = lines.length >= 12 && (pemisahKolom >= 3 || rasioPendek > 0.72);
    if (indikasiDuaKolom) {
      return base('Indikasi urutan baca dua kolom rusak.', { panjang, rasioAneh, keyword, indikasiDuaKolom });
    }
  }
  // DOCX: tidak ada loncatan posisi. Cukup cek kepadatan minimum.
  if (panjang / Math.max(1, Math.ceil(panjang / 1800)) < 100) {
    return base('Kepadatan teks per halaman terlalu rendah.', { panjang, rasioAneh, keyword });
  }
  return { layak: true, alasan: 'Teks layak.', panjang, rasioAneh, keyword, indikasiDuaKolom: false };
}

async function extractPdfText(file: string): Promise<string> {
  const out = file + '.txt';
  try {
    await exec(config.PDFTOTEXT_BIN, ['-layout', '-enc', 'UTF-8', file, out], { timeout: 30_000, windowsHide: true });
    return await fs.readFile(out, 'utf8');
  } catch {
    return '';  // gagal -> rute B
  } finally {
    await fs.unlink(out).catch(() => {});
  }
}

async function extractDocxText(file: string): Promise<string> {
  try {
    const mammoth = await import('mammoth');
    const r = await (mammoth as any).extractRawText({ path: file });
    return String(r?.value ?? '');
  } catch { return ''; }
}

export interface RenderOpts {
  /** Resolusi render PDF/gambar. 130 = perilaku lama, 200 = mode Akurat. */
  dpi?: number;
  maxPages?: number;
  /** Sisi terpanjang gambar setelah diperkecil (default 1600). */
  maxDim?: number;
  /** Batas total base64 per panggilan (0 = tanpa batas). */
  maxBytes?: number;
}

export interface ReadOpts extends RenderOpts {
  scanAiEnabled?: boolean;
  /** Selalu kirim GAMBAR untuk PDF walau teksnya terbaca (mode Akurat:
   *  meniru mengunggah PDF aslinya, bukan teks hasil pdftotext). */
  paksaGambar?: boolean;
}

export async function renderPages(
  file: string,
  opts: RenderOpts = {},
): Promise<{ images: string[]; pages: number; error: string | null; truncated?: boolean }> {
  const script = path.resolve(config.ROOT, 'apps/api/src/render_pages.py');
  const args = [
    script,
    file,
    String(opts.maxPages ?? config.MAX_PAGES),
    String(opts.dpi ?? 130),
    String(opts.maxDim ?? 1600),
    String(opts.maxBytes ?? 0),
  ];
  try {
    const { stdout } = await exec(config.PYTHON_BIN, args, {
      timeout: 60_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(stdout.trim().split('\n').pop() ?? '{}');
  } catch (e) {
    return { images: [], pages: 0, error: `Render gagal: ${(e as Error).message}` };
  }
}

/** Deteksi tipe + gate + (kalau perlu) render gambar. Tidak pernah menyimpan file. */
export async function readCV(file: string, mime: string, opts: ReadOpts = {}): Promise<ReadResult> {
  const emptyGate = (alasan: string): GateResult => ({ layak: false, alasan, panjang: 0, rasioAneh: 0, keyword: 0, indikasiDuaKolom: false });
  const isImage = /^image\//.test(mime);
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(file);
  const isDocx = /wordprocessingml|\.docx$/i.test(mime + file);

  // Scan / gambar: langsung rute B. Kalau scan_ai_enabled=false -> Gagal Baca
  // TERENCANA (keputusan HRD di layar Upload), bukan bug pembacaan.
  if (isImage || (!isPdf && !isDocx)) {
    if (opts.scanAiEnabled === false) {
      return { route: 'multimodal', text: '', images: [], pages: 0, truncated: false, redaction: null,
        gate: emptyGate('Proses CV scan dengan AI dimatikan.') };
    }
    const r = await renderPages(file, opts);
    return { route: 'multimodal', text: '', images: r.images, pages: r.pages, truncated: !!r.truncated, redaction: null,
      gate: emptyGate(`File gambar/scan -> multimodal (${r.pages} halaman).`) };
  }

  const raw = isPdf ? await extractPdfText(file) : await extractDocxText(file);
  const gate = qualityGate(raw, isPdf ? 'pdf' : 'docx');

  // Rute A dipakai hanya kalau teksnya dipercaya DAN tidak dipaksa gambar.
  // Mode Akurat sengaja melewati rute A untuk PDF: model membaca halaman seperti
  // orang membuka berkasnya, bukan teks yang urutan barisnya bisa salah.
  if (gate.layak && !(opts.paksaGambar && isPdf)) {
    const rd = redact(raw);
    return { route: 'text', text: rd.text, images: [], pages: Math.max(1, Math.ceil(raw.length / 1800)), truncated: false, redaction: rd, gate };
  }

  // Teks buruk -> rute B multimodal. DOCX TIDAK bisa dirender PyMuPDF: kalau
  // teksnya benar-benar buruk, tetap kirim TEKS (lebih baik daripada 0 gambar
  // yang berujung Gagal Baca palsu). Untuk PDF/gambar, render per halaman.
  if (isDocx) {
    const rd = redact(raw);
    return { route: 'text', text: rd.text, images: [], pages: 1, truncated: false, redaction: rd,
      gate: { ...gate, alasan: `${gate.alasan} DOCX tidak bisa dirender gambar, tetap pakai teks.` } };
  }
  // PDF ber-layout rumit BUKAN scan: tetap wajib multimodal (Fase 0 membuktikan
  // 40/40 design hanya benar lewat gambar). Saklar "Proses CV scan dengan AI"
  // hanya menghentikan file GAMBAR/scan, bukan menurunkan akurasi PDF.
  const r = await renderPages(file, opts);
  // Kalau teksnya sebenarnya layak (mode Akurat), tetap dikirim sebagai teks
  // PENDAMPING: bukan sumber utama, tapi dipakai memverifikasi kutipan bukti.
  const rd = gate.layak ? redact(raw) : null;
  return {
    route: 'multimodal', text: rd?.text ?? '', images: r.images, pages: r.pages, truncated: !!r.truncated, redaction: rd,
    gate: { ...gate, alasan: `${gate.alasan} -> multimodal${rd ? ' (teks pendamping disertakan)' : ''}.` },
  };
}

export function mimeFromName(name: string): Mime | 'application/octet-stream' {
  const e = path.extname(name).toLowerCase();
  if (e === '.pdf') return 'application/pdf';
  if (e === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (e === '.png') return 'image/png';
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

export const ALLOWED_EXT = ['.pdf', '.docx', '.png', '.jpg', '.jpeg'];
