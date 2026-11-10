import { config } from '../../../scripts/env.ts';
import { extractJSON, PROMPT_VERSION, type CustomFieldSpec, type AIUsage } from './ai.ts';
import { readCV, type ReadResult } from './reader.ts';
import {
  verifyEvidence, checkConsistency, derive, type Extraction, type ExtractResult,
  type ExperienceConfig, type BatchMode, DEFAULT_EXPERIENCE_CONFIG,
} from '@seleksiin/shared';

/**
 * Pipeline satu CV (Fase 2 / Fase 0 pakai modul yang SAMA):
 *   file -> deteksi tipe -> gate -> rute A (teks, redaksi, verifikasi kutipan)
 *                              \-> rute B (gambar, multimodal)
 *   -> validasi skema + konsistensi -> gagal? ulang SEKALI dgn model kuat
 *   -> masih gagal? Gagal Baca
 *   -> nilai turunan (KODE) -> ExtractResult
 *
 * Catatan: EKSTRAKSI dipisah dari EVALUASI. Fungsi ini TIDAK memutuskan
 * lulus/tidak. Keputusan ada di `evaluate()` (packages/shared/evaluate.ts).
 */

export interface PipelineInput {
  file: string;
  mime: string;
  customs?: CustomFieldSpec[];
  experienceConfig?: ExperienceConfig;
  /** Mode pemrosesan dari layar Upload (hemat | seimbang | akurat).
   *  Tidak diisi = seimbang, yaitu perilaku lama. */
  mode?: BatchMode;
  /** Paksa rute tertentu (dipakai Fase 0 untuk menguji tiap jalur). */
  forceRoute?: 'text' | 'multimodal';
  /** Saklar "Proses CV scan dengan AI" dari layar Upload. */
  scanAiEnabled?: boolean;
}

export interface PipelineResult {
  ok: boolean;
  fail_reason: string | null;
  /** Keterangan teknis tiap percobaan (model + pesan galat). Disimpan ke
   *  candidates.fail_detail supaya penyebabnya bisa dibaca, bukan ditebak. */
  fail_detail?: string | null;
  /** `berkas` = CV-nya yang bermasalah; `sistem` = penyedia AI yang menolak
   *  (403/429/model dimatikan). Bedanya penting: yang satu perlu unggah ulang,
   *  yang lain cukup dicoba lagi nanti. */
  fail_kind?: 'berkas' | 'sistem' | null;
  read: ReadResult;
  result: ExtractResult | null;
  usages: AIUsage[];
  attempts: number;
  used_strong: boolean;
}

/**
 * Profil pembacaan per mode batch (layar Upload).
 *
 * Sebelum ini `mode` hanya disimpan di `upload_batches` dan tidak pernah
 * memengaruhi pembacaan sama sekali: Hemat, Seimbang, dan Akurat berjalan
 * persis sama (model cepat selalu dicoba dulu, render selalu 130 DPI).
 * Sekarang bedanya nyata:
 *
 *  - hemat    : satu model cepat, satu percobaan, render standar.
 *  - seimbang : model cepat lalu naik ke cadangan (perilaku lama).
 *  - akurat   : meniru mengunggah berkas aslinya ke model. PDF selalu lewat
 *               GAMBAR resolusi tinggi, semua halaman, model kuat lebih dulu,
 *               token keluaran lebih besar, dan teks pdftotext tetap dikirim
 *               sebagai teks pendamping supaya kutipan bukti masih diverifikasi.
 */
interface ProfilBaca {
  dpi: number;
  maxPages: number;
  maxDim: number;
  maxBytes: number;
  maxTokens: number;
  kuatDulu: boolean;
  hanyaCepat: boolean;
  paksaGambar: boolean;
  teksPendamping: boolean;
}

