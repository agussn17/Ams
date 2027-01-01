import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Download,
  Printer,
  Search,
  FileSpreadsheet,
  Info,
  Copy,
  Check,
  Send,
  RefreshCw,
} from 'lucide-react';
import {
  ArchivedPeriodReport,
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  UserRole
} from '../../types';
import {
  formatPeriode,
  formatRupiah,
  formatNumber,
  generateGroupSummaryWhatsApp,
  isRevisionLogMethod,
  safeOpenWhatsApp,
  copyTextToClipboard
} from '../../utils/formatters';
import { buildAllPeriodReports, filterTransactionsByPeriod } from '../../utils/periodReports';
import { ReportPrintModal } from '../modals/ReportPrintModal';
import { ReportPaymentDetails } from '../reports/ReportPaymentDetails';
import { ReportRecordsTable } from '../reports/ReportRecordsTable';
import { ReportPeriodSelector } from '../reports/ReportPeriodSelector';
import { ReportCashReconciliation } from '../reports/ReportCashReconciliation';

import { resolveReportRecordRemainingBalance } from '../../utils/reportCalculations';
export { resolveReportRecordRemainingBalance } from '../../utils/reportCalculations';

interface LaporanViewProps {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  archivedReports?: ArchivedPeriodReport[];
  onArchiveCurrentPeriod?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
  onLoadAllHistory?: () => void;
  isLoadingAllHistory?: boolean;
  isLoadingArchives?: boolean;
  hasAllHistoryLoaded?: boolean;
  hasOlderHistory?: boolean;
}

