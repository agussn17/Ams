import {
  deleteOfflineMeterPhoto,
  getOfflineMeterPhoto,
  isOfflinePhotoRef,
  saveOfflineMeterPhoto
} from './offlinePhotoStore';

export const REQUIRED_API_VERSION = 2;

const QUEUE_KEY = 'air_system_offline_queue_v1';
const DEAD_KEY = 'air_system_offline_dead_v1';
const MAX_DEAD_LETTERS = 50;
const MAX_QUEUE_SIZE = 200;

let activeFlush: Promise<number> | null = null;
let inflightActionCount = 0;
let context: { username?: string; periode?: string; onDataVersion?: (version: number) => void } = {};
let writesBlockedByApiVersion = false;

export function parseApiVersion(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

export function isApiVersionCompatible(apiVersion: unknown): boolean {
  return parseApiVersion(apiVersion) >= REQUIRED_API_VERSION;
}

export function setWritesBlockedByApiVersion(blocked: boolean): void {
  writesBlockedByApiVersion = blocked;
}

export function areWritesBlockedByApiVersion(): boolean {
  return writesBlockedByApiVersion;
}

export interface OfflineActionItem {
  id: string;
  createdAt: string;
  payload: Record<string, any>;
  /** Pemilik antrean: hanya akun yang sama yang boleh mengirim ulang. */
  username?: string;
  /** Jumlah respons non-JSON (error HTML dari Google) agar tidak macet selamanya. */
  attempts?: number;
}

export interface OfflineRejection {
  action: string;
  message: string;
  code?: string;
  at: string;
  payload: Record<string, any>;
  /** Pemilik aksi yang ditolak agar pembersihan dead-letter saat logout tidak menghapus akun lain. */
  username?: string;
}

export interface OfflineStorageFullDetail {
  queueLength: number;
  message: string;
  droppedPhotoCustomerId?: string;
  action?: string;
}

export interface OfflinePhotoWarningDetail {
  action: string;
  id?: string;
  message: string;
}

/** Dipanggil App: akun & periode aktif, dipakai untuk menandai setiap aksi yang dikirim/diantrekan. */
export function setOfflineContext(next: {
  username?: string;
  periode?: string;
  onDataVersion?: (version: number) => void;
}): void {
  context = { ...context, ...next };
}

export function loadOfflineQueue(): OfflineActionItem[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function dispatchStorageFull(
  queueLength: number,
  message: string,
  extra?: { droppedPhotoCustomerId?: string; action?: string }
): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OfflineStorageFullDetail>('offline-storage-full', {
      detail: { queueLength, message, ...extra }
    }));
  }
}

function dispatchPhotoWarning(payload: Record<string, any>, rawWarning: unknown): void {
  const message = typeof rawWarning === 'string' ? rawWarning.trim() : '';
  if (!message || typeof window === 'undefined') return;
  const action = String(payload.action || '');
  const id = payload.id !== undefined ? String(payload.id).trim() : undefined;
  window.dispatchEvent(new CustomEvent<OfflinePhotoWarningDetail>('offline-photo-warning', {
    detail: {
      action,
      ...(id ? { id } : {}),
      message
    }
  }));
}

export function saveOfflineQueue(items: OfflineActionItem[], emitQuotaEvent = true): boolean {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('offline-queue-changed'));
    }
    return true;
  } catch (err: any) {
    const isQuotaExceeded =
      err?.name === 'QuotaExceededError' ||
      err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err?.code === 22 ||
      err?.code === 1014;
    if (isQuotaExceeded && emitQuotaEvent) {
      dispatchStorageFull(
        items.length,
        'Penyimpanan browser penuh. Antrean data offline tidak dapat disimpan; segera hubungkan internet dan lakukan sinkronisasi.'
      );
    }
    return false;
  }
}

