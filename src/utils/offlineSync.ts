import {
  cleanupOrphanOfflineMeterPhotos,
  deleteOfflineMeterPhoto,
  getOfflineMeterPhoto,
  isOfflinePhotoRef,
  saveOfflineMeterPhoto
} from './offlinePhotoStore';
import { isValidGasWebAppUrl } from './formatters';

export const REQUIRED_API_VERSION = 3;
const OFFLINE_FETCH_TIMEOUT_MS = 20_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = OFFLINE_FETCH_TIMEOUT_MS
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

function isHttpErrorResponse(res: Response): boolean {
  const status = typeof res.status === 'number' ? res.status : 0;
  return (typeof res.ok === 'boolean' && !res.ok) || status >= 400;
}

type HttpErrorClass = 'retryable' | 'auth' | 'permanent_4xx';

const PERMANENT_HTTP_4XX_STATUSES = new Set([400, 404, 413, 422]);

function classifyHttpErrorStatus(status: number): HttpErrorClass {
  if (status === 401 || status === 403) return 'auth';
  if (PERMANENT_HTTP_4XX_STATUSES.has(status)) return 'permanent_4xx';
  return 'retryable';
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

async function readJsonSafely(res: Response): Promise<any | null> {
  if (!res || typeof res.json !== 'function') return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

const QUEUE_KEY = 'air_system_offline_queue_v1';
const DEAD_KEY = 'air_system_offline_dead_v1';
const METERS_STORAGE_KEY = 'air_system_meters_v6';
const MAX_DEAD_LETTERS = 500;
const MAX_QUEUE_SIZE = 200;
export const MAX_NON_JSON_ATTEMPTS = 5;
export const NON_JSON_BACKOFF_MS = [15_000, 60_000, 300_000, 900_000, 1_800_000];
export const MAX_HTTP_4XX_ATTEMPTS = 5;
export const HTTP_RETRY_BACKOFF_MS = [15_000, 60_000, 300_000, 900_000, 1_800_000];
export const MAX_RETRYABLE_BEFORE_ROTATE = 3;
export const OFFLINE_QUEUE_CHANGED_EVENT = 'offline-queue-changed';
export const OFFLINE_DEAD_LETTER_CHANGED_EVENT = 'offline-dead-letter-changed';

// Penghitung retry in-memory khusus error sementara (429/5xx/408/timeout/proxy 401-403)
// agar tidak mencemari item.attempts yang khusus untuk batas penolakan permanen (non-JSON & 4xx).
const transientRetryCounts = new Map<string, number>();

export type OfflineOwnerRelation = 'current' | 'other' | 'unowned';

let activeFlush: Promise<number> | null = null;
let inflightActionCount = 0;
let context: {
  username?: string;
  periode?: string;
  onDataVersion?: (version: number) => void;
  getActivePhotoRefs?: () => Iterable<string>;
} = {};
let writesBlockedByApiVersion = false;

function normalizeUsername(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function classifyOfflineOwner(
  itemUsername?: string | null,
  activeUsername?: string | null
): OfflineOwnerRelation {
  const owner = normalizeUsername(itemUsername);
  if (!owner) return 'unowned';
  const active = normalizeUsername(activeUsername !== undefined ? activeUsername : context.username);
  if (!active) return 'other';
  return owner === active ? 'current' : 'other';
}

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
  /** Jumlah kegagalan retryable berturut-turut dari server agar item bermasalah dapat diputar ke belakang antrean (AMS-06). */
  retryableCount?: number;
  /** Timestamp epoch ms paling awal item boleh dicoba ulang setelah respons non-JSON. */
  nextRetryAt?: number;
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

function isQuotaError(err: any): boolean {
  return (
    err?.name === 'QuotaExceededError' ||
    err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err?.code === 22 ||
    err?.code === 1014
  );
}

function dispatchQueueChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OFFLINE_QUEUE_CHANGED_EVENT));
  }
}

function dispatchDeadLetterChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OFFLINE_DEAD_LETTER_CHANGED_EVENT));
  }
}

/** Dipanggil App: akun & periode aktif, dipakai untuk menandai setiap aksi yang dikirim/diantrekan. */
export function setOfflineContext(next: {
  username?: string;
  periode?: string;
  onDataVersion?: (version: number) => void;
  getActivePhotoRefs?: () => Iterable<string>;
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
    dispatchQueueChanged();
    return true;
  } catch (err: any) {
    if (isQuotaError(err) && emitQuotaEvent) {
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

function readJsonArraySafe<T>(key: string): { ok: boolean; items: T[] } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ok: true, items: [] };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { ok: false, items: [] };
    return { ok: true, items: parsed };
  } catch {
    return { ok: false, items: [] };
  }
}

function tryGetAllReferencedOfflinePhotoRefs(extraRefs?: Iterable<string>): Set<string> | null {
  const queueRes = readJsonArraySafe<OfflineActionItem>(QUEUE_KEY);
  if (!queueRes.ok) return null;
  const deadRes = readJsonArraySafe<OfflineRejection>(DEAD_KEY);
  if (!deadRes.ok) return null;
  const metersRes = readJsonArraySafe<{ fotoMeter?: unknown }>(METERS_STORAGE_KEY);
  if (!metersRes.ok) return null;

  const refs = new Set<string>();
  const addIfOffline = (raw: unknown) => {
    if (typeof raw === 'string' && isOfflinePhotoRef(raw)) {
      refs.add(raw.trim());
    }
  };
  for (const item of queueRes.items) {
    addIfOffline(item?.payload?.fotoMeter);
  }
  for (const dead of deadRes.items) {
    addIfOffline(dead?.payload?.fotoMeter);
  }
  for (const meter of metersRes.items) {
    addIfOffline(meter?.fotoMeter);
  }
  if (context.getActivePhotoRefs) {
    try {
      for (const ref of context.getActivePhotoRefs()) {
        addIfOffline(ref);
      }
    } catch {
      return null;
    }
  }
  if (extraRefs) {
    for (const ref of extraRefs) {
      addIfOffline(ref);
    }
  }
  return refs;
}

