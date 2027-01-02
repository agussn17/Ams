/**
 * AMS — appStorage.ts
 * Application state helpers grouped by responsibility.
 */

export const STORAGE_KEY_SETTINGS = 'air_system_settings_v5';
export const STORAGE_KEY_CUSTOMERS = 'air_system_customers_v6';
export const STORAGE_KEY_METERS = 'air_system_meters_v6';
export const STORAGE_KEY_TRANSACTIONS = 'air_system_transactions_v6';
export const STORAGE_KEY_SYNC = 'air_system_sync_v5';
export const STORAGE_KEY_PERIOD_REPORTS = 'air_system_period_reports_v6';
export const STORAGE_KEY_CHECKPOINT = 'air_system_checkpoint_v6';
export const STORAGE_KEY_CURRENT_USER = 'air_system_current_user_v1';
export const STORAGE_KEY_USERS = 'air_system_users_v1';
export const STORAGE_KEY_REVISION_REQUESTS = 'air_system_revision_requests_v1';

export function safeSetLocalStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export const FETCH_TIMEOUT_MS = {
  logout: 8_000,
  short: 15_000,
  long: 30_000
} as const;

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = FETCH_TIMEOUT_MS.short
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function readJsonWithAbort<T = any>(res: Response, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    res.json().then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value as T);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function fetchJsonWithTimeout<T = any>(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = FETCH_TIMEOUT_MS.short,
  options?: { requireOk?: boolean }
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const requireOk = options?.requireOk === true;
  if (typeof AbortController === 'undefined') {
    const res = await fetch(url, init);
    if (requireOk && !res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: res.ok, status: res.status, data };
  }
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (requireOk && !res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await readJsonWithAbort<T>(res, controller.signal);
    return { ok: res.ok, status: res.status, data };
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
