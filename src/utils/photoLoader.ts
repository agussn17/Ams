import { extractDriveFileId, isValidGasWebAppUrl } from './formatters';

export const MAX_METER_PHOTO_BYTES = 400 * 1024;
export const MAX_METER_PHOTO_BASE64_CHARS = 546140;
export const DEFAULT_METER_PHOTO_MAX_DIM = 800;
export const DEFAULT_METER_PHOTO_QUALITY = 0.65;
const MAX_CACHE_ENTRIES = 24;
const SAFE_RETURNED_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const RASTER_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;

export interface CompressedMeterPhoto {
  dataUrl: string;
  sizeBytes: number;
  sizeKb: number;
  width: number;
  height: number;
}

const photoCache = new Map<string, string>();

export function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = (commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl).replace(/\s+/g, '');
  if (!b64) return 0;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/**
 * Kompresi foto meteran berbasis HTML5 Canvas sebelum disimpan/diunggah ke GAS.
 * Sisi terpanjang dibatasi maxDimension (default 800px) secara proporsional;
 * gambar yang sudah <= maxDimension dipertahankan dimensinya, lalu diekspor ke JPEG 0.65.
 */
export function compressMeterPhoto(
  file: File,
  options?: { maxDimension?: number; quality?: number }
): Promise<CompressedMeterPhoto> {
  const maxDimension = options?.maxDimension && options.maxDimension > 0
    ? options.maxDimension
    : DEFAULT_METER_PHOTO_MAX_DIM;
  const quality = typeof options?.quality === 'number' && options.quality > 0 && options.quality <= 1
    ? options.quality
    : DEFAULT_METER_PHOTO_QUALITY;

  const mime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  const isRasterImageMime = mime.startsWith('image/') && mime !== 'image/svg+xml';
  const isRasterImageExt = RASTER_IMAGE_EXT_RE.test(file.name || '');
  if (!isRasterImageMime && !(mime === '' && isRasterImageExt)) {
    return Promise.reject(new Error('File yang dipilih bukan gambar. Pilih foto berformat JPG, PNG, atau WebP.'));
  }

  return new Promise<CompressedMeterPhoto>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error('Gagal membaca file gambar. Silakan coba pilih foto lain.'));
    };
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result !== 'string') {
        reject(new Error('Data gambar tidak valid. Silakan coba pilih foto lain.'));
        return;
      }
      const img = new Image();
      img.onerror = () => {
        reject(new Error('Gambar gagal dimuat atau rusak. Silakan pilih file foto yang lain.'));
      };
      img.onload = () => {
        try {
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;
          if (!width || !height) {
            reject(new Error('Dimensi gambar tidak valid. Silakan pilih foto lain.'));
            return;
          }

          if (width > height) {
            if (width > maxDimension) {
              height = Math.max(1, Math.round((height * maxDimension) / width));
              width = maxDimension;
            }
          } else if (height > maxDimension) {
            width = Math.max(1, Math.round((width * maxDimension) / height));
            height = maxDimension;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Gagal memproses gambar di browser. Silakan coba lagi.'));
            return;
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (!dataUrl || !dataUrl.startsWith('data:image/jpeg')) {
            reject(new Error('Gagal mengompresi gambar. Silakan pilih foto lain.'));
            return;
          }

          const commaIdx = dataUrl.indexOf(',');
          const cleanB64 = (commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl).replace(/\s+/g, '');
          if (!cleanB64 || cleanB64.length > MAX_METER_PHOTO_BASE64_CHARS) {
            reject(new Error('Ukuran foto setelah kompresi melebihi batas maksimal 400 KB. Pilih foto lain.'));
            return;
          }
          const sizeBytes = estimateBase64Bytes(dataUrl);
          if (sizeBytes > MAX_METER_PHOTO_BYTES) {
            reject(new Error('Ukuran foto setelah kompresi melebihi batas maksimal 400 KB. Pilih foto lain.'));
            return;
          }

          resolve({
            dataUrl,
            sizeBytes,
            sizeKb: Math.max(1, Math.round(sizeBytes / 1024)),
            width,
            height
          });
        } catch {
          reject(new Error('Terjadi kesalahan saat memproses gambar. Silakan pilih foto lain.'));
        }
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

export function clearPrivatePhotoCache(): void {
  photoCache.clear();
}

export async function fetchPrivateMeterPhoto(
  ref: string,
  webAppUrl?: string,
  token?: string,
  signal?: AbortSignal
): Promise<string> {
  const fileId = extractDriveFileId(ref);
  if (!fileId) {
    throw new Error('Referensi foto meter tidak valid.');
  }
  const cacheKey = `drive:${fileId}`;
  const cached = photoCache.get(cacheKey);
  if (cached) {
    // Refresh recency order so eviction behaves as LRU instead of FIFO.
    photoCache.delete(cacheKey);
    photoCache.set(cacheKey, cached);
    return cached;
  }

  const url = (webAppUrl || '').trim();
  if (!isValidGasWebAppUrl(url)) {
    throw new Error('URL sinkronisasi server belum diatur atau tidak valid.');
  }
  if (!token) {
    throw new Error('Login ulang untuk memuat foto meter dari server.');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15_000);
  const handleExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId);
      controller.abort();
    } else {
      signal.addEventListener('abort', handleExternalAbort, { once: true });
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'getPhoto', token, fileId }),
      signal: controller.signal
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('Waktu tunggu habis saat memuat foto meter dari server.');
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', handleExternalAbort);
    }
  }

  const httpStatus = typeof res.status === 'number' ? res.status : 0;
  if ((typeof res.ok === 'boolean' && !res.ok) || httpStatus >= 400) {
    throw new Error(`Gagal memuat foto meter dari server (HTTP ${httpStatus || 'error'}).`);
  }
  const data = await res.json();
  if (data?.authRequired) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('auth-expired'));
    }
    throw new Error(data.message || 'Sesi login telah berakhir. Silakan login kembali.');
  }
  if (!data || data.success === false) {
    throw new Error(data?.message || 'Gagal memuat foto meter dari server.');
  }
  const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl.trim() : '';
  if (!SAFE_RETURNED_IMAGE_RE.test(dataUrl)) {
    throw new Error('Format foto yang diterima dari server tidak valid.');
  }

  if (photoCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = photoCache.keys().next().value;
    if (oldestKey) photoCache.delete(oldestKey);
  }
  photoCache.set(cacheKey, dataUrl);
  return dataUrl;
}
