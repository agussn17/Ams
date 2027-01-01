/**
 * AMS application state helpers.
 * Session persistence, rollback, and optimistic payment helpers used by App.
 */
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  MeterRevisionLog,
  PaymentRevisionLog,
  AppUser,
  AuthSessionUser
} from '../types';
import type { OfflineActionResult } from './offlineSync';
import { normalizeUserRole } from './auth';
import { resolveMeterTarif } from './formatters';
import { isOfflinePhotoRef } from './offlinePhotoStore';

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

export const PERSISTED_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const USERS_FETCH_COOLDOWN_MS = 60_000;

interface PersistedSessionEnvelope {
  version: 1;
  savedAt: number;
  expiresAt: number;
  user: AuthSessionUser;
}

export interface PersistedSessionBounds {
  savedAt?: number;
  expiresAt?: number;
}

export interface ParsedPersistedSession {
  user: AuthSessionUser;
  expired: boolean;
  savedAt?: number;
  expiresAt?: number;
}

export function serializePersistedSession(
  user: AuthSessionUser,
  nowMs = Date.now(),
  existingBounds?: PersistedSessionBounds
): string {
  const existingExpiresAt = Number(existingBounds?.expiresAt);
  const existingSavedAt = Number(existingBounds?.savedAt);
  const hasPreservedExpiry = Number.isFinite(existingExpiresAt);
  const expiresAt = hasPreservedExpiry ? existingExpiresAt : nowMs + PERSISTED_SESSION_TTL_MS;
  const savedAt = hasPreservedExpiry
    ? (Number.isFinite(existingSavedAt) ? existingSavedAt : expiresAt - PERSISTED_SESSION_TTL_MS)
    : nowMs;
  const envelope: PersistedSessionEnvelope = {
    version: 1,
    savedAt,
    expiresAt,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      namaLengkap: user.namaLengkap,
      token: user.token || ''
    }
  };
  return JSON.stringify(envelope);
}

export function parsePersistedSession(
  raw: string | null,
  nowMs = Date.now()
): ParsedPersistedSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version === 1 && parsed.user && typeof parsed.user === 'object') {
      const expiresAt = Number(parsed.expiresAt);
      const savedAt = Number(parsed.savedAt);
      const hasValidSavedAt = Number.isFinite(savedAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
        return {
          user: {
            id: String(parsed.user.id || 'U001'),
            username: String(parsed.user.username || ''),
            role: normalizeUserRole(parsed.user.role),
            namaLengkap: String(parsed.user.namaLengkap || parsed.user.username || ''),
            token: typeof parsed.user.token === 'string' ? parsed.user.token : ''
          },
          expired: true,
          ...(hasValidSavedAt ? { savedAt } : {}),
          ...(Number.isFinite(expiresAt) ? { expiresAt } : {})
        };
      }
      if (!parsed.user.username) return null;
      return {
        user: {
          id: String(parsed.user.id || 'U001'),
          username: String(parsed.user.username),
          role: normalizeUserRole(parsed.user.role),
          namaLengkap: String(parsed.user.namaLengkap || parsed.user.username),
          token: typeof parsed.user.token === 'string' ? parsed.user.token : ''
        },
        expired: false,
        savedAt: hasValidSavedAt ? savedAt : expiresAt - PERSISTED_SESSION_TTL_MS,
        expiresAt
      };
    }
    if (!parsed.username) return null;
    return {
      user: {
        id: String(parsed.id || 'U001'),
        username: String(parsed.username),
        role: normalizeUserRole(parsed.role),
        namaLengkap: String(parsed.namaLengkap || parsed.username),
        token: typeof parsed.token === 'string' ? parsed.token : ''
      },
      expired: false
    };
  } catch {
    return null;
  }
}

export function persistSessionEnvelopeForUser(
  existingRaw: string | null,
  user: AuthSessionUser,
  nowMs = Date.now(),
  fallbackBounds?: PersistedSessionBounds
): { serialized: string; savedAt: number; expiresAt: number; expired: boolean } {
  const existing = parsePersistedSession(existingRaw, nowMs);
  const targetUser = user.username.trim().toLowerCase();
  const targetToken = user.token || '';
  const matchesExisting = Boolean(
    existing &&
    existing.user.username.trim().toLowerCase() === targetUser &&
    (existing.user.token || '') === targetToken
  );
  if (matchesExisting && existing?.expired) {
    const expiredAt = Number.isFinite(Number(existing.expiresAt)) ? Number(existing.expiresAt) : nowMs;
    const savedAt = Number.isFinite(Number(existing.savedAt))
      ? Number(existing.savedAt)
      : expiredAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: '',
      savedAt,
      expiresAt: expiredAt,
      expired: true
    };
  }
  if (matchesExisting && existing && !existing.expired && Number.isFinite(Number(existing.expiresAt))) {
    const expiresAt = Number(existing.expiresAt);
    const savedAt = Number.isFinite(Number(existing.savedAt))
      ? Number(existing.savedAt)
      : expiresAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: serializePersistedSession(user, nowMs, { savedAt, expiresAt }),
      savedAt,
      expiresAt,
      expired: false
    };
  }
  const fallbackExpiresAt = Number(fallbackBounds?.expiresAt);
  if (Number.isFinite(fallbackExpiresAt)) {
    if (fallbackExpiresAt <= nowMs) {
      const savedAt = Number.isFinite(Number(fallbackBounds?.savedAt))
        ? Number(fallbackBounds?.savedAt)
        : fallbackExpiresAt - PERSISTED_SESSION_TTL_MS;
      return {
        serialized: '',
        savedAt,
        expiresAt: fallbackExpiresAt,
        expired: true
      };
    }
    const savedAt = Number.isFinite(Number(fallbackBounds?.savedAt))
      ? Number(fallbackBounds?.savedAt)
      : fallbackExpiresAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: serializePersistedSession(user, nowMs, { savedAt, expiresAt: fallbackExpiresAt }),
      savedAt,
      expiresAt: fallbackExpiresAt,
      expired: false
    };
  }
  const expiresAt = nowMs + PERSISTED_SESSION_TTL_MS;
  return {
    serialized: serializePersistedSession(user, nowMs),
    savedAt: nowMs,
    expiresAt,
    expired: false
  };
}

export function isSameActiveAsyncSession(
  sessionEpochBefore: number,
  actionUsername: string,
  currentSessionEpoch: number,
  currentUsername?: string | null
): boolean {
  const normalizedAction = String(actionUsername || '').trim().toLowerCase();
  const normalizedCurrent = String(currentUsername || '').trim().toLowerCase();
  return Boolean(
    normalizedAction &&
    currentSessionEpoch === sessionEpochBefore &&
    normalizedCurrent === normalizedAction
  );
}

export type TargetedRollbackStatus =
  | 'ok'
  | 'skipped_stale_session'
  | 'skipped_stale_sync'
  | 'skipped_newer_op'
  | 'skipped_newer_payment'
  | 'skipped_newer_meter';

