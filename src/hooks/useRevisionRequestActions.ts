/**
 * Revision request submission and administrator approval workflows.
 * Business rules and server/local sequencing are preserved from App.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  RevisionRequest,
  RevisionRequestType,
  SystemSettings,
  MeterRecord,
  PaymentTransaction,
  GoogleSyncConfig,
  AuthSessionUser
} from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import { formatPeriode, formatTanggal, isValidGasWebAppUrl } from '../utils/formatters';
import { sendOrQueueActionWithResult, hasPendingOfflineActions, hasInflightActions } from '../utils/offlineSync';
import { isSameActiveAsyncSession, resolveAdminWriteFeedback } from '../utils/appStateHelpers';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

interface ExecuteRevisionOptions {
  skipRemote?: boolean;
  silent?: boolean;
}

export interface RevisionRequestActionsOptions {
  settings: SystemSettings;
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  revisionRequests: RevisionRequest[];
  setRevisionRequests: Dispatch<SetStateAction<RevisionRequest[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  sessionEpochRef: MutableRefObject<number>;
  appliedSyncSeqRef: MutableRefObject<number>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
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
  executeReviseMeter: (
    id: string,
    newMeterKini: number,
    newMeterLalu: number,
    reason: string,
    fotoMeter?: string,
    petugas?: string,
    konfirmasiLonjakan?: boolean,
    options?: ExecuteRevisionOptions
  ) => unknown;
  executeResetMeter: (id: string, reason: string, options?: ExecuteRevisionOptions) => unknown;
  executeRevisePayment: (
    noTransaksi: string,
    newJumlahBayar: number,
    newMetode: string,
    newKasir: string,
    newKeterangan: string,
    reason: string,
    allowClosedPeriod?: boolean,
    options?: ExecuteRevisionOptions
  ) => unknown;
  executeCancelPayment: (
    noTransaksi: string,
    reason: string,
    allowClosedPeriod?: boolean,
    options?: ExecuteRevisionOptions
  ) => unknown;
}

export function useRevisionRequestActions(options: RevisionRequestActionsOptions) {
  const {
    settings,
    meterRecords,
    transactions,
    revisionRequests,
    setRevisionRequests,
    syncConfig,
    currentUser,
    sessionEpochRef,
    appliedSyncSeqRef,
    currentUserRef,
    showCenterPopup,
    showToast,
    requestConfirm,
    requireAdminAction,
    requireWritableBackend,
    pullLatestDataRef,
    executeReviseMeter,
    executeResetMeter,
    executeRevisePayment,
    executeCancelPayment
  } = options;

  const stripImageData = (obj: Record<string, unknown>): Record<string, unknown> => {
    const clean: Record<string, unknown> = {};
    Object.keys(obj || {}).forEach(k => {
      const val = obj[k];
      if (typeof val === 'string' && val.startsWith('data:image/')) return;
      clean[k] = val;
    });
    return clean;
  };

  const handleSubmitRevisionRequest = (payload: {
    tipe: RevisionRequestType;
    targetId: string;
    namaPelanggan: string;
    dataLama: Record<string, unknown>;
    dataBaru: Record<string, unknown>;
    alasan: string;
  }) => {
    if (!currentUser) return;
    if (!requireWritableBackend('mengirim pengajuan revisi')) return;
    if (currentUser.role === 'pencatat' && payload.tipe !== 'REVISI_METER' && payload.tipe !== 'RESET_METER') {
      showToast('Akses ditolak. Akun Pencatat hanya dapat mengajukan revisi catatan meter.', 'error', 'Hak Akses Terbatas');
      return;
    }
    const cleanAlasan = String(payload.alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan pengajuan revisi wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const targetUpper = String(payload.targetId || '').trim().toUpperCase();
    const hasDuplicate = revisionRequests.some(
      r => r.status === 'PENDING' && r.tipe === payload.tipe && String(r.targetId || '').trim().toUpperCase() === targetUpper
    );
    if (hasDuplicate) {
      showToast('Masih ada pengajuan revisi yang menunggu persetujuan Admin untuk data ini.', 'warning', 'Menunggu ACC');
      return;
    }

    const now = new Date();
    const randSuffix = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 6).toUpperCase()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
    const idAjuan = `REV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}-${randSuffix}`;
    const cleanLama = stripImageData(payload.dataLama);
    const cleanBaru = stripImageData(payload.dataBaru);
    const newReq: RevisionRequest = {
      idAjuan,
      timestamp: formatTanggal(now),
      tipe: payload.tipe,
      targetId: payload.targetId.trim(),
      namaPelanggan: payload.namaPelanggan.trim(),
      periode: formatPeriode(settings.periodeAktif) || settings.periodeAktif,
      dataLama: cleanLama,
      dataBaru: cleanBaru,
      alasan: cleanAlasan,
      pemohonUsername: currentUser.username,
      pemohonNama: currentUser.namaLengkap,
      pemohonRole: currentUser.role,
      status: 'PENDING'
    };

    const applySeqBefore = appliedSyncSeqRef.current;
    setRevisionRequests(prev => [newReq, ...prev]);
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    void sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser.token, {
      action: 'submitRevisionRequest',
      idAjuan,
      tipe: newReq.tipe,
      targetId: newReq.targetId,
      namaPelanggan: newReq.namaPelanggan,
      periode: newReq.periode,
      dataLama: cleanLama,
      dataBaru: cleanBaru,
      alasan: cleanAlasan
    }).then((result) => {
      const sameSession = isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
      if (!sameSession) return;
      if (
        (result.status === 'failed' || result.status === 'rejected') &&
        !result.authRequired &&
        appliedSyncSeqRef.current === applySeqBefore
      ) {
        setRevisionRequests(prev => prev.filter(r => !(r.idAjuan === idAjuan && r.status === 'PENDING')));
      }
      const feedback = resolveAdminWriteFeedback(result, {
        syncedTitle: 'Pengajuan Terkirim',
        syncedMessage: `Menunggu persetujuan Admin untuk ${newReq.namaPelanggan} (${newReq.targetId}).`,
        queuedMessage: `Pengajuan untuk ${newReq.namaPelanggan} (${newReq.targetId}) disimpan di antrean offline menunggu sinkronisasi.`
      });
      if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
      if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
    });
  };

  const applyApprovedRevisionLocally = (req: RevisionRequest, adminNama: string, cleanNote: string) => {
    const d = (req.dataBaru || {}) as Record<string, unknown>;
    const combinedReason = cleanNote ? `${req.alasan} (ACC Admin: ${cleanNote})` : req.alasan;
    const targetUpper = String(req.targetId || '').trim().toUpperCase();

    if (req.tipe === 'REVISI_METER') {
      const existing = meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
      const nextMeterKini = d.meterKini !== undefined && Number.isFinite(Number(d.meterKini))
        ? Math.max(0, Number(d.meterKini))
        : (existing?.meterKini ?? 0);
      const nextMeterLalu = d.meterLalu !== undefined && Number.isFinite(Number(d.meterLalu))
        ? Math.max(0, Number(d.meterLalu))
        : (existing?.meterLalu ?? 0);
      void executeReviseMeter(req.targetId, nextMeterKini, nextMeterLalu, combinedReason, undefined, adminNama, true, { skipRemote: true, silent: true });
    } else if (req.tipe === 'RESET_METER') {
      executeResetMeter(req.targetId, combinedReason, { skipRemote: true, silent: true });
    } else if (req.tipe === 'REVISI_BAYAR') {
      const tx = transactions.find(t => t.noTransaksi === req.targetId);
      const nextBayar = d.jumlahBayar !== undefined && Number.isFinite(Number(d.jumlahBayar))
        ? Number(d.jumlahBayar)
        : (tx?.jumlahBayar ?? 0);
      const nextMetode = typeof d.metode === 'string' && d.metode.trim() ? d.metode : (tx?.metode || 'Tunai');
      const nextKasir = typeof d.kasir === 'string' && d.kasir.trim() ? d.kasir : (tx?.kasir || adminNama);
      const nextKeterangan = typeof d.keterangan === 'string' ? d.keterangan : (tx?.keterangan || '');
      executeRevisePayment(req.targetId, nextBayar, nextMetode, nextKasir, nextKeterangan, combinedReason, true, { skipRemote: true, silent: true });
    } else if (req.tipe === 'BATAL_BAYAR') {
      executeCancelPayment(req.targetId, combinedReason, true, { skipRemote: true, silent: true });
    }
  };

  const handleApproveRevisionRequest = async (idAjuan: string, catatanAdmin?: string, konfirmasiLonjakan = false) => {
    if (!requireAdminAction('persetujuan pengajuan revisi')) return;
    if (!requireWritableBackend('menyetujui pengajuan revisi')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    if (hasRemote && typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Persetujuan pengajuan revisi membutuhkan koneksi internet aktif.', 'error', 'Sedang Offline');
      return;
    }
    const req = revisionRequests.find(r => r.idAjuan === idAjuan);
    if (!req || req.status !== 'PENDING') return;
    const adminNama = currentUser?.namaLengkap || 'Admin';
    const ts = formatTanggal(new Date());
    const cleanNote = String(catatanAdmin || '').trim();

    setRevisionRequests(prev =>
      prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'APPROVED', adminNama, adminTimestamp: ts, catatanAdmin: cleanNote || undefined } : r)
    );

    if (!hasRemote) {
      applyApprovedRevisionLocally(req, adminNama, cleanNote);
      showCenterPopup('Pengajuan Disetujui', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) berhasil diterapkan.`);
      return;
    }

    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'approveRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote,
      ...(konfirmasiLonjakan ? { konfirmasiLonjakan: true } : {})
    });
    if (result.status !== 'synced') {
      if (result.status === 'queued') {
        if (result.authRequired) return;
        applyApprovedRevisionLocally(req, adminNama, cleanNote);
        showCenterPopup('Pengajuan Diantrekan', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`, 'queued');
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
      if (result.code === 'LONJAKAN' && !konfirmasiLonjakan) {
        requestConfirm(
          'Konfirmasi Lonjakan Pemakaian',
          `${result.message || 'Pemakaian pada revisi meter melebihi batas wajar.'}\n\nTetap setujui pengajuan revisi untuk ${req.namaPelanggan} (${req.targetId})?`,
          () => { void handleApproveRevisionRequest(idAjuan, catatanAdmin, true); },
          'Ya, Setujui Lonjakan',
          true
        );
        return;
      }
      if (!result.authRequired) {
        showToast(result.message || 'Persetujuan pengajuan gagal dikirim ke server.', 'error', 'Gagal Menyetujui');
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      return;
    }
    if (!hasPendingOfflineActions() && !hasInflightActions()) {
      void pullLatestDataRef.current({ force: true, silent: true });
    }
    showCenterPopup('Pengajuan Disetujui', `Perubahan untuk ${req.namaPelanggan} (${req.targetId}) sedang diterapkan.`);
  };

  const handleRejectRevisionRequest = async (idAjuan: string, catatanAdmin?: string) => {
    if (!requireAdminAction('penolakan pengajuan revisi')) return;
    if (!requireWritableBackend('menolak pengajuan revisi')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    if (hasRemote && typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Penolakan pengajuan revisi membutuhkan koneksi internet aktif.', 'error', 'Sedang Offline');
      return;
    }
    const req = revisionRequests.find(r => r.idAjuan === idAjuan);
    if (!req || req.status !== 'PENDING') return;
    const adminNama = currentUser?.namaLengkap || 'Admin';
    const ts = formatTanggal(new Date());
    const cleanNote = String(catatanAdmin || '').trim();

    setRevisionRequests(prev =>
      prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'REJECTED', adminNama, adminTimestamp: ts, catatanAdmin: cleanNote || undefined } : r)
    );

    if (!hasRemote) {
      showCenterPopup('Pengajuan Ditolak', `Pengajuan untuk ${req.namaPelanggan} (${req.targetId}) telah ditolak.`);
      return;
    }

    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'rejectRevisionRequest',
      idAjuan,
      catatanAdmin: cleanNote
    });
    if (result.status !== 'synced') {
      if (result.status === 'queued') {
        if (result.authRequired) return;
        showCenterPopup('Penolakan Diantrekan', `Penolakan untuk ${req.namaPelanggan} (${req.targetId}) diterapkan lokal & menunggu sinkronisasi.`, 'queued');
        return;
      }
      setRevisionRequests(prev =>
        prev.map(r => r.idAjuan === idAjuan ? { ...r, status: 'PENDING', adminNama: undefined, adminTimestamp: undefined, catatanAdmin: undefined } : r)
      );
      if (!result.authRequired) {
        showToast(result.message || 'Penolakan pengajuan gagal dikirim ke server.', 'error', 'Gagal Menolak');
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      return;
    }
    showCenterPopup('Pengajuan Ditolak', `Pengajuan untuk ${req.namaPelanggan} (${req.targetId}) telah ditolak.`);
  };
  return {
    handleSubmitRevisionRequest,
    handleApproveRevisionRequest,
    handleRejectRevisionRequest
  };
}
