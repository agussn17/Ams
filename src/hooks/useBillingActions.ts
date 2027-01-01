/**
 * Meter, payment, and billing workflows.
 * Existing action bodies remain unchanged; this hook groups their shared state
 * and synchronization dependencies outside the top-level App component.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  GoogleSyncConfig,
  AuthSessionUser
} from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import type { BalanceDraftState, PendingOptimisticPayment } from '../utils/appStateHelpers';
import type { OfflineActionResult } from '../utils/offlineSync';
import {
  getUncommittedPaidDeltaForCustomer,
  resolveSaveMeterCommitAllowed,
  applySafeSaveMeterRollback,
  shouldRollbackOptimisticPayment,
  removeOptimisticTransactionById,
  rollbackMeterRecordPaymentDelta,
  registerInFlightPayment,
  releaseInFlightPayment,
  releasePendingOptimisticPayment,
  rollbackCustomerPaymentDeltaClamped,
  resolveTargetedRollbackStatus,
  restoreSingleEntityInList,
  restoreTransactionSnapshotInList,
  applyAtomicPaymentMutationRollback,
  canSafePullAfterSkippedRollback,
  resolveAdminWriteFeedback,
  computeRevisedMeterBilling,
  applySequentialMeterRevision,
  applySequentialMeterReset,
  applySequentialPaymentRevision,
  applySequentialPaymentCancel,
  isPaymentTxInFlight
} from '../utils/appStateHelpers';
import { getTxMonthKey, periodNameToKey } from '../utils/periodReports';
import { formatPeriode, formatTanggal, formatRupiah, formatNumber } from '../utils/formatters';
import { sendOrQueueActionWithResult, hasPendingOfflineActions, hasInflightActions } from '../utils/offlineSync';
import {
  isOfflinePhotoRefReferenced,
  deleteOfflineMeterPhoto,
  isOfflinePhotoRef,
  saveOfflineMeterPhoto
} from '../utils/offlinePhotoStore';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

interface BillingActionOptions {
  skipRemote?: boolean;
  silent?: boolean;
}

export interface BillingActionsOptions {
  settings: SystemSettings;
  customers: Customer[];
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  meterRecords: MeterRecord[];
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  transactions: PaymentTransaction[];
  setTransactions: Dispatch<SetStateAction<PaymentTransaction[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  isSubmittingPayment: boolean;
  setIsSubmittingPayment: Dispatch<SetStateAction<boolean>>;
  setLastConfirmedPayment: Dispatch<SetStateAction<PaymentTransaction | null>>;
  customersRef: MutableRefObject<Customer[]>;
  meterRecordsRef: MutableRefObject<MeterRecord[]>;
  transactionsRef: MutableRefObject<PaymentTransaction[]>;
  pendingBalanceDraftRef: MutableRefObject<BalanceDraftState | null>;
  getBalanceDraft: () => BalanceDraftState;
  sessionEpochRef: MutableRefObject<number>;
  customerMeterVersionRef: MutableRefObject<Map<string, number>>;
  customerPaymentVersionRef: MutableRefObject<Map<string, number>>;
  bumpCustomerMeterVersion: (targetUpper: string) => void;
  bumpCustomerPaymentVersion: (targetUpper: string) => void;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestMeterOpRef: MutableRefObject<Map<string, string>>;
  inFlightPaymentsRef: MutableRefObject<Map<string, symbol>>;
  pendingOptimisticPaymentsRef: MutableRefObject<Map<string, PendingOptimisticPayment>>;
  rolledBackTxIdsRef: MutableRefObject<Set<string>>;
  pendingOrphanPhotoCleanupsRef: MutableRefObject<Map<string, { oldFotoRef?: string; status: OfflineActionResult['status'] }>>;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  requestConfirm: (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmText?: string,
    isDanger?: boolean
  ) => void;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  pullLatestDataRef: MutableRefObject<(options?: PullLatestDataOptions) => Promise<void>>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
}

export function useBillingActions(options: BillingActionsOptions) {
  const {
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
  } = options;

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

    const saveActionId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'saveMeter',
      actionId: saveActionId,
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

    // Jadwalkan pembersihan foto offline BARU pasca-commit React saat status === 'failed'
    // (jangan hapus saat 'rejected' karena dead-letter LONJAKAN masih membutuhkan foto, dan jangan hapus oldFotoRef).
    if (
      result.status === 'failed' &&
      resolvedFotoMeter &&
      resolvedFotoMeter !== oldFotoRef &&
      isOfflinePhotoRef(resolvedFotoMeter)
    ) {
      pendingOrphanPhotoCleanupsRef.current.set(resolvedFotoMeter.trim(), {
        oldFotoRef,
        status: result.status
      });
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

    // T-01: sinkronkan pendingBalanceDraftRef agar mutasi / rollback satu tick melihat transaksi optimistik
    const paymentCommitDraft = getBalanceDraft();
    pendingBalanceDraftRef.current = {
      transactions: [normalizedTx, ...paymentCommitDraft.transactions],
      customers: paymentCommitDraft.customers.map(c =>
        String(c.id || '').trim().toUpperCase() === targetUpper
          ? { ...c, tunggakan: computedSisa, status: computedStatus }
          : c
      ),
      meterRecords: paymentCommitDraft.meterRecords.map(m => {
        if (String(m.id || '').trim().toUpperCase() === targetUpper) {
          const mTotalTagihan = Math.max(Number(m.totalTagihan) || 0, (Number(m.biayaAir) || 0) + (Number(m.tunggakanLalu) || 0));
          const mTerbayar = (Number(m.terbayar) || 0) + bayar;
          const mSisa = Math.max(0, mTotalTagihan - mTerbayar);
          return { ...m, totalTagihan: mTotalTagihan, terbayar: mTerbayar, sisaTagihan: mSisa, status: mSisa > 0 ? 'BELUM LUNAS' : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT') };
        }
        return m;
      })
    };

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
        periode: settings.periodeAktif,
        kasir: normalizedTx.kasir || currentUser?.namaLengkap || 'Kasir Web',
        keterangan: normalizedTx.keterangan
      });

      if (!isSameActiveUser()) return;

      if (result.status === 'synced') {
        const srv = result.serverData;
        const confirmedAmount = srv?.jumlahBayar !== undefined ? srv.jumlahBayar : bayar;
        const confirmedRemaining = srv?.sisaTunggakan !== undefined ? srv.sisaTunggakan : normalizedTx.sisaTunggakan;
        const confirmedStatus = (srv?.statusPembayaran === 'LUNAS' || srv?.statusPembayaran === 'CICILAN'
          ? srv.statusPembayaran
          : normalizedTx.statusPembayaran) as PaymentTransaction['statusPembayaran'];
        const confirmedTxNo = srv?.noTransaksi || normalizedTx.noTransaksi;
        const syncedTx: PaymentTransaction = {
          ...normalizedTx,
          noTransaksi: confirmedTxNo,
          jumlahBayar: confirmedAmount,
          sisaTunggakan: confirmedRemaining,
          statusPembayaran: confirmedStatus,
          isOfflineCreated: false
        };
        const amountDelta = confirmedAmount - bayar;
        const hasBalanceDrift = amountDelta !== 0 || confirmedRemaining !== computedSisa;
        const reconciledCustStatus: Customer['status'] = confirmedRemaining > 0 ? 'BELUM LUNAS' : 'LUNAS';
        if (hasBalanceDrift) {
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              transactions: pendingBalanceDraftRef.current.transactions.map(t => t.noTransaksi === txNo ? { ...t, ...syncedTx } : t),
              customers: pendingBalanceDraftRef.current.customers.map(c =>
                String(c.id || '').trim().toUpperCase() === targetUpper
                  ? { ...c, tunggakan: confirmedRemaining, status: reconciledCustStatus }
                  : c
              ),
              meterRecords: pendingBalanceDraftRef.current.meterRecords.map(m => {
                if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
                const mTerbayar = Math.max(0, (Number(m.terbayar) || 0) + amountDelta);
                const mStatus: MeterRecord['status'] = confirmedRemaining > 0
                  ? 'BELUM LUNAS'
                  : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
                return { ...m, terbayar: mTerbayar, sisaTagihan: confirmedRemaining, status: mStatus };
              })
            };
          }
          setCustomers(prev => prev.map(c =>
            String(c.id || '').trim().toUpperCase() === targetUpper
              ? { ...c, tunggakan: confirmedRemaining, status: reconciledCustStatus }
              : c
          ));
          setMeterRecords(prev => prev.map(m => {
            if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
            const mTerbayar = Math.max(0, (Number(m.terbayar) || 0) + amountDelta);
            const mStatus: MeterRecord['status'] = confirmedRemaining > 0
              ? 'BELUM LUNAS'
              : (m.isRecorded ? 'LUNAS' : 'BELUM INPUT');
            return { ...m, terbayar: mTerbayar, sisaTagihan: confirmedRemaining, status: mStatus };
          }));
        }
        setTransactions(prev => prev.map(t => t.noTransaksi === txNo ? { ...t, ...syncedTx } : t));
        setLastConfirmedPayment(syncedTx);
        const changeSuffix = srv?.kembalian && srv.kembalian > 0
          ? ` • Kembalian ${formatRupiah(srv.kembalian)}`
          : '';
        showCenterPopup(
          'Pembayaran Berhasil',
          `${syncedTx.namaPelanggan} • ${formatRupiah(confirmedAmount)} (${confirmedStatus})${changeSuffix}`,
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
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const applySeqBefore = appliedSyncSeqRef.current;
    const isSameActiveSession = () =>
      Boolean(actionUsername) &&
      sessionEpochRef.current === sessionEpochBefore &&
      (currentUserRef.current?.username || '').trim().toLowerCase() === actionUsername;
    const existingRec = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const oldFotoRef = existingRec?.fotoMeter;
    let resolvedFotoMeter = fotoMeter;
    if (fotoMeter && fotoMeter.startsWith('data:image/')) {
      resolvedFotoMeter = await saveOfflineMeterPhoto(fotoMeter, targetUpper);
      // T-03: batalkan jika sesi berganti atau sinkronisasi cloud baru masuk saat menyimpan foto
      if (!isSameActiveSession() || appliedSyncSeqRef.current !== applySeqBefore) {
        if (resolvedFotoMeter && isOfflinePhotoRef(resolvedFotoMeter) && !isOfflinePhotoRefReferenced(resolvedFotoMeter)) {
          void deleteOfflineMeterPhoto(resolvedFotoMeter);
        }
        return;
      }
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
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const revOpId = `rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, revOpId);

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
      const expectedMeterKini = latestMeterForRevision?.meterKini ?? existingRec?.meterKini;
      const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'reviseMeter',
        actionId: requestId,
        id,
        periode: settings.periodeAktif,
        ...(expectedMeterKini !== undefined ? { expectedMeterKini } : {}),
        meterKiniBaru: newMeterKini,
        meterKini: newMeterKini,
        meterLalu: newMeterLalu,
        alasan: reason,
        reason,
        petugas: petugas || currentUser?.namaLengkap || 'Admin',
        fotoMeter: resolvedFotoMeter,
        konfirmasiLonjakan
      });
      if (result.status === 'synced' && shouldCleanOldPhoto && oldFotoRef && !isOfflinePhotoRefReferenced(oldFotoRef)) {
        void deleteOfflineMeterPhoto(oldFotoRef);
      }
      const sameSession = isSameActiveSession();
      if (!sameSession) return;
      if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
        const rollbackStatus = resolveTargetedRollbackStatus({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: revOpId,
          currentOpId: latestMeterOpRef.current.get(targetUpper),
          expectedPaymentVersion: paymentVersionBefore,
          currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
        });
        if (rollbackStatus === 'ok') {
          bumpCustomerMeterVersion(targetUpper);
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              ...pendingBalanceDraftRef.current,
              meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, latestMeterForRevision),
              customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, latestCustomerForRevision)
            };
          }
          setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, latestMeterForRevision));
          setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, latestCustomerForRevision));
        }
        // Jadwalkan pembersihan foto offline BARU pasca-commit React hanya saat status === 'failed'
        // (bukan 'rejected' karena dead-letter LONJAKAN masih butuh foto, dan jangan hapus oldFotoRef).
        if (
          result.status === 'failed' &&
          resolvedFotoMeter &&
          resolvedFotoMeter !== oldFotoRef &&
          isOfflinePhotoRef(resolvedFotoMeter)
        ) {
          pendingOrphanPhotoCleanupsRef.current.set(resolvedFotoMeter.trim(), {
            oldFotoRef,
            status: result.status
          });
        }
      }
      if (!options?.silent) {
        const feedback = resolveAdminWriteFeedback(result, {
          syncedTitle: 'Revisi Meter Berhasil',
          syncedMessage: `${cust.nama} • Meter Kini menjadi ${formatNumber(newMeterKini)} m³`,
          queuedMessage: `${cust.nama} • Revisi meter disimpan di antrean offline menunggu sinkronisasi.`
        });
        if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
        if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
      }
      return;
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

    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetUpper
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const resetOpId = `reset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    pendingBalanceDraftRef.current = resetResult.nextDraft;
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, resetOpId);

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
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      const resetRequestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      void sendOrQueueActionWithResult(
        syncConfig.webAppUrl,
        currentUser?.token,
        {
          action: 'resetMeter',
          actionId: resetRequestId,
          id,
          periode: settings.periodeAktif,
          ...(prevMeterSnapshot?.meterKini !== undefined ? { expectedMeterKini: prevMeterSnapshot.meterKini } : {}),
          alasan: reason,
          reason
        },
        { allowQueue: false }
      ).then((result) => {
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
            expectedOpId: resetOpId,
            currentOpId: latestMeterOpRef.current.get(targetUpper),
            expectedPaymentVersion: paymentVersionBefore,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
          });
          if (rollbackStatus === 'ok') {
            bumpCustomerMeterVersion(targetUpper);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = {
                ...pendingBalanceDraftRef.current,
                meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, prevMeterSnapshot),
                customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, cust)
              };
            }
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, prevMeterSnapshot));
            setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, cust));
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Catatan Meter Direset',
            syncedMessage: `${cust.nama} dikembalikan ke Belum Input`,
            queuedMessage: `Reset meter ${cust.nama} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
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
    const prevCustomerSnapshot = workingDraft.customers.find(
      c => String(c.id || '').trim().toUpperCase() === targetId
    );
    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetId
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const meterVersionBefore = customerMeterVersionRef.current.get(targetId) || 0;
    pendingBalanceDraftRef.current = revisionResult.nextDraft;
    bumpCustomerPaymentVersion(targetId);
    const paymentVersionAfter = customerPaymentVersionRef.current.get(targetId) || 0;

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
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'revisePayment',
        actionId,
        noTransaksi: txKey,
        jumlahBayarBaru: cleanNewBayar,
        metode: newMetode,
        kasir: newKasir,
        keterangan: newKeterangan,
        alasan: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod)
      }).then((result) => {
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
            expectedPaymentVersion: paymentVersionAfter,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetId) || 0,
            expectedMeterVersion: meterVersionBefore,
            currentMeterVersion: customerMeterVersionRef.current.get(targetId) || 0
          });
          const atomicRollback = applyAtomicPaymentMutationRollback({
            rollbackStatus,
            draft: pendingBalanceDraftRef.current,
            transactions: transactionsRef.current,
            customers: customersRef.current,
            meterRecords: meterRecordsRef.current,
            txKey,
            previousTx: tx,
            expectedRevisionLogId: logEntry.id,
            targetCustomerUpper: targetId,
            previousCustomer: prevCustomerSnapshot,
            previousMeter: prevMeterSnapshot
          });
          if (atomicRollback.applied) {
            bumpCustomerPaymentVersion(targetId);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = atomicRollback.draft;
            }
            setTransactions(prev => restoreTransactionSnapshotInList(prev, txKey, tx, logEntry.id));
            setCustomers(prev => restoreSingleEntityInList(prev, targetId, prevCustomerSnapshot));
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetId, prevMeterSnapshot));
          } else if (
            canSafePullAfterSkippedRollback({
              sameSession,
              hasPendingOffline: hasPendingOfflineActions(),
              hasInflight: hasInflightActions(),
              inFlightPaymentCount: inFlightPaymentsRef.current.size,
              pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
              rollbackStatus
            })
          ) {
            void pullLatestDataRef.current({ force: true, silent: true });
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Revisi Pembayaran Berhasil',
            syncedMessage: `${tx.namaPelanggan}: ${formatRupiah(oldBayar)} ➔ ${formatRupiah(cleanNewBayar)}`,
            queuedMessage: `Revisi pembayaran ${tx.namaPelanggan} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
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
    const prevCustomerSnapshot = workingDraft.customers.find(
      c => String(c.id || '').trim().toUpperCase() === targetCustomerUpper
    );
    const prevMeterSnapshot = workingDraft.meterRecords.find(
      m => String(m.id || '').trim().toUpperCase() === targetCustomerUpper
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const meterVersionBefore = customerMeterVersionRef.current.get(targetCustomerUpper) || 0;
    pendingBalanceDraftRef.current = cancelResult.nextDraft;
    bumpCustomerPaymentVersion(targetCustomerUpper);
    const paymentVersionAfter = customerPaymentVersionRef.current.get(targetCustomerUpper) || 0;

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
      const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
      const sessionEpochBefore = sessionEpochRef.current;
      void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
        action: 'cancelPayment',
        noTransaksi: txKey,
        alasan: cleanReason,
        reason: cleanReason,
        allowClosedPeriod: Boolean(allowClosedPeriod),
        expectedJumlahBayar: bayarToRevert,
        expectedMetode: tx.metode
      }).then((result) => {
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
            expectedPaymentVersion: paymentVersionAfter,
            currentPaymentVersion: customerPaymentVersionRef.current.get(targetCustomerUpper) || 0,
            expectedMeterVersion: meterVersionBefore,
            currentMeterVersion: customerMeterVersionRef.current.get(targetCustomerUpper) || 0
          });
          const atomicRollback = applyAtomicPaymentMutationRollback({
            rollbackStatus,
            draft: pendingBalanceDraftRef.current,
            transactions: transactionsRef.current,
            customers: customersRef.current,
            meterRecords: meterRecordsRef.current,
            txKey,
            previousTx: tx,
            expectedRevisionLogId: logEntry.id,
            targetCustomerUpper,
            previousCustomer: prevCustomerSnapshot,
            previousMeter: prevMeterSnapshot
          });
          if (atomicRollback.applied) {
            bumpCustomerPaymentVersion(targetCustomerUpper);
            if (pendingBalanceDraftRef.current) {
              pendingBalanceDraftRef.current = atomicRollback.draft;
            }
            setTransactions(prev => restoreTransactionSnapshotInList(prev, txKey, tx, logEntry.id));
            setCustomers(prev => restoreSingleEntityInList(prev, targetCustomerUpper, prevCustomerSnapshot));
            setMeterRecords(prev => restoreSingleEntityInList(prev, targetCustomerUpper, prevMeterSnapshot));
          } else if (
            canSafePullAfterSkippedRollback({
              sameSession,
              hasPendingOffline: hasPendingOfflineActions(),
              hasInflight: hasInflightActions(),
              inFlightPaymentCount: inFlightPaymentsRef.current.size,
              pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
              rollbackStatus
            })
          ) {
            void pullLatestDataRef.current({ force: true, silent: true });
          }
        }
        if (!options?.silent) {
          const feedback = resolveAdminWriteFeedback(result, {
            syncedTitle: 'Transaksi Dibatalkan',
            syncedMessage: `${tx.namaPelanggan} • ${formatRupiah(cancelResult.bayarToRevert)} dikembalikan ke tagihan`,
            queuedMessage: `Pembatalan transaksi ${tx.namaPelanggan} disimpan di antrean offline menunggu sinkronisasi.`
          });
          if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
          if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
        }
      });
      return;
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
  return {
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
  };
}
