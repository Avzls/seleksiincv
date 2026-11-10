/** Semua waktu aplikasi memakai Asia/Jakarta. DB juga di-set timezone yang sama. */
export const APP_TZ = 'Asia/Jakarta';

/** Tanggal "hari ini" di Asia/Jakarta, format YYYY-MM-DD. */
export function todayID(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Bulan berjalan di Asia/Jakarta, format YYYY-MM. */
export function currentMonthID(now: Date = new Date()): string {
  return todayID(now).slice(0, 7);
}

export function nowID(now: Date = new Date()): Date {
  return new Date(now.toLocaleString('en-US', { timeZone: APP_TZ }));
}

/** Komponen tanggal WIB sebagai UTC-safe (dipakai untuk aritmetik umur/bulan). */
export function idParts(now: Date = new Date()): { y: number; m: number; d: number; h: number; min: number } {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? '0');
  return { y: g('year'), m: g('month'), d: g('day'), h: g('hour'), min: g('minute') };
}

/** Jam lengkap untuk tampilan UI: "05 Nov 2026, 13.41 WIB". */
export function formatID(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: APP_TZ,
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(d).replace(' pukul ', ', ') + ' WIB';
}

/** Tambah jam ke sebuah ISO timestamp (untuk TTL). */
export function plusHours(hours: number, from: Date = new Date()): Date {
  return new Date(from.getTime() + hours * 3600_000);
}

/** Tambah hari (untuk retensi). */
export function plusDays(days: number, from: Date = new Date()): Date {
  return new Date(from.getTime() + days * 86_400_000);
}