/** Baca referensi foto idb: dari antrean offline dan dead-letter secara fail-safe (null bila storage korup/gagal dibaca). */
export function readQueueAndDeadLetterPhotoRefsSafe(): { queueFotoRefs: string[]; deadLetterFotoRefs: string[] } | null {
  const queueRes = readJsonArraySafe<OfflineActionItem>(QUEUE_KEY);
  if (!queueRes.ok) return null;
  const deadRes = readJsonArraySafe<OfflineRejection>(DEAD_KEY);
  if (!deadRes.ok) return null;
  const queueFotoRefs: string[] = [];
  for (const item of queueRes.items) {
    if (typeof item?.payload?.fotoMeter === 'string' && isOfflinePhotoRef(item.payload.fotoMeter)) {
      queueFotoRefs.push(item.payload.fotoMeter.trim());
    }
  }
  const deadLetterFotoRefs: string[] = [];
  for (const dead of deadRes.items) {
    if (typeof dead?.payload?.fotoMeter === 'string' && isOfflinePhotoRef(dead.payload.fotoMeter)) {
      deadLetterFotoRefs.push(dead.payload.fotoMeter.trim());
    }
  }
  return { queueFotoRefs, deadLetterFotoRefs };
}

/** Kumpulkan seluruh referensi idb: yang masih dipakai di antrean, dead-letter, data meter aktif, atau referensi tambahan. */
export function getReferencedOfflinePhotoRefs(extraRefs?: Iterable<string>): Set<string> {
  const refs = new Set<string>();
  const addIfOffline = (raw: unknown) => {
    if (typeof raw === 'string' && isOfflinePhotoRef(raw)) {
      refs.add(raw.trim());
    }
  };
  for (const item of loadOfflineQueue()) {
    addIfOffline(item?.payload?.fotoMeter);
  }
  for (const dead of loadDeadLetters()) {
    addIfOffline(dead?.payload?.fotoMeter);
  }
  const metersRes = readJsonArraySafe<{ fotoMeter?: unknown }>(METERS_STORAGE_KEY);
  if (metersRes.ok) {
    for (const meter of metersRes.items) {
      addIfOffline(meter?.fotoMeter);
    }
  }
  if (context.getActivePhotoRefs) {
    try {
      for (const ref of context.getActivePhotoRefs()) {
        addIfOffline(ref);
      }
    } catch {
      // ignore error in non-destructive inspection helper
    }
  }
  if (extraRefs) {
    for (const ref of extraRefs) {
      addIfOffline(ref);
    }
  }
  return refs;
}

export function isOfflinePhotoRefReferenced(ref?: string | null): boolean {
  if (!isOfflinePhotoRef(ref)) return false;
  const activeRefs = tryGetAllReferencedOfflinePhotoRefs();
  // Fail-safe: bila status referensi tidak dapat dipastikan, anggap masih direferensikan.
  if (!activeRefs) return true;
  return activeRefs.has(String(ref).trim());
}

function deleteUnreferencedPhotos(candidateRefs: Iterable<string>): void {
  const candidates = new Set<string>();
  for (const ref of candidateRefs) {
    if (typeof ref === 'string' && isOfflinePhotoRef(ref)) {
      candidates.add(ref.trim());
    }
  }
  if (candidates.size === 0) return;
  const activeRefs = tryGetAllReferencedOfflinePhotoRefs();
  // Fail-safe: bila status referensi tidak dapat dipastikan, pertahankan seluruh foto.
  if (!activeRefs) return;
  for (const ref of candidates) {
    if (!activeRefs.has(ref)) {
      void deleteOfflineMeterPhoto(ref);
    }
  }
}

/** Bersihkan foto orphan di IndexedDB secara aman (hanya saat tidak ada proses in-flight dan status referensi pasti). */
export async function cleanupOrphanOfflinePhotos(
  extraActiveRefs?: Iterable<string>,
  gracePeriodMs?: number
): Promise<number> {
  if (hasInflightActions()) return 0;
  const activeRefs = tryGetAllReferencedOfflinePhotoRefs(extraActiveRefs);
  if (!activeRefs) return 0;
  return cleanupOrphanOfflineMeterPhotos(activeRefs, gracePeriodMs);
}

function stripInlineBase64Photo(payload: Record<string, any>): Record<string, any> {
  if (typeof payload?.fotoMeter === 'string' && payload.fotoMeter.startsWith('data:image/')) {
    const next = { ...payload };
    delete next.fotoMeter;
    return next;
  }
  return payload;
}

function trySaveDeadLetters(entries: OfflineRejection[]): boolean {
  try {
    localStorage.setItem(DEAD_KEY, JSON.stringify(entries));
    dispatchDeadLetterChanged();
    return true;
  } catch {
    return false;
  }
}

