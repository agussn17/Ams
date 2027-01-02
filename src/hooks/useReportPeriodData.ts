import { useMemo } from 'react';
import type {
  Customer,
  MeterRecord
} from '../types';
import type { PeriodReportOption } from '../utils/periodReports';
import { isRevisionLogMethod, formatPeriode } from '../utils/formatters';
import { filterTransactionsByPeriod } from '../utils/periodReports';
import { resolveReportRecordRemainingBalance } from '../utils/reportCalculations';

type ReportStatusFilter = 'ALL' | 'LUNAS' | 'BELUM LUNAS' | 'BELUM INPUT';

interface UseReportPeriodDataOptions {
  selectedReport: PeriodReportOption;
  activeCustomers: Customer[];
  activeMeters: MeterRecord[];
  displayPeriode: string;
  searchTerm: string;
  statusFilter: ReportStatusFilter;
}

export function useReportPeriodData({
  selectedReport,
  activeCustomers,
  activeMeters,
  displayPeriode,
  searchTerm,
  statusFilter
}: UseReportPeriodDataOptions) {
  const activeCustomerMap = useMemo(() => {
    const map = new Map<string, Customer>();
    activeCustomers.forEach(c => {
      const key = String(c.id || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, c);
    });
    return map;
  }, [activeCustomers]);

  // Keep transactions strictly scoped to the selected month and year.
  const activeTxs = useMemo(() => {
    return filterTransactionsByPeriod(selectedReport.transactions, displayPeriode);
  }, [selectedReport.transactions, displayPeriode]);

  const visibleActiveTxs = useMemo(() => {
    return activeTxs.filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode));
  }, [activeTxs]);

  const paymentTxs = useMemo(() => {
    return visibleActiveTxs.filter(t => String(t.metode || '').trim().toUpperCase() !== 'PENYESUAIAN');
  }, [visibleActiveTxs]);

  const reconciliationTxs = useMemo(() => {
    return visibleActiveTxs.filter(t => String(t.metode || '').trim().toUpperCase() === 'PENYESUAIAN');
  }, [visibleActiveTxs]);

  const sourceLabel =
    selectedReport.source === 'active'
      ? 'Periode Berjalan'
      : selectedReport.source === 'rollover'
      ? 'Arsip Tutup Bulan'
      : selectedReport.source === 'manual'
      ? 'Snapshot Tersimpan'
      : 'Rekonstruksi Otomatis dari Riwayat';

  // Aggregates stay scoped to the selected period.
  const totalPemakaian = activeMeters.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
  const totalBiayaAir = activeMeters.reduce((acc, m) => acc + (m.biayaAir || 0), 0);
  const totalTunggakanLalu = activeMeters.reduce((acc, m) => acc + (m.tunggakanLalu || 0), 0);
  const totalTagihan = activeMeters.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
  const totalTerbayar = activeMeters.reduce((acc, m) => acc + Math.max(0, m.terbayar || 0), 0);
  const totalPembayaranMasuk = paymentTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
  const totalPenyesuaianKas = reconciliationTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
  const totalKasMasuk = totalPembayaranMasuk + totalPenyesuaianKas;
  const isActivePeriod = selectedReport.source === 'active';
  const isReconstructed = selectedReport.source === 'reconstructed';

  const activeMeterMap = useMemo(() => {
    const map = new Map<string, MeterRecord>();
    activeMeters.forEach(m => {
      const key = String(m.id || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, m);
    });
    return map;
  }, [activeMeters]);

  const totalSisaPiutang = activeMeters.reduce((acc, m) => {
    const cust = activeCustomerMap.get(String(m.id || '').trim().toUpperCase());
    const sisa = resolveReportRecordRemainingBalance(m, cust, isActivePeriod);
    return acc + sisa;
  }, 0);

  const getRecordStatus = (m: MeterRecord): 'LUNAS' | 'BELUM LUNAS' | 'BELUM INPUT' => {
    const targetUpper = String(m.id || '').trim().toUpperCase();
    const cust = activeCustomerMap.get(targetUpper);
    const sisa = resolveReportRecordRemainingBalance(m, cust, isActivePeriod);
    if (sisa > 0) return 'BELUM LUNAS';
    return m.isRecorded ? 'LUNAS' : 'BELUM INPUT';
  };

  const filteredRecords = activeMeters.filter(m => {
    const matchesSearch =
      m.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.nama.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus =
      statusFilter === 'ALL' || getRecordStatus(m) === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return {
    activeCustomerMap,
    activeTxs,
    paymentTxs,
    reconciliationTxs,
    sourceLabel,
    totalPemakaian,
    totalBiayaAir,
    totalTunggakanLalu,
    totalTagihan,
    totalTerbayar,
    totalPembayaranMasuk,
    totalPenyesuaianKas,
    totalKasMasuk,
    isActivePeriod,
    isReconstructed,
    activeMeterMap,
    totalSisaPiutang,
    getRecordStatus,
    filteredRecords
  };
}
