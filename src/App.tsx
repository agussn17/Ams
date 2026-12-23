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
import { formatPeriode, formatTanggal, formatRupiah, formatNumber, isRevisionLogMethod } from './utils/formatters';
import { hashPasswordLocal, normalizeUserRole, validateNewPassword, verifyLocalUserPassword } from './utils/auth';
import {
  sendOrQueueAction, sendOrQueueActionWithResult, flushOfflineActions, setOfflineContext, hasPendingOfflineActions,
  hasAnyPendingOfflineActions, hasInflightActions, clearOfflineDeadLetters, clearOfflineQueue,
  loadOfflineQueue, getPendingOfflineCountForCurrentUser, getDeadLetterCountForCurrentUser,
  getUnownedOfflineQueueCount, isOfflinePhotoRefReferenced, cleanupOrphanOfflinePhotos,
  OFFLINE_QUEUE_CHANGED_EVENT, OFFLINE_DEAD_LETTER_CHANGED_EVENT,
  REQUIRED_API_VERSION, parseApiVersion, setWritesBlockedByApiVersion,
  OfflineRejection, OfflineStorageFullDetail, OfflinePhotoWarningDetail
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
    const rawTarif = Number(rawM.tarif);
    const tarif = rawTarif > 0 && Number.isFinite(rawTarif) ? rawTarif : cleanDefaultTarif;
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
    const isRecorded = rawM.isRecorded !== undefined ? Boolean(rawM.isRecorded) : meterKini > meterLalu;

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
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SYNC);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return {
            webAppUrl: String(parsed.webAppUrl || '').trim(),
            isAutoSync: Boolean(parsed.isAutoSync),
            lastSync: parsed.lastSync,
            status: parsed.webAppUrl ? 'connected' : 'disconnected'
          };
        }
      }
    } catch {}
    return {
      webAppUrl: import.meta.env.VITE_GAS_WEBAPP_URL || '',
      isAutoSync: false,
      status: import.meta.env.VITE_GAS_WEBAPP_URL ? 'connected' : 'disconnected'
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

  const [currentUser, setCurrentUser] = useState<AuthSessionUser | null>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY_CURRENT_USER);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || !parsed.username) return null;
      return {
        id: String(parsed.id || 'U001'), username: String(parsed.username),
        role: normalizeUserRole(parsed.role), namaLengkap: String(parsed.namaLengkap || parsed.username),
        token: typeof parsed.token === 'string' ? parsed.token : ''
      };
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
  const latestMeterOpRef = useRef<Map<string, string>>(new Map());
  const inFlightPaymentsRef = useRef<Map<string, symbol>>(new Map());
  const pendingOptimisticPaymentsRef = useRef<Map<string, PendingOptimisticPayment>>(new Map());
  const rolledBackTxIdsRef = useRef<Set<string>>(new Set());
  if (pendingOptimisticPaymentsRef.current.size > 0) {
    pendingOptimisticPaymentsRef.current.forEach((entry, txNo) => {
      if (!entry.seenCommitted && transactions.some(t => t.noTransaksi === txNo)) {
        entry.seenCommitted = true;
      }
    });
  }
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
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
      defaultTarif: data.settings?.tarifDefault || settings.tarifDefault,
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
  const serverDataVersionRef = useRef<number | null>(null);
  const pendingVersionPullRef = useRef<boolean>(false);
  const lastPullTimestampRef = useRef<number>(0);
  const applySyncedDataRef = useRef(handleApplySyncedData);
  applySyncedDataRef.current = handleApplySyncedData;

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
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return null;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
    setIsCheckingApiVersion(true);
    try {
      const sep = cleanUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${cleanUrl}${sep}action=ping&_t=${Date.now()}`);
      if (!res.ok) return null;
      const data = await res.json();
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
    if (!activeUrl || !/^https?:\/\//i.test(activeUrl) || !activeToken) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (options?.silent && hasPendingLocalRestoreRef.current) return;

    const now = Date.now();
    if (!options?.force && now - lastPullTimestampRef.current < 10000) return;
    if (options?.force && !options?.silent) {
      setPendingLocalRestore(false);
    }
    lastPullTimestampRef.current = now;

    setIsAutoSyncing(true);
    try {
      let detectedVersion = backendApiVersionRef.current;
      if (detectedVersion === null || detectedVersion < REQUIRED_API_VERSION) {
        detectedVersion = await checkBackendVersion(activeUrl);
      }

      if (detectedVersion === null || detectedVersion >= REQUIRED_API_VERSION) {
        const flushedCount = await flushOfflineActions(activeUrl, activeToken);
        if (flushedCount > 0) {
          showToast(`${flushedCount} data offline berhasil disinkronkan ke Google Sheets.`, 'success', 'Sinkronisasi Otomatis');
        }
      }

      if (hasPendingOfflineActions() || hasInflightActions()) return;

      const res = await fetch(activeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'getAllData',
          token: activeToken,
          includeAllHistory: hasAllHistoryLoadedRef.current
        })
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const d = await res.json();

      if (d && d.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }

      if (d && d.status === 'success') {
        updateBackendApiVersion(d.apiVersion);
      }

      if (hasPendingOfflineActions() || hasInflightActions()) return;

      if (d && d.status === 'success') {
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
      if (!options?.silent) {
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
    if (nextUrl && nextUrl !== prevUrl && /^https?:\/\//i.test(nextUrl) && currentUser?.token) {
      serverDataVersionRef.current = null;
      void pullLatestDataFromCloud({ force: true, silent: true, urlOverride: nextUrl });
    }
  }, [syncConfig.webAppUrl, currentUser?.token, pullLatestDataFromCloud]);

  const handleLoadAllHistory = useCallback(async () => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!activeUrl || !/^https?:\/\//i.test(activeUrl) || !activeToken) {
      showToast('Hubungkan Google Sheets terlebih dahulu untuk memuat riwayat lama.', 'warning', 'Belum Terhubung');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Tidak dapat memuat riwayat lama saat offline.', 'warning', 'Sedang Offline');
      return;
    }
    setIsLoadingAllHistory(true);
    try {
      const detectedVersion = backendApiVersionRef.current;
      if (detectedVersion === null || detectedVersion >= REQUIRED_API_VERSION) {
        await flushOfflineActions(activeUrl, activeToken);
      }
      if (hasPendingOfflineActions() || hasInflightActions()) {
        showToast(
          'Masih ada data offline yang belum terkirim. Selesaikan sinkronisasi terlebih dahulu sebelum memuat semua riwayat.',
          'warning',
          'Antrean Offline Belum Terkirim'
        );
        return;
      }
      const res = await fetch(activeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'getAllData',
          token: activeToken,
          includeAllHistory: true
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (d && d.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }
      if (!d || d.status !== 'success') {
        throw new Error((d && d.message) || 'Respons tidak valid.');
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
    } catch {
      showToast('Gagal memuat semua riwayat dari Google Sheets.', 'error', 'Gagal Memuat Riwayat');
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
    if (!isAdmin || !activeUrl || !/^https?:\/\//i.test(activeUrl) || !activeToken) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (isFetchingArchivesRef.current) return;

    isFetchingArchivesRef.current = true;
    setIsLoadingArchives(true);
    try {
      const res = await fetch(activeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'getArchivedReports',
          token: activeToken
        })
      });
      if (!res.ok) return;
      const d = await res.json();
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
    return true;
  };

  const handleLoginSuccess = (sessionUser: AuthSessionUser, passwordHash?: string) => {
    const cleanUser: AuthSessionUser = {
      id: String(sessionUser.id || 'U001'), username: String(sessionUser.username).trim(),
      role: normalizeUserRole(sessionUser.role), namaLengkap: String(sessionUser.namaLengkap || sessionUser.username),
      token: typeof sessionUser.token === 'string' ? sessionUser.token : '',
      lastActive: sessionUser.lastActive || new Date().toISOString()
    };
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

    if (cleanUser.token && syncConfig.webAppUrl && cleanUser.role === 'admin') {
      const activeToken = cleanUser.token;
      const activeUrl = syncConfig.webAppUrl.trim();
      setTimeout(() => {
        fetch(activeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'getUsers', token: activeToken })
        })
          .then(r => r.json())
          .then(d => {
            if (d && d.authRequired) {
              window.dispatchEvent(new Event('auth-expired'));
              return;
            }
            if (d && d.success && Array.isArray(d.users)) {
              setUsers(prev => d.users.map((remoteUser: any, idx: number) => {
                const matchLocal = prev.find(u => u.username.toLowerCase() === String(remoteUser.username || '').trim().toLowerCase());
                return {
                  id: String(remoteUser.id || `U${String(idx + 1).padStart(3, '0')}`),
                  username: String(remoteUser.username || '').trim(),
                  role: normalizeUserRole(remoteUser.role),
                  namaLengkap: String(remoteUser.namaLengkap || remoteUser.username || ''),
                  passwordHash: matchLocal?.passwordHash || '',
                  createdAt: matchLocal?.createdAt,
                  lastActive: typeof remoteUser.lastActive === 'string' ? remoteUser.lastActive : '',
                  lastOnlineLoginAt: matchLocal?.lastOnlineLoginAt
                };
              }));
            }
          }).catch(() => {});
      }, 1500);
    }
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
    setWritesBlockedByApiVersion(false);
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
    void checkBackendVersion(cleanUrl);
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
        requestConfirmRef.current(
          'Konfirmasi Lonjakan Pemakaian',
          `${detail.message || 'Pemakaian melebihi batas wajar.'}\n\nJika angka meter sudah dipastikan benar, klik konfirmasi untuk mengirim ulang ke server.`,
          () => {
            void sendOrQueueAction(syncConfigRef.current.webAppUrl, currentUserRef.current?.token, {
              ...detail.payload,
              konfirmasiLonjakan: true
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
    if (!activeToken || !activeUrl || !/^https?:\/\//i.test(activeUrl)) return;

    const BASE_POLL_MS = 8_000;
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
      timerId = window.setTimeout(() => {
        void runVersionCheck();
      }, delayMs);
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
        scheduleNext(BASE_POLL_MS);
        return;
      }

      try {
        const res = await fetch(activeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'getVersion', token: activeToken })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();

        if (cancelled) return;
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
    if (activeUrl && /^https?:\/\//i.test(activeUrl) && activeToken) {
      void fetch(activeUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'logout', token: activeToken }) }).catch(() => {});
    }
    try {
      sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
      [
        STORAGE_KEY_CURRENT_USER,
        STORAGE_KEY_USERS,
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
    setHasAllHistoryLoaded(false);
    setHasOlderHistory(false);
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
    pendingBalanceDraftRef.current = null;
    latestMeterOpRef.current.clear();
    customerMeterVersionRef.current.clear();
    customerPaymentVersionRef.current.clear();
    inFlightPaymentsRef.current.clear();
    pendingOptimisticPaymentsRef.current.clear();
    rolledBackTxIdsRef.current.clear();
    setIsSubmittingPayment(false);
    setIsReceiptModalOpen(false); setIsRolloverModalOpen(false); setIsGuideModalOpen(false); setIsReconciliationModalOpen(false); setIsSyncModalOpen(false);
    setActiveTab('dashboard');
  }, [syncConfig.webAppUrl, currentUser?.token]);

  const handleLogout = useCallback(() => {
    const myPending = getPendingOfflineCountForCurrentUser();
    const inflight = hasInflightActions();
    if (myPending > 0 || inflight) {
      const detailText = myPending > 0
        ? `Masih ada ${myPending} aksi offline milik akun Anda yang belum terkirim ke server.`
        : 'Masih ada proses sinkronisasi yang sedang berjalan.';
      requestConfirmRef.current(
        'Keluar dengan Antrean Offline',
        `${detailText}\n\nAntrean offline dan foto meter lokal akan tetap disimpan aman di perangkat ini dan akan dikirim otomatis saat Anda login kembali dengan akun yang sama.`,
        performSessionExit,
        'Ya, Keluar & Simpan Antrean',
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

    fetch(syncConfig.webAppUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'getUsers', token: currentUser.token })
    })
      .then(r => r.json())
      .then(d => {
        if (d && d.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        if (d && d.success && Array.isArray(d.users)) {
          setUsers(prev => d.users.map((remoteUser: any, idx: number) => {
            const matchLocal = prev.find(lu => lu.username.toLowerCase() === String(remoteUser.username || '').trim().toLowerCase());
            return {
              id: String(remoteUser.id || `U${String(idx + 1).padStart(3, '0')}`),
              username: String(remoteUser.username || '').trim(),
              role: normalizeUserRole(remoteUser.role),
              namaLengkap: String(remoteUser.namaLengkap || remoteUser.username || ''),
              passwordHash: matchLocal?.passwordHash || '',
              createdAt: matchLocal?.createdAt,
              lastActive: typeof remoteUser.lastActive === 'string' ? remoteUser.lastActive : '',
              lastOnlineLoginAt: matchLocal?.lastOnlineLoginAt
            };
          }));
        }
      })
      .catch(() => {});
  }, [currentUser?.role, currentUser?.token, syncConfig.webAppUrl, activeTab]);

  const handleRefreshUsers = async () => {
    if (!requireAdminAction('sinkronisasi daftar pengguna')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!activeUrl || !/^https?:\/\//i.test(activeUrl)) { showToast('URL belum diatur.', 'warning', 'URL Kosong'); return; }
    if (!activeToken) { showToast('Sesi offline. Login ulang saat online.', 'warning', 'Butuh Token'); return; }
    try {
      const res = await fetch(activeUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'getUsers', token: activeToken }) });
      const data = await res.json();
      if (data && data.success && Array.isArray(data.users)) {
        setUsers(prev => data.users.map((remoteUser: any, idx: number) => {
          const matchLocal = prev.find(lu => lu.username.toLowerCase() === String(remoteUser.username || '').trim().toLowerCase());
          return { id: String(remoteUser.id || `U${String(idx + 1).padStart(3, '0')}`), username: String(remoteUser.username || '').trim(), role: normalizeUserRole(remoteUser.role), namaLengkap: String(remoteUser.namaLengkap || remoteUser.username || ''), passwordHash: matchLocal?.passwordHash || '', createdAt: matchLocal?.createdAt, lastActive: typeof remoteUser.lastActive === 'string' ? remoteUser.lastActive : '', lastOnlineLoginAt: matchLocal?.lastOnlineLoginAt };
        }));
        showToast(`Daftar pengguna (${data.users.length} akun) disinkronkan.`, 'success', 'Users Disinkronkan');
      } else { showToast((data && data.message) || 'Gagal mengambil user.', 'error', 'Gagal'); }
    } catch (err: any) { showToast(err?.message || 'Gagal koneksi.', 'error', 'Koneksi Gagal'); }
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
    let remoteAssignedId = '';

    if (activeUrl && /^https?:\/\//i.test(activeUrl) && activeToken) {
      try {
        const res = await fetch(activeUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'addUser', token: activeToken, username: cleanUsername, password: payload.password, namaLengkap: cleanNama, role: cleanRole }) });
        const resData = await res.json();
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal simpan ke server.' };
        if (resData.user?.id) remoteAssignedId = String(resData.user.id);
      } catch (err: any) { return { success: false, message: `Gagal koneksi: ${err?.message}` }; }
    }

    const passwordHash = await hashPasswordLocal(payload.password);
    const maxNum = users.reduce((max, u) => { const m = String(u.id).match(/\d+/); const n = m ? parseInt(m[0], 10) : 0; return n > max ? n : max; }, 0);
    const newId = remoteAssignedId || `U${String(maxNum + 1).padStart(3, '0')}`;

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
    if (activeUrl && /^https?:\/\//i.test(activeUrl) && activeToken) {
      try {
        const res = await fetch(activeUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'updateUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username, newPassword: newPassword || '', role: cleanRole }) });
        const resData = await res.json();
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal update di server.' };
      } catch (err: any) { return { success: false, message: `Gagal koneksi: ${err?.message}` }; }
    }

    const updatedHash = newPassword ? await hashPasswordLocal(newPassword) : targetUser.passwordHash;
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

    setDeletingUserIds(prev => new Set(prev).add(userId));

    try {
      const activeUrl = (syncConfig.webAppUrl || '').trim();
      const activeToken = currentUser?.token || '';

      if (activeUrl && /^https?:\/\//i.test(activeUrl) && activeToken) {
        const res = await fetch(activeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'deleteUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username })
        });
        const resData = await res.json();

        if (!resData || resData.success === false) {
          if (resData?.message && resData.message.includes('tidak ditemukan')) {
            setUsers(prev => prev.filter(u => u.id !== targetUser.id));
            return { success: true, message: 'Pengguna sudah tidak ada (mungkin sudah dihapus).' };
          }
          return { success: false, message: (resData && resData.message) || 'Gagal hapus di server.' };
        }
      }

      setUsers(prev => prev.filter(u => u.id !== targetUser.id));
      return { success: true, message: `User "${targetUser.namaLengkap}" dihapus.` };
    } catch (err: any) {
      return { success: false, message: `Gagal koneksi: ${err?.message}` };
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
    if (!activeUrl || !/^https?:\/\//i.test(activeUrl) || !activeToken) {
      return { success: false, message: 'Perlu koneksi online dan URL Web App untuk logout paksa.' };
    }

    try {
      const res = await fetch(activeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'forceLogoutUser',
          token: activeToken,
          userId: targetUser.id,
          id: targetUser.id,
          username: targetUser.username
        })
      });
      const resData = await res.json();
      if (!resData || resData.success === false) {
        return { success: false, message: (resData && resData.message) || 'Gagal memutus sesi user.' };
      }

      setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, lastActive: 'Offline' } : u));
      return { success: true, message: resData.message || `Sesi "${targetUser.namaLengkap}" diputus.` };
    } catch (err: any) {
      return { success: false, message: `Gagal koneksi: ${err?.message}` };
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
    const hasRemote = Boolean(activeUrl && /^https?:\/\//i.test(activeUrl));

    if (hasRemote) {
      if (!requireWritableBackend('mengganti password')) {
        return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
      }
      if (!activeToken || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return { success: false, message: 'Ganti password memerlukan koneksi online dan sesi aktif ke server.' };
      }
      try {
        const res = await fetch(activeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'changeOwnPassword',
            token: activeToken,
            currentPassword,
            newPassword
          })
        });
        const resData = await res.json();
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) {
          return { success: false, message: (resData && resData.message) || 'Gagal mengganti password.' };
        }
        if (typeof resData.token === 'string' && resData.token) {
          setCurrentUser(prev => (prev ? { ...prev, token: resData.token } : prev));
        }
      } catch (err: any) {
        return { success: false, message: `Gagal koneksi: ${err?.message || 'periksa internet Anda.'}` };
      }
    } else {
      const localTarget = users.find(
        u => u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
      );
      if (!localTarget) return { success: false, message: 'Akun pengguna tidak ditemukan.' };
      const isMatch = await verifyLocalUserPassword(currentPassword, localTarget);
      if (!isMatch) return { success: false, message: 'Password saat ini salah.' };
    }

    const updatedHash = await hashPasswordLocal(newPassword);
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
  const handleUpdateSettings = (newSettings: SystemSettings, alasan: string) => {
    if (!requireAdminAction('perubahan pengaturan sistem')) return;
    if (!requireWritableBackend('menyimpan pengaturan sistem')) return;
    const cleanAlasan = String(alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan perubahan pengaturan wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const oldTarif = settings.tarifDefault;
    const normalizedSettings: SystemSettings = { ...newSettings, periodeAktif: formatPeriode(newSettings.periodeAktif) || newSettings.periodeAktif };
    setSettings(normalizedSettings);
    if (normalizedSettings.tarifDefault !== oldTarif) handleUpdateTarif(normalizedSettings.tarifDefault);

    sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'updateSettings',
      settings: normalizedSettings,
      alasan: cleanAlasan
    });
    showCenterPopup('Pengaturan Disimpan', `Periode: ${normalizedSettings.periodeAktif}`);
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
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const loaders: Array<() => Promise<unknown>> = [
        () => import('./components/views/DashboardView'),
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

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prefetchViews, { timeout: 2500 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timerId = window.setTimeout(prefetchViews, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [isAuthenticated, authenticatedRole]);

  useEffect(() => {
    try {
      [
        STORAGE_KEY_CURRENT_USER,
        'air_system_customers_v5',
        'air_system_meters_v5',
        'air_system_transactions_v5',
        'air_system_period_reports_v5',
        'air_system_checkpoint_v5'
      ].forEach(key => localStorage.removeItem(key));
    } catch {}
  }, []);

  useEffect(() => {
    if (currentUser) sessionStorage.setItem(STORAGE_KEY_CURRENT_USER, JSON.stringify({ id: currentUser.id, username: currentUser.username, role: currentUser.role, namaLengkap: currentUser.namaLengkap, token: currentUser.token || '' }));
    else sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER);
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_USERS)) return;
    const timerId = window.setTimeout(() => {
      safeSetLocalStorage(STORAGE_KEY_USERS, JSON.stringify(users));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [users, currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_SETTINGS)) return;
    const timerId = window.setTimeout(() => {
      safeSetLocalStorage(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [settings, currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_CUSTOMERS)) return;
    const timerId = window.setTimeout(() => {
      safeSetLocalStorage(STORAGE_KEY_CUSTOMERS, JSON.stringify(customers));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [customers, currentUser]);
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
      safeSetLocalStorage(STORAGE_KEY_TRANSACTIONS, JSON.stringify(transactions));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [transactions, currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_REVISION_REQUESTS)) return;
    const timerId = window.setTimeout(() => {
      safeSetLocalStorage(STORAGE_KEY_REVISION_REQUESTS, JSON.stringify(revisionRequests));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [revisionRequests, currentUser]);
  useEffect(() => {
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_SYNC)) return;
    safeSetLocalStorage(STORAGE_KEY_SYNC, JSON.stringify(syncConfig));
  }, [syncConfig]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_PERIOD_REPORTS)) return;
    const timerId = window.setTimeout(() => {
      safeSetLocalStorage(STORAGE_KEY_PERIOD_REPORTS, JSON.stringify(periodReports));
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [periodReports, currentUser]);
  useEffect(() => {
    if (!currentUser) return;
    if (storageSyncedKeysRef.current.delete(STORAGE_KEY_CHECKPOINT)) return;
    const timerId = window.setTimeout(() => {
      if (checkpoint) safeSetLocalStorage(STORAGE_KEY_CHECKPOINT, JSON.stringify(checkpoint));
      else { try { localStorage.removeItem(STORAGE_KEY_CHECKPOINT); } catch {} }
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [checkpoint, currentUser]);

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
        if (event.key === STORAGE_KEY_CUSTOMERS && event.newValue === null) {
          if (currentUserRef.current) {
            showToast('Sesi Anda telah keluar dari tab browser lain.', 'info', 'Logout Antar-Tab');
          }
          setOfflineContext({ username: undefined });
          setPendingSyncCount(0);
          setDeadLetterCount(0);
          setUnownedQueueCount(getUnownedOfflineQueueCount());
          clearPrivatePhotoCache();
          try { sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER); } catch {}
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

  const handleAddCustomer = (newCustomer: Customer) => {
    if (!requireAdminAction('penambahan pelanggan')) return;
    if (!requireWritableBackend('menambah pelanggan')) return;
    setCustomers(prev => [...prev, newCustomer]);
    const newMeterRecord: MeterRecord = {
      id: newCustomer.id, nama: newCustomer.nama, meterLalu: newCustomer.meterAwal, meterKini: newCustomer.meterAwal, pemakaian: 0,
      tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: newCustomer.tunggakan, totalTagihan: newCustomer.tunggakan,
      status: newCustomer.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT', terbayar: 0, sisaTagihan: newCustomer.tunggakan, tanggalInput: formatTanggal(new Date())
    };
    setMeterRecords(prev => [...prev, newMeterRecord]);

    sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'addCustomer',
      id: newCustomer.id,
      nama: newCustomer.nama,
      meterAwal: newCustomer.meterAwal,
      tunggakan: newCustomer.tunggakan,
      status: newCustomer.status
    });
    showCenterPopup('Pelanggan Ditambahkan', `${newCustomer.id} - ${newCustomer.nama}`);
  };

  const handleBulkAddCustomers = (newCustomers: Customer[], replaceAll = false, confirmPhrase = '') => {
    if (!requireAdminAction('impor pelanggan massal')) return;
    if (!requireWritableBackend('mengimpor pelanggan massal')) return;
    const cleanConfirmPhrase = String(confirmPhrase || '').trim();
    if (replaceAll && cleanConfirmPhrase !== 'GANTI DATA MASTER') {
      showToast('Ketik frasa persis GANTI DATA MASTER untuk menggantikan seluruh data pelanggan.', 'error', 'Konfirmasi Diperlukan');
      return;
    }
    const todayFormatted = formatTanggal(new Date());
    const existingCustomerIds = new Set(
      replaceAll ? [] : customers.map(c => String(c.id || '').trim().toUpperCase()).filter(Boolean)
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
      replaceAll ? [] : meterRecords.map(m => String(m.id || '').trim().toUpperCase()).filter(Boolean)
    );
    const newMeters: MeterRecord[] = uniqueIncoming
      .filter(c => !existingMeterIds.has(c.id.toUpperCase()))
      .map(c => ({
        id: c.id, nama: c.nama, meterLalu: c.meterAwal, meterKini: c.meterAwal, pemakaian: 0,
        tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: c.tunggakan, totalTagihan: c.tunggakan,
        status: (c.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status'], terbayar: 0, sisaTagihan: c.tunggakan, tanggalInput: todayFormatted
      }));

    const nextCustomers = replaceAll ? uniqueIncoming : [...customers, ...uniqueIncoming];
    const nextMeters = replaceAll ? newMeters : [...meterRecords, ...newMeters];
    setCustomers(nextCustomers);
    setMeterRecords(nextMeters);

    const versionField = serverDataVersionRef.current !== null
      ? { expectedDataVersion: serverDataVersionRef.current }
      : {};
    if (replaceAll) {
      sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
        action: 'syncAllData',
        mode: 'replace-master',
        confirmPhrase: cleanConfirmPhrase,
        ...versionField,
        customers: nextCustomers,
        meterRecords: nextMeters,
        transactions,
        settings
      });
    } else {
      void sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
        action: 'syncAllData',
        mode: 'append-missing',
        ...versionField,
        customers: uniqueIncoming,
        meterRecords: newMeters
      });
    }
    const skipNote = skippedCount > 0 ? ` (${skippedCount} duplikat/tidak valid dilewati)` : '';
    showCenterPopup('Impor Pelanggan Berhasil', `${uniqueIncoming.length} pelanggan berhasil diproses${skipNote}`);
  };

  const handleUpdateCustomer = (updated: Customer, alasan: string) => {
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
    pendingBalanceDraftRef.current = {
      customers: nextCustomersDraft,
      meterRecords: nextMetersDraft,
      transactions: workingDraft.transactions
    };
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, `cust-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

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
    sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'updateCustomer', id: normalizedCustomer.id, nama: normalizedCustomer.nama,
      meterAwal: normalizedCustomer.meterAwal, tunggakan: normalizedCustomer.tunggakan, status: normalizedCustomer.status,
      alasan: cleanAlasan
    });
    showCenterPopup('Pelanggan Diperbarui', `${normalizedCustomer.id} - ${normalizedCustomer.nama}`);
  };

  const handleDeleteCustomer = (id: string, options?: { force?: boolean; alasan?: string }) => {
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
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.delete(targetUpper);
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
    sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'deleteCustomer',
      id,
      ...(isForce ? { force: true, alasan: cleanAlasan } : {})
    });
    showCenterPopup('Pelanggan Dihapus', target ? `${target.id} - ${target.nama}` : id);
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

    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'saveMeter',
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
        kasir: normalizedTx.kasir || currentUser?.namaLengkap || 'Kasir Web',
        keterangan: normalizedTx.keterangan
      });

      if (!isSameActiveUser()) return;

      if (result.status === 'synced') {
        const syncedTx: PaymentTransaction = { ...normalizedTx, isOfflineCreated: false };
        setTransactions(prev => prev.map(t => t.noTransaksi === txNo ? { ...t, isOfflineCreated: false } : t));
        setLastConfirmedPayment(syncedTx);
        showCenterPopup(
          'Pembayaran Berhasil',
          `${syncedTx.namaPelanggan} • ${formatRupiah(bayar)} (${syncedTx.statusPembayaran})`,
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
    const existingRec = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const oldFotoRef = existingRec?.fotoMeter;
    let resolvedFotoMeter = fotoMeter;
    if (fotoMeter && fotoMeter.startsWith('data:image/')) {
      resolvedFotoMeter = await saveOfflineMeterPhoto(fotoMeter, targetUpper);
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
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, `rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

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
      void sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, { action: 'reviseMeter', actionId: requestId, id, meterKiniBaru: newMeterKini, meterKini: newMeterKini, meterLalu: newMeterLalu, alasan: reason, reason, petugas: petugas || currentUser?.namaLengkap || 'Admin', fotoMeter: resolvedFotoMeter, konfirmasiLonjakan }).then((ok) => {
        if (ok && shouldCleanOldPhoto && oldFotoRef && !isOfflinePhotoRefReferenced(oldFotoRef)) {
          void deleteOfflineMeterPhoto(oldFotoRef);
        }
      });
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

    pendingBalanceDraftRef.current = resetResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, `reset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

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
      sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, { action: 'resetMeter', id, alasan: reason, reason });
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
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerPaymentVersion(targetId);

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
      sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
        action: 'revisePayment',
        actionId,
        noTransaksi: txKey,
        jumlahBayarBaru: cleanNewBayar,
        metode: newMetode,
        kasir: newKasir,
        keterangan: newKeterangan,
        alasan: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod)
      });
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
    pendingBalanceDraftRef.current = cancelResult.nextDraft;
    bumpCustomerPaymentVersion(targetCustomerUpper);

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
      sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
        action: 'cancelPayment',
        noTransaksi: txKey,
        alasan: cleanReason,
        reason: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod)
      });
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

    setRevisionRequests(prev => [newReq, ...prev]);
    void sendOrQueueAction(syncConfig.webAppUrl, currentUser.token, {
      action: 'submitRevisionRequest',
      idAjuan,
      tipe: newReq.tipe,
      targetId: newReq.targetId,
      namaPelanggan: newReq.namaPelanggan,
      periode: newReq.periode,
      dataLama: cleanLama,
      dataBaru: cleanBaru,
      alasan: cleanAlasan
    });
    showCenterPopup('Pengajuan Terkirim', `Menunggu persetujuan Admin untuk ${newReq.namaPelanggan} (${newReq.targetId}).`);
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

  const handleApproveRevisionRequest = async (idAjuan: string, catatanAdmin?: string) => {
    if (!requireAdminAction('persetujuan pengajuan revisi')) return;
    if (!requireWritableBackend('menyetujui pengajuan revisi')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = Boolean(activeUrl && /^https?:\/\//i.test(activeUrl));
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

    const ok = await sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'approveRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote
    });
    if (!ok) {
      const wasQueued = loadOfflineQueue().some(
        item => item.payload?.action === 'approveRevisionRequest' && item.payload?.idAjuan === idAjuan
      );
      if (wasQueued) {
        applyApprovedRevisionLocally(req, adminNama, cleanNote);
        showCenterPopup('Pengajuan Diantrekan', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`);
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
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
    const hasRemote = Boolean(activeUrl && /^https?:\/\//i.test(activeUrl));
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

    const ok = await sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'rejectRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote
    });
    if (!ok) {
      const wasQueued = loadOfflineQueue().some(
        item => item.payload?.action === 'rejectRevisionRequest' && item.payload?.idAjuan === idAjuan
      );
      if (wasQueued) {
        showCenterPopup('Penolakan Diantrekan', `Penolakan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`);
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
      void pullLatestDataRef.current({ force: true, silent: true });
      return;
    }
    showCenterPopup('Pengajuan Ditolak', `Pengajuan untuk ${req.namaPelanggan} (${req.targetId}) telah ditolak.`);
  };

  const handleReconcileCash = (targetAmount: number, kategori: string, alasan: string) => {
    if (!requireAdminAction('rekonsiliasi kas')) return;
    if (!requireWritableBackend('menjalankan rekonsiliasi kas')) return;
    const cleanTarget = Number(targetAmount);
    if (!Number.isFinite(cleanTarget) || cleanTarget < 0) {
      showToast('Jumlah kas fisik harus berupa angka nol atau lebih.', 'error', 'Nominal Tidak Valid');
      return;
    }
    const cleanKategori = String(kategori || '').trim();
    const cleanAlasan = String(alasan || '').trim();
    if (cleanKategori.length < 2) {
      showToast('Kategori selisih kas wajib dipilih.', 'error', 'Kategori Wajib');
      return;
    }
    if (cleanAlasan.length < 10) {
      showToast('Alasan penyesuaian kas wajib diisi minimal 10 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const periodTxs = filterTransactionsByPeriod(transactions, settings.periodeAktif)
      .filter(t => !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase()));
    const activeTotal = periodTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
    const adjustment = cleanTarget - activeTotal;
    if (!Number.isFinite(adjustment) || adjustment === 0) return;

    const rawBatasSelisih = settings.batasSelisihRekonsiliasi;
    const batasSelisih = typeof rawBatasSelisih === 'number' && Number.isFinite(rawBatasSelisih) && rawBatasSelisih >= 0
      ? Math.round(rawBatasSelisih)
      : 50000;
    const isOverSelisihLimit = Math.abs(adjustment) > batasSelisih;
    if (isOverSelisihLimit && cleanAlasan.length < 15) {
      showToast(
        `Selisih melebihi batas toleransi (${formatRupiah(batasSelisih)}). Alasan wajib diisi minimal 15 karakter.`,
        'error',
        'Selisih Melebihi Batas'
      );
      return;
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
    setTransactions(prev => [adjustmentTx, ...prev]);
    sendOrQueueAction(syncConfig.webAppUrl, currentUser?.token, {
      action: 'reconcileCash',
      noTransaksi,
      targetKas: cleanTarget,
      kategori: cleanKategori,
      alasan: cleanAlasan,
      keterangan,
      petugas,
      konfirmasiSelisihBesar: isOverSelisihLimit && cleanAlasan.length >= 15
    });
    showCenterPopup('Rekonsiliasi Kas Tersimpan', `Kas disesuaikan menuju ${formatRupiah(cleanTarget)}`);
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
      const ok = await sendOrQueueAction(syncConfig.webAppUrl, currentUser.token, {
        action: 'rolloverPeriod',
        periodeSebelum: settings.periodeAktif,
        periodeBaru: cleanNewPeriod
      });
      if (!ok) {
        showToast('Tutup periode di server belum selesai atau ditolak. Periode lokal belum dimajukan.', 'warning', 'Tutup Periode Tertunda');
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
    const { downloadGoogleSheetsTemplate } = await import('./utils/sheetGenerator');
    await downloadGoogleSheetsTemplate(settings, customers, meterRecords, transactions);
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

  const triggerJsonBackupDownload = (fileName?: string, updateCheckpoint = false): string => {
    const latestSnapshot = buildLatestCheckpoint();
    if (updateCheckpoint) {
      setCheckpoint(latestSnapshot);
    }
    const backupData = {
      settings: latestSnapshot.settings,
      customers: latestSnapshot.customers,
      meterRecords: latestSnapshot.meterRecords,
      transactions: latestSnapshot.transactions,
      periodReports: latestSnapshot.periodReports,
      syncConfig: latestSnapshot.syncConfig,
      exportedAt: latestSnapshot.savedAt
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

  const handleExportJson = () => {
    triggerJsonBackupDownload(undefined, true);
    showToast('File JSON cadangan berhasil diunduh.', 'success', 'Export Sukses');
  };

  const handleImportJson = (rawInput: string) => {
    if (!requireAdminAction('impor data JSON')) return;
    if (!requireWritableBackend('mengimpor data JSON')) return;
    try {
      const cleaned = rawInput.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const data = JSON.parse(cleaned);
      if (data && Array.isArray(data.customers) && data.settings && typeof data.settings === 'object') {
        const normalizedSettings: SystemSettings = { ...INITIAL_SETTINGS, ...data.settings, periodeAktif: formatPeriode(data.settings.periodeAktif) || INITIAL_SETTINGS.periodeAktif };
        const incomingMeters = Array.isArray(data.meterRecords) ? data.meterRecords : [];
        const reconciled = reconcileBalancesByCustomerAuthority({
          customers: data.customers,
          meterRecords: incomingMeters,
          defaultTarif: normalizedSettings.tarifDefault,
          createMissingMeters: true
        });
        const dupSkipped = reconciled.duplicatesSkipped;
        const reconciledCustomers = reconciled.customers;
        const finalMeters = reconciled.meterRecords;

        appliedSyncSeqRef.current += 1;
        latestMeterOpRef.current.clear();
        customerMeterVersionRef.current.clear();
        customerPaymentVersionRef.current.clear();
        pendingBalanceDraftRef.current = null;
        setSettings(normalizedSettings);
        setCustomers(reconciledCustomers);
        setMeterRecords(finalMeters);
        safeSetLocalStorage(STORAGE_KEY_SETTINGS, JSON.stringify(normalizedSettings));
        safeSetLocalStorage(STORAGE_KEY_CUSTOMERS, JSON.stringify(reconciledCustomers));
        safeSetLocalStorage(STORAGE_KEY_METERS, JSON.stringify(finalMeters));
        if (Array.isArray(data.transactions)) {
          const seenTxNos = new Set<string>();
          const cleanTxs: PaymentTransaction[] = [];
          for (const rawTx of data.transactions as PaymentTransaction[]) {
            if (!rawTx || typeof rawTx !== 'object') continue;
            const txNo = String(rawTx.noTransaksi || '').trim();
            const txKey = txNo.toUpperCase();
            if (!txNo || seenTxNos.has(txKey)) continue;
            seenTxNos.add(txKey);
            cleanTxs.push({ ...rawTx, noTransaksi: txNo, tanggal: formatTanggal(rawTx.tanggal) || rawTx.tanggal });
          }
          pendingOptimisticPaymentsRef.current.clear();
          setTransactions(cleanTxs);
          safeSetLocalStorage(STORAGE_KEY_TRANSACTIONS, JSON.stringify(cleanTxs));
        }
        if (Array.isArray(data.revisionRequests)) {
          const cleanRevs: RevisionRequest[] = data.revisionRequests.filter(
            (r: unknown): r is RevisionRequest => Boolean(r && typeof r === 'object' && 'idAjuan' in r)
          );
          setRevisionRequests(cleanRevs);
          safeSetLocalStorage(STORAGE_KEY_REVISION_REQUESTS, JSON.stringify(cleanRevs));
        }
        if (Array.isArray(data.periodReports)) {
          const cleanReports = data.periodReports.map((r: ArchivedPeriodReport) => ({ ...r, periode: formatPeriode(r.periode) || r.periode, transactions: Array.isArray(r.transactions) ? r.transactions.map((t: PaymentTransaction) => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal })) : [] }));
          setPeriodReports(cleanReports);
          safeSetLocalStorage(STORAGE_KEY_PERIOD_REPORTS, JSON.stringify(cleanReports));
        }
        if (data.syncConfig && typeof data.syncConfig === 'object') {
          const currentActiveUrl = (syncConfig.webAppUrl || '').trim();
          const restoredSyncConfig = {
            ...data.syncConfig,
            webAppUrl: currentActiveUrl ? syncConfig.webAppUrl : (data.syncConfig.webAppUrl || '')
          };
          setSyncConfig(restoredSyncConfig);
          safeSetLocalStorage(STORAGE_KEY_SYNC, JSON.stringify(restoredSyncConfig));
        }
        setTargetCustomerId('');
        setPendingLocalRestore(true);
        const dupNote = dupSkipped > 0 ? `, ${dupSkipped} duplikat/tidak valid dilewati` : '';
        showToast(
          `Data berhasil dipulihkan ke penyimpanan lokal (${reconciledCustomers.length} pelanggan${dupNote}). Sinkronisasi otomatis dijeda agar data lokal tidak tertimpa. Buka menu Sinkronisasi untuk memilih "Kirim ke Spreadsheet" atau "Tarik Data Server".`,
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

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = Boolean(activeUrl && /^https?:\/\//i.test(activeUrl));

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

      if (!isLocalMatch) {
        return { success: false, message: deniedMsg };
      }
      // Unduh cadangan JSON sebelum data lokal dihapus
      backupFileName = triggerJsonBackupDownload(formatResetBackupFilename(), false);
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
      // Unduh cadangan JSON SEBELUM permintaan reset menghapus data di server & perangkat
      backupFileName = triggerJsonBackupDownload(formatResetBackupFilename(), false);
      try {
        const res = await fetch(activeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'resetAllData',
            sessionToken,
            adminUsername: currentUser.username,
            adminPassword
          })
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const resData = await res.json();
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
        return { success: false, message: `Gagal koneksi ke server: ${err?.message || 'periksa internet Anda.'}` };
      }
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

  if (!currentUser) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-950">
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
              <button
                type="button"
                onClick={() => {
                  clearOfflineDeadLetters();
                  setDeadLetterCount(getDeadLetterCountForCurrentUser());
                  void pullLatestDataFromCloud({ force: true, silent: false });
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold shrink-0 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tarik Ulang Data Server</span>
              </button>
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
        {isAdmin && isRolloverModalOpen && <PeriodeRolloverModal settings={settings} customers={customers} meterRecords={meterRecords} pendingSyncCount={pendingSyncCount} pendingRevisionCount={revisionRequests.filter(r => r.status === 'PENDING').length} isSyncing={isAutoSyncing} onConfirmRollover={handleConfirmRollover} onClose={() => setIsRolloverModalOpen(false)} />}
        <UserGuideModal isOpen={isGuideModalOpen} onClose={() => setIsGuideModalOpen(false)} />
        {isAdmin && <CashReconciliationModal isOpen={isReconciliationModalOpen} onClose={() => setIsReconciliationModalOpen(false)} transactions={transactions} settings={settings} onReconcileCash={handleReconcileCash} />}
        {isAdmin && <SyncModal isOpen={isSyncModalOpen} onClose={() => setIsSyncModalOpen(false)} syncConfig={syncConfig} onUpdateSyncConfig={handleUpdateSyncConfig} customers={customers} meterRecords={meterRecords} transactions={transactions} settings={settings} onApplySyncedData={handleApplySyncedData} onDownloadSheet={handleDownloadSheet} authToken={currentUser.token} userRole={currentUser.role} isBackendOutdated={isBackendOutdated} onApiVersionDetected={updateBackendApiVersion} expectedDataVersion={serverDataVersionRef.current} onPushSuccess={() => { setPendingLocalRestore(false); }} />}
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