function reportRejected(
  payload: Record<string, any>,
  message: string,
  code?: string,
  ownerUsername?: string
): boolean {
  const cleanOwner = typeof ownerUsername === 'string' && ownerUsername.trim() ? ownerUsername.trim() : undefined;
  const entry: OfflineRejection = {
    action: String(payload?.action || ''),
    message: message || 'Ditolak server.',
    code: code ? String(code) : undefined,
    at: new Date().toISOString(),
    payload,
    username: cleanOwner
  };

  const combined = [entry, ...loadDeadLetters()];
  const dead = combined.slice(0, MAX_DEAD_LETTERS);
  const dropped = combined.slice(MAX_DEAD_LETTERS);

  let saved = trySaveDeadLetters(dead);
  if (!saved) {
    const compactEntry: OfflineRejection = {
      ...entry,
      payload: stripInlineBase64Photo(entry.payload)
    };
    const compactDead = [compactEntry, ...dead.slice(1)];
    saved = trySaveDeadLetters(compactDead);
  }
  if (!saved) {
    const allCompactDead = dead.map((item, idx) => ({
      ...(idx === 0 ? entry : item),
      payload: stripInlineBase64Photo(item.payload)
    }));
    saved = trySaveDeadLetters(allCompactDead);
  }

  if (saved && dropped.length > 0) {
    const droppedRefs = dropped
      .map(item => item?.payload?.fotoMeter)
      .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref));
    if (droppedRefs.length > 0) {
      deleteUnreferencedPhotos(droppedRefs);
    }
    dispatchStorageFull(
      loadOfflineQueue().length,
      `Daftar aksi ditolak mencapai batas ${MAX_DEAD_LETTERS} entri; ${dropped.length} catatan terlama dihapus otomatis. Segera unduh daftar untuk arsip.`,
      { action: entry.action }
    );
  }

  if (!saved) {
    dispatchStorageFull(
      loadOfflineQueue().length,
      `Penyimpanan browser penuh. Catatan penolakan (${entry.action || 'aksi'}) gagal disimpan ke daftar riwayat gagal: ${entry.message}`,
      { action: entry.action }
    );
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OfflineRejection>('offline-rejected', { detail: entry }));
  }

  return saved;
}

/** Tandai aksi dengan periode & waktu asli perangkat (dipakai server agar tidak salah bulan). */
function stamp(payload: Record<string, any>): Record<string, any> {
  return {
    ...payload,
    periode: payload.periode ?? context.periode,
    clientTs: payload.clientTs ?? new Date().toISOString()
  };
}

function rotateQueueItemToBack(itemId: string, retryableCount: number, backoffMs: number): void {
  const latest = loadOfflineQueue();
  const idx = latest.findIndex(entry => entry.id === itemId);
  if (idx === -1) return;
  const [target] = latest.splice(idx, 1);
  latest.push({
    ...target,
    retryableCount,
    nextRetryAt: Date.now() + backoffMs
  });
  saveOfflineQueue(latest);
}

function scheduleTransientBackoff(itemId: string, existingAttempts?: number, existingRetryableCount?: number): void {
  const count = (transientRetryCounts.get(itemId) || 0) + 1;
  transientRetryCounts.set(itemId, count);
  const backoffMs = HTTP_RETRY_BACKOFF_MS[Math.min(count - 1, HTTP_RETRY_BACKOFF_MS.length - 1)];
  const meta: { attempts: number; nextRetryAt?: number; retryableCount?: number } = {
    attempts: existingAttempts || 0,
    nextRetryAt: Date.now() + backoffMs
  };
  if (existingRetryableCount !== undefined) {
    meta.retryableCount = existingRetryableCount;
  }
  updateQueue(new Set(), new Map([[itemId, meta]]));
}

function updateQueue(
  idsToRemove: Set<string>,
  metaUpdates?: Map<string, { attempts: number; nextRetryAt?: number; retryableCount?: number }>
): void {
  if (idsToRemove.size === 0 && (!metaUpdates || metaUpdates.size === 0)) return;
  for (const id of idsToRemove) {
    transientRetryCounts.delete(id);
  }
  const latest = loadOfflineQueue()
    .filter(item => !idsToRemove.has(item.id))
    .map(item => {
      const meta = metaUpdates?.get(item.id);
      if (!meta) return item;
      return {
        ...item,
        attempts: meta.attempts,
        nextRetryAt: meta.nextRetryAt,
        ...(meta.retryableCount !== undefined ? { retryableCount: meta.retryableCount } : {})
      };
    });
  saveOfflineQueue(latest);
}

export type OfflineActionStatus = 'synced' | 'queued' | 'rejected' | 'failed';

export interface OfflineServerResponseData {
  noTransaksi?: string;
  jumlahBayar?: number;
  diterima?: number;
  kembalian?: number;
  sisaTunggakan?: number;
  statusPembayaran?: string;
  photoWarning?: string;
  auditWarning?: string;
  auditQueueError?: boolean;
  versionRefreshPending?: boolean;
}

export interface OfflineActionResult {
  status: OfflineActionStatus;
  ok: boolean;
  queued: boolean;
  photoDropped?: boolean;
  authRequired?: boolean;
  message?: string;
  code?: string;
  serverData?: OfflineServerResponseData;
}

function extractServerResponseData(data: any): OfflineServerResponseData | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const out: OfflineServerResponseData = {};
  if (typeof data.noTransaksi === 'string' && data.noTransaksi.trim()) out.noTransaksi = data.noTransaksi.trim();
  if (typeof data.jumlahBayar === 'number' && Number.isFinite(data.jumlahBayar)) out.jumlahBayar = data.jumlahBayar;
  if (typeof data.diterima === 'number' && Number.isFinite(data.diterima)) out.diterima = data.diterima;
  if (typeof data.kembalian === 'number' && Number.isFinite(data.kembalian)) out.kembalian = data.kembalian;
  if (typeof data.sisaTunggakan === 'number' && Number.isFinite(data.sisaTunggakan)) out.sisaTunggakan = data.sisaTunggakan;
  if (typeof data.statusPembayaran === 'string' && data.statusPembayaran.trim()) out.statusPembayaran = data.statusPembayaran.trim();
  if (typeof data.photoWarning === 'string' && data.photoWarning.trim()) out.photoWarning = data.photoWarning.trim();
  if (typeof data.auditWarning === 'string' && data.auditWarning.trim()) out.auditWarning = data.auditWarning.trim();
  if (data.auditQueueError === true) out.auditQueueError = true;
  if (data.versionRefreshPending === true) out.versionRefreshPending = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

const OFFLINE_STORAGE_LOCK_NAME = 'air-offline-storage';
const OFFLINE_LEASE_PREFIX = 'air_system_lock_lease_v1_';