export function resolveTargetedRollbackStatus(params: {
  isSameSession: boolean;
  applySeqBefore: number;
  currentApplySeq: number;
  expectedOpId?: string;
  currentOpId?: string;
  expectedPaymentVersion?: number;
  currentPaymentVersion?: number;
  expectedMeterVersion?: number;
  currentMeterVersion?: number;
}): TargetedRollbackStatus {
  if (!params.isSameSession) return 'skipped_stale_session';
  if (params.currentApplySeq !== params.applySeqBefore) return 'skipped_stale_sync';
  if (params.expectedOpId !== undefined && params.currentOpId !== params.expectedOpId) {
    return 'skipped_newer_op';
  }
  if (
    params.expectedPaymentVersion !== undefined &&
    params.currentPaymentVersion !== params.expectedPaymentVersion
  ) {
    return 'skipped_newer_payment';
  }
  if (
    params.expectedMeterVersion !== undefined &&
    params.currentMeterVersion !== params.expectedMeterVersion
  ) {
    return 'skipped_newer_meter';
  }
  return 'ok';
}

export interface UnrecordedTariffSnapshot {
  tarif: number;
  biayaAir: number;
  totalTagihan: number;
  sisaTagihan: number;
  status: MeterRecord['status'];
}

export function restoreUnrecordedTariffSnapshots(
  meters: MeterRecord[],
  appliedTarif: number,
  snapshots: Map<string, UnrecordedTariffSnapshot>
): MeterRecord[] {
  if (snapshots.size === 0) return meters;
  return meters.map(m => {
    const key = String(m.id || '').trim().toUpperCase();
    const snap = snapshots.get(key);
    if (!snap || m.isRecorded || m.tarif !== appliedTarif) return m;
    return {
      ...m,
      tarif: snap.tarif,
      biayaAir: snap.biayaAir,
      totalTagihan: snap.totalTagihan,
      sisaTagihan: snap.sisaTagihan,
      status: snap.status
    };
  });
}

export function restoreSingleEntityInList<T extends { id: string }>(
  list: T[],
  targetUpper: string,
  previousEntity: T | undefined
): T[] {
  if (!previousEntity) return list;
  let found = false;
  const next = list.map(item => {
    if (String(item.id || '').trim().toUpperCase() === targetUpper) {
      found = true;
      return previousEntity;
    }
    return item;
  });
  return found ? next : [...next, previousEntity];
}

export function removeAddedRecordsById<T extends { id: string }>(
  list: T[],
  addedIds: Set<string>,
  shouldKeep?: (item: T) => boolean
): T[] {
  if (addedIds.size === 0) return list;
  return list.filter(item => {
    const key = String(item.id || '').trim().toUpperCase();
    if (!addedIds.has(key)) return true;
    return shouldKeep ? shouldKeep(item) : false;
  });
}

export function restoreTransactionSnapshotInList(
  list: PaymentTransaction[],
  txKey: string,
  previousTx: PaymentTransaction,
  expectedRevisionLogId?: string
): PaymentTransaction[] {
  return list.map(t => {
    if (String(t.noTransaksi || '').trim() !== txKey) return t;
    if (
      expectedRevisionLogId &&
      t.revisionHistory?.[0]?.id !== expectedRevisionLogId
    ) {
      return t;
    }
    return previousTx;
  });
}

export interface AtomicPaymentRollbackResult {
  applied: boolean;
  transactions: PaymentTransaction[];
  customers: Customer[];
  meterRecords: MeterRecord[];
  draft: BalanceDraftState | null;
}

export function applyAtomicPaymentMutationRollback(params: {
  rollbackStatus: TargetedRollbackStatus;
  draft: BalanceDraftState | null;
  transactions: PaymentTransaction[];
  customers: Customer[];
  meterRecords: MeterRecord[];
  txKey: string;
  previousTx: PaymentTransaction;
  expectedRevisionLogId?: string;
  targetCustomerUpper: string;
  previousCustomer: Customer | undefined;
  previousMeter: MeterRecord | undefined;
}): AtomicPaymentRollbackResult {
  if (params.rollbackStatus !== 'ok') {
    return {
      applied: false,
      transactions: params.transactions,
      customers: params.customers,
      meterRecords: params.meterRecords,
      draft: params.draft
    };
  }
  const nextTransactions = restoreTransactionSnapshotInList(
    params.transactions,
    params.txKey,
    params.previousTx,
    params.expectedRevisionLogId
  );
  const nextCustomers = restoreSingleEntityInList(
    params.customers,
    params.targetCustomerUpper,
    params.previousCustomer
  );
  const nextMeters = restoreSingleEntityInList(
    params.meterRecords,
    params.targetCustomerUpper,
    params.previousMeter
  );
  const nextDraft = params.draft
    ? {
        ...params.draft,
        transactions: restoreTransactionSnapshotInList(
          params.draft.transactions,
          params.txKey,
          params.previousTx,
          params.expectedRevisionLogId
        ),
        customers: restoreSingleEntityInList(
          params.draft.customers,
          params.targetCustomerUpper,
          params.previousCustomer
        ),
        meterRecords: restoreSingleEntityInList(
          params.draft.meterRecords,
          params.targetCustomerUpper,
          params.previousMeter
        )
      }
    : null;
  return {
    applied: true,
    transactions: nextTransactions,
    customers: nextCustomers,
    meterRecords: nextMeters,
    draft: nextDraft
  };
}

export type ReplaceMasterRollbackStatus =
  | TargetedRollbackStatus
  | 'skipped_mutation_changed'
  | 'skipped_active_payment';

export function canSafePullAfterSkippedRollback(params: {
  sameSession: boolean;
  hasPendingOffline: boolean;
  hasInflight: boolean;
  inFlightPaymentCount: number;
  pendingOptimisticPaymentCount: number;
  rollbackStatus: TargetedRollbackStatus | ReplaceMasterRollbackStatus;
}): boolean {
  if (!params.sameSession) return false;
  if (params.hasPendingOffline) return false;
  if (params.hasInflight) return false;
  if (params.inFlightPaymentCount > 0) return false;
  if (params.pendingOptimisticPaymentCount > 0) return false;
  return (
    params.rollbackStatus === 'skipped_newer_payment' ||
    params.rollbackStatus === 'skipped_newer_meter' ||
    params.rollbackStatus === 'skipped_newer_op' ||
    params.rollbackStatus === 'skipped_mutation_changed'
  );
}

export function isPullApplySafe(params: {
  sessionEpochBefore: number;
  currentSessionEpoch: number;
  actionUsername: string;
  currentUsername?: string | null;
  hasPendingOffline: boolean;
  hasInflight: boolean;
  inFlightPaymentCount: number;
  pendingOptimisticPaymentCount: number;
  hasNewPendingDraft?: boolean;
}): boolean {
  if (
    !isSameActiveAsyncSession(
      params.sessionEpochBefore,
      params.actionUsername,
      params.currentSessionEpoch,
      params.currentUsername
    )
  ) {
    return false;
  }
  if (params.hasPendingOffline) return false;
  if (params.hasInflight) return false;
  if (params.inFlightPaymentCount > 0) return false;
  if (params.pendingOptimisticPaymentCount > 0) return false;
  if (params.hasNewPendingDraft) return false;
  return true;
}

export function captureBalanceMutationSignature(
  meterVersions: Map<string, number>,
  paymentVersions: Map<string, number>,
  meterOps?: Map<string, string>
): string {
  const serializeNumericMap = (map: Map<string, number>) =>
    Array.from(map.entries())
      .filter(([, value]) => value > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}:${value}`)
      .join(',');
  const serializeStringMap = (map?: Map<string, string>) => {
    if (!map) return '';
    return Array.from(map.entries())
      .filter(([, value]) => Boolean(value))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}:${value}`)
      .join(',');
  };
  return `m[${serializeNumericMap(meterVersions)}]|p[${serializeNumericMap(paymentVersions)}]|op[${serializeStringMap(meterOps)}]`;
}

