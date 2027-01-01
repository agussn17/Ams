import type { MutableRefObject } from 'react';
import type { GoogleSyncConfig } from '../types';
import { REQUIRED_API_VERSION } from '../utils/offlineSync';
import { isValidGasWebAppUrl } from '../utils/formatters';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface UseAppWriteGuardsOptions {
  isAdmin: boolean;
  isBackendOutdated: boolean;
  webAppUrl: GoogleSyncConfig['webAppUrl'];
  backendApiVersionRef: MutableRefObject<number | null>;
  checkBackendVersion: (targetUrl: string) => Promise<number | null>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
}

export function useAppWriteGuards({
  isAdmin,
  isBackendOutdated,
  webAppUrl,
  backendApiVersionRef,
  checkBackendVersion,
  showToast
}: UseAppWriteGuardsOptions) {
  const requireAdminAction = (actionLabel = 'tindakan ini'): boolean => {
    if (!isAdmin) {
      showToast(`Akses ditolak. Hanya Admin yang dapat menjalankan ${actionLabel}.`, 'error', 'Hak Akses Terbatas');
      return false;
    }
    return true;
  };

  const requireWritableBackend = (actionLabel = 'menyimpan perubahan'): boolean => {
    if (isBackendOutdated) {
      showToast(
        `Backend Apps Script perlu diperbarui ke versi terbaru (v${REQUIRED_API_VERSION}) sebelum ${actionLabel}.`,
        'error',
        'Versi Backend Kedaluwarsa'
      );
      return false;
    }
    const cleanUrl = (webAppUrl || '').trim();
    const isCurrentlyOnline = typeof navigator === 'undefined' || navigator.onLine;
    // COMPAT-001: fail-closed saat online dan versi backend belum terverifikasi kompatibel.
    if (isValidGasWebAppUrl(cleanUrl) && isCurrentlyOnline && backendApiVersionRef.current === null) {
      showToast(
        `Versi backend Apps Script belum terverifikasi. Periksa koneksi lalu tunggu pemeriksaan versi selesai sebelum ${actionLabel}.`,
        'warning',
        'Memeriksa Versi Backend'
      );
      void checkBackendVersion(cleanUrl);
      return false;
    }
    return true;
  };

  return { requireAdminAction, requireWritableBackend };
}
