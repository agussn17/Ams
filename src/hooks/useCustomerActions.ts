/**
 * Customer administration actions.
 * This hook owns the customer add/import/update/delete workflows while preserving
 * the original optimistic state and rollback behavior.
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
import type { BalanceDraftState, PendingOptimisticPayment } from '../utils/appStateHelpers';
import {
  isSameActiveAsyncSession,
  resolveTargetedRollbackStatus,
  restoreSingleEntityInList,
  removeAddedRecordsById,
  canSafePullAfterSkippedRollback,
  captureBalanceMutationSignature,
  evaluateReplaceMasterRollbackAllowed,
  mergeBulkAppendIntoDraft,
  resolveAdminWriteFeedback
} from '../utils/appStateHelpers';
import { sendOrQueueActionWithResult, hasPendingOfflineActions, hasInflightActions } from '../utils/offlineSync';
import { filterTransactionsByPeriod } from '../utils/periodReports';
import { formatPeriode, formatTanggal, formatRupiah, isRevisionLogMethod } from '../utils/formatters';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

export interface CustomerActionsOptions {
  settings: SystemSettings;
  customers: Customer[];
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  meterRecords: MeterRecord[];
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  transactions: PaymentTransaction[];
  revisionRequests: RevisionRequest[];
  setRevisionRequests: Dispatch<SetStateAction<RevisionRequest[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  latestBulkCustomerOpRef: MutableRefObject<string | null>;
  pendingBalanceDraftRef: MutableRefObject<BalanceDraftState | null>;
  getBalanceDraft: () => BalanceDraftState;
  sessionEpochRef: MutableRefObject<number>;
  customerMeterVersionRef: MutableRefObject<Map<string, number>>;
  customerPaymentVersionRef: MutableRefObject<Map<string, number>>;
  bumpCustomerMeterVersion: (targetUpper: string) => void;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestMeterOpRef: MutableRefObject<Map<string, string>>;
  inFlightPaymentsRef: MutableRefObject<Map<string, symbol>>;
  pendingOptimisticPaymentsRef: MutableRefObject<Map<string, PendingOptimisticPayment>>;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  serverDataVersionRef: MutableRefObject<number | null>;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  pullLatestDataRef: MutableRefObject<(options?: PullLatestDataOptions) => Promise<void>>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
}

export function useCustomerActions(options: CustomerActionsOptions) {
  const {
    settings,
    customers,
    setCustomers,
    meterRecords,
    setMeterRecords,
    transactions,
    revisionRequests,
    setRevisionRequests,
    syncConfig,
    currentUser,
    latestBulkCustomerOpRef,
    pendingBalanceDraftRef,
    getBalanceDraft,
    sessionEpochRef,
    customerMeterVersionRef,
    customerPaymentVersionRef,
    bumpCustomerMeterVersion,
    appliedSyncSeqRef,
    latestMeterOpRef,
    inFlightPaymentsRef,
    pendingOptimisticPaymentsRef,
    showCenterPopup,
    showToast,
    serverDataVersionRef,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    currentUserRef
  } = options;

  const handleAddCustomer = async (newCustomer: Customer) => {
    if (!requireAdminAction('penambahan pelanggan')) return;
    if (!requireWritableBackend('menambah pelanggan')) return;
    const targetUpper = String(newCustomer.id || '').trim().toUpperCase();
    const applySeqBefore = appliedSyncSeqRef.current;
    const workingDraft = getBalanceDraft();
    const existedCustomer = workingDraft.customers.some(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const existedMeter = workingDraft.meterRecords.some(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const newMeterRecord: MeterRecord = {
      id: newCustomer.id, nama: newCustomer.nama, meterLalu: newCustomer.meterAwal, meterKini: newCustomer.meterAwal, pemakaian: 0,
      tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: newCustomer.tunggakan, totalTagihan: newCustomer.tunggakan,
      status: newCustomer.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT', terbayar: 0, sisaTagihan: newCustomer.tunggakan, tanggalInput: formatTanggal(new Date())
    };
    const opId = `add-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    latestMeterOpRef.current.set(targetUpper, opId);
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    if (pendingBalanceDraftRef.current) {
      pendingBalanceDraftRef.current = {
        ...pendingBalanceDraftRef.current,
        customers: [...pendingBalanceDraftRef.current.customers, newCustomer],
        meterRecords: [...pendingBalanceDraftRef.current.meterRecords, newMeterRecord]
      };
    }
    setCustomers(prev => [...prev, newCustomer]);
    setMeterRecords(prev => [...prev, newMeterRecord]);

    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'addCustomer',
      id: newCustomer.id,
      nama: newCustomer.nama,
      meterAwal: newCustomer.meterAwal,
      tunggakan: newCustomer.tunggakan,
      status: newCustomer.status
    });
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
        expectedOpId: opId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        latestMeterOpRef.current.delete(targetUpper);
        const addedIdSet = new Set([targetUpper]);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: existedCustomer
              ? pendingBalanceDraftRef.current.customers
              : removeAddedRecordsById(pendingBalanceDraftRef.current.customers, addedIdSet),
            meterRecords: existedMeter
              ? pendingBalanceDraftRef.current.meterRecords
              : removeAddedRecordsById(pendingBalanceDraftRef.current.meterRecords, addedIdSet, m => Boolean(m.isRecorded))
          };
        }
        if (!existedCustomer) {
          setCustomers(prev => removeAddedRecordsById(prev, addedIdSet));
        }
        if (!existedMeter) {
          setMeterRecords(prev => removeAddedRecordsById(prev, addedIdSet, m => Boolean(m.isRecorded)));
        }
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Ditambahkan',
      syncedMessage: `${newCustomer.id} - ${newCustomer.nama}`,
      queuedMessage: `${newCustomer.id} - ${newCustomer.nama} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleBulkAddCustomers = async (newCustomers: Customer[], replaceAll = false, confirmPhrase = '') => {
    if (!requireAdminAction('impor pelanggan massal')) return;
    if (!requireWritableBackend('mengimpor pelanggan massal')) return;
    const cleanConfirmPhrase = String(confirmPhrase || '').trim();
    if (replaceAll && cleanConfirmPhrase !== 'GANTI DATA MASTER') {
      showToast('Ketik frasa persis GANTI DATA MASTER untuk menggantikan seluruh data pelanggan.', 'error', 'Konfirmasi Diperlukan');
      return;
    }
    if (replaceAll && (inFlightPaymentsRef.current.size > 0 || pendingOptimisticPaymentsRef.current.size > 0)) {
      showToast('Masih ada transaksi pembayaran yang sedang diproses. Tunggu selesai sebelum mengganti seluruh data master.', 'error', 'Transaksi Sedang Berjalan');
      return;
    }
    const todayFormatted = formatTanggal(new Date());
    const workingDraft = getBalanceDraft();
    const existingCustomerIds = new Set(
      replaceAll ? [] : workingDraft.customers.map(c => String(c.id || '').trim().toUpperCase()).filter(Boolean)
    );
    const seenIncomingIds = new Set<string>();
    const uniqueIncoming: Customer[] = [];
    let skippedCount = 0;

    for (const raw of newCustomers) {
      const cleanId = String(raw.id || '').trim();
      const normalizedId = cleanId.toUpperCase();
      if (!normalizedId || seenIncomingIds.has(normalizedId) || existingCustomerIds.has(normalizedId)) {
        skippedCount += 1;
        continue;
      }
      seenIncomingIds.add(normalizedId);
      const cleanTunggakan = Math.max(0, Number(raw.tunggakan) || 0);
      uniqueIncoming.push({
        ...raw,
        id: cleanId,
        nama: String(raw.nama || '').trim() || cleanId,
        meterAwal: Math.max(0, Number(raw.meterAwal) || 0),
        tunggakan: cleanTunggakan,
        status: cleanTunggakan > 0 ? 'BELUM LUNAS' : 'LUNAS'
      });
    }

    if (uniqueIncoming.length === 0) {
      showToast(
        skippedCount > 0
          ? `Semua ${skippedCount} data dilewati karena ID pelanggan sudah terdaftar atau tidak valid.`
          : 'Tidak ada data pelanggan baru untuk diimpor.',
        'warning',
        'Tidak Ada Data Baru'
      );
      return;
    }

    const existingMeterIds = new Set(
      replaceAll ? [] : workingDraft.meterRecords.map(m => String(m.id || '').trim().toUpperCase()).filter(Boolean)
    );
    const newMeters: MeterRecord[] = uniqueIncoming
      .filter(c => !existingMeterIds.has(c.id.toUpperCase()))
      .map(c => ({
        id: c.id, nama: c.nama, meterLalu: c.meterAwal, meterKini: c.meterAwal, pemakaian: 0,
        tarif: settings.tarifDefault, biayaAir: 0, tunggakanLalu: c.tunggakan, totalTagihan: c.tunggakan,
        status: (c.tunggakan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status'], terbayar: 0, sisaTagihan: c.tunggakan, tanggalInput: todayFormatted
      }));

    const prevCustomers = workingDraft.customers;
    const prevMeters = workingDraft.meterRecords;
    const draftWasPresent = pendingBalanceDraftRef.current !== null;
    const prevDraftSnapshot = pendingBalanceDraftRef.current;
    const mutationSigBefore = captureBalanceMutationSignature(
      customerMeterVersionRef.current,
      customerPaymentVersionRef.current,
      latestMeterOpRef.current
    );
    const addedCustomerIds = new Set(uniqueIncoming.map(c => c.id.toUpperCase()));
    const addedMeterIds = new Set(newMeters.map(m => m.id.toUpperCase()));
    const bulkOpId = `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    latestBulkCustomerOpRef.current = bulkOpId;

    let nextCustomers: Customer[];
    let nextMeters: MeterRecord[];
    if (replaceAll) {
      nextCustomers = uniqueIncoming;
      nextMeters = newMeters;
    } else {
      const mergedDraft = mergeBulkAppendIntoDraft(
        workingDraft,
        uniqueIncoming,
        newMeters
      );
      pendingBalanceDraftRef.current = mergedDraft;
      nextCustomers = mergedDraft.customers;
      nextMeters = mergedDraft.meterRecords;
    }
    setCustomers(nextCustomers);
    setMeterRecords(nextMeters);

    const versionField = serverDataVersionRef.current !== null
      ? { expectedDataVersion: serverDataVersionRef.current }
      : {};
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const bulkPayload = replaceAll
      ? {
          action: 'syncAllData',
          mode: 'replace-master',
          confirmPhrase: cleanConfirmPhrase,
          ...versionField,
          customers: nextCustomers,
          meterRecords: nextMeters,
          transactions: workingDraft.transactions,
          settings
        }
      : {
          action: 'syncAllData',
          mode: 'append-missing',
          ...versionField,
          customers: uniqueIncoming,
          meterRecords: newMeters
        };
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, bulkPayload);
    const sameSession = isSameActiveAsyncSession(
      sessionEpochBefore,
      actionUsername,
      sessionEpochRef.current,
      currentUserRef.current?.username
    );
    if (!sameSession) return;
    if ((result.status === 'failed' || result.status === 'rejected') && !result.authRequired) {
      if (replaceAll) {
        const draftUnchanged = draftWasPresent
          ? (pendingBalanceDraftRef.current === prevDraftSnapshot || pendingBalanceDraftRef.current === null)
          : pendingBalanceDraftRef.current === null;
        const replaceRollbackStatus = evaluateReplaceMasterRollbackAllowed({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: bulkOpId,
          currentOpId: latestBulkCustomerOpRef.current ?? undefined,
          mutationSigBefore,
          currentMutationSig: captureBalanceMutationSignature(
            customerMeterVersionRef.current,
            customerPaymentVersionRef.current,
            latestMeterOpRef.current
          ),
          inFlightPaymentCount: inFlightPaymentsRef.current.size,
          pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
          draftUnchanged
        });
        if (replaceRollbackStatus === 'ok') {
          if (draftWasPresent) {
            pendingBalanceDraftRef.current = prevDraftSnapshot;
          }
          setCustomers(prevCustomers);
          setMeterRecords(prevMeters);
        } else if (
          canSafePullAfterSkippedRollback({
            sameSession,
            hasPendingOffline: hasPendingOfflineActions(),
            hasInflight: hasInflightActions(),
            inFlightPaymentCount: inFlightPaymentsRef.current.size,
            pendingOptimisticPaymentCount: pendingOptimisticPaymentsRef.current.size,
            rollbackStatus: replaceRollbackStatus
          })
        ) {
          void pullLatestDataRef.current({ force: true, silent: true });
        }
      } else {
        const rollbackStatus = resolveTargetedRollbackStatus({
          isSameSession: sameSession,
          applySeqBefore,
          currentApplySeq: appliedSyncSeqRef.current,
          expectedOpId: bulkOpId,
          currentOpId: latestBulkCustomerOpRef.current ?? undefined
        });
        if (rollbackStatus === 'ok') {
          if (pendingBalanceDraftRef.current) {
            pendingBalanceDraftRef.current = {
              ...pendingBalanceDraftRef.current,
              customers: removeAddedRecordsById(pendingBalanceDraftRef.current.customers, addedCustomerIds),
              meterRecords: removeAddedRecordsById(pendingBalanceDraftRef.current.meterRecords, addedMeterIds, m => Boolean(m.isRecorded))
            };
          }
          setCustomers(prev => removeAddedRecordsById(prev, addedCustomerIds));
          setMeterRecords(prev => removeAddedRecordsById(prev, addedMeterIds, m => Boolean(m.isRecorded)));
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
    }
    const skipNote = skippedCount > 0 ? ` (${skippedCount} duplikat/tidak valid dilewati)` : '';
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Impor Pelanggan Berhasil',
      syncedMessage: `${uniqueIncoming.length} pelanggan berhasil diproses${skipNote}`,
      queuedMessage: `${uniqueIncoming.length} pelanggan disimpan di antrean offline menunggu sinkronisasi${skipNote}`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleUpdateCustomer = async (updated: Customer, alasan: string) => {
    if (!requireAdminAction('perubahan data pelanggan')) return;
    if (!requireWritableBackend('mengubah data pelanggan')) return;
    const cleanAlasan = String(alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan perubahan data pelanggan wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const targetUpper = String(updated.id || '').trim().toUpperCase();
    const workingDraft = getBalanceDraft();
    const existingCustomer = workingDraft.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const existingMeter = workingDraft.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const hasRecordedMeter = Boolean(existingMeter?.isRecorded);
    const cleanMeterAwal = Math.max(0, Number(updated.meterAwal) || 0);
    if (hasRecordedMeter) {
      const currentMeterAwal = Number(existingCustomer?.meterAwal ?? existingMeter?.meterLalu) || 0;
      if (cleanMeterAwal !== currentMeterAwal) {
        showToast(
          'Meter awal tidak dapat diubah melalui Edit Pelanggan karena catatan meter periode aktif sudah terisi. Gunakan menu Revisi Meter (Koreksi Meter Lalu).',
          'error',
          'Meter Awal Terkunci'
        );
        return;
      }
    }
    const cleanTunggakan = Math.max(0, Number(updated.tunggakan) || 0);
    const previousSaldo = existingCustomer
      ? (Number(existingCustomer.tunggakan) || 0)
      : (existingMeter && existingMeter.sisaTagihan !== undefined ? (Number(existingMeter.sisaTagihan) || 0) : 0);
    const deltaSaldo = cleanTunggakan - previousSaldo;
    if (hasRecordedMeter) {
      const oldTunggakanLalu = Number(existingMeter?.tunggakanLalu) || 0;
      if (oldTunggakanLalu + deltaSaldo < 0) {
        showToast(
          `Pengurangan tunggakan (${formatRupiah(Math.abs(deltaSaldo))}) melebihi tunggakan lalu yang tercatat (${formatRupiah(oldTunggakanLalu)}). Gunakan menu Pembayaran untuk mencatat pelunasan.`,
          'error',
          'Penyesuaian Ditolak'
        );
        return;
      }
    }
    const normalizedCustomer: Customer = {
      ...updated,
      meterAwal: cleanMeterAwal,
      tunggakan: cleanTunggakan,
      status: cleanTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'
    };
    const nextMetersDraft = workingDraft.meterRecords.map(m => {
      if (String(m.id || '').trim().toUpperCase() !== targetUpper) return m;
      if (hasRecordedMeter) {
        const nextTunggakanLalu = Math.max(0, (Number(m.tunggakanLalu) || 0) + deltaSaldo);
        const totalTagihan = (Number(m.biayaAir) || 0) + nextTunggakanLalu;
        const terbayar = Number(m.terbayar) || 0;
        const sisaTagihan = Math.max(0, totalTagihan - terbayar);
        return {
          ...m,
          nama: normalizedCustomer.nama,
          tunggakanLalu: nextTunggakanLalu,
          totalTagihan,
          sisaTagihan,
          status: (sisaTagihan > 0 ? 'BELUM LUNAS' : 'LUNAS') as MeterRecord['status']
        };
      }
      const totalTagihan = (Number(m.biayaAir) || 0) + cleanTunggakan;
      const terbayar = Number(m.terbayar) || 0;
      const sisaTagihan = Math.max(0, totalTagihan - terbayar);
      return {
        ...m,
        nama: normalizedCustomer.nama,
        meterLalu: normalizedCustomer.meterAwal,
        meterKini: normalizedCustomer.meterAwal,
        tunggakanLalu: cleanTunggakan,
        totalTagihan,
        sisaTagihan,
        status: (sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT') as MeterRecord['status']
      };
    });
    const nextCustomersDraft = workingDraft.customers.map(c =>
      String(c.id || '').trim().toUpperCase() === targetUpper ? normalizedCustomer : c
    );
    const opId = `cust-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    pendingBalanceDraftRef.current = {
      customers: nextCustomersDraft,
      meterRecords: nextMetersDraft,
      transactions: workingDraft.transactions
    };
    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, opId);

    setCustomers(prev => prev.map(c => String(c.id || '').trim().toUpperCase() === targetUpper ? normalizedCustomer : c));
    setMeterRecords(prev => prev.map(m => {
      if (String(m.id || '').trim().toUpperCase() === targetUpper) {
        if (hasRecordedMeter) {
          const nextTunggakanLalu = Math.max(0, (Number(m.tunggakanLalu) || 0) + deltaSaldo);
          const totalTagihan = (Number(m.biayaAir) || 0) + nextTunggakanLalu;
          const terbayar = Number(m.terbayar) || 0;
          const sisaTagihan = Math.max(0, totalTagihan - terbayar);
          return {
            ...m,
            nama: normalizedCustomer.nama,
            tunggakanLalu: nextTunggakanLalu,
            totalTagihan,
            sisaTagihan,
            status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'LUNAS'
          };
        }
        const totalTagihan = (Number(m.biayaAir) || 0) + cleanTunggakan;
        const terbayar = Number(m.terbayar) || 0;
        const sisaTagihan = Math.max(0, totalTagihan - terbayar);
        return {
          ...m,
          nama: normalizedCustomer.nama,
          meterLalu: normalizedCustomer.meterAwal,
          meterKini: normalizedCustomer.meterAwal,
          tunggakanLalu: cleanTunggakan,
          totalTagihan,
          sisaTagihan,
          status: sisaTagihan > 0 ? 'BELUM LUNAS' : 'BELUM INPUT'
        };
      }
      return m;
    }));
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const prevMeterAwal = existingCustomer ? Number(existingCustomer.meterAwal) || 0 : undefined;
    const prevTunggakan = existingCustomer ? Number(existingCustomer.tunggakan) || 0 : undefined;
    const customerPayload: Record<string, any> = {
      action: 'updateCustomer',
      id: normalizedCustomer.id,
      nama: normalizedCustomer.nama,
      status: normalizedCustomer.status,
      alasan: cleanAlasan,
      ...(serverDataVersionRef.current !== null ? { expectedDataVersion: serverDataVersionRef.current } : {})
    };
    // AMS-02: kirim meterAwal/tunggakan beserta nilai sebelumnya agar perubahan tak sengaja tidak menimpa pembayaran terbaru di server.
    if (prevMeterAwal !== undefined) {
      customerPayload.prevMeterAwal = prevMeterAwal;
      if (normalizedCustomer.meterAwal !== prevMeterAwal) {
        customerPayload.meterAwal = normalizedCustomer.meterAwal;
      }
    } else {
      customerPayload.meterAwal = normalizedCustomer.meterAwal;
    }
    if (prevTunggakan !== undefined) {
      customerPayload.prevTunggakan = prevTunggakan;
      if (normalizedCustomer.tunggakan !== prevTunggakan) {
        customerPayload.tunggakan = normalizedCustomer.tunggakan;
      }
    } else {
      customerPayload.tunggakan = normalizedCustomer.tunggakan;
    }
    const result = await sendOrQueueActionWithResult(
      syncConfig.webAppUrl,
      currentUser?.token,
      customerPayload,
      { allowQueue: false }
    );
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
        expectedOpId: opId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        bumpCustomerMeterVersion(targetUpper);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, existingCustomer),
            meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, existingMeter)
          };
        }
        setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, existingCustomer));
        setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, existingMeter));
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Diperbarui',
      syncedMessage: `${normalizedCustomer.id} - ${normalizedCustomer.nama}`,
      queuedMessage: `${normalizedCustomer.id} - ${normalizedCustomer.nama} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };

  const handleDeleteCustomer = async (id: string, options?: { force?: boolean; alasan?: string }) => {
    if (!requireAdminAction('penghapusan pelanggan')) return;
    if (!requireWritableBackend('menghapus pelanggan')) return;
    const targetUpper = id.trim().toUpperCase();
    const target = customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const activePeriod = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
    const hasDebt = Boolean(target && (Number(target.tunggakan) || 0) > 0);
    const hasRecordedMeter = meterRecords.some(m => m.id.trim().toUpperCase() === targetUpper && m.isRecorded);
    const hasActiveTx = filterTransactionsByPeriod(transactions, activePeriod).some(
      t => t.idPelanggan.trim().toUpperCase() === targetUpper && !t.isCancelled && !isRevisionLogMethod(t.metode)
    );
    const cleanAlasan = String(options?.alasan || '').trim();
    const isForce = options?.force === true;
    if ((hasDebt || hasRecordedMeter || hasActiveTx) && (!isForce || cleanAlasan.length < 15)) {
      showToast('Pelanggan masih memiliki tunggakan, meter tercatat, atau transaksi aktif bulan ini. Gunakan hapus paksa dengan alasan minimal 15 karakter.', 'error', 'Penghapusan Diblokir');
      return;
    }
    const deleteDraftSnapshot = getBalanceDraft();
    const prevCustomerSnapshot = deleteDraftSnapshot.customers.find(c => String(c.id || '').trim().toUpperCase() === targetUpper);
    const prevMeterSnapshot = deleteDraftSnapshot.meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
    const autoRejectedRequestIds = new Set(
      revisionRequests
        .filter(r => r.status === 'PENDING' && r.targetId.trim().toUpperCase() === targetUpper)
        .map(r => r.idAjuan)
    );
    const applySeqBefore = appliedSyncSeqRef.current;
    const paymentVersionBefore = customerPaymentVersionRef.current.get(targetUpper) || 0;
    const deleteOpId = `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    bumpCustomerMeterVersion(targetUpper);
    latestMeterOpRef.current.set(targetUpper, deleteOpId);
    if (pendingBalanceDraftRef.current) {
      pendingBalanceDraftRef.current = {
        ...pendingBalanceDraftRef.current,
        customers: pendingBalanceDraftRef.current.customers.filter(c => String(c.id || '').trim().toUpperCase() !== targetUpper),
        meterRecords: pendingBalanceDraftRef.current.meterRecords.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper)
      };
    }
    setCustomers(prev => prev.filter(c => String(c.id || '').trim().toUpperCase() !== targetUpper));
    setMeterRecords(prev => prev.filter(m => String(m.id || '').trim().toUpperCase() !== targetUpper));
    const rejectTs = formatTanggal(new Date());
    setRevisionRequests(prev =>
      prev.map(r =>
        r.status === 'PENDING' && r.targetId.trim().toUpperCase() === targetUpper
          ? {
              ...r,
              status: 'REJECTED',
              adminNama: 'Sistem',
              adminTimestamp: rejectTs,
              catatanAdmin: 'Ditolak otomatis karena data pelanggan telah dihapus'
            }
          : r
      )
    );
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'deleteCustomer',
      id,
      ...(isForce ? { force: true, alasan: cleanAlasan } : {})
    });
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
        expectedOpId: deleteOpId,
        currentOpId: latestMeterOpRef.current.get(targetUpper),
        expectedPaymentVersion: paymentVersionBefore,
        currentPaymentVersion: customerPaymentVersionRef.current.get(targetUpper) || 0
      });
      if (rollbackStatus === 'ok') {
        latestMeterOpRef.current.delete(targetUpper);
        bumpCustomerMeterVersion(targetUpper);
        if (pendingBalanceDraftRef.current) {
          pendingBalanceDraftRef.current = {
            ...pendingBalanceDraftRef.current,
            customers: restoreSingleEntityInList(pendingBalanceDraftRef.current.customers, targetUpper, prevCustomerSnapshot),
            meterRecords: restoreSingleEntityInList(pendingBalanceDraftRef.current.meterRecords, targetUpper, prevMeterSnapshot)
          };
        }
        setCustomers(prev => restoreSingleEntityInList(prev, targetUpper, prevCustomerSnapshot));
        setMeterRecords(prev => restoreSingleEntityInList(prev, targetUpper, prevMeterSnapshot));
        if (autoRejectedRequestIds.size > 0) {
          setRevisionRequests(prev =>
            prev.map(r =>
              autoRejectedRequestIds.has(r.idAjuan) &&
              r.status === 'REJECTED' &&
              r.catatanAdmin === 'Ditolak otomatis karena data pelanggan telah dihapus'
                ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined }
                : r
            )
          );
        }
      }
    } else if (latestMeterOpRef.current.get(targetUpper) === deleteOpId) {
      latestMeterOpRef.current.delete(targetUpper);
    }
    const custLabel = target ? `${target.id} - ${target.nama}` : id;
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pelanggan Dihapus',
      syncedMessage: custLabel,
      queuedMessage: `Penghapusan ${custLabel} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };
  return {
    handleAddCustomer,
    handleBulkAddCustomers,
    handleUpdateCustomer,
    handleDeleteCustomer
  };
}