export function evaluateReplaceMasterRollbackAllowed(params: {
  isSameSession: boolean;
  applySeqBefore: number;
  currentApplySeq: number;
  expectedOpId: string;
  currentOpId?: string;
  mutationSigBefore: string;
  currentMutationSig: string;
  inFlightPaymentCount: number;
  pendingOptimisticPaymentCount: number;
  draftUnchanged?: boolean;
}): ReplaceMasterRollbackStatus {
  const baseStatus = resolveTargetedRollbackStatus({
    isSameSession: params.isSameSession,
    applySeqBefore: params.applySeqBefore,
    currentApplySeq: params.currentApplySeq,
    expectedOpId: params.expectedOpId,
    currentOpId: params.currentOpId
  });
  if (baseStatus !== 'ok') return baseStatus;
  if (params.inFlightPaymentCount > 0 || params.pendingOptimisticPaymentCount > 0) {
    return 'skipped_active_payment';
  }
  if (params.currentMutationSig !== params.mutationSigBefore) {
    return 'skipped_mutation_changed';
  }
  if (params.draftUnchanged === false) {
    return 'skipped_mutation_changed';
  }
  return 'ok';
}

export function mergeBulkAppendIntoDraft(
  draft: BalanceDraftState,
  uniqueIncoming: Customer[],
  newMeters: MeterRecord[]
): BalanceDraftState {
  const existingCustomerIds = new Set(
    draft.customers.map(c => String(c.id || '').trim().toUpperCase()).filter(Boolean)
  );
  const existingMeterIds = new Set(
    draft.meterRecords.map(m => String(m.id || '').trim().toUpperCase()).filter(Boolean)
  );
  const customersToAdd = uniqueIncoming.filter(c => {
    const key = String(c.id || '').trim().toUpperCase();
    if (!key || existingCustomerIds.has(key)) return false;
    existingCustomerIds.add(key);
    return true;
  });
  const metersToAdd = newMeters.filter(m => {
    const key = String(m.id || '').trim().toUpperCase();
    if (!key || existingMeterIds.has(key)) return false;
    existingMeterIds.add(key);
    return true;
  });
  if (customersToAdd.length === 0 && metersToAdd.length === 0) {
    return draft;
  }
  return {
    ...draft,
    customers: [...draft.customers, ...customersToAdd],
    meterRecords: [...draft.meterRecords, ...metersToAdd]
  };
}

export function shouldDeleteOrphanPhotoAfterRollback(params: {
  candidateRef?: string | null;
  oldFotoRef?: string | null;
  status: OfflineActionResult['status'];
  postRollbackMeters: Array<Pick<MeterRecord, 'fotoMeter'>>;
  queueFotoRefs: Iterable<string>;
  deadLetterFotoRefs: Iterable<string>;
  hasInflight?: boolean;
  queueReadOk?: boolean;
}): boolean {
  if (params.status !== 'failed') return false;
  if (params.hasInflight) return false;
  if (params.queueReadOk === false) return false;
  const candidate = String(params.candidateRef || '').trim();
  if (!candidate || !isOfflinePhotoRef(candidate)) return false;
  const oldRef = String(params.oldFotoRef || '').trim();
  if (oldRef && candidate === oldRef) return false;
  for (const m of params.postRollbackMeters) {
    if (typeof m?.fotoMeter === 'string' && m.fotoMeter.trim() === candidate) {
      return false;
    }
  }
  for (const ref of params.queueFotoRefs) {
    if (String(ref || '').trim() === candidate) return false;
  }
  for (const ref of params.deadLetterFotoRefs) {
    if (String(ref || '').trim() === candidate) return false;
  }
  return true;
}

export interface AdminWriteFeedback {
  popup?: {
    title: string;
    message: string;
    variant: 'success' | 'queued';
  };
  toast?: {
    title: string;
    message: string;
    type: 'warning' | 'error';
  };
}

export function resolveAdminWriteFeedback(
  result: OfflineActionResult,
  labels: {
    syncedTitle: string;
    syncedMessage: string;
    queuedTitle?: string;
    queuedMessage: string;
    failedTitle?: string;
  }
): AdminWriteFeedback {
  if (result.status === 'synced') {
    const serverData = result.serverData;
    const warnings: string[] = [];
    if (serverData?.auditWarning) warnings.push(serverData.auditWarning);
    if (serverData?.versionRefreshPending) {
      warnings.push('Penyegaran versi/cache server tertunda; perangkat lain mungkin memerlukan refresh manual.');
    }
    if (warnings.length > 0) {
      return {
        popup: {
          title: labels.syncedTitle,
          message: labels.syncedMessage,
          variant: 'success'
        },
        toast: {
          title: serverData?.auditQueueError ? 'Peringatan Jejak Audit' : 'Peringatan Sinkronisasi',
          message: warnings.join(' '),
          type: serverData?.auditQueueError ? 'error' : 'warning'
        }
      };
    }
    return {
      popup: {
        title: labels.syncedTitle,
        message: labels.syncedMessage,
        variant: 'success'
      }
    };
  }
  if (result.status === 'queued') {
    if (result.authRequired) return {};
    return {
      popup: {
        title: labels.queuedTitle || 'Tersimpan di Antrean Offline',
        message: result.photoDropped
          ? `${labels.queuedMessage} (foto tidak ikut tersimpan karena batas memori).`
          : labels.queuedMessage,
        variant: 'queued'
      }
    };
  }
  if (result.authRequired) return {};
  return {
    toast: {
      title: labels.failedTitle || (result.status === 'rejected' ? 'Ditolak Server' : 'Gagal Menyimpan'),
      message: result.message || 'Perubahan belum dapat dikirim ke server. Periksa koneksi lalu coba lagi.',
      type: 'error'
    }
  };
}

export function mergeRemoteUsersList(prev: AppUser[], remoteUsers: any[]): AppUser[] {
  return remoteUsers.map((remoteUser: any, idx: number) => {
    const cleanUsername = String(remoteUser.username || '').trim();
    const matchLocal = prev.find(
      lu => lu.username.toLowerCase() === cleanUsername.toLowerCase()
    );
    return {
      id: String(remoteUser.id || `U${String(idx + 1).padStart(3, '0')}`),
      username: cleanUsername,
      role: normalizeUserRole(remoteUser.role),
      namaLengkap: String(remoteUser.namaLengkap || remoteUser.username || ''),
      passwordHash: matchLocal?.passwordHash || '',
      createdAt: matchLocal?.createdAt,
      lastActive: typeof remoteUser.lastActive === 'string' ? remoteUser.lastActive : '',
      lastOnlineLoginAt: matchLocal?.lastOnlineLoginAt
    };
  });
}

export interface PendingOptimisticPayment {
  username: string;
  applySeq: number;
  targetUpper: string;
  bayar: number;
  customerDelta: number;
  /** Diisi true setelah commit render React pernah memuat transaksi ini. */
  seenCommitted: boolean;
}

