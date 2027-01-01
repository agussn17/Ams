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
  Calendar,
  Archive,
  History,
  FolderArchive,
  Scale,
  RefreshCw,
  ChevronDown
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
  formatTanggal,
  formatRupiah,
  formatNumber,
  generateGroupSummaryWhatsApp,
  isRevisionLogMethod,
  safeOpenWhatsApp,
  copyTextToClipboard
} from '../../utils/formatters';
import { buildAllPeriodReports, filterTransactionsByPeriod } from '../../utils/periodReports';
import { ReportPrintModal } from '../modals/ReportPrintModal';

export function resolveReportRecordRemainingBalance(
  m: MeterRecord,
  cust: Customer | undefined,
  isActivePeriod: boolean
): number {
  if (isActivePeriod) {
    if (cust && cust.tunggakan !== undefined && cust.tunggakan !== null && Number.isFinite(Number(cust.tunggakan))) {
      return Math.max(0, Number(cust.tunggakan) || 0);
    }
    if (m.sisaTagihan !== undefined && m.sisaTagihan !== null && Number.isFinite(Number(m.sisaTagihan))) {
      return Math.max(0, Number(m.sisaTagihan) || 0);
    }
    return Math.max(0, Number(m.totalTagihan) || 0);
  }
  // Arsip periode lampau: pertahankan prioritas data arsip periode tersebut
  return cust
    ? Math.max(0, Number(cust.tunggakan) || 0)
    : Math.max(0, Number(m.sisaTagihan ?? m.totalTagihan ?? 0) || 0);
}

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
  const [isPaymentDetailOpen, setIsPaymentDetailOpen] = useState(false);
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

      {/* Period Selector Bar (Bulan Aktif & Arsip Bulan Sebelumnya) */}
      <div className="bg-slate-800/70 border border-slate-700/80 p-3.5 rounded-2xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>{isAdmin ? 'Pilih Periode Laporan (Bulan Aktif & Bulan Sebelumnya):' : 'Periode Laporan Aktif:'}</span>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {onLoadAllHistory && !hasAllHistoryLoaded && (
                <button
                  type="button"
                  onClick={onLoadAllHistory}
                  disabled={isLoadingAllHistory}
                  className={`text-[11px] font-semibold px-3 py-1.5 rounded-xl border flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                    hasOlderHistory
                      ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-500/40'
                      : 'bg-slate-700/80 hover:bg-slate-600 text-slate-200 border-slate-600'
                  }`}
                  title="Muat seluruh riwayat transaksi (lebih dari 2 bulan lalu) dari Google Sheets"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAllHistory ? 'animate-spin' : ''}`} />
                  <span>{isLoadingAllHistory ? 'Memuat...' : 'Muat Semua Riwayat'}</span>
                </button>
              )}
              {selectedReport.isActive && onArchiveCurrentPeriod && (
                <button
                  type="button"
                  onClick={onArchiveCurrentPeriod}
                  className="text-[11px] font-semibold px-3 py-1.5 rounded-xl bg-slate-700/80 hover:bg-slate-600 text-cyan-300 border border-slate-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Simpan salinan snapshot laporan bulan aktif saat ini ke daftar arsip tanpa mengubah data apa pun"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>Simpan Snapshot Bulan Ini</span>
                </button>
              )}
              {periodOptions.length > 1 && (
                <button
                  type="button"
                  onClick={handleExportAllExcel}
                  className="text-[11px] font-semibold px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Gabungkan laporan bulan aktif dan semua bulan sebelumnya ke dalam 1 file Excel (.xlsx)"
                >
                  <FolderArchive className="w-3.5 h-3.5" />
                  <span>Download Semua Bulan (.xlsx)</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {periodOptions.map(opt => {
            const isSelected = opt.id === selectedReport.id;
            const optKas = periodKasById.get(opt.id) ?? 0;

            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedPeriodId(opt.id)}
                className={`px-3.5 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                  isSelected
                    ? opt.isActive
                      ? 'bg-cyan-600/25 border-cyan-400 text-white shadow-md shadow-cyan-900/30'
                      : 'bg-amber-500/20 border-amber-400 text-white shadow-md shadow-amber-900/20'
                    : 'bg-slate-900/70 border-slate-700/80 text-slate-300 hover:border-slate-500 hover:bg-slate-900'
                }`}
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold">{formatPeriode(opt.periode) || opt.periode}</span>
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                        opt.isActive
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : opt.source === 'rollover' || opt.source === 'manual'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {opt.isActive
                        ? 'Aktif'
                        : opt.source === 'rollover'
                        ? 'Arsip'
                        : opt.source === 'manual'
                        ? 'Snapshot'
                        : 'Bulan Lalu'}
                    </span>
                  </div>
                  {isAdmin && (
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                      Kas: {formatRupiah(optKas)}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {!selectedReport.isActive && (
          <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-[11px] text-amber-200 flex items-start gap-2">
            <History className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span>
                Anda sedang melihat laporan periode sebelumnya (<strong>{displayPeriode}</strong> — <em>{sourceLabel}</em>).
                Seluruh data aktif bulan berjalan yang sudah Anda input <strong>tidak diubah sama sekali</strong>.
              </span>
              {selectedReport.source === 'reconstructed' && (
                <p className="text-amber-300/90">
                  Catatan: Laporan ini direkonstruksi dari riwayat pembayaran yang tersedia karena belum ada snapshot arsip tutup periode untuk bulan ini.
                </p>
              )}
            </div>
          </div>
        )}

        {!selectedReport.isActive && hasOlderHistory && !hasAllHistoryLoaded && (isLoadingAllHistory || !isOnline) && (
          <div className={`p-2.5 rounded-xl text-[11px] flex items-center gap-2 border ${
            isLoadingAllHistory
              ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200'
              : 'bg-slate-800/80 border-slate-600 text-slate-300'
          }`}>
            <RefreshCw className={`w-4 h-4 shrink-0 ${isLoadingAllHistory ? 'animate-spin text-cyan-400' : 'text-amber-400'}`} />
            <span>
              {isLoadingAllHistory
                ? 'Sedang memuat riwayat transaksi bulan lama dari server agar angka laporan akurat...'
                : 'Sedang offline — riwayat transaksi bulan lama belum termuat penuh. Sambungkan internet untuk melihat total yang lengkap.'}
            </span>
          </div>
        )}
      </div>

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

      {/* Laporan Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-950/70 font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-3 whitespace-nowrap sticky left-0 z-20 bg-slate-950">ID</th>
                <th className="py-3 px-3 whitespace-nowrap min-w-[130px]">Nama Pelanggan</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">Meter Lalu</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">Meter Kini</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">Pemakaian</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Biaya Air</th>
                {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Tunggakan Lalu</th>}
                {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Total Tagihan</th>}
                {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Terbayar</th>}
                {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Sisa Piutang</th>}
                <th className="py-3 px-3 text-center whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/60 font-medium">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={isPencatat ? 7 : 11} className="py-10 text-center text-slate-400 text-xs">
                    Tidak ada data laporan yang cocok.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((m) => {
                  const targetUpper = String(m.id || '').trim().toUpperCase();
                  const cust = activeCustomerMap.get(targetUpper);
                  const sisa = resolveReportRecordRemainingBalance(m, cust, isActivePeriod);
                  const rowStatus = getRecordStatus(m);

                  return (
                    <tr key={m.id} className="hover:bg-slate-700/30 transition-colors">
                      <td className="py-3 px-3 font-mono font-bold text-cyan-300 sticky left-0 z-10 bg-slate-900">{m.id}</td>
                      <td className="py-3 px-3 font-semibold text-white">{m.nama}</td>
                      <td className="py-3 px-2 text-right font-mono text-slate-400">{formatNumber(m.meterLalu)}</td>
                      <td className="py-3 px-2 text-right font-mono text-slate-300">{m.isRecorded ? formatNumber(m.meterKini) : '-'}</td>
                      <td className="py-3 px-2 text-right font-mono font-bold text-cyan-300">
                        {isReconstructed ? '—' : (m.pemakaian > 0 ? `${formatNumber(m.pemakaian)} m³` : '-')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-200">
                        {isReconstructed ? '—' : formatRupiah(m.biayaAir)}
                      </td>
                      {!isPencatat && <td className="py-3 px-3 text-right font-mono text-amber-400">{formatRupiah(m.tunggakanLalu)}</td>}
                      {!isPencatat && <td className="py-3 px-3 text-right font-mono font-bold text-white">{formatRupiah(m.totalTagihan)}</td>}
                      {!isPencatat && <td className="py-3 px-3 text-right font-mono font-semibold text-emerald-400">{formatRupiah(m.terbayar || 0)}</td>}
                      {!isPencatat && <td className="py-3 px-3 text-right font-mono font-bold text-rose-400">{formatRupiah(sisa)}</td>}
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                            rowStatus === 'LUNAS'
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : rowStatus === 'BELUM LUNAS'
                              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                              : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          }`}
                        >
                          {rowStatus}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {/* Table Footer Totals (Khusus Admin) */}
            {isAdmin && (
              <tfoot className="bg-slate-900/90 font-bold border-t-2 border-slate-600 text-white">
                <tr>
                  <td colSpan={4} className="py-3 px-3 text-right uppercase tracking-wider text-slate-400">
                    Total Ringkasan:
                  </td>
                  <td className="py-3 px-2 text-right font-mono text-cyan-400">
                    {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
                  </td>
                  <td className="py-3 px-3 text-right font-mono">
                    {isReconstructed ? '—' : formatRupiah(totalBiayaAir)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-amber-400">
                    {formatRupiah(totalTunggakanLalu)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-cyan-300 text-sm">
                    {formatRupiah(totalTagihan)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-emerald-400">
                    {formatRupiah(totalTerbayar)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-rose-400">
                    {formatRupiah(totalSisaPiutang)}
                  </td>
                  <td className="py-3 px-3"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Rincian Pembayaran Masuk Periode Terpilih */}
      {userRole !== 'pencatat' && (
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
        <button
          type="button"
          onClick={() => setIsPaymentDetailOpen(prev => !prev)}
          aria-expanded={isPaymentDetailOpen}
          className={`w-full px-4 py-3 bg-slate-950/70 hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-2 text-left cursor-pointer ${
            isPaymentDetailOpen ? 'border-b border-slate-800' : ''
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
              Rincian Transaksi Pembayaran Masuk — {displayPeriode}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums font-bold text-emerald-400 whitespace-nowrap">
              {paymentTxs.length} Transaksi{isAdmin ? ` (${formatRupiah(totalPembayaranMasuk)})` : ''}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                isPaymentDetailOpen ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>
        {isPaymentDetailOpen && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-950/40 text-slate-400 font-bold uppercase border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-3 whitespace-nowrap">No Transaksi</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Pelanggan</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Jumlah Bayar</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Metode</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Kasir &amp; Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/50">
              {paymentTxs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400 text-xs">
                    {`Belum ada transaksi pembayaran masuk tercatat pada periode ${displayPeriode}.`}
                  </td>
                </tr>
              ) : (
                paymentTxs.map(t => (
                  <tr key={t.noTransaksi} className="hover:bg-slate-700/20">
                    <td className="py-2.5 px-3 font-mono text-cyan-300">{t.noTransaksi}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{formatTanggal(t.tanggal)}</td>
                    <td className="py-2.5 px-3 font-semibold text-white">
                      {t.namaPelanggan} <span className="text-slate-400 font-mono text-[11px]">({t.idPelanggan})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-400">
                      {formatRupiah(t.jumlahBayar)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-700 text-slate-200">
                        {t.metode}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {t.kasir} — {t.keterangan}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>
      )}

      {/* Penyesuaian Rekonsiliasi Kas (Khusus Admin, terpisah dari Pembayaran Pelanggan) */}
      {isAdmin && reconciliationTxs.length > 0 && (
        <div className="bg-slate-900 border border-amber-500/40 rounded-xl overflow-hidden shadow-lg">
          <button
            type="button"
            onClick={() => setIsReconciliationDetailOpen(prev => !prev)}
            aria-expanded={isReconciliationDetailOpen}
            className={`w-full px-4 py-3 bg-amber-950/30 hover:bg-amber-950/50 transition-colors flex items-center justify-between gap-2 text-left cursor-pointer ${
              isReconciliationDetailOpen ? 'border-b border-amber-500/30' : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Scale className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-200 truncate">
                Penyesuaian Rekonsiliasi Kas — {displayPeriode}
              </h3>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-xs font-mono tabular-nums font-bold whitespace-nowrap ${
                totalPenyesuaianKas > 0 ? 'text-emerald-400' : totalPenyesuaianKas < 0 ? 'text-rose-400' : 'text-slate-300'
              }`}>
                {reconciliationTxs.length} Penyesuaian
                {isAdmin
                  ? ` (${totalPenyesuaianKas > 0 ? '+' : totalPenyesuaianKas < 0 ? '-' : ''}${formatRupiah(Math.abs(totalPenyesuaianKas))})`
                  : ''}
              </span>
              <ChevronDown
                className={`w-4 h-4 text-amber-300 shrink-0 transition-transform duration-200 ${
                  isReconciliationDetailOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>
          {isReconciliationDetailOpen && (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-200">
              <thead className="bg-slate-950/40 text-slate-400 font-bold uppercase border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">No Transaksi</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Jumlah Penyesuaian</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Petugas</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Kategori &amp; Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {reconciliationTxs.map(t => {
                  const amt = Number(t.jumlahBayar) || 0;
                  return (
                    <tr key={t.noTransaksi} className="hover:bg-amber-500/5">
                      <td className="py-2.5 px-3 font-mono text-amber-300">{t.noTransaksi}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-400">{formatTanggal(t.tanggal)}</td>
                      <td className={`py-2.5 px-3 text-right font-mono font-bold ${amt >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {amt > 0 ? `+${formatRupiah(amt)}` : amt < 0 ? `-${formatRupiah(Math.abs(amt))}` : formatRupiah(0)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-200">{t.kasir}</td>
                      <td className="py-2.5 px-3 text-slate-300">{t.keterangan || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {isAdmin && (
            <div className="px-4 py-2.5 bg-slate-950/60 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400">
                Total Penyesuaian:{' '}
                <strong className={`font-mono ${totalPenyesuaianKas >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {totalPenyesuaianKas > 0
                    ? `+${formatRupiah(totalPenyesuaianKas)}`
                    : totalPenyesuaianKas < 0
                    ? `-${formatRupiah(Math.abs(totalPenyesuaianKas))}`
                    : formatRupiah(0)}
                </strong>
              </span>
              <span className="text-slate-200 font-semibold">
                Total Kas Bersih (Pembayaran + Penyesuaian):{' '}
                <strong className="font-mono text-emerald-400">{formatRupiah(totalKasMasuk)}</strong>
              </span>
            </div>
          )}
          </>
          )}
        </div>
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