export function loadDeadLetters(): OfflineRejection[] {
  try {
    const raw = localStorage.getItem(DEAD_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function reportRejected(payload: Record<string, any>, message: string, code?: string): void {
  const entry: OfflineRejection = {
    action: String(payload?.action || ''),
    message: message || 'Ditolak server.',
    code: code ? String(code) : undefined,
    at: new Date().toISOString(),
    payload,
    username: context.username
  };
  try {
    const dead = [entry, ...loadDeadLetters()].slice(0, MAX_DEAD_LETTERS);
    localStorage.setItem(DEAD_KEY, JSON.stringify(dead));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OfflineRejection>('offline-rejected', { detail: entry }));
  }
}

/** Tandai aksi dengan periode & waktu asli perangkat (dipakai server agar tidak salah bulan). */
function stamp(payload: Record<string, any>): Record<string, any> {
  return {
    ...payload,
    periode: payload.periode ?? context.periode,
    clientTs: payload.clientTs ?? new Date().toISOString()
  };
}

function removeFromQueue(ids: Set<string>, attemptUpdates?: Map<string, number>): void {
  if (ids.size === 0 && (!attemptUpdates || attemptUpdates.size === 0)) return;
  const latest = loadOfflineQueue()
    .filter(item => !ids.has(item.id))
    .map(item => (attemptUpdates?.has(item.id) ? { ...item, attempts: attemptUpdates.get(item.id) } : item));
  saveOfflineQueue(latest);
}

export async function sendOrQueueAction(
  webAppUrl: string | undefined,
  token: string | undefined,
  payload: Record<string, any>
): Promise<boolean> {
  if (writesBlockedByApiVersion) return false;
  const url = (webAppUrl || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) return false;

  const stamped = stamp(payload);

  const enqueue = async () => {
    const current = loadOfflineQueue();
    if (current.length >= MAX_QUEUE_SIZE) {
      dispatchStorageFull(
        current.length,
        `Antrean offline telah mencapai batas maksimal (${MAX_QUEUE_SIZE} aksi). Hubungkan internet dan lakukan sinkronisasi sebelum menambahkan aksi baru.`,
        { action: String(stamped.action || '') }
      );
      return;
    }
    let queuePayload = stamped;
    if (typeof stamped.fotoMeter === 'string' && stamped.fotoMeter.startsWith('data:image/')) {
      const storedRef = await saveOfflineMeterPhoto(stamped.fotoMeter, String(stamped.id || 'photo'));
      queuePayload = { ...stamped, fotoMeter: storedRef };
    }
    const item: OfflineActionItem = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      payload: queuePayload,
      username: context.username,
      attempts: 0
    };
    current.push(item);
    const hasPhoto = Boolean(queuePayload.fotoMeter);
    if (!saveOfflineQueue(current, !hasPhoto) && hasPhoto) {
      const payloadWithoutPhoto = { ...queuePayload };
      delete payloadWithoutPhoto.fotoMeter;
      current[current.length - 1] = { ...item, payload: payloadWithoutPhoto };
      if (saveOfflineQueue(current, true)) {
        const actionName = String(queuePayload.action || '');
        const droppedPhotoCustomerId =
          actionName === 'saveMeter' || actionName === 'reviseMeter'
            ? String(queuePayload.id || '').trim()
            : '';
        dispatchStorageFull(
          current.length,
          'Penyimpanan browser penuh. Data tetap disimpan ke antrean offline tanpa foto meter; segera hubungkan internet untuk sinkronisasi.',
          {
            action: actionName,
            ...(droppedPhotoCustomerId ? { droppedPhotoCustomerId } : {})
          }
        );
      }
    }
  };

  if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    await enqueue();
    return false;
  }

  inflightActionCount++;
  try {
    const rawPhotoRef = typeof stamped.fotoMeter === 'string' ? stamped.fotoMeter.trim() : '';
    const requestPayload = { ...stamped };
    let sentOfflinePhotoRef = '';
    if (isOfflinePhotoRef(rawPhotoRef)) {
      const loadedDataUrl = await getOfflineMeterPhoto(rawPhotoRef);
      if (loadedDataUrl) {
        requestPayload.fotoMeter = loadedDataUrl;
        sentOfflinePhotoRef = rawPhotoRef;
      } else {
        delete requestPayload.fotoMeter;
        dispatchPhotoWarning(
          stamped,
          'Foto meter offline tidak ditemukan di penyimpanan lokal; angka meter tetap disimpan.'
        );
      }
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...requestPayload, offlineQueued: false, token })
    });
    const data = await res.json();
    if (data && data.success === true) {
      if (sentOfflinePhotoRef) {
        void deleteOfflineMeterPhoto(sentOfflinePhotoRef);
      }
      if (typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
        context.onDataVersion?.(data.dataVersion);
      }
      dispatchPhotoWarning(stamped, data.photoWarning);
      return true;
    }
    if (data?.authRequired) {
      await enqueue();
      window.dispatchEvent(new Event('auth-expired'));
      return false;
    }
    if (!data || data.success !== false || data.retryable) {
      await enqueue();
      return false;
    }
    // Ditolak permanen oleh server: jangan hilang diam-diam, beri tahu pengguna.
    reportRejected(stamped, data.message, data.code);
    return false;
  } catch {
    await enqueue();
    return false;
  } finally {
    inflightActionCount = Math.max(0, inflightActionCount - 1);
  }
}

export function flushOfflineActions(
  webAppUrl: string | undefined,
  token: string | undefined
): Promise<number> {
  if (!hasPendingOfflineActions()) return Promise.resolve(0);
  if (activeFlush) return activeFlush;
  const run = () => flushQueue(webAppUrl, token);
  // Web Locks: cegah dua tab mengirim antrean yang sama bersamaan (duplikasi).
  const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  const started: Promise<number> = locks && typeof locks.request === 'function'
    ? locks.request('air-offline-flush', run)
    : run();
  activeFlush = started.finally(() => {
    activeFlush = null;
  });
  return activeFlush;
}