export function shouldRollbackOptimisticPayment(params: {
  txNo: string;
  tracked: PendingOptimisticPayment | undefined;
  activeUsername: string;
  currentApplySeq: number;
  hasTxInCommittedState: boolean;
  isAlreadyRolledBack: boolean;
}): boolean {
  const { txNo, tracked, activeUsername, currentApplySeq, hasTxInCommittedState, isAlreadyRolledBack } = params;
  if (!txNo || isAlreadyRolledBack) return false;
  const normalizedActiveUser = activeUsername.trim().toLowerCase();
  if (!normalizedActiveUser || !tracked) return false;
  if (tracked.username !== normalizedActiveUser) return false;
  if (tracked.applySeq !== currentApplySeq) return false;
  // Jika React sudah pernah meng-commit transaksi ini ke state lalu sekarang hilang,
  // berarti transaksi sudah dihapus/diganti oleh operasi lain sehingga rollback tidak boleh berjalan ulang.
  if (tracked.seenCommitted && !hasTxInCommittedState) return false;
  return true;
}

export function removeOptimisticTransactionById(
  prev: PaymentTransaction[],
  txNo: string
): PaymentTransaction[] {
  return prev.filter(t => t.noTransaksi !== txNo);
}

export function rollbackMeterRecordPaymentDelta(
  prev: MeterRecord[],
  targetUpper: string,
  bayar: number
): MeterRecord[] {
  return prev.map(m => {
    if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
    const mTotalTagihan = Math.max(
      Number(m.totalTagihan) || 0,
      (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0)
    );
    const mTerbayar = Math.max(0, (Number(m.terbayar) || 0) - bayar);
    const mSisa = Math.max(0, mTotalTagihan - mTerbayar);
    return {
      ...m,
      totalTagihan: mTotalTagihan,
      terbayar: mTerbayar,
      sisaTagihan: mSisa,
      status: mSisa > 0 ? 'BELUM LUNAS' : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT')
    };
  });
}

export function rollbackCustomerPaymentDelta(
  prev: Customer[],
  targetUpper: string,
  customerDelta: number
): Customer[] {
  return prev.map(c => {
    if (String(c.id || '').trim().toUpperCase() !== targetUpper) return c;
    const restoredTunggakan = Math.max(0, (Number(c.tunggakan) || 0) + customerDelta);
    return {
      ...c,
      tunggakan: restoredTunggakan,
      status: restoredTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS'
    };
  });
}

export function registerInFlightPayment(
  inFlightMap: Map<string, symbol>,
  txNo: string,
  token: symbol
): boolean {
  if (!txNo || inFlightMap.has(txNo)) return false;
  inFlightMap.set(txNo, token);
  return true;
}

export function releaseInFlightPayment(
  inFlightMap: Map<string, symbol>,
  txNo: string,
  token: symbol
): boolean {
  if (inFlightMap.get(txNo) !== token) return false;
  inFlightMap.delete(txNo);
  return true;
}

export function releasePendingOptimisticPayment(
  pendingMap: Map<string, PendingOptimisticPayment>,
  txNo: string,
  entry: PendingOptimisticPayment
): boolean {
  if (pendingMap.get(txNo) !== entry) return false;
  pendingMap.delete(txNo);
  return true;
}

export function isPaymentTxInFlight(
  txNo: string,
  inFlightMap: Map<string, symbol>,
  pendingMap: Map<string, PendingOptimisticPayment>
): boolean {
  const key = String(txNo || '').trim();
  if (!key) return false;
  return inFlightMap.has(key) || pendingMap.has(key);
}

export function getUncommittedPaidDeltaForCustomer(
  pendingMap: Map<string, PendingOptimisticPayment>,
  targetUpper: string,
  excludeTxNo?: string
): number {
  let delta = 0;
  pendingMap.forEach((entry, txNo) => {
    if (excludeTxNo && txNo === excludeTxNo) return;
    if (!entry.seenCommitted && entry.targetUpper === targetUpper) {
      delta += Math.max(0, Number(entry.bayar) || 0);
    }
  });
  return delta;
}

export function computeRevisedMeterBilling(params: {
  meter: MeterRecord | undefined;
  fallbackTunggakan: number;
  newMeterKini: number;
  newMeterLalu: number;
  defaultTarif: number;
  uncommittedPaidDelta?: number;
}): {
  rowTarif: number;
  newPemakaian: number;
  newBiayaAir: number;
  tunggakanLalu: number;
  newTotalTagihan: number;
  terbayar: number;
  newSisaTagihan: number;
  newStatus: 'LUNAS' | 'BELUM LUNAS';
} {
  const { meter, fallbackTunggakan, newMeterKini, newMeterLalu, defaultTarif, uncommittedPaidDelta = 0 } = params;
  const newPemakaian = Math.max(0, newMeterKini - newMeterLalu);
  const rowTarif = meter && Number(meter.tarif) > 0 ? Number(meter.tarif) : defaultTarif;
  const newBiayaAir = newPemakaian * rowTarif;
  const tunggakanLalu = meter ? (Number(meter.tunggakanLalu) || 0) : Math.max(0, Number(fallbackTunggakan) || 0);
  const newTotalTagihan = newBiayaAir + tunggakanLalu;
  const terbayar = Math.max(0, (Number(meter?.terbayar) || 0) + Math.max(0, Number(uncommittedPaidDelta) || 0));
  const newSisaTagihan = Math.max(0, newTotalTagihan - terbayar);
  const newStatus: 'LUNAS' | 'BELUM LUNAS' = newSisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS';
  return {
    rowTarif,
    newPemakaian,
    newBiayaAir,
    tunggakanLalu,
    newTotalTagihan,
    terbayar,
    newSisaTagihan,
    newStatus
  };
}

export function computeRevisedPaymentBalances(params: {
  meter: MeterRecord | undefined;
  customer: Customer | undefined;
  diff: number;
  uncommittedPaidDelta?: number;
}): {
  totalTagihan: number;
  newTerbayar: number;
  newSisa: number;
  newCustomerStatus: 'LUNAS' | 'BELUM LUNAS';
  newMeterStatus: MeterRecord['status'];
} | null {
  const { meter, customer, diff, uncommittedPaidDelta = 0 } = params;
  if (meter) {
    const totalTagihan = Math.max(
      Number(meter.totalTagihan) || 0,
      (Number(meter.biayaAir) || 0) + (Number(meter.tunggakanLalu) || 0)
    );
    const baseTerbayar = Math.max(0, (Number(meter.terbayar) || 0) + Math.max(0, Number(uncommittedPaidDelta) || 0));
    const newTerbayar = Math.max(0, baseTerbayar + diff);
    const newSisa = Math.max(0, totalTagihan - newTerbayar);
    return {
      totalTagihan,
      newTerbayar,
      newSisa,
      newCustomerStatus: newSisa > 0 ? 'BELUM LUNAS' : 'LUNAS',
      newMeterStatus: newSisa > 0 ? 'BELUM LUNAS' : (meter.isRecorded ? 'LUNAS' : 'BELUM INPUT')
    };
  }
  if (customer) {
    const baseTunggakan = Math.max(0, (Number(customer.tunggakan) || 0) - Math.max(0, Number(uncommittedPaidDelta) || 0));
    const newSisa = Math.max(0, baseTunggakan - diff);
    return {
      totalTagihan: 0,
      newTerbayar: 0,
      newSisa,
      newCustomerStatus: newSisa > 0 ? 'BELUM LUNAS' : 'LUNAS',
      newMeterStatus: newSisa > 0 ? 'BELUM LUNAS' : 'BELUM INPUT'
    };
  }
  return null;
}

