import { useEffect } from 'react';
import type { MutableRefObject } from 'react';
import type { GoogleSyncConfig } from '../types';
import { isValidGasWebAppUrl } from '../utils/formatters';
import {
  flushOfflineActions,
  hasPendingOfflineActions,
  hasInflightActions
} from '../utils/offlineSync';
import { FETCH_TIMEOUT_MS, fetchJsonWithTimeout } from '../utils/appStateHelpers';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface UseAppVersionPollingOptions {
  syncConfig: GoogleSyncConfig;
  currentUserToken?: string;
  updateBackendApiVersion: (rawVersion: unknown) => number;
  hasPendingLocalRestoreRef: MutableRefObject<boolean>;
  hasShownRestorePauseToastRef: MutableRefObject<boolean>;
  pendingVersionPullRef: MutableRefObject<boolean>;
  serverDataVersionRef: MutableRefObject<number | null>;
  pullLatestDataRef: MutableRefObject<(options?: PullLatestDataOptions) => Promise<void>>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
}

export function useAppVersionPolling({
  syncConfig,
  currentUserToken,
  updateBackendApiVersion,
  hasPendingLocalRestoreRef,
  hasShownRestorePauseToastRef,
  pendingVersionPullRef,
  serverDataVersionRef,
  pullLatestDataRef,
  showToast
}: UseAppVersionPollingOptions) {
  useEffect(() => {
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUserToken || '';
    if (!activeToken || !isValidGasWebAppUrl(activeUrl)) return;

    const BASE_POLL_MS = 20_000;
    const MAX_BACKOFF_MS = 300_000;
    let cancelled = false;
    let timerId: number | null = null;
    let consecutiveErrors = 0;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = (delayMs: number) => {
      clearTimer();
      if (cancelled || document.visibilityState !== 'visible') return;
      // PERF-007: tambahkan jitter acak (±15%) agar perangkat aktif tidak melakukan polling serentak.
      const jitteredDelay = Math.max(1000, Math.round(delayMs * (0.85 + Math.random() * 0.3)));
      timerId = window.setTimeout(() => {
        void runVersionCheck();
      }, jitteredDelay);
    };

    const runVersionCheck = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      if (hasPendingLocalRestoreRef.current) {
        if (!hasShownRestorePauseToastRef.current) {
          hasShownRestorePauseToastRef.current = true;
          showToast(
            'Sinkronisasi otomatis ditunda karena ada hasil restore backup lokal yang belum dikirim ke server. Buka menu Sinkronisasi untuk memilih Kirim ke Spreadsheet atau Tarik Data Server.',
            'warning',
            'Restore Lokal Menunggu Keputusan'
          );
        }
        scheduleNext(BASE_POLL_MS);
        return;
      }

      if (hasPendingOfflineActions() || hasInflightActions()) {
        pendingVersionPullRef.current = true;
        if (!hasInflightActions() && hasPendingOfflineActions()) {
          const flushedCount = await flushOfflineActions(activeUrl, activeToken);
          if (cancelled) return;
          if (flushedCount > 0) {
            showToast(
              `${flushedCount} data offline berhasil disinkronkan ke Google Sheets.`,
              'success',
              'Sinkronisasi Otomatis'
            );
            if (!hasPendingOfflineActions() && !hasInflightActions()) {
              await pullLatestDataRef.current({ force: true, silent: true });
            }
          }
        }
        scheduleNext(BASE_POLL_MS);
        return;
      }

      try {
        const { ok, status, data: d } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'getVersion', token: activeToken })
          },
          FETCH_TIMEOUT_MS.short,
          { requireOk: true }
        );
        if (cancelled) return;
        if (!ok) throw new Error(`HTTP ${status}`);
        if (d && d.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        if (!d || d.status !== 'success') {
          throw new Error((d && d.message) || 'Invalid version response');
        }

        consecutiveErrors = 0;
        if (d.apiVersion !== undefined) {
          updateBackendApiVersion(d.apiVersion);
        }

        const remoteVersion =
          typeof d.dataVersion === 'number' && Number.isFinite(d.dataVersion)
            ? d.dataVersion
            : null;
        const versionChanged =
          serverDataVersionRef.current === null ||
          (remoteVersion !== null && remoteVersion !== serverDataVersionRef.current);

        if (versionChanged || pendingVersionPullRef.current) {
          if (hasPendingLocalRestoreRef.current) {
            scheduleNext(BASE_POLL_MS);
            return;
          }
          if (!hasPendingOfflineActions() && !hasInflightActions()) {
            pendingVersionPullRef.current = false;
            await pullLatestDataRef.current({ force: true, silent: true });
          } else {
            pendingVersionPullRef.current = true;
          }
        }

        scheduleNext(BASE_POLL_MS);
      } catch {
        if (cancelled) return;
        consecutiveErrors = Math.min(consecutiveErrors + 1, 4);
        const backoffMs = Math.min(MAX_BACKOFF_MS, BASE_POLL_MS * Math.pow(2, consecutiveErrors));
        scheduleNext(backoffMs);
      }
    };

    void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
      scheduleNext(BASE_POLL_MS);
    });

    const handleOnline = () => {
      consecutiveErrors = 0;
      clearTimer();
      void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
        scheduleNext(BASE_POLL_MS);
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        consecutiveErrors = 0;
        clearTimer();
        if (hasPendingOfflineActions()) {
          void pullLatestDataRef.current({ force: true, silent: true }).finally(() => {
            scheduleNext(BASE_POLL_MS);
          });
        } else {
          void runVersionCheck();
        }
      } else {
        clearTimer();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      clearTimer();
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentUser?.token, syncConfig.webAppUrl, updateBackendApiVersion]);
}