async function flushQueue(
  webAppUrl: string | undefined,
  token: string | undefined
): Promise<number> {
  if (writesBlockedByApiVersion) return 0;
  const url = (webAppUrl || '').trim();
  if (!url || !/^https?:\/\//i.test(url) || !token) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

  const me = (context.username || '').trim().toLowerCase();
  // Antrean milik akun lain di perangkat ini tidak dikirim dengan token akun ini.
  const queue = loadOfflineQueue().filter(
    item => !item.username || !me || item.username.trim().toLowerCase() === me
  );
  if (queue.length === 0) return 0;

  let synced = 0;

  for (const item of queue) {
    const rawPhotoRef = typeof item.payload.fotoMeter === 'string' ? item.payload.fotoMeter.trim() : '';
    const requestPayload = { ...item.payload };
    let sentOfflinePhotoRef = '';
    if (isOfflinePhotoRef(rawPhotoRef)) {
      const loadedDataUrl = await getOfflineMeterPhoto(rawPhotoRef);
      if (loadedDataUrl) {
        requestPayload.fotoMeter = loadedDataUrl;
        sentOfflinePhotoRef = rawPhotoRef;
      } else {
        delete requestPayload.fotoMeter;
        dispatchPhotoWarning(
          item.payload,
          'Foto meter offline tidak ditemukan di penyimpanan lokal; angka meter tetap dikirim.'
        );
      }
    }

    let data: any;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...requestPayload, offlineQueued: true, token })
      });
      data = await res.json();
    } catch (err) {
      if (err instanceof SyntaxError) {
        // Respons non-JSON bersifat sementara (mis. halaman error/maintenance Google).
        // Pertahankan item di antrean tanpa memindahkannya ke dead-letter agar dapat dicoba ulang.
        const attempts = (item.attempts || 0) + 1;
        removeFromQueue(new Set(), new Map([[item.id, attempts]]));
      }
      break; // jaringan bermasalah / respons buruk: coba lagi nanti, urutan dijaga
    }

    if (data && data.success === true) {
      if (sentOfflinePhotoRef) {
        void deleteOfflineMeterPhoto(sentOfflinePhotoRef);
      }
      if (typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
        context.onDataVersion?.(data.dataVersion);
      }
      dispatchPhotoWarning(item.payload, data.photoWarning);
      synced++;
      removeFromQueue(new Set([item.id])); // simpan per item agar aman bila tab tertutup di tengah jalan
      continue;
    }
    if (data?.authRequired) {
      window.dispatchEvent(new Event('auth-expired'));
      break;
    }
    if (!data || data.success !== false || data.retryable) {
      break; // respons tidak valid / server sibuk: urutan tetap dijaga
    }
    // Ditolak permanen: pindahkan ke dead-letter agar TIDAK memblokir item di belakangnya.
    reportRejected(item.payload, data?.message || 'Ditolak server.', data?.code);
    removeFromQueue(new Set([item.id]));
  }

  return synced;
}

/** Cek apakah akun saat ini masih punya antrean offline yang belum terkirim. */
export function hasPendingOfflineActions(): boolean {
  const me = (context.username || '').trim().toLowerCase();
  return loadOfflineQueue().some(
    item => !item.username || !me || item.username.trim().toLowerCase() === me
  );
}

/** Hitung jumlah antrean offline milik akun saat ini yang belum terkirim. */
export function getPendingOfflineCountForCurrentUser(): number {
  const me = (context.username || '').trim().toLowerCase();
  return loadOfflineQueue().filter(
    item => !item.username || !me || item.username.trim().toLowerCase() === me
  ).length;
}

/** Cek apakah sedang ada aksi tulis yang masih berjalan (in-flight) ke server. */
export function hasInflightActions(): boolean {
  return inflightActionCount > 0 || activeFlush !== null;
}

/** Bersihkan catatan penolakan aksi (dead-letter) dari perangkat (default: hanya milik akun saat ini). */
export function clearOfflineDeadLetters(onlyCurrentUser = true): void {
  try {
    const me = (context.username || '').trim().toLowerCase();
    if (onlyCurrentUser && me) {
      const remaining = loadDeadLetters().filter(
        item => Boolean(item.username && item.username.trim().toLowerCase() !== me)
      );
      if (remaining.length === 0) {
        localStorage.removeItem(DEAD_KEY);
      } else {
        localStorage.setItem(DEAD_KEY, JSON.stringify(remaining));
      }
      return;
    }
    localStorage.removeItem(DEAD_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Bersihkan antrean aksi offline yang belum terkirim (default: hanya milik akun saat ini). */
export function clearOfflineQueue(onlyCurrentUser = true): void {
  try {
    const me = (context.username || '').trim().toLowerCase();
    if (onlyCurrentUser && me) {
      const remaining = loadOfflineQueue().filter(
        item => Boolean(item.username && item.username.trim().toLowerCase() !== me)
      );
      if (remaining.length === 0) {
        localStorage.removeItem(QUEUE_KEY);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('offline-queue-changed'));
        }
      } else {
        saveOfflineQueue(remaining, false);
      }
      return;
    }
    localStorage.removeItem(QUEUE_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('offline-queue-changed'));
    }
  } catch {
    // ignore storage errors
  }
}
