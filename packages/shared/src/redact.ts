import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';

/** Pola identitas yang dibuang sebelum teks dikirim ke AI (rute A). */
const PATTERNS: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]'],
  [/(?:\+62|62|0)[\s.-]?8[\d\s.-]{7,14}\d/g, '[TELP]'],
  [/\b\d{16}\b/g, '[NIK]'],
  [/\b(?:Jl\.?|Jalan)\s+[^\n,;]{5,80}/gi, '[ALAMAT]'],
];

export interface RedactionResult {
  text: string;
  found: Record<string, string[]>;
}

export function redact(text: string): RedactionResult {
  const found: Record<string, string[]> = { email: [], telp: [], nik: [], alamat: [] };
  let out = text;
  for (const [re, tag] of PATTERNS) {
    out = out.replace(re, (m) => {
      const key = tag === '[EMAIL]' ? 'email' : tag === '[TELP]' ? 'telp' : tag === '[NIK]' ? 'nik' : 'alamat';
      found[key].push(m.trim());
      return tag;
    });
  }
  return { text: out, found };
}

/** Kontak kandidat disimpan terenkripsi AES-256-GCM, kunci dari env (bukan DB). */
export function encryptContact(obj: unknown, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) throw new Error('CONTACT_KEY harus 32 byte hex (64 karakter).');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function decryptContact(payload: string | null, keyHex: string): Record<string, string> {
  if (!payload) return {};
  try {
    const key = Buffer.from(keyHex, 'hex');
    const [iv, tag, data] = payload.split('.');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
  } catch { return {}; }
}

export function contentHash(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** Nama aman untuk log: tidak pernah memuat isi CV / kontak. */
export function safeLogFilename(name: string): string {
  return name.replace(/[^\w.\-]/g, '_').slice(0, 80);
}