async function withLocalStorageLeaseLock<T>(
  lockName: string,
  ttlMs: number,
  maxWaitMs: number,
  fn: (isLeaseValid: () => boolean) => Promise<T>,
  onBusyValue?: () => T
): Promise<T> {
  if (typeof localStorage === 'undefined') {
    return fn(() => true);
  }
  const key = `${OFFLINE_LEASE_PREFIX}${lockName}`;
  const owner = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const deadline = Date.now() + maxWaitMs;
  let acquired = false;

  while (Date.now() <= deadline) {
    try {
      const now = Date.now();
      const raw = localStorage.getItem(key);
      let canTake = !raw;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= now) {
            canTake = true;
          }
        } catch {
          canTake = true;
        }
      }
      if (canTake) {
        localStorage.setItem(key, JSON.stringify({ owner, expiresAt: now + ttlMs }));
        const confirmRaw = localStorage.getItem(key);
        if (confirmRaw) {
          const confirmParsed = JSON.parse(confirmRaw);
          if (confirmParsed && confirmParsed.owner === owner) {
            acquired = true;
            break;
          }
        }
      }
    } catch {
      // Bila localStorage tidak bisa dipakai untuk lease, lanjutkan eksekusi aman tanpa macet.
      return fn(() => true);
    }
    if (maxWaitMs <= 0 || Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }

  if (!acquired) {
    if (onBusyValue) return onBusyValue();
    return fn(() => true);
  }

  let leaseLost = false;
  let renewTimer: ReturnType<typeof setInterval> | null = null;
  const verifyLease = (renew: boolean): boolean => {
    if (leaseLost) return false;
    try {
      const currentRaw = localStorage.getItem(key);
      if (!currentRaw) {
        leaseLost = true;
        return false;
      }
      const currentParsed = JSON.parse(currentRaw);
      if (!currentParsed || currentParsed.owner !== owner) {
        leaseLost = true;
        return false;
      }
      if (renew) {
        localStorage.setItem(key, JSON.stringify({ owner, expiresAt: Date.now() + ttlMs }));
      }
      return true;
    } catch {
      leaseLost = true;
      return false;
    }
  };

  if (ttlMs >= 5000 && typeof setInterval === 'function') {
    const renewIntervalMs = Math.max(1000, Math.floor(ttlMs / 3));
    renewTimer = setInterval(() => {
      if (!verifyLease(true) && renewTimer !== null) {
        clearInterval(renewTimer);
        renewTimer = null;
      }
    }, renewIntervalMs);
    if (typeof (renewTimer as { unref?: () => void }).unref === 'function') {
      (renewTimer as { unref: () => void }).unref();
    }
  }

  try {
    return await fn(() => verifyLease(false));
  } finally {
    if (renewTimer !== null) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
    try {
      const currentRaw = localStorage.getItem(key);
      if (currentRaw) {
        const currentParsed = JSON.parse(currentRaw);
        if (currentParsed && currentParsed.owner === owner) {
          localStorage.removeItem(key);
        }
      }
    } catch {}
  }
}

async function withOfflineStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request(OFFLINE_STORAGE_LOCK_NAME, fn);
  }
  return withLocalStorageLeaseLock(OFFLINE_STORAGE_LOCK_NAME, 5000, 1500, () => fn());
}

