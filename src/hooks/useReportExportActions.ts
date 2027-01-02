import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings
} from '../types';
import type { PeriodReportOption } from '../utils/periodReports';
import { formatPeriode } from '../utils/formatters';
import { filterTransactionsByPeriod } from '../utils/periodReports';

interface UseReportExportActionsOptions {
  isAdmin: boolean;
  settings: SystemSettings;
  activeSettings: SystemSettings;
  activeCustomers: Customer[];
  activeMeters: MeterRecord[];
  activeTxs: PaymentTransaction[];
  periodOptions: PeriodReportOption[];
  selectedReportIsActive: boolean;
  sourceLabel: string;
  displayPeriode: string;
  hasActiveFilter: boolean;
  onShowToast?: (
    message: string,
    type?: 'success' | 'error' | 'warning' | 'info',
    title?: string
  ) => void;
}

export function useReportExportActions({
  isAdmin,
  settings,
  activeSettings,
  activeCustomers,
  activeMeters,
  activeTxs,
  periodOptions,
  selectedReportIsActive,
  sourceLabel,
  displayPeriode,
  hasActiveFilter,
  onShowToast
}: UseReportExportActionsOptions) {
  // Export Excel for selected period (includes Laporan Rekap + Transaksi Pembayaran sheets)
  const handleExportExcel = async () => {
    if (!isAdmin) return;
    try {
      const { exportLaporanPeriodToExcel } = await import('../utils/sheetGenerator');
      await exportLaporanPeriodToExcel(
        activeSettings,
        activeCustomers,
        activeMeters,
        activeTxs,
        selectedReportIsActive ? undefined : sourceLabel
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
      const { exportAllPeriodsToExcel } = await import('../utils/sheetGenerator');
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
      const { exportLaporanToPDF } = await import('../utils/pdfGenerator');
      exportLaporanToPDF(
        activeSettings,
        activeCustomers,
        activeMeters,
        activeTxs,
        selectedReportIsActive ? undefined : { subtitle: sourceLabel }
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

  return {
    handleExportExcel,
    handleExportAllExcel,
    handleDownloadPDF
  };
}
