import { useEffect } from 'react';
import type { AuthSessionUser } from '../types';

type AuthenticatedRole = AuthSessionUser['role'];

export function useAuthenticatedViewPrefetch(
  isAuthenticated: boolean,
  authenticatedRole: AuthenticatedRole | undefined
) {
  useEffect(() => {
    if (!isAuthenticated || !authenticatedRole) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    let cancelled = false;
    const prefetchViews = () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined') {
        if (!navigator.onLine) return;
        const conn = (navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string };
        }).connection;
        if (
          conn?.saveData ||
          conn?.effectiveType === '2g' ||
          conn?.effectiveType === 'slow-2g' ||
          conn?.effectiveType === '3g'
        ) {
          return;
        }
      }
      const loaders: Array<() => Promise<unknown>> = [
        () => import('../components/views/DataPelangganView'),
        () => import('../components/views/InputMeterView'),
        () => import('../components/views/LaporanView'),
        () => import('../components/views/SettingView')
      ];
      if (authenticatedRole !== 'pencatat') {
        loaders.push(() => import('../components/views/PembayaranView'));
      }
      if (authenticatedRole === 'admin') {
        loaders.push(
          () => import('../components/views/RiwayatPembayaranView'),
          () => import('../components/views/AuditLogView'),
          () => import('../components/views/AppsScriptHubView')
        );
      }
      loaders.forEach(load => {
        void load().catch(() => {});
      });
    };

    let idleId: number | undefined;
    let fallbackTimerId: number | undefined;
    let triggered = false;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const interactionEvents: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'keydown'];
    const detachListeners = () => {
      interactionEvents.forEach(evt => {
        window.removeEventListener(evt, handleFirstInteraction);
      });
    };
    const handleFirstInteraction = () => {
      if (triggered || cancelled) return;
      triggered = true;
      detachListeners();
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(prefetchViews, { timeout: 2000 });
      } else {
        fallbackTimerId = window.setTimeout(prefetchViews, 200);
      }
    };
    interactionEvents.forEach(evt => {
      window.addEventListener(evt, handleFirstInteraction, { once: true, passive: true });
    });
    return () => {
      cancelled = true;
      detachListeners();
      if (fallbackTimerId !== undefined) {
        window.clearTimeout(fallbackTimerId);
      }
      if (idleId !== undefined) {
        win.cancelIdleCallback?.(idleId);
      }
    };
  }, [isAuthenticated, authenticatedRole]);
}