const PROFIL: Record<BatchMode, ProfilBaca> = {
  hemat: {
    dpi: 130, maxPages: config.MAX_PAGES, maxDim: 1600, maxBytes: 0, maxTokens: 8192,
    kuatDulu: false, hanyaCepat: true, paksaGambar: false, teksPendamping: false,
  },
  seimbang: {
    dpi: 130, maxPages: config.MAX_PAGES, maxDim: 1600, maxBytes: 0, maxTokens: 8192,
    kuatDulu: false, hanyaCepat: false, paksaGambar: false, teksPendamping: false,
  },
  akurat: {
    dpi: 200, maxPages: Math.max(config.MAX_PAGES, 12), maxDim: 2400, maxBytes: 16_000_000,
    maxTokens: 16384, kuatDulu: true, hanyaCepat: false, paksaGambar: true, teksPendamping: true,
  },
};

const FAIL = {
  EMPTY: 'CV kosong atau halaman tidak dapat dirender.',
  RENDER: 'Gagal merender halaman CV (periksa file asli).',
  BURAM: 'CV buram / miring / resolusi rendah, teks tidak terbaca.',
  AI: 'AI gagal membaca CV setelah percobaan ulang.',
  LAYANAN: 'Layanan AI sedang menolak permintaan. Ini bukan masalah file CV — coba lagi nanti.',
};

/** Model yang sudah ditolak penyedia pada proses ini. Tidak dicoba lagi sampai
 *  worker di-restart, supaya satu model yang dimatikan tidak membuang waktu
 *  dan biaya pada setiap CV. */
const modelMati = new Set<string>();

/**
 * Apakah galat datang dari penyedia/model, bukan dari isi CV.
 *
 * Kasus nyata: `ag/gemini-3.1-pro-high` menjawab
 * `403 This service has been disabled in this account for violation of Terms
 * of Service`, dan router membungkusnya menjadi HTTP 503. Dulu ini tampil di
 * layar sebagai "CV tidak dapat dibaca" — padahal CV-nya tidak salah.
 */
function galatPenyedia(msg: string): boolean {
  return /AI HTTP (401|403|404|429)/i.test(msg)
    || /has been disabled|violation of terms|quota|rate.?limit|insufficient|invalid api key|model.*(not found|unsupported|tidak ada)/i.test(msg);
}

/** Penolakan yang tidak akan berubah sampai konfigurasi diganti: kunci ditolak,
 *  model tidak ada, akun penyedia dimatikan. Beda dari 429 (kuota sesaat) yang
 *  masih layak dicoba lagi. */
function matiPermanen(msg: string): boolean {
  if (/AI HTTP (401|403|404)/i.test(msg)) return true;
  return /has been disabled|violation of terms|invalid api key|model.*(not found|unsupported|tidak ada)/i.test(msg);
}

/** Urutan model: cepat dulu, lalu cadangan (boleh lebih dari satu, pisahkan
 *  dengan koma di AI_MODEL_STRONG). Model kembar dibuang. */
function daftarModel(): string[] {
  const semua = [config.AI_MODEL_FAST, ...config.AI_MODEL_STRONG.split(',')]
    .map((m) => m.trim())
    .filter(Boolean);
  return semua.filter((m, i) => semua.indexOf(m) === i);
}

