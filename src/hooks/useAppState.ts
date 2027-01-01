/**
 * Central React state and coordination refs for the AMS application.
 * Initial storage/session hydration remains synchronous to preserve startup behavior.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Customer, MeterRecord, PaymentTransaction, SystemSettings, GoogleSyncConfig,
  ArchivedPeriodReport, CheckpointSnapshot, AppUser, AuthSessionUser, RevisionRequest
} from '../types';
import type { TabKey } from '../components/Navigation';
import type { ToastItem, ToastType } from '../components/modals/ToastNotification';
import {
  INITIAL_CUSTOMERS, INITIAL_METER_RECORDS, INITIAL_SETTINGS, INITIAL_TRANSACTIONS, INITIAL_PERIOD_REPORTS
} from '../constants/initialData';
import { formatPeriode, formatTanggal } from './formatters';
import { normalizeUserRole } from './auth';
import {
  getDeadLetterCountForCurrentUser,
  getPendingOfflineCountForCurrentUser,
  getUnownedOfflineQueueCount,
  OfflineActionResult
} from './offlineSync';
import {
  STORAGE_KEY_SETTINGS, STORAGE_KEY_CUSTOMERS, STORAGE_KEY_METERS, STORAGE_KEY_TRANSACTIONS,
  STORAGE_KEY_SYNC, STORAGE_KEY_PERIOD_REPORTS, STORAGE_KEY_CHECKPOINT, STORAGE_KEY_CURRENT_USER,
  STORAGE_KEY_USERS, STORAGE_KEY_REVISION_REQUESTS, safeSetLocalStorage,
  PERSISTED_SESSION_TTL_MS, serializePersistedSession, parsePersistedSession,
  BalanceDraftState, PendingOptimisticPayment
} from './appStateHelpers';

export function useAppState() {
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


  return {
    settings,\n    setSettings,\n    customers,\n    setCustomers,\n    meterRecords,\n    setMeterRecords,\n    transactions,\n    setTransactions,\n    revisionRequests,\n    setRevisionRequests,\n    syncConfig,\n    setSyncConfig,\n    periodReports,\n    setPeriodReports,\n    checkpoint,\n    setCheckpoint,\n    users,\n    setUsers,\n    currentUser,\n    setCurrentUser,\n    activeTab,\n    setActiveTab,\n    targetCustomerId,\n    setTargetCustomerId,\n    deletingUserIds,\n    setDeletingUserIds,\n    isReceiptModalOpen,\n    setIsReceiptModalOpen,\n    activeReceiptTx,\n    setActiveReceiptTx,\n    isRolloverModalOpen,\n    setIsRolloverModalOpen,\n    isGuideModalOpen,\n    setIsGuideModalOpen,\n    isReconciliationModalOpen,\n    setIsReconciliationModalOpen,\n    isSyncModalOpen,\n    setIsSyncModalOpen,\n    hasPendingLocalRestore,\n    setHasPendingLocalRestore,\n    deadLetterCount,\n    setDeadLetterCount,\n    pendingSyncCount,\n    setPendingSyncCount,\n    unownedQueueCount,\n    setUnownedQueueCount,\n    isSubmittingPayment,\n    setIsSubmittingPayment,\n    swUpdateAvailable,\n    setSwUpdateAvailable,\n    lastConfirmedPayment,\n    setLastConfirmedPayment,\n    centerPopup,\n    setCenterPopup,\n    toasts,\n    setToasts,\n    confirmConfig,\n    setConfirmConfig,\n    sessionMetaRef,\n    latestSettingsOpRef,\n    latestBulkCustomerOpRef,\n    hasPendingLocalRestoreRef,\n    hasShownRestorePauseToastRef,\n    setPendingLocalRestore,\n    storageSyncedKeysRef,\n    customersRef,\n    meterRecordsRef,\n    transactionsRef,\n    pendingBalanceDraftRef,\n    getBalanceDraft,\n    sessionEpochRef,\n    customerMeterVersionRef,\n    customerPaymentVersionRef,\n    bumpCustomerMeterVersion,\n    bumpCustomerPaymentVersion,\n    appliedSyncSeqRef,\n    lastUsersFetchAtRef,\n    latestMeterOpRef,\n    inFlightPaymentsRef,\n    pendingOptimisticPaymentsRef,\n    rolledBackTxIdsRef,\n    pendingOrphanPhotoCleanupsRef,\n    showCenterPopup,\n    showToast,\n    dismissToast,\n    requestConfirm
  };
}
