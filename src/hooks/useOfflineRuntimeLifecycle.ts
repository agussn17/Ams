import { useCallback, useEffect } from 'react';
import type { MutableRefObject } from 'react';
import type { AuthSessionUser, MeterRecord } from '../types';
import type { useAppState } from './useAppState';
import {
  setOfflineContext,
  hasInflightActions,
  getPendingOfflineCountForCurrentUser,
  getDeadLetterCountForCurrentUser,
  getUnownedOfflineQueueCount,
  readQueueAndDeadLetterPhotoRefsSafe
} from '../utils/offlineSync';
import { clearPrivatePhotoCache } from '../utils/photoLoader';
import { deleteOfflineMeterPhoto, isOfflinePhotoRef } from '../utils/offlinePhotoStore';
import { shouldDeleteOrphanPhotoAfterRollback } from '../utils/appStateHelpers';

type AppState = ReturnType<typeof useAppState>;

interface UseOfflineRuntimeLifecycleOptions {
  appState: AppState;
  currentUser: AuthSessionUser | null;
  activePeriod: string;
  meterRecords: MeterRecord[];
  serverDataVersionRef: MutableRefObject<number | null>;
}

export function useOfflineRuntimeLifecycle({
  appState,
  currentUser,
  activePeriod,
  meterRecords,
  serverDataVersionRef
}: UseOfflineRuntimeLifecycleOptions) {
  const handleServerDataVersion = useCallback((version: number) => {
    if (Number.isFinite(version)) {
      if (serverDataVersionRef.current === null || version >= serverDataVersionRef.current) {
        serverDataVersionRef.current = version;
      }
    }
  }, [serverDataVersionRef]);

  useEffect(() => {
    setOfflineContext({
      username: currentUser?.username,
      periode: activePeriod,
      onDataVersion: handleServerDataVersion,
      getActivePhotoRefs: () =>
        appState.meterRecordsRef.current
          .map(m => m.fotoMeter)
          .filter((ref): ref is string => typeof ref === 'string' && isOfflinePhotoRef(ref))
    });
    appState.setPendingSyncCount(getPendingOfflineCountForCurrentUser());
    appState.setDeadLetterCount(getDeadLetterCountForCurrentUser());
    appState.setUnownedQueueCount(getUnownedOfflineQueueCount());
    if (!currentUser?.token) clearPrivatePhotoCache();
  }, [
    currentUser?.username,
    currentUser?.token,
    activePeriod,
    handleServerDataVersion,
    appState.setPendingSyncCount,
    appState.setDeadLetterCount,
    appState.setUnownedQueueCount,
    appState.meterRecordsRef
  ]);

  useEffect(() => {
    const pending = appState.pendingOrphanPhotoCleanupsRef.current;
    if (pending.size === 0) return;
    if (hasInflightActions()) return;
    const refRead = readQueueAndDeadLetterPhotoRefsSafe();
    if (!refRead) return;
    const entries = Array.from(pending.entries());
    pending.clear();
    for (const [candidateRef, meta] of entries) {
      if (
        shouldDeleteOrphanPhotoAfterRollback({
          candidateRef,
          oldFotoRef: meta.oldFotoRef,
          status: meta.status,
          postRollbackMeters: meterRecords,
          queueFotoRefs: refRead.queueFotoRefs,
          deadLetterFotoRefs: refRead.deadLetterFotoRefs,
          hasInflight: false,
          queueReadOk: true
        })
      ) {
        void deleteOfflineMeterPhoto(candidateRef);
      }
    }
  }, [meterRecords, appState.pendingOrphanPhotoCleanupsRef]);
}