export async function sendOrQueueActionWithResult(
  webAppUrl: string | undefined,
  token: string | undefined,
  payload: Record<string, any>,
  options?: { allowQueue?: boolean }
): Promise<OfflineActionResult> {
  const allowQueue = options?.allowQueue !== false;
  if (writesBlockedByApiVersion) {
    return {
      status: 'failed',
      ok: false,
      queued: false,
      code: 'API_VERSION_OUTDATED',
      message: 'Backend Apps Script perlu diperbarui ke versi terbaru sebelum menyimpan perubahan.'
    };
  }
  const url = (webAppUrl || '').trim();
  if (!isValidGasWebAppUrl(url)) {
    return {
      status: 'failed',
      ok: false,
      queued: false,
      code: 'INVALID_URL',
      message: 'URL Web App Google Apps Script belum diatur atau tidak valid.'
    };
  }

  const requestOwner = typeof context.username === 'string' && context.username.trim()
    ? context.username.trim()
    : undefined;
  const stamped = stamp(payload);

  const enqueue = async (): Promise<OfflineActionResult> => {
    if (!allowQueue) {
      return {
        status: 'failed',
        ok: false,
        queued: false,
        code: 'QUEUE_DISALLOWED',
        message: 'Aksi ini memerlukan koneksi langsung ke server dan tidak dapat disimpan ke antrean offline.'
      };
    }
    // Cek awal sebelum operasi IndexedDB agar tidak menyimpan foto sia-sia saat antrean sudah penuh.
    const initialQueue = loadOfflineQueue();
    if (initialQueue.length >= MAX_QUEUE_SIZE) {
      if (isOfflinePhotoRef(stamped.fotoMeter)) {
        deleteUnreferencedPhotos([String(stamped.fotoMeter).trim()]);
      }
      const message = `Antrean offline telah mencapai batas maksimal (${MAX_QUEUE_SIZE} aksi). Hubungkan internet dan lakukan sinkronisasi sebelum menambahkan aksi baru.`;
      dispatchStorageFull(
        initialQueue.length,
        message,
        { action: String(stamped.action || '') }
      );
      return {
        status: 'failed',
        ok: false,
        queued: false,
        code: 'QUEUE_FULL',
        message
      };
    }
    let queuePayload = stamped;
    let candidatePhotoRef = '';
    if (typeof stamped.fotoMeter === 'string' && stamped.fotoMeter.startsWith('data:image/')) {
      const storedRef = await saveOfflineMeterPhoto(stamped.fotoMeter, String(stamped.id || 'photo'));
      queuePayload = { ...stamped, fotoMeter: storedRef };
      if (isOfflinePhotoRef(storedRef)) {
        candidatePhotoRef = storedRef.trim();
      } else if (storedRef.startsWith('data:image/')) {
        dispatchPhotoWarning(
          stamped,
          'IndexedDB tidak tersedia/diblokir; foto disimpan sementara di penyimpanan utama yang berkapasitas terbatas. Segera sinkronkan data.'
        );
      }
    } else if (isOfflinePhotoRef(stamped.fotoMeter)) {
      candidatePhotoRef = String(stamped.fotoMeter).trim();
    }

    return withOfflineStorageLock(async () => {
      const current = loadOfflineQueue();
      if (current.length >= MAX_QUEUE_SIZE) {
        if (candidatePhotoRef) {
          deleteUnreferencedPhotos([candidatePhotoRef]);
        }
        const message = `Antrean offline telah mencapai batas maksimal (${MAX_QUEUE_SIZE} aksi). Hubungkan internet dan lakukan sinkronisasi sebelum menambahkan aksi baru.`;
        dispatchStorageFull(
          current.length,
          message,
          { action: String(stamped.action || '') }
        );
        return {
          status: 'failed',
          ok: false,
          queued: false,
          code: 'QUEUE_FULL',
          message
        };
      }
      const item: OfflineActionItem = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        payload: queuePayload,
        username: requestOwner,
        attempts: 0
      };
      current.push(item);
      const hasPhoto = Boolean(queuePayload.fotoMeter);
      if (saveOfflineQueue(current, !hasPhoto)) {
        return {
          status: 'queued',
          ok: false,
          queued: true
        };
      }
      if (hasPhoto) {
        const payloadWithoutPhoto = { ...queuePayload };
        delete payloadWithoutPhoto.fotoMeter;
        current[current.length - 1] = { ...item, payload: payloadWithoutPhoto };
        if (saveOfflineQueue(current, true)) {
          const actionName = String(queuePayload.action || '');
          const droppedPhotoCustomerId =
            actionName === 'saveMeter' || actionName === 'reviseMeter'
              ? String(queuePayload.id || '').trim()
              : '';
          const droppedMessage = 'Penyimpanan browser penuh. Data tetap disimpan ke antrean offline tanpa foto meter; segera hubungkan internet untuk sinkronisasi.';
          dispatchStorageFull(
            current.length,
            droppedMessage,
            {
              action: actionName,
              ...(droppedPhotoCustomerId ? { droppedPhotoCustomerId } : {})
            }
          );
          if (candidatePhotoRef) {
            deleteUnreferencedPhotos([candidatePhotoRef]);
          }
          return {
            status: 'queued',
            ok: false,
            queued: true,
            photoDropped: true,
            code: 'PHOTO_DROPPED',
            message: droppedMessage
          };
        }
      }
      if (candidatePhotoRef) {
        deleteUnreferencedPhotos([candidatePhotoRef]);
      }
      return {
        status: 'failed',
        ok: false,
        queued: false,
        code: 'STORAGE_WRITE_FAILED',
        message: 'Antrean data offline gagal disimpan ke penyimpanan perangkat. Pastikan ruang browser tersedia lalu coba lagi.'
      };
    });
  };

  if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return enqueue();
  }
  // AMS-13 + GAP-02: jaga urutan FIFO terhadap antrean aktif, namun jangan blokir aksi online baru
  // hanya karena ada item lama yang sudah diputar ke belakang akibat gagal retryable berulang.
  if (allowQueue && hasBlockingOfflineActions()) {
    return enqueue();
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

    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...requestPayload, offlineQueued: false, token })
    });
    if (isHttpErrorResponse(res)) {
      const status = typeof res.status === 'number' ? res.status : 0;
      if (classifyHttpErrorStatus(status) === 'auth') {
        const authProbe = await readJsonSafely(res);
        if (authProbe?.authRequired) {
          const queuedRes = await enqueue();
          window.dispatchEvent(new Event('auth-expired'));
          return {
            ...queuedRes,
            authRequired: true,
            code: queuedRes.code || 'AUTH_REQUIRED',
            message: queuedRes.message || (typeof authProbe.message === 'string' ? authProbe.message : 'Sesi login telah berakhir.')
          };
        }
      }
      return enqueue();
    }
    const data = await res.json();
    if (data && data.success === true) {
      const hasPhotoWarning = typeof data.photoWarning === 'string' && Boolean(data.photoWarning.trim());
      // AMS-14: hanya hapus foto offline lokal bila server mengonfirmasi unggahan foto berhasil tanpa peringatan.
      if (sentOfflinePhotoRef && !hasPhotoWarning) {
        deleteUnreferencedPhotos([sentOfflinePhotoRef]);
      }
      if (typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
        context.onDataVersion?.(data.dataVersion);
      }
      dispatchPhotoWarning(stamped, data.photoWarning);
      const serverData = extractServerResponseData(data);
      return serverData
        ? { status: 'synced', ok: true, queued: false, serverData }
        : { status: 'synced', ok: true, queued: false };
    }
    if (data?.authRequired) {
      const queuedRes = await enqueue();
      window.dispatchEvent(new Event('auth-expired'));
      return {
        ...queuedRes,
        authRequired: true,
        code: queuedRes.code || 'AUTH_REQUIRED',
        message: queuedRes.message || (typeof data.message === 'string' ? data.message : 'Sesi login telah berakhir.')
      };
    }
    if (!data || data.success !== false || data.retryable) {
      return enqueue();
    }
    // Ditolak permanen oleh server: jangan hilang diam-diam, beri tahu pengguna.
    // Bila reportRejected() mengembalikan false, event offline-storage-full & offline-rejected sudah dipancarkan
    // dan hasil tetap rejected (aksi online ini memang belum berada di QUEUE_KEY).
    void reportRejected(stamped, data.message, data.code, requestOwner);
    return {
      status: 'rejected',
      ok: false,
      queued: false,
      code: data.code ? String(data.code) : undefined,
      message: typeof data.message === 'string' && data.message.trim()
        ? data.message
        : 'Aksi ditolak oleh server.'
    };
  } catch {
    return enqueue();
  } finally {
    inflightActionCount = Math.max(0, inflightActionCount - 1);
  }
}

