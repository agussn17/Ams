/**
 * AMS — appRollback.ts
 * Application state helpers grouped by responsibility.
 */
import type { Customer, MeterRecord, PaymentTransaction, AppUser } from '../types';
import type { OfflineActionResult } from './offlineSync';
import { normalizeUserRole } from './auth';
import { isOfflinePhotoRef } from './offlinePhotoStore';
import { isSameActiveAsyncSession } from './appSession';
import type { BalanceDraftState } from './appPaymentState';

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
