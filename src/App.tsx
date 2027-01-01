import { lazy, useState, useEffect, useCallback, useRef, Suspense } from 'react';
import {
  Customer, MeterRecord, PaymentTransaction, SystemSettings, GoogleSyncConfig,
  MeterRevisionLog, PaymentRevisionLog, ArchivedPeriodReport, CheckpointSnapshot,
  AppUser, AuthSessionUser, RevisionRequest
} from './types';
import {
  INITIAL_CUSTOMERS, INITIAL_METER_RECORDS, INITIAL_SETTINGS, INITIAL_TRANSACTIONS, INITIAL_PERIOD_REPORTS
} from './constants/initialData';
import { Header } from './components/Header';
import { AppMainContent } from './components/AppMainContent';
import { useUserManagementActions } from './hooks/useUserManagementActions';
import { useCustomerActions } from './hooks/useCustomerActions';
import { useRevisionRequestActions } from './hooks/useRevisionRequestActions';
import { useBillingActions } from './hooks/useBillingActions';
import { Navigation } from './components/Navigation';
import { LoginView } from './components/LoginView';
const ReceiptModal = lazy(() => import('./components/modals/ReceiptModal').then(m => ({ default: m.ReceiptModal })));
const PeriodeRolloverModal = lazy(() => import('./components/modals/PeriodeRolloverModal').then(m => ({ default: m.PeriodeRolloverModal })));
const UserGuideModal = lazy(() => import('./components/modals/UserGuideModal').then(m => ({ default: m.UserGuideModal })));
const CashReconciliationModal = lazy(() => import('./components/modals/CashReconciliationModal').then(m => ({ default: m.CashReconciliationModal })));
const SyncModal = lazy(() => import('./components/modals/SyncModal').then(m => ({ default: m.SyncModal })));
import { ConfirmModal } from './components/modals/ConfirmModal';
import { ToastNotification } from './components/modals/ToastNotification';
import { createSnapshotFromState, filterTransactionsByPeriod, getTxMonthKey, periodNameToKey } from './utils/periodReports';
import { formatPeriode, formatTanggal, formatRupiah, formatNumber, isValidGasWebAppUrl } from './utils/formatters';
import { normalizeUserRole, verifyLocalUserPassword } from './utils/auth';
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
  OfflineRejection, OfflineStorageFullDetail, OfflinePhotoWarningDetail
} from './utils/offlineSync';
import { clearPrivatePhotoCache } from './utils/photoLoader';
import {
  clearAllOfflineMeterPhotos,
  deleteOfflineMeterPhoto,
  isOfflinePhotoRef,
  saveOfflineMeterPhoto
} from './utils/offlinePhotoStore';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw } from 'lucide-react';

import { STORAGE_KEY_SETTINGS, STORAGE_KEY_CUSTOMERS, STORAGE_KEY_METERS, STORAGE_KEY_TRANSACTIONS, STORAGE_KEY_SYNC, STORAGE_KEY_PERIOD_REPORTS, STORAGE_KEY_CHECKPOINT, STORAGE_KEY_CURRENT_USER, STORAGE_KEY_USERS, STORAGE_KEY_REVISION_REQUESTS, safeSetLocalStorage, FETCH_TIMEOUT_MS, fetchWithTimeout, fetchJsonWithTimeout, PERSISTED_SESSION_TTL_MS, USERS_FETCH_COOLDOWN_MS, serializePersistedSession, parsePersistedSession, persistSessionEnvelopeForUser, isSameActiveAsyncSession, resolveTargetedRollbackStatus, restoreUnrecordedTariffSnapshots, restoreSingleEntityInList, restoreTransactionSnapshotInList, applyAtomicPaymentMutationRollback, canSafePullAfterSkippedRollback, isPullApplySafe, shouldDeleteOrphanPhotoAfterRollback, resolveAdminWriteFeedback, mergeRemoteUsersList, shouldRollbackOptimisticPayment, removeOptimisticTransactionById, rollbackMeterRecordPaymentDelta, registerInFlightPayment, releaseInFlightPayment, releasePendingOptimisticPayment, isPaymentTxInFlight, getUncommittedPaidDeltaForCustomer, computeRevisedMeterBilling, rollbackCustomerPaymentDeltaClamped, applySequentialMeterRevision, applySequentialPaymentRevision, applySequentialPaymentCancel, resolveSaveMeterCommitAllowed, applySafeSaveMeterRollback, reconcileBalancesByCustomerAuthority, applySequentialMeterReset } from './utils/appStateHelpers';
import type { UnrecordedTariffSnapshot, PendingOptimisticPayment } from './utils/appStateHelpers';
export * from './utils/appStateHelpers';