export async function sendOrQueueAction(
  webAppUrl: string | undefined,
  token: string | undefined,
  payload: Record<string, any>
): Promise<boolean> {
  const result = await sendOrQueueActionWithResult(webAppUrl, token, payload);
  return result.ok;
}

export function flushOfflineActions(
  webAppUrl: string | undefined,
  token: string | undefined
): Promise<number> {
  if (!hasPendingOfflineActions()) return Promise.resolve(0);
  if (activeFlush) return activeFlush;
  const run = (isLeaseValid?: () => boolean) => flushQueue(webAppUrl, token, isLeaseValid);
  // Web Locks: cegah dua tab mengirim antrean yang sama bersamaan; gunakan fallback lease localStorage jika Web Locks tidak tersedia (OFFLINE-001).
  const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  const started: Promise<number> = locks && typeof locks.request === 'function'
    ? locks.request('air-offline-flush', () => run(() => true))
    : withLocalStorageLeaseLock('air-offline-flush', 30_000, 0, run, () => 0);
  activeFlush = started.finally(() => {
    activeFlush = null;
  });
  return activeFlush;
}

async function flushQueue(
  webAppUrl: string | undefined,
  token: string | undefined,
  isLeaseValid?: () => boolean
): Promise<number> {
  if (writesBlockedByApiVersion) return 0;
  const url = (webAppUrl || '').trim();
  if (!isValidGasWebAppUrl(url) || !token) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

  const me = normalizeUsername(context.username);
  // Fail-closed: jangan pernah mengirim antrean bila konteks akun aktif kosong.
  if (!me) return 0;

  // Hanya kirim antrean milik akun aktif. Item milik akun lain maupun tanpa username (karantina) dilewati.
  const queue = loadOfflineQueue().filter(
    item => classifyOfflineOwner(item.username, me) === 'current'
  );
  if (queue.length === 0) return 0;

  let synced = 0;

  for (const item of queue) {
    // Hentikan bila sesi/akun berubah atau lease multi-tab hilang di tengah pengiriman antrean.
    if (normalizeUsername(context.username) !== me) break;
    if (isLeaseValid && !isLeaseValid()) break;

    // Lewati item bila sudah dihapus dari penyimpanan (mis. clearOfflineQueue saat flush berjalan).
    const latestItem = loadOfflineQueue().find(entry => entry.id === item.id);
    if (!latestItem || classifyOfflineOwner(latestItem.username, me) !== 'current') {
      continue;
    }

    if (
      typeof item.nextRetryAt === 'number' &&
      Number.isFinite(item.nextRetryAt) &&
      Date.now() < item.nextRetryAt
    ) {
      // AMS-06: jika item sudah diputar ke belakang karena retryable berulang, lanjutkan item sehat lain;
      // jika masih menunggu backoff awal (non-JSON/4xx/transient), tetap jaga FIFO.
      if ((item.retryableCount || 0) >= MAX_RETRYABLE_BEFORE_ROTATE) {
        continue;
      }
      break;
    }

    const itemOwner = typeof item.username === 'string' && item.username.trim()
      ? item.username.trim()
      : undefined;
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
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...requestPayload, offlineQueued: true, token })
      });
      if (isHttpErrorResponse(res)) {
        const status = typeof res.status === 'number' ? res.status : 0;
        const errClass = classifyHttpErrorStatus(status);

        if (errClass === 'auth') {
          const authProbe = await readJsonSafely(res);
          const sessionChangedAfterAuthProbe = normalizeUsername(context.username) !== me;
          if (authProbe?.authRequired) {
            if (!sessionChangedAfterAuthProbe) {
              window.dispatchEvent(new Event('auth-expired'));
            }
            break;
          }
          // HTTP 401/403 berupa HTML/non-JSON/proxy error tidak boleh dianggap penolakan permanen transaksi.
          scheduleTransientBackoff(item.id, item.attempts);
          break;
        }

        if (errClass === 'retryable') {
          // HTTP 408/429/5xx dan status ambigu wajib retryable dengan backoff bertahap tanpa dead-letter.
          scheduleTransientBackoff(item.id, item.attempts);
          break;
        }

        // HTTP 4xx permanen (400, 404, 413, 422): backoff bertahap hingga maks 5 percobaan, lalu dead-letter.
        const errPayload = await readJsonSafely(res);
        const sessionChangedAfterErrRead = normalizeUsername(context.username) !== me;
        const attempts = (item.attempts || 0) + 1;
        if (attempts >= MAX_HTTP_4XX_ATTEMPTS) {
          const serverMsg = errPayload && typeof errPayload.message === 'string' && errPayload.message.trim()
            ? errPayload.message.trim()
            : '';
          const saved = reportRejected(
            item.payload,
            serverMsg
              ? `Permintaan ditolak server (HTTP ${status}) setelah ${attempts} percobaan: ${serverMsg}`
              : `Permintaan ditolak server (HTTP ${status}) setelah ${attempts} percobaan. Silakan periksa data lalu input ulang bila diperlukan.`,
            'HTTP_4XX_REJECTED',
            itemOwner
          );
          if (!saved) {
            // Jangan hapus item dari QUEUE_KEY bila gagal menyimpan dead-letter; hentikan flush agar urutan FIFO terjaga.
            break;
          }
          updateQueue(new Set([item.id]));
          if (sessionChangedAfterErrRead) break;
          continue;
        }
        const backoffMs = HTTP_RETRY_BACKOFF_MS[Math.min(attempts - 1, HTTP_RETRY_BACKOFF_MS.length - 1)];
        updateQueue(
          new Set(),
          new Map([[item.id, { attempts, nextRetryAt: Date.now() + backoffMs }]])
        );
        break;
      }
      data = await res.json();
    } catch (err) {
      if (err instanceof SyntaxError) {
        // Respons non-JSON (mis. halaman error/maintenance Google).
        // Gunakan backoff bertahap dan batas maksimum agar antrean tidak macet selamanya.
        const attempts = (item.attempts || 0) + 1;
        if (attempts >= MAX_NON_JSON_ATTEMPTS) {
          const saved = reportRejected(
            item.payload,
            `Respons server tidak valid (bukan JSON) setelah ${attempts} percobaan. Silakan periksa data lalu input ulang bila diperlukan.`,
            'NON_JSON_MAX_RETRIES',
            itemOwner
          );
          if (!saved) {
            // Jangan hapus item dari QUEUE_KEY bila gagal menyimpan dead-letter; hentikan flush agar urutan FIFO terjaga.
            break;
          }
          updateQueue(new Set([item.id]));
          if (normalizeUsername(context.username) !== me) break;
          continue;
        }
        const backoffMs = NON_JSON_BACKOFF_MS[Math.min(attempts - 1, NON_JSON_BACKOFF_MS.length - 1)];
        updateQueue(
          new Set(),
          new Map([[item.id, { attempts, nextRetryAt: Date.now() + backoffMs }]])
        );
      } else if (isTimeoutError(err)) {
        // Request timeout (AbortError/TimeoutError): retryable dengan backoff tanpa membuang item ke dead-letter.
        scheduleTransientBackoff(item.id, item.attempts);
      }
      // Error jaringan/offline murni TIDAK pernah menaikkan attempts atau membuang item ke dead-letter.
      break;
    }

    const sessionChanged = normalizeUsername(context.username) !== me;

    if (data && data.success === true) {
      synced++;
      updateQueue(new Set([item.id])); // simpan per item agar aman bila tab tertutup di tengah jalan
      const hasPhotoWarning = typeof data.photoWarning === 'string' && Boolean(data.photoWarning.trim());
      // AMS-14: jangan hapus foto lokal bila server melaporkan photoWarning (unggah Drive gagal).
      if (sentOfflinePhotoRef && !hasPhotoWarning) {
        deleteUnreferencedPhotos([sentOfflinePhotoRef]);
      }
      if (!sessionChanged && typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
        context.onDataVersion?.(data.dataVersion);
      }
      dispatchPhotoWarning(item.payload, data.photoWarning);
      if (sessionChanged) break;
      continue;
    }
    if (data?.authRequired) {
      if (!sessionChanged) {
        window.dispatchEvent(new Event('auth-expired'));
      }
      break;
    }
    if (!data || data.success !== false || data.retryable) {
      // AMS-06: setelah gagal retryable berulang, beri backoff dan putar item bermasalah ke belakang antrean
      // tanpa menghapusnya agar item sehat di belakangnya tetap dapat tersinkronisasi.
      const nextRetryable = (item.retryableCount || 0) + 1;
      const backoffMs = HTTP_RETRY_BACKOFF_MS[Math.min(nextRetryable - 1, HTTP_RETRY_BACKOFF_MS.length - 1)];
      if (nextRetryable >= MAX_RETRYABLE_BEFORE_ROTATE) {
        rotateQueueItemToBack(item.id, nextRetryable, backoffMs);
        if (sessionChanged) break;
        continue;
      }
      updateQueue(
        new Set(),
        new Map([[item.id, { attempts: item.attempts || 0, retryableCount: nextRetryable, nextRetryAt: Date.now() + backoffMs }]])
      );
      break;
    }
    // Ditolak permanen: catat dengan pemilik ASLI lalu pindahkan ke dead-letter agar TIDAK memblokir item di belakangnya.
    const saved = reportRejected(item.payload, data?.message || 'Ditolak server.', data?.code, itemOwner);
    if (!saved) {
      // Jangan hapus item dari QUEUE_KEY bila gagal menyimpan dead-letter; hentikan flush agar urutan FIFO terjaga.
      break;
    }
    updateQueue(new Set([item.id]));
    if (sessionChanged) break;
  }

  return synced;
}