export function rollbackCustomerPaymentDeltaClamped(
  prev: Customer[],
  targetUpper: string,
  customerDelta: number,
  maxAllowedSisa?: number
): Customer[] {
  return prev.map(c => {
    if (String(c.id || '').trim().toUpperCase() !== targetUpper) return c;
    const rawRestored = Math.max(0, (Number(c.tunggakan) || 0) + customerDelta);
    const restoredTunggakan =
      maxAllowedSisa !== undefined && Number.isFinite(maxAllowedSisa)
        ? Math.max(0, Math.min(rawRestored, Math.max(0, maxAllowedSisa)))
        : rawRestored;
    return {
      ...c,
      tunggakan: restoredTunggakan,
      status: restoredTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS'
    };
  });
}

export interface BalanceDraftState {
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
}

export function applySequentialMeterRevision(params: {
  draft: BalanceDraftState;
  targetUpper: string;
  newMeterKini: number;
  newMeterLalu: number;
  defaultTarif: number;
  fallbackTunggakan: number;
  uncommittedPaidDelta?: number;
  logEntry: MeterRevisionLog;
  resolvedFotoMeter?: string;
  dateStr: string;
  reason: string;
}): {
  nextDraft: BalanceDraftState;
  customerTunggakan: number;
  customerStatus: 'LUNAS' | 'BELUM LUNAS';
} {
  const {
    draft,
    targetUpper,
    newMeterKini,
    newMeterLalu,
    defaultTarif,
    fallbackTunggakan,
    uncommittedPaidDelta = 0,
    logEntry,
    resolvedFotoMeter,
    dateStr,
    reason
  } = params;
  const cleanUncommitted = Math.max(0, Number(uncommittedPaidDelta) || 0);
  const targetCustomer = draft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
  const resolvedFallback = targetCustomer ? targetCustomer.tunggakan : fallbackTunggakan;
  const targetMeter = draft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);

  const effectiveBilling = computeRevisedMeterBilling({
    meter: targetMeter,
    fallbackTunggakan: resolvedFallback,
    newMeterKini,
    newMeterLalu,
    defaultTarif,
    uncommittedPaidDelta: cleanUncommitted
  });

  const nextMeters = draft.meterRecords.map(m => {
    if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
    const mBilling = computeRevisedMeterBilling({
      meter: m,
      fallbackTunggakan: resolvedFallback,
      newMeterKini,
      newMeterLalu,
      defaultTarif
    });
    const isRemovingPhoto = resolvedFotoMeter === '';
    const isLocalOrIdbPhoto = Boolean(
      resolvedFotoMeter && (resolvedFotoMeter.startsWith('data:image/') || isOfflinePhotoRef(resolvedFotoMeter))
    );
    const nextFotoMeter = isRemovingPhoto
      ? undefined
      : resolvedFotoMeter !== undefined
        ? (isLocalOrIdbPhoto ? resolvedFotoMeter : undefined)
        : m.fotoMeter;
    const nextFotoUrl = isRemovingPhoto
      ? undefined
      : resolvedFotoMeter !== undefined
        ? (isLocalOrIdbPhoto ? undefined : resolvedFotoMeter)
        : m.fotoUrl;
    return {
      ...m,
      meterLalu: newMeterLalu,
      meterKini: newMeterKini,
      pemakaian: mBilling.newPemakaian,
      tarif: mBilling.rowTarif,
      biayaAir: mBilling.newBiayaAir,
      totalTagihan: mBilling.newTotalTagihan,
      sisaTagihan: mBilling.newSisaTagihan,
      status: mBilling.newStatus,
      fotoMeter: nextFotoMeter,
      fotoUrl: nextFotoUrl,
      isRecorded: true,
      isRevised: true,
      revisionCount: (m.revisionCount || 0) + 1,
      lastRevisedAt: dateStr,
      lastRevisionReason: reason,
      revisionHistory: [{ ...logEntry, meterKiniSebelum: m.meterKini, meterLaluSebelum: m.meterLalu, pemakaianSebelum: m.pemakaian, pemakaianSesudah: mBilling.newPemakaian }, ...(m.revisionHistory || [])]
    };
  });

  const nextCustomers = draft.customers.map(c => {
    if (String(c.id || '').trim().toUpperCase() !== targetUpper) return c;
    return {
      ...c,
      meterAwal: newMeterLalu,
      tunggakan: effectiveBilling.newSisaTagihan,
      status: effectiveBilling.newStatus
    };
  });

  return {
    nextDraft: {
      customers: nextCustomers,
      meterRecords: nextMeters,
      transactions: draft.transactions
    },
    customerTunggakan: effectiveBilling.newSisaTagihan,
    customerStatus: effectiveBilling.newStatus
  };
}

export function applySequentialPaymentRevision(params: {
  draft: BalanceDraftState;
  noTransaksi: string;
  newJumlahBayar: number;
  newMetode: string;
  newKasir: string;
  newKeterangan: string;
  cleanReason: string;
  isClosedPeriod: boolean;
  uncommittedPaidDelta?: number;
  logEntry: PaymentRevisionLog;
  dateStr: string;
}): {
  applied: boolean;
  txKey: string;
  diff: number;
  newSisaTunggakan: number;
  newStatus: 'LUNAS' | 'CICILAN';
  customerTunggakan: number;
  customerStatus: 'LUNAS' | 'BELUM LUNAS';
  nextDraft: BalanceDraftState;
} {
  const {
    draft,
    noTransaksi,
    newJumlahBayar,
    newMetode,
    newKasir,
    newKeterangan,
    cleanReason,
    isClosedPeriod,
    uncommittedPaidDelta = 0,
    logEntry,
    dateStr
  } = params;
  const normalizedTxNo = String(noTransaksi || '').trim();
  const tx = draft.transactions.find(t => String(t.noTransaksi || '').trim() === normalizedTxNo);
  const cleanNewBayar = Number(newJumlahBayar);
  if (!tx || tx.isCancelled || !Number.isFinite(cleanNewBayar) || cleanNewBayar <= 0) {
    return {
      applied: false,
      txKey: normalizedTxNo,
      diff: 0,
      newSisaTunggakan: 0,
      newStatus: 'CICILAN',
      customerTunggakan: 0,
      customerStatus: 'LUNAS',
      nextDraft: draft
    };
  }

  const txKey = String(tx.noTransaksi || normalizedTxNo).trim();
  const oldBayar = Number(tx.jumlahBayar) || 0;
  const diff = cleanNewBayar - oldBayar;
  const targetId = String(tx.idPelanggan || '').trim().toUpperCase();
  const latestCustomer = draft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetId);
  const latestMeter = draft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetId);

  const revisedBalances = computeRevisedPaymentBalances({
    meter: latestMeter,
    customer: latestCustomer,
    diff,
    uncommittedPaidDelta
  });

  const oldRemaining = Math.max(0, Number(tx.sisaTunggakan) || 0);
  const newSisaTunggakan = !isClosedPeriod && revisedBalances
    ? revisedBalances.newSisa
    : Math.max(0, oldRemaining - diff);
  const newStatus: 'LUNAS' | 'CICILAN' = newSisaTunggakan <= 0 ? 'LUNAS' : 'CICILAN';

  const customerTunggakan = revisedBalances
    ? revisedBalances.newSisa
    : Math.max(0, Math.max(0, Number(latestCustomer?.tunggakan) || 0) - diff);
  const customerStatus: 'LUNAS' | 'BELUM LUNAS' = customerTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS';

  const nextTransactions = draft.transactions.map(t => {
    if (String(t.noTransaksi || '').trim() !== txKey) return t;
    return {
      ...t,
      jumlahBayar: cleanNewBayar,
      sisaTunggakan: newSisaTunggakan,
      statusPembayaran: newStatus,
      metode: newMetode,
      kasir: newKasir,
      keterangan: newKeterangan,
      isRevised: true,
      revisionCount: (t.revisionCount || 0) + 1,
      lastRevisedAt: dateStr,
      lastRevisionReason: cleanReason,
      revisionHistory: [logEntry, ...(t.revisionHistory || [])]
    };
  });

  const nextMeters = draft.meterRecords.map(m => {
    if (String(m.id || '').trim().toUpperCase() !== targetId) return m;
    const totalTagihan = Math.max(
      Number(m.totalTagihan) || 0,
      (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0)
    );
    const newTerbayar = Math.max(0, (Number(m.terbayar) || 0) + diff);
    const newSisa = Math.max(0, totalTagihan - newTerbayar);
    const newMeterStatus: MeterRecord['status'] = newSisa > 0
      ? 'BELUM LUNAS'
      : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
    return { ...m, totalTagihan, terbayar: newTerbayar, sisaTagihan: newSisa, status: newMeterStatus };
  });

  const nextCustomers = draft.customers.map(c => {
    if (String(c.id || '').trim().toUpperCase() !== targetId) return c;
    return { ...c, tunggakan: customerTunggakan, status: customerStatus };
  });

  return {
    applied: true,
    txKey,
    diff,
    newSisaTunggakan,
    newStatus,
    customerTunggakan,
    customerStatus,
    nextDraft: {
      customers: nextCustomers,
      meterRecords: nextMeters,
      transactions: nextTransactions
    }
  };
}

