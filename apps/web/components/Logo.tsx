/**
 * Lambang merek Seleksiin.
 *
 * Sumbernya `icon.png` di akar repo; turunan siap pakai dibuat oleh
 * `scripts/brand-assets.mjs` menjadi `public/logo-192.png` (antarmuka) dan
 * `app/icon.png` (favicon). Dipakai di header, halaman masuk, dan landing
 * supaya seluruh aplikasi memakai satu tanda yang sama.
 *
 * `alt` sengaja kosong secara bawaan: lambang selalu berdampingan dengan teks
 * "Seleksiin", jadi membacakannya dua kali hanya mengganggu pembaca layar.
 */
export default function Logo({
  className = 'size-9',
  alt = '',
}: {
  className?: string;
  alt?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- berkas PNG kecil dan
    // tetap; melewati pengoptimal Next menghindari ketergantungan `sharp` di server.
    <img
      src="/logo-192.png"
      alt={alt}
      width={192}
      height={192}
      decoding="async"
      className={`shrink-0 rounded-full bg-white object-cover ring-1 ring-black/10 ${className}`}
    />
  );
}