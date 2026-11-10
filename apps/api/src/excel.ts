import ExcelJS from 'exceljs';
import { FIELD_BY_KEY, formatID } from '@seleksiin/shared';

/**
 * Ekspor & impor Excel untuk hasil screening.
 *
 * Satu berkas .xlsx dipakai dua arah:
 *  - EKSPOR: sheet "Hasil" berisi satu baris per kandidat, kolom Status berupa
 *    dropdown (Lulus / Perlu Review / Tidak Lulus) berwarna, dengan autofilter,
 *    baris kepala yang dibekukan, lebar kolom yang sudah diatur, plus sheet
 *    "Ringkasan" dan "Petunjuk".
 *  - IMPOR: berkas hasil ekspor yang sudah diubah HRD dibaca kembali. Yang
 *    dibaca hanya kolom ID Kandidat, Status, dan Catatan HRD; baris lain
 *    diabaikan. Pencocokan memakai ID, bukan nama, supaya dua kandidat dengan
 *    nama sama tidak tertukar.
 *
 * Sengaja tidak memakai nama kolom sebagai kunci mutlak: pemetaan kolom
 * dilakukan dengan mencari teks kepala (lihat `pickColumn`), jadi HRD boleh
 * menambah atau menggeser kolom lain di antara kolom penting.
 */

export const STATUS_LABEL: Record<string, string> = {
  lulus: 'Lulus',
  review: 'Perlu Review',
  tidak_lulus: 'Tidak Lulus',
};

export const STATUS_ORDER = ['lulus', 'review', 'tidak_lulus'] as const;

/** Label apa pun dari file -> enum status. Menerima "Perlu Review", "review", "tidak_lulus", dll. */
export function statusFromLabel(raw: string): string | null {
  const key = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (!key) return null;
  if (key === 'lulus' || key === 'lolos' || key === 'pass') return 'lulus';
  if (key === 'review' || key === 'perlureview' || key === 'tandai' || key === 'perludiperiksa') return 'review';
  if (key === 'tidaklulus' || key === 'gagal' || key === 'tolak' || key === 'fail') return 'tidak_lulus';
  return null;
}

export function readStatusLabel(raw: string | null): string {
  if (!raw) return '';
  if (raw === 'ok' || raw === 'sukses' || raw === 'success') return 'Terbaca';
  if (raw === 'failed' || raw === 'gagal') return 'Gagal dibaca';
  return raw;
}

function labelField(field: string): string {
  if (field === '_konsistensi') return 'Konsistensi data';
  if (field.startsWith('custom.')) {
    const def = FIELD_BY_KEY[field];
    return def ? `Custom — ${def.label}` : `Custom — ${field.slice(7)}`;
  }
  return FIELD_BY_KEY[field]?.label ?? field;
}

interface DetailItem { field: string; result: string; note: string | null }

export interface ExportRow {
  id: string;
  name: string | null;
  source_filename: string | null;
  final_status: string;
  score: number | null;
  read_status: string | null;
  fail_reason: string | null;
  summary: string | null;
  created_at: Date | string;
  processed_at: Date | string | null;
  criteria_version: number | null;
  details: DetailItem[] | null;
}

export interface ExportMeta {
  jobTitle: string;
  criteriaCount: number;
  version: number | null;
  exportedBy: string;
  filterNote: string;
}

const HEAD = 'FF005CAA';
const ZEBRA = 'FFF5F8FB';
const STATUS_FILL: Record<string, { bg: string; fg: string }> = {
  Lulus: { bg: 'FFE3F4EA', fg: 'FF1A7F4B' },
  'Perlu Review': { bg: 'FFFFF4DC', fg: 'FFB7791F' },
  'Tidak Lulus': { bg: 'FFFDE9E7', fg: 'FFC0392B' },
};

function thin(argb = 'FFDDE5EE'): Partial<ExcelJS.Borders> {
  const side = { style: 'thin' as const, color: { argb } };
  return { top: side, left: side, bottom: side, right: side };
}

