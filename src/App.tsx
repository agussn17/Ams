import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import {
  Customer, MeterRecord, PaymentTransaction, SystemSettings, GoogleSyncConfig,
  MeterRevisionLog, PaymentRevisionLog, ArchivedPeriodReport, CheckpointSnapshot,
  AppUser, AuthSessionUser, UserRole, RevisionRequest, RevisionRequestType
} from './types';
import {
  INITIAL_CUSTOMERS, INITIAL_METER_RECORDS, INITIAL_SETTINGS, INITIAL_TRANSACTIONS, INITIAL_PERIOD_REPORTS
} from './constants/initialData';
import { Header } from './components/Header';
import { Navigation, TabKey } from './components/Navigation';
import { LoginView } from './components/LoginView';
const DashboardView = React.lazy(() => import('./components/views/DashboardView').then(m => ({ default: m.DashboardView })));
const DataPelangganView = React.lazy(() => import('./components/views/DataPelangganView').then(m => ({ default: m.DataPelangganView })));
const InputMeterView = React.lazy(() => import('./components/views/InputMeterView').then(m => ({ default: m.InputMeterView })));
const PembayaranView = React.lazy(() => import('./components/views/PembayaranView').then(m => ({ default: m.PembayaranView })));
const LaporanView = React.lazy(() => import('./components/views/LaporanView').then(m => ({ default: m.LaporanView })));
const RiwayatPembayaranView = React.lazy(() => import('./components/views/RiwayatPembayaranView').then(m => ({ default: m.RiwayatPembayaranView })));
const AuditLogView = React.lazy(() => import('./components/views/AuditLogView').then(m => ({ default: m.AuditLogView })));
const SettingView = React.lazy(() => import('./components/views/SettingView').then(m => ({ default: m.SettingView })));
const AppsScriptHubView = React.lazy(() => import('./components/views/AppsScriptHubView').then(m => ({ default: m.AppsScriptHubView })));
const ReceiptModal = React.lazy(() => import('./components/modals/ReceiptModal').then(m => ({ default: m.ReceiptModal })));
const PeriodeRolloverModal = React.lazy(() => import('./components/modals/PeriodeRolloverModal').then(m => ({ default: m.PeriodeRolloverModal })));
const UserGuideModal = React.lazy(() => import('./components/modals/UserGuideModal').then(m => ({ default: m.UserGuideModal })));
const CashReconciliationModal = React.lazy(() => import('./components/modals/CashReconciliationModal').then(m => ({ default: m.CashReconciliationModal })));
const SyncModal = React.lazy(() => import('./components/modals/SyncModal').then(m => ({ default: m.SyncModal })));
import { ConfirmModal } from './components/modals/ConfirmModal';
import { ToastNotification, ToastItem, ToastType } from './components/modals/ToastNotification';
import { createSnapshotFromState, filterTransactionsByPeriod, getTxMonthKey, periodNameToKey } from './utils/periodReports';
import { formatPeriode, formatTanggal, formatRupiah, formatNumber, isRevisionLogMethod, isValidGasWebAppUrl, resolveMeterTarif } from './utils/formatters';
import { hashPasswordLocal, normalizeUserRole, validateNewPassword, verifyLocalUserPassword } from './utils/auth';
import {
  sendOrQueueActionWithResult, flushOfflineActions, setOfflineContext, hasPendingOfflineActions,
  hasAnyPendingOfflineActions, hasInflightActions, clearOfflineDeadLetters, clearOfflineQueue,
  getPendingOfflineCountForCurrentUser, getDeadLetterCountForCurrentUser,
  getDeadLettersForCurrentUser, formatDeadLetterSummary, exportDeadLettersJson, retryDeadLetterItem,
  getUnownedOfflineQueueCount, isOfflinePhotoRefReferenced, cleanupOrphanOfflinePhotos,
  readQueueAndDeadLetterPhotoRefsSafe,
  OFFLINE_QUEUE_CHANGED_EVENT, OFFLINE_DEAD_LETTER_CHANGED_EVENT,
  REQUIRED_API_VERSION, parseApiVersion, setWritesBlockedByApiVersion,
  isSnapshotUnstableResponse, canApplySnapshotResponse,
  OfflineActionResult, OfflineRejection, OfflineStorageFullDetail, OfflinePhotoWarningDetail
} from './utils/offlineSync';
import { clearPrivatePhotoCache } from './utils/photoLoader';
import {
  clearAllOfflineMeterPhotos,
  deleteOfflineMeterPhoto,
  isOfflinePhotoRef,
  saveOfflineMeterPhoto
} from './utils/offlinePhotoStore';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw } from 'lucide-react';

const STORAGE_KEY_SETTINGS = 'air_system_settings_v5';
const STORAGE_KEY_CUSTOMERS = 'air_system_customers_v6';
const STORAGE_KEY_METERS = 'air_system_meters_v6';
const STORAGE_KEY_TRANSACTIONS = 'air_system_transactions_v6';
const STORAGE_KEY_SYNC = 'air_system_sync_v5';
const STORAGE_KEY_PERIOD_REPORTS = 'air_system_period_reports_v6';
const STORAGE_KEY_CHECKPOINT = 'air_system_checkpoint_v6';
const STORAGE_KEY_CURRENT_USER = 'air_system_current_user_v1';
const STORAGE_KEY_USERS = 'air_system_users_v1';
const STORAGE_KEY_REVISION_REQUESTS = 'air_system_revision_requests_v1';

function safeSetLocalStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

const FETCH_TIMEOUT_MS = {
  logout: 8_000,
  short: 15_000,
  long: 30_000
} as const;

