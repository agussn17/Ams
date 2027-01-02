import type { BillingActionsOptions } from './billingActionTypes';
import type { Customer, MeterRecord, PaymentTransaction, PaymentRevisionLog } from '../types';
import type { PendingOptimisticPayment } from '../utils/appStateHelpers';
import {
  getUncommittedPaidDeltaForCustomer,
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
  applySequentialPaymentRevision,
  applySequentialPaymentCancel,
  isPaymentTxInFlight,
  isSameActiveAsyncSession
} from '../utils/appStateHelpers';
import { getTxMonthKey, periodNameToKey } from '../utils/periodReports';
import { formatPeriode, formatTanggal, formatRupiah } from '../utils/formatters';
import { sendOrQueueActionWithResult, hasPendingOfflineActions, hasInflightActions } from '../utils/offlineSync';

export function usePaymentActions(options: BillingActionsOptions) {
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
    bumpCustomerPaymentVersion,
    appliedSyncSeqRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    rolledBackTxIdsRef,
    showCenterPopup,
    showToast,
    requestConfirm,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    currentUserRef
  } = options;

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
    handleProcessPayment,
    executeRevisePayment,
    handleRevisePayment,
    executeCancelPayment,
    handleCancelPayment
  };
}
