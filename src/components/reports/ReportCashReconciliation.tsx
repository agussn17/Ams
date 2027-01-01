import React from 'react';
import { ChevronDown, Scale } from 'lucide-react';
import type { PaymentTransaction } from '../../types';
import { formatTanggal, formatRupiah } from '../../utils/formatters';

interface ReportCashReconciliationProps {
  transactions: PaymentTransaction[];
  period: string;
  isOpen: boolean;
  isAdmin: boolean;
  totalAdjustment: number;
  totalCash: number;
  onToggle: () => void;
}

export const ReportCashReconciliation: React.FC<ReportCashReconciliationProps> = ({
  transactions,
  period,
  isOpen,
  isAdmin,
  totalAdjustment,
  totalCash,
  onToggle
}) => (
  <div className="bg-slate-900 border border-amber-500/40 rounded-xl overflow-hidden shadow-lg">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      className={`w-full px-4 py-3 bg-amber-950/30 hover:bg-amber-950/50 transition-colors flex items-center justify-between gap-2 text-left cursor-pointer ${
        isOpen ? 'border-b border-amber-500/30' : ''
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Scale className="w-4 h-4 text-amber-400 shrink-0" />
        <h3 className="text-xs font-bold uppercase tracking-wider text-amber-200 truncate">
          Penyesuaian Rekonsiliasi Kas — {period}
        </h3>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className={`text-xs font-mono tabular-nums font-bold whitespace-nowrap ${
          totalAdjustment > 0 ? 'text-emerald-400' : totalAdjustment < 0 ? 'text-rose-400' : 'text-slate-300'
        }`}>
          {transactions.length} Penyesuaian
          {isAdmin
            ? ` (${totalAdjustment > 0 ? '+' : totalAdjustment < 0 ? '-' : ''}${formatRupiah(Math.abs(totalAdjustment))})`
            : ''}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-amber-300 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </div>
    </button>
    {isOpen && (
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
              {transactions.map(t => {
                const amount = Number(t.jumlahBayar) || 0;
                return (
                  <tr key={t.noTransaksi} className="hover:bg-amber-500/5">
                    <td className="py-2.5 px-3 font-mono text-amber-300">{t.noTransaksi}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{formatTanggal(t.tanggal)}</td>
                    <td className={`py-2.5 px-3 text-right font-mono font-bold ${amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {amount > 0 ? `+${formatRupiah(amount)}` : amount < 0 ? `-${formatRupiah(Math.abs(amount))}` : formatRupiah(0)}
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
              <strong className={`font-mono ${totalAdjustment >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {totalAdjustment > 0
                  ? `+${formatRupiah(totalAdjustment)}`
                  : totalAdjustment < 0
                  ? `-${formatRupiah(Math.abs(totalAdjustment))}`
                  : formatRupiah(0)}
              </strong>
            </span>
            <span className="text-slate-200 font-semibold">
              Total Kas Bersih (Pembayaran + Penyesuaian):{' '}
              <strong className="font-mono text-emerald-400">{formatRupiah(totalCash)}</strong>
            </span>
          </div>
        )}
      </>
    )}
  </div>
);