async function fetchWithTimeout(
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

async function fetchJsonWithTimeout<T = any>(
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
const USERS_FETCH_COOLDOWN_MS = 60_000;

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

function mergeRemoteUsersList(prev: AppUser[], remoteUsers: any[]): AppUser[] {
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

export default function App() {
  const [settings, setSettings] = useState<SystemSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (!saved) return INITIAL_SETTINGS;
      const parsed = JSON.parse(saved);
      return {
        ...INITIAL_SETTINGS,
        ...parsed,
        periodeAktif: formatPeriode(parsed?.periodeAktif) || INITIAL_SETTINGS.periodeAktif
      };
    } catch { return INITIAL_SETTINGS; }
  });

  const [customers, setCustomers] = useState<Customer[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CUSTOMERS);
      return saved ? JSON.parse(saved) : INITIAL_CUSTOMERS;
    } catch { return INITIAL_CUSTOMERS; }
  });

  const [meterRecords, setMeterRecords] = useState<MeterRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_METERS);
      return saved ? JSON.parse(saved) : INITIAL_METER_RECORDS;
    } catch { return INITIAL_METER_RECORDS; }
  });

  const [transactions, setTransactions] = useState<PaymentTransaction[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_TRANSACTIONS);
      if (!saved) return INITIAL_TRANSACTIONS;
      const parsed: PaymentTransaction[] = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.map(t => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal })) : INITIAL_TRANSACTIONS;
    } catch { return INITIAL_TRANSACTIONS; }
  });

  const [revisionRequests, setRevisionRequests] = useState<RevisionRequest[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_REVISION_REQUESTS);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });

  const [syncConfig, setSyncConfig] = useState<GoogleSyncConfig>(() => {
    const envWebAppUrl = String(import.meta.env.VITE_GAS_WEBAPP_URL || '').trim();
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SYNC);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          const savedUrl = String(parsed.webAppUrl || '').trim();
          const resolvedUrl = savedUrl || envWebAppUrl;
          return {
            webAppUrl: resolvedUrl,
            isAutoSync: Boolean(parsed.isAutoSync),
            lastSync: parsed.lastSync,
            status: resolvedUrl ? 'connected' : 'disconnected'
          };
        }
      }
    } catch {}
    return {
      webAppUrl: envWebAppUrl,
      isAutoSync: false,
      status: envWebAppUrl ? 'connected' : 'disconnected'
    };
  });

  const [periodReports, setPeriodReports] = useState<ArchivedPeriodReport[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PERIOD_REPORTS);
      if (!saved) return INITIAL_PERIOD_REPORTS;
      const parsed: ArchivedPeriodReport[] = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.map(r => ({ ...r, periode: formatPeriode(r.periode) || r.periode })) : INITIAL_PERIOD_REPORTS;
    } catch { return INITIAL_PERIOD_REPORTS; }
  });

  const [checkpoint, setCheckpoint] = useState<CheckpointSnapshot | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CHECKPOINT);
      if (!saved) return null;
      const parsed: CheckpointSnapshot = JSON.parse(saved);
      return { ...parsed, settings: { ...parsed.settings, periodeAktif: formatPeriode(parsed.settings?.periodeAktif) || INITIAL_SETTINGS.periodeAktif } };
    } catch { return null; }
  });

  const [users, setUsers] = useState<AppUser[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_USERS);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((u: AppUser, idx: number) => ({
          id: String(u.id || `U${String(idx + 1).padStart(3, '0')}`),
          username: String(u.username || '').trim(),
          role: normalizeUserRole(u.role),
          namaLengkap: String(u.namaLengkap || u.username || 'Pengguna'),
          passwordHash: typeof u.passwordHash === 'string' ? u.passwordHash : '',
          createdAt: u.createdAt,
          lastActive: typeof u.lastActive === 'string' ? u.lastActive : '',
          lastOnlineLoginAt: typeof u.lastOnlineLoginAt === 'string' ? u.lastOnlineLoginAt : undefined
        })).filter((u: AppUser) => Boolean(u.username));
      }
      return [];
    } catch { return []; }
  });

  const sessionMetaRef = useRef<{ username: string; token: string; savedAt: number; expiresAt: number } | null>(null);
  const latestSettingsOpRef = useRef<string | null>(null);
  const latestBulkCustomerOpRef = useRef<string | null>(null);

  const [currentUser, setCurrentUser] = useState<AuthSessionUser | null>(() => {
    try {
      const nowMs = Date.now();
      const fromLocal = parsePersistedSession(localStorage.getItem(STORAGE_KEY_CURRENT_USER), nowMs);
      if (fromLocal) {
        if (fromLocal.expired) {
          sessionMetaRef.current = null;
          localStorage.removeItem(STORAGE_KEY_CURRENT_USER);
          sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
          return null;
        }
        const expiresAt = Number.isFinite(Number(fromLocal.expiresAt))
          ? Number(fromLocal.expiresAt)
          : nowMs + PERSISTED_SESSION_TTL_MS;
        const savedAt = Number.isFinite(Number(fromLocal.savedAt))
          ? Number(fromLocal.savedAt)
          : expiresAt - PERSISTED_SESSION_TTL_MS;
        sessionMetaRef.current = {
          username: fromLocal.user.username.trim().toLowerCase(),
          token: fromLocal.user.token || '',
          savedAt,
          expiresAt
        };
        if (!Number.isFinite(Number(fromLocal.expiresAt))) {
          safeSetLocalStorage(
            STORAGE_KEY_CURRENT_USER,
            serializePersistedSession(fromLocal.user, nowMs, { savedAt, expiresAt })
          );
        }
        return fromLocal.user;
      }
      const fromSession = parsePersistedSession(sessionStorage.getItem(STORAGE_KEY_CURRENT_USER), nowMs);
      if (fromSession && !fromSession.expired) {
        const expiresAt = Number.isFinite(Number(fromSession.expiresAt))
          ? Number(fromSession.expiresAt)
          : nowMs + PERSISTED_SESSION_TTL_MS;
        const savedAt = Number.isFinite(Number(fromSession.savedAt))
          ? Number(fromSession.savedAt)
          : expiresAt - PERSISTED_SESSION_TTL_MS;
        sessionMetaRef.current = {
          username: fromSession.user.username.trim().toLowerCase(),
          token: fromSession.user.token || '',
          savedAt,
          expiresAt
        };
        safeSetLocalStorage(
          STORAGE_KEY_CURRENT_USER,
          serializePersistedSession(fromSession.user, nowMs, { savedAt, expiresAt })
        );
        sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
        return fromSession.user;
      }
      sessionMetaRef.current = null;
      sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
      return null;
    } catch { return null; }
  });

  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [targetCustomerId, setTargetCustomerId] = useState<string>('');
  const [deletingUserIds, setDeletingUserIds] = useState<Set<string>>(new Set());

  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [activeReceiptTx, setActiveReceiptTx] = useState<PaymentTransaction | null>(null);
  const [isRolloverModalOpen, setIsRolloverModalOpen] = useState(false);
  const [isGuideModalOpen, setIsGuideModalOpen] = useState(false);
  const [isReconciliationModalOpen, setIsReconciliationModalOpen] = useState(false);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const hasPendingLocalRestoreRef = useRef<boolean>(false);
  const [hasPendingLocalRestore, setHasPendingLocalRestore] = useState<boolean>(false);
  const hasShownRestorePauseToastRef = useRef<boolean>(false);
  const setPendingLocalRestore = useCallback((pending: boolean) => {
    hasPendingLocalRestoreRef.current = pending;
    setHasPendingLocalRestore(pending);
    if (!pending) {
      hasShownRestorePauseToastRef.current = false;
    }
  }, []);
  const storageSyncedKeysRef = useRef<Set<string>>(new Set());
  const [deadLetterCount, setDeadLetterCount] = useState<number>(() => getDeadLetterCountForCurrentUser());
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => getPendingOfflineCountForCurrentUser());
  const [unownedQueueCount, setUnownedQueueCount] = useState<number>(() => getUnownedOfflineQueueCount());
  const customersRef = useRef<Customer[]>(customers);
  customersRef.current = customers;
  const meterRecordsRef = useRef<MeterRecord[]>(meterRecords);
  meterRecordsRef.current = meterRecords;
  const transactionsRef = useRef<PaymentTransaction[]>(transactions);
  transactionsRef.current = transactions;
  const pendingBalanceDraftRef = useRef<BalanceDraftState | null>(null);
  pendingBalanceDraftRef.current = null;
  const getBalanceDraft = (): BalanceDraftState =>
    pendingBalanceDraftRef.current ?? {
      customers: customersRef.current,
      meterRecords: meterRecordsRef.current,
      transactions: transactionsRef.current
    };
  const sessionEpochRef = useRef<number>(1);
  const customerMeterVersionRef = useRef<Map<string, number>>(new Map());
  const customerPaymentVersionRef = useRef<Map<string, number>>(new Map());
  const bumpCustomerMeterVersion = (targetUpper: string) => {
    if (!targetUpper) return;
    customerMeterVersionRef.current.set(targetUpper, (customerMeterVersionRef.current.get(targetUpper) || 0) + 1);
  };
  const bumpCustomerPaymentVersion = (targetUpper: string) => {
    if (!targetUpper) return;
    customerPaymentVersionRef.current.set(targetUpper, (customerPaymentVersionRef.current.get(targetUpper) || 0) + 1);
  };
  const appliedSyncSeqRef = useRef<number>(0);
  const lastUsersFetchAtRef = useRef<number>(0);
  const latestMeterOpRef = useRef<Map<string, string>>(new Map());
  const inFlightPaymentsRef = useRef<Map<string, symbol>>(new Map());
  const pendingOptimisticPaymentsRef = useRef<Map<string, PendingOptimisticPayment>>(new Map());
  const rolledBackTxIdsRef = useRef<Set<string>>(new Set());
  const pendingOrphanPhotoCleanupsRef = useRef<Map<string, { oldFotoRef?: string; status: OfflineActionResult['status'] }>>(new Map());
  if (pendingOptimisticPaymentsRef.current.size > 0) {
    pendingOptimisticPaymentsRef.current.forEach((entry, txNo) => {
      if (!entry.seenCommitted && transactions.some(t => t.noTransaksi === txNo)) {
        entry.seenCommitted = true;
      }
    });
  }
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  useEffect(() => {
    const onSwUpdate = () => setSwUpdateAvailable(true);
    window.addEventListener('ams-sw-update-available', onSwUpdate);
    return () => window.removeEventListener('ams-sw-update-available', onSwUpdate);
  }, []);
  const [lastConfirmedPayment, setLastConfirmedPayment] = useState<PaymentTransaction | null>(null);

  const [centerPopup, setCenterPopup] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    variant: 'success' | 'queued';
  }>({
    isOpen: false,
    title: '',
    message: '',
    variant: 'success'
  });

  const showCenterPopup = useCallback((title: string, message: string, variant: 'success' | 'queued' = 'success') => {
    setCenterPopup({ isOpen: true, title, message, variant });
  }, []);

  useEffect(() => {
    if (!centerPopup.isOpen) return;
    const timer = window.setTimeout(() => {
      setCenterPopup(prev => ({ ...prev, isOpen: false }));
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [centerPopup.isOpen, centerPopup.title, centerPopup.message, centerPopup.variant]);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const showToast = useCallback((message: string, type: ToastType = 'success', title?: string) => {
    if (type === 'success') {
      showCenterPopup(title || 'Berhasil', message);
      return;
    }
    const id = `toast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    setToasts(prev => [...prev, { id, message, type, title }]);
    if (type !== 'error') {
      setTimeout(() => { setToasts(prev => prev.filter(t => t.id !== id)); }, 10000);
    }
  }, [showCenterPopup]);

  const dismissToast = (id: string) => { setToasts(prev => prev.filter(t => t.id !== id)); };

  const [confirmConfig, setConfirmConfig] = useState<{ isOpen: boolean; title: string; message: string; confirmText?: string; cancelText?: string; isDanger?: boolean; onConfirm: () => void; }>({
    isOpen: false, title: '', message: '', onConfirm: () => {}
  });

  const requestConfirm = (title: string, message: string, onConfirm: () => void, confirmText = 'Ya, Lanjutkan', isDanger = false) => {
    setConfirmConfig({ isOpen: true, title, message, confirmText, isDanger, onConfirm: () => { setConfirmConfig(prev => ({ ...prev, isOpen: false })); onConfirm(); } });
  };

  const handleApplySyncedData = (data: { customers?: Customer[]; meterRecords?: MeterRecord[]; transactions?: PaymentTransaction[]; settings?: SystemSettings; revisionRequests?: RevisionRequest[]; archivedReports?: ArchivedPeriodReport[]; }) => {
    const sourceCustomers = Array.isArray(data.customers) ? data.customers : customers;
    const sourceMeters = Array.isArray(data.meterRecords) ? data.meterRecords : meterRecords;
    const reconciled = reconcileBalancesByCustomerAuthority({
      customers: sourceCustomers,
      meterRecords: sourceMeters,
      defaultTarif:
        data.settings?.tarifDefault !== undefined &&
        data.settings?.tarifDefault !== null &&
        Number.isFinite(Number(data.settings.tarifDefault)) &&
        Number(data.settings.tarifDefault) >= 0
          ? Number(data.settings.tarifDefault)
          : settings.tarifDefault,
      existingMeters: meterRecords,
      resolvePhotos: (existing, incoming) => {
        const fotoUrl = incoming.fotoUrl || undefined;
        const existingRefProtected = Boolean(
          existing?.fotoMeter &&
          isOfflinePhotoRef(existing.fotoMeter) &&
          isOfflinePhotoRefReferenced(existing.fotoMeter)
        );
        if (fotoUrl && existing?.fotoMeter && isOfflinePhotoRef(existing.fotoMeter) && !existingRefProtected) {
          void deleteOfflineMeterPhoto(existing.fotoMeter);
        }
        const fotoMeter = existingRefProtected
          ? existing?.fotoMeter
          : fotoUrl
            ? undefined
            : (existing?.fotoMeter && (existing.fotoMeter.startsWith('data:image/') || isOfflinePhotoRef(existing.fotoMeter))
              ? existing.fotoMeter
              : undefined);
        return { fotoUrl, fotoMeter };
      }
    });

    pendingBalanceDraftRef.current = null;
    setPendingLocalRestore(false);
    setCustomers(reconciled.customers);
    setMeterRecords(reconciled.meterRecords);
    if (Array.isArray(data.transactions)) {
      setTransactions(data.transactions.map(t => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal })));
    }
    if (Array.isArray(data.revisionRequests)) {
      setRevisionRequests(data.revisionRequests);
    }
    if (Array.isArray(data.archivedReports)) {
      mergeArchivedReports(data.archivedReports);
    }
    if (data.settings) setSettings(prev => ({ ...prev, ...data.settings, periodeAktif: formatPeriode(data.settings?.periodeAktif) || prev.periodeAktif }));
    appliedSyncSeqRef.current += 1;
  };

  const mergeArchivedReports = useCallback((incoming: ArchivedPeriodReport[]) => {
    const normalizedServerArchives: ArchivedPeriodReport[] = incoming.map(rep => ({
      ...rep,
      periode: formatPeriode(rep.periode) || rep.periode,
      transactions: Array.isArray(rep.transactions)
        ? rep.transactions.map(t => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal }))
        : []
    }));
    setPeriodReports(prev => {
      const mergedByKey = new Map<string, ArchivedPeriodReport>();
      prev.forEach(rep => {
        const k = periodNameToKey(rep.periode) || rep.id;
        if (k) mergedByKey.set(k, rep);
      });
      normalizedServerArchives.forEach(rep => {
        const k = periodNameToKey(rep.periode) || rep.id;
        if (!k) return;
        const existing = mergedByKey.get(k);
        if (!existing || rep.source === 'rollover' || existing.source === 'reconstructed') {
          mergedByKey.set(k, rep);
        }
      });
      return Array.from(mergedByKey.values()).sort((a, b) => {
        const ka = periodNameToKey(a.periode) || a.id;
        const kb = periodNameToKey(b.periode) || b.id;
        return kb.localeCompare(ka);
      });
    });
  }, []);

  const [isLoadingArchives, setIsLoadingArchives] = useState(false);
  const isFetchingArchivesRef = useRef(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [hasAllHistoryLoaded, setHasAllHistoryLoaded] = useState(false);
  const [hasOlderHistory, setHasOlderHistory] = useState(false);
  const [isLoadingAllHistory, setIsLoadingAllHistory] = useState(false);
  const hasAllHistoryLoadedRef = useRef(false);
  hasAllHistoryLoadedRef.current = hasAllHistoryLoaded;
  const [backendApiVersion, setBackendApiVersion] = useState<number | null>(null);
  const [isCheckingApiVersion, setIsCheckingApiVersion] = useState(false);
  const backendApiVersionRef = useRef<number | null>(null);
  const [serverDataVersionState, setServerDataVersionState] = useState<number | null>(null);
  const serverDataVersionRef = useRef<number | null>(null);
  const syncServerDataVersion = useCallback((v: number | null) => {
    serverDataVersionRef.current = v;
    setServerDataVersionState(v);
  }, []);
  const pendingVersionPullRef = useRef<boolean>(false);
  const lastPullTimestampRef = useRef<number>(0);
  const lastStorageQuotaToastRef = useRef<number>(0);
  const applySyncedDataRef = useRef(handleApplySyncedData);
  applySyncedDataRef.current = handleApplySyncedData;

  const notifyStorageQuotaFailure = useCallback((label: string) => {
    const now = Date.now();
    if (now - lastStorageQuotaToastRef.current < 60_000) return;
    lastStorageQuotaToastRef.current = now;
    showToast(
      `Memori lokal browser penuh saat menyimpan ${label}. Segera lakukan sinkronisasi ke Google Sheets atau kosongkan ruang perangkat.`,
      'warning',
      'Penyimpanan Penuh'
    );
  }, [showToast]);

  const isBackendOutdated = Boolean((syncConfig.webAppUrl || '').trim()) &&
    backendApiVersion !== null &&
    backendApiVersion < REQUIRED_API_VERSION;

  const updateBackendApiVersion = useCallback((rawVersion: unknown): number => {
    const parsed = parseApiVersion(rawVersion);
    backendApiVersionRef.current = parsed;
    setBackendApiVersion(parsed);
    setWritesBlockedByApiVersion(parsed < REQUIRED_API_VERSION);
    return parsed;
  }, []);

  const checkBackendVersion = useCallback(async (targetUrl: string): Promise<number | null> => {
    const cleanUrl = (targetUrl || '').trim();
    if (!isValidGasWebAppUrl(cleanUrl)) return null;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
    setIsCheckingApiVersion(true);
    try {
      const sep = cleanUrl.includes('?') ? '&' : '?';
      const { ok, data } = await fetchJsonWithTimeout<any>(
        `${cleanUrl}${sep}action=ping&_t=${Date.now()}`,
        {},
        FETCH_TIMEOUT_MS.short,
        { requireOk: true }
      );
      if (!ok) return null;
      if (data && data.status === 'success') {
        return updateBackendApiVersion(data.apiVersion);
      }
    } catch {
      // Pertahankan status terakhir saat jaringan tidak tersedia
    } finally {
      setIsCheckingApiVersion(false);
    }
    return null;
  }, [updateBackendApiVersion]);

  const pullLatestDataFromCloud = useCallback(async (options?: { force?: boolean; silent?: boolean; urlOverride?: string }) => {
    const activeUrl = (options?.urlOverride ?? syncConfig.webAppUrl ?? '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl) || !activeToken) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (options?.silent && hasPendingLocalRestoreRef.current) return;

    const now = Date.now();
    if (!options?.force && now - lastPullTimestampRef.current < 10000) return;
    const shouldClearRestoreOnSuccess = Boolean(options?.force && !options?.silent);
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSamePullSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    const canApplyPullResult = () =>
      isPullApplySafe({
        sessionEpochBefore,
        currentSessionEpoch: sessionEpochRef.current,
        actionUsername,
        currentUsername: currentUserRef.current?.username,
        hasPendingOffline: hasPendingOfflineActions(),
        hasInflight: hasInflightActions(),
        inFlightPaymentCount: inFlightPaymentsRef.current.size,
        pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
        hasNewPendingDraft: pendingBalanceDraftRef.current !== null
      });
    lastPullTimestampRef.current = now;

    setIsAutoSyncing(true);
    try {
      let detectedVersion = backendApiVersionRef.current;
      if (detectedVersion === null || detectedVersion < REQUIRED_API_VERSION) {
        detectedVersion = await checkBackendVersion(activeUrl);
        if (!isSamePullSession()) return;
      }

      // COMPAT-001: jangan flush antrean offline sebelum kompatibilitas versi backend terverifikasi.
      if (detectedVersion !== null && detectedVersion >= REQUIRED_API_VERSION) {
        const flushedCount = await flushOfflineActions(activeUrl, activeToken);
        if (!isSamePullSession()) return;
        if (flushedCount > 0) {
          showToast(`${flushedCount} data offline berhasil disinkronkan ke Google Sheets.`, 'success', 'Sinkronisasi Otomatis');
        }
      }

      if (!canApplyPullResult()) return;

      const { ok, status, data: d } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'getAllData',
            token: activeToken,
            includeAllHistory: hasAllHistoryLoadedRef.current
          })
        },
        FETCH_TIMEOUT_MS.long,
        { requireOk: true }
      );
      if (!isSamePullSession()) return;
      if (!ok) {
        throw new Error(`HTTP ${status}`);
      }

      if (d && d.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }

      if (isSnapshotUnstableResponse(d)) {
        if (!options?.silent) {
          showToast(
            'Data server sedang berubah dan belum dapat dibaca secara konsisten. Coba sinkronkan kembali.',
            'warning',
            'Snapshot Server Belum Stabil'
          );
        }
        return;
      }

      if (canApplySnapshotResponse(d)) {
        updateBackendApiVersion(d.apiVersion);
      }

      if (!canApplyPullResult()) return;

      if (canApplySnapshotResponse(d)) {
        if (
          typeof d.dataVersion === 'number' &&
          Number.isFinite(d.dataVersion) &&
          serverDataVersionRef.current !== null &&
          d.dataVersion < serverDataVersionRef.current
        ) {
          return;
        }
        if (typeof d.dataVersion === 'number' && Number.isFinite(d.dataVersion)) {
          serverDataVersionRef.current = d.dataVersion;
        }
        pendingVersionPullRef.current = false;
        if (shouldClearRestoreOnSuccess) {
          setPendingLocalRestore(false);
        }
        setHasOlderHistory(Boolean(d.hasOlderHistory));
        if (d.includeAllHistory === true) {
          setHasAllHistoryLoaded(true);
        }
        applySyncedDataRef.current({
          customers: Array.isArray(d.customers) ? d.customers : [],
          meterRecords: Array.isArray(d.meterRecords) ? d.meterRecords : [],
          transactions: Array.isArray(d.transactions) ? d.transactions : [],
          revisionRequests: Array.isArray(d.revisionRequests) ? d.revisionRequests : undefined,
          settings: d.settings
        });
        if (!options?.silent) {
          showToast('Data terbaru berhasil dimuat dari server.', 'success', 'Sinkronisasi Selesai');
        }
        if (!hasInflightActions()) {
          const activeUiPhotoRefs = meterRecordsRef.current
            .map(m => m.fotoMeter)
            .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref));
          void cleanupOrphanOfflinePhotos(activeUiPhotoRefs);
        }
      }
    } catch {
      if (!options?.silent && isSamePullSession()) {
        showToast('Gagal mengambil data terbaru dari server.', 'error', 'Sinkronisasi Gagal');
      }
    } finally {
      setIsAutoSyncing(false);
    }
  }, [syncConfig.webAppUrl, currentUser?.token, showToast, checkBackendVersion, updateBackendApiVersion]);

  const handleUpdateSyncConfig = useCallback((nextConfig: GoogleSyncConfig) => {
    const prevUrl = (syncConfig.webAppUrl || '').trim();
    const nextUrl = (nextConfig.webAppUrl || '').trim();
    setSyncConfig(nextConfig);
    if (nextUrl && nextUrl !== prevUrl && isValidGasWebAppUrl(nextUrl) && currentUser?.token) {
      serverDataVersionRef.current = null;
      void pullLatestDataFromCloud({ force: true, silent: true, urlOverride: nextUrl });
    }
  }, [syncConfig.webAppUrl, currentUser?.token, pullLatestDataFromCloud]);

  const handleLoadAllHistory = useCallback(async () => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl) || !activeToken) {
      showToast('Hubungkan Google Sheets terlebih dahulu untuk memuat riwayat lama.', 'warning', 'Belum Terhubung');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Tidak dapat memuat riwayat lama saat offline.', 'warning', 'Sedang Offline');
      return;
    }
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    setIsLoadingAllHistory(true);
    try {
      const detectedVersion = backendApiVersionRef.current;
      if (detectedVersion === null || detectedVersion >= REQUIRED_API_VERSION) {
        await flushOfflineActions(activeUrl, activeToken);
        if (!isSameSession()) return;
      }
      if (hasPendingOfflineActions() || hasInflightActions()) {
        showToast(
          'Masih ada data offline yang belum terkirim. Selesaikan sinkronisasi terlebih dahulu sebelum memuat semua riwayat.',
          'warning',
          'Antrean Offline Belum Terkirim'
        );
        return;
      }
      const { ok, status, data: d } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'getAllData',
            token: activeToken,
            includeAllHistory: true
          })
        },
        FETCH_TIMEOUT_MS.long,
        { requireOk: true }
      );
      if (!isSameSession()) return;
      if (!ok) throw new Error(`HTTP ${status}`);
      if (d && d.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }
      if (isSnapshotUnstableResponse(d)) {
        throw new Error('SNAPSHOT_UNSTABLE');
      }
      if (!canApplySnapshotResponse(d)) {
        throw new Error((d && d.message) || 'Respons tidak valid.');
      }
      if (hasPendingOfflineActions() || hasInflightActions()) {
        showToast(
          'Ada perubahan offline baru saat memuat riwayat. Selesaikan sinkronisasi lalu coba lagi.',
          'warning',
          'Sinkronisasi Tertunda'
        );
        return;
      }
      updateBackendApiVersion(d.apiVersion);
      if (typeof d.dataVersion === 'number' && Number.isFinite(d.dataVersion)) {
        serverDataVersionRef.current = d.dataVersion;
      }
      const loadedTx = Array.isArray(d.transactions) ? d.transactions : [];
      setHasAllHistoryLoaded(true);
      setHasOlderHistory(false);
      applySyncedDataRef.current({
        customers: Array.isArray(d.customers) ? d.customers : [],
        meterRecords: Array.isArray(d.meterRecords) ? d.meterRecords : [],
        transactions: loadedTx,
        revisionRequests: Array.isArray(d.revisionRequests) ? d.revisionRequests : undefined,
        settings: d.settings
      });
      showToast(
        `Seluruh riwayat berhasil dimuat (${loadedTx.length} transaksi dari Google Sheets).`,
        'success',
        'Riwayat Lengkap Dimuat'
      );
    } catch (err: any) {
      if (!isSameSession()) return;
      if (err?.message === 'SNAPSHOT_UNSTABLE') {
        showToast(
          'Data server sedang berubah dan belum dapat dibaca secara konsisten. Riwayat sebelumnya tetap dipertahankan.',
          'warning',
          'Snapshot Server Belum Stabil'
        );
        return;
      }
      const msg = err?.name === 'AbortError'
        ? 'Waktu tunggu habis saat memuat semua riwayat (30 detik). Silakan coba lagi.'
        : 'Gagal memuat semua riwayat dari Google Sheets.';
      showToast(msg, 'error', 'Gagal Memuat Riwayat');
    } finally {
      setIsLoadingAllHistory(false);
    }
  }, [syncConfig.webAppUrl, currentUser?.token, showToast, updateBackendApiVersion]);
  const handleUpdateTarif = (newTarif: number) => {
    setSettings(prev => ({ ...prev, tarifDefault: newTarif }));
    setMeterRecords(prev => prev.map(m => {
      if (m.isRecorded) return m;
      const biayaAir = (m.pemakaian || 0) * newTarif;
      const totalTagihan = biayaAir + (m.tunggakanLalu || 0);
      const sisaTagihan = Math.max(0, totalTagihan - (m.terbayar || 0));
      return { ...m, tarif: newTarif, biayaAir, totalTagihan, sisaTagihan, status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT' };
    }));
  };

  const isAdmin = currentUser?.role === 'admin';

  const loadArchivedReportsFromCloud = useCallback(async () => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isAdmin || !isValidGasWebAppUrl(activeUrl) || !activeToken) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (isFetchingArchivesRef.current) return;

    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    isFetchingArchivesRef.current = true;
    setIsLoadingArchives(true);
    try {
      const { ok, data: d } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'getArchivedReports',
            token: activeToken
          })
        },
        FETCH_TIMEOUT_MS.long,
        { requireOk: true }
      );
      if (!isSameSession()) return;
      if (!ok) return;
      if (d && d.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }
      if (d && d.status === 'success' && Array.isArray(d.archivedReports)) {
        mergeArchivedReports(d.archivedReports);
      }
    } catch {
      // Pertahankan arsip lokal yang sudah tersedia bila gagal memuat dari server
    } finally {
      isFetchingArchivesRef.current = false;
      setIsLoadingArchives(false);
    }
  }, [syncConfig.webAppUrl, currentUser?.token, isAdmin, mergeArchivedReports]);

  useEffect(() => {
    if (activeTab === 'laporan' && isAdmin) {
      void loadArchivedReportsFromCloud();
    }
  }, [activeTab, isAdmin, loadArchivedReportsFromCloud]);
  const requireAdminAction = (actionLabel = 'tindakan ini'): boolean => {
    if (!isAdmin) { showToast(`Akses ditolak. Hanya Admin yang dapat menjalankan ${actionLabel}.`, 'error', 'Hak Akses Terbatas'); return false; }
    return true;
  };
  const requireWritableBackend = (actionLabel = 'menyimpan perubahan'): boolean => {
    if (isBackendOutdated) {
      showToast(
        `Backend Apps Script perlu diperbarui ke versi terbaru (v${REQUIRED_API_VERSION}) sebelum ${actionLabel}.`,
        'error',
        'Versi Backend Kedaluwarsa'
      );
      return false;
    }
    const cleanUrl = (syncConfig.webAppUrl || '').trim();
    const isCurrentlyOnline = typeof navigator === 'undefined' || navigator.onLine;
    // COMPAT-001: fail-closed saat online dan versi backend belum terverifikasi kompatibel.
    if (isValidGasWebAppUrl(cleanUrl) && isCurrentlyOnline && backendApiVersionRef.current === null) {
      showToast(
        `Versi backend Apps Script belum terverifikasi. Periksa koneksi lalu tunggu pemeriksaan versi selesai sebelum ${actionLabel}.`,
        'warning',
        'Memeriksa Versi Backend'
      );
      void checkBackendVersion(cleanUrl);
      return false;
    }
    return true;
  };

  const handleLoginSuccess = (sessionUser: AuthSessionUser, passwordHash?: string) => {
    const cleanUser: AuthSessionUser = {
      id: String(sessionUser.id || 'U001'), username: String(sessionUser.username).trim(),
      role: normalizeUserRole(sessionUser.role), namaLengkap: String(sessionUser.namaLengkap || sessionUser.username),
      token: typeof sessionUser.token === 'string' ? sessionUser.token : '',
      lastActive: sessionUser.lastActive || new Date().toISOString()
    };
    const loginNowMs = Date.now();
    const loginExpiresAt = loginNowMs + PERSISTED_SESSION_TTL_MS;
    sessionMetaRef.current = {
      username: cleanUser.username.toLowerCase(),
      token: cleanUser.token || '',
      savedAt: loginNowMs,
      expiresAt: loginExpiresAt
    };
    safeSetLocalStorage(
      STORAGE_KEY_CURRENT_USER,
      serializePersistedSession(cleanUser, loginNowMs, { savedAt: loginNowMs, expiresAt: loginExpiresAt })
    );
    try { sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER); } catch {}
    sessionEpochRef.current += 1;
    setOfflineContext({ username: cleanUser.username, periode: settings.periodeAktif });
    setCurrentUser(cleanUser);
    const onlineLoginTs = Boolean(cleanUser.token) ? new Date().toISOString() : undefined;
    setUsers(prev => {
      const exists = prev.some(u => u.username.toLowerCase() === cleanUser.username.toLowerCase());
      if (exists) {
        return prev.map(u =>
          u.username.toLowerCase() === cleanUser.username.toLowerCase()
            ? {
                ...u,
                id: cleanUser.id,
                role: cleanUser.role,
                namaLengkap: cleanUser.namaLengkap,
                passwordHash: passwordHash || u.passwordHash,
                lastActive: cleanUser.lastActive,
                lastOnlineLoginAt: onlineLoginTs || u.lastOnlineLoginAt
              }
            : u
        );
      }
      return [
        ...prev,
        {
          id: cleanUser.id,
          username: cleanUser.username,
          role: cleanUser.role,
          namaLengkap: cleanUser.namaLengkap,
          passwordHash: passwordHash || '',
          lastActive: cleanUser.lastActive,
          lastOnlineLoginAt: onlineLoginTs
        }
      ];
    });
    setActiveTab('dashboard');
    showToast(`Selamat datang, ${cleanUser.namaLengkap}!`, 'success', 'Login Berhasil');
  };

  const handleServerDataVersion = useCallback((version: number) => {
    if (Number.isFinite(version)) {
      if (serverDataVersionRef.current === null || version >= serverDataVersionRef.current) {
        serverDataVersionRef.current = version;
      }
    }
  }, []);

  useEffect(() => {
    setOfflineContext({
      username: currentUser?.username,
      periode: settings.periodeAktif,
      onDataVersion: handleServerDataVersion,
      getActivePhotoRefs: () =>
        meterRecordsRef.current
          .map(m => m.fotoMeter)
          .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref))
    });
    setPendingSyncCount(getPendingOfflineCountForCurrentUser());
    setDeadLetterCount(getDeadLetterCountForCurrentUser());
    setUnownedQueueCount(getUnownedOfflineQueueCount());
    if (!currentUser?.token) clearPrivatePhotoCache();
  }, [currentUser?.username, currentUser?.token, settings.periodeAktif, handleServerDataVersion]);

  useEffect(() => {
    const pending = pendingOrphanPhotoCleanupsRef.current;
    if (pending.size === 0) return;
    if (hasInflightActions()) return;
    const refRead = readQueueAndDeadLetterPhotoRefsSafe();
    if (!refRead) return;
    const entries = Array.from(pending.entries());
    pending.clear();
    for (const [candidateRef, meta] of entries) {
      if (
        shouldDeleteOrphanPhotoAfterRollback({
          candidateRef,
          oldFotoRef: meta.oldFotoRef,
          status: meta.status,
          postRollbackMeters: meterRecords,
          queueFotoRefs: refRead.queueFotoRefs,
          deadLetterFotoRefs: refRead.deadLetterFotoRefs,
          hasInflight: false,
          queueReadOk: true
        })
      ) {
        void deleteOfflineMeterPhoto(candidateRef);
      }
    }
  }, [meterRecords]);

  useEffect(() => {
    const handleQueueChanged = () => {
      setPendingSyncCount(getPendingOfflineCountForCurrentUser());
      setUnownedQueueCount(getUnownedOfflineQueueCount());
    };
    const handleDeadLetterChanged = () => {
      setDeadLetterCount(getDeadLetterCountForCurrentUser());
    };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
    window.addEventListener(OFFLINE_DEAD_LETTER_CHANGED_EVENT, handleDeadLetterChanged);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
      window.removeEventListener(OFFLINE_DEAD_LETTER_CHANGED_EVENT, handleDeadLetterChanged);
    };
  }, []);

  const requestConfirmRef = useRef(requestConfirm);
  requestConfirmRef.current = requestConfirm;
  const pullLatestDataRef = useRef(pullLatestDataFromCloud);
  pullLatestDataRef.current = pullLatestDataFromCloud;
  const syncConfigRef = useRef(syncConfig);
  syncConfigRef.current = syncConfig;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  useEffect(() => {
    const cleanUrl = (syncConfig.webAppUrl || '').trim();
    backendApiVersionRef.current = null;
    setBackendApiVersion(null);
    const hasRemote = isValidGasWebAppUrl(cleanUrl);
    const isCurrentlyOnline = typeof navigator === 'undefined' || navigator.onLine;
    setWritesBlockedByApiVersion(hasRemote && isCurrentlyOnline);
    if (!hasRemote) return;
    void checkBackendVersion(cleanUrl).then(ver => {
      if (ver === null && (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setWritesBlockedByApiVersion(false);
      }
    });
  }, [syncConfig.webAppUrl, checkBackendVersion]);

  useEffect(() => {
    const handleRejected = (e: Event) => {
      setDeadLetterCount(getDeadLetterCountForCurrentUser());
      const detail = (e as CustomEvent<OfflineRejection>).detail;
      if (
        detail?.code === 'LONJAKAN' &&
        detail.payload &&
        detail.payload.konfirmasiLonjakan !== true &&
        (detail.action === 'saveMeter' || detail.action === 'reviseMeter')
      ) {
        const lonjakanUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
        const lonjakanEpochBefore = sessionEpochRef.current;
        requestConfirmRef.current(
          'Konfirmasi Lonjakan Pemakaian',
          `${detail.message || 'Pemakaian melebihi batas wajar.'}\n\nJika angka meter sudah dipastikan benar, klik konfirmasi untuk mengirim ulang ke server.`,
          () => {
            if (
              !isSameActiveAsyncSession(
                lonjakanEpochBefore,
                lonjakanUsername,
                sessionEpochRef.current,
                currentUserRef.current?.username
              )
            ) {
              return;
            }
            const sendUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
            const sendEpochBefore = sessionEpochRef.current;
            void sendOrQueueActionWithResult(syncConfigRef.current.webAppUrl, currentUserRef.current?.token, {
              ...detail.payload,
              konfirmasiLonjakan: true
            }).then((result) => {
              if (
                !isSameActiveAsyncSession(
                  sendEpochBefore,
                  sendUsername,
                  sessionEpochRef.current,
                  currentUserRef.current?.username
                )
              ) {
                return;
              }
              const feedback = resolveAdminWriteFeedback(result, {
                syncedTitle: 'Data Terkirim',
                syncedMessage: 'Konfirmasi lonjakan pemakaian berhasil disimpan ke server.',
                queuedMessage: 'Konfirmasi lonjakan pemakaian menunggu sinkronisasi ke server.'
              });
              if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
              if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
            });
          },
          'Ya, Konfirmasi & Kirim',
          true
        );
        return;
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      showToast(
        `${detail?.message || 'Aksi ditolak server.'} Data terbaru sedang ditarik ulang agar tampilan tetap selaras dengan Google Sheets.`,
        'error',
        `Data tidak tersimpan (${detail?.action || 'aksi'})`
      );
    };
    const handleStorageFull = (e: Event) => {
      const detail = (e as CustomEvent<OfflineStorageFullDetail>).detail;
      const droppedId = detail?.droppedPhotoCustomerId?.trim().toUpperCase();
      if (droppedId) {
        setMeterRecords(prev =>
          prev.map(m =>
            m.id.trim().toUpperCase() === droppedId
              ? { ...m, fotoMeter: undefined }
              : m
          )
        );
      }
      showToast(
        detail?.message || 'Penyimpanan browser penuh. Antrean data offline tidak dapat disimpan; segera hubungkan internet dan lakukan sinkronisasi.',
        'error',
        'Penyimpanan Perangkat Penuh'
      );
    };
    const handlePhotoWarning = (e: Event) => {
      const detail = (e as CustomEvent<OfflinePhotoWarningDetail>).detail;
      if (detail?.message) {
        showToast(detail.message, 'warning', 'Foto Belum Terunggah');
      }
    };
    window.addEventListener('offline-rejected', handleRejected);
    window.addEventListener('offline-storage-full', handleStorageFull);
    window.addEventListener('offline-photo-warning', handlePhotoWarning);
    return () => {
      window.removeEventListener('offline-rejected', handleRejected);
      window.removeEventListener('offline-storage-full', handleStorageFull);
      window.removeEventListener('offline-photo-warning', handlePhotoWarning);
    };
  }, [showToast]);

  useEffect(() => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!activeToken || !isValidGasWebAppUrl(activeUrl)) return;

    const BASE_POLL_MS = 20_000;
    const MAX_BACKOFF_MS = 300_000;
    let cancelled = false;
    let timerId: number | null = null;
    let consecutiveErrors = 0;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = (delayMs: number) => {
      clearTimer();
      if (cancelled || document.visibilityState !== 'visible') return;
      // PERF-007: tambahkan jitter acak (±15%) agar perangkat aktif tidak melakukan polling serentak.
      const jitteredDelay = Math.max(1000, Math.round(delayMs * (0.85 + Math.random() * 0.3)));
      timerId = window.setTimeout(() => {
        void runVersionCheck();
      }, jitteredDelay);
    };

    const runVersionCheck = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      if (hasPendingLocalRestoreRef.current) {
        if (!hasShownRestorePauseToastRef.current) {
          hasShownRestorePauseToastRef.current = true;
          showToast(
            'Sinkronisasi otomatis ditunda karena ada hasil restore backup lokal yang belum dikirim ke server. Buka menu Sinkronisasi untuk memilih Kirim ke Spreadsheet atau Tarik Data Server.',
            'warning',
            'Restore Lokal Menunggu Keputusan'
          );
        }
        scheduleNext(BASE_POLL_MS);
        return;
      }

      if (hasPendingOfflineActions() || hasInflightActions()) {
        pendingVersionPullRef.current = true;
        if (!hasInflightActions() && hasPendingOfflineActions()) {
          const flushedCount = await flushOfflineActions(activeUrl, activeToken);
          if (cancelled) return;
          if (flushedCount > 0) {
            showToast(
              `${flushedCount} data offline berhasil disinkronkan ke Google Sheets.`,
              'success',
              'Sinkronisasi Otomatis'
            );
            if (!hasPendingOfflineActions() && !hasInflightActions()) {
              await pullLatestDataRef.current({ force: true, silent: true });
            }
          }
        }
        scheduleNext(BASE_POLL_MS);
        return;
      }

      try {
        const { ok, status, data: d } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'getVersion', token: activeToken })
          },
          FETCH_TIMEOUT_MS.short,
          { requireOk: true }
        );
        if (cancelled) return;
        if (!ok) throw new Error(`HTTP ${status}`);
        if (d && d.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        if (!d || d.status !== 'success') {
          throw new Error((d && d.message) || 'Invalid version response');
        }

        consecutiveErrors = 0;
        if (d.apiVersion !== undefined) {
          updateBackendApiVersion(d.apiVersion);
        }

        const remoteVersion =
          typeof d.dataVersion === 'number' && Number.isFinite(d.dataVersion)
            ? d.dataVersion
            : null;
        const versionChanged =
          serverDataVersionRef.current === null ||
          (remoteVersion !== null && remoteVersion !== serverDataVersionRef.current);

        if (versionChanged || pendingVersionPullRef.current) {
          if (hasPendingLocalRestoreRef.current) {
            scheduleNext(BASE_POLL_MS);
            return;
          }
          if (!hasPendingOfflineActions() && !hasInflightActions()) {
            pendingVersionPullRef.current = false;
            await pullLatestDataRef.current({ force: true, silent: true });
          } else {
            pendingVersionPullRef.current = true;
          }
        }

        scheduleNext(BASE_POLL_MS);
      } catch {
        if (cancelled) return;
        consecutiveErrors = Math.min(consecutiveErrors + 1, 4);
        const backoffMs = Math.min(MAX_BACKOFF_MS, BASE_POLL_MS * Math.pow(2, consecutiveErrors));
        scheduleNext(backoffMs);
      }
    };

    void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
      scheduleNext(BASE_POLL_MS);
    });

    const handleOnline = () => {
      consecutiveErrors = 0;
      clearTimer();
      void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
        scheduleNext(BASE_POLL_MS);
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        consecutiveErrors = 0;
        clearTimer();
        if (hasPendingOfflineActions()) {
          void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
            scheduleNext(BASE_POLL_MS);
          });
        } else {
          void runVersionCheck();
        }
      } else {
        clearTimer();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      clearTimer();
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentUser?.token, syncConfig.webAppUrl, updateBackendApiVersion]);

  useEffect(() => {
    if (pendingSyncCount <= 0) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [pendingSyncCount]);

  const performSessionExit = useCallback(() => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (isValidGasWebAppUrl(activeUrl) && activeToken) {
      void fetchWithTimeout(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'logout', token: activeToken })
        },
        FETCH_TIMEOUT_MS.logout
      ).catch(() => {});
    }
    try {
      sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
      [
        STORAGE_KEY_CURRENT_USER,
        STORAGE_KEY_CUSTOMERS,
        STORAGE_KEY_METERS,
        STORAGE_KEY_TRANSACTIONS,
        STORAGE_KEY_PERIOD_REPORTS,
        STORAGE_KEY_CHECKPOINT,
        STORAGE_KEY_SETTINGS,
        STORAGE_KEY_REVISION_REQUESTS,
        'air_system_customers_v5',
        'air_system_meters_v5',
        'air_system_transactions_v5',
        'air_system_period_reports_v5',
        'air_system_checkpoint_v5'
      ].forEach(key => localStorage.removeItem(key));
    } catch {}
    setOfflineContext({ username: undefined });
    setPendingSyncCount(0);
    setDeadLetterCount(0);
    setUnownedQueueCount(getUnownedOfflineQueueCount());
    clearPrivatePhotoCache();
    serverDataVersionRef.current = null;
    pendingVersionPullRef.current = false;
    lastPullTimestampRef.current = 0;
    lastUsersFetchAtRef.current = 0;
    sessionMetaRef.current = null;
    latestSettingsOpRef.current = null;
    latestBulkCustomerOpRef.current = null;
    setHasAllHistoryLoaded(false);
    setHasOlderHistory(false);
    setCurrentUser(null);
    // AMS-10: pertahankan verifier login offline (STORAGE_KEY_USERS, batas 7 hari di LoginView)
    // saat sesi berakhir atau logout agar petugas di lapangan tetap bisa masuk saat offline.
    setCustomers(INITIAL_CUSTOMERS);
    setMeterRecords(INITIAL_METER_RECORDS);
    setTransactions(INITIAL_TRANSACTIONS);
    setRevisionRequests([]);
    setPeriodReports(INITIAL_PERIOD_REPORTS);
    setCheckpoint(null);
    setSettings(INITIAL_SETTINGS);
    setTargetCustomerId('');
    setLastConfirmedPayment(null);
    sessionEpochRef.current += 1;
    appliedSyncSeqRef.current += 1;
    setPendingLocalRestore(false);
    pendingBalanceDraftRef.current = null;
    latestMeterOpRef.current.clear();
    customerMeterVersionRef.current.clear();
    customerPaymentVersionRef.current.clear();
    inFlightPaymentsRef.current.clear();
    pendingOptimisticPaymentsRef.current.clear();
    pendingOrphanPhotoCleanupsRef.current.clear();
    rolledBackTxIdsRef.current.clear();
    setIsSubmittingPayment(false);
    setIsReceiptModalOpen(false); setIsRolloverModalOpen(false); setIsGuideModalOpen(false); setIsReconciliationModalOpen(false); setIsSyncModalOpen(false);
    setActiveTab('dashboard');
  }, [syncConfig.webAppUrl, currentUser?.token]);

  const handleLogout = useCallback(() => {
    const myPending = getPendingOfflineCountForCurrentUser();
    const myDead = getDeadLetterCountForCurrentUser();
    const inflight = hasInflightActions();
    if (myPending > 0 || myDead > 0 || inflight) {
      const details: string[] = [];
      if (myPending > 0) details.push(`${myPending} aksi offline milik akun Anda yang belum terkirim ke server`);
      if (myDead > 0) details.push(`${myDead} item antrean gagal (dead-letter) yang perlu ditinjau`);
      if (inflight) details.push('proses sinkronisasi yang sedang berjalan');
      requestConfirmRef.current(
        'Keluar dengan Data Offline Lokal',
        `Masih ada ${details.join(' serta ')}.\n\nPerhatian: logout normal TIDAK menghapus antrean offline, dead-letter, maupun foto meter lokal di profil browser ini agar data tidak hilang. Hindari memakai profil browser bersama.`,
        performSessionExit,
        'Ya, Keluar & Pertahankan Data Lokal',
        false
      );
      return;
    }
    performSessionExit();
  }, [performSessionExit]);

  useEffect(() => {
    const handleAuthExpired = () => {
      if (!currentUserRef.current) return;
      showToast('Sesi login Anda telah berakhir. Data antrean offline tetap aman di perangkat; silakan login kembali.', 'warning', 'Sesi Habis');
      performSessionExit();
    };
    window.addEventListener('auth-expired', handleAuthExpired);
    return () => window.removeEventListener('auth-expired', handleAuthExpired);
  }, [performSessionExit, showToast]);

  useEffect(() => {
    if (activeTab !== 'setting') return;
    if (currentUser?.role !== 'admin' || !currentUser?.token || !syncConfig.webAppUrl) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (Date.now() - lastUsersFetchAtRef.current < USERS_FETCH_COOLDOWN_MS) return;

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    if (!isValidGasWebAppUrl(activeUrl)) return;
    const activeToken = currentUser.token;
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    fetchJsonWithTimeout<any>(
      activeUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getUsers', token: activeToken })
      },
      FETCH_TIMEOUT_MS.short,
      { requireOk: true }
    )
      .then(({ ok, data: d }) => {
        if (!ok) return;
        if (
          !isSameActiveAsyncSession(
            sessionEpochBefore,
            actionUsername,
            sessionEpochRef.current,
            currentUserRef.current?.username
          )
        ) {
          return;
        }
        if (d && d.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        if (d && d.success && Array.isArray(d.users)) {
          lastUsersFetchAtRef.current = Date.now();
          setUsers(prev => mergeRemoteUsersList(prev, d.users));
        }
      })
      .catch(() => {});
  }, [currentUser?.role, currentUser?.token, syncConfig.webAppUrl, activeTab]);

  const handleRefreshUsers = async () => {
    if (!requireAdminAction('sinkronisasi daftar pengguna')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl)) { showToast('URL belum diatur atau tidak valid.', 'warning', 'URL Tidak Valid'); return; }
    if (!activeToken) { showToast('Sesi offline. Login ulang saat online.', 'warning', 'Butuh Token'); return; }
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    try {
      const { data } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'getUsers', token: activeToken })
        },
        FETCH_TIMEOUT_MS.short
      );
      if (
        !isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        )
      ) {
        return;
      }
      if (data && data.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }
      if (data && data.success && Array.isArray(data.users)) {
        lastUsersFetchAtRef.current = Date.now();
        setUsers(prev => mergeRemoteUsersList(prev, data.users));
        showToast(`Daftar pengguna (${data.users.length} akun) disinkronkan.`, 'success', 'Users Disinkronkan');
      } else { showToast((data && data.message) || 'Gagal mengambil user.', 'error', 'Gagal'); }
    } catch (err: any) {
      if (
        !isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        )
      ) {
        return;
      }
      showToast(err?.message || 'Gagal koneksi.', 'error', 'Koneksi Gagal');
    }
  };

  const handleAddUser = async (payload: { username: string; password: string; namaLengkap: string; role: UserRole; }): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('menambah pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const cleanUsername = payload.username.trim();
    const cleanNama = payload.namaLengkap.trim();
    const cleanRole = normalizeUserRole(payload.role);
    if (!cleanUsername || !payload.password || !cleanNama) return { success: false, message: 'Semua kolom wajib diisi.' };
    const pwCheck = validateNewPassword(payload.password, cleanUsername);
    if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    if (users.some(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) return { success: false, message: 'Username sudah dipakai.' };

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    let remoteAssignedId = '';

    if (isValidGasWebAppUrl(activeUrl) && activeToken) {
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'addUser', token: activeToken, username: cleanUsername, password: payload.password, namaLengkap: cleanNama, role: cleanRole })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal simpan ke server.' };
        if (resData.user?.id) remoteAssignedId = String(resData.user.id);
      } catch (err: any) { return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` }; }
    }

    const passwordHash = await hashPasswordLocal(payload.password);
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    const existingUserIds = new Set(users.map(u => String(u.id || '').trim().toUpperCase()));
    let nextUserNum = users.reduce((max, u) => { const m = String(u.id).match(/\d+/); const n = m ? parseInt(m[0], 10) : 0; return n > max ? n : max; }, 0) + 1;
    let fallbackId = `U${nextUserNum < 1000 ? String(nextUserNum).padStart(3, '0') : String(nextUserNum)}`;
    while (existingUserIds.has(fallbackId.toUpperCase())) {
      nextUserNum += 1;
      fallbackId = `U${nextUserNum < 1000 ? String(nextUserNum).padStart(3, '0') : String(nextUserNum)}`;
    }
    const newId = remoteAssignedId || fallbackId;

    setUsers(prev => [...prev, { id: newId, username: cleanUsername, role: cleanRole, namaLengkap: cleanNama, passwordHash, createdAt: new Date().toISOString().slice(0, 10) }]);
    return { success: true, message: `Pengguna "${cleanNama}" ditambahkan.` };
  };

  const handleUpdateUser = async (userId: string, newPassword: string, newRole: UserRole): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('mengubah pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) return { success: false, message: 'Tidak bisa ubah akun yang sedang login.' };

    const cleanRole = normalizeUserRole(newRole);
    const adminCount = users.filter(u => u.role === 'admin').length;
    if (targetUser.role === 'admin' && cleanRole !== 'admin' && adminCount <= 1) return { success: false, message: 'Harus ada minimal 1 admin.' };
    if (newPassword) {
      const pwCheck = validateNewPassword(newPassword, targetUser.username);
      if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    }

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    if (isValidGasWebAppUrl(activeUrl) && activeToken) {
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'updateUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username, newPassword: newPassword || '', role: cleanRole })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal update di server.' };
      } catch (err: any) { return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` }; }
    }

    const updatedHash = newPassword ? await hashPasswordLocal(newPassword) : targetUser.passwordHash;
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, role: cleanRole, passwordHash: updatedHash } : u));
    return { success: true, message: `User "${targetUser.namaLengkap}" diperbarui.` };
  };

  const handleDeleteUser = async (userId: string): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('menghapus pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    if (deletingUserIds.has(userId)) return { success: false, message: 'Sedang memproses penghapusan...' };

    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) return { success: false, message: 'Tidak bisa hapus akun yang sedang login.' };

    const adminCount = users.filter(u => u.role === 'admin').length;
    if (targetUser.role === 'admin' && adminCount <= 1) return { success: false, message: 'Tidak bisa hapus admin terakhir.' };

    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    setDeletingUserIds(prev => new Set(prev).add(userId));

    try {
      const activeUrl = (syncConfig.webAppUrl || '').trim();
      const activeToken = currentUser?.token || '';

      if (isValidGasWebAppUrl(activeUrl) && activeToken) {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'deleteUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }

        if (!resData || resData.success === false) {
          if (resData?.message && resData.message.includes('tidak ditemukan')) {
            setUsers(prev => prev.filter(u => u.id !== targetUser.id));
            return { success: true, message: 'Pengguna sudah tidak ada (mungkin sudah dihapus).' };
          }
          return { success: false, message: (resData && resData.message) || 'Gagal hapus di server.' };
        }
      }

      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      setUsers(prev => prev.filter(u => u.id !== targetUser.id));
      return { success: true, message: `User "${targetUser.namaLengkap}" dihapus.` };
    } catch (err: any) {
      return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` };
    } finally {
      setDeletingUserIds(prev => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const handleForceLogoutUser = async (userId: string): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('memaksa keluar pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) {
      return { success: false, message: 'Gunakan tombol Keluar untuk akun yang sedang aktif.' };
    }

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl) || !activeToken) {
      return { success: false, message: 'Perlu koneksi online dan URL Web App untuk logout paksa.' };
    }

    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    try {
      const { data: resData } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'forceLogoutUser',
            token: activeToken,
            userId: targetUser.id,
            id: targetUser.id,
            username: targetUser.username
          })
        },
        FETCH_TIMEOUT_MS.short
      );
      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      if (resData && resData.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
      }
      if (!resData || resData.success === false) {
        return { success: false, message: (resData && resData.message) || 'Gagal memutus sesi user.' };
      }

      setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, lastActive: 'Offline' } : u));
      return { success: true, message: resData.message || `Sesi "${targetUser.namaLengkap}" diputus.` };
    } catch (err: any) {
      return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` };
    }
  };

  const handleChangeOwnPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    if (!currentUser) return { success: false, message: 'Silakan login terlebih dahulu.' };
    if (!currentPassword || !newPassword) return { success: false, message: 'Password saat ini dan password baru wajib diisi.' };
    const pwCheck = validateNewPassword(newPassword, currentUser.username);
    if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    if (newPassword === currentPassword) return { success: false, message: 'Password baru harus berbeda dari password saat ini.' };

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser.token || '';
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );

    if (hasRemote) {
      if (!requireWritableBackend('mengganti password')) {
        return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
      }
      if (!activeToken || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return { success: false, message: 'Ganti password memerlukan koneksi online dan sesi aktif ke server.' };
      }
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'changeOwnPassword',
              token: activeToken,
              currentPassword,
              newPassword
            })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) {
          return { success: false, message: (resData && resData.message) || 'Gagal mengganti password.' };
        }
        if (resData.reloginRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: true, message: resData.message || 'Password berhasil diperbarui. Silakan login kembali.' };
        }
        if (typeof resData.token === 'string' && resData.token) {
          setCurrentUser(prev => (prev ? { ...prev, token: resData.token } : prev));
        }
      } catch (err: any) {
        return {
          success: false,
          message: err?.name === 'AbortError'
            ? 'Waktu tunggu habis saat mengganti password (15 detik).'
            : `Gagal koneksi: ${err?.message || 'periksa internet Anda.'}`
        };
      }
    } else {
      const localTarget = users.find(
        u => u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
      );
      if (!localTarget) return { success: false, message: 'Akun pengguna tidak ditemukan.' };
      const isMatch = await verifyLocalUserPassword(currentPassword, localTarget);
      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      if (!isMatch) return { success: false, message: 'Password saat ini salah.' };
    }

    const updatedHash = await hashPasswordLocal(newPassword);
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    const updatedOnlineTs = hasRemote ? new Date().toISOString() : undefined;
    setUsers(prev =>
      prev.map(u =>
        u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
          ? {
              ...u,
              passwordHash: updatedHash,
              lastOnlineLoginAt: updatedOnlineTs || u.lastOnlineLoginAt
            }
          : u
      )
    );
    return { success: true, message: 'Password berhasil diperbarui.' };
  };
  const handleUpdateSettings = async (newSettings: SystemSettings, alasan: string) => {
    if (!requireAdminAction('perubahan pengaturan sistem')) return;
    if (!requireWritableBackend('menyimpan pengaturan sistem')) return;
    const cleanAlasan = String(alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan perubahan pengaturan wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const prevSettings = settings;
    const oldTarif = prevSettings.tarifDefault;
    const normalizedSettings: SystemSettings = { ...newSettings, periodeAktif: formatPeriode(newSettings.periodeAktif) || newSettings.periodeAktif };
    const tarifChanged = normalizedSettings.tarifDefault !== oldTarif;
    const unrecordedTarifSnapshots = new Map<string, UnrecordedTariffSnapshot>();
    if (tarifChanged) {
      getBalanceDraft().meterRecords.forEach(m => {
        if (!m.isRecorded) {
          unrecordedTarifSnapshots.set(String(m.id || '').trim().toUpperCase(), {
            tarif: m.tarif,
            biayaAir: m.biayaAir,
            totalTagihan: m.totalTagihan,
            sisaTagihan: m.sisaTagihan,
            status: m.status
          });
        }
      });
    }
    const opId = `set-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    latestSettingsOpRef.current = opId;

    setSettings(normalizedSettings);
    if (tarifChanged) handleUpdateTarif(normalizedSettings.tarifDefault);

    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'updateSettings',
      settings: normalizedSettings,
      alasan: cleanAlasan
    });
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      const rollbackStatus = resolveTargetedRollbackStatus({
        isSameSession: sameSession,
        applySeqBefore,
        currentApplySeq: appliedSyncSeqRef.current,
        expectedOpId: opId,
        currentOpId: latestSettingsOpRef.current ?? undefined
      });
      if (rollbackStatus === 'ok') {
        setSettings(prevSettings);
        if (tarifChanged) {
          setMeterRecords(prev => restoreUnrecordedTariffSnapshots(prev, normalizedSettings.tarifDefault, unrecordedTarifSnapshots));
        }
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pengaturan Disimpan',
      syncedMessage: `Periode: ${normalizedSettings.periodeAktif}`,
      queuedMessage: `Periode: ${normalizedSettings.periodeAktif} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  useEffect(() => {
    if (currentUser && currentUser.role !== 'admin') {
      if (activeTab === 'apps_script' || activeTab === 'riwayat' || activeTab === 'audit_log') setActiveTab('dashboard');
      if (currentUser.role === 'pencatat' && activeTab === 'pembayaran') setActiveTab('dashboard');
    }
  }, [currentUser, activeTab]);

  const isAuthenticated = Boolean(currentUser);
  const authenticatedRole = currentUser?.role;
  useEffect(() => {
    if (!isAuthenticated || !authenticatedRole) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    let cancelled = false;
    const prefetchViews = () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined') {
        if (!navigator.onLine) return;
        const conn = (navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string };
        }).connection;
        if (
          conn?.saveData ||
          conn?.effectiveType === '2g' ||
          conn?.effectiveType === 'slow-2g' ||
          conn?.effectiveType === '3g'
        ) {
          return;
        }
      }
      const loaders: Array<() => Promise<unknown>> = [
        () => import('./components/views/DataPelangganView'),
        () => import('./components/views/InputMeterView'),
        () => import('./components/views/LaporanView'),
        () => import('./components/views/SettingView')
      ];
      if (authenticatedRole !== 'pencatat') {
        loaders.push(() => import('./components/views/PembayaranView'));
      }
      if (authenticatedRole === 'admin') {
        loaders.push(
          () => import('./components/views/RiwayatPembayaranView'),
          () => import('./components/views/AuditLogView'),
          () => import('./components/views/AppsScriptHubView')
        );
      }
      loaders.forEach(load => {
        void load().catch(() => {});
      });
    };

    let idleId: number | undefined;
    let fallbackTimerId: number | undefined;
    let triggered = false;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const interactionEvents: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'keydown'];
    const detachListeners = () => {
      interactionEvents.forEach(evt => {
        window.removeEventListener(evt, handleFirstInteraction);
      });
    };
    const handleFirstInteraction = () => {
      if (triggered || cancelled) return;
      triggered = true;
      detachListeners();
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(prefetchViews, { timeout: 2000 });
      } else {
        fallbackTimerId = window.setTimeout(prefetchViews, 200);
      }
    };
    interactionEvents.forEach(evt => {
      window.addEventListener(evt, handleFirstInteraction, { once: true, passive: true });
    });
    return () => {
      cancelled = true;
      detachListeners();
      if (fallbackTimerId !== undefined) {
        window.clearTimeout(fallbackTimerId);
      }
      if (idleId !== undefined) {
        win.cancelIdleCallback?.(idleId);
      }
    };
  }, [isAuthenticated, authenticatedRole]);

  useEffect(() => {
    try {
      [
        'air_system_customers_v5',
        'air_system_meters_v5',
        'air_system_transactions_v5',
        'air_system_period_reports_v5',
        'air_system_checkpoint_v5'
      ].forEach(key => localStorage.removeItem(key));
    } catch {}
  }, []);

  useEffect(() => {
    try {
      if (currentUser) {
        const metaMatches = Boolean(
          sessionMetaRef.current &&
          sessionMetaRef.current.username === currentUser.username.trim().toLowerCase() &&
          sessionMetaRef.current.token === (currentUser.token || '')
        );
        const persisted = persistSessionEnvelopeForUser(
          localStorage.getItem(STORAGE_KEY_CURRENT_USER),
          currentUser,
          Date.now(),
          metaMatches ? sessionMetaRef.current ?? undefined : undefined
        );
        if (persisted.expired) {
          sessionMetaRef.current = null;
          localStorage.removeItem(STORAGE_KEY_CURRENT_USER);
          sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        sessionMetaRef.current = {
          username: currentUser.username.trim().toLowerCase(),
          token: currentUser.token || '',
          savedAt: persisted.savedAt,
          expiresAt: persisted.expiresAt
        };
        safeSetLocalStorage(STORAGE_KEY_CURRENT_USER, persisted.serialized);
        sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
      } else {
        sessionMetaRef.current = null;
        localStorage.removeItem(STORAGE_KEY_CURRENT_USER);
        sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
      }
    } catch {}
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_USERS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_USERS, JSON.stringify(users))) {
        notifyStorageQuotaFailure('data pengguna');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [users, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_SETTINGS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_SETTINGS, JSON.stringify(settings))) {
        notifyStorageQuotaFailure('pengaturan');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [settings, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_CUSTOMERS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_CUSTOMERS, JSON.stringify(customers))) {
        notifyStorageQuotaFailure('data pelanggan');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [customers, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_METERS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_METERS, JSON.stringify(meterRecords))) {
        const strippedInlineOnly = meterRecords.map(m =>
          typeof m.fotoMeter === 'string' && m.fotoMeter.startsWith('data:image/')
            ? { ...m, fotoMeter: undefined }
            : m
        );
        if (safeSetLocalStorage(STORAGE_KEY_METERS, JSON.stringify(strippedInlineOnly))) {
          showToast('Memori browser penuh. Foto inline sementara dibersihkan dari cache lokal—foto offline di penyimpanan perangkat dan angka meter tetap aman.', 'warning', 'Penyimpanan Penuh');
        } else {
          showToast('Memori browser penuh. Data meter terbaru tidak dapat dicache lokal; segera lakukan sinkronisasi ke Google Sheets.', 'warning', 'Penyimpanan Penuh');
        }
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [meterRecords, showToast, currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_TRANSACTIONS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_TRANSACTIONS, JSON.stringify(transactions))) {
        notifyStorageQuotaFailure('riwayat transaksi');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [transactions, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_REVISION_REQUESTS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_REVISION_REQUESTS, JSON.stringify(revisionRequests))) {
        notifyStorageQuotaFailure('pengajuan revisi');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [revisionRequests, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_SYNC)) return;
    if (!safeSetLocalStorage(STORAGE_KEY_SYNC, JSON.stringify(syncConfig))) {
      notifyStorageQuotaFailure('konfigurasi sinkronisasi');
    }
  }, [syncConfig, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_PERIOD_REPORTS)) return;
    const timerId = window.setTimeout(() => {
      if (!safeSetLocalStorage(STORAGE_KEY_PERIOD_REPORTS, JSON.stringify(periodReports))) {
        notifyStorageQuotaFailure('arsip laporan');
      }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [periodReports, currentUser, notifyStorageQuotaFailure]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_CHECKPOINT)) return;
    const timerId = window.setTimeout(() => {
      if (checkpoint) {
        if (!safeSetLocalStorage(STORAGE_KEY_CHECKPOINT, JSON.stringify(checkpoint))) {
          notifyStorageQuotaFailure('checkpoint cadangan');
        }
      } else { try { localStorage.removeItem(STORAGE_KEY_CHECKPOINT); } catch {} }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [checkpoint, currentUser, notifyStorageQuotaFailure]);

  useEffect(() => {
    const handleStorageSync = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || !event.key) return;
      try {
        if (event.key === 'air_system_offline_queue_v1') {
          setPendingSyncCount(getPendingOfflineCountForCurrentUser());
          setUnownedQueueCount(getUnownedOfflineQueueCount());
          return;
        }
        if (event.key === 'air_system_offline_dead_v1') {
          setDeadLetterCount(getDeadLetterCountForCurrentUser());
          return;
        }
        if (
          (event.key === STORAGE_KEY_CUSTOMERS || event.key === STORAGE_KEY_CURRENT_USER) &&
          event.newValue === null
        ) {
          if (currentUserRef.current) {
            showToast('Sesi Anda telah keluar dari tab browser lain.', 'info', 'Logout Antar-Tab');
          }
          setOfflineContext({ username: undefined });
          setPendingSyncCount(0);
          setDeadLetterCount(0);
          setUnownedQueueCount(getUnownedOfflineQueueCount());
          clearPrivatePhotoCache();
          lastUsersFetchAtRef.current = 0;
          sessionMetaRef.current = null;
          pendingOrphanPhotoCleanupsRef.current.clear();
          try {
            localStorage.removeItem(STORAGE_KEY_CURRENT_USER);
            sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
          } catch {}
          setCurrentUser(null);
          setUsers([]);
          setCustomers(INITIAL_CUSTOMERS);
          setMeterRecords(INITIAL_METER_RECORDS);
          setTransactions(INITIAL_TRANSACTIONS);
          setRevisionRequests([]);
          setPeriodReports(INITIAL_PERIOD_REPORTS);
          setCheckpoint(null);
          setSettings(INITIAL_SETTINGS);
          setTargetCustomerId('');
          setLastConfirmedPayment(null);
          sessionEpochRef.current += 1;
          appliedSyncSeqRef.current += 1;
          setPendingLocalRestore(false);
          latestMeterOpRef.current.clear();
          customerMeterVersionRef.current.clear();
          customerPaymentVersionRef.current.clear();
          inFlightPaymentsRef.current.clear();
          pendingOptimisticPaymentsRef.current.clear();
          rolledBackTxIdsRef.current.clear();
          pendingBalanceDraftRef.current = null;
          setIsSubmittingPayment(false);
          setActiveTab('dashboard');
          return;
        }
        if (event.newValue === null) return;
        if (event.key === STORAGE_KEY_CURRENT_USER) {
          const parsedSession = parsePersistedSession(event.newValue, Date.now());
          if (!parsedSession) return;
          if (parsedSession.expired) {
            if (currentUserRef.current) {
              showToast('Sesi Anda telah berakhir di tab browser lain.', 'info', 'Sesi Berakhir');
            }
            setOfflineContext({ username: undefined });
            setPendingSyncCount(0);
            setDeadLetterCount(0);
            setUnownedQueueCount(getUnownedOfflineQueueCount());
            clearPrivatePhotoCache();
            lastUsersFetchAtRef.current = 0;
            sessionMetaRef.current = null;
            pendingOrphanPhotoCleanupsRef.current.clear();
            sessionEpochRef.current += 1;
            appliedSyncSeqRef.current += 1;
            setCurrentUser(null);
            setUsers([]);
            setActiveTab('dashboard');
            return;
          }
          const prevUser = currentUserRef.current;
          const nextUsername = parsedSession.user.username.trim().toLowerCase();
          const prevUsername = (prevUser?.username || '').trim().toLowerCase();
          const prevToken = String(prevUser?.token || '');
          const nextToken = String(parsedSession.user.token || '');
          sessionMetaRef.current = {
            username: parsedSession.user.username,
            token: nextToken,
            savedAt: parsedSession.savedAt ?? Date.now(),
            expiresAt: parsedSession.expiresAt ?? (Date.now() + PERSISTED_SESSION_TTL_MS)
          };
          // AUTH-002: perubahan token pada username yang sama tetap dianggap pergantian sesi agar callback async lama tidak diterapkan.
          if (prevUsername && prevUsername === nextUsername && prevToken === nextToken) {
            setCurrentUser(parsedSession.user);
            return;
          }
          // Pergantian akun atau login dari tab lain: reset state yang terikat akun lama.
          sessionEpochRef.current += 1;
          appliedSyncSeqRef.current += 1;
          lastUsersFetchAtRef.current = 0;
          clearPrivatePhotoCache();
          pendingOrphanPhotoCleanupsRef.current.clear();
          latestMeterOpRef.current.clear();
          customerMeterVersionRef.current.clear();
          customerPaymentVersionRef.current.clear();
          inFlightPaymentsRef.current.clear();
          pendingOptimisticPaymentsRef.current.clear();
          rolledBackTxIdsRef.current.clear();
          pendingBalanceDraftRef.current = null;
          setIsSubmittingPayment(false);
          setOfflineContext({ username: parsedSession.user.username });
          setPendingSyncCount(getPendingOfflineCountForCurrentUser());
          setDeadLetterCount(getDeadLetterCountForCurrentUser());
          setUnownedQueueCount(getUnownedOfflineQueueCount());
          setCurrentUser(parsedSession.user);
          setTargetCustomerId('');
          setLastConfirmedPayment(null);
          setActiveTab('dashboard');
          if (prevUsername) {
            showToast(`Sesi beralih ke akun "${parsedSession.user.namaLengkap}" dari tab browser lain.`, 'info', 'Akun Sesi Berubah');
          }
          return;
        }
        const parsed = JSON.parse(event.newValue);
        switch (event.key) {
          case STORAGE_KEY_SETTINGS:
            if (parsed && typeof parsed === 'object') {
              storageSyncedKeysRef.current.add(event.key);
              setSettings({
                ...INITIAL_SETTINGS,
                ...parsed,
                periodeAktif: formatPeriode(parsed.periodeAktif) || INITIAL_SETTINGS.periodeAktif
              });
            }
            break;
          case STORAGE_KEY_CUSTOMERS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              appliedSyncSeqRef.current += 1;
              pendingOptimisticPaymentsRef.current.clear();
              pendingBalanceDraftRef.current = null;
              setCustomers(parsed);
            }
            break;
          case STORAGE_KEY_METERS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              appliedSyncSeqRef.current += 1;
              pendingOptimisticPaymentsRef.current.clear();
              pendingBalanceDraftRef.current = null;
              setMeterRecords(parsed);
            }
            break;
          case STORAGE_KEY_TRANSACTIONS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              appliedSyncSeqRef.current += 1;
              pendingOptimisticPaymentsRef.current.clear();
              pendingBalanceDraftRef.current = null;
              setTransactions(parsed);
            }
            break;
          case STORAGE_KEY_REVISION_REQUESTS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              setRevisionRequests(parsed);
            }
            break;
          case STORAGE_KEY_PERIOD_REPORTS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              setPeriodReports(parsed);
            }
            break;
          case STORAGE_KEY_USERS:
            if (Array.isArray(parsed)) {
              storageSyncedKeysRef.current.add(event.key);
              setUsers(parsed);
            }
            break;
          case STORAGE_KEY_SYNC:
            if (parsed && typeof parsed === 'object') {
              storageSyncedKeysRef.current.add(event.key);
              setSyncConfig(parsed);
            }
            break;
          case STORAGE_KEY_CHECKPOINT:
            storageSyncedKeysRef.current.add(event.key);
            setCheckpoint(parsed && typeof parsed === 'object' ? parsed : null);
            break;
          default:
            break;
        }
      } catch {
        // Ignore malformed cross-tab storage payloads
      }
    };
    window.addEventListener('storage', handleStorageSync);
    return () => window.removeEventListener('storage', handleStorageSync);
  }, [showToast]);

  const handleAddCustomer = async (newCustomer: Customer) => {
    if (!requireAdminAction('penambahan pelanggan')) return;
    if (!requireWritableBackend('menambah pelanggan')) return;
    const targetUpper = String(newCustomer.id || '').trim().toUpperCase();
    const applySeqBefore = appliedSyncSeqRef.current;
    const workingDraft = getBalanceDraft();
    const existedCustomer = workingDraft.customers.some(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const existedMeter = workingDraft.meterRecords.some(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const newMeterRecord: MeterRecord = {
      id: newCustomer.id, nama: newCustomer.nama, meterLalu: newCustomer.meterAwal, meterKini: newCustomer.meterAwal, pemakaian: 0,
      tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: newCustomer.tunggakan, totalTagihan: newCustomer.tunggakan,
      status: newCustomer.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT', terbayar: 0, sisaTagihan: newCustomer.tunggakan, tanggalInput: formatTanggal(new Date())
    };
    const opId = `add-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    latestMeterOpRef.current.set(targetUpper, opId);
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    if (pendingBalanceDraftRef.current) {
      pendingBalanceDraftRef.current = {
        ...pendingBalanceDraftRef.current,
        customers: [...pendingBalanceDraftRef.current.customers, newCustomer],
        meterRecords: [...pendingBalanceDraftRef.current.meterRecords, newMeterRecord]
      };
    }
    setCustomers(prev => [...prev, newCustomer]);
    setMeterRecords(prev => [...prev, newMeterRecord]);

    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'addCustomer',
      id: newCustomer.id,
      nama: newCustomer.nama,
      meterAwal: newCustomer.meterAwal,
      tunggakan: newCustomer.tunggakan,
      status: newCustomer.status
    });
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      const rollbackStatus = resolveTargetedRollbackStatus({
        isSameSession: sameSession,
        applySeqBefore,
        currentApplySeq: appliedSyncSeqRef.current,
        expectedOpId: opId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        latestMeterOpRef.current.delete(targetUpper);
        const addedIdSet = new Set([targetUpper]);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: existedCustomer
              ? pendingBalanceDraftRef.current.customers
              : removeAddedRecordsById(pendingBalanceDraftRef.current.customers, addedIdSet),
            meterRecords: existedMeter
              ? pendingBalanceDraftRef.current.meterRecords
              : removeAddedRecordsById(pendingBalanceDraftRef.current.meterRecords, addedIdSet, m => Boolean(m.isRecorded))
          };
        }
        if (!existedCustomer) {
          setCustomers(prev => removeAddedRecordsById(prev, addedIdSet));
        }
        if (!existedMeter) {
          setMeterRecords(prev => removeAddedRecordsById(prev, addedIdSet, m => Boolean(m.isRecorded)));
        }
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Ditambahkan',
      syncedMessage: `${newCustomer.id} - ${newCustomer.nama}`,
      queuedMessage: `${newCustomer.id} - ${newCustomer.nama} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleBulkAddCustomers = async (newCustomers: Customer[], replaceAll = false, confirmPhrase = '') => {
    if (!requireAdminAction('impor pelanggan massal')) return;
    if (!requireWritableBackend('mengimpor pelanggan massal')) return;
    const cleanConfirmPhrase = String(confirmPhrase || '').trim();
    if (replaceAll && cleanConfirmPhrase !== 'GANTI DATA MASTER') {
      showToast('Ketik frasa persis GANTI DATA MASTER untuk menggantikan seluruh data pelanggan.', 'error', 'Konfirmasi Diperlukan');
      return;
    }
    if (replaceAll && (inFlightPaymentsRef.current.size > 0 || pendingOptimisticPaymentsRef.current.size > 0)) {
      showToast('Masih ada transaksi pembayaran yang sedang diproses. Tunggu selesai sebelum mengganti seluruh data master.', 'error', 'Transaksi Sedang Berjalan');
      return;
    }
    const todayFormatted = formatTanggal(new Date());
    const workingDraft = getBalanceDraft();
    const existingCustomerIds = new Set(
      replaceAll ? [] : workingDraft.customers.map(c => String(c.id || '').trim().toUpperCase()).filter(Boolean)
    );
    const seenIncomingIds = new Set<string>();
    const uniqueIncoming: Customer[] = [];
    let skippedCount = 0;

    for (const raw of newCustomers) {
      const cleanId = String(raw.id || '').trim();
      const normalizedId = cleanId.toUpperCase();
      if (!normalizedId || seenIncomingIds.has(normalizedId) || existingCustomerIds.has(normalizedId)) {
        skippedCount += 1;
        continue;
      }
      seenIncomingIds.add(normalizedId);
      const cleanTunggakan = Math.max(0, Number(raw.tunggakan) || 0);
      uniqueIncoming.push({
        ...raw,
        id: cleanId,
        nama: String(raw.nama || '').trim() || cleanId,
        meterAwal: Math.max(0, Number(raw.meterAwal) || 0),
        tunggakan: cleanTunggakan,
        status: cleanTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS'
      });
    }

    if (uniqueIncoming.length === 0) {
      showToast(
        skippedCount > 0
          ? `Semua ${skippedCount} data dilewati karena ID pelanggan sudah terdaftar atau tidak valid.`
          : 'Tidak ada data pelanggan baru untuk diimpor.',
        'warning',
        'Tidak Ada Data Baru'
      );
      return;
    }

    const existingMeterIds = new Set(
      replaceAll ? [] : workingDraft.meterRecords.map(m => String(m.id || '').trim().toUpperCase()).filter(Boolean)
    );
    const newMeters: MeterRecord[] = uniqueIncoming
      .filter(c => !existingMeterIds.has(c.id.toUpperCase()))
      .map(c => ({
        id: c.id, nama: c.nama, meterLalu: c.meterAwal, meterKini: c.meterAwal, pemakaian: 0,
        tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: c.tunggakan, totalTagihan: c.tunggakan,
        status: (c.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status'], terbayar: 0, sisaTagihan: c.tunggakan, tanggalInput: todayFormatted
      }));

    const prevCustomers = workingDraft.customers;
    const prevMeters = workingDraft.meterRecords;
    const draftWasPresent = pendingBalanceDraftRef.current !== null;
    const prevDraftSnapshot = pendingBalanceDraftRef.current;
    const mutationSigBefore = captureBalanceMutationSignature(
      customerMeterVersionRef.current,
      customerPaymentVersionRef.current,
      latestMeterOpRef.current
    );
    const addedCustomerIds = new Set(uniqueIncoming.map(c => c.id.toUpperCase()));
    const addedMeterIds = new Set(newMeters.map(m => m.id.toUpperCase()));
    const bulkOpId = `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    latestBulkCustomerOpRef.current = bulkOpId;

    let nextCustomers: Customer[];
    let nextMeters: MeterRecord[];
    if (replaceAll) {
      nextCustomers = uniqueIncoming;
      nextMeters = newMeters;
    } else {
      const mergedDraft = mergeBulkAppendIntoDraft(
        workingDraft,
        uniqueIncoming,
        newMeters
      );
      pendingBalanceDraftRef.current = mergedDraft;
      nextCustomers = mergedDraft.customers;
      nextMeters = mergedDraft.meterRecords;
    }
    setCustomers(nextCustomers);
    setMeterRecords(nextMeters);

    const versionField = serverDataVersionRef.current !== null
      ? { expectedDataVersion: serverDataVersionRef.current }
      : {};
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const bulkPayload = replaceAll
      ? {
          action: 'syncAllData',
          mode: 'replace-master',
          confirmPhrase: cleanConfirmPhrase,
          ...versionField,
          customers: nextCustomers,
          meterRecords: nextMeters,
          transactions: workingDraft.transactions,
          settings
        }
      : {
          action: 'syncAllData',
          mode: 'append-missing',
          ...versionField,
          customers: uniqueIncoming,
          meterRecords: newMeters
        };
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, bulkPayload);
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      if (replaceAll) {
        const draftUnchanged = draftWasPresent
          ? (pendingBalanceDraftRef.current === prevDraftSnapshot || pendingBalanceDraftRef.current === null)
          : pendingBalanceDraftRef.current === null;
        const replaceRollbackStatus = evaluateReplaceMasterRollbackAllowed({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: bulkOpId,
          currentOpId: latestBulkCustomerOpRef.current ?? undefined,
          mutationSigBefore,
          currentMutationSig: captureBalanceMutationSignature(
            customerMeterVersionRef.current,
            customerPaymentVersionRef.current,
            latestMeterOpRef.current
          ),
          inFlightPaymentCount: inFlightPaymentsRef.current.size,
          pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
          draftUnchanged
        });
        if (replaceRollbackStatus === 'ok') {
          if (draftWasPresent) {
            pendingBalanceDraftRef.current = prevDraftSnapshot;
          }
          setCustomers(prevCustomers);
          setMeterRecords(prevMeters);
        } else if (
          canSafePullAfterSkippedRollback({
            sameSession,
            hasPendingOffline: hasPendingOfflineActions(),
            hasInflight: hasInflightActions(),
            inFlightPaymentCount: inFlightPaymentsRef.current.size,
            pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
            rollbackStatus: replaceRollbackStatus
          })
        ) {
          void pullLatestDataRef.current({ force: true, silent: true });
        }
      } else {
        const rollbackStatus = resolveTargetedRollbackStatus({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: bulkOpId,
          currentOpId: latestBulkCustomerOpRef.current ?? undefined
        });
        if (rollbackStatus === 'ok') {
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              ...pendingBalanceDraftRef.current,
              customers: removeAddedRecordsById(pendingBalanceDraftRef.current.customers, addedCustomerIds),
              meterRecords: removeAddedRecordsById(pendingBalanceDraftRef.current.meterRecords, addedMeterIds, m => Boolean(m.isRecorded))
            };
          }
          setCustomers(prev => removeAddedRecordsById(prev, addedCustomerIds));
          setMeterRecords(prev => removeAddedRecordsById(prev, addedMeterIds, m => Boolean(m.isRecorded)));
        } else if (
          canSafePullAfterSkippedRollback({
            sameSession,
            hasPendingOffline: hasPendingOfflineActions(),
            hasInflight: hasInflightActions(),
            inFlightPaymentCount: inFlightPaymentsRef.current.size,
            pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
            rollbackStatus
          })
        ) {
          void pullLatestDataRef.current({ force: true, silent: true });
        }
      }
    }
    const skipNote = skippedCount > 0 ? ` (${skippedCount} duplikat/tidak valid dilewati)` : '';
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Impor Pelanggan Berhasil',
      syncedMessage: `${uniqueIncoming.length} pelanggan berhasil diproses${skipNote}`,
      queuedMessage: `${uniqueIncoming.length} pelanggan disimpan di antrean offline menunggu sinkronisasi${skipNote}`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleUpdateCustomer = async (updated: Customer, alasan: string) => {
    if (!requireAdminAction('perubahan data pelanggan')) return;
    if (!requireWritableBackend('mengubah data pelanggan')) return;
    const cleanAlasan = String(alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan perubahan data pelanggan wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const targetUpper = String(updated.id || '').trim().toUpperCase();
    const workingDraft = getBalanceDraft();
    const existingCustomer = workingDraft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const existingMeter = workingDraft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const hasRecordedMeter = Boolean(existingMeter?.isRecorded);
    const cleanMeterAwal = Math.max(0, Number(updated.meterAwal) || 0);
    if (hasRecordedMeter) {
      const currentMeterAwal = Number(existingCustomer?.meterAwal ?? existingMeter?.meterLalu) || 0;
      if (cleanMeterAwal !== currentMeterAwal) {
        showToast(
          'Meter awal tidak dapat diubah melalui Edit Pelanggan karena catatan meter periode aktif sudah terisi. Gunakan menu Revisi Meter (Koreksi Meter Lalu).',
          'error',
          'Meter Awal Terkunci'
        );
        return;
      }
    }
    const cleanTunggakan = Math.max(0, Number(updated.tunggakan) || 0);
    const previousSaldo = existingCustomer
      ? (Number(existingCustomer.tunggakan) || 0)
      : (existingMeter && existingMeter.sisaTagihan !== undefined ? (Number(existingMeter.sisaTagihan) || 0) : 0);
    const deltaSaldo = cleanTunggakan - previousSaldo;
    if (hasRecordedMeter) {
      const oldTunggakanLalu = Number(existingMeter?.tunggakanLalu) || 0;
      if (oldTunggakanLalu + deltaSaldo < 0) {
        showToast(
          `Pengurangan tunggakan (${formatRupiah(Math.abs(deltaSaldo))}) melebihi tunggakan lalu yang tercatat (${formatRupiah(oldTunggakanLalu)}). Gunakan menu Pembayaran untuk mencatat pelunasan.`,
          'error',
          'Penyesuaian Ditolak'
        );
        return;
      }
    }
    const normalizedCustomer: Customer = {
      ...updated,
      meterAwal: cleanMeterAwal,
      tunggakan: cleanTunggakan,
      status: cleanTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'
    };
    const nextMetersDraft = workingDraft.meterRecords.map(m => {
      if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
      if (hasRecordedMeter) {
        const nextTunggakanLalu = Math.max(0, (Number(m.tunggakanLalu) || 0) + deltaSaldo);
        const totalTagihan = (Number(m.biayaAir) || 0) + nextTunggakanLalu;
        const terbayar = Number(m.terbayar) || 0;
        const sisaTagihan = Math.max(0, totalTagihan - terbayar);
        return {
          ...m,
          nama: normalizedCustomer.nama,
          tunggakanLalu: nextTunggakanLalu,
          totalTagihan,
          sisaTagihan,
          status: (sisaTagihan > 0 ? 'BELUM LUNAS' : 'LUNAS') as MeterRecord['status']
        };
      }
      const totalTagihan = (Number(m.biayaAir) || 0) + cleanTunggakan;
      const terbayar = Number(m.terbayar) || 0;
      const sisaTagihan = Math.max(0, totalTagihan - terbayar);
      return {
        ...m,
        nama: normalizedCustomer.nama,
        meterLalu: normalizedCustomer.meterAwal,
        meterKini: normalizedCustomer.meterAwal,
        tunggakanLalu: cleanTunggakan,
        totalTagihan,
        sisaTagihan,
        status: (sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status']
      };
    });
    const nextCustomersDraft = workingDraft.customers.map(c =>
      String(c.id || '').trim().toUpperCase() === targetUpper ? normalizedCustomer : c
    );
    const opId = `cust-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    pendingBalanceDraftRef.current = {
      customers: nextCustomersDraft,
      meterRecords: nextMetersDraft,
      transactions: workingDraft.transactions
    };
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, opId);

    setCustomers(prev => prev.map(c => String(c.id || '').trim().toUpperCase() === targetUpper ? normalizedCustomer : c));
    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetUpper) {
        if (hasRecordedMeter) {
          const nextTunggakanLalu = Math.max(0, (Number(m.tunggakanLalu) || 0) + deltaSaldo);
          const totalTagihan = (Number(m.biayaAir) || 0) + nextTunggakanLalu;
          const terbayar = Number(m.terbayar) || 0;
          const sisaTagihan = Math.max(0, totalTagihan - terbayar);
          return {
            ...m,
            nama: normalizedCustomer.nama,
            tunggakanLalu: nextTunggakanLalu,
            totalTagihan,
            sisaTagihan,
            status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'LUNAS'
          };
        }
        const totalTagihan = (Number(m.biayaAir) || 0) + cleanTunggakan;
        const terbayar = Number(m.terbayar) || 0;
        const sisaTagihan = Math.max(0, totalTagihan - terbayar);
        return {
          ...m,
          nama: normalizedCustomer.nama,
          meterLalu: normalizedCustomer.meterAwal,
          meterKini: normalizedCustomer.meterAwal,
          tunggakanLalu: cleanTunggakan,
          totalTagihan,
          sisaTagihan,
          status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT'
        };
      }
      return m;
    }));
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const prevMeterAwal = existingCustomer ? Number(existingCustomer.meterAwal) || 0 : undefined;
    const prevTunggakan = existingCustomer ? Number(existingCustomer.tunggakan) || 0 : undefined;
    const customerPayload: Record<string, any> = {
      action: 'updateCustomer',
      id: normalizedCustomer.id,
      nama: normalizedCustomer.nama,
      status: normalizedCustomer.status,
      alasan: cleanAlasan,
      ...(serverDataVersionRef.current !== null ? { expectedDataVersion: serverDataVersionRef.current } : {})
    };
    // AMS-02: kirim meterAwal/tunggakan beserta nilai sebelumnya agar perubahan tak sengaja tidak menimpa pembayaran terbaru di server.
    if (prevMeterAwal !== undefined) {
      customerPayload.prevMeterAwal = prevMeterAwal;
      if (normalizedCustomer.meterAwal !== prevMeterAwal) {
        customerPayload.meterAwal = normalizedCustomer.meterAwal;
      }
    } else {
      customerPayload.meterAwal = normalizedCustomer.meterAwal;
    }
    if (prevTunggakan !== undefined) {
      customerPayload.prevTunggakan = prevTunggakan;
      if (normalizedCustomer.tunggakan !== prevTunggakan) {
        customerPayload.tunggakan = normalizedCustomer.tunggakan;
      }
    } else {
      customerPayload.tunggakan = normalizedCustomer.tunggakan;
    }
    const result = await sendOrQueueActionWithResult(
      syncConfig.webAppUrl,
      currentUser?.token,
      customerPayload,
      { allowQueue: false }
    );
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      const rollbackStatus = resolveTargetedRollbackStatus({
        isSameSession: sameSession,
        applySeqBefore,
        currentApplySeq: appliedSyncSeqRef.current,
        expectedOpId: opId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        bumpCustomerMeterVersion(targetUpper);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, existingCustomer),
            meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, existingMeter)
          };
        }
        setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, existingCustomer));
        setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, existingMeter));
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Diperbarui',
      syncedMessage: `${normalizedCustomer.id} - ${normalizedCustomer.nama}`,
      queuedMessage: `${normalizedCustomer.id} - ${normalizedCustomer.nama} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleDeleteCustomer = async (id: string, options?: { force?: boolean; alasan?: string }) => {
    if (!requireAdminAction('penghapusan pelanggan')) return;
    if (!requireWritableBackend('menghapus pelanggan')) return;
    const targetUpper = id.trim().toUpperCase();
    const target = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const activePeriod = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
    const hasDebt = Boolean(target && (Number(target.tunggakan) || 0) > 0);
    const hasRecordedMeter = meterRecords.some(m => m.id.trim().toUpperCase() === targetUpper && m.isRecorded);
    const hasActiveTx = filterTransactionsByPeriod(transactions, activePeriod).some(
      t => t.idPelanggan.trim().toUpperCase() === targetUpper && !t.isCancelled && !isRevisionLogMethod(t.metode)
    );
    const cleanAlasan = String(options?.alasan || '').trim();
    const isForce = options?.force === true;
    if ((hasDebt || hasRecordedMeter || hasActiveTx) && (!isForce || cleanAlasan.length < 15)) {
      showToast('Pelanggan masih memiliki tunggakan, meter tercatat, atau transaksi aktif bulan ini. Gunakan hapus paksa dengan alasan minimal 15 karakter.', 'error', 'Penghapusan Diblokir');
      return;
    }
    const deleteDraftSnapshot = getBalanceDraft();
    const prevCustomerSnapshot = deleteDraftSnapshot.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const prevMeterSnapshot = deleteDraftSnapshot.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const autoRejectedRequestIds = new Set(
      revisionRequests
        .filter(r => r.status === 'PENDING' && r.targetId.trim().toUpperCase() === targetUpper)
        .map(r => r.idAjuan)
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const deleteOpId = `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, deleteOpId);
    if (pendingBalanceDraftRef.current) {
      pendingBalanceDraftRef.current = {
        ...pendingBalanceDraftRef.current,
        customers: pendingBalanceDraftRef.current.customers.filter(c => String(c.id || '').trim().toUpperCase() !== targetUpper),
        meterRecords: pendingBalanceDraftRef.current.meterRecords.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper)
      };
    }
    setCustomers(prev => prev.filter(c => String(c.id || '').trim().toUpperCase() !== targetUpper));
    setMeterRecords(prev => prev.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper));
    const rejectTs = formatTanggal(new Date());
    setRevisionRequests(prev =>
      prev.map(r =>
        r.status === 'PENDING' && r.targetId.trim().toUpperCase() === targetUpper
          ? {
              ...r,
              status: 'REJECTED',
              adminNama: 'Sistem',
              adminTimestamp: rejectTs,
              catatanAdmin: 'Ditolak otomatis karena data pelanggan telah dihapus'
            }
          : r
      )
    );
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'deleteCustomer',
      id,
      ...(isForce ? { force: true, alasan: cleanAlasan } : {})
    });
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      const rollbackStatus = resolveTargetedRollbackStatus({
        isSameSession: sameSession,
        applySeqBefore,
        currentApplySeq: appliedSyncSeqRef.current,
        expectedOpId: deleteOpId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        latestMeterOpRef.current.delete(targetUpper);
        bumpCustomerMeterVersion(targetUpper);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, prevCustomerSnapshot),
            meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, prevMeterSnapshot)
          };
        }
        setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, prevCustomerSnapshot));
        setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, prevMeterSnapshot));
        if (autoRejectedRequestIds.size > 0) {
          setRevisionRequests(prev =>
            prev.map(r =>
              autoRejectedRequestIds.has(r.idAjuan) &&
              r.status === 'REJECTED' &&
              r.catatanAdmin === 'Ditolak otomatis karena data pelanggan telah dihapus'
                ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined }
                : r
            )
          );
        }
      }
    } else if (latestMeterOpRef.current.get(targetUpper) === deleteOpId) {
      latestMeterOpRef.current.delete(targetUpper);
    }
    const custLabel = target ? `${target.id} - ${target.nama}` : id;
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Dihapus',
      syncedMessage: custLabel,
      queuedMessage: `Penghapusan ${custLabel} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const executeSaveMeter = async (id: string, meterKini: number, fotoMeter?: string, konfirmasiLonjakan = false) => {
    const targetUpper = String(id || '').trim().toUpperCase();
    const initialDraft = getBalanceDraft();
    const cust = initialDraft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const isSameActiveSession = () =>
      Boolean(actionUsername) &&
      sessionEpochRef.current === sessionEpochBefore &&
      (currentUserRef.current?.username || '').trim().toLowerCase() === actionUsername;
    const opId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    latestMeterOpRef.current.set(targetUpper, opId);
    const applySeqBefore = appliedSyncSeqRef.current;
    const meterVersionBefore = customerMeterVersionRef.current.get(targetUpper) || 0;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;

    const meterLalu = cust.meterAwal;
    const pemakaian = Math.max(0, meterKini - meterLalu);
    const tarif = settings.tarifDefault;
    const biayaAir = pemakaian * tarif;
    const existing = initialDraft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const prevCustomerBilling = { tunggakan: cust.tunggakan, status: cust.status };
    const oldFotoRef = existing?.fotoMeter;
    let resolvedFotoMeter = fotoMeter;
    if (fotoMeter && fotoMeter.startsWith('data:image/')) {
      resolvedFotoMeter = await saveOfflineMeterPhoto(fotoMeter, targetUpper);
    }
    const canCommitOptimistic = resolveSaveMeterCommitAllowed({
      opId,
      latestOpId: latestMeterOpRef.current.get(targetUpper),
      applySeqBefore,
      currentApplySeq: appliedSyncSeqRef.current,
      sessionEpochBefore,
      currentSessionEpoch: sessionEpochRef.current,
      isSameActiveSession: isSameActiveSession()
    });
    if (!canCommitOptimistic) {
      if (resolvedFotoMeter && isOfflinePhotoRef(resolvedFotoMeter) && resolvedFotoMeter !== oldFotoRef && !isOfflinePhotoRefReferenced(resolvedFotoMeter)) {
        void deleteOfflineMeterPhoto(resolvedFotoMeter);
      }
      return;
    }

    const commitDraft = getBalanceDraft();
    const latestMeterBeforeCommit = commitDraft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const uncommittedPaidDelta = getUncommittedPaidDeltaForCustomer(
      pendingOptimisticPaymentsRef.current,
      targetUpper
    );
    const tunggakanLalu = latestMeterBeforeCommit
      ? latestMeterBeforeCommit.tunggakanLalu
      : (existing ? existing.tunggakanLalu : cust.tunggakan);
    const totalTagihan = biayaAir + tunggakanLalu;
    const paid = latestMeterBeforeCommit ? (Number(latestMeterBeforeCommit.terbayar) || 0) : (existing?.terbayar || 0);
    const sisa = Math.max(0, totalTagihan - paid);
    const effectiveSisaForCustomer = Math.max(0, totalTagihan - (paid + uncommittedPaidDelta));
    const status: MeterRecord['status'] = sisa <= 0 ? 'LUNAS' : 'BELUM LUNAS';
    const customerStatus: 'LUNAS' | 'BELUM LUNAS' = effectiveSisaForCustomer <= 0 ? 'LUNAS' : 'BELUM LUNAS';
    const updatedRecord: MeterRecord = {
      ...(latestMeterBeforeCommit || {}),
      id: cust.id,
      nama: cust.nama,
      meterLalu,
      meterKini,
      pemakaian,
      tarif,
      biayaAir,
      tunggakanLalu,
      totalTagihan,
      status,
      terbayar: paid,
      sisaTagihan: sisa,
      tanggalInput: formatTanggal(new Date()),
      fotoMeter: resolvedFotoMeter !== undefined ? resolvedFotoMeter : (latestMeterBeforeCommit?.fotoMeter ?? existing?.fotoMeter),
      isRecorded: true
    };
    const nextMetersDraft = commitDraft.meterRecords.some(m => String(m.id || '').trim().toUpperCase() === targetUpper)
      ? commitDraft.meterRecords.map(m => String(m.id || '').trim().toUpperCase() === targetUpper ? updatedRecord : m)
      : [...commitDraft.meterRecords, updatedRecord];
    const nextCustomersDraft = commitDraft.customers.map(c =>
      String(c.id || '').trim().toUpperCase() === targetUpper
        ? { ...c, tunggakan: effectiveSisaForCustomer, status: customerStatus }
        : c
    );
    pendingBalanceDraftRef.current = {
      customers: nextCustomersDraft,
      meterRecords: nextMetersDraft,
      transactions: commitDraft.transactions
    };

    setMeterRecords(prev => {
      const exists = prev.some(m => String(m.id || '').trim().toUpperCase() === targetUpper);
      return exists ? prev.map(m => String(m.id || '').trim().toUpperCase() === targetUpper ? updatedRecord : m) : [...prev, updatedRecord];
    });

    setCustomers(prev => prev.map(c => String(c.id || '').trim().toUpperCase() === targetUpper ? { ...c, tunggakan: effectiveSisaForCustomer, status: customerStatus } : c));

    const shouldCleanOldPhoto = Boolean(
      oldFotoRef &&
      isOfflinePhotoRef(oldFotoRef) &&
      fotoMeter !== undefined &&
      resolvedFotoMeter !== oldFotoRef
    );

    const saveActionId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'saveMeter',
      actionId: saveActionId,
      id,
      meterKini,
      periode: settings.periodeAktif,
      petugas: currentUser?.namaLengkap || 'Petugas Web',
      fotoMeter: resolvedFotoMeter,
      konfirmasiLonjakan
    });

    if (result.status === 'synced' && shouldCleanOldPhoto && oldFotoRef && !isOfflinePhotoRefReferenced(oldFotoRef)) {
      void deleteOfflineMeterPhoto(oldFotoRef);
    }

    if (!isSameActiveSession()) return;

    if (result.status === 'synced') {
      showCenterPopup(
        'Meter Berhasil Dicatat',
        `${cust.nama} • ${formatNumber(pemakaian)} m³ (${formatRupiah(totalTagihan)})`,
        'success'
      );
      return;
    }

    if (result.status === 'queued') {
      if (result.authRequired) return;
      if (result.photoDropped) {
        showCenterPopup(
          'Meter Diantrekan (Tanpa Foto)',
          `${cust.nama} • Angka meter disimpan di antrean menunggu sinkronisasi, tetapi foto tidak ikut tersimpan.`,
          'queued'
        );
      } else {
        showCenterPopup(
          'Tersimpan di Antrean Offline',
          `${cust.nama} • ${formatNumber(pemakaian)} m³ menunggu sinkronisasi ke server.`,
          'queued'
        );
      }
      return;
    }

    const rollbackDraft = getBalanceDraft();
    const rollbackResult = applySafeSaveMeterRollback({
      targetUpper,
      opId,
      latestOpId: latestMeterOpRef.current.get(targetUpper),
      applySeqBefore,
      currentApplySeq: appliedSyncSeqRef.current,
      sessionEpochBefore,
      currentSessionEpoch: sessionEpochRef.current,
      isSameActiveSession: isSameActiveSession(),
      meterVersionBefore,
      currentMeterVersion: customerMeterVersionRef.current.get(targetUpper) || 0,
      paymentVersionBefore,
      currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0,
      existingMeter: existing,
      prevCustomerBilling,
      currentMeters: rollbackDraft.meterRecords,
      currentCustomers: rollbackDraft.customers
    });

    if (rollbackResult.action === 'rolled_back_full' || rollbackResult.action === 'rolled_back_reading_only') {
      const targetNextMeter = rollbackResult.nextMeters.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
      const targetNextCustomer = rollbackResult.nextCustomers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
      pendingBalanceDraftRef.current = {
        customers: rollbackResult.nextCustomers,
        meterRecords: rollbackResult.nextMeters,
        transactions: rollbackDraft.transactions
      };
      setMeterRecords(prev =>
        targetNextMeter
          ? (prev.some(m => String(m.id || '').trim().toUpperCase() === targetUpper)
            ? prev.map(m => String(m.id || '').trim().toUpperCase() === targetUpper ? targetNextMeter : m)
            : [...prev, targetNextMeter])
          : prev.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper)
      );
      if (targetNextCustomer) {
        setCustomers(prev =>
          prev.map(c =>
            String(c.id || '').trim().toUpperCase() === targetUpper
              ? { ...c, tunggakan: targetNextCustomer.tunggakan, status: targetNextCustomer.status }
              : c
          )
        );
      }
    }

    // Jadwalkan pembersihan foto offline BARU pasca-commit React saat status === 'failed'
    // (jangan hapus saat 'rejected' karena dead-letter LONJAKAN masih membutuhkan foto, dan jangan hapus oldFotoRef).
    if (
      result.status === 'failed' &&
      resolvedFotoMeter &&
      resolvedFotoMeter !== oldFotoRef &&
      isOfflinePhotoRef(resolvedFotoMeter)
    ) {
      pendingOrphanPhotoCleanupsRef.current.set(resolvedFotoMeter.trim(), {
        oldFotoRef,
        status: result.status
      });
    }

    if (result.status === 'failed' && !result.authRequired && result.code !== 'QUEUE_FULL') {
      const extraNote = rollbackResult.action === 'skipped_conflict_keep_latest'
        ? ' Data terbaru dipertahankan agar pembayaran/revisi baru tidak tertimpa.'
        : '';
      showToast(
        (result.message || 'Gagal mencatat angka meter. Silakan coba lagi.') + extraNote,
        'error',
        'Gagal Menyimpan Meter'
      );
    }
  };

  const handleSaveMeter = (id: string, meterKini: number, fotoMeter?: string) => {
    if (!requireWritableBackend('mencatat angka meter')) return;
    const targetUpper = String(id || '').trim().toUpperCase();
    const cust = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const meterLalu = cust.meterAwal;
    const pemakaian = Math.max(0, meterKini - meterLalu);
    const existing = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const tunggakanLalu = existing ? existing.tunggakanLalu : cust.tunggakan;
    const totalTagihan = pemakaian * settings.tarifDefault + tunggakanLalu;
    const batasLonjakan = Number(settings.batasLonjakan) > 0 ? Number(settings.batasLonjakan) : 40;
    const isSpike = pemakaian > batasLonjakan;

    requestConfirm(
      isSpike ? 'Konfirmasi Lonjakan Pemakaian' : 'Konfirmasi Catat Meter',
      `${isSpike ? `PERINGATAN: Pemakaian ${formatNumber(pemakaian)} m³ melebihi batas wajar (${formatNumber(batasLonjakan)} m³). Pastikan angka meter sudah benar.\n\n` : ''}Simpan angka meter untuk ${cust.nama} (${cust.id})?\n\n• Meter Lalu: ${formatNumber(meterLalu)} m³\n• Meter Kini: ${formatNumber(meterKini)} m³\n• Pemakaian: ${formatNumber(pemakaian)} m³\n• Total Tagihan: ${formatRupiah(totalTagihan)}`,
      () => { void executeSaveMeter(id, meterKini, fotoMeter, isSpike); },
      isSpike ? 'Ya, Konfirmasi Lonjakan' : 'Ya, Simpan Meter',
      isSpike
    );
  };
  const executeProcessPayment = async (tx: PaymentTransaction) => {
    const txNo = String(tx.noTransaksi || '').trim();
    const requestToken = Symbol(txNo);
    if (!registerInFlightPayment(inFlightPaymentsRef.current, txNo, requestToken)) return;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const isSameActiveUser = () =>
      Boolean(actionUsername) &&
      sessionEpochRef.current === sessionEpochBefore &&
      (currentUserRef.current?.username || '').trim().toLowerCase() === actionUsername;
    const applySeqBefore = appliedSyncSeqRef.current;

    const targetUpper = String(tx.idPelanggan || '').trim().toUpperCase();
    const paymentDraft = getBalanceDraft();
    const targetMeter = paymentDraft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const targetCustomer = paymentDraft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const bayar = Math.max(0, Number(tx.jumlahBayar) || 0);
    const totalTagihanMeter = targetMeter ? Math.max(Number(targetMeter.totalTagihan) || 0, (Number(targetMeter.biayaAir) || 0) + (Number(targetMeter.tunggakanLalu) || 0)) : Math.max(Number(tx.totalTagihan) || 0, Number(targetCustomer?.tunggakan) || 0);
    const prevTerbayar = Number(targetMeter?.terbayar) || 0;
    const prevSisa = Math.max(0, totalTagihanMeter - prevTerbayar);
    const newTerbayar = prevTerbayar + bayar;
    const computedSisa = Math.max(0, totalTagihanMeter - newTerbayar);
    const customerDelta = Math.max(0, prevSisa - computedSisa);
    const computedStatus: 'LUNAS' | 'BELUM LUNAS' = computedSisa <= 0 ? 'LUNAS' : 'BELUM LUNAS';
    const normalizedTx: PaymentTransaction = { ...tx, tanggal: formatTanggal(tx.tanggal) || tx.tanggal, jumlahBayar: bayar, sisaTunggakan: computedSisa, statusPembayaran: computedSisa <= 0 ? 'LUNAS' : 'CICILAN' };

    const optimisticEntry: PendingOptimisticPayment = {
      username: actionUsername,
      applySeq: applySeqBefore,
      targetUpper,
      bayar,
      customerDelta,
      seenCommitted: false
    };

    const rollbackOptimisticPayment = (): boolean => {
      const tracked = pendingOptimisticPaymentsRef.current.get(txNo);
      if (tracked !== optimisticEntry) return false;
      const hasTxInCommittedState = transactionsRef.current.some(t => t.noTransaksi === txNo);
      if (
        !shouldRollbackOptimisticPayment({
          txNo,
          tracked,
          activeUsername: currentUserRef.current?.username || '',
          currentApplySeq: appliedSyncSeqRef.current,
          hasTxInCommittedState,
          isAlreadyRolledBack: rolledBackTxIdsRef.current.has(txNo)
        }) ||
        sessionEpochRef.current !== sessionEpochBefore
      ) {
        return false;
      }
      rolledBackTxIdsRef.current.add(txNo);
      const otherUncommittedDelta = getUncommittedPaidDeltaForCustomer(
        pendingOptimisticPaymentsRef.current,
        targetUpper,
        txNo
      );
      let maxAllowedSisa: number | undefined;
      if (tracked.seenCommitted && otherUncommittedDelta === 0) {
        const committedMeter = meterRecordsRef.current.find(
          m => String(m.id || '').trim().toUpperCase() === targetUpper
        );
        if (committedMeter) {
          maxAllowedSisa = rollbackMeterRecordPaymentDelta([committedMeter], targetUpper, bayar)[0]?.sisaTagihan;
        }
      }
      bumpCustomerPaymentVersion(targetUpper);
      const rollbackWorkingDraft = getBalanceDraft();
      const draftHasTx = rollbackWorkingDraft.transactions.some(t => t.noTransaksi === txNo);
      if (draftHasTx) {
        pendingBalanceDraftRef.current = {
          transactions: removeOptimisticTransactionById(rollbackWorkingDraft.transactions, txNo),
          meterRecords: rollbackMeterRecordPaymentDelta(rollbackWorkingDraft.meterRecords, targetUpper, bayar),
          customers: rollbackCustomerPaymentDeltaClamped(rollbackWorkingDraft.customers, targetUpper, customerDelta, maxAllowedSisa)
        };
      }
      setTransactions(prev => removeOptimisticTransactionById(prev, txNo));
      setMeterRecords(prev => rollbackMeterRecordPaymentDelta(prev, targetUpper, bayar));
      setCustomers(prev => rollbackCustomerPaymentDeltaClamped(prev, targetUpper, customerDelta, maxAllowedSisa));
      return true;
    };

    pendingOptimisticPaymentsRef.current.set(txNo, optimisticEntry);
    bumpCustomerPaymentVersion(targetUpper);
    setIsSubmittingPayment(true);

    // T-01: sinkronkan pendingBalanceDraftRef agar mutasi / rollback satu tick melihat transaksi optimistik
    const paymentCommitDraft = getBalanceDraft();
    pendingBalanceDraftRef.current = {
      transactions: [normalizedTx, ...paymentCommitDraft.transactions],
      customers: paymentCommitDraft.customers.map(c =>
        String(c.id || '').trim().toUpperCase() === targetUpper
          ? { ...c, tunggakan: computedSisa, status: computedStatus }
          : c
      ),
      meterRecords: paymentCommitDraft.meterRecords.map(m => {
        if (String(m.id || '').trim().toUpperCase() === targetUpper) {
          const mTotalTagihan = Math.max(Number(m.totalTagihan) || 0, (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0));
          const mTerbayar = (Number(m.terbayar) || 0) + bayar;
          const mSisa = Math.max(0, mTotalTagihan - mTerbayar);
          return { ...m, totalTagihan: mTotalTagihan, terbayar: mTerbayar, sisaTagihan: mSisa, status: mSisa > 0 ? 'BELUM LUNAS' : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT') };
        }
        return m;
      })
    };

    setTransactions(prev => [normalizedTx, ...prev]);
    setCustomers(prev => prev.map(c => String(c.id || '').trim().toUpperCase() === targetUpper ? { ...c, tunggakan: computedSisa, status: computedStatus } : c));
    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetUpper) {
        const mTotalTagihan = Math.max(Number(m.totalTagihan) || 0, (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0));
        const mTerbayar = (Number(m.terbayar) || 0) + bayar;
        const mSisa = Math.max(0, mTotalTagihan - mTerbayar);
        return { ...m, totalTagihan: mTotalTagihan, terbayar: mTerbayar, sisaTagihan: mSisa, status: mSisa > 0 ? 'BELUM LUNAS' : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT') };
      }
      return m;
    }));

    try {
      const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'processPayment',
        noTransaksi: normalizedTx.noTransaksi,
        idPelanggan: normalizedTx.idPelanggan,
        jumlahBayar: normalizedTx.jumlahBayar,
        metode: normalizedTx.metode,
        periode: settings.periodeAktif,
        kasir: normalizedTx.kasir || currentUser?.namaLengkap || 'Kasir Web',
        keterangan: normalizedTx.keterangan
      });

      if (!isSameActiveUser()) return;

      if (result.status === 'synced') {
        const srv = result.serverData;
        const confirmedAmount = srv?.jumlahBayar !== undefined ? srv.jumlahBayar : bayar;
        const confirmedRemaining = srv?.sisaTunggakan !== undefined ? srv.sisaTunggakan : normalizedTx.sisaTunggakan;
        const confirmedStatus = (srv?.statusPembayaran === 'LUNAS' || srv?.statusPembayaran === 'CICILAN'
          ? srv.statusPembayaran
          : normalizedTx.statusPembayaran) as PaymentTransaction['statusPembayaran'];
        const confirmedTxNo = srv?.noTransaksi || normalizedTx.noTransaksi;
        const syncedTx: PaymentTransaction = {
          ...normalizedTx,
          noTransaksi: confirmedTxNo,
          jumlahBayar: confirmedAmount,
          sisaTunggakan: confirmedRemaining,
          statusPembayaran: confirmedStatus,
          isOfflineCreated: false
        };
        const amountDelta = confirmedAmount - bayar;
        const hasBalanceDrift = amountDelta !== 0 || confirmedRemaining !== computedSisa;
        const reconciledCustStatus: Customer['status'] = confirmedRemaining > 0 ? 'BELUM LUNAS' : 'LUNAS';
        if (hasBalanceDrift) {
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              transactions: pendingBalanceDraftRef.current.transactions.map(t => t.noTransaksi === txNo ? { ...t, ...syncedTx } : t),
              customers: pendingBalanceDraftRef.current.customers.map(c =>
                String(c.id || '').trim().toUpperCase() === targetUpper
                  ? { ...c, tunggakan: confirmedRemaining, status: reconciledCustStatus }
                  : c
              ),
              meterRecords: pendingBalanceDraftRef.current.meterRecords.map(m => {
                if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
                const mTerbayar = Math.max(0, (Number(m.terbayar) || 0) + amountDelta);
                const mStatus: MeterRecord['status'] = confirmedRemaining > 0
                  ? 'BELUM LUNAS'
                  : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
                return { ...m, terbayar: mTerbayar, sisaTagihan: confirmedRemaining, status: mStatus };
              })
            };
          }
          setCustomers(prev => prev.map(c =>
            String(c.id || '').trim().toUpperCase() === targetUpper
              ? { ...c, tunggakan: confirmedRemaining, status: reconciledCustStatus }
              : c
          ));
          setMeterRecords(prev => prev.map(m => {
            if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
            const mTerbayar = Math.max(0, (Number(m.terbayar) || 0) + amountDelta);
            const mStatus: MeterRecord['status'] = confirmedRemaining > 0
              ? 'BELUM LUNAS'
              : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
            return { ...m, terbayar: mTerbayar, sisaTagihan: confirmedRemaining, status: mStatus };
          }));
        }
        setTransactions(prev => prev.map(t => t.noTransaksi === txNo ? { ...t, ...syncedTx } : t));
        setLastConfirmedPayment(syncedTx);
        const changeSuffix = srv?.kembalian && srv.kembalian > 0
          ? ` • Kembalian ${formatRupiah(srv.kembalian)}`
          : '';
        showCenterPopup(
          'Pembayaran Berhasil',
          `${syncedTx.namaPelanggan} • ${formatRupiah(confirmedAmount)} (${confirmedStatus})${changeSuffix}`,
          'success'
        );
        return;
      }

      if (result.status === 'queued') {
        if (result.authRequired) return;
        const queuedTx: PaymentTransaction = { ...normalizedTx, isOfflineCreated: true };
        setTransactions(prev => prev.map(t => t.noTransaksi === txNo ? { ...t, isOfflineCreated: true } : t));
        setLastConfirmedPayment(queuedTx);
        showCenterPopup(
          'Tersimpan di Antrean Offline',
          `${queuedTx.namaPelanggan} • ${formatRupiah(bayar)} menunggu sinkronisasi ke server.`,
          'queued'
        );
        return;
      }

      setLastConfirmedPayment(prev => prev?.noTransaksi === txNo ? null : prev);
      rollbackOptimisticPayment();

      if (result.status === 'failed' && !result.authRequired && result.code !== 'QUEUE_FULL') {
        showToast(
          result.message || 'Pembayaran gagal disimpan. Silakan coba lagi.',
          'error',
          'Pembayaran Gagal'
        );
      }
    } catch {
      if (!isSameActiveUser()) return;
      setLastConfirmedPayment(prev => prev?.noTransaksi === txNo ? null : prev);
      rollbackOptimisticPayment();
      showToast(
        'Pembayaran gagal diproses. Silakan coba lagi.',
        'error',
        'Pembayaran Gagal'
      );
    } finally {
      releasePendingOptimisticPayment(pendingOptimisticPaymentsRef.current, txNo, optimisticEntry);
      const removedInFlight = releaseInFlightPayment(inFlightPaymentsRef.current, txNo, requestToken);
      if (removedInFlight && isSameActiveUser()) {
        setIsSubmittingPayment(inFlightPaymentsRef.current.size > 0);
      }
    }
  };

  const handleProcessPayment = (tx: PaymentTransaction) => {
    if (currentUser?.role === 'pencatat') {
      showToast('Akses ditolak. Akun Pencatat hanya dapat mencatat meter air.', 'error', 'Hak Akses Terbatas');
      return;
    }
    if (!requireWritableBackend('memproses pembayaran')) return;
    if (isSubmittingPayment || inFlightPaymentsRef.current.has(tx.noTransaksi)) return;
    const bayar = Math.max(0, Number(tx.jumlahBayar) || 0);
    requestConfirm(
      'Konfirmasi Proses Pembayaran',
      `Proses pembayaran untuk ${tx.namaPelanggan} (${tx.idPelanggan})?\n\n• Total Tagihan: ${formatRupiah(tx.totalTagihan)}\n• Jumlah Bayar: ${formatRupiah(bayar)}\n• Metode: ${tx.metode}\n• Sisa Tagihan: ${formatRupiah(Math.max(0, tx.sisaTunggakan))}`,
      () => { void executeProcessPayment(tx); },
      'Ya, Proses Pembayaran',
      false
    );
  };

  const executeReviseMeter = async (id: string, newMeterKini: number, newMeterLalu: number, reason: string, fotoMeter?: string, petugas?: string, konfirmasiLonjakan = false, options?: { skipRemote?: boolean; silent?: boolean }) => {
    const targetUpper = String(id || '').trim().toUpperCase();
    const cust = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const applySeqBefore = appliedSyncSeqRef.current;
    const isSameActiveSession = () =>
      Boolean(actionUsername) &&
      sessionEpochRef.current === sessionEpochBefore &&
      (currentUserRef.current?.username || '').trim().toLowerCase() === actionUsername;
    const existingRec = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const oldFotoRef = existingRec?.fotoMeter;
    let resolvedFotoMeter = fotoMeter;
    if (fotoMeter && fotoMeter.startsWith('data:image/')) {
      resolvedFotoMeter = await saveOfflineMeterPhoto(fotoMeter, targetUpper);
      // T-03: batalkan jika sesi berganti atau sinkronisasi cloud baru masuk saat menyimpan foto
      if (!isSameActiveSession() || appliedSyncSeqRef.current !== applySeqBefore) {
        if (resolvedFotoMeter && isOfflinePhotoRef(resolvedFotoMeter) && !isOfflinePhotoRefReferenced(resolvedFotoMeter)) {
          void deleteOfflineMeterPhoto(resolvedFotoMeter);
        }
        return;
      }
    }
    const dateStr = formatTanggal(new Date());

    const workingDraft = getBalanceDraft();
    const latestMeterForRevision = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetUpper
    );
    const latestCustomerForRevision = workingDraft.customers.find(
      c => String(c.id || '').trim().toUpperCase() === targetUpper
    );
    const uncommittedPaidDelta = getUncommittedPaidDeltaForCustomer(
      pendingOptimisticPaymentsRef.current,
      targetUpper
    );
    const baseLogEntry: MeterRevisionLog = {
      id: `REV-M-${Date.now()}`,
      timestamp: dateStr,
      meterKiniSebelum: latestMeterForRevision?.meterKini ?? cust.meterAwal,
      meterKiniSesudah: newMeterKini,
      meterLaluSebelum: latestMeterForRevision?.meterLalu ?? cust.meterAwal,
      meterLaluSesudah: newMeterLalu,
      pemakaianSebelum: latestMeterForRevision?.pemakaian ?? 0,
      pemakaianSesudah: Math.max(0, newMeterKini - newMeterLalu),
      alasan: reason,
      petugas: petugas || 'Admin Air',
      tipe: 'REVISI_ANGKA'
    };
    const revisionResult = applySequentialMeterRevision({
      draft: workingDraft,
      targetUpper,
      newMeterKini,
      newMeterLalu,
      defaultTarif: settings.tarifDefault,
      fallbackTunggakan: latestCustomerForRevision?.tunggakan ?? cust.tunggakan,
      uncommittedPaidDelta,
      logEntry: baseLogEntry,
      resolvedFotoMeter,
      dateStr,
      reason
    });
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const revOpId = `rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, revOpId);

    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetUpper) {
        const oldMeterKini = m.meterKini, oldMeterLalu = m.meterLalu, oldPemakaian = m.pemakaian;
        const mBilling = computeRevisedMeterBilling({
          meter: m,
          fallbackTunggakan: latestCustomerForRevision?.tunggakan ?? cust.tunggakan,
          newMeterKini,
          newMeterLalu,
          defaultTarif: settings.tarifDefault
        });
        const logEntry: MeterRevisionLog = { ...baseLogEntry, meterKiniSebelum: oldMeterKini, meterLaluSebelum: oldMeterLalu, pemakaianSebelum: oldPemakaian, pemakaianSesudah: mBilling.newPemakaian };
        const isRemovingPhoto = resolvedFotoMeter === '';
        const isLocalOrIdbPhoto = Boolean(resolvedFotoMeter && (resolvedFotoMeter.startsWith('data:image/') || isOfflinePhotoRef(resolvedFotoMeter)));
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
        return { ...m, meterLalu: newMeterLalu, meterKini: newMeterKini, pemakaian: mBilling.newPemakaian, tarif: mBilling.rowTarif, biayaAir: mBilling.newBiayaAir, totalTagihan: mBilling.newTotalTagihan, sisaTagihan: mBilling.newSisaTagihan, status: mBilling.newStatus, fotoMeter: nextFotoMeter, fotoUrl: nextFotoUrl, isRecorded: true, isRevised: true, revisionCount: (m.revisionCount || 0) + 1, lastRevisedAt: dateStr, lastRevisionReason: reason, revisionHistory: [logEntry, ...(m.revisionHistory || [])] };
      }
      return m;
    }));

    setCustomers(prev => prev.map(c => {
      if (String(c.id || '').trim().toUpperCase() === targetUpper) {
        return {
          ...c,
          meterAwal: newMeterLalu,
          tunggakan: revisionResult.customerTunggakan,
          status: revisionResult.customerStatus
        };
      }
      return c;
    }));

    if (!options?.skipRemote) {
      const requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const shouldCleanOldPhoto = Boolean(
        oldFotoRef &&
        isOfflinePhotoRef(oldFotoRef) &&
        (fotoMeter === '' || (fotoMeter !== undefined && resolvedFotoMeter !== oldFotoRef))
      );
      const expectedMeterKini = latestMeterForRevision?.meterKini ?? existingRec?.meterKini;
      const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'reviseMeter',
        actionId: requestId,
        id,
        periode: settings.periodeAktif,
        ...(expectedMeterKini !== undefined ? { expectedMeterKini } : {}),
        meterKiniBaru: newMeterKini,
        meterKini: newMeterKini,
        meterLalu: newMeterLalu,
        alasan: reason,
        reason,
        petugas: petugas || currentUser?.namaLengkap || 'Admin',
        fotoMeter: resolvedFotoMeter,
        konfirmasiLonjakan
      });
      if (result.status === 'synced' && shouldCleanOldPhoto && oldFotoRef && !isOfflinePhotoRefReferenced(oldFotoRef)) {
        void deleteOfflineMeterPhoto(oldFotoRef);
      }
      const sameSession = isSameActiveSession();
      if (!sameSession) return;
      if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
        const rollbackStatus = resolveTargetedRollbackStatus({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: revOpId,
          currentOpId: latestMeterOpRef.current.get(targetUpper),
          expectedPaymentVersion: paymentVersionBefore,
          currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
        });
        if (rollbackStatus === 'ok') {
          bumpCustomerMeterVersion(targetUpper);
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              ...pendingBalanceDraftRef.current,
              meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, latestMeterForRevision),
              customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, latestCustomerForRevision)
            };
          }
          setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, latestMeterForRevision));
          setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, latestCustomerForRevision));
        }
        // Jadwalkan pembersihan foto offline BARU pasca-commit React hanya saat status === 'failed'
        // (bukan 'rejected' karena dead-letter LONJAKAN masih butuh foto, dan jangan hapus oldFotoRef).
        if (
          result.status === 'failed' &&
          resolvedFotoMeter &&
          resolvedFotoMeter !== oldFotoRef &&
          isOfflinePhotoRef(resolvedFotoMeter)
        ) {
          pendingOrphanPhotoCleanupsRef.current.set(resolvedFotoMeter.trim(), {
            oldFotoRef,
            status: result.status
          });
        }
      }
      if (!options?.silent) {
        const feedback = resolveAdminWriteFeedback(result, {
          syncedTitle: 'Revisi Meter Berhasil',
          syncedMessage: `${cust.nama} • Meter Kini menjadi ${formatNumber(newMeterKini)} m³`,
          queuedMessage: `${cust.nama} • Revisi meter disimpan di antrean offline menunggu sinkronisasi.`
        });
        if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
        if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
      }
      return;
    }

    if (!options?.silent) {
      showCenterPopup(
        'Revisi Meter Berhasil',
        `${cust.nama} • Meter Kini menjadi ${formatNumber(newMeterKini)} m³`
      );
    }
  };

  const handleReviseMeter = (id: string, newMeterKini: number, newMeterLalu: number, reason: string, fotoMeter?: string, petugas?: string) => {
    if (!requireAdminAction('revisi catatan meter')) return;
    if (!requireWritableBackend('merevisi catatan meter')) return;
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) {
      showToast('Alasan revisi meter wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    if (!Number.isFinite(newMeterLalu) || newMeterLalu < 0 || !Number.isFinite(newMeterKini) || newMeterKini < newMeterLalu) {
      showToast('Meter lalu tidak boleh negatif dan meter kini harus lebih besar atau sama dengan meter lalu.', 'error', 'Angka Meter Tidak Valid');
      return;
    }
    const targetUpper = String(id || '').trim().toUpperCase();
    const cust = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const existing = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const oldMeterKini = existing ? existing.meterKini : cust.meterAwal;
    const rowTarif = existing && Number(existing.tarif) > 0 ? Number(existing.tarif) : settings.tarifDefault;
    const newPemakaian = Math.max(0, newMeterKini - newMeterLalu);
    const newTotalTagihan = newPemakaian * rowTarif + (existing ? existing.tunggakanLalu : cust.tunggakan);
    const terbayar = existing?.terbayar || 0;
    if (terbayar > newTotalTagihan) {
      showToast(`Revisi ditolak: pelanggan sudah membayar ${formatRupiah(terbayar)}, melebihi total tagihan baru ${formatRupiah(newTotalTagihan)}. Batalkan atau revisi pembayaran terkait terlebih dahulu.`, 'error', 'Pembayaran Melebihi Tagihan');
      return;
    }
    const batasLonjakan = Number(settings.batasLonjakan) > 0 ? Number(settings.batasLonjakan) : 40;
    const isSpike = newPemakaian > batasLonjakan;

    requestConfirm(
      isSpike ? 'Konfirmasi Lonjakan Revisi Meter' : 'Konfirmasi Revisi Meter',
      `${isSpike ? `PERINGATAN: Pemakaian baru ${formatNumber(newPemakaian)} m³ melebihi batas wajar (${formatNumber(batasLonjakan)} m³).\n\n` : ''}Simpan koreksi meter untuk ${cust.nama} (${cust.id})?\n\n• Meter Kini: ${formatNumber(oldMeterKini)} ➔ ${formatNumber(newMeterKini)} m³\n• Pemakaian Baru: ${formatNumber(newPemakaian)} m³\n• Total Tagihan Baru: ${formatRupiah(newTotalTagihan)}\n• Alasan: ${cleanReason}`,
      () => { void executeReviseMeter(id, newMeterKini, newMeterLalu, cleanReason, fotoMeter, petugas, isSpike); },
      isSpike ? 'Ya, Konfirmasi Lonjakan' : 'Ya, Simpan Revisi',
      isSpike
    );
  };

  const executeResetMeter = (id: string, reason: string, options?: { skipRemote?: boolean; silent?: boolean }) => {
    const targetUpper = String(id || '').trim().toUpperCase();
    const workingDraft = getBalanceDraft();
    const cust = workingDraft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const dateStr = formatTanggal(new Date());
    const actorName = currentUser?.namaLengkap || 'Admin';
    const uncommittedPaidDelta = getUncommittedPaidDeltaForCustomer(
      pendingOptimisticPaymentsRef.current,
      targetUpper
    );
    const baseLogEntry: MeterRevisionLog = {
      id: `REV-RESET-${Date.now()}`,
      timestamp: dateStr,
      meterKiniSebelum: 0,
      meterKiniSesudah: 0,
      pemakaianSebelum: 0,
      pemakaianSesudah: 0,
      alasan: `Reset/Batal: ${reason}`,
      petugas: actorName,
      tipe: 'BATAL_CATAT'
    };
    const resetResult = applySequentialMeterReset({
      draft: workingDraft,
      targetUpper,
      defaultTarif: settings.tarifDefault,
      uncommittedPaidDelta,
      logEntry: baseLogEntry,
      dateStr,
      reason
    });
    if (!resetResult.applied) return;

    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetUpper
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const resetOpId = `reset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    pendingBalanceDraftRef.current = resetResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, resetOpId);

    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetUpper) {
        if (resetResult.nextMeterRecord) return resetResult.nextMeterRecord;
        const logEntry: MeterRevisionLog = { ...baseLogEntry, meterKiniSebelum: m.meterKini, meterKiniSesudah: m.meterLalu, pemakaianSebelum: m.pemakaian, pemakaianSesudah: 0 };
        const totalTagihan = m.tunggakanLalu, terbayar = m.terbayar || 0, sisaTagihan = Math.max(0, totalTagihan - terbayar);
        return { ...m, meterKini: m.meterLalu, pemakaian: 0, tarif: settings.tarifDefault, biayaAir: 0, totalTagihan, sisaTagihan, status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT', fotoMeter: undefined, fotoUrl: undefined, isRecorded: false, isRevised: true, revisionCount: (m.revisionCount || 0) + 1, lastRevisedAt: dateStr, lastRevisionReason: `Batal Catat: ${reason}`, revisionHistory: [logEntry, ...(m.revisionHistory || [])] };
      }
      return m;
    }));

    setCustomers(prev => prev.map(c => {
      if (String(c.id || '').trim().toUpperCase() === targetUpper) {
        return { ...c, tunggakan: resetResult.customerTunggakan, status: resetResult.customerStatus };
      }
      return c;
    }));

    if (!options?.skipRemote) {
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      const resetRequestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      void sendOrQueueActionWithResult(
        syncConfig.webAppUrl,
        currentUser?.token,
        {
          action: 'resetMeter',
          actionId: resetRequestId,
          id,
          periode: settings.periodeAktif,
          ...(prevMeterSnapshot?.meterKini !== undefined ? { expectedMeterKini: prevMeterSnapshot.meterKini } : {}),
          alasan: reason,
          reason
        },
        { allowQueue: false }
      ).then((result) => {
        const sameSession = isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        );
        if (!sameSession) return;
        if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
          const rollbackStatus = resolveTargetedRollbackStatus({
            isSameSession: sameSession,
            applySeqBefore,
            currentApplySeq: appliedSyncSeqRef.current,
            expectedOpId: resetOpId,
            currentOpId: latestMeterOpRef.current.get(targetUpper),
            expectedPaymentVersion: paymentVersionBefore,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
          });
          if (rollbackStatus === 'ok') {
            bumpCustomerMeterVersion(targetUpper);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = {
                ...pendingBalanceDraftRef.current,
                meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, prevMeterSnapshot),
                customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, cust)
              };
            }
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, prevMeterSnapshot));
            setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, cust));
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Catatan Meter Direset',
            syncedMessage: `${cust.nama} dikembalikan ke Belum Input`,
            queuedMessage: `Reset meter ${cust.nama} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
    }
    if (!options?.silent) {
      showCenterPopup('Catatan Meter Direset', `${cust.nama} dikembalikan ke Belum Input`);
    }
  };

  const handleResetMeter = (id: string, reason: string) => {
    if (!requireAdminAction('pembatalan catatan meter')) return;
    if (!requireWritableBackend('membatalkan catatan meter')) return;
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) {
      showToast('Alasan pembatalan catatan meter wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const targetUpper = String(id || '').trim().toUpperCase();
    const cust = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    if (!cust) return;
    const existing = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const terbayar = existing?.terbayar || 0;
    const tunggakanLalu = existing?.tunggakanLalu || 0;
    if (terbayar > tunggakanLalu) {
      showToast(`Tidak dapat membatalkan catatan meter: sudah ada pembayaran ${formatRupiah(terbayar)} yang melebihi tunggakan awal ${formatRupiah(tunggakanLalu)}. Batalkan atau revisi pembayaran terkait terlebih dahulu.`, 'error', 'Pembatalan Diblokir');
      return;
    }

    requestConfirm(
      'Konfirmasi Reset Catatan Meter',
      `Batalkan catatan meter ${cust.nama} (${cust.id})?\nStatus akan dikembalikan ke Belum Input.`,
      () => executeResetMeter(id, cleanReason),
      'Ya, Reset Catatan',
      true
    );
  };

  const executeRevisePayment = (noTransaksi: string, newJumlahBayar: number, newMetode: string, newKasir: string, newKeterangan: string, reason: string, allowClosedPeriod = false, options?: { skipRemote?: boolean; silent?: boolean }) => {
    const normalizedTxNo = String(noTransaksi || '').trim();
    const workingDraft = getBalanceDraft();
    const tx = workingDraft.transactions.find(t => String(t.noTransaksi || '').trim() === normalizedTxNo);
    const cleanNewBayar = Number(newJumlahBayar);
    const cleanReason = String(reason || '').trim();
    if (!tx || tx.isCancelled || !Number.isFinite(cleanNewBayar) || cleanNewBayar <= 0) return;

    const txKey = String(tx.noTransaksi || normalizedTxNo).trim();
    if (isPaymentTxInFlight(txKey, inFlightPaymentsRef.current, pendingOptimisticPaymentsRef.current)) {
      showToast(
        'Transaksi pembayaran ini sedang diproses. Tunggu hingga proses selesai sebelum merevisinya.',
        'warning',
        'Transaksi Sedang Diproses'
      );
      return;
    }

    const txMonthKey = getTxMonthKey(tx);
    const activeMonthKey = periodNameToKey(formatPeriode(settings.periodeAktif) || settings.periodeAktif);
    const isClosedPeriod = Boolean(txMonthKey && activeMonthKey && txMonthKey < activeMonthKey);
    if (isClosedPeriod && (!allowClosedPeriod || cleanReason.length < 15)) {
      showToast(`Revisi transaksi periode tertutup (${txMonthKey}) membutuhkan konfirmasi dan alasan minimal 15 karakter.`, 'error', 'Periode Tertutup');
      return;
    }
    if (!isClosedPeriod && cleanReason.length < 5) {
      showToast('Alasan revisi pembayaran wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }

    const oldBayar = Number(tx.jumlahBayar) || 0;
    const invoiceTotalAtTx = Number(tx.totalTagihan) > 0
      ? Number(tx.totalTagihan)
      : oldBayar + Math.max(0, Number(tx.sisaTunggakan) || 0);
    if (invoiceTotalAtTx > 0 && cleanNewBayar > invoiceTotalAtTx) {
      showToast(`Nominal revisi tidak boleh melebihi total tagihan (${formatRupiah(invoiceTotalAtTx)}).`, 'error', 'Nominal Melebihi Tagihan');
      return;
    }

    const dateStr = formatTanggal(new Date());
    const actorName = currentUser?.namaLengkap || 'Admin';
    const logEntry: PaymentRevisionLog = { id: `REV-TX-${Date.now()}`, timestamp: dateStr, jumlahBayarSebelum: oldBayar, jumlahBayarSesudah: cleanNewBayar, metodeSebelum: tx.metode, metodeSesudah: newMetode, alasan: cleanReason, petugas: actorName, tipe: 'REVISI_NOMINAL' };
    const targetId = String(tx.idPelanggan || '').trim().toUpperCase();
    const uncommittedPaidDelta = getUncommittedPaidDeltaForCustomer(
      pendingOptimisticPaymentsRef.current,
      targetId
    );
    const revisionResult = applySequentialPaymentRevision({
      draft: workingDraft,
      noTransaksi: txKey,
      newJumlahBayar: cleanNewBayar,
      newMetode,
      newKasir,
      newKeterangan,
      cleanReason,
      isClosedPeriod,
      uncommittedPaidDelta,
      logEntry,
      dateStr
    });
    if (!revisionResult.applied) return;
    const prevCustomerSnapshot = workingDraft.customers.find(
      c => String(c.id || '').trim().toUpperCase() === targetId
    );
    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetId
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const meterVersionBefore = customerMeterVersionRef.current.get(targetId) || 0;
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerPaymentVersion(targetId);
    const paymentVersionAfter = customerPaymentVersionRef.current.get(targetId) || 0;

    setTransactions(prev => prev.map(t => {
      if (String(t.noTransaksi || '').trim() === txKey) {
        return { ...t, jumlahBayar: cleanNewBayar, sisaTunggakan: revisionResult.newSisaTunggakan, statusPembayaran: revisionResult.newStatus, metode: newMetode, kasir: newKasir, keterangan: newKeterangan, isRevised: true, revisionCount: (t.revisionCount || 0) + 1, lastRevisedAt: dateStr, lastRevisionReason: cleanReason, revisionHistory: [logEntry, ...(t.revisionHistory || [])] };
      }
      return t;
    }));
    setCustomers(prev => prev.map(c => {
      if (String(c.id || '').trim().toUpperCase() === targetId) {
        return { ...c, tunggakan: revisionResult.customerTunggakan, status: revisionResult.customerStatus };
      }
      return c;
    }));
    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetId) {
        const totalTagihan = Math.max(
          Number(m.totalTagihan) || 0,
          (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0)
        );
        const newTerbayar = Math.max(0, (Number(m.terbayar) || 0) + revisionResult.diff);
        const newSisa = Math.max(0, totalTagihan - newTerbayar);
        const newMeterStatus: MeterRecord['status'] = newSisa > 0
          ? 'BELUM LUNAS'
          : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
        return { ...m, totalTagihan, terbayar: newTerbayar, sisaTagihan: newSisa, status: newMeterStatus };
      }
      return m;
    }));
    if (!options?.skipRemote) {
      const actionId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `rev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'revisePayment',
        actionId,
        noTransaksi: txKey,
        jumlahBayarBaru: cleanNewBayar,
        metode: newMetode,
        kasir: newKasir,
        keterangan: newKeterangan,
        alasan: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod)
      }).then((result) => {
        const sameSession = isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        );
        if (!sameSession) return;
        if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
          const rollbackStatus = resolveTargetedRollbackStatus({
            isSameSession: sameSession,
            applySeqBefore,
            currentApplySeq: appliedSyncSeqRef.current,
            expectedPaymentVersion: paymentVersionAfter,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetId) || 0,
            expectedMeterVersion: meterVersionBefore,
            currentMeterVersion: customerMeterVersionRef.current.get(targetId) || 0
          });
          const atomicRollback = applyAtomicPaymentMutationRollback({
            rollbackStatus,
            draft: pendingBalanceDraftRef.current,
            transactions: transactionsRef.current,
            customers: customersRef.current,
            meterRecords: meterRecordsRef.current,
            txKey,
            previousTx: tx,
            expectedRevisionLogId: logEntry.id,
            targetCustomerUpper: targetId,
            previousCustomer: prevCustomerSnapshot,
            previousMeter: prevMeterSnapshot
          });
          if (atomicRollback.applied) {
            bumpCustomerPaymentVersion(targetId);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = atomicRollback.draft;
            }
            setTransactions(prev => restoreTransactionSnapshotInList(prev, txKey, tx, logEntry.id));
            setCustomers(prev => restoreSingleEntityInList(prev, targetId, prevCustomerSnapshot));
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetId, prevMeterSnapshot));
          } else if (
            canSafePullAfterSkippedRollback({
              sameSession,
              hasPendingOffline: hasPendingOfflineActions(),
              hasInflight: hasInflightActions(),
              inFlightPaymentCount: inFlightPaymentsRef.current.size,
              pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
              rollbackStatus
            })
          ) {
            void pullLatestDataRef.current({ force: true, silent: true });
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Revisi Pembayaran Berhasil',
            syncedMessage: `${tx.namaPelanggan}: ${formatRupiah(oldBayar)} ➔ ${formatRupiah(cleanNewBayar)}`,
            queuedMessage: `Revisi pembayaran ${tx.namaPelanggan} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
    }

    if (!options?.silent) {
      showCenterPopup(
        'Revisi Pembayaran Berhasil',
        `${tx.namaPelanggan}: ${formatRupiah(oldBayar)} ➔ ${formatRupiah(cleanNewBayar)}`
      );
    }
  };

  const handleRevisePayment = (noTransaksi: string, newJumlahBayar: number, newMetode: string, newKasir: string, newKeterangan: string, reason: string, allowClosedPeriod = false) => {
    if (!requireAdminAction('revisi transaksi pembayaran')) return;
    if (!requireWritableBackend('merevisi pembayaran')) return;
    const tx = transactions.find(t => t.noTransaksi === noTransaksi);
    if (!tx || tx.isCancelled) return;
    const cleanReason = String(reason || '').trim();
    const txMonthKey = getTxMonthKey(tx);
    const activeMonthKey = periodNameToKey(formatPeriode(settings.periodeAktif) || settings.periodeAktif);
    const isClosedPeriod = Boolean(txMonthKey && activeMonthKey && txMonthKey < activeMonthKey);
    if (isClosedPeriod && (!allowClosedPeriod || cleanReason.length < 15)) {
      showToast(`Revisi transaksi periode tertutup (${txMonthKey}) membutuhkan konfirmasi dan alasan minimal 15 karakter.`, 'error', 'Periode Tertutup');
      return;
    }
    if (!isClosedPeriod && cleanReason.length < 5) {
      showToast('Alasan revisi pembayaran wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    if (!['Tunai', 'Transfer'].includes(newMetode)) {
      showToast('Metode pembayaran hanya boleh Tunai atau Transfer.', 'error', 'Metode Tidak Valid');
      return;
    }
    const cleanNewBayar = Number(newJumlahBayar);
    if (!Number.isFinite(cleanNewBayar) || cleanNewBayar <= 0) {
      showToast('Nominal revisi harus lebih besar dari Rp 0.', 'error', 'Nominal Tidak Valid');
      return;
    }
    const invoiceTotalAtTx = Number(tx.totalTagihan) > 0
      ? Number(tx.totalTagihan)
      : (Number(tx.jumlahBayar) || 0) + Math.max(0, Number(tx.sisaTunggakan) || 0);
    if (invoiceTotalAtTx > 0 && cleanNewBayar > invoiceTotalAtTx) {
      showToast(`Nominal revisi tidak boleh melebihi total tagihan (${formatRupiah(invoiceTotalAtTx)}).`, 'error', 'Nominal Melebihi Tagihan');
      return;
    }
    const oldBayar = Number(tx.jumlahBayar) || 0;
    const diff = cleanNewBayar - oldBayar;
    const targetUpper = String(tx.idPelanggan || '').trim().toUpperCase();
    const targetCustomer = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const targetMeter = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const currentSisaTagihan = targetCustomer
      ? Math.max(0, Number(targetCustomer.tunggakan) || 0)
      : Math.max(0, Number(targetMeter?.sisaTagihan) || 0);
    if (diff > 0 && (targetCustomer || targetMeter) && diff > currentSisaTagihan) {
      showToast(
        `Kenaikan nominal pembayaran (${formatRupiah(diff)}) melebihi sisa tagihan pelanggan saat ini (${formatRupiah(currentSisaTagihan)}).`,
        'error',
        'Melebihi Sisa Tagihan'
      );
      return;
    }

    requestConfirm(
      'Konfirmasi Revisi Pembayaran',
      `Simpan koreksi transaksi ${noTransaksi} untuk ${tx.namaPelanggan}?\n\n• Nominal Bayar: ${formatRupiah(tx.jumlahBayar)} ➔ ${formatRupiah(cleanNewBayar)}\n• Metode: ${newMetode}\n• Alasan: ${cleanReason}`,
      () => executeRevisePayment(noTransaksi, cleanNewBayar, newMetode, newKasir, newKeterangan, cleanReason, Boolean(allowClosedPeriod)),
      'Ya, Simpan Revisi',
      false
    );
  };

  const executeCancelPayment = (noTransaksi: string, reason: string, allowClosedPeriod = false, options?: { skipRemote?: boolean; silent?: boolean }) => {
    const normalizedTxNo = String(noTransaksi || '').trim();
    const workingDraft = getBalanceDraft();
    const tx = workingDraft.transactions.find(t => String(t.noTransaksi || '').trim() === normalizedTxNo);
    if (!tx || tx.isCancelled) return;
    const txKey = String(tx.noTransaksi || normalizedTxNo).trim();
    if (isPaymentTxInFlight(txKey, inFlightPaymentsRef.current, pendingOptimisticPaymentsRef.current)) {
      showToast(
        'Transaksi pembayaran ini sedang diproses. Tunggu hingga proses selesai sebelum membatalkannya.',
        'warning',
        'Transaksi Sedang Diproses'
      );
      return;
    }
    const cleanReason = String(reason || '').trim();
    const txMonthKey = getTxMonthKey(tx);
    const activeMonthKey = periodNameToKey(formatPeriode(settings.periodeAktif) || settings.periodeAktif);
    const isClosedPeriod = Boolean(txMonthKey && activeMonthKey && txMonthKey < activeMonthKey);
    if (isClosedPeriod && (!allowClosedPeriod || cleanReason.length < 15)) {
      showToast(`Pembatalan transaksi periode tertutup (${txMonthKey}) membutuhkan konfirmasi dan alasan minimal 15 karakter.`, 'error', 'Periode Tertutup');
      return;
    }
    if (!isClosedPeriod && cleanReason.length < 5) {
      showToast('Alasan pembatalan transaksi wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const bayarToRevert = Math.max(0, Number(tx.jumlahBayar) || 0), dateStr = formatTanggal(new Date());
    const actorName = currentUser?.namaLengkap || 'Admin';
    const logEntry: PaymentRevisionLog = { id: `REV-VOID-${Date.now()}`, timestamp: dateStr, jumlahBayarSebelum: bayarToRevert, jumlahBayarSesudah: 0, metodeSebelum: tx.metode, metodeSesudah: tx.metode, alasan: `Dibatalkan: ${cleanReason}`, petugas: actorName, tipe: 'BATAL_TRANSAKSI' };
    const targetCustomerUpper = String(tx.idPelanggan || '').trim().toUpperCase();
    const uncommittedPaidDelta = getUncommittedPaidDeltaForCustomer(
      pendingOptimisticPaymentsRef.current,
      targetCustomerUpper
    );
    const cancelResult = applySequentialPaymentCancel({
      draft: workingDraft,
      noTransaksi: txKey,
      cleanReason,
      uncommittedPaidDelta,
      logEntry,
      dateStr
    });
    if (!cancelResult.applied) return;
    const prevCustomerSnapshot = workingDraft.customers.find(
      c => String(c.id || '').trim().toUpperCase() === targetCustomerUpper
    );
    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetCustomerUpper
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const meterVersionBefore = customerMeterVersionRef.current.get(targetCustomerUpper) || 0;
    pendingBalanceDraftRef.current = cancelResult.nextDraft;
    bumpCustomerPaymentVersion(targetCustomerUpper);
    const paymentVersionAfter = customerPaymentVersionRef.current.get(targetCustomerUpper) || 0;

    setTransactions(prev => prev.map(t => {
      if (String(t.noTransaksi || '').trim() === txKey) {
        return { ...t, statusPembayaran: 'DIBATALKAN', isCancelled: true, cancelledAt: dateStr, cancelReason: cleanReason, revisionHistory: [logEntry, ...(t.revisionHistory || [])] };
      }
      return t;
    }));
    setCustomers(prev => prev.map(c => {
      if (String(c.id || '').trim().toUpperCase() === targetCustomerUpper) {
        return { ...c, tunggakan: cancelResult.customerTunggakan, status: cancelResult.customerStatus };
      }
      return c;
    }));
    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetCustomerUpper) {
        const totalTagihan = Math.max(
          Number(m.totalTagihan) || 0,
          (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0)
        );
        const restoredTerbayar = Math.max(0, (Number(m.terbayar) || 0) - cancelResult.bayarToRevert);
        const restoredSisa = Math.max(0, totalTagihan - restoredTerbayar);
        return { ...m, totalTagihan, terbayar: restoredTerbayar, sisaTagihan: restoredSisa, status: restoredSisa > 0 ? 'BELUM LUNAS' : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT') };
      }
      return m;
    }));

    if (!options?.skipRemote) {
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'cancelPayment',
        noTransaksi: txKey,
        alasan: cleanReason,
        reason: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod),
        expectedJumlahBayar: bayarToRevert,
        expectedMetode: tx.metode
      }).then((result) => {
        const sameSession = isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        );
        if (!sameSession) return;
        if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
          const rollbackStatus = resolveTargetedRollbackStatus({
            isSameSession: sameSession,
            applySeqBefore,
            currentApplySeq: appliedSyncSeqRef.current,
            expectedPaymentVersion: paymentVersionAfter,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetCustomerUpper) || 0,
            expectedMeterVersion: meterVersionBefore,
            currentMeterVersion: customerMeterVersionRef.current.get(targetCustomerUpper) || 0
          });
          const atomicRollback = applyAtomicPaymentMutationRollback({
            rollbackStatus,
            draft: pendingBalanceDraftRef.current,
            transactions: transactionsRef.current,
            customers: customersRef.current,
            meterRecords: meterRecordsRef.current,
            txKey,
            previousTx: tx,
            expectedRevisionLogId: logEntry.id,
            targetCustomerUpper,
            previousCustomer: prevCustomerSnapshot,
            previousMeter: prevMeterSnapshot
          });
          if (atomicRollback.applied) {
            bumpCustomerPaymentVersion(targetCustomerUpper);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = atomicRollback.draft;
            }
            setTransactions(prev => restoreTransactionSnapshotInList(prev, txKey, tx, logEntry.id));
            setCustomers(prev => restoreSingleEntityInList(prev, targetCustomerUpper, prevCustomerSnapshot));
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetCustomerUpper, prevMeterSnapshot));
          } else if (
            canSafePullAfterSkippedRollback({
              sameSession,
              hasPendingOffline: hasPendingOfflineActions(),
              hasInflight: hasInflightActions(),
              inFlightPaymentCount: inFlightPaymentsRef.current.size,
              pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
              rollbackStatus
            })
          ) {
            void pullLatestDataRef.current({ force: true, silent: true });
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Transaksi Dibatalkan',
            syncedMessage: `${tx.namaPelanggan} • ${formatRupiah(cancelResult.bayarToRevert)} dikembalikan ke tagihan`,
            queuedMessage: `Pembatalan transaksi ${tx.namaPelanggan} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
    }
    if (!options?.silent) {
      showCenterPopup(
        'Transaksi Dibatalkan',
        `${tx.namaPelanggan} • ${formatRupiah(cancelResult.bayarToRevert)} dikembalikan ke tagihan`
      );
    }
  };

  const handleCancelPayment = (noTransaksi: string, reason: string, allowClosedPeriod = false) => {
    if (!requireAdminAction('pembatalan transaksi pembayaran')) return;
    if (!requireWritableBackend('membatalkan pembayaran')) return;
    const tx = transactions.find(t => t.noTransaksi === noTransaksi);
    if (!tx || tx.isCancelled) return;
    const cleanReason = String(reason || '').trim();
    const txMonthKey = getTxMonthKey(tx);
    const activeMonthKey = periodNameToKey(formatPeriode(settings.periodeAktif) || settings.periodeAktif);
    const isClosedPeriod = Boolean(txMonthKey && activeMonthKey && txMonthKey < activeMonthKey);
    if (isClosedPeriod && (!allowClosedPeriod || cleanReason.length < 15)) {
      showToast(`Pembatalan transaksi periode tertutup (${txMonthKey}) membutuhkan konfirmasi dan alasan minimal 15 karakter.`, 'error', 'Periode Tertutup');
      return;
    }
    if (!isClosedPeriod && cleanReason.length < 5) {
      showToast('Alasan pembatalan transaksi wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }

    requestConfirm(
      'Konfirmasi Batalkan Transaksi',
      `Batalkan transaksi ${noTransaksi} milik ${tx.namaPelanggan} sebesar ${formatRupiah(tx.jumlahBayar)}?\nTagihan pelanggan akan dikembalikan ke status belum bayar.`,
      () => executeCancelPayment(noTransaksi, cleanReason, Boolean(allowClosedPeriod)),
      'Ya, Batalkan Transaksi',
      true
    );
  };

  const stripImageData = (obj: Record<string, unknown>): Record<string, unknown> => {
    const clean: Record<string, unknown> = {};
    Object.keys(obj || {}).forEach(k => {
      const val = obj[k];
      if (typeof val === 'string' && val.startsWith('data:image/')) return;
      clean[k] = val;
    });
    return clean;
  };

  const handleSubmitRevisionRequest = (payload: {
    tipe: RevisionRequestType;
    targetId: string;
    namaPelanggan: string;
    dataLama: Record<string, unknown>;
    dataBaru: Record<string, unknown>;
    alasan: string;
  }) => {
    if (!currentUser) return;
    if (!requireWritableBackend('mengirim pengajuan revisi')) return;
    if (currentUser.role === 'pencatat' && payload.tipe !== 'REVISI_METER' && payload.tipe !== 'RESET_METER') {
      showToast('Akses ditolak. Akun Pencatat hanya dapat mengajukan revisi catatan meter.', 'error', 'Hak Akses Terbatas');
      return;
    }
    const cleanAlasan = String(payload.alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan pengajuan revisi wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const targetUpper = String(payload.targetId || '').trim().toUpperCase();
    const hasDuplicate = revisionRequests.some(
      r => r.status === 'PENDING' && r.tipe === payload.tipe && String(r.targetId || '').trim().toUpperCase() === targetUpper
    );
    if (hasDuplicate) {
      showToast('Masih ada pengajuan revisi yang menunggu persetujuan Admin untuk data ini.', 'warning', 'Menunggu ACC');
      return;
    }

    const now = new Date();
    const randSuffix = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 6).toUpperCase()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
    const idAjuan = `REV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}-${randSuffix}`;
    const cleanLama = stripImageData(payload.dataLama);
    const cleanBaru = stripImageData(payload.dataBaru);
    const newReq: RevisionRequest = {
      idAjuan,
      timestamp: formatTanggal(now),
      tipe: payload.tipe,
      targetId: payload.targetId.trim(),
      namaPelanggan: payload.namaPelanggan.trim(),
      periode: formatPeriode(settings.periodeAktif) || settings.periodeAktif,
      dataLama: cleanLama,
      dataBaru: cleanBaru,
      alasan: cleanAlasan,
      pemohonUsername: currentUser.username,
      pemohonNama: currentUser.namaLengkap,
      pemohonRole: currentUser.role,
      status: 'PENDING'
    };

    const applySeqBefore = appliedSyncSeqRef.current;
    setRevisionRequests(prev => [newReq, ...prev]);
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser.token, {
      action: 'submitRevisionRequest',
      idAjuan,
      tipe: newReq.tipe,
      targetId: newReq.targetId,
      namaPelanggan: newReq.namaPelanggan,
      periode: newReq.periode,
      dataLama: cleanLama,
      dataBaru: cleanBaru,
      alasan: cleanAlasan
    }).then((result) => {
      const sameSession = isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
      if (!sameSession) return;
      if (
        (result.status === 'failed' || result.status === 'rejected') &&
        !result.authRequired &&
        appliedSyncSeqRef.current === applySeqBefore
      ) {
        setRevisionRequests(prev => prev.filter(r => !(r.idAjuan === idAjuan && r.status === 'PENDING')));
      }
      const feedback = resolveAdminWriteFeedback(result, {
        syncedTitle: 'Pengajuan Terkirim',
        syncedMessage: `Menunggu persetujuan Admin untuk ${newReq.namaPelanggan} (${newReq.targetId}).`,
        queuedMessage: `Pengajuan untuk ${newReq.namaPelanggan} (${newReq.targetId}) disimpan di antrean offline menunggu sinkronisasi.`
      });
      if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
      if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
    });
  };

  const applyApprovedRevisionLocally = (req: RevisionRequest, adminNama: string, cleanNote: string) => {
    const d = (req.dataBaru || {}) as Record<string, unknown>;
    const combinedReason = cleanNote ? `${req.alasan} (ACC Admin: ${cleanNote})` : req.alasan;
    const targetUpper = String(req.targetId || '').trim().toUpperCase();

    if (req.tipe === 'REVISI_METER') {
      const existing = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
      const nextMeterKini = d.meterKini !== undefined && Number.isFinite(Number(d.meterKini))
        ? Math.max(0, Number(d.meterKini))
        : (existing?.meterKini ?? 0);
      const nextMeterLalu = d.meterLalu !== undefined && Number.isFinite(Number(d.meterLalu))
        ? Math.max(0, Number(d.meterLalu))
        : (existing?.meterLalu ?? 0);
      void executeReviseMeter(req.targetId, nextMeterKini, nextMeterLalu, combinedReason, undefined, adminNama, true, { skipRemote: true, silent: true });
    } else if (req.tipe === 'RESET_METER') {
      executeResetMeter(req.targetId, combinedReason, { skipRemote: true, silent: true });
    } else if (req.tipe === 'REVISI_BAYAR') {
      const tx = transactions.find(t => t.noTransaksi === req.targetId);
      const nextBayar = d.jumlahBayar !== undefined && Number.isFinite(Number(d.jumlahBayar))
        ? Number(d.jumlahBayar)
        : (tx?.jumlahBayar ?? 0);
      const nextMetode = typeof d.metode === 'string' && d.metode.trim() ? d.metode : (tx?.metode || 'Tunai');
      const nextKasir = typeof d.kasir === 'string' && d.kasir.trim() ? d.kasir : (tx?.kasir || adminNama);
      const nextKeterangan = typeof d.keterangan === 'string' ? d.keterangan : (tx?.keterangan || '');
      executeRevisePayment(req.targetId, nextBayar, nextMetode, nextKasir, nextKeterangan, combinedReason, true, { skipRemote: true, silent: true });
    } else if (req.tipe === 'BATAL_BAYAR') {
      executeCancelPayment(req.targetId, combinedReason, true, { skipRemote: true, silent: true });
    }
  };

  const handleApproveRevisionRequest = async (idAjuan: string, catatanAdmin?: string, konfirmasiLonjakan = false) => {
    if (!requireAdminAction('persetujuan pengajuan revisi')) return;
    if (!requireWritableBackend('menyetujui pengajuan revisi')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    if (hasRemote && typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Persetujuan pengajuan revisi membutuhkan koneksi internet aktif.', 'error', 'Sedang Offline');
      return;
    }
    const req = revisionRequests.find(r => r.idAjuan === idAjuan);
    if (!req || req.status !== 'PENDING') return;
    const adminNama = currentUser?.namaLengkap || 'Admin';
    const ts = formatTanggal(new Date());
    const cleanNote = String(catatanAdmin || '').trim();

    setRevisionRequests(prev =>
      prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'APPROVED', adminNama, adminTimestamp: ts, catatanAdmin: cleanNote || undefined } : r)
    );

    if (!hasRemote) {
      applyApprovedRevisionLocally(req, adminNama, cleanNote);
      showCenterPopup('Pengajuan Disetujui', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) berhasil diterapkan.`);
      return;
    }

    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'approveRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote,
      ...(konfirmasiLonjakan ? { konfirmasiLonjakan: true } : {})
    });
    if (result.status !== 'synced') {
      if (result.status === 'queued') {
        if (result.authRequired) return;
        applyApprovedRevisionLocally(req, adminNama, cleanNote);
        showCenterPopup('Pengajuan Diantrekan', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`, 'queued');
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
      if (result.code === 'LONJAKAN' && !konfirmasiLonjakan) {
        requestConfirm(
          'Konfirmasi Lonjakan Pemakaian',
          `${result.message || 'Pemakaian pada revisi meter melebihi batas wajar.'}\n\nTetap setujui pengajuan revisi untuk ${req.namaPelanggan} (${req.targetId})?`,
          () => { void handleApproveRevisionRequest(idAjuan, catatanAdmin, true); },
          'Ya, Setujui Lonjakan',
          true
        );
        return;
      }
      if (!result.authRequired) {
        showToast(result.message || 'Persetujuan pengajuan gagal dikirim ke server.', 'error', 'Gagal Menyetujui');
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      return;
    }
    if (!hasPendingOfflineActions() && !hasInflightActions()) {
      void pullLatestDataRef.current({ force: true, silent: true });
    }
    showCenterPopup('Pengajuan Disetujui', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) sedang diterapkan.`);
  };

  const handleRejectRevisionRequest = async (idAjuan: string, catatanAdmin?: string) => {
    if (!requireAdminAction('penolakan pengajuan revisi')) return;
    if (!requireWritableBackend('menolak pengajuan revisi')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    if (hasRemote && typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Penolakan pengajuan revisi membutuhkan koneksi internet aktif.', 'error', 'Sedang Offline');
      return;
    }
    const req = revisionRequests.find(r => r.idAjuan === idAjuan);
    if (!req || req.status !== 'PENDING') return;
    const adminNama = currentUser?.namaLengkap || 'Admin';
    const ts = formatTanggal(new Date());
    const cleanNote = String(catatanAdmin || '').trim();

    setRevisionRequests(prev =>
      prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'REJECTED', adminNama, adminTimestamp: ts, catatanAdmin: cleanNote || undefined } : r)
    );

    if (!hasRemote) {
      showCenterPopup('Pengajuan Ditolak', `Pengajuan untuk ${req.namaPelanggan} (${req.targetId}) telah ditolak.`);
      return;
    }

    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'rejectRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote
    });
    if (result.status !== 'synced') {
      if (result.status === 'queued') {
        if (result.authRequired) return;
        showCenterPopup('Penolakan Diantrekan', `Penolakan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`, 'queued');
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
      if (!result.authRequired) {
        showToast(result.message || 'Penolakan pengajuan gagal dikirim ke server.', 'error', 'Gagal Menolak');
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      return;
    }
    showCenterPopup('Pengajuan Ditolak', `Pengajuan untuk ${req.namaPelanggan} (${req.targetId}) telah ditolak.`);
  };

  const handleReconcileCash = async (
    targetAmount: number,
    kategori: string,
    alasan: string,
    konfirmasiSelisihBesar = false
  ): Promise<{ ok: boolean; status?: 'synced' | 'queued' | 'rejected' | 'failed'; message?: string }> => {
    if (!requireAdminAction('rekonsiliasi kas')) {
      return { ok: false, status: 'failed', message: 'Akses rekonsiliasi kas khusus Admin.' };
    }
    if (!requireWritableBackend('menjalankan rekonsiliasi kas')) {
      return { ok: false, status: 'failed', message: 'Backend Apps Script belum siap untuk menyimpan perubahan.' };
    }
    const cleanTarget = Number(targetAmount);
    if (!Number.isSafeInteger(cleanTarget) || cleanTarget < 0) {
      const msg = 'Total kas aktual (Tunai + Transfer) harus berupa bilangan bulat nol atau lebih.';
      showToast(msg, 'error', 'Nominal Tidak Valid');
      return { ok: false, status: 'failed', message: msg };
    }
    const cleanKategori = String(kategori || '').trim();
    const cleanAlasan = String(alasan || '').trim();
    if (cleanKategori.length < 2) {
      const msg = 'Kategori selisih kas wajib dipilih.';
      showToast(msg, 'error', 'Kategori Wajib');
      return { ok: false, status: 'failed', message: msg };
    }
    if (cleanAlasan.length < 10) {
      const msg = 'Alasan penyesuaian kas wajib diisi minimal 10 karakter.';
      showToast(msg, 'error', 'Alasan Terlalu Singkat');
      return { ok: false, status: 'failed', message: msg };
    }
    const periodTxs = filterTransactionsByPeriod(transactions, settings.periodeAktif)
      .filter(t => !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase()));
    const activeTotal = periodTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
    const adjustment = cleanTarget - activeTotal;
    if (!Number.isFinite(adjustment) || adjustment === 0) {
      return { ok: false, status: 'failed', message: 'Tidak ada selisih kas untuk disesuaikan.' };
    }

    const rawBatasSelisih = settings.batasSelisihRekonsiliasi;
    const batasSelisih = typeof rawBatasSelisih === 'number' && Number.isFinite(rawBatasSelisih) && rawBatasSelisih >= 0
      ? Math.round(rawBatasSelisih)
      : 50000;
    const isOverSelisihLimit = Math.abs(adjustment) > batasSelisih;
    if (isOverSelisihLimit && cleanAlasan.length < 15) {
      const msg = `Selisih melebihi batas toleransi (${formatRupiah(batasSelisih)}). Alasan wajib diisi minimal 15 karakter.`;
      showToast(msg, 'error', 'Selisih Melebihi Batas');
      return { ok: false, status: 'failed', message: msg };
    }
    if (isOverSelisihLimit && konfirmasiSelisihBesar !== true) {
      const msg = 'Centang konfirmasi selisih besar terlebih dahulu sebelum menyimpan.';
      showToast(msg, 'error', 'Konfirmasi Diperlukan');
      return { ok: false, status: 'failed', message: msg };
    }

    const now = new Date();
    const requestId = (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10)).padEnd(8, '0').slice(0, 8);
    const stampParts = formatTanggal(now).match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
    const stamp = stampParts
      ? `${stampParts[1]}${stampParts[2]}${stampParts[3]}-${stampParts[4]}${stampParts[5]}${stampParts[6]}`
      : `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const noTransaksi = `REKONSILIASI-${stamp}-${requestId}`;
    const keterangan = `[${cleanKategori}] ${cleanAlasan}`;
    const petugas = currentUser?.namaLengkap || 'Admin';
    const adjustmentTx: PaymentTransaction = {
      noTransaksi,
      tanggal: formatTanggal(now),
      idPelanggan: 'SYS',
      namaPelanggan: 'Sistem Rekonsiliasi Kas',
      totalTagihan: 0,
      jumlahBayar: adjustment,
      sisaTunggakan: 0,
      statusPembayaran: 'LUNAS',
      keterangan,
      metode: 'PENYESUAIAN',
      kasir: petugas
    };
    const applySeqBefore = appliedSyncSeqRef.current;
    if (pendingBalanceDraftRef.current) {
      pendingBalanceDraftRef.current = {
        ...pendingBalanceDraftRef.current,
        transactions: [adjustmentTx, ...pendingBalanceDraftRef.current.transactions]
      };
    }
    setTransactions(prev => [adjustmentTx, ...prev]);
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(
      syncConfig.webAppUrl,
      currentUser?.token,
      {
        action: 'reconcileCash',
        noTransaksi,
        targetKas: cleanTarget,
        expectedTotalKasTercatat: activeTotal,
        kategori: cleanKategori,
        alasan: cleanAlasan,
        keterangan,
        petugas,
        konfirmasiSelisihBesar: isOverSelisihLimit && konfirmasiSelisihBesar === true
      },
      { allowQueue: false }
    );
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) {
      return { ok: false, status: 'failed', message: 'Sesi pengguna berubah saat menyimpan rekonsiliasi.' };
    }
    if (
      (result.status === 'failed' || result.status === 'rejected') &&
      !result.authRequired &&
      appliedSyncSeqRef.current === applySeqBefore
    ) {
      if (pendingBalanceDraftRef.current) {
        pendingBalanceDraftRef.current = {
          ...pendingBalanceDraftRef.current,
          transactions: removeOptimisticTransactionById(pendingBalanceDraftRef.current.transactions, noTransaksi)
        };
      }
      setTransactions(prev => removeOptimisticTransactionById(prev, noTransaksi));
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Rekonsiliasi Kas Tersimpan',
      syncedMessage: `Kas disesuaikan menuju ${formatRupiah(cleanTarget)}`,
      queuedMessage: `Penyesuaian kas menuju ${formatRupiah(cleanTarget)} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
    if (result.status === 'synced') {
      return { ok: true, status: 'synced', message: `Penyesuaian kas berhasil disimpan menuju ${formatRupiah(cleanTarget)}.` };
    }
    if (result.status === 'queued' && !result.authRequired) {
      return { ok: true, status: 'queued', message: `Penyesuaian kas menuju ${formatRupiah(cleanTarget)} disimpan ke antrean offline menunggu sinkronisasi.` };
    }
    return {
      ok: false,
      status: result.status === 'rejected' ? 'rejected' : 'failed',
      message: result.message || 'Gagal mencatat penyesuaian rekonsiliasi kas.'
    };
  };

  const handleArchiveCurrentPeriod = () => {
    const snapshot = createSnapshotFromState(settings, customers, meterRecords, transactions, 'manual');
    setPeriodReports(prev => [snapshot, ...prev.filter(r => r.id !== snapshot.id && r.periode !== snapshot.periode)]);
    showToast(`Snapshot laporan periode "${snapshot.periode}" diarsipkan.`, 'success', 'Arsip Tersimpan');
  };

  const handleConfirmRollover = async (newPeriodName: string) => {
    if (!requireAdminAction('pergantian periode bulanan')) return;
    if (!requireWritableBackend('menutup periode bulanan')) return;
    if (pendingSyncCount > 0 || isAutoSyncing || hasAnyPendingOfflineActions() || hasInflightActions()) {
      showToast('Tutup periode dibatalkan karena masih ada antrean offline (termasuk antrean akun lain atau karantina) atau proses sinkronisasi yang sedang berjalan.', 'warning', 'Sinkronisasi Belum Selesai');
      return;
    }
    if (getDeadLetterCountForCurrentUser() > 0) {
      showToast('Tutup periode dibatalkan karena masih ada aksi offline yang ditolak server. Periksa dan selesaikan daftar aksi ditolak terlebih dahulu.', 'warning', 'Aksi Ditolak Belum Selesai');
      return;
    }
    const pendingRevisionCount = revisionRequests.filter(r => r.status === 'PENDING').length;
    if (pendingRevisionCount > 0) {
      showToast(`Tutup periode dibatalkan karena masih ada ${pendingRevisionCount} pengajuan revisi berstatus PENDING. Setujui atau tolak seluruh ajuan terlebih dahulu.`, 'warning', 'Revisi Menunggu Persetujuan');
      return;
    }
    const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const currentPeriod = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
    const currentParts = currentPeriod.split(/\s+/);
    const monthIndex = monthNames.findIndex(name => name.toLowerCase() === currentParts[0]?.toLowerCase());
    if (monthIndex < 0 || !/^\d{4}$/.test(currentParts[1] || '')) {
      showToast('Format periode aktif tidak valid. Periksa SETTING!B3.', 'error', 'Gagal Tutup Periode');
      return;
    }
    const nextMonthIndex = (monthIndex + 1) % 12;
    const nextYear = Number(currentParts[1]) + (nextMonthIndex === 0 ? 1 : 0);
    const expectedPeriod = `${monthNames[nextMonthIndex]} ${nextYear}`;
    const cleanNewPeriod = formatPeriode(newPeriodName) || newPeriodName.trim();
    if (cleanNewPeriod.toLowerCase() !== expectedPeriod.toLowerCase()) {
      showToast(`Periode baru harus "${expectedPeriod}".`, 'error', 'Periode Tidak Valid');
      return;
    }

    const hasRemote = Boolean((syncConfig.webAppUrl || '').trim());
    if (hasRemote) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showToast('Tutup periode membutuhkan koneksi online agar server Google Sheets dapat mengarsipkan data terlebih dahulu.', 'warning', 'Koneksi Offline');
        return;
      }
      if (!currentUser?.token) {
        showToast('Sesi login server tidak tersedia. Silakan login ulang secara online sebagai Admin.', 'warning', 'Sesi Diperlukan');
        return;
      }
      const rolloverRes = await sendOrQueueActionWithResult(
        syncConfig.webAppUrl,
        currentUser.token,
        {
          action: 'rolloverPeriod',
          periodeSebelum: settings.periodeAktif,
          periodeBaru: cleanNewPeriod
        },
        { allowQueue: false }
      );
      if (rolloverRes.status !== 'synced') {
        if (!rolloverRes.authRequired) {
          showToast(
            rolloverRes.message || 'Tutup periode di server belum selesai atau ditolak. Periode lokal belum dimajukan.',
            'warning',
            'Tutup Periode Tertunda'
          );
        }
        return;
      }
    }

    const closingSnapshot = createSnapshotFromState(settings, customers, meterRecords, transactions, 'rollover');
    setPeriodReports(prev => [closingSnapshot, ...prev.filter(r => r.id !== closingSnapshot.id && r.periode !== closingSnapshot.periode)]);

    setCustomers(prev => prev.map(c => {
      const cKey = String(c.id || '').trim().toUpperCase();
      const mRec = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === cKey);
      const newMeterAwal = mRec && mRec.isRecorded ? mRec.meterKini : c.meterAwal;
      const unpaidBalance = mRec ? Math.max(0, mRec.totalTagihan - (mRec.terbayar || 0)) : c.tunggakan;
      return { ...c, meterAwal: newMeterAwal, tunggakan: unpaidBalance, status: unpaidBalance <= 0 ? 'LUNAS' : 'BELUM LUNAS' };
    }));

    setMeterRecords(prev => prev.map(m => {
      const newAwal = m.isRecorded ? m.meterKini : m.meterLalu;
      const unpaidBalance = Math.max(0, m.totalTagihan - (m.terbayar || 0));
      return { ...m, meterLalu: newAwal, meterKini: newAwal, pemakaian: 0, tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: unpaidBalance, totalTagihan: unpaidBalance, status: unpaidBalance > 0 ? 'BELUM LUNAS' : 'BELUM INPUT', terbayar: 0, sisaTagihan: unpaidBalance, isRecorded: false, fotoMeter: undefined, fotoUrl: undefined, isRevised: false, revisionCount: 0 };
    }));

    appliedSyncSeqRef.current += 1;
    pendingBalanceDraftRef.current = null;
    latestMeterOpRef.current.clear();
    customerMeterVersionRef.current.clear();
    customerPaymentVersionRef.current.clear();
    setSettings(prev => ({ ...prev, periodeAktif: cleanNewPeriod }));
    setIsRolloverModalOpen(false);
    showToast(`Periode beralih ke "${cleanNewPeriod}".`, 'success', 'Pergantian Berhasil');
  };

  const handleSelectCustomerForPayment = (customerId: string) => {
    if (currentUser?.role === 'pencatat') return;
    setTargetCustomerId(customerId);
    setActiveTab('pembayaran');
  };
  const handleOpenMeterModal = (customerId?: string) => { if (customerId) setTargetCustomerId(customerId); setActiveTab('input_meter'); };
  const handlePrintReceipt = (tx: PaymentTransaction) => { setActiveReceiptTx(tx); setIsReceiptModalOpen(true); };
  const handleDownloadSheet = async () => {
    try {
      const { downloadGoogleSheetsTemplate } = await import('./utils/sheetGenerator');
      await downloadGoogleSheetsTemplate(settings, customers, meterRecords, transactions);
    } catch {
      showToast(
        'Modul ekspor template Excel gagal dimuat atau diproses. Pastikan koneksi tersedia lalu coba lagi.',
        'error',
        'Export Template Gagal'
      );
    }
  };

  const buildLatestCheckpoint = (): CheckpointSnapshot => ({
    savedAt: new Date().toISOString(),
    settings: { ...settings, periodeAktif: formatPeriode(settings.periodeAktif) || settings.periodeAktif },
    customers: customers.map(c => ({ ...c })), meterRecords: meterRecords.map(m => ({ ...m })), transactions: transactions.map(t => ({ ...t })),
    periodReports: periodReports.map(p => ({ ...p, periode: formatPeriode(p.periode) || p.periode })), syncConfig: { ...syncConfig }
  });

  const formatResetBackupFilename = (date = new Date()): string => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `BACKUP_SEBELUM_RESET_AMS_${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}.json`;
  };

  const triggerJsonBackupDownload = (fileName?: string, updateCheckpoint = false, includeSyncUrl = false): string => {
    const latestSnapshot = buildLatestCheckpoint();
    if (updateCheckpoint) {
      setCheckpoint(latestSnapshot);
    }
    const backupSyncConfig = (() => {
      const sc = latestSnapshot.syncConfig;
      if (!sc) return undefined;
      if (includeSyncUrl) return sc;
      const { webAppUrl: _omittedWebAppUrl, ...safeSyncConfig } = sc;
      return { ...safeSyncConfig, webAppUrl: '' };
    })();
    const backupData = {
      settings: latestSnapshot.settings,
      customers: latestSnapshot.customers,
      meterRecords: latestSnapshot.meterRecords,
      transactions: latestSnapshot.transactions,
      revisionRequests,
      periodReports: latestSnapshot.periodReports,
      syncConfig: backupSyncConfig,
      exportedAt: latestSnapshot.savedAt,
      historyScope: hasOlderHistory ? 'partial_recent' : 'complete',
      historyRangeNote: hasOlderHistory
        ? 'Sebagian (3 bulan terakhir). Muat seluruh riwayat sebelum mengekspor untuk cadangan lengkap.'
        : 'Lengkap'
    };
    const periodSlug = (latestSnapshot.settings.periodeAktif || 'Backup').replace(/\s+/g, '_');
    const resolvedName = fileName || `Backup_AIR_System_${periodSlug}_${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = resolvedName;
    a.className = 'hidden';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return resolvedName;
  };

  const handleExportJson = (includeSyncUrl = false) => {
    triggerJsonBackupDownload(undefined, true, includeSyncUrl);
    if (hasOlderHistory) {
      showToast(
        'File JSON berhasil diunduh, tetapi hanya memuat riwayat terbaru (3 bulan terakhir). Muat semua riwayat di menu Riwayat/Laporan untuk cadangan lengkap.',
        'warning',
        'Export Sebagian'
      );
      return;
    }
    showToast(
      includeSyncUrl
        ? 'File JSON cadangan (termasuk URL koneksi Apps Script) berhasil diunduh.'
        : 'File JSON cadangan berhasil diunduh tanpa URL koneksi Apps Script.',
      'success',
      'Export Sukses'
    );
  };

  const handleImportJson = (rawInput: string) => {
    if (!requireAdminAction('impor data JSON')) return;
    if (!requireWritableBackend('mengimpor data JSON')) return;
    const MAX_IMPORT_JSON_CHARS = 5_000_000;
    if (rawInput.length > MAX_IMPORT_JSON_CHARS) {
      showToast('Ukuran file JSON melebihi batas maksimal 5 MB.', 'error', 'Ukuran Terlalu Besar');
      return;
    }
    const isNonNegFinite = (val: unknown): val is number =>
      typeof val === 'number' && Number.isFinite(val) && val >= 0;
    try {
      const cleaned = rawInput.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const data = JSON.parse(cleaned);
      if (data && Array.isArray(data.customers) && data.settings && typeof data.settings === 'object') {
        const rawTarif = data.settings.tarifDefault;
        if (rawTarif !== undefined && !(typeof rawTarif === 'number' && Number.isFinite(rawTarif) && rawTarif > 0)) {
          showToast('Nilai tarifDefault pada file JSON tidak valid (harus angka positif).', 'error', 'Format Salah');
          return;
        }
        const normalizedSettings: SystemSettings = {
          ...INITIAL_SETTINGS,
          ...data.settings,
          tarifDefault: rawTarif !== undefined ? rawTarif : INITIAL_SETTINGS.tarifDefault,
          periodeAktif: formatPeriode(data.settings.periodeAktif) || INITIAL_SETTINGS.periodeAktif
        };
        let invalidSkipped = 0;
        const cleanCustomers: Customer[] = [];
        for (const rawCust of data.customers as unknown[]) {
          if (!rawCust || typeof rawCust !== 'object') {
            invalidSkipped += 1;
            continue;
          }
          const c = rawCust as Customer;
          const id = String(c.id || '').trim();
          const nama = String(c.nama || '').trim();
          if (!id || !nama || !isNonNegFinite(c.meterAwal) || !isNonNegFinite(c.tunggakan)) {
            invalidSkipped += 1;
            continue;
          }
          cleanCustomers.push({ ...c, id, nama });
        }
        if (cleanCustomers.length === 0 && data.customers.length > 0) {
          showToast('Tidak ada data pelanggan valid di dalam file JSON.', 'error', 'Format Salah');
          return;
        }
        const rawMeters = Array.isArray(data.meterRecords) ? data.meterRecords : [];
        const incomingMeters: MeterRecord[] = [];
        for (const rawM of rawMeters as unknown[]) {
          if (!rawM || typeof rawM !== 'object') {
            invalidSkipped += 1;
            continue;
          }
          const m = rawM as MeterRecord;
          const id = String(m.id || '').trim();
          const hasMeterKini = m.meterKini !== null && m.meterKini !== undefined;
          const meterKiniInvalid = hasMeterKini && (!isNonNegFinite(m.meterKini) || Number(m.meterKini) < Number(m.meterLalu));
          if (!id || !isNonNegFinite(m.meterLalu) || meterKiniInvalid) {
            invalidSkipped += 1;
            continue;
          }
          incomingMeters.push({ ...m, id });
        }
        const reconciled = reconcileBalancesByCustomerAuthority({
          customers: cleanCustomers,
          meterRecords: incomingMeters,
          defaultTarif: normalizedSettings.tarifDefault,
          createMissingMeters: true
        });
        const dupSkipped = reconciled.duplicatesSkipped;
        const reconciledCustomers = reconciled.customers;
        const finalMeters = reconciled.meterRecords;

        let cleanTxs: PaymentTransaction[] | null = null;
        if (data.transactions !== undefined) {
          if (!Array.isArray(data.transactions)) {
            showToast('Bagian transactions pada file JSON harus berupa array.', 'error', 'Format Salah');
            return;
          }
          const seenTxNos = new Set<string>();
          cleanTxs = [];
          for (const rawTx of data.transactions as unknown[]) {
            if (!rawTx || typeof rawTx !== 'object') {
              invalidSkipped += 1;
              continue;
            }
            const t = rawTx as PaymentTransaction;
            const txNo = String(t.noTransaksi || '').trim();
            const txKey = txNo.toUpperCase();
            if (!txNo || seenTxNos.has(txKey) || !isNonNegFinite(t.jumlahBayar)) {
              invalidSkipped += 1;
              continue;
            }
            seenTxNos.add(txKey);
            cleanTxs.push({ ...t, noTransaksi: txNo, tanggal: formatTanggal(t.tanggal) || t.tanggal });
          }
        }

        let cleanRevs: RevisionRequest[] | null = null;
        if (data.revisionRequests !== undefined) {
          if (!Array.isArray(data.revisionRequests)) {
            showToast('Bagian revisionRequests pada file JSON harus berupa array.', 'error', 'Format Salah');
            return;
          }
          const filteredRevs = data.revisionRequests.filter(
            (r: unknown): r is RevisionRequest => {
              if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
              const rec = r as Record<string, unknown>;
              return typeof rec.idAjuan === 'string' && rec.idAjuan.trim().length > 0;
            }
          );
          invalidSkipped += data.revisionRequests.length - filteredRevs.length;
          cleanRevs = filteredRevs;
        }

        let cleanReports: ArchivedPeriodReport[] | null = null;
        if (data.periodReports !== undefined) {
          if (!Array.isArray(data.periodReports)) {
            showToast('Bagian periodReports pada file JSON harus berupa array.', 'error', 'Format Salah');
            return;
          }
          cleanReports = [];
          for (const rawRep of data.periodReports as unknown[]) {
            if (!rawRep || typeof rawRep !== 'object' || Array.isArray(rawRep)) {
              showToast('Terdapat entri tidak valid di dalam periodReports. Impor dibatalkan agar data tidak setengah berubah.', 'error', 'Format Salah');
              return;
            }
            const r = rawRep as ArchivedPeriodReport;
            if (!r.periode || typeof r.periode !== 'string') {
              showToast('Entri periodReports tidak memiliki periode valid. Impor dibatalkan.', 'error', 'Format Salah');
              return;
            }
            const repSeenTxNos = new Set<string>();
            const repTxs: PaymentTransaction[] = [];
            if (Array.isArray(r.transactions)) {
              for (const rawRepTx of r.transactions as unknown[]) {
                if (!rawRepTx || typeof rawRepTx !== 'object' || Array.isArray(rawRepTx)) {
                  invalidSkipped += 1;
                  continue;
                }
                const rt = rawRepTx as PaymentTransaction;
                const rtNo = String(rt.noTransaksi || '').trim();
                const rtKey = rtNo.toUpperCase();
                if (!rtNo || repSeenTxNos.has(rtKey) || !isNonNegFinite(rt.jumlahBayar)) {
                  invalidSkipped += 1;
                  continue;
                }
                repSeenTxNos.add(rtKey);
                repTxs.push({ ...rt, noTransaksi: rtNo, tanggal: formatTanggal(rt.tanggal) || rt.tanggal });
              }
            }
            cleanReports.push({ ...r, periode: formatPeriode(r.periode) || r.periode, transactions: repTxs });
          }
        }

        let restoredSyncConfig: typeof syncConfig | null = null;
        if (data.syncConfig !== undefined) {
          if (!data.syncConfig || typeof data.syncConfig !== 'object' || Array.isArray(data.syncConfig)) {
            showToast('Bagian syncConfig pada file JSON tidak valid. Impor dibatalkan.', 'error', 'Format Salah');
            return;
          }
          const currentActiveUrl = (syncConfig.webAppUrl || '').trim();
          const importedUrl = typeof data.syncConfig.webAppUrl === 'string' ? data.syncConfig.webAppUrl.trim() : '';
          const safeImportedUrl = isValidGasWebAppUrl(importedUrl) ? importedUrl : '';
          restoredSyncConfig = {
            ...data.syncConfig,
            webAppUrl: currentActiveUrl ? syncConfig.webAppUrl : safeImportedUrl
          };
        }

        const storageWrites: Array<[string, string]> = [
          [STORAGE_KEY_SETTINGS, JSON.stringify(normalizedSettings)],
          [STORAGE_KEY_CUSTOMERS, JSON.stringify(reconciledCustomers)],
          [STORAGE_KEY_METERS, JSON.stringify(finalMeters)],
        ];
        if (cleanTxs !== null) storageWrites.push([STORAGE_KEY_TRANSACTIONS, JSON.stringify(cleanTxs)]);
        if (cleanRevs !== null) storageWrites.push([STORAGE_KEY_REVISION_REQUESTS, JSON.stringify(cleanRevs)]);
        if (cleanReports !== null) storageWrites.push([STORAGE_KEY_PERIOD_REPORTS, JSON.stringify(cleanReports)]);
        if (restoredSyncConfig !== null) storageWrites.push([STORAGE_KEY_SYNC, JSON.stringify(restoredSyncConfig)]);

        const prevStorage = new Map<string, string | null>();
        for (const [key] of storageWrites) {
          try {
            prevStorage.set(key, localStorage.getItem(key));
          } catch {
            prevStorage.set(key, null);
          }
        }
        for (const [key, val] of storageWrites) {
          if (!safeSetLocalStorage(key, val)) {
            // Rollback previously written keys so local storage stays consistent
            for (const [rbKey, rbVal] of prevStorage.entries()) {
              try {
                if (rbVal === null) localStorage.removeItem(rbKey);
                else localStorage.setItem(rbKey, rbVal);
              } catch {
                // ignore rollback failure
              }
            }
            showToast('Penyimpanan lokal perangkat penuh. Impor JSON dibatalkan agar data tidak terpotong.', 'error', 'Gagal Menyimpan');
            return;
          }
        }

        appliedSyncSeqRef.current += 1;
        latestMeterOpRef.current.clear();
        customerMeterVersionRef.current.clear();
        customerPaymentVersionRef.current.clear();
        pendingBalanceDraftRef.current = null;
        setSettings(normalizedSettings);
        setCustomers(reconciledCustomers);
        setMeterRecords(finalMeters);
        if (cleanTxs !== null) {
          pendingOptimisticPaymentsRef.current.clear();
          setTransactions(cleanTxs);
        }
        if (cleanRevs !== null) {
          setRevisionRequests(cleanRevs);
        }
        if (cleanReports !== null) {
          setPeriodReports(cleanReports);
        }
        if (restoredSyncConfig !== null) {
          setSyncConfig(restoredSyncConfig);
        }
        setTargetCustomerId('');
        setPendingLocalRestore(true);
        const totalSkipped = dupSkipped + invalidSkipped;
        const skippedNote = totalSkipped > 0 ? `, ${totalSkipped} duplikat/tidak valid dilewati` : '';
        showToast(
          `Data berhasil dipulihkan ke penyimpanan lokal (${reconciledCustomers.length} pelanggan${skippedNote}). Sinkronisasi otomatis dijeda agar data lokal tidak tertimpa. Buka menu Sinkronisasi untuk memilih "Kirim ke Spreadsheet" atau "Tarik Data Server".`,
          'info',
          'Pemulihan Lokal Sukses'
        );
      } else { showToast('Format JSON tidak sesuai standar.', 'error', 'Format Salah'); }
    } catch { showToast('Gagal membaca JSON cadangan.', 'error', 'Gagal'); }
  };

  const handleResetDefault = async (adminPassword: string): Promise<{ success: boolean; message: string }> => {
    const deniedMsg = 'Verifikasi gagal: Password Admin salah atau akses ditolak.';
    if (!currentUser || !isAdmin) {
      return { success: false, message: deniedMsg };
    }
    if (!adminPassword) {
      return { success: false, message: 'Password Admin wajib diisi.' };
    }
    if (hasAnyPendingOfflineActions()) {
      return {
        success: false,
        message: 'Reset dibatalkan karena masih ada antrean data offline di perangkat ini (termasuk milik akun lain atau item karantina). Selesaikan sinkronisasi terlebih dahulu.'
      };
    }

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );

    let backupFileName = '';
    if (!hasRemote) {
      const localTarget = users.find(
        u => u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
      );
      const inlineHash = typeof (currentUser as AuthSessionUser & { passwordHash?: string }).passwordHash === 'string'
        ? (currentUser as AuthSessionUser & { passwordHash?: string }).passwordHash!
        : '';
      const storedHash = (inlineHash || localTarget?.passwordHash || '').trim();
      if (!storedHash || (localTarget && localTarget.role !== 'admin')) {
        return { success: false, message: deniedMsg };
      }

      const candidateUser: AppUser = localTarget
        ? { ...localTarget, passwordHash: storedHash }
        : {
            id: currentUser.id,
            username: currentUser.username,
            role: currentUser.role,
            namaLengkap: currentUser.namaLengkap,
            passwordHash: storedHash
          };
      const isLocalMatch = await verifyLocalUserPassword(adminPassword, candidateUser);
      if (!isSameSession()) {
        return { success: false, message: 'Sesi telah berubah. Reset lokal dibatalkan.' };
      }

      if (!isLocalMatch) {
        return { success: false, message: deniedMsg };
      }
      // Unduh cadangan JSON sebelum data lokal dihapus
      backupFileName = triggerJsonBackupDownload(formatResetBackupFilename(), false, true);
    } else {
      if (!requireWritableBackend('mereset data sistem')) {
        return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { success: false, message: 'Reset data memerlukan koneksi internet (online) saat terhubung ke Google Sheets.' };
      }
      const sessionToken = currentUser.token || '';
      if (!sessionToken) {
        return { success: false, message: 'Sesi login tidak aktif. Silakan login ulang terlebih dahulu.' };
      }
      try {
        // Tahap 1: verifikasi password Admin di server sebelum mengunduh file cadangan penuh ke perangkat
        const { ok: verifyOk, status: verifyStatus, data: verifyData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'resetAllData',
              sessionToken,
              adminUsername: currentUser.username,
              adminPassword,
              verifyOnly: true
            })
          },
          FETCH_TIMEOUT_MS.short,
          { requireOk: true }
        );
        if (!isSameSession()) {
          return { success: false, message: 'Sesi telah berubah. Reset data dibatalkan.' };
        }
        if (!verifyOk) {
          throw new Error(`HTTP ${verifyStatus}`);
        }
        if (verifyData && verifyData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: verifyData.message || 'Sesi login telah berakhir. Silakan login kembali.' };
        }
        if (!verifyData || verifyData.status !== 'success') {
          return { success: false, message: (verifyData && verifyData.message) || deniedMsg };
        }

        // Tahap 2: unduh cadangan JSON lokal SEBELUM server menghapus data
        backupFileName = triggerJsonBackupDownload(formatResetBackupFilename(), false, true);

        const { ok, status, data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'resetAllData',
              sessionToken,
              adminUsername: currentUser.username,
              adminPassword
            })
          },
          FETCH_TIMEOUT_MS.long,
          { requireOk: true }
        );
        if (!isSameSession()) {
          return { success: false, message: 'Sesi telah berubah. Pembersihan data lokal dibatalkan.' };
        }
        if (!ok) {
          throw new Error(`HTTP ${status}`);
        }
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir. Silakan login kembali.' };
        }
        if (!resData || resData.status !== 'success') {
          return { success: false, message: (resData && resData.message) || deniedMsg };
        }
        if (typeof resData.dataVersion === 'number' && Number.isFinite(resData.dataVersion)) {
          serverDataVersionRef.current = resData.dataVersion;
        }
        pendingVersionPullRef.current = false;
        lastPullTimestampRef.current = Date.now();
      } catch (err: any) {
        return {
          success: false,
          message: err?.name === 'AbortError'
            ? 'Waktu tunggu habis saat mereset data (30 detik). Periksa status server sebelum mengulang.'
            : `Gagal koneksi ke server: ${err?.message || 'periksa internet Anda.'}`
        };
      }
    }

    if (!isSameSession()) {
      return { success: false, message: 'Sesi telah berubah. Pembersihan data lokal dibatalkan.' };
    }

    try {
      [
        STORAGE_KEY_CUSTOMERS,
        STORAGE_KEY_METERS,
        STORAGE_KEY_TRANSACTIONS,
        STORAGE_KEY_PERIOD_REPORTS,
        STORAGE_KEY_CHECKPOINT,
        STORAGE_KEY_REVISION_REQUESTS,
        'air_system_customers_v5',
        'air_system_meters_v5',
        'air_system_transactions_v5',
        'air_system_period_reports_v5',
        'air_system_checkpoint_v5'
      ].forEach(key => localStorage.removeItem(key));
    } catch {}
    clearOfflineQueue(false);
    clearOfflineDeadLetters(false);
    setDeadLetterCount(0);
    clearPrivatePhotoCache();
    void clearAllOfflineMeterPhotos();

    setCustomers(INITIAL_CUSTOMERS);
    setMeterRecords(INITIAL_METER_RECORDS);
    setTransactions(INITIAL_TRANSACTIONS);
    setRevisionRequests([]);
    setPeriodReports(INITIAL_PERIOD_REPORTS);
    setHasAllHistoryLoaded(false);
    setHasOlderHistory(false);
    setCheckpoint(null);
    setTargetCustomerId('');
    setLastConfirmedPayment(null);
    appliedSyncSeqRef.current += 1;
    setPendingLocalRestore(false);
    pendingBalanceDraftRef.current = null;
    latestMeterOpRef.current.clear();
    customerMeterVersionRef.current.clear();
    customerPaymentVersionRef.current.clear();
    inFlightPaymentsRef.current.clear();
    pendingOptimisticPaymentsRef.current.clear();
    rolledBackTxIdsRef.current.clear();
    setIsSubmittingPayment(false);
    setActiveReceiptTx(null);
    setIsReceiptModalOpen(false);
    setIsRolloverModalOpen(false);
    setIsReconciliationModalOpen(false);

    showToast(`Seluruh data operasional berhasil direset total. Cadangan tersimpan di ${backupFileName}.`, 'success', 'Reset Berhasil');
    return { success: true, message: 'Seluruh data operasional berhasil direset total.' };
  };

  const unpaidCustomersCount = customers.filter(c => c.status === 'BELUM LUNAS').length;

  const outdatedBackendBanner = isBackendOutdated ? (
    <div
      role="alert"
      className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5"
    >
      <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-start sm:items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
          <p className="leading-snug">
            <strong className="font-bold text-amber-200">Backend Apps Script perlu diperbarui ke versi terbaru</strong>{' '}
            (terdeteksi {backendApiVersion && backendApiVersion > 0 ? `v${backendApiVersion}` : 'versi lama'}, dibutuhkan v{REQUIRED_API_VERSION}). Aksi tulis sementara dinonaktifkan.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isCheckingApiVersion}
            onClick={() => void checkBackendVersion(syncConfig.webAppUrl)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-semibold disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingApiVersion ? 'animate-spin' : ''}`} />
            <span>{isCheckingApiVersion ? 'Memeriksa...' : 'Cek Ulang'}</span>
          </button>
          {currentUser && isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('apps_script')}
              className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold transition-colors"
            >
              Buka Kode Script
            </button>
          )}
        </div>
      </div>
    </div>
  ) : null;

  const swUpdateBanner = swUpdateAvailable ? (
    <div
      role="status"
      className="w-full bg-cyan-950/95 border-b border-cyan-500/60 text-cyan-100 px-4 sm:px-6 py-2.5"
    >
      <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <p className="leading-snug">
          <strong className="font-bold text-cyan-200">Versi aplikasi baru tersedia.</strong>{' '}
          Muat ulang saat pekerjaan Anda selesai untuk mengaktifkan pembaruan.
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSwUpdateAvailable(false)}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold transition-colors"
          >
            Nanti
          </button>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('ams-sw-apply-update'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (!currentUser) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-950">
        {swUpdateBanner}
        {outdatedBackendBanner}
        <div className="flex-1">
          <LoginView
            webAppUrl={syncConfig.webAppUrl}
            localUsers={users}
            onLoginSuccess={handleLoginSuccess}
            onSaveWebAppUrl={(url) =>
              setSyncConfig(prev => ({
                ...prev,
                webAppUrl: url.trim(),
                status: url.trim() ? 'connected' : 'disconnected'
              }))
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <div className="sticky top-0 z-40">
        {swUpdateBanner}
        {outdatedBackendBanner}
        {deadLetterCount > 0 && (
          <div
            role="alert"
            className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5"
          >
            <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start sm:items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <p className="leading-snug">
                  <strong className="font-bold text-amber-200">{deadLetterCount} aksi offline ditolak server</strong>{' '}
                  dan gagal disinkronkan. Tarik ulang data server untuk menyelaraskan tampilan.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const deadItems = getDeadLettersForCurrentUser();
                    let moved = 0;
                    for (const item of deadItems) {
                      if (retryDeadLetterItem({ at: item.at, action: item.action })) {
                        moved++;
                      }
                    }
                    setDeadLetterCount(getDeadLetterCountForCurrentUser());
                    if (moved > 0) {
                      showToast(`${moved} aksi dikembalikan ke antrean untuk dikirim ulang.`, 'info', 'Coba Ulang Antrean');
                      void flushOfflineActions(syncConfig.webAppUrl, currentUser?.token);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-200 border border-emerald-500/40 font-semibold shrink-0 transition-colors"
                >
                  <span>Coba Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const json = exportDeadLettersJson();
                    const blob = new Blob([json], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `Aksi_Ditolak_AMS_${new Date().toISOString().slice(0, 10)}.json`;
                    a.className = 'hidden';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-200 border border-amber-500/40 font-semibold shrink-0 transition-colors"
                >
                  <span>Unduh Daftar</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const deadItems = getDeadLettersForCurrentUser();
                    const summary = formatDeadLetterSummary(deadItems);
                    requestConfirm(
                      'Konfirmasi Hapus Daftar Aksi Ditolak',
                      `Tindakan ini akan menghapus ${deadItems.length || deadLetterCount} catatan aksi offline yang ditolak (beserta foto yatim terkait) lalu menarik ulang data terbaru dari server.\n\n${summary}`,
                      () => {
                        clearOfflineDeadLetters();
                        setDeadLetterCount(getDeadLetterCountForCurrentUser());
                        void pullLatestDataFromCloud({ force: true, silent: false });
                      },
                      'Hapus & Tarik Ulang',
                      true
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold shrink-0 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tarik Ulang Data Server</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {unownedQueueCount > 0 && (
          <div
            role="alert"
            className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5"
          >
            <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start sm:items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <p className="leading-snug">
                  <strong className="font-bold text-amber-200">{unownedQueueCount} antrean offline tanpa pemilik akun</strong>{' '}
                  dikarantina dan tidak dikirim otomatis demi keamanan identitas petugas. Hubungi Admin untuk pemeriksaan manual.
                </p>
              </div>
            </div>
          </div>
        )}
        {isAdmin && hasPendingLocalRestore && (
          <div
            className="w-full bg-amber-950/95 border-b border-amber-500/40 text-amber-100 px-4 py-2.5"
            role="status"
            aria-live="polite"
          >
            <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start sm:items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <p className="leading-snug">
                  <strong className="font-bold text-amber-200">Restore backup lokal belum disinkronkan.</strong>{' '}
                  Sinkronisasi otomatis dijeda agar data lokal tidak tertimpa server tanpa persetujuan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsSyncModalOpen(true)}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition-colors cursor-pointer"
                >
                  Buka Sinkronisasi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    requestConfirm(
                      'Tarik Data Server?',
                      'Data hasil restore backup lokal akan diganti dengan data terbaru dari server Google Sheets.',
                      () => { void pullLatestDataFromCloud({ force: true, silent: false }); },
                      'Ya, Tarik Data Server',
                      true
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-100 border border-amber-500/40 font-semibold transition-colors cursor-pointer"
                >
                  Tarik Data Server
                </button>
              </div>
            </div>
          </div>
        )}
        <Header
          settings={settings}
          currentUser={currentUser}
          onLogout={handleLogout}
          isSyncing={isAutoSyncing}
          onManualSync={() => {
            if (isAdmin && hasPendingLocalRestoreRef.current) {
              requestConfirm(
                'Restore Lokal Belum Dikirim',
                'Sinkronisasi manual akan mengganti hasil restore backup lokal dengan data server. Lanjutkan menarik data server?',
                () => { void pullLatestDataFromCloud({ force: true, silent: false }); },
                'Ya, Ganti dengan Data Server',
                true
              );
              return;
            }
            void pullLatestDataFromCloud({ force: true, silent: false });
          }}
          pendingSyncCount={pendingSyncCount}
        />
      </div>
      <div className="flex-1 flex w-full max-w-[1600px] mx-auto">
        <Navigation activeTab={activeTab} onSelectTab={setActiveTab} unpaidCount={unpaidCustomersCount} userRole={currentUser.role} onLogout={handleLogout} />
        <main className="flex-1 min-w-0 w-full p-4 md:p-6 lg:p-8 pb-24 md:pb-8">
          <ErrorBoundary resetKey={activeTab}>
            <Suspense fallback={<div className="p-6 text-slate-400 text-sm">Memuat halaman...</div>}>
              {activeTab === 'dashboard' && <DashboardView settings={settings} customers={customers} meterRecords={meterRecords} transactions={transactions} revisionRequests={revisionRequests} onApproveRevisionRequest={isAdmin ? handleApproveRevisionRequest : undefined} onRejectRevisionRequest={isAdmin ? handleRejectRevisionRequest : undefined} onNavigate={setActiveTab} onSelectCustomerForPayment={handleSelectCustomerForPayment} onOpenMeterModal={handleOpenMeterModal} onOpenReconciliation={() => isAdmin && setIsReconciliationModalOpen(true)} onShowToast={showToast} userRole={currentUser.role} currentUsername={currentUser.username} />}
              {activeTab === 'pelanggan' && <DataPelangganView customers={customers} meterRecords={meterRecords} transactions={transactions} settings={settings} onAddCustomer={handleAddCustomer} onBulkAddCustomers={handleBulkAddCustomers} onUpdateCustomer={handleUpdateCustomer} onDeleteCustomer={handleDeleteCustomer} onSelectCustomerForPayment={handleSelectCustomerForPayment} onOpenMeterModal={handleOpenMeterModal} onRequestConfirm={requestConfirm} onShowToast={showToast} userRole={currentUser.role} />}
              {activeTab === 'input_meter' && <InputMeterView customers={customers} meterRecords={meterRecords} settings={settings} onSaveMeter={handleSaveMeter} onReviseMeter={handleReviseMeter} onResetMeter={handleResetMeter} onSelectCustomerForPayment={handleSelectCustomerForPayment} initialSelectedCustomerId={targetCustomerId} transactions={transactions} revisionRequests={revisionRequests} onSubmitRevisionRequest={!isAdmin ? handleSubmitRevisionRequest : undefined} onRequestConfirm={requestConfirm} onShowToast={showToast} userRole={currentUser.role} currentUserName={currentUser.namaLengkap} webAppUrl={syncConfig.webAppUrl} authToken={currentUser.token} />}
              {activeTab === 'pembayaran' && currentUser.role !== 'pencatat' && <PembayaranView customers={customers} meterRecords={meterRecords} transactions={transactions} revisionRequests={revisionRequests} onSubmitRevisionRequest={!isAdmin ? handleSubmitRevisionRequest : undefined} settings={settings} onProcessPayment={handleProcessPayment} lastConfirmedPayment={lastConfirmedPayment} onClearLastConfirmedPayment={() => setLastConfirmedPayment(null)} isSubmittingPayment={isSubmittingPayment} selectedCustomerId={targetCustomerId} onPrintReceipt={handlePrintReceipt} onNavigateToHistory={() => isAdmin && setActiveTab('riwayat')} onShowToast={showToast} userRole={currentUser.role} currentUserName={currentUser.namaLengkap} />}
              {activeTab === 'laporan' && <LaporanView settings={settings} customers={customers} meterRecords={meterRecords} transactions={transactions} archivedReports={periodReports} onArchiveCurrentPeriod={handleArchiveCurrentPeriod} onShowToast={showToast} userRole={currentUser.role} onLoadAllHistory={isAdmin && Boolean((syncConfig.webAppUrl || '').trim()) ? handleLoadAllHistory : undefined} isLoadingAllHistory={isLoadingAllHistory} isLoadingArchives={isLoadingArchives} hasAllHistoryLoaded={hasAllHistoryLoaded} hasOlderHistory={hasOlderHistory} />}
              {isAdmin && activeTab === 'riwayat' && <RiwayatPembayaranView transactions={transactions} meterRecords={meterRecords} customers={customers} settings={settings} onPrintReceipt={handlePrintReceipt} onRevisePayment={handleRevisePayment} onCancelPayment={handleCancelPayment} onOpenReconciliation={() => setIsReconciliationModalOpen(true)} onOpenAuditLog={() => setActiveTab('audit_log')} onShowToast={showToast} userRole={currentUser.role} onLoadAllHistory={Boolean((syncConfig.webAppUrl || '').trim()) ? handleLoadAllHistory : undefined} isLoadingAllHistory={isLoadingAllHistory} hasAllHistoryLoaded={hasAllHistoryLoaded} hasOlderHistory={hasOlderHistory} />}
              {isAdmin && activeTab === 'audit_log' && <AuditLogView webAppUrl={syncConfig.webAppUrl} authToken={currentUser.token} onShowToast={showToast} />}
              {activeTab === 'setting' && <SettingView settings={settings} customers={isAdmin ? customers : []} meterRecords={isAdmin ? meterRecords : []} transactions={isAdmin ? transactions : []} periodReports={isAdmin ? periodReports : []} onUpdateSettings={handleUpdateSettings} onExportJson={handleExportJson} onImportJson={handleImportJson} onResetDefault={isAdmin ? handleResetDefault : undefined} syncConfig={syncConfig} onUpdateSyncConfig={handleUpdateSyncConfig} onOpenSyncModal={() => isAdmin && setIsSyncModalOpen(true)} onOpenRollover={() => isAdmin && setIsRolloverModalOpen(true)} onOpenGuide={() => setIsGuideModalOpen(true)} onDownloadSheet={isAdmin ? handleDownloadSheet : undefined} onOpenAppsScriptHub={isAdmin ? () => setActiveTab('apps_script') : undefined} onOpenHistory={isAdmin ? () => setActiveTab('riwayat') : undefined} onOpenAuditLog={isAdmin ? () => setActiveTab('audit_log') : undefined} currentUser={currentUser} users={isAdmin ? users : []} onAddUser={isAdmin ? handleAddUser : undefined} onUpdateUser={isAdmin ? handleUpdateUser : undefined} onDeleteUser={isAdmin ? handleDeleteUser : undefined} onForceLogoutUser={isAdmin ? handleForceLogoutUser : undefined} onRefreshUsers={isAdmin ? handleRefreshUsers : undefined} onChangeOwnPassword={handleChangeOwnPassword} onLogout={handleLogout} onRequestConfirm={requestConfirm} onShowToast={showToast} />}
              {isAdmin && activeTab === 'apps_script' && <AppsScriptHubView settings={settings} customers={customers} meterRecords={meterRecords} transactions={transactions} onDownloadTemplate={handleDownloadSheet} />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <Suspense fallback={null}>
        {isReceiptModalOpen && activeReceiptTx && <ReceiptModal transaction={activeReceiptTx} meterRecord={meterRecords.find(m => String(m.id || '').trim().toUpperCase() === String(activeReceiptTx.idPelanggan || '').trim().toUpperCase())} settings={settings} onClose={() => setIsReceiptModalOpen(false)} />}
        {isAdmin && isRolloverModalOpen && <PeriodeRolloverModal settings={settings} customers={customers} meterRecords={meterRecords} pendingSyncCount={pendingSyncCount} pendingRevisionCount={revisionRequests.filter(r => r.status === 'PENDING').length} deadLetterCount={deadLetterCount} isSyncing={isAutoSyncing} onConfirmRollover={handleConfirmRollover} onClose={() => setIsRolloverModalOpen(false)} />}
        {isGuideModalOpen && <UserGuideModal isOpen={isGuideModalOpen} onClose={() => setIsGuideModalOpen(false)} />}
        {isAdmin && isReconciliationModalOpen && <CashReconciliationModal isOpen={isReconciliationModalOpen} onClose={() => setIsReconciliationModalOpen(false)} transactions={transactions} settings={settings} onReconcileCash={handleReconcileCash} />}
        {isAdmin && isSyncModalOpen && <SyncModal isOpen={isSyncModalOpen} onClose={() => setIsSyncModalOpen(false)} syncConfig={syncConfig} onUpdateSyncConfig={handleUpdateSyncConfig} customers={customers} meterRecords={meterRecords} transactions={transactions} settings={settings} onApplySyncedData={handleApplySyncedData} onDownloadSheet={handleDownloadSheet} authToken={currentUser.token} userRole={currentUser.role} isBackendOutdated={isBackendOutdated} onApiVersionDetected={updateBackendApiVersion} onDataVersionDetected={syncServerDataVersion} expectedDataVersion={serverDataVersionState ?? serverDataVersionRef.current} onPushSuccess={() => { setPendingLocalRestore(false); }} />}
      </Suspense>
      {centerPopup.isOpen && (
        <div
          onClick={() => setCenterPopup(prev => ({ ...prev, isOpen: false }))}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px] cursor-pointer"
          role="status"
          aria-live="polite"
        >
          <div className={`w-full max-w-xs bg-slate-900 border rounded-2xl p-4 shadow-2xl text-center space-y-2 ${centerPopup.variant === 'queued' ? 'border-amber-500/50' : 'border-emerald-500/50'}`}>
            <div className={`w-10 h-10 rounded-full border flex items-center justify-center mx-auto ${centerPopup.variant === 'queued' ? 'bg-amber-500/20 border-amber-500/40 text-amber-400' : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'}`}>
              {centerPopup.variant === 'queued' ? <Clock className="w-6 h-6" /> : <CheckCircle2 className="w-6 h-6" />}
            </div>
            <h3 className="text-sm font-bold text-white">{centerPopup.title}</h3>
            {centerPopup.message && (
              <p className="text-xs text-slate-300 leading-relaxed">{centerPopup.message}</p>
            )}
          </div>
        </div>
      )}
      <ConfirmModal isOpen={confirmConfig.isOpen} title={confirmConfig.title} message={confirmConfig.message} confirmText={confirmConfig.confirmText} cancelText={confirmConfig.cancelText} isDanger={confirmConfig.isDanger} onConfirm={confirmConfig.onConfirm} onCancel={() => setConfirmConfig(prev => ({ ...prev, isOpen: false }))} />
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