/** Cek apakah akun saat ini masih punya antrean offline yang belum terkirim. */
export function hasPendingOfflineActions(): boolean {
  const me = normalizeUsername(context.username);
  if (!me) return false;
  return loadOfflineQueue().some(
    item => classifyOfflineOwner(item.username, me) === 'current'
  );
}

/** Cek apakah akun saat ini punya antrean aktif yang belum diputar ke belakang karena retryable berulang (GAP-02). */
export function hasBlockingOfflineActions(): boolean {
  const me = normalizeUsername(context.username);
  if (!me) return false;
  return loadOfflineQueue().some(
    item =>
      classifyOfflineOwner(item.username, me) === 'current' &&
      (item.retryableCount || 0) < MAX_RETRYABLE_BEFORE_ROTATE
  );
}

/** Cek apakah perangkat masih menyimpan antrean offline apa pun (termasuk akun lain atau item tanpa pemilik). */
export function hasAnyPendingOfflineActions(): boolean {
  return loadOfflineQueue().length > 0;
}

/** Hitung jumlah antrean offline milik akun saat ini yang belum terkirim. */
export function getPendingOfflineCountForCurrentUser(): number {
  const me = normalizeUsername(context.username);
  if (!me) return 0;
  return loadOfflineQueue().filter(
    item => classifyOfflineOwner(item.username, me) === 'current'
  ).length;
}

/** Hitung jumlah antrean offline tanpa username (karantina). */
export function getUnownedOfflineQueueCount(): number {
  return loadOfflineQueue().filter(
    item => classifyOfflineOwner(item.username) === 'unowned'
  ).length;
}

/** Hitung jumlah dead-letter milik akun saat ini. */
export function getDeadLetterCountForCurrentUser(): number {
  const me = normalizeUsername(context.username);
  if (!me) return 0;
  return loadDeadLetters().filter(
    item => classifyOfflineOwner(item.username, me) === 'current'
  ).length;
}

/** Hitung jumlah dead-letter tanpa username (karantina). */
export function getUnownedDeadLetterCount(): number {
  return loadDeadLetters().filter(
    item => classifyOfflineOwner(item.username) === 'unowned'
  ).length;
}

/** Cek apakah sedang ada aksi tulis yang masih berjalan (in-flight) ke server. */
export function hasInflightActions(): boolean {
  return inflightActionCount > 0 || activeFlush !== null;
}