async function attempt(input: PipelineInput, read: ReadResult, model: string, profil: ProfilBaca): Promise<{ ok: boolean; ex?: Extraction; usage?: AIUsage; reason?: string; warnings?: string[]; penyedia?: boolean }> {
  try {
    const r = await extractJSON({
      text: (read.route === 'text' || profil.teksPendamping) ? read.text : undefined,
      images: read.route === 'multimodal' ? read.images : undefined,
      customs: input.customs ?? [],
      model,
      maxTokens: profil.maxTokens,
    });
    // Verifikasi kutipan butuh teks CV yang dipercaya. Dua kasus:
    //  - rute A (teks)                    -> selalu diperiksa.
    //  - PDF mode Akurat (gambar + teks)  -> diperiksa juga, karena teksnya lolos gate.
    // Scan murni tidak punya teks, jadi tidak ada yang bisa diperiksa.
    //
    // Dulu SATU kutipan yang tidak ditemukan membuang seluruh CV jadi Gagal
    // Baca — padahal penyebabnya sering sepele (pdftotext menggabung baris,
    // tanda hubung berbeda, tanda baca hilang). Sekarang: kalau sebagian besar
    // kutipan cocok, data dipakai dan diberi catatan Perlu Review. Yang tetap
    // ditolak hanya hasil yang SEMUA kutipannya tidak ada di teks CV, karena
    // itu tanda data dikarang.
    if (read.route === 'text' || read.gate.layak) {
      const chk = verifyEvidence(r.data, read.text);
      if (!chk.ok) {
        if (chk.checked > 0 && chk.missing.length === chk.checked) {
          return { ok: false, usage: r.usage, reason: `Tidak satu pun dari ${chk.checked} kutipan bukti ada di teks CV — data kemungkinan dikarang.` };
        }
        return {
          ok: true, ex: r.data, usage: r.usage,
          warnings: [`Kutipan bukti tidak ditemukan (${chk.missing.length}/${chk.checked}) — data dipakai, perlu dicek manual.`],
        };
      }
    }
    return { ok: true, ex: r.data, usage: r.usage };
  } catch (e) {
    const msg = (e as Error).message;
    return {
      ok: false,
      reason: `Validasi AI gagal: ${msg.slice(0, 300)}`,
      penyedia: galatPenyedia(msg),
    };
  }
}

