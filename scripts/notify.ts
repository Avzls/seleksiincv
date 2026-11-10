import { config } from './env.ts';

/**
 * Kirim notifikasi fase ke ntfy.sh. SELALU best-effort: kegagalan jaringan
 * tidak boleh menghentikan one-shoot. Isi TIDAK boeh memuat kunci API,
 * isi CV, nama kandidat, atau kontak (topik ntfy bersifat publik).
 */
export async function notify(phase: string, message: string, tags = 'white_check_mark'): Promise<boolean> {
  // Topik kosong -> tidak ada notifikasi sama sekali, supaya tidak terkirim ke
  // topik publik bawaan tanpa sengaja.
  if (!config.NTFY_TOPIC) return false;
  // Header HTTP wajib ByteString (Latin-1). Em dash / karakter non-ASCII di
  // Title bikin fetch melempar "Cannot convert argument to a ByteString".
  // Body boleh Unicode, jadi pesan Indonesianya tetap utuh.
  const ascii = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7E]/g, '-').replace(/-+/g, '-').trim();
  const title = ascii(`Seleksiin - ${phase}`);
  try {
    const res = await fetch(config.NTFY_TOPIC, {
      method: 'POST',
      headers: { Title: title, Tags: ascii(tags), Priority: 'default' },
      body: message,
      signal: AbortSignal.timeout(15_000),
    });
    console.log(`[ntfy] ${title}: ${res.ok ? 'terkirim' : 'gagal ' + res.status}`);
    return res.ok;
  } catch (e) {
    console.warn(`[ntfy] gagal (diabaikan): ${(e as Error).message}`);
    return false;
  }
}

if (import.meta.main) {
  const [phase = 'INFO', ...rest] = process.argv.slice(2);
  await notify(phase, rest.join(' ') || 'Fase selesai.', rest.length ? 'white_check_mark' : 'rocket');
}
