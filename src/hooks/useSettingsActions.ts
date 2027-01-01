/**
 * System settings update workflow.
 * Validation, optimistic update, server response handling, and rollback are preserved.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SystemSettings, GoogleSyncConfig, AuthSessionUser, MeterRecord } from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import type { UnrecordedTariffSnapshot } from '../utils/appStateHelpers';
import {
  restoreUnrecordedTariffSnapshots,
  isSameActiveAsyncSession,
  resolveTargetedRollbackStatus,
  resolveAdminWriteFeedback
} from '../utils/appStateHelpers';
import { formatPeriode } from '../utils/formatters';
import { sendOrQueueActionWithResult } from '../utils/offlineSync';

export interface SettingsActionsOptions {
  settings: SystemSettings;
  setSettings: Dispatch<SetStateAction<SystemSettings>>;
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  sessionEpochRef: MutableRefObject<number>;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestSettingsOpRef: MutableRefObject<string | null>;
  getBalanceDraft: () => { meterRecords: MeterRecord[] };
  handleUpdateTarif: (newTarif: number) => void;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
}

export function useSettingsActions(options: SettingsActionsOptions) {
  const {
    settings,
    setSettings,
    setMeterRecords,
    syncConfig,
    currentUser,
    currentUserRef,
    sessionEpochRef,
    appliedSyncSeqRef,
    latestSettingsOpRef,
    getBalanceDraft,
    handleUpdateTarif,
    requireAdminAction,
    requireWritableBackend,
    showToast,
    showCenterPopup
  } = options;

  const handleUpdateSettings = async (newSettings: SystemSettings, alasan: string) => {
    if (!requireAdminAction('perubahan pengaturan sistem')) return;
    if (!requireWritableBackend('menyimpan pengaturan sistem')) return;
    const cleanAlasan = String(alasan || '').trim();
    if (cleanAlasan.length < 5) {
      showToast('Alasan perubahan pengaturan wajib diisi minimal 5 karakter.', 'error', 'Alasan Terlalu Singkat');
      return;
    }
    const prevSettings = settings;
    const oldTarif = prevSettings.tarifDefault;
    const normalizedSettings: SystemSettings = { ...newSettings, periodeAktif: formatPeriode(newSettings.periodeAktif) || newSettings.periodeAktif };
    const tarifChanged = normalizedSettings.tarifDefault !== oldTarif;
    const unrecordedTarifSnapshots = new Map<string, UnrecordedTariffSnapshot>();
    if (tarifChanged) {
      getBalanceDraft().meterRecords.forEach(m => {
        if (!m.isRecorded) {
          unrecordedTarifSnapshots.set(String(m.id || '').trim().toUpperCase(), {
            tarif: m.tarif,
            biayaAir: m.biayaAir,
            totalTagihan: m.totalTagihan,
            sisaTagihan: m.sisaTagihan,
            status: m.status
          });
        }
      });
    }
    const opId = `set-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const applySeqBefore = appliedSyncSeqRef.current;
    latestSettingsOpRef.current = opId;

    setSettings(normalizedSettings);
    if (tarifChanged) handleUpdateTarif(normalizedSettings.tarifDefault);

    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
      action: 'updateSettings',
      settings: normalizedSettings,
      alasan: cleanAlasan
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
        currentOpId: latestSettingsOpRef.current ?? undefined
      });
      if (rollbackStatus === 'ok') {
        setSettings(prevSettings);
        if (tarifChanged) {
          setMeterRecords(prev => restoreUnrecordedTariffSnapshots(prev, normalizedSettings.tarifDefault, unrecordedTarifSnapshots));
        }
      }
    }
    const feedback = resolveAdminWriteFeedback(result, {
      syncedTitle: 'Pengaturan Disimpan',
      syncedMessage: `Periode: ${normalizedSettings.periodeAktif}`,
      queuedMessage: `Periode: ${normalizedSettings.periodeAktif} disimpan di antrean offline menunggu sinkronisasi.`
    });
    if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
    if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
  };
  return { handleUpdateSettings };
}
