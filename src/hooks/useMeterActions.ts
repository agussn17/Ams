import type { BillingActionsOptions } from './billingActionTypes';
import type { MeterRecord, MeterRevisionLog } from '../types';
import {
  getUncommittedPaidDeltaForCustomer,
  resolveSaveMeterCommitAllowed,
  applySafeSaveMeterRollback,
  resolveTargetedRollbackStatus,
  restoreSingleEntityInList,
  resolveAdminWriteFeedback,
  computeRevisedMeterBilling,
  applySequentialMeterRevision,
  applySequentialMeterReset,
  isSameActiveAsyncSession
} from '../utils/appStateHelpers';
import { formatTanggal, formatRupiah, formatNumber } from '../utils/formatters';
import { sendOrQueueActionWithResult, isOfflinePhotoRefReferenced } from '../utils/offlineSync';
import { deleteOfflineMeterPhoto, isOfflinePhotoRef, saveOfflineMeterPhoto } from '../utils/offlinePhotoStore';

export function useMeterActions(options: BillingActionsOptions) {
  const {
    settings,
    customers,
    setCustomers,
    meterRecords,
    setMeterRecords,
    transactions,
    syncConfig,
    currentUser,
    pendingBalanceDraftRef,
    getBalanceDraft,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    bumpCustomerMeterVersion,
    appliedSyncSeqRef,
    latestMeterOpRef,
    pendingOptimisticPaymentsRef,
    pendingOrphanPhotoCleanupsRef,
    showCenterPopup,
    showToast,
    requestConfirm,
    requireAdminAction,
    requireWritableBackend,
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


  return {
    handleSaveMeter,
    executeReviseMeter,
    handleReviseMeter,
    executeResetMeter,
    handleResetMeter
  };
}