import { useAppState } from './hooks/useAppState';

export default function App() {
  const {
    settings,
    setSettings,
    customers,
    setCustomers,
    meterRecords,
    setMeterRecords,
    transactions,
    setTransactions,
    revisionRequests,
    setRevisionRequests,
    syncConfig,
    setSyncConfig,
    periodReports,
    setPeriodReports,
    checkpoint,
    setCheckpoint,
    users,
    setUsers,
    currentUser,
    setCurrentUser,
    activeTab,
    setActiveTab,
    targetCustomerId,
    setTargetCustomerId,
    deletingUserIds,
    setDeletingUserIds,
    isReceiptModalOpen,
    setIsReceiptModalOpen,
    activeReceiptTx,
    setActiveReceiptTx,
    isRolloverModalOpen,
    setIsRolloverModalOpen,
    isGuideModalOpen,
    setIsGuideModalOpen,
    isReconciliationModalOpen,
    setIsReconciliationModalOpen,
    isSyncModalOpen,
    setIsSyncModalOpen,
    hasPendingLocalRestore,
    deadLetterCount,
    setDeadLetterCount,
    pendingSyncCount,
    setPendingSyncCount,
    unownedQueueCount,
    setUnownedQueueCount,
    isSubmittingPayment,
    setIsSubmittingPayment,
    swUpdateAvailable,
    setSwUpdateAvailable,
    lastConfirmedPayment,
    setLastConfirmedPayment,
    centerPopup,
    setCenterPopup,
    toasts,
    confirmConfig,
    setConfirmConfig,
    sessionMetaRef,
    latestSettingsOpRef,
    latestBulkCustomerOpRef,
    hasPendingLocalRestoreRef,
    hasShownRestorePauseToastRef,
    setPendingLocalRestore,
    storageSyncedKeysRef,
    customersRef,
    meterRecordsRef,
    transactionsRef,
    pendingBalanceDraftRef,
    getBalanceDraft,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    bumpCustomerMeterVersion,
    bumpCustomerPaymentVersion,
    appliedSyncSeqRef,
    lastUsersFetchAtRef,
    latestMeterOpRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    rolledBackTxIdsRef,
    pendingOrphanPhotoCleanupsRef,
    showCenterPopup,
    showToast,
    dismissToast,
    requestConfirm
  } = useAppState();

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

  const {
    handleRefreshUsers,
    handleAddUser,
    handleUpdateUser,
    handleDeleteUser,
    handleForceLogoutUser,
    handleChangeOwnPassword
  } = useUserManagementActions({
    users,
    setUsers,
    currentUser,
    setCurrentUser,
    syncConfig,
    isAdmin,
    deletingUserIds,
    setDeletingUserIds,
    showToast,
    requireAdminAction,
    requireWritableBackend,
    currentUserRef,
    sessionEpochRef,
    lastUsersFetchAtRef
  });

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

  const {
    handleAddCustomer,
    handleBulkAddCustomers,
    handleUpdateCustomer,
    handleDeleteCustomer
  } = useCustomerActions({
    settings,
    customers,
    setCustomers,
    meterRecords,
    setMeterRecords,
    transactions,
    revisionRequests,
    setRevisionRequests,
    syncConfig,
    currentUser,
    latestBulkCustomerOpRef,
    pendingBalanceDraftRef,
    getBalanceDraft,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    bumpCustomerMeterVersion,
    appliedSyncSeqRef,
    latestMeterOpRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    showCenterPopup,
    showToast,
    serverDataVersionRef,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    currentUserRef
  });

  const {
    executeSaveMeter,
    handleSaveMeter,
    executeProcessPayment,
    handleProcessPayment,
    executeReviseMeter,
    handleReviseMeter,
    executeResetMeter,
    handleResetMeter,
    executeRevisePayment,
    handleRevisePayment,
    executeCancelPayment,
    handleCancelPayment
  } = useBillingActions({
    settings,
    customers,
    setCustomers,
    meterRecords,
    setMeterRecords,
    transactions,
    setTransactions,
    syncConfig,
    currentUser,
    isSubmittingPayment,
    setIsSubmittingPayment,
    setLastConfirmedPayment,
    customersRef,
    meterRecordsRef,
    transactionsRef,
    pendingBalanceDraftRef,
    getBalanceDraft,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    bumpCustomerMeterVersion,
    bumpCustomerPaymentVersion,
    appliedSyncSeqRef,
    latestMeterOpRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    rolledBackTxIdsRef,
    pendingOrphanPhotoCleanupsRef,
    showCenterPopup,
    showToast,
    requestConfirm,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    currentUserRef
  });

  const {
    handleSubmitRevisionRequest,
    handleApproveRevisionRequest,
    handleRejectRevisionRequest
  } = useRevisionRequestActions({
    settings,
    meterRecords,
    transactions,
    revisionRequests,
    setRevisionRequests,
    syncConfig,
    currentUser,
    sessionEpochRef,
    appliedSyncSeqRef,
    currentUserRef,
    showCenterPopup,
    showToast,
    requestConfirm,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    executeReviseMeter,
    executeResetMeter,
    executeRevisePayment,
    executeCancelPayment
  });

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
        <AppMainContent
          activeTab={activeTab}
          isAdmin={isAdmin}
          dashboardProps={{
            settings,
            customers,
            meterRecords,
            transactions,
            revisionRequests,
            onApproveRevisionRequest: isAdmin ? handleApproveRevisionRequest : undefined,
            onRejectRevisionRequest: isAdmin ? handleRejectRevisionRequest : undefined,
            onNavigate: setActiveTab,
            onSelectCustomerForPayment: handleSelectCustomerForPayment,
            onOpenMeterModal: handleOpenMeterModal,
            onOpenReconciliation: () => isAdmin && setIsReconciliationModalOpen(true),
            onShowToast: showToast,
            userRole: currentUser.role,
            currentUsername: currentUser.username
          }}
          customerProps={{
            customers,
            meterRecords,
            transactions,
            settings,
            onAddCustomer: handleAddCustomer,
            onBulkAddCustomers: handleBulkAddCustomers,
            onUpdateCustomer: handleUpdateCustomer,
            onDeleteCustomer: handleDeleteCustomer,
            onSelectCustomerForPayment: handleSelectCustomerForPayment,
            onOpenMeterModal: handleOpenMeterModal,
            onRequestConfirm: requestConfirm,
            onShowToast: showToast,
            userRole: currentUser.role
          }}
          meterProps={{
            customers,
            meterRecords,
            settings,
            onSaveMeter: handleSaveMeter,
            onReviseMeter: handleReviseMeter,
            onResetMeter: handleResetMeter,
            onSelectCustomerForPayment: handleSelectCustomerForPayment,
            initialSelectedCustomerId: targetCustomerId,
            transactions,
            revisionRequests,
            onSubmitRevisionRequest: !isAdmin ? handleSubmitRevisionRequest : undefined,
            onRequestConfirm: requestConfirm,
            onShowToast: showToast,
            userRole: currentUser.role,
            currentUserName: currentUser.namaLengkap,
            webAppUrl: syncConfig.webAppUrl,
            authToken: currentUser.token
          }}
          paymentProps={{
            customers,
            meterRecords,
            transactions,
            revisionRequests,
            onSubmitRevisionRequest: !isAdmin ? handleSubmitRevisionRequest : undefined,
            settings,
            onProcessPayment: handleProcessPayment,
            lastConfirmedPayment,
            onClearLastConfirmedPayment: () => setLastConfirmedPayment(null),
            isSubmittingPayment,
            selectedCustomerId: targetCustomerId,
            onPrintReceipt: handlePrintReceipt,
            onNavigateToHistory: () => isAdmin && setActiveTab('riwayat'),
            onShowToast: showToast,
            userRole: currentUser.role,
            currentUserName: currentUser.namaLengkap
          }}
          reportProps={{
            settings,
            customers,
            meterRecords,
            transactions,
            archivedReports: periodReports,
            onArchiveCurrentPeriod: handleArchiveCurrentPeriod,
            onShowToast: showToast,
            userRole: currentUser.role,
            onLoadAllHistory: isAdmin && Boolean((syncConfig.webAppUrl || '').trim()) ? handleLoadAllHistory : undefined,
            isLoadingAllHistory,
            isLoadingArchives,
            hasAllHistoryLoaded,
            hasOlderHistory
          }}
          historyProps={{
            transactions,
            meterRecords,
            customers,
            settings,
            onPrintReceipt: handlePrintReceipt,
            onRevisePayment: handleRevisePayment,
            onCancelPayment: handleCancelPayment,
            onOpenReconciliation: () => setIsReconciliationModalOpen(true),
            onOpenAuditLog: () => setActiveTab('audit_log'),
            onShowToast: showToast,
            userRole: currentUser.role,
            onLoadAllHistory: Boolean((syncConfig.webAppUrl || '').trim()) ? handleLoadAllHistory : undefined,
            isLoadingAllHistory,
            hasAllHistoryLoaded,
            hasOlderHistory
          }}
          auditLogProps={{
            webAppUrl: syncConfig.webAppUrl,
            authToken: currentUser.token,
            onShowToast: showToast
          }}
          settingProps={{
            settings,
            customers: isAdmin ? customers : [],
            meterRecords: isAdmin ? meterRecords : [],
            transactions: isAdmin ? transactions : [],
            periodReports: isAdmin ? periodReports : [],
            onUpdateSettings: handleUpdateSettings,
            onExportJson: handleExportJson,
            onImportJson: handleImportJson,
            onResetDefault: isAdmin ? handleResetDefault : undefined,
            syncConfig,
            onUpdateSyncConfig: handleUpdateSyncConfig,
            onOpenSyncModal: () => isAdmin && setIsSyncModalOpen(true),
            onOpenRollover: () => isAdmin && setIsRolloverModalOpen(true),
            onOpenGuide: () => setIsGuideModalOpen(true),
            onDownloadSheet: isAdmin ? handleDownloadSheet : undefined,
            onOpenAppsScriptHub: isAdmin ? () => setActiveTab('apps_script') : undefined,
            onOpenHistory: isAdmin ? () => setActiveTab('riwayat') : undefined,
            onOpenAuditLog: isAdmin ? () => setActiveTab('audit_log') : undefined,
            currentUser,
            users: isAdmin ? users : [],
            onAddUser: isAdmin ? handleAddUser : undefined,
            onUpdateUser: isAdmin ? handleUpdateUser : undefined,
            onDeleteUser: isAdmin ? handleDeleteUser : undefined,
            onForceLogoutUser: isAdmin ? handleForceLogoutUser : undefined,
            onRefreshUsers: isAdmin ? handleRefreshUsers : undefined,
            onChangeOwnPassword: handleChangeOwnPassword,
            onLogout: handleLogout,
            onRequestConfirm: requestConfirm,
            onShowToast: showToast
          }}
          appsScriptHubProps={{
            settings,
            customers,
            meterRecords,
            transactions,
            onDownloadTemplate: handleDownloadSheet
          }}
        />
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
