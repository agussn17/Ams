import { extractDriveFileId } from './formatters';

export const MAX_METER_PHOTO_BYTES = 400 * 1024;
const MAX_CACHE_ENTRIES = 60;
const SAFE_RETURNED_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i;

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
    return cached;
  }

  const url = (webAppUrl || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('URL sinkronisasi server belum diatur.');
  }
  if (!token) {
    throw new Error('Login ulang untuk memuat foto meter dari server.');
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'getPhoto', token, fileId }),
    signal
  });
  const data = await res.json();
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
