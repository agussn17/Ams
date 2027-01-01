import React from 'react';
import {
  Archive,
  Calendar,
  FolderArchive,
  History,
  RefreshCw
} from 'lucide-react';
import { formatPeriode, formatRupiah } from '../../utils/formatters';
import type { PeriodReportOption } from '../../utils/periodReports';

interface ReportPeriodSelectorProps {
  periodOptions: PeriodReportOption[];
  selectedReport: PeriodReportOption;
  periodKasById: Map<string, number>;
  isAdmin: boolean;
  displayPeriode: string;
  sourceLabel: string;
  isOnline: boolean;
  hasOlderHistory: boolean;
  hasAllHistoryLoaded: boolean;
  isLoadingAllHistory: boolean;
  onLoadAllHistory?: () => void;
  onArchiveCurrentPeriod?: () => void;
  onExportAllExcel: () => void;
  onSelectPeriod: (periodId: string) => void;
}

export const ReportPeriodSelector: React.FC<ReportPeriodSelectorProps> = ({
  periodOptions,
  selectedReport,
  periodKasById,
  isAdmin,
  displayPeriode,
  sourceLabel,
  isOnline,
  hasOlderHistory,
  hasAllHistoryLoaded,
  isLoadingAllHistory,
  onLoadAllHistory,
  onArchiveCurrentPeriod,
  onExportAllExcel,
  onSelectPeriod
}) => {
  return (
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
                      onClick={onExportAllExcel}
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
                    onClick={() => onSelectPeriod(opt.id)}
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
    
  );
};