function detailText(items: DetailItem[], hasil: string): string {
  return items
    .filter((d) => d.result === hasil)
    .map((d) => `${labelField(d.field)}: ${d.note ?? ''}`.trim())
    .join('\n');
}

/** Bangun workbook ekspor (buffer .xlsx). */
export async function buildJobWorkbook(rows: ExportRow[], meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Seleksiin';
  wb.lastModifiedBy = meta.exportedBy;
  wb.created = new Date();
  wb.modified = new Date();

  const ws = wb.addWorksheet('Hasil', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
    properties: { defaultRowHeight: 18 },
  });

  ws.columns = [
    { header: 'Nama Kandidat', key: 'nama', width: 28 },
    { header: 'Status', key: 'status', width: 17 },
    { header: 'Skor', key: 'skor', width: 10 },
    { header: 'Kriteria Tidak Terpenuhi', key: 'fails', width: 46 },
    { header: 'Data Belum Jelas', key: 'unknowns', width: 38 },
    { header: 'Ringkasan AI', key: 'ringkasan', width: 52 },
    { header: 'Alasan Gagal Baca', key: 'gagal', width: 30 },
    { header: 'Status Baca', key: 'baca', width: 14 },
    { header: 'File CV Asli', key: 'file', width: 26 },
    { header: 'Catatan HRD', key: 'catatan', width: 32 },
    { header: 'Waktu Proses (WIB)', key: 'waktu', width: 21 },
    { header: 'ID Kandidat (jangan diubah)', key: 'id', width: 38 },
  ];

  const head = ws.getRow(1);
  head.height = 30;
  head.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = thin('FF004A88');
  });

  const WRAP = new Set(['nama', 'fails', 'unknowns', 'ringkasan', 'gagal', 'file', 'catatan']);

  rows.forEach((r, i) => {
    const fails = detailText(r.details ?? [], 'fail');
    const unknowns = detailText(r.details ?? [], 'unknown');
    const row = ws.addRow({
      nama: r.name ?? '(tanpa nama)',
      status: STATUS_LABEL[r.final_status] ?? r.final_status,
      skor: r.score ?? null,
      fails,
      unknowns,
      ringkasan: r.summary ?? '',
      gagal: r.fail_reason ?? '',
      baca: readStatusLabel(r.read_status),
      file: r.source_filename ?? '',
      catatan: '',
      waktu: formatID(r.processed_at ?? r.created_at),
      id: r.id,
    });
    row.height = fails || unknowns || r.summary ? 30 : 18;
    row.eachCell((cell, col) => {
      const key = ws.getColumn(col).key ?? '';
      cell.alignment = {
        vertical: 'top',
        horizontal: key === 'skor' ? 'right' : 'left',
        wrapText: WRAP.has(key),
      };
      cell.font = {
        size: 10,
        name: 'Calibri',
        bold: key === 'nama',
        color: { argb: key === 'id' ? 'FF8593A3' : 'FF0F1B2D' },
      };
      cell.border = thin();
      if (i % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
    });
  });

  const last = Math.max(ws.rowCount, 2);
  ws.autoFilter = `A1:L${last}`;
  // exceljs punya `worksheet.dataValidations` saat runtime (terbukti di probe),
  // tapi belum dipetakan di index.d.ts versi 4.4 — jadi diakses lewat cast.
  (ws as unknown as { dataValidations: { add(ref: string, dv: Record<string, unknown>): void } })
    .dataValidations.add(`B2:B${last + 100}`, {
    type: 'list',
    allowBlank: false,
    formulae: ['"Lulus,Perlu Review,Tidak Lulus"'],
    showErrorMessage: true,
    errorTitle: 'Status tidak dikenal',
    error: 'Pilih salah satu dari daftar: Lulus, Perlu Review, Tidak Lulus.',
    showInputMessage: true,
    promptTitle: 'Ubah keputusan',
    prompt: 'Pilih status, isi Catatan HRD bila perlu, lalu unggah balik file ini lewat tombol Impor Excel.',
  });
  ws.addConditionalFormatting({
    ref: `B2:B${last + 100}`,
    rules: Object.entries(STATUS_FILL).map(([label, warna], idx) => ({
      type: 'cellIs' as const,
      operator: 'equal' as const,
      priority: idx + 1,
      formulae: [`"${label}"`],
      style: {
        fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: warna.bg } },
        font: { color: { argb: warna.fg }, bold: true, size: 10, name: 'Calibri' },
        alignment: { vertical: 'top' as const, horizontal: 'left' as const, wrapText: false },
      },
    })),
  });

  // -------------------------------------------------------------- Ringkasan
  const hitung: Record<string, number> = { lulus: 0, review: 0, tidak_lulus: 0 };
  let gagalBaca = 0;
  for (const r of rows) {
    if (r.read_status && r.read_status !== 'ok') gagalBaca++;
    else if (hitung[r.final_status] != null) hitung[r.final_status]++;
  }

  const rs = wb.addWorksheet('Ringkasan');
  rs.columns = [{ width: 30 }, { width: 22 }];
  rs.getCell('A1').value = meta.jobTitle;
  rs.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF0F1B2D' } };
  rs.getCell('A2').value = 'Ringkasan hasil screening';
  rs.getCell('A2').font = { size: 11, color: { argb: 'FF5B6B7F' } };
  const baris: Array<[string, string | number]> = [
    ['Diekspor oleh', meta.exportedBy],
    ['Waktu ekspor (WIB)', formatID(new Date())],
    ['Kriteria', meta.version ? `Versi ${meta.version} · ${meta.criteriaCount} aturan` : `${meta.criteriaCount} aturan`],
    ['Cakupan', meta.filterNote],
    ['Total kandidat', rows.length],
    ['Lulus', hitung.lulus],
    ['Perlu Review', hitung.review],
    ['Tidak Lulus', hitung.tidak_lulus],
    ['Gagal baca', gagalBaca],
  ];
  baris.forEach(([k, v], i) => {
    const row = rs.getRow(4 + i);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(1).font = { size: 11, color: { argb: 'FF5B6B7F' } };
    row.getCell(2).font = { size: 11, bold: true, color: { argb: 'FF0F1B2D' } };
    if (i === 4) {
      row.eachCell((c) => {
        c.border = { top: { style: 'thin', color: { argb: 'FFDDE5EE' } } };
      });
    }
  });

  // --------------------------------------------------------------- Petunjuk
  const ps = wb.addWorksheet('Petunjuk');
  ps.columns = [{ width: 100 }];
  ps.getCell('A1').value = 'Cara membaca dan mengubah hasil';
  ps.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF0F1B2D' } };
  const petunjuk = [
    '1. Sheet "Hasil" berisi satu baris per kandidat. Baris kepala sudah dibekukan dan setiap kolom punya tombol filter.',
    '2. Kolom Status berisi dropdown: Lulus, Perlu Review, Tidak Lulus. Warnanya mengikuti pilihan (hijau / kuning / merah).',
    '3. Kolom Catatan HRD boleh diisi alasan perubahan. Catatan ini akan tersimpan di riwayat review kandidat.',
    '4. Kolom "ID Kandidat (jangan diubah)" dipakai aplikasi untuk mengenali baris. Jangan diedit, jangan diurutkan ulang setelah diubah, dan jangan dihapus.',
    '5. Jangan mengubah nama kolom Status dan ID Kandidat. Kolom lain bebas diubah.',
    '6. Setelah selesai, kembali ke halaman lowongan di Seleksiin dan tekan "Impor Excel", lalu pilih file ini.',
    '7. Seleksiin hanya membaca baris yang statusnya berbeda dari yang ada di aplikasi. Baris yang tidak diubah akan dilewati.',
    '8. Setiap perubahan tercatat di audit log, lengkap dengan alasan dan waktunya.',
  ];
  petunjuk.forEach((t, i) => {
    const c = ps.getCell(`A${3 + i}`);
    c.value = t;
    c.alignment = { wrapText: true, vertical: 'top' };
    c.font = { size: 11, color: { argb: 'FF3D4C60' } };
    ps.getRow(3 + i).height = 30;
  });
  ps.getCell(`A${4 + petunjuk.length}`).value = 'CV asli tidak pernah disimpan di server Seleksiin; hanya nama filenya yang tercatat.';
  ps.getCell(`A${4 + petunjuk.length}`).font = { size: 10, italic: true, color: { argb: 'FF8593A3' } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Ambil nilai sel sebagai teks biasa (menangani rumus, rich text, tautan, tanggal). */
function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  const v = value as unknown as Record<string, unknown>;
  if (typeof v.text === 'string') return v.text;
  if (Array.isArray(v.richText)) {
    return (v.richText as Array<{ text?: string }>).map((x) => x.text ?? '').join('');
  }
  if (v.result != null) return cellText(v.result as ExcelJS.CellValue);
  if (v.hyperlink) return String(v.text ?? v.hyperlink);
  return '';
}

