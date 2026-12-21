export const OFFLINE_PHOTO_REF_PREFIX = 'idb:';

const DB_NAME = 'air_system_offline_media_v1';
const DB_VERSION = 1;
const STORE_NAME = 'meter_photos';

export function isOfflinePhotoRef(ref?: string | null): boolean {
  return typeof ref === 'string' && ref.trim().startsWith(OFFLINE_PHOTO_REF_PREFIX);
}

function extractPhotoKey(ref?: string | null): string {
  if (!isOfflinePhotoRef(ref)) return '';
  return String(ref).trim().slice(OFFLINE_PHOTO_REF_PREFIX.length);
}

function openPhotoDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function buildPhotoKey(keyHint?: string): string {
  const safeHint = String(keyHint || 'photo').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'photo';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^A-Za-z0-9-]/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  return `${safeHint}-${Date.now()}-${rand}`;
}

export async function saveOfflineMeterPhoto(dataUrl: string, keyHint?: string): Promise<string> {
  const cleanDataUrl = String(dataUrl || '').trim();
  if (!cleanDataUrl) return '';
  if (isOfflinePhotoRef(cleanDataUrl)) return cleanDataUrl;

  const db = await openPhotoDb();
  if (!db) return cleanDataUrl;

  const key = buildPhotoKey(keyHint);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(cleanDataUrl, key);
      req.onerror = () => resolve(cleanDataUrl);
      tx.oncomplete = () => {
        db.close();
        resolve(`${OFFLINE_PHOTO_REF_PREFIX}${key}`);
      };
      tx.onerror = () => {
        db.close();
        resolve(cleanDataUrl);
      };
      tx.onabort = () => {
        db.close();
        resolve(cleanDataUrl);
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(cleanDataUrl);
    }
  });
}

export async function getOfflineMeterPhoto(ref: string): Promise<string | null> {
  const key = extractPhotoKey(ref);
  if (!key) return null;

  const db = await openPhotoDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = typeof req.result === 'string' ? req.result : null;
        db.close();
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(null);
    }
  });
}

export async function deleteOfflineMeterPhoto(ref?: string | null): Promise<void> {
  const key = extractPhotoKey(ref);
  if (!key) return;

  const db = await openPhotoDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}

export async function clearAllOfflineMeterPhotos(): Promise<void> {
  const db = await openPhotoDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}
