import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ArchivedPeriodReport,
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings
} from '../types';
import {
  formatPeriode,
  isRevisionLogMethod
} from '../utils/formatters';
import {
  buildAllPeriodReports,
  filterTransactionsByPeriod,
  type PeriodReportOption
} from '../utils/periodReports';

interface UseReportPeriodSelectionOptions {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  archivedReports: ArchivedPeriodReport[];
  isAdmin: boolean;
  hasOlderHistory: boolean;
  hasAllHistoryLoaded: boolean;
  onLoadAllHistory?: () => void;
  isLoadingAllHistory: boolean;
}

export function useReportPeriodSelection({
  settings,
  customers,
  meterRecords,
  transactions,
  archivedReports,
  isAdmin,
  hasOlderHistory,
  hasAllHistoryLoaded,
  onLoadAllHistory,
  isLoadingAllHistory
}: UseReportPeriodSelectionOptions) {
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('ACTIVE');

  // Build available reports: Active period + archived/reconstructed previous months (Petugas hanya periode aktif)
  const periodOptions = useMemo(() => {
    const all = buildAllPeriodReports(
      settings,
      customers,
      meterRecords,
      transactions,
      isAdmin ? archivedReports : []
    );
    return isAdmin ? all : all.filter(p => p.isActive);
  }, [settings, customers, meterRecords, transactions, archivedReports, isAdmin]);

  const periodKasById = useMemo(() => {
    const map = new Map<string, number>();
    periodOptions.forEach(opt => {
      const cleanOptPeriode = formatPeriode(opt.periode) || opt.periode;
      const optKas = filterTransactionsByPeriod(opt.transactions, cleanOptPeriode)
        .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode))
        .reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
      map.set(opt.id, optKas);
    });
    return map;
  }, [periodOptions]);

  const selectedReport = useMemo(() => {
    if (!isAdmin) return periodOptions[0];
    return periodOptions.find(p => p.id === selectedPeriodId) || periodOptions[0];
  }, [periodOptions, selectedPeriodId, isAdmin]);

  const requestedHistoryPeriodsRef = useRef<Set<string>>(new Set());
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  useEffect(() => {
    if (
      !selectedReport ||
      selectedReport.isActive ||
      !hasOlderHistory ||
      hasAllHistoryLoaded ||
      !onLoadAllHistory ||
      isLoadingAllHistory
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }
    if (requestedHistoryPeriodsRef.current.has(selectedReport.id)) {
      return;
    }
    requestedHistoryPeriodsRef.current.add(selectedReport.id);
    onLoadAllHistory();
  }, [selectedReport, hasOlderHistory, hasAllHistoryLoaded, onLoadAllHistory, isLoadingAllHistory]);

  const activeSettings = selectedReport.settings;
  const activeCustomers = selectedReport.customers;
  const activeMeters = selectedReport.meterRecords;
  const displayPeriode = formatPeriode(selectedReport.periode) || selectedReport.periode;

  return {
    selectedPeriodId,
    setSelectedPeriodId,
    periodOptions,
    periodKasById,
    selectedReport,
    activeSettings,
    activeCustomers,
    activeMeters,
    displayPeriode,
    isOnline
  };
}
