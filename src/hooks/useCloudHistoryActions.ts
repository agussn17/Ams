import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  ArchivedPeriodReport,
  AuthSessionUser,
  Customer,
  GoogleSyncConfig,
  MeterRecord,
  PaymentTransaction,
  RevisionRequest,
  SystemSettings
} from '../types';
import {
  REQUIRED_API_VERSION,
  flushOfflineActions,
  hasPendingOfflineActions,
  hasInflightActions,
  isSnapshotUnstableResponse,
  canApplySnapshotResponse,
  isSameActiveAsyncSession
} from '../utils/offlineSync';
import { FETCH_TIMEOUT_MS, fetchJsonWithTimeout } from '../utils/appStateHelpers';
import { isValidGasWebAppUrl } from '../utils/formatters';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ApplySyncedDataInput {
  customers?: Customer[];
  meterRecords?: MeterRecord[];
  transactions?: PaymentTransaction[];
  settings?: SystemSettings;
  revisionRequests?: RevisionRequest[];
  archivedReports?: ArchivedPeriodReport[];
}

interface UseCloudHistoryActionsOptions {
  syncConfig: GoogleSyncConfig;
  currentUserToken?: string;
  isAdmin: boolean;
  activeTab: string;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  sessionEpochRef: MutableRefObject<number>;
  backendApiVersionRef: MutableRefObject<number | null>;
  serverDataVersionRef: MutableRefObject<number | null>;
  applySyncedDataRef: MutableRefObject<(data: ApplySyncedDataInput) => void>;
  updateBackendApiVersion: (rawVersion: unknown) => number;
  mergeArchivedReports: (incoming: ArchivedPeriodReport[]) => void;
  setHasAllHistoryLoaded: Dispatch<SetStateAction<boolean>>;
  setHasOlderHistory: Dispatch<SetStateAction<boolean>>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
}

export function useCloudHistoryActions({
  syncConfig,
  currentUserToken,
  isAdmin,
  activeTab,
  currentUserRef,
  sessionEpochRef,
  backendApiVersionRef,
  serverDataVersionRef,
  applySyncedDataRef,
  updateBackendApiVersion,
  mergeArchivedReports,
  setHasAllHistoryLoaded,
  setHasOlderHistory,
  showToast
}: UseCloudHistoryActionsOptions) {
  const [isLoadingArchives, setIsLoadingArchives] = useState(false);
  const isFetchingArchivesRef = useRef(false);
  const [isLoadingAllHistory, setIsLoadingAllHistory] = useState(false);

  const handleLoadAllHistory = useCallback(async () => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUserToken || '';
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
  }, [syncConfig.webAppUrl, currentUserToken, showToast, updateBackendApiVersion]);

  const loadArchivedReportsFromCloud = useCallback(async () => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUserToken || '';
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
  }, [syncConfig.webAppUrl, currentUserToken, isAdmin, mergeArchivedReports]);

  useEffect(() => {
    if (activeTab === 'laporan' && isAdmin) {
      void loadArchivedReportsFromCloud();
    }
  }, [activeTab, isAdmin, loadArchivedReportsFromCloud]);

  return {
    isLoadingArchives,
    isLoadingAllHistory,
    handleLoadAllHistory
  };
}