export interface ImportRow {
  baris: number;
  id: string;
  status: string | null;
  catatan: string | null;
  nama: string | null;
}

export interface ParsedImport {
  rows: ImportRow[];
  issues: string[];
  sheet: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normHeader(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickColumn(header: string[], ...cocok: string[]): number {
  const norm = header.map(normHeader);
  for (const target of cocok) {
    const idx = norm.indexOf(target);
    if (idx >= 0) return idx;
  }
  for (const target of cocok) {
    const idx = norm.findIndex((h) => h.startsWith(target));
    if (idx >= 0) return idx;
  }
  return -1;
}

/** Baca berkas ekspor yang sudah diubah HRD. */
export async function parseJobWorkbook(buf: Buffer): Promise<ParsedImport> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.getWorksheet('Hasil') ?? wb.worksheets[0];
  if (!ws) throw Object.assign(new Error('Berkas tidak berisi sheet apa pun.'), { code: 'VALIDATION' });

  const header: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    header[col - 1] = cellText(cell.value);
  });

  const colId = pickColumn(header, 'idkandidat', 'idkandidatjangan', 'id');
  const colStatus = pickColumn(header, 'status');
  const colNama = pickColumn(header, 'namakandidat', 'nama');
  const colCatatan = pickColumn(header, 'catatanhrd', 'catatan');
  if (colId < 0 || colStatus < 0) {
    throw Object.assign(
      new Error('Kolom "Status" atau "ID Kandidat" tidak ditemukan. Unggah berkas yang diekspor dari Seleksiin tanpa mengubah nama kolomnya.'),
      { code: 'VALIDATION' },
    );
  }

  const rows: ImportRow[] = [];
  const issues: string[] = [];
  ws.eachRow({ includeEmpty: false }, (row, nomor) => {
    if (nomor === 1) return;
    const id = cellText(row.getCell(colId + 1).value).trim();
    const statusRaw = cellText(row.getCell(colStatus + 1).value).trim();
    const catatan = colCatatan >= 0 ? cellText(row.getCell(colCatatan + 1).value).trim() : '';
    const nama = colNama >= 0 ? cellText(row.getCell(colNama + 1).value).trim() : '';
    if (!id && !statusRaw) return;                       // baris kosong di ujung sheet
    if (!UUID_RE.test(id)) {
      issues.push(`Baris ${nomor}: ID kandidat tidak dikenal, dilewati.`);
      return;
    }
    const status = statusRaw ? statusFromLabel(statusRaw) : null;
    if (statusRaw && !status) {
      issues.push(`Baris ${nomor}: status "${statusRaw}" tidak dikenal, dilewati.`);
      return;
    }
    rows.push({ baris: nomor, id, status, catatan: catatan || null, nama: nama || null });
  });

  return { rows, issues: issues.slice(0, 20), sheet: ws.name };
}

export function downloadName(jobTitle: string, ext: string): string {
  const slug = jobTitle
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 40) || 'lowongan';
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stempel = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `Seleksiin-${slug}-${stempel}.${ext}`;
}
