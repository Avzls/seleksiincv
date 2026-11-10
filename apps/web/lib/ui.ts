import type { BatchMode, FinalStatus, RuleResult } from './types';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const FINAL_STATUS: Record<
  FinalStatus,
  { label: string; tone: Tone; short: string }
> = {
  lulus: { label: 'Lulus', tone: 'success', short: 'L' },
  review: { label: 'Perlu Review', tone: 'warning', short: 'R' },
  tidak_lulus: { label: 'Tidak Lulus', tone: 'danger', short: 'T' },
};

export const RESULT_LABEL: Record<RuleResult, string> = {
  pass: 'Terpenuhi',
  fail: 'Tidak terpenuhi',
  unknown: 'Belum jelas',
};

export const MODE_INFO: Record<
  BatchMode,
  { label: string; desc: string }
> = {
  hemat: {
    label: 'Hemat',
    desc: 'Satu model cepat, render standar. Paling murah, cocok untuk CV ATS yang bersih.',
  },
  seimbang: {
    label: 'Seimbang',
    desc: 'Model cepat, naik ke model kuat hanya jika hasil perlu diulang.',
  },
  akurat: {
    label: 'Akurat',
    desc: 'PDF dibaca sebagai gambar resolusi tinggi, semua halaman, model kuat lebih dulu. Paling teliti, biaya paling tinggi.',
  },
};

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    open: 'Aktif',
    closed: 'Ditutup',
    uploading: 'Mengunggah',
    running: 'Berjalan',
    paused: 'Dijeda',
    done: 'Selesai',
    cancelled: 'Dibatalkan',
    queued: 'Menunggu',
    processing: 'Diproses',
    failed: 'Gagal',
  };
  return map[status] ?? status;
}

export function batchTone(status: string): Tone {
  if (status === 'done') return 'success';
  if (status === 'paused') return 'warning';
  if (status === 'cancelled') return 'danger';
  if (status === 'running' || status === 'uploading') return 'info';
  return 'neutral';
}

export function fmtWIB(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d) + ' WIB'
  );
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

export function monthLabel(m?: string | null): string {
  if (!m) return '—';
  return m;
}
