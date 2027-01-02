import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Receipt
} from 'lucide-react';
import { formatRupiah } from '../../utils/formatters';
import type { TabKey } from '../Navigation';

export interface DashboardCollectionPanelProps {
  isOpen: boolean;
  onToggle: () => void;
  lunasPercentage: number;
  lunasCount: number;
  belumLunasCount: number;
  totalTagihanBerjalan: number;
  totalKasMasuk: number;
  displayPeriode: string;
  totalTunggakan: number;
  onNavigate: (tab: TabKey) => void;
}

export const DashboardCollectionPanel: React.FC<DashboardCollectionPanelProps> = ({
  isOpen,
  onToggle,
  lunasPercentage,
  lunasCount,
  belumLunasCount,
  totalTagihanBerjalan,
  totalKasMasuk,
  displayPeriode,
  totalTunggakan,
  onNavigate
}) => (
  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
          <Receipt className="w-4 h-4" />
        </div>
        <h3 className="font-semibold text-base text-white truncate">
          Pelunasan
        </h3>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-sm font-mono tabular-nums font-bold text-cyan-400">
          {lunasPercentage}%
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
        />
      </div>
    </button>

    {isOpen && (
      <div className="px-5 pb-5 pt-4 border-t border-slate-800 space-y-4">
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-cyan-500 to-emerald-500 h-full rounded-full transition-all duration-500"
                style={{ width: `${lunasPercentage}%` }}
              />
            </div>
            <div className="flex justify-between text-xs text-slate-400">
              <span className="flex items-center gap-1 text-emerald-400 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {lunasCount} Lunas
              </span>
              <span className="flex items-center gap-1 text-rose-400 font-medium">
                <Clock className="w-3.5 h-3.5" />
                {belumLunasCount} Belum Lunas
              </span>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-2.5 text-xs">
            <div className="flex justify-between text-slate-300">
              <span>Total Tagihan Berjalan</span>
              <span className="font-mono tabular-nums font-semibold text-white">
                {formatRupiah(totalTagihanBerjalan)}
              </span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Kas Diterima ({displayPeriode})</span>
              <span className="font-mono tabular-nums font-semibold text-emerald-400">
                {formatRupiah(totalKasMasuk)}
              </span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Sisa Piutang</span>
              <span className="font-mono tabular-nums font-semibold text-rose-400">
                {formatRupiah(totalTunggakan)}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('laporan')}
          className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <span>Buka Laporan Lengkap</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    )}
  </div>
);