export function applySequentialPaymentCancel(params: {
  draft: BalanceDraftState;
  noTransaksi: string;
  cleanReason: string;
  uncommittedPaidDelta?: number;
  logEntry: PaymentRevisionLog;
  dateStr: string;
}): {
  applied: boolean;
  txKey: string;
  bayarToRevert: number;
  customerTunggakan: number;
  customerStatus: 'LUNAS' | 'BELUM LUNAS';
  nextDraft: BalanceDraftState;
} {
  const {
    draft,
    noTransaksi,
    cleanReason,
    uncommittedPaidDelta = 0,
    logEntry,
    dateStr
  } = params;
  const normalizedTxNo = String(noTransaksi || '').trim();
  const tx = draft.transactions.find(t => String(t.noTransaksi || '').trim() === normalizedTxNo);
  if (!tx || tx.isCancelled) {
    return {
      applied: false,
      txKey: normalizedTxNo,
      bayarToRevert: 0,
      customerTunggakan: 0,
      customerStatus: 'LUNAS',
      nextDraft: draft
    };
  }

  const txKey = String(tx.noTransaksi || normalizedTxNo).trim();
  const bayarToRevert = Math.max(0, Number(tx.jumlahBayar) || 0);
  const targetCustomerUpper = String(tx.idPelanggan || '').trim().toUpperCase();
  const latestCustomer = draft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetCustomerUpper);
  const latestMeter = draft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetCustomerUpper);

  const cleanUncommitted = Math.max(0, Number(uncommittedPaidDelta) || 0);
  let customerTunggakan: number;
  if (latestMeter) {
    const totalTagihan = Math.max(
      Number(latestMeter.totalTagihan) || 0,
      (Number(latestMeter.biayaAir) || 0) + (Number(latestMeter.tunggakanLalu) || 0)
    );
    const effectiveTerbayar = Math.max(0, (Number(latestMeter.terbayar) || 0) + cleanUncommitted - bayarToRevert);
    customerTunggakan = Math.max(0, totalTagihan - effectiveTerbayar);
  } else {
    customerTunggakan = Math.max(0, (Number(latestCustomer?.tunggakan) || 0) + bayarToRevert);
  }
  const customerStatus: 'LUNAS' | 'BELUM LUNAS' = customerTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS';

  const nextTransactions = draft.transactions.map(t => {
    if (String(t.noTransaksi || '').trim() !== txKey) return t;
    return {
      ...t,
      statusPembayaran: 'DIBATALKAN' as const,
      isCancelled: true,
      cancelledAt: dateStr,
      cancelReason: cleanReason,
      revisionHistory: [logEntry, ...(t.revisionHistory || [])]
    };
  });

  const nextMeters = draft.meterRecords.map(m => {
    if (String(m.id || '').trim().toUpperCase() !== targetCustomerUpper) return m;
    const totalTagihan = Math.max(
      Number(m.totalTagihan) || 0,
      (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0)
    );
    const restoredTerbayar = Math.max(0, (Number(m.terbayar) || 0) - bayarToRevert);
    const restoredSisa = Math.max(0, totalTagihan - restoredTerbayar);
    const nextMeterStatus: MeterRecord['status'] = restoredSisa > 0
      ? 'BELUM LUNAS'
      : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
    return {
      ...m,
      totalTagihan,
      terbayar: restoredTerbayar,
      sisaTagihan: restoredSisa,
      status: nextMeterStatus
    };
  });

  const nextCustomers = draft.customers.map(c => {
    if (String(c.id || '').trim().toUpperCase() !== targetCustomerUpper) return c;
    return { ...c, tunggakan: customerTunggakan, status: customerStatus };
  });

  return {
    applied: true,
    txKey,
    bayarToRevert,
    customerTunggakan,
    customerStatus,
    nextDraft: {
      customers: nextCustomers,
      meterRecords: nextMeters,
      transactions: nextTransactions
    }
  };
}

export function resolveSaveMeterCommitAllowed(params: {
  opId: string;
  latestOpId: string | undefined;
  applySeqBefore: number;
  currentApplySeq: number;
  sessionEpochBefore: number;
  currentSessionEpoch: number;
  isSameActiveSession: boolean;
}): boolean {
  const {
    opId,
    latestOpId,
    applySeqBefore,
    currentApplySeq,
    sessionEpochBefore,
    currentSessionEpoch,
    isSameActiveSession
  } = params;
  if (!opId || !isSameActiveSession) return false;
  if (currentSessionEpoch !== sessionEpochBefore) return false;
  if (currentApplySeq !== applySeqBefore) return false;
  if (latestOpId !== opId) return false;
  return true;
}

export interface SaveMeterRollbackParams {
  targetUpper: string;
  opId: string;
  latestOpId: string | undefined;
  applySeqBefore: number;
  currentApplySeq: number;
  sessionEpochBefore: number;
  currentSessionEpoch: number;
  isSameActiveSession: boolean;
  meterVersionBefore: number;
  currentMeterVersion: number;
  paymentVersionBefore: number;
  currentPaymentVersion: number;
  existingMeter: MeterRecord | undefined;
  prevCustomerBilling: { tunggakan: number; status: 'LUNAS' | 'BELUM LUNAS' };
  currentMeters: MeterRecord[];
  currentCustomers: Customer[];
}

