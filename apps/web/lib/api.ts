export const API_BASE = '/api/v1';

/**
 * Kalimat cadangan untuk galat yang tidak membawa pesan dari server.
 * Tujuannya satu: pengguna tidak pernah melihat "HTTP 500", "Failed to fetch",
 * atau nama kode internal. Pesan dari server tetap dipakai bila ada, karena
 * API memang mengirim pesan berbahasa Indonesia.
 */
const PESAN_STATUS: Record<number, string> = {
  400: 'Permintaan tidak dapat diproses. Periksa kembali isian Anda.',
  401: 'Sesi Anda sudah berakhir. Silakan masuk kembali.',
  403: 'Anda tidak punya akses untuk tindakan ini.',
  404: 'Data yang Anda cari tidak ditemukan.',
  409: 'Data sudah berubah. Muat ulang halaman, lalu coba lagi.',
  413: 'Berkas terlalu besar untuk diunggah.',
  422: 'Data yang dikirim belum lengkap atau tidak sesuai.',
  429: 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.',
  500: 'Server sedang bermasalah. Coba lagi beberapa saat lagi.',
  502: 'Server sedang tidak dapat dihubungi. Coba lagi beberapa saat lagi.',
  503: 'Layanan sedang tidak tersedia. Coba lagi beberapa saat lagi.',
  504: 'Server terlalu lama menjawab. Coba lagi beberapa saat lagi.',
};

export function friendlyStatus(status: number): string {
  if (PESAN_STATUS[status]) return PESAN_STATUS[status];
  if (status >= 500) return 'Server sedang bermasalah. Coba lagi beberapa saat lagi.';
  return 'Permintaan tidak dapat diproses. Coba lagi.';
}

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(message: string, code: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(API_BASE + path, {
      credentials: 'include',
      ...init,
      headers: {
        ...(init?.body && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    // fetch melempar TypeError "Failed to fetch" saat jaringan/server mati.
    throw new ApiError(
      'Tidak dapat terhubung ke server. Periksa koneksi Anda, lalu coba lagi.',
      'NETWORK',
      0,
    );
  }

  const raw = await res.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiError(
      err?.message ?? friendlyStatus(res.status),
      err?.code ?? 'INTERNAL',
      res.status,
      err?.details,
    );
  }

  return data as T;
}

/** Upload satu file dengan progress (XHR karena fetch belum melaporkan progress upload). */
export function uploadFile<T>(
  path: string,
  file: File,
  onProgress?: (pct: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API_BASE + path);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as T);
        return;
      }
      const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
      reject(new ApiError(err?.message ?? friendlyStatus(xhr.status), err?.code ?? 'INTERNAL', xhr.status));
    };

    xhr.onerror = () => reject(new ApiError('Gagal terhubung ke server.', 'NETWORK', 0));

    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

export function messageOf(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) {
    // Jangan pernah tampilkan pesan bawaan peramban ("Failed to fetch",
    // "NetworkError when attempting to fetch resource") ke layar.
    if (/fetch|network|load failed/i.test(e.message)) {
      return 'Tidak dapat terhubung ke server. Periksa koneksi Anda, lalu coba lagi.';
    }
    return e.message;
  }
  return 'Terjadi kendala saat memproses permintaan. Coba lagi.';
}
