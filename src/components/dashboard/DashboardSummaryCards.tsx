import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Droplets,
  Gauge,
  Scale,
  TrendingUp,
  Users
} from 'lucide-react';
import { formatNumber, formatRupiah } from '../../utils/formatters';
import type { TabKey } from '../Navigation';

export interface DashboardSummaryCardsProps {
  isAdmin: boolean;
  isPencatat: boolean;
  totalPelanggan: number;
  lunasCount: number;
  belumLunasCount: number;
  recordedMetersCount: number;
  totalPemakaian: number;
  totalBiayaAir: number;
  displayPeriode: string;
  onOpenReconciliation?: () => void;
  totalKasMasuk: number;
  activePeriodTransactionCount: number;
  totalTunggakan: number;
  unrecordedMetersCount: number;
  onOpenMeterModal: (customerId?: string) => void;
  onNavigate: (tab: TabKey) => void;
}

export function DashboardSummaryCards({
  isAdmin,
  isPencatat,
  totalPelanggan,
  lunasCount,
  belumLunasCount,
  recordedMetersCount,
  totalPemakaian,
  totalBiayaAir,
  displayPeriode,
  onOpenReconciliation,
  totalKasMasuk,
  activePeriodTransactionCount,
  totalTunggakan,
  unrecordedMetersCount,
  onOpenMeterModal,
  onNavigate
}: DashboardSummaryCardsProps) {
  return (
      {/* KPI Cards: 2 kolom di HP, 4 kolom sejajar di Desktop */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Total Pelanggan (Admin & Petugas) */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-400">Total Pelanggan</span>
                  <div className="w-8 h-8 rounded-lg bg-slate-800 text-blue-400 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-white mt-3 font-mono tabular-nums">
                  {formatNumber(totalPelanggan)}
                </p>
                {isAdmin ? (
                  <p className="mt-2 text-xs text-slate-400">
                    <span className="text-emerald-400 font-medium">{lunasCount} Lunas</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className="text-rose-400 font-medium">{belumLunasCount} Nunggak</span>
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-slate-400">
                    <span className="text-cyan-400 font-medium">{recordedMetersCount}</span> dari {totalPelanggan} meter tercatat
                  </p>
                )}
              </div>
      
              {/* Total Pemakaian Air (Admin & Petugas) */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-400">Total Pemakaian Air</span>
                  <div className="w-8 h-8 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                    <Droplets className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-cyan-400 mt-3 font-mono tabular-nums">
                  {formatNumber(totalPemakaian)} <span className="text-sm font-normal text-slate-400">m³</span>
                </p>
                {isAdmin ? (
                  <p className="mt-2 text-xs text-slate-400 truncate font-mono tabular-nums">
                    Biaya: {formatRupiah(totalBiayaAir)}
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-slate-400 truncate">
                    Periode {displayPeriode}
                  </p>
                )}
              </div>
      
              {isAdmin ? (
                <>
                  {/* Total Kas Masuk (Khusus Admin) */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-400">Total Kas Masuk</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenReconciliation && (
                          <button
                            type="button"
                            onClick={onOpenReconciliation}
                            className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                            title="Sesuaikan kas fisik"
                          >
                            <Scale className="w-3 h-3 text-emerald-400" />
                            <span className="hidden sm:inline">Koreksi</span>
                          </button>
                        )}
                        <div className="w-8 h-8 rounded-lg bg-slate-800 text-emerald-400 flex items-center justify-center">
                          <CreditCard className="w-4 h-4" />
                        </div>
                      </div>
                    </div>
                    <p className="text-lg sm:text-2xl font-bold text-emerald-400 mt-3 font-mono tabular-nums">
                      {formatRupiah(totalKasMasuk)}
                    </p>
                    <p className="mt-2 text-xs text-slate-400 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">{activePeriodTransactions.length} Transaksi · Bulan Ini</span>
                    </p>
                  </div>
      
                  {/* Total Sisa Tunggakan (Khusus Admin) */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-400">Total Sisa Tunggakan</span>
                      <div className="w-8 h-8 rounded-lg bg-slate-800 text-rose-400 flex items-center justify-center shrink-0">
                        <AlertCircle className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-lg sm:text-2xl font-bold text-rose-400 mt-3 font-mono tabular-nums">
                      {formatRupiah(totalTunggakan)}
                    </p>
                    <p className="mt-2 text-xs text-slate-400">
                      <span className="text-rose-400 font-medium">{belumLunasCount} Pelanggan</span> belum lunas
                    </p>
                  </div>
                </>
              ) : (
                /* Ringkasan Tugas Petugas / Pencatat (Pengganti Total Kas & Tunggakan) */
                <div className={`col-span-2 bg-slate-900 border rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3 ${
                  isPencatat ? 'border-teal-500/30' : 'border-amber-500/30'
                }`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wider ${
                        isPencatat
                          ? 'bg-teal-500/15 text-teal-400 border-teal-500/30'
                          : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      }`}>
                        {isPencatat ? 'Mode Pencatat' : 'Mode Petugas'}
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-white mt-1.5">
                        {isPencatat
                          ? 'Tugas Hari Ini: Catat Meteran Air'
                          : 'Tugas Hari Ini: Catat Meteran & Pembayaran'}
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        {totalPelanggan === 0
                          ? 'Memuat data pelanggan periode ini...'
                          : unrecordedMetersCount > 0
                          ? `${unrecordedMetersCount} pelanggan belum dicatat meternya`
                          : 'Semua meter pelanggan periode ini sudah tercatat'}
                        {!isPencatat && totalPelanggan > 0 && (
                          <>
                            <span className="mx-1.5 text-slate-600">·</span>
                            {belumLunasCount} warga memiliki tagihan berjalan
                          </>
                        )}
                      </p>
                    </div>
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isPencatat ? 'bg-teal-500/15 text-teal-400' : 'bg-amber-500/15 text-amber-400'
                    }`}>
                      <ClipboardList className="w-5 h-5" />
                    </div>
                  </div>
      
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenMeterModal()}
                      className="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Gauge className="w-3.5 h-3.5" />
                      <span>Mulai Input Meter</span>
                    </button>
                    {!isPencatat && (
                      <button
                        type="button"
                        onClick={() => onNavigate('pembayaran')}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Terima Pembayaran</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
  );
}