export function applySafeSaveMeterRollback(params: SaveMeterRollbackParams): {
  action:
    | 'rolled_back_full'
    | 'rolled_back_reading_only'
    | 'skipped_stale_session'
    | 'skipped_superseded_sync'
    | 'skipped_superseded_meter_op'
    | 'skipped_conflict_keep_latest';
  nextMeters: MeterRecord[];
  nextCustomers: Customer[];
} {
  const {
    targetUpper,
    opId,
    latestOpId,
    applySeqBefore,
    currentApplySeq,
    sessionEpochBefore,
    currentSessionEpoch,
    isSameActiveSession,
    meterVersionBefore,
    currentMeterVersion,
    paymentVersionBefore,
    currentPaymentVersion,
    existingMeter,
    prevCustomerBilling,
    currentMeters,
    currentCustomers
  } = params;

  if (!isSameActiveSession || currentSessionEpoch !== sessionEpochBefore) {
    return { action: 'skipped_stale_session', nextMeters: currentMeters, nextCustomers: currentCustomers };
  }
  if (currentApplySeq !== applySeqBefore) {
    return { action: 'skipped_superseded_sync', nextMeters: currentMeters, nextCustomers: currentCustomers };
  }
  if (!opId || latestOpId !== opId) {
    return { action: 'skipped_superseded_meter_op', nextMeters: currentMeters, nextCustomers: currentCustomers };
  }
  if (currentMeterVersion !== meterVersionBefore) {
    return { action: 'skipped_conflict_keep_latest', nextMeters: currentMeters, nextCustomers: currentCustomers };
  }

  if (currentPaymentVersion !== paymentVersionBefore) {
    const currentMeter = currentMeters.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const currentTerbayar = Math.max(0, Number(currentMeter?.terbayar) || 0);
    const restoredTotalTagihan = existingMeter
      ? Math.max(
          Number(existingMeter.totalTagihan) || 0,
          (Number(existingMeter.biayaAir) || 0) + (Number(existingMeter.tunggakanLalu) || 0)
        )
      : Math.max(0, Number(prevCustomerBilling.tunggakan) || 0);

    // Jika pembayaran baru melebihi tagihan pra-saveMeter, pertahankan state terbaru agar tidak ada pembayaran hilang/drift.
    if (currentTerbayar > restoredTotalTagihan) {
      return { action: 'skipped_conflict_keep_latest', nextMeters: currentMeters, nextCustomers: currentCustomers };
    }

    const restoredSisa = Math.max(0, restoredTotalTagihan - currentTerbayar);
    const restoredCustomerStatus: 'LUNAS' | 'BELUM LUNAS' = restoredSisa > 0 ? 'BELUM LUNAS' : 'LUNAS';
    const nextMeters = existingMeter
      ? currentMeters.map(m => {
          if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
          const restoredMeterStatus: MeterRecord['status'] = restoredSisa > 0
            ? 'BELUM LUNAS'
            : (existingMeter.isRecorded ? 'LUNAS' : 'BELUM INPUT');
          return {
            ...m,
            meterLalu: existingMeter.meterLalu,
            meterKini: existingMeter.meterKini,
            pemakaian: existingMeter.pemakaian,
            tarif: existingMeter.tarif,
            biayaAir: existingMeter.biayaAir,
            tunggakanLalu: existingMeter.tunggakanLalu,
            totalTagihan: restoredTotalTagihan,
            terbayar: currentTerbayar,
            sisaTagihan: restoredSisa,
            status: restoredMeterStatus,
            tanggalInput: existingMeter.tanggalInput,
            fotoMeter: existingMeter.fotoMeter,
            fotoUrl: existingMeter.fotoUrl,
            isRecorded: existingMeter.isRecorded
          };
        })
      : currentTerbayar === 0
        ? currentMeters.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper)
        : currentMeters.map(m => {
            if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
            return {
              ...m,
              meterKini: m.meterLalu,
              pemakaian: 0,
              biayaAir: 0,
              totalTagihan: restoredTotalTagihan,
              terbayar: currentTerbayar,
              sisaTagihan: restoredSisa,
              status: (restoredSisa > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status'],
              fotoMeter: undefined,
              fotoUrl: undefined,
              isRecorded: false
            };
          });

    const nextCustomers = currentCustomers.map(c =>
      String(c.id || '').trim().toUpperCase() === targetUpper
        ? { ...c, tunggakan: restoredSisa, status: restoredCustomerStatus }
        : c
    );

    return { action: 'rolled_back_reading_only', nextMeters, nextCustomers };
  }

  const nextMeters = existingMeter
    ? currentMeters.map(m => String(m.id || '').trim().toUpperCase() === targetUpper ? existingMeter : m)
    : currentMeters.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper);

  const nextCustomers = currentCustomers.map(c =>
    String(c.id || '').trim().toUpperCase() === targetUpper
      ? { ...c, tunggakan: prevCustomerBilling.tunggakan, status: prevCustomerBilling.status }
      : c
  );

  return { action: 'rolled_back_full', nextMeters, nextCustomers };
}