/** Bersihkan catatan penolakan aksi (dead-letter) dari perangkat (default: hanya milik akun saat ini). */
export function clearOfflineDeadLetters(onlyCurrentUser = true): void {
  try {
    const all = loadDeadLetters();
    let removed: OfflineRejection[] = [];
    if (onlyCurrentUser) {
      const me = normalizeUsername(context.username);
      if (!me) return; // Fail-closed: jangan menghapus apa pun bila akun aktif tidak diketahui.
      const remaining: OfflineRejection[] = [];
      for (const item of all) {
        if (classifyOfflineOwner(item.username, me) === 'current') {
          removed.push(item);
        } else {
          remaining.push(item);
        }
      }
      if (removed.length === 0) return;
      if (remaining.length === 0) {
        localStorage.removeItem(DEAD_KEY);
      } else {
        localStorage.setItem(DEAD_KEY, JSON.stringify(remaining));
      }
    } else {
      removed = all;
      localStorage.removeItem(DEAD_KEY);
    }
    dispatchDeadLetterChanged();
    const removedRefs = removed
      .map(item => item?.payload?.fotoMeter)
      .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref));
    if (removedRefs.length > 0) {
      deleteUnreferencedPhotos(removedRefs);
    }
  } catch {
    // ignore storage errors
  }
}

/** Ambil daftar catatan aksi offline yang ditolak (dead-letter) milik akun aktif saat ini. */
export function getDeadLettersForCurrentUser(): OfflineRejection[] {
  const me = normalizeUsername(context.username);
  if (!me) return [];
  return loadDeadLetters().filter(item => classifyOfflineOwner(item.username, me) === 'current');
}

/** Ringkas isi dead-letter untuk ditampilkan pada dialog konfirmasi sebelum penghapusan (T10-04). */
export function formatDeadLetterSummary(items?: OfflineRejection[], maxPreview = 5): string {
  const list = items ?? getDeadLettersForCurrentUser();
  if (list.length === 0) return 'Tidak ada daftar aksi ditolak untuk ditampilkan.';
  const lines = list.slice(0, maxPreview).map((item, idx) => {
    const action = String(item?.action || item?.payload?.action || 'aksi');
    const target = item?.payload?.id || item?.payload?.noTransaksi || item?.payload?.idAjuan || '';
    const reason = String(item?.message || item?.code || 'Ditolak server').trim();
    const shortReason = reason.length > 90 ? `${reason.slice(0, 87)}...` : reason;
    return `${idx + 1}. ${action}${target ? ` (${target})` : ''} — ${shortReason}`;
  });
  if (list.length > maxPreview) {
    lines.push(`...dan ${list.length - maxPreview} aksi lainnya.`);
  }
  return lines.join('\n');
}

/** Ekspor catatan aksi offline yang ditolak (dead-letter) milik akun aktif sebagai JSON agar dapat diaudit (AMS-07). */
export function exportDeadLettersJson(onlyCurrentUser = true): string {
  const items = onlyCurrentUser ? getDeadLettersForCurrentUser() : loadDeadLetters();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      total: items.length,
      items: items.map(item => ({
        ...item,
        payload: stripInlineBase64Photo(item.payload)
      }))
    },
    null,
    2
  );
}

/** Kembalikan satu item dead-letter milik akun aktif ke antrean offline untuk dicoba ulang (AMS-07). */
export function retryDeadLetterItem(target: { at: string; action: string }): boolean {
  const me = normalizeUsername(context.username);
  if (!me) return false;
  const allDead = loadDeadLetters();
  const idx = allDead.findIndex(
    item =>
      classifyOfflineOwner(item.username, me) === 'current' &&
      item.at === target.at &&
      item.action === target.action
  );
  if (idx === -1) return false;
  const queue = loadOfflineQueue();
  if (queue.length >= MAX_QUEUE_SIZE) return false;
  const [deadItem] = allDead.splice(idx, 1);
  queue.push({
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    payload: deadItem.payload,
    username: deadItem.username || context.username,
    attempts: 0,
    retryableCount: 0
  });
  if (!saveOfflineQueue(queue)) return false;
  trySaveDeadLetters(allDead);
  return true;
}

/** Bersihkan antrean aksi offline yang belum terkirim (default: hanya milik akun saat ini). */
export function clearOfflineQueue(onlyCurrentUser = true): void {
  try {
    const all = loadOfflineQueue();
    let removed: OfflineActionItem[] = [];
    if (onlyCurrentUser) {
      const me = normalizeUsername(context.username);
      if (!me) return; // Fail-closed: jangan menghapus apa pun bila akun aktif tidak diketahui.
      const remaining: OfflineActionItem[] = [];
      for (const item of all) {
        if (classifyOfflineOwner(item.username, me) === 'current') {
          removed.push(item);
        } else {
          remaining.push(item);
        }
      }
      if (removed.length === 0) return;
      if (remaining.length === 0) {
        localStorage.removeItem(QUEUE_KEY);
        dispatchQueueChanged();
      } else {
        saveOfflineQueue(remaining, false);
      }
    } else {
      removed = all;
      localStorage.removeItem(QUEUE_KEY);
      dispatchQueueChanged();
    }
    for (const item of removed) {
      transientRetryCounts.delete(item.id);
    }
    const removedRefs = removed
      .map(item => item?.payload?.fotoMeter)
      .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref));
    if (removedRefs.length > 0) {
      deleteUnreferencedPhotos(removedRefs);
    }
  } catch {
    // ignore storage errors
  }
}

export function isSnapshotUnstableResponse(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false;
  const obj = res as { snapshotUnstable?: unknown; code?: unknown };
  return obj.snapshotUnstable === true || obj.code === 'SNAPSHOT_UNSTABLE';
}

export function canApplySnapshotResponse(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false;
  const obj = res as { status?: unknown };
  return obj.status === 'success' && !isSnapshotUnstableResponse(res);
}

