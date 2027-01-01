import { useCallback, useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AuthSessionUser } from '../types';
import type { useAppState } from './useAppState';
import {
  getPendingOfflineCountForCurrentUser,
  getDeadLetterCountForCurrentUser,
  getUnownedOfflineQueueCount,
  hasInflightActions,
  setOfflineContext
} from '../utils/offlineSync';
import {
  FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  STORAGE_KEY_CURRENT_USER,
  STORAGE_KEY_CUSTOMERS,
  STORAGE_KEY_METERS,
  STORAGE_KEY_TRANSACTIONS,
  STORAGE_KEY_PERIOD_REPORTS,
  STORAGE_KEY_CHECKPOINT,
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_REVISION_REQUESTS
} from '../utils/appStateHelpers';
import { isValidGasWebAppUrl } from '../utils/formatters';
import { clearPrivatePhotoCache } from '../utils/photoLoader';
import {
  INITIAL_CUSTOMERS,
  INITIAL_METER_RECORDS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
  INITIAL_PERIOD_REPORTS
} from '../constants/initialData';

type AppState = ReturnType<typeof useAppState>;
type RequestConfirm = AppState['requestConfirm'];

interface UseSessionActionsOptions {
  appState: AppState;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  requestConfirmRef: MutableRefObject<RequestConfirm>;
  serverDataVersionRef: MutableRefObject<number | null>;
  pendingVersionPullRef: MutableRefObject<boolean>;
  lastPullTimestampRef: MutableRefObject<number>;
  setHasAllHistoryLoaded: Dispatch<SetStateAction<boolean>>;
  setHasOlderHistory: Dispatch<SetStateAction<boolean>>;
}

export function useSessionActions({
  appState,
  currentUserRef,
  requestConfirmRef,
  serverDataVersionRef,
  pendingVersionPullRef,
  lastPullTimestampRef,
  setHasAllHistoryLoaded,
  setHasOlderHistory
}: UseSessionActionsOptions) {
  const performSessionExit = useCallback(() => {
    const activeUrl = (appState.syncConfig.webAppUrl || '').trim();
    const activeToken = appState.currentUser?.token || '';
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
    appState.setPendingSyncCount(0);
    appState.setDeadLetterCount(0);
    appState.setUnownedQueueCount(getUnownedOfflineQueueCount());
    clearPrivatePhotoCache();
    serverDataVersionRef.current = null;
    pendingVersionPullRef.current = false;
    lastPullTimestampRef.current = 0;
    appState.lastUsersFetchAtRef.current = 0;
    appState.sessionMetaRef.current = null;
    appState.latestSettingsOpRef.current = null;
    appState.latestBulkCustomerOpRef.current = null;
    setHasAllHistoryLoaded(false);
    setHasOlderHistory(false);
    appState.setCurrentUser(null);
    // AMS-10: pertahankan verifier login offline (STORAGE_KEY_USERS, batas 7 hari di LoginView)
    // saat sesi berakhir atau logout agar petugas di lapangan tetap bisa masuk saat offline.
    appState.setCustomers(INITIAL_CUSTOMERS);
    appState.setMeterRecords(INITIAL_METER_RECORDS);
    appState.setTransactions(INITIAL_TRANSACTIONS);
    appState.setRevisionRequests([]);
    appState.setPeriodReports(INITIAL_PERIOD_REPORTS);
    appState.setCheckpoint(null);
    appState.setSettings(INITIAL_SETTINGS);
    appState.setTargetCustomerId('');
    appState.setLastConfirmedPayment(null);
    appState.sessionEpochRef.current += 1;
    appState.appliedSyncSeqRef.current += 1;
    appState.setPendingLocalRestore(false);
    appState.pendingBalanceDraftRef.current = null;
    appState.latestMeterOpRef.current.clear();
    appState.customerMeterVersionRef.current.clear();
    appState.customerPaymentVersionRef.current.clear();
    appState.inFlightPaymentsRef.current.clear();
    appState.pendingOptimisticPaymentsRef.current.clear();
    appState.pendingOrphanPhotoCleanupsRef.current.clear();
    appState.rolledBackTxIdsRef.current.clear();
    appState.setIsSubmittingPayment(false);
    appState.setIsReceiptModalOpen(false);
    appState.setIsRolloverModalOpen(false);
    appState.setIsGuideModalOpen(false);
    appState.setIsReconciliationModalOpen(false);
    appState.setIsSyncModalOpen(false);
    appState.setActiveTab('dashboard');
  }, [appState.syncConfig.webAppUrl, appState.currentUser?.token]);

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
        `Masih ada ${details.join(' serta ')}.\\n\\nPerhatian: logout normal TIDAK menghapus antrean offline, dead-letter, maupun foto meter lokal di profil browser ini agar data tidak hilang. Hindari memakai profil browser bersama.`,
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
      appState.showToast('Sesi login Anda telah berakhir. Data antrean offline tetap aman di perangkat; silakan login kembali.', 'warning', 'Sesi Habis');
      performSessionExit();
    };
    window.addEventListener('auth-expired', handleAuthExpired);
    return () => window.removeEventListener('auth-expired', handleAuthExpired);
  }, [performSessionExit, appState.showToast]);

  return { handleLogout };
}
