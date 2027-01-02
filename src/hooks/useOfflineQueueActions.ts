import type { Dispatch, SetStateAction } from 'react';
import {
  clearOfflineDeadLetters,
  exportDeadLettersJson,
  formatDeadLetterSummary,
  getDeadLetterCountForCurrentUser,
  getDeadLettersForCurrentUser,
  retryDeadLetterItem,
  flushOfflineActions
} from '../utils/offlineSync';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

type PullLatestData = (options?: PullLatestDataOptions) => Promise<void>;
type ToastType = 'success' | 'error' | 'warning' | 'info';
type RequestConfirm = (
  title: string,
  message: string,
  onConfirm: () => void,
  confirmText?: string,
  isDanger?: boolean
) => void;

interface UseOfflineQueueActionsOptions {
  webAppUrl: string;
  currentUserToken?: string;
  deadLetterCount: number;
  setDeadLetterCount: Dispatch<SetStateAction<number>>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  requestConfirm: RequestConfirm;
  pullLatestDataFromCloud: PullLatestData;
}

export function useOfflineQueueActions({
  webAppUrl,
  currentUserToken,
  deadLetterCount,
  setDeadLetterCount,
  showToast,
  requestConfirm,
  pullLatestDataFromCloud
}: UseOfflineQueueActionsOptions) {
  const handleRetryDeadLetters = () => {
    const deadItems = getDeadLettersForCurrentUser();
    let moved = 0;
    for (const item of deadItems) {
      if (retryDeadLetterItem({ at: item.at, action: item.action })) moved++;
    }
    setDeadLetterCount(getDeadLetterCountForCurrentUser());
    if (moved > 0) {
      showToast(`${moved} aksi dikembalikan ke antrean untuk dikirim ulang.`, 'info', 'Coba Ulang Antrean');
      void flushOfflineActions(webAppUrl, currentUserToken);
    }
  };

  const handleExportDeadLetters = () => {
    const json = exportDeadLettersJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Aksi_Ditolak_AMS_${new Date().toISOString().slice(0, 10)}.json`;
    a.className = 'hidden';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleClearDeadLetters = () => {
    const deadItems = getDeadLettersForCurrentUser();
    const summary = formatDeadLetterSummary(deadItems);
    requestConfirm(
      'Konfirmasi Hapus Daftar Aksi Ditolak',
      `Tindakan ini akan menghapus ${deadItems.length || deadLetterCount} catatan aksi offline yang ditolak (beserta foto yatim terkait) lalu menarik ulang data terbaru dari server.\\n\\n${summary}`,
      () => {
        clearOfflineDeadLetters();
        setDeadLetterCount(getDeadLetterCountForCurrentUser());
        void pullLatestDataFromCloud({ force: true, silent: false });
      },
      'Hapus & Tarik Ulang',
      true
    );
  };

  const handlePullServerDataAfterRestore = () => {
    requestConfirm(
      'Tarik Data Server?',
      'Data hasil restore backup lokal akan diganti dengan data terbaru dari server Google Sheets.',
      () => { void pullLatestDataFromCloud({ force: true, silent: false }); },
      'Ya, Tarik Data Server',
      true
    );
  };

  return {
    handleRetryDeadLetters,
    handleExportDeadLetters,
    handleClearDeadLetters,
    handlePullServerDataAfterRestore
  };
}
