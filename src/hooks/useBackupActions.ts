/**
 * JSON backup, restore, export/import and reset workflows.
 * The original validation, backup ordering, local rollback and state cleanup
 * are kept in the moved handler bodies.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  ArchivedPeriodReport,
  CheckpointSnapshot,
  AppUser,
  AuthSessionUser,
  RevisionRequest,
  GoogleSyncConfig
} from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import type { BalanceDraftState, PendingOptimisticPayment } from '../utils/appStateHelpers';
import {
  isSameActiveAsyncSession,
  reconcileBalancesByCustomerAuthority
} from '../utils/appStateHelpers';
import { formatPeriode, formatTanggal, isValidGasWebAppUrl } from '../utils/formatters';
import { verifyLocalUserPassword } from '../utils/auth';
import {
  hasAnyPendingOfflineActions,
  clearOfflineDeadLetters,
  clearOfflineQueue
} from '../utils/offlineSync';
import { clearPrivatePhotoCache } from '../utils/photoLoader';
import { clearAllOfflineMeterPhotos } from '../utils/offlinePhotoStore';
import {
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_CUSTOMERS,
  STORAGE_KEY_METERS,
  STORAGE_KEY_TRANSACTIONS,
  STORAGE_KEY_SYNC,
  STORAGE_KEY_PERIOD_REPORTS,
  STORAGE_KEY_CHECKPOINT,
  STORAGE_KEY_REVISION_REQUESTS,
  safeSetLocalStorage,
  FETCH_TIMEOUT_MS,
  fetchJsonWithTimeout
} from '../utils/appStateHelpers';
import {
  INITIAL_CUSTOMERS,
  INITIAL_METER_RECORDS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
  INITIAL_PERIOD_REPORTS
} from '../constants/initialData';

export interface BackupActionsOptions {
  settings: SystemSettings;
  setSettings: Dispatch<SetStateAction<SystemSettings>>;
  customers: Customer[];
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  meterRecords: MeterRecord[];
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  transactions: PaymentTransaction[];
  setTransactions: Dispatch<SetStateAction<PaymentTransaction[]>>;
  revisionRequests: RevisionRequest[];
  setRevisionRequests: Dispatch<SetStateAction<RevisionRequest[]>>;
  syncConfig: GoogleSyncConfig;
  setSyncConfig: Dispatch<SetStateAction<GoogleSyncConfig>>;
  periodReports: ArchivedPeriodReport[];
  setPeriodReports: Dispatch<SetStateAction<ArchivedPeriodReport[]>>;
  setCheckpoint: Dispatch<SetStateAction<CheckpointSnapshot | null>>;
  users: AppUser[];
  currentUser: AuthSessionUser | null;
  isAdmin: boolean;
  hasOlderHistory: boolean;
  setHasAllHistoryLoaded: Dispatch<SetStateAction<boolean>>;
  setHasOlderHistory: Dispatch<SetStateAction<boolean>>;
  setTargetCustomerId: Dispatch<SetStateAction<string>>;
  setIsReceiptModalOpen: Dispatch<SetStateAction<boolean>>;
  setActiveReceiptTx: Dispatch<SetStateAction<PaymentTransaction | null>>;
  setIsRolloverModalOpen: Dispatch<SetStateAction<boolean>>;
  setIsReconciliationModalOpen: Dispatch<SetStateAction<boolean>>;
  setDeadLetterCount: Dispatch<SetStateAction<number>>;
  setIsSubmittingPayment: Dispatch<SetStateAction<boolean>>;
  setLastConfirmedPayment: Dispatch<SetStateAction<PaymentTransaction | null>>;
  setPendingLocalRestore: (pending: boolean) => void;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  pendingBalanceDraftRef: MutableRefObject<BalanceDraftState | null>;
  sessionEpochRef: MutableRefObject<number>;
  customerMeterVersionRef: MutableRefObject<Map<string, number>>;
  customerPaymentVersionRef: MutableRefObject<Map<string, number>>;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestMeterOpRef: MutableRefObject<Map<string, string>>;
  inFlightPaymentsRef: MutableRefObject<Map<string, symbol>>;
  pendingOptimisticPaymentsRef: MutableRefObject<Map<string, PendingOptimisticPayment>>;
  rolledBackTxIdsRef: MutableRefObject<Set<string>>;
  serverDataVersionRef: MutableRefObject<number | null>;
  pendingVersionPullRef: MutableRefObject<boolean>;
  lastPullTimestampRef: MutableRefObject<number>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
}

export function useBackupActions(options: BackupActionsOptions) {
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
    setCheckpoint,
    users,
    currentUser,
    isAdmin,
    hasOlderHistory,
    setHasAllHistoryLoaded,
    setHasOlderHistory,
    setTargetCustomerId,
    setIsReceiptModalOpen,
    setActiveReceiptTx,
    setIsRolloverModalOpen,
    setIsReconciliationModalOpen,
    setDeadLetterCount,
    setIsSubmittingPayment,
    setLastConfirmedPayment,
    setPendingLocalRestore,
    showToast,
    pendingBalanceDraftRef,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    appliedSyncSeqRef,
    latestMeterOpRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    rolledBackTxIdsRef,
    serverDataVersionRef,
    pendingVersionPullRef,
    lastPullTimestampRef,
    currentUserRef,
    requireAdminAction,
    requireWritableBackend
  } = options;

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
  return {
    handleExportJson,
    handleImportJson,
    handleResetDefault
  };
}
