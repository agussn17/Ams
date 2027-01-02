import { useCallback } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  ArchivedPeriodReport,
  Customer,
  MeterRecord,
  PaymentTransaction,
  RevisionRequest,
  SystemSettings
} from '../types';
import type { useAppState } from './useAppState';
import { formatPeriode, formatTanggal } from '../utils/formatters';
import { periodNameToKey } from '../utils/periodReports';
import { reconcileBalancesByCustomerAuthority } from '../utils/appStateHelpers';
import { isOfflinePhotoRefReferenced } from '../utils/offlineSync';
import { deleteOfflineMeterPhoto, isOfflinePhotoRef } from '../utils/offlinePhotoStore';

type PendingBalanceDraftRef = ReturnType<typeof useAppState>['pendingBalanceDraftRef'];

interface ApplySyncedDataInput {
  customers?: Customer[];
  meterRecords?: MeterRecord[];
  transactions?: PaymentTransaction[];
  settings?: SystemSettings;
  revisionRequests?: RevisionRequest[];
  archivedReports?: ArchivedPeriodReport[];
}

interface UseSyncedDataActionsOptions {
  customers: Customer[];
  meterRecords: MeterRecord[];
  settings: SystemSettings;
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  setTransactions: Dispatch<SetStateAction<PaymentTransaction[]>>;
  setRevisionRequests: Dispatch<SetStateAction<RevisionRequest[]>>;
  setSettings: Dispatch<SetStateAction<SystemSettings>>;
  setPeriodReports: Dispatch<SetStateAction<ArchivedPeriodReport[]>>;
  pendingBalanceDraftRef: PendingBalanceDraftRef;
  setPendingLocalRestore: (pending: boolean) => void;
  appliedSyncSeqRef: MutableRefObject<number>;
}

export function useSyncedDataActions({
  customers,
  meterRecords,
  settings,
  setCustomers,
  setMeterRecords,
  setTransactions,
  setRevisionRequests,
  setSettings,
  setPeriodReports,
  pendingBalanceDraftRef,
  setPendingLocalRestore,
  appliedSyncSeqRef
}: UseSyncedDataActionsOptions) {
  const mergeArchivedReports = useCallback((incoming: ArchivedPeriodReport[]) => {
    const normalizedServerArchives: ArchivedPeriodReport[] = incoming.map(rep => ({
      ...rep,
      periode: formatPeriode(rep.periode) || rep.periode,
      transactions: Array.isArray(rep.transactions)
        ? rep.transactions.map(t => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal }))
        : []
    }));
    setPeriodReports(prev => {
      const mergedByKey = new Map<string, ArchivedPeriodReport>();
      prev.forEach(rep => {
        const k = periodNameToKey(rep.periode) || rep.id;
        if (k) mergedByKey.set(k, rep);
      });
      normalizedServerArchives.forEach(rep => {
        const k = periodNameToKey(rep.periode) || rep.id;
        if (!k) return;
        const existing = mergedByKey.get(k);
        if (!existing || rep.source === 'rollover' || existing.source === 'reconstructed') {
          mergedByKey.set(k, rep);
        }
      });
      return Array.from(mergedByKey.values()).sort((a, b) => {
        const ka = periodNameToKey(a.periode) || a.id;
        const kb = periodNameToKey(b.periode) || b.id;
        return kb.localeCompare(ka);
      });
    });
  }, [setPeriodReports]);

  const handleApplySyncedData = (data: ApplySyncedDataInput) => {
    const sourceCustomers = Array.isArray(data.customers) ? data.customers : customers;
    const sourceMeters = Array.isArray(data.meterRecords) ? data.meterRecords : meterRecords;
    const reconciled = reconcileBalancesByCustomerAuthority({
      customers: sourceCustomers,
      meterRecords: sourceMeters,
      defaultTarif:
        data.settings?.tarifDefault !== undefined &&
        data.settings?.tarifDefault !== null &&
        Number.isFinite(Number(data.settings.tarifDefault)) &&
        Number(data.settings.tarifDefault) >= 0
          ? Number(data.settings.tarifDefault)
          : settings.tarifDefault,
      existingMeters: meterRecords,
      resolvePhotos: (existing, incoming) => {
        const fotoUrl = incoming.fotoUrl || undefined;
        const existingRefProtected = Boolean(
          existing?.fotoMeter &&
          isOfflinePhotoRef(existing.fotoMeter) &&
          isOfflinePhotoRefReferenced(existing.fotoMeter)
        );
        if (fotoUrl && existing?.fotoMeter && isOfflinePhotoRef(existing.fotoMeter) && !existingRefProtected) {
          void deleteOfflineMeterPhoto(existing.fotoMeter);
        }
        const fotoMeter = existingRefProtected
          ? existing?.fotoMeter
          : fotoUrl
            ? undefined
            : (existing?.fotoMeter && (existing.fotoMeter.startsWith('data:image/') || isOfflinePhotoRef(existing.fotoMeter))
              ? existing.fotoMeter
              : undefined);
        return { fotoUrl, fotoMeter };
      }
    });

    pendingBalanceDraftRef.current = null;
    setPendingLocalRestore(false);
    setCustomers(reconciled.customers);
    setMeterRecords(reconciled.meterRecords);
    if (Array.isArray(data.transactions)) {
      setTransactions(data.transactions.map(t => ({ ...t, tanggal: formatTanggal(t.tanggal) || t.tanggal })));
    }
    if (Array.isArray(data.revisionRequests)) {
      setRevisionRequests(data.revisionRequests);
    }
    if (Array.isArray(data.archivedReports)) {
      mergeArchivedReports(data.archivedReports);
    }
    if (data.settings) {
      setSettings(prev => ({
        ...prev,
        ...data.settings,
        periodeAktif: formatPeriode(data.settings?.periodeAktif) || prev.periodeAktif
      }));
    }
    appliedSyncSeqRef.current += 1;
  };

  return { handleApplySyncedData, mergeArchivedReports };
}
