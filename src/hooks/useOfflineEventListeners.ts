import { useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AuthSessionUser, GoogleSyncConfig, MeterRecord } from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import {
  getDeadLetterCountForCurrentUser,
  getPendingOfflineCountForCurrentUser,
  getUnownedOfflineQueueCount,
  sendOrQueueActionWithResult,
  OFFLINE_QUEUE_CHANGED_EVENT,
  OFFLINE_DEAD_LETTER_CHANGED_EVENT
} from '../utils/offlineSync';
import type {
  OfflinePhotoWarningDetail,
  OfflineRejection,
  OfflineStorageFullDetail
} from '../utils/offlineSync';
import { isSameActiveAsyncSession, resolveAdminWriteFeedback } from '../utils/appStateHelpers';

type ConfirmAction = (
  title: string,
  message: string,
  onConfirm: () => void,
  confirmText?: string,
  isDanger?: boolean
) => void;

type PullLatestData = (options?: {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}) => Promise<unknown>;

interface UseOfflineEventListenersOptions {
  requestConfirmRef: MutableRefObject<ConfirmAction>;
  pullLatestDataRef: MutableRefObject<PullLatestData>;
  syncConfigRef: MutableRefObject<GoogleSyncConfig>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  sessionEpochRef: MutableRefObject<number>;
  setPendingSyncCount: Dispatch<SetStateAction<number>>;
  setDeadLetterCount: Dispatch<SetStateAction<number>>;
  setUnownedQueueCount: Dispatch<SetStateAction<number>>;
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
}

/**
 * Menangani perubahan antrean offline dan notifikasi kegagalan sinkronisasi.
 * Semua listener menggunakan ref terbaru agar callback async lama tidak memakai sesi usang.
 */
export function useOfflineEventListeners({
  requestConfirmRef,
  pullLatestDataRef,
  syncConfigRef,
  currentUserRef,
  sessionEpochRef,
  setPendingSyncCount,
  setDeadLetterCount,
  setUnownedQueueCount,
  setMeterRecords,
  showToast,
  showCenterPopup
}: UseOfflineEventListenersOptions): void {
  useEffect(() => {
    const handleQueueChanged = () => {
      setPendingSyncCount(getPendingOfflineCountForCurrentUser());
      setUnownedQueueCount(getUnownedOfflineQueueCount());
    };
    const handleDeadLetterChanged = () => {
      setDeadLetterCount(getDeadLetterCountForCurrentUser());
    };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
    window.addEventListener(OFFLINE_DEAD_LETTER_CHANGED_EVENT, handleDeadLetterChanged);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
      window.removeEventListener(OFFLINE_DEAD_LETTER_CHANGED_EVENT, handleDeadLetterChanged);
    };
  }, [setPendingSyncCount, setUnownedQueueCount, setDeadLetterCount]);

  useEffect(() => {
    const handleRejected = (e: Event) => {
      setDeadLetterCount(getDeadLetterCountForCurrentUser());
      const detail = (e as CustomEvent<OfflineRejection>).detail;
      if (
        detail?.code === 'LONJAKAN' &&
        detail.payload &&
        detail.payload.konfirmasiLonjakan !== true &&
        (detail.action === 'saveMeter' || detail.action === 'reviseMeter')
      ) {
        const lonjakanUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
        const lonjakanEpochBefore = sessionEpochRef.current;
        requestConfirmRef.current(
          'Konfirmasi Lonjakan Pemakaian',
          `${detail.message || 'Pemakaian melebihi batas wajar.'}\n\nJika angka meter sudah dipastikan benar, klik konfirmasi untuk mengirim ulang ke server.`,
          () => {
            if (
              !isSameActiveAsyncSession(
                lonjakanEpochBefore,
                lonjakanUsername,
                sessionEpochRef.current,
                currentUserRef.current?.username
              )
            ) {
              return;
            }
            const sendUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
            const sendEpochBefore = sessionEpochRef.current;
            void sendOrQueueActionWithResult(syncConfigRef.current.webAppUrl, currentUserRef.current?.token, {
              ...detail.payload,
              konfirmasiLonjakan: true
            }).then((result) => {
              if (
                !isSameActiveAsyncSession(
                  sendEpochBefore,
                  sendUsername,
                  sessionEpochRef.current,
                  currentUserRef.current?.username
                )
              ) {
                return;
              }
              const feedback = resolveAdminWriteFeedback(result, {
                syncedTitle: 'Data Terkirim',
                syncedMessage: 'Konfirmasi lonjakan pemakaian berhasil disimpan ke server.',
                queuedMessage: 'Konfirmasi lonjakan pemakaian menunggu sinkronisasi ke server.'
              });
              if (feedback.popup) showCenterPopup(feedback.popup.title, feedback.popup.message, feedback.popup.variant);
              if (feedback.toast) showToast(feedback.toast.message, feedback.toast.type, feedback.toast.title);
            });
          },
          'Ya, Konfirmasi & Kirim',
          true
        );
        return;
      }
      void pullLatestDataRef.current({ force: true, silent: true });
      showToast(
        `${detail?.message || 'Aksi ditolak server.'} Data terbaru sedang ditarik ulang agar tampilan tetap selaras dengan Google Sheets.`,
        'error',
        `Data tidak tersimpan (${detail?.action || 'aksi'})`
      );
    };
    const handleStorageFull = (e: Event) => {
      const detail = (e as CustomEvent<OfflineStorageFullDetail>).detail;
      const droppedId = detail?.droppedPhotoCustomerId?.trim().toUpperCase();
      if (droppedId) {
        setMeterRecords(prev =>
          prev.map(m =>
            m.id.trim().toUpperCase() === droppedId
              ? { ...m, fotoMeter: undefined }
              : m
          )
        );
      }
      showToast(
        detail?.message || 'Penyimpanan browser penuh. Antrean data offline tidak dapat disimpan; segera hubungkan internet dan lakukan sinkronisasi.',
        'error',
        'Penyimpanan Perangkat Penuh'
      );
    };
    const handlePhotoWarning = (e: Event) => {
      const detail = (e as CustomEvent<OfflinePhotoWarningDetail>).detail;
      if (detail?.message) {
        showToast(detail.message, 'warning', 'Foto Belum Terunggah');
      }
    };
    window.addEventListener('offline-rejected', handleRejected);
    window.addEventListener('offline-storage-full', handleStorageFull);
    window.addEventListener('offline-photo-warning', handlePhotoWarning);
    return () => {
      window.removeEventListener('offline-rejected', handleRejected);
      window.removeEventListener('offline-storage-full', handleStorageFull);
      window.removeEventListener('offline-photo-warning', handlePhotoWarning);
    };
  }, [showToast]);
}
