/**
 * Cash reconciliation, period snapshot and month rollover workflows.
 * Existing validation, server calls, local snapshots and state transitions are preserved.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  RevisionRequest,
  SystemSettings,
  GoogleSyncConfig,
  AuthSessionUser
} from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import type { BalanceDraftState } from '../utils/appStateHelpers';
import {
  createSnapshotFromState,
  filterTransactionsByPeriod
} from '../utils/periodReports';
import {
  isSameActiveAsyncSession,
  resolveAdminWriteFeedback,
  removeOptimisticTransactionById
} from '../utils/appStateHelpers';
import { formatPeriode, formatTanggal, formatRupiah } from '../utils/formatters';
import {
  sendOrQueueActionWithResult,
  hasAnyPendingOfflineActions,
  hasInflightActions
} from '../utils/offlineSync';
import { getDeadLetterCountForCurrentUser } from '../utils/offlineSync';

export interface PeriodActionsOptions {
  settings: SystemSettings;
  setSettings: Dispatch<SetStateAction<SystemSettings>>;
  customers: Customer[];
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  meterRecords: MeterRecord[];
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  transactions: PaymentTransaction[];
  setTransactions: Dispatch<SetStateAction<PaymentTransaction[]>>;
  revisionRequests: RevisionRequest[];
  setPeriodReports: Dispatch<SetStateAction<import('../types').ArchivedPeriodReport[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  pendingSyncCount: number;
  isAutoSyncing: boolean;
  setIsRolloverModalOpen: Dispatch<SetStateAction<boolean>>;
  pendingBalanceDraftRef: MutableRefObject<BalanceDraftState | null>;
  sessionEpochRef: MutableRefObject<number>;
  customerMeterVersionRef: MutableRefObject<Map<string, number>>;
  customerPaymentVersionRef: MutableRefObject<Map<string, number>>;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestMeterOpRef: MutableRefObject<Map<string, string>>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
  showToast: (message: string, type?: ToastType, title?: string) => void;
}

export function usePeriodActions(options: PeriodActionsOptions) {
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
    setPeriodReports,
    syncConfig,
    currentUser,
    pendingSyncCount,
    isAutoSyncing,
    setIsRolloverModalOpen,
    pendingBalanceDraftRef,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    appliedSyncSeqRef,
    latestMeterOpRef,
    currentUserRef,
    requireAdminAction,
    requireWritableBackend,
    showCenterPopup,
    showToast
  } = options;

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
  return {
    handleReconcileCash,
    handleArchiveCurrentPeriod,
    handleConfirmRollover
  };
}