export function reconcileBalancesByCustomerAuthority(params: {
  customers: Customer[];
  meterRecords: MeterRecord[];
  defaultTarif: number;
  existingMeters?: MeterRecord[];
  createMissingMeters?: boolean;
  resolvePhotos?: (existing: MeterRecord | undefined, incoming: MeterRecord) => { fotoUrl?: string; fotoMeter?: string };
}): {
  customers: Customer[];
  meterRecords: MeterRecord[];
  duplicatesSkipped: number;
} {
  const {
    customers,
    meterRecords,
    defaultTarif,
    existingMeters = [],
    createMissingMeters = false,
    resolvePhotos
  } = params;

  const cleanDefaultTarif = Math.max(0, Number.isFinite(Number(defaultTarif)) ? Number(defaultTarif) : 0);
  const existingMeterMap = new Map<string, MeterRecord>();
  for (const oldM of existingMeters) {
    if (!oldM || typeof oldM !== 'object') continue;
    const oldKey = String(oldM.id || '').trim().toUpperCase();
    if (oldKey && !existingMeterMap.has(oldKey)) existingMeterMap.set(oldKey, oldM);
  }

  const seenCustIds = new Set<string>();
  let duplicatesSkipped = 0;
  const nextCustomers: Customer[] = [];
  const custMap = new Map<string, Customer>();

  for (const rawC of customers) {
    if (!rawC || typeof rawC !== 'object') {
      duplicatesSkipped += 1;
      continue;
    }
    const cleanId = String(rawC.id || '').trim();
    const key = cleanId.toUpperCase();
    if (!cleanId || seenCustIds.has(key)) {
      duplicatesSkipped += 1;
      continue;
    }
    seenCustIds.add(key);
    const rawTunggakanNum = Number(rawC.tunggakan);
    const authoritativeTunggakan = Math.max(0, Number.isFinite(rawTunggakanNum) ? rawTunggakanNum : 0);
    const meterAwalNum = Number(rawC.meterAwal);
    const normalizedCustomer: Customer = {
      ...rawC,
      id: cleanId,
      nama: String(rawC.nama || '').trim() || cleanId,
      meterAwal: Math.max(0, Number.isFinite(meterAwalNum) ? meterAwalNum : 0),
      tunggakan: authoritativeTunggakan,
      status: authoritativeTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS'
    };
    nextCustomers.push(normalizedCustomer);
    custMap.set(key, normalizedCustomer);
  }

  const seenMeterIds = new Set<string>();
  const nextMeters: MeterRecord[] = [];

  for (const rawM of meterRecords) {
    if (!rawM || typeof rawM !== 'object') continue;
    const cleanId = String(rawM.id || '').trim();
    const mKey = cleanId.toUpperCase();
    if (!cleanId || seenMeterIds.has(mKey)) continue;
    seenMeterIds.add(mKey);

    const existing = existingMeterMap.get(mKey);
    const matchedCust = custMap.get(mKey);

    const meterLalu = Math.max(0, Number.isFinite(Number(rawM.meterLalu)) ? Number(rawM.meterLalu) : 0);
    const meterKini = Math.max(0, rawM.meterKini !== undefined && rawM.meterKini !== null && Number.isFinite(Number(rawM.meterKini)) ? Number(rawM.meterKini) : meterLalu);
    const pemakaian = Math.max(
      0,
      rawM.pemakaian !== undefined && rawM.pemakaian !== null && Number.isFinite(Number(rawM.pemakaian))
        ? Number(rawM.pemakaian)
        : meterKini - meterLalu
    );
    // IMPORT-001: terima isRecorded hanya jika boolean asli agar string "false" tidak berubah menjadi true.
    const isRecorded = typeof rawM.isRecorded === 'boolean' ? rawM.isRecorded : meterKini > meterLalu;
    const tarif = resolveMeterTarif({ ...rawM, isRecorded }, cleanDefaultTarif);
    const biayaAir = rawM.biayaAir !== undefined && rawM.biayaAir !== null && Number.isFinite(Number(rawM.biayaAir))
      ? Math.max(0, Number(rawM.biayaAir))
      : pemakaian * tarif;
    const tunggakanLalu = rawM.tunggakanLalu !== undefined && rawM.tunggakanLalu !== null && Number.isFinite(Number(rawM.tunggakanLalu))
      ? Math.max(0, Number(rawM.tunggakanLalu))
      : 0;
    const rawTotal = rawM.totalTagihan !== undefined && rawM.totalTagihan !== null && Number.isFinite(Number(rawM.totalTagihan))
      ? Math.max(0, Number(rawM.totalTagihan))
      : 0;
    const computedTotal = Math.max(rawTotal, biayaAir + tunggakanLalu);

    let sisaTagihan: number;
    let totalTagihan: number;
    if (matchedCust) {
      // customers.tunggakan adalah satu-satunya sumber otoritatif; status LUNAS lama tidak boleh menolkan tunggakan positif.
      sisaTagihan = matchedCust.tunggakan;
      totalTagihan = Math.max(computedTotal, sisaTagihan);
    } else {
      totalTagihan = computedTotal;
      const hasFiniteSisa = rawM.sisaTagihan !== undefined && rawM.sisaTagihan !== null && Number.isFinite(Number(rawM.sisaTagihan));
      const fallbackTerbayar = rawM.terbayar !== undefined && rawM.terbayar !== null && Number.isFinite(Number(rawM.terbayar))
        ? Math.max(0, Number(rawM.terbayar))
        : Math.max(0, Number(existing?.terbayar) || 0);
      sisaTagihan = hasFiniteSisa
        ? Math.max(0, Number(rawM.sisaTagihan))
        : Math.max(0, totalTagihan - fallbackTerbayar);
    }

    const terbayar = Math.max(0, totalTagihan - sisaTagihan);
    const finalStatus: MeterRecord['status'] = sisaTagihan > 0
      ? 'BELUM LUNAS'
      : isRecorded ? 'LUNAS' : 'BELUM INPUT';

    const photoFields = resolvePhotos
      ? resolvePhotos(existing, rawM)
      : { fotoUrl: rawM.fotoUrl || undefined, fotoMeter: rawM.fotoMeter };

    nextMeters.push({
      ...rawM,
      id: cleanId,
      nama: String(rawM.nama || matchedCust?.nama || cleanId).trim(),
      meterLalu,
      meterKini,
      pemakaian,
      tarif,
      biayaAir,
      tunggakanLalu,
      totalTagihan,
      terbayar,
      sisaTagihan,
      status: finalStatus,
      isRecorded,
      ...photoFields
    });
  }

  if (createMissingMeters) {
    for (const c of nextCustomers) {
      const key = c.id.toUpperCase();
      if (seenMeterIds.has(key)) continue;
      seenMeterIds.add(key);
      nextMeters.push({
        id: c.id,
        nama: c.nama,
        meterLalu: c.meterAwal,
        meterKini: c.meterAwal,
        pemakaian: 0,
        tarif: cleanDefaultTarif,
        biayaAir: 0,
        tunggakanLalu: c.tunggakan,
        totalTagihan: c.tunggakan,
        status: c.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT',
        terbayar: 0,
        sisaTagihan: c.tunggakan,
        isRecorded: false
      });
    }
  }

  return {
    customers: nextCustomers,
    meterRecords: nextMeters,
    duplicatesSkipped
  };
}

export function applySequentialMeterReset(params: {
  draft: BalanceDraftState;
  targetUpper: string;
  defaultTarif: number;
  uncommittedPaidDelta?: number;
  logEntry: MeterRevisionLog;
  dateStr: string;
  reason: string;
}): {
  applied: boolean;
  customerTunggakan: number;
  customerStatus: 'LUNAS' | 'BELUM LUNAS';
  nextMeterRecord: MeterRecord | undefined;
  nextDraft: BalanceDraftState;
} {
  const {
    draft,
    targetUpper,
    defaultTarif,
    uncommittedPaidDelta = 0,
    logEntry,
    dateStr,
    reason
  } = params;
  const targetCustomer = draft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
  const targetMeter = draft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
  if (!targetCustomer) {
    return {
      applied: false,
      customerTunggakan: 0,
      customerStatus: 'LUNAS',
      nextMeterRecord: undefined,
      nextDraft: draft
    };
  }

  const cleanUncommitted = Math.max(0, Number(uncommittedPaidDelta) || 0);
  let nextMeterRecord: MeterRecord | undefined;
  const nextMeters = draft.meterRecords.map(m => {
    if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
    const totalTagihan = Math.max(0, Number(m.tunggakanLalu) || 0);
    const terbayar = Math.max(0, Number(m.terbayar) || 0);
    const sisaTagihan = Math.max(0, totalTagihan - terbayar);
    const meterLog: MeterRevisionLog = {
      ...logEntry,
      meterKiniSebelum: m.meterKini,
      meterKiniSesudah: m.meterLalu,
      pemakaianSebelum: m.pemakaian,
      pemakaianSesudah: 0
    };
    const updated: MeterRecord = {
      ...m,
      meterKini: m.meterLalu,
      pemakaian: 0,
      tarif: defaultTarif,
      biayaAir: 0,
      totalTagihan,
      terbayar,
      sisaTagihan,
      status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT',
      fotoMeter: undefined,
      fotoUrl: undefined,
      isRecorded: false,
      isRevised: true,
      revisionCount: (m.revisionCount || 0) + 1,
      lastRevisedAt: dateStr,
      lastRevisionReason: `Batal Catat: ${reason}`,
      revisionHistory: [meterLog, ...(m.revisionHistory || [])]
    };
    nextMeterRecord = updated;
    return updated;
  });

  const baseTunggakanLalu = targetMeter
    ? Math.max(0, Number(targetMeter.tunggakanLalu) || 0)
    : Math.max(0, Number(targetCustomer.tunggakan) || 0);
  const baseTerbayar = targetMeter ? Math.max(0, Number(targetMeter.terbayar) || 0) : 0;
  const customerTunggakan = Math.max(0, baseTunggakanLalu - (baseTerbayar + cleanUncommitted));
  const customerStatus: 'LUNAS' | 'BELUM LUNAS' = customerTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS';

  const nextCustomers = draft.customers.map(c =>
    String(c.id || '').trim().toUpperCase() === targetUpper
      ? { ...c, tunggakan: customerTunggakan, status: customerStatus }
      : c
  );

  return {
    applied: true,
    customerTunggakan,
    customerStatus,
    nextMeterRecord,
    nextDraft: {
      customers: nextCustomers,
      meterRecords: nextMeters,
      transactions: draft.transactions
    }
  };
}
