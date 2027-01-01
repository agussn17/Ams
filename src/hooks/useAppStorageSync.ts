import { useEffect } from 'react';
import type { MutableRefObject } from 'react';
import type { useAppState } from './useAppState';
import {
  INITIAL_CUSTOMERS,
  INITIAL_METER_RECORDS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
  INITIAL_PERIOD_REPORTS
} from '../constants/initialData';
import { formatPeriode } from '../utils/formatters';
import {
  setOfflineContext,
  getPendingOfflineCountForCurrentUser,
  getDeadLetterCountForCurrentUser,
  getUnownedOfflineQueueCount
} from '../utils/offlineSync';
import { clearPrivatePhotoCache } from '../utils/photoLoader';
import {
  STORAGE_KEY_CURRENT_USER,
  STORAGE_KEY_USERS,
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_CUSTOMERS,
  STORAGE_KEY_METERS,
  STORAGE_KEY_TRANSACTIONS,
  STORAGE_KEY_REVISION_REQUESTS,
  STORAGE_KEY_SYNC,
  STORAGE_KEY_PERIOD_REPORTS,
  STORAGE_KEY_CHECKPOINT,
  safeSetLocalStorage,
  PERSISTED_SESSION_TTL_MS,
  parsePersistedSession,
  persistSessionEnvelopeForUser
} from '../utils/appStateHelpers';

type AppState = ReturnType<typeof useAppState>;
type AppStorageSyncOptions = Pick<AppState, 'users' | 'setUsers' | 'settings' | 'setSettings' | 'customers' | 'setCustomers' | 'meterRecords' | 'setMeterRecords' | 'transactions' | 'setTransactions' | 'revisionRequests' | 'setRevisionRequests' | 'syncConfig' | 'setSyncConfig' | 'periodReports' | 'setPeriodReports' | 'checkpoint' | 'setCheckpoint' | 'currentUser' | 'setCurrentUser' | 'setTargetCustomerId' | 'setLastConfirmedPayment' | 'setDeadLetterCount' | 'setPendingSyncCount' | 'setUnownedQueueCount' | 'setPendingLocalRestore' | 'setIsSubmittingPayment' | 'setActiveTab' | 'sessionMetaRef' | 'storageSyncedKeysRef' | 'lastUsersFetchAtRef' | 'pendingOrphanPhotoCleanupsRef' | 'sessionEpochRef' | 'appliedSyncSeqRef' | 'latestMeterOpRef' | 'customerMeterVersionRef' | 'customerPaymentVersionRef' | 'inFlightPaymentsRef' | 'pendingOptimisticPaymentsRef' | 'rolledBackTxIdsRef' | 'pendingBalanceDraftRef' | 'showToast'> & {
  currentUserRef: MutableRefObject<AppState['currentUser']>;
  notifyStorageQuotaFailure: (label: string) => void;
};

export function useAppStorageSync(options: AppStorageSyncOptions): void {
  const {
    users,
    setUsers,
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
    currentUser,
    setCurrentUser,
    setTargetCustomerId,
    setLastConfirmedPayment,
    setDeadLetterCount,
    setPendingSyncCount,
    setUnownedQueueCount,
    setPendingLocalRestore,
    setIsSubmittingPayment,
    setActiveTab,
    sessionMetaRef,
    storageSyncedKeysRef,
    lastUsersFetchAtRef,
    pendingOrphanPhotoCleanupsRef,
    sessionEpochRef,
    appliedSyncSeqRef,
    latestMeterOpRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    rolledBackTxIdsRef,
    pendingBalanceDraftRef,
    showToast,
    currentUserRef,
    notifyStorageQuotaFailure
  } = options;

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
}