export const LaporanView: React.FC<LaporanViewProps> = ({
  settings,
  customers,
  meterRecords,
  transactions,
  archivedReports = [],
  onArchiveCurrentPeriod,
  onShowToast,
  userRole = 'admin',
  onLoadAllHistory,
  isLoadingAllHistory = false,
  isLoadingArchives = false,
  hasAllHistoryLoaded = false,
  hasOlderHistory = false
}) => {
  const isAdmin = userRole === 'admin';
  const isPencatat = userRole === 'pencatat';
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LUNAS' | 'BELUM LUNAS' | 'BELUM INPUT'>('ALL');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('ACTIVE');
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isCopiedGroup, setIsCopiedGroup] = useState(false);
  const [isReconciliationDetailOpen, setIsReconciliationDetailOpen] = useState(false);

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

  const activeCustomerMap = useMemo(() => {
    const map = new Map<string, Customer>();
    activeCustomers.forEach(c => {
      const key = String(c.id || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, c);
    });
    return map;
  }, [activeCustomers]);

  // Pastikan transaksi selalu terfilter ketat sesuai bulan & tahun periode terpilih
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

  // Aggregates strictly scoped to the selected period (tanpa menggabungkan pembayaran bulan sebelumnya)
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

  // Filtered rows
  const filteredRecords = activeMeters.filter(m => {
    const matchesSearch =
      m.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.nama.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus =
      statusFilter === 'ALL' || getRecordStatus(m) === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const hasActiveFilter = Boolean(searchTerm.trim() || statusFilter !== 'ALL');

  // Export Excel for selected period (includes Laporan Rekap + Transaksi Pembayaran sheets)
  const handleExportExcel = async () => {
    if (!isAdmin) return;
    try {
      const { exportLaporanPeriodToExcel } = await import('../../utils/sheetGenerator');
      await exportLaporanPeriodToExcel(
        activeSettings,
        activeCustomers,
        activeMeters,
        activeTxs,
        selectedReport.isActive ? undefined : sourceLabel
      );
      if (hasActiveFilter) {
        onShowToast?.(
          'Mengekspor laporan lengkap seluruh periode (mengabaikan filter tampilan).',
          'info',
          'Filter Tampilan Diabaikan'
        );
      }
      onShowToast?.(
        `Laporan Excel periode ${displayPeriode} berhasil diunduh (.xlsx).`,
        'success',
        'Export Excel Sukses'
      );
    } catch {
      onShowToast?.(
        'Modul ekspor Excel gagal dimuat atau diproses. Pastikan koneksi tersedia lalu coba lagi.',
        'error',
        'Export Excel Gagal'
      );
    }
  };

  // Export ALL periods into 1 consolidated multi-sheet Excel workbook
  const handleExportAllExcel = async () => {
    if (!isAdmin) return;
    try {
      const { exportAllPeriodsToExcel } = await import('../../utils/sheetGenerator');
      await exportAllPeriodsToExcel(
        settings.namaUsaha,
        periodOptions.map(p => {
          const cleanPeriod = formatPeriode(p.periode) || p.periode;
          return {
            periode: cleanPeriod,
            sourceLabel:
              p.source === 'active'
                ? 'Periode Aktif'
                : p.source === 'rollover'
                ? 'Arsip Tutup Bulan'
                : p.source === 'manual'
                ? 'Snapshot Tersimpan'
                : 'Rekonstruksi Riwayat',
            settings: p.settings,
            customers: p.customers,
            meterRecords: p.meterRecords,
            transactions: filterTransactionsByPeriod(p.transactions, cleanPeriod)
          };
        })
      );
      onShowToast?.(
        `Laporan Excel lengkap (${periodOptions.length} periode) berhasil diunduh.`,
        'success',
        'Export Semua Bulan Sukses'
      );
    } catch {
      onShowToast?.(
        'Modul ekspor Excel lengkap gagal dimuat atau diproses. Pastikan koneksi tersedia lalu coba lagi.',
        'error',
        'Export Excel Gagal'
      );
    }
  };

  const handleDownloadPDF = async () => {
    if (!isAdmin) return;
    try {
      const { exportLaporanToPDF } = await import('../../utils/pdfGenerator');
      exportLaporanToPDF(
        activeSettings,
        activeCustomers,
        activeMeters,
        activeTxs,
        selectedReport.isActive ? undefined : { subtitle: sourceLabel }
      );
      if (hasActiveFilter) {
        onShowToast?.(
          'Mengekspor laporan lengkap seluruh periode (mengabaikan filter tampilan).',
          'info',
          'Filter Tampilan Diabaikan'
        );
      }
      onShowToast?.(
        `Laporan PDF periode ${displayPeriode} berhasil diunduh (.pdf).`,
        'success',
        'Download PDF Sukses'
      );
    } catch {
      onShowToast?.(
        'Modul ekspor PDF gagal dimuat atau diproses. Pastikan koneksi tersedia lalu coba lagi.',
        'error',
        'Download PDF Gagal'
      );
    }
  };

  const summaryCustomersForWA = useMemo(() => {
    if (!isActivePeriod) return activeCustomers;
    return activeCustomers.map(c => {
      const m = activeMeterMap.get(String(c.id || '').trim().toUpperCase());
      const effectiveTunggakan = m
        ? resolveReportRecordRemainingBalance(m, c, true)
        : Math.max(0, Number(c.tunggakan) || 0);
      return { ...c, tunggakan: effectiveTunggakan };
    });
  }, [activeCustomers, activeMeterMap, isActivePeriod]);

  const handleCopyGroupWhatsApp = async () => {
    if (!isAdmin) return;
    const text = generateGroupSummaryWhatsApp(
      summaryCustomersForWA.map(c => ({
        nama: c.nama,
        totalTagihan: c.tunggakan,
        sisaTagihan: c.tunggakan
      })),
      displayPeriode
    );
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setIsCopiedGroup(true);
      setTimeout(() => setIsCopiedGroup(false), 2500);
    } else {
      onShowToast?.('Gagal menyalin ringkasan ke clipboard.', 'error', 'Gagal Menyalin');
    }
  };

  const handleShareGroupWhatsApp = () => {
    if (!isAdmin) return;
    const text = generateGroupSummaryWhatsApp(
      summaryCustomersForWA.map(c => ({
        nama: c.nama,
        totalTagihan: c.tunggakan,
        sisaTagihan: c.tunggakan
      })),
      displayPeriode
    );
    safeOpenWhatsApp(text);
  };

  return (
    <div className="space-y-5">
      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <FileText className="w-5 h-5 text-cyan-400" />
              <span>Laporan Distribusi Air</span>
            </h2>
            {!selectedReport.isActive && (
              <span className="text-[11px] bg-amber-500/20 text-amber-300 border border-amber-500/30 font-semibold px-2.5 py-0.5 rounded-full">
                Arsip: {displayPeriode}
              </span>
            )}
            {isAdmin && isLoadingArchives && (
              <span className="text-[11px] text-cyan-300 flex items-center gap-1.5">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>Memuat arsip...</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              {isAdmin
                ? 'Rekapitulasi tagihan, pemakaian air, dan kas masuk periode '
                : userRole === 'pencatat'
                ? 'Ringkasan tagihan warga periode '
                : 'Ringkasan tagihan warga dan pembayaran periode '}
              <strong className="text-white">{displayPeriode}</strong>.
            </span>
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            <button
              onClick={handleCopyGroupWhatsApp}
              className={`font-semibold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 border transition-all active:scale-95 ${
                isCopiedGroup
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-700 hover:bg-slate-600 border-slate-600 text-slate-200'
              }`}
              title="Salin ringkasan daftar tagihan nama & jumlah untuk dikirim ke grup WhatsApp"
            >
              {isCopiedGroup ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Tersalin!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Salin List Grup WA</span>
                </>
              )}
            </button>
            <button
              onClick={handleShareGroupWhatsApp}
              className="p-2 bg-green-500/20 hover:bg-green-500/30 text-green-300 border border-green-500/30 rounded-xl transition-colors"
              title="Buka WhatsApp & Kirim Ringkasan Daftar ke Grup"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleDownloadPDF}
              className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-md shadow-cyan-600/30 transition-all active:scale-95 cursor-pointer"
              title="Download file PDF resmi landscape periode terpilih"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
            <button
              onClick={() => {
                if (hasActiveFilter) {
                  onShowToast?.(
                    'Menampilkan laporan lengkap seluruh periode (mengabaikan filter tampilan).',
                    'info',
                    'Filter Tampilan Diabaikan'
                  );
                }
                setIsPrintModalOpen(true);
              }}
              className="bg-slate-700 hover:bg-slate-600 text-white font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
              title="Buka pratinjau dokumen A4 siap cetak & tanda tangan"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak / Preview A4</span>
            </button>
            <button
              onClick={handleExportExcel}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-md shadow-emerald-600/30 transition-all active:scale-95 cursor-pointer"
              title="Download laporan periode terpilih dalam format Excel (.xlsx)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        )}
      </div>

<ReportPeriodSelector
        periodOptions={periodOptions}
        selectedReport={selectedReport}
        periodKasById={periodKasById}
        isAdmin={isAdmin}
        displayPeriode={displayPeriode}
        sourceLabel={sourceLabel}
        isOnline={isOnline}
        hasOlderHistory={hasOlderHistory}
        hasAllHistoryLoaded={hasAllHistoryLoaded}
        isLoadingAllHistory={isLoadingAllHistory}
        onLoadAllHistory={onLoadAllHistory}
        onArchiveCurrentPeriod={onArchiveCurrentPeriod}
        onExportAllExcel={handleExportAllExcel}
        onSelectPeriod={setSelectedPeriodId}
      />
      {/* Summary Cards */}
      {isAdmin ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Pemakaian</span>
            <span
              className="text-lg font-bold font-mono text-cyan-400 block mt-1"
              title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
            >
              {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
            </span>
          </div>
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Biaya Air Berjalan</span>
            <span
              className="text-lg font-bold font-mono text-white block mt-1"
              title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
            >
              {isReconstructed ? '—' : formatRupiah(totalBiayaAir)}
            </span>
          </div>
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Tunggakan / Tagihan Lalu</span>
            <span className="text-lg font-bold font-mono text-amber-400 block mt-1">
              {formatRupiah(totalTunggakanLalu)}
            </span>
          </div>
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Tagihan</span>
            <span className="text-lg font-bold font-mono text-cyan-300 block mt-1">
              {formatRupiah(totalTagihan)}
            </span>
          </div>
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Kas Diterima</span>
            <span className="text-lg font-bold font-mono text-emerald-400 block mt-1">
              {formatRupiah(totalKasMasuk)}
            </span>
            {totalPenyesuaianKas !== 0 && (
              <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                Bayar: {formatRupiah(totalPembayaranMasuk)} · Penyesuaian:{' '}
                <span className={totalPenyesuaianKas > 0 ? 'text-emerald-300' : 'text-amber-300'}>
                  {totalPenyesuaianKas > 0
                    ? `+${formatRupiah(totalPenyesuaianKas)}`
                    : `-${formatRupiah(Math.abs(totalPenyesuaianKas))}`}
                </span>
              </span>
            )}
          </div>
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Sisa Piutang</span>
            <span className="text-lg font-bold font-mono text-rose-400 block mt-1">
              {formatRupiah(totalSisaPiutang)}
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Pemakaian ({displayPeriode})</span>
            <span
              className="text-lg font-bold font-mono text-cyan-400 block mt-1"
              title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
            >
              {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
            </span>
          </div>
          <div className="bg-slate-800/80 border border-amber-500/30 p-3 rounded-xl">
            <span className="text-[10px] text-amber-400 uppercase tracking-wider block">
              {isPencatat ? 'Akses Pencatat' : 'Akses Petugas'}
            </span>
            <span className="text-xs text-slate-300 block mt-1.5">
              {isPencatat
                ? 'Ringkasan kas, tunggakan, dan riwayat pembayaran tidak ditampilkan untuk akun Pencatat.'
                : 'Ringkasan total kas & piutang usaha hanya ditampilkan untuk Admin. Daftar transaksi di bawah menampilkan seluruh pembayaran pada periode aktif.'}
            </span>
          </div>
        </div>
      )}

      {/* Filter and Search */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Cari ID atau Nama Pelanggan..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-800/90 border border-slate-700 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-sm text-white placeholder-slate-400 outline-none"
          />
        </div>

        <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl border border-slate-700 overflow-x-auto">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              statusFilter === 'ALL' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Semua
          </button>
          <button
            onClick={() => setStatusFilter('LUNAS')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              statusFilter === 'LUNAS' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
            }`}
          >
            Lunas
          </button>
          <button
            onClick={() => setStatusFilter('BELUM LUNAS')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              statusFilter === 'BELUM LUNAS' ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400'
            }`}
          >
            Belum Lunas
          </button>
          <button
            onClick={() => setStatusFilter('BELUM INPUT')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              statusFilter === 'BELUM INPUT' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
            }`}
          >
            Belum Input
          </button>
        </div>
      </div>

      <ReportRecordsTable
        filteredRecords={filteredRecords}
        activeCustomerMap={activeCustomerMap}
        isActivePeriod={isActivePeriod}
        isReconstructed={isReconstructed}
        isPencatat={isPencatat}
        isAdmin={isAdmin}
        getRecordStatus={getRecordStatus}
        totalPemakaian={totalPemakaian}
        totalBiayaAir={totalBiayaAir}
        totalTunggakanLalu={totalTunggakanLalu}
        totalTagihan={totalTagihan}
        totalTerbayar={totalTerbayar}
        totalSisaPiutang={totalSisaPiutang}
      />

      {userRole !== 'pencatat' && (
        <ReportPaymentDetails
          period={displayPeriode}
          transactions={paymentTxs}
          totalAmount={totalPembayaranMasuk}
          isAdmin={isAdmin}
        />
      )}

      {isAdmin && reconciliationTxs.length > 0 && (
        <ReportCashReconciliation
          transactions={reconciliationTxs}
          period={displayPeriode}
          isOpen={isReconciliationDetailOpen}
          isAdmin={isAdmin}
          totalAdjustment={totalPenyesuaianKas}
          totalCash={totalKasMasuk}
          onToggle={() => setIsReconciliationDetailOpen(prev => !prev)}
        />
      )}

      {/* Modal Preview Cetak A4 / Download PDF */}
      {isAdmin && isPrintModalOpen && (
        <ReportPrintModal
          settings={activeSettings}
          customers={activeCustomers}
          meterRecords={activeMeters}
          transactions={activeTxs}
          subtitle={selectedReport.isActive ? undefined : sourceLabel}
          onClose={() => setIsPrintModalOpen(false)}
        />
      )}
    </div>
  );
};