export async function runPipeline(input: PipelineInput): Promise<PipelineResult> {
  const profil = PROFIL[input.mode ?? 'seimbang'];
  const read = await readCV(input.file, input.mime, {
    scanAiEnabled: input.scanAiEnabled,
    dpi: profil.dpi,
    maxPages: profil.maxPages,
    maxDim: profil.maxDim,
    maxBytes: profil.maxBytes,
    paksaGambar: profil.paksaGambar,
  });
  if (input.forceRoute && input.forceRoute !== read.route) {
    // Untuk Fase 0: paksa render ulang / teks sesuai permintaan.
    if (input.forceRoute === 'multimodal' && read.images.length === 0) {
      const { renderPages } = await import('./reader.ts');
      const r = await renderPages(input.file, {
        dpi: profil.dpi, maxPages: profil.maxPages, maxDim: profil.maxDim, maxBytes: profil.maxBytes,
      });
      read.images = r.images; read.pages = r.pages; read.truncated = !!r.truncated; read.route = 'multimodal'; read.text = '';
    } else if (input.forceRoute === 'text' && !read.text) {
      // tidak bisa dipaksa -> biarkan apa adanya
      read.route = 'multimodal';
    } else {
      read.route = input.forceRoute;
    }
  }

  const base: Omit<PipelineResult, 'ok' | 'fail_reason' | 'result' | 'usages' | 'attempts' | 'used_strong'> = { read };
  const usages: AIUsage[] = [];
  let attempts = 0, used_strong = false;

  if (read.route === 'multimodal' && read.images.length === 0) {
    const reason = read.gate.alasan.toLowerCase().includes('render') ? FAIL.RENDER : FAIL.EMPTY;
    return { ...base, ok: false, fail_reason: reason, result: null, usages, attempts: 0, used_strong };
  }

  // ---- percobaan berurutan: model cepat, lalu cadangan yang masih hidup ----
  // Model yang ditolak penyedia (403 "disabled", 404) dilewati supaya
  // kegagalan yang sama tidak diulang pada setiap CV.
  const semuaModel = daftarModel();
  const hidup = semuaModel.filter((m) => !modelMati.has(m));
  const kuat = hidup.filter((m) => m !== config.AI_MODEL_FAST);
  const cepat = hidup.filter((m) => m === config.AI_MODEL_FAST);

  let rencana: string[];
  if (profil.hanyaCepat) {
    // Hemat: satu model cepat, tidak pernah naik ke model kuat.
    rencana = [config.AI_MODEL_FAST];
  } else if (profil.kuatDulu) {
    // Akurat: model kuat dulu, model cepat hanya menjadi cadangan.
    rencana = kuat.length > 0 ? [...kuat, ...cepat] : [...cepat];
  } else {
    // Seimbang: model cepat dulu, lalu cadangan yang masih hidup.
    rencana = hidup.length > 0 ? [...hidup] : semuaModel.slice(0, 1);
  }
  if (rencana.length === 0) rencana = [config.AI_MODEL_FAST];
  // Kalau hanya ada satu model yang bisa dipakai, beri satu kesempatan lagi:
  // sampel baru kadang lolos walau percobaan pertama meleset. Mode Hemat
  // sengaja TIDAK diulang supaya benar-benar jadi pilihan paling murah.
  if (rencana.length === 1 && !profil.hanyaCepat) rencana.push(rencana[0]);

  const dicoba: string[] = [];
  const galat: string[] = [];
  let nPenyedia = 0;
  let a: Awaited<ReturnType<typeof attempt>> = { ok: false, reason: FAIL.AI };

  for (const model of rencana) {
    attempts++;
    if (model !== config.AI_MODEL_FAST) used_strong = true;
    dicoba.push(model);
    a = await attempt(input, read, model, profil);
    if (a.usage) usages.push(a.usage);
    if (a.ok) break;
    if (a.penyedia) {
      nPenyedia++;
      if (matiPermanen(a.reason ?? '')) modelMati.add(model);
    }
    galat.push(`percobaan ${attempts} (${model}): ${a.reason ?? 'tanpa keterangan'}`);
  }

  const akhir = a;
  if (!akhir.ok || !akhir.ex) {
    // Gagal karena penyedia menolak (semua percobaan) berbeda artinya dari
    // gagal karena CV-nya. Yang pertama tidak perlu unggah ulang.
    const semuaPenyedia = dicoba.length > 0 && nPenyedia === dicoba.length;
    return {
      ...base,
      ok: false,
      fail_reason: semuaPenyedia ? FAIL.LAYANAN : (akhir.reason ?? FAIL.AI),
      fail_detail: galat.join(' | ') || null,
      fail_kind: semuaPenyedia ? 'sistem' : 'berkas',
      result: null, usages, attempts, used_strong,
    };
  }

  const flags = checkConsistency(akhir.ex);
  if (akhir.warnings?.length) flags.push(...akhir.warnings);
  if (read.truncated) {
    flags.push('Hanya sebagian halaman CV yang terbaca (batas ukuran payload) — periksa berkas aslinya.');
  }
  const cfg = input.experienceConfig ?? DEFAULT_EXPERIENCE_CONFIG;
  const derived = derive(akhir.ex, cfg);
  const evidence: string[] = [
    ...(akhir.ex.pendidikan ?? []).map((p) => p.bukti),
    ...(akhir.ex.pengalaman ?? []).map((p) => p.bukti),
    ...Object.values(akhir.ex.custom ?? {}).map((v) => v?.bukti ?? ''),
  ].filter(Boolean);

  const result: ExtractResult = {
    data: akhir.ex,
    derived,
    evidence,
    flags,                          // pelanggaran konsistensi -> Perlu Review, data TIDAK dibuang
    source: 'ai',
    confidence: read.route === 'text' ? 0.9 : 0.8,
    model: usages.at(-1)?.model ?? config.AI_MODEL_FAST,
    prompt_version: PROMPT_VERSION,
  };
  return { ...base, ok: true, fail_reason: null, result, usages, attempts, used_strong };
}

/** Ringkasan gagal baca yang ramah UI (uiux.md §4.4). */
export function failReasonUI(reason: string | null): string {
  if (!reason) return 'CV tidak dapat dibaca. Periksa file asli.';
  if (/buram|resolusi|miring/i.test(reason)) return FAIL.BURAM;
  if (/halaman|render/i.test(reason)) return 'CV tidak dapat dibaca. Periksa file asli.';
  return 'CV tidak dapat dibaca. Periksa file asli.';
}
