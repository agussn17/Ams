import { useCallback, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  AuthSessionUser,
  Customer,
  GoogleSyncConfig,
  MeterRecord,
  PaymentTransaction,
  RevisionRequest,
  SystemSettings,
  ArchivedPeriodReport
} from '../types';
import {
  REQUIRED_API_VERSION,
  flushOfflineActions,
  hasPendingOfflineActions,
  hasInflightActions,
  isSnapshotUnstableResponse,
  canApplySnapshotResponse,
  parseApiVersion,
  setWritesBlockedByApiVersion,
  cleanupOrphanOfflinePhotos
} from '../utils/offlineSync';
import {
  FETCH_TIMEOUT_MS,
  fetchJsonWithTimeout,
  isSameActiveAsyncSession,
  isPullApplySafe
} from '../utils/appStateHelpers';
import { isValidGasWebAppUrl } from '../utils/formatters';
import { isOfflinePhotoRef } from '../utils/offlinePhotoStore';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ApplySyncedDataInput {
  customers?: Customer[];
  meterRecords?: MeterRecord[];
  transactions?: PaymentTransaction[];
  settings?: SystemSettings;
  revisionRequests?: RevisionRequest[];
  archivedReports?: ArchivedPeriodReport[];
}

interface UseCloudSyncActionsOptions {
  webAppUrl: GoogleSyncConfig['webAppUrl'];
  currentUserToken?: string;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  hasPendingLocalRestoreRef: MutableRefObject<boolean>;
  sessionEpochRef: MutableRefObject<number>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  inFlightPaymentsRef: { current: { size: number } };
  pendingOptimisticPaymentsRef: { current: { size: number } };
  pendingBalanceDraftRef: { current: unknown };
  lastPullTimestampRef: MutableRefObject<number>;
  pendingVersionPullRef: MutableRefObject<boolean>;
  backendApiVersionRef: MutableRefObject<number | null>;
  hasAllHistoryLoadedRef: MutableRefObject<boolean>;
  serverDataVersionRef: MutableRefObject<number | null>;
  applySyncedDataRef: MutableRefObject<(data: ApplySyncedDataInput) => void>;
  meterRecordsRef: MutableRefObject<MeterRecord[]>;
  setPendingLocalRestore: (pending: boolean) => void;
  setHasOlderHistory: Dispatch<SetStateAction<boolean>>;
  setHasAllHistoryLoaded: Dispatch<SetStateAction<boolean>>;
}

export function useCloudSyncActions({
  webAppUrl,
  currentUserToken,
  showToast,
  hasPendingLocalRestoreRef,
  sessionEpochRef,
  currentUserRef,
  inFlightPaymentsRef,
  pendingOptimisticPaymentsRef,
  pendingBalanceDraftRef,
  lastPullTimestampRef,
  pendingVersionPullRef,
  backendApiVersionRef,
  hasAllHistoryLoadedRef,
  serverDataVersionRef,
  applySyncedDataRef,
  meterRecordsRef,
  setPendingLocalRestore,
  setHasOlderHistory,
  setHasAllHistoryLoaded
}: UseCloudSyncActionsOptions) {
  const [backendApiVersion, setBackendApiVersion] = useState<number | null>(null);
  const [isCheckingApiVersion, setIsCheckingApiVersion] = useState(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);

  const updateBackendApiVersion = useCallback((rawVersion: unknown): number => {
    const parsed = parseApiVersion(rawVersion);
    backendApiVersionRef.current = parsed;
    setBackendApiVersion(parsed);
    setWritesBlockedByApiVersion(parsed < REQUIRED_API_VERSION);
    return parsed;
  }, []);

  const isBackendOutdated = Boolean((webAppUrl || '').trim()) &&
    backendApiVersion !== null &&
    backendApiVersion < REQUIRED_API_VERSION;

  const resetBackendApiVersion = useCallback(() => {
    backendApiVersionRef.current = null;
    setBackendApiVersion(null);
  }, [backendApiVersionRef]);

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
    const activeUrl = (options?.urlOverride ?? webAppUrl ?? '').trim();
    const activeToken = currentUserToken || '';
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
      if (!ok) throw new Error(`HTTP ${status}`);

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
  }, [
    webAppUrl,
    currentUserToken,
    showToast,
    checkBackendVersion,
    updateBackendApiVersion,
    hasPendingLocalRestoreRef,
    sessionEpochRef,
    currentUserRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    pendingBalanceDraftRef,
    lastPullTimestampRef,
    backendApiVersionRef,
    hasAllHistoryLoadedRef,
    serverDataVersionRef,
    applySyncedDataRef,
    setPendingLocalRestore,
    setHasOlderHistory,
    setHasAllHistoryLoaded,
    meterRecordsRef
  ]);

  return {
    backendApiVersion,
    isCheckingApiVersion,
    isAutoSyncing,
    isBackendOutdated,
    updateBackendApiVersion,
    resetBackendApiVersion,
    checkBackendVersion,
    pullLatestDataFromCloud
  };
}
