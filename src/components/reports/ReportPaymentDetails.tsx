import { useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import type { PaymentTransaction } from '../../types';
import { formatRupiah, formatTanggal } from '../../utils/formatters';

export interface ReportPaymentDetailsProps {
  period: string;
  transactions: PaymentTransaction[];
  totalAmount: number;
  isAdmin: boolean;
}

export function ReportPaymentDetails({
  period,
  transactions,
  totalAmount,
  isAdmin
}: ReportPaymentDetailsProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        aria-expanded={isOpen}
        className={'w-full px-4 py-3 bg-slate-950/70 hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-2 text-left cursor-pointer ' +
          (isOpen ? 'border-b border-slate-800' : '')}
      >
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
            Rincian Transaksi Pembayaran Masuk — {period}
          </h3>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-mono tabular-nums font-bold text-emerald-400 whitespace-nowrap">
            {transactions.length} Transaksi{isAdmin ? ' (' + formatRupiah(totalAmount) + ')' : ''}
          </span>
          <ChevronDown
            className={'w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ' +
              (isOpen ? 'rotate-180' : '')}
          />
        </div>
      </button>
      {isOpen && (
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
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400 text-xs">
                    {'Belum ada transaksi pembayaran masuk tercatat pada periode ' + period + '.'}
                  </td>
                </tr>
              ) : (
                transactions.map(transaction => (
                  <tr key={transaction.noTransaksi} className="hover:bg-slate-700/20">
                    <td className="py-2.5 px-3 font-mono text-cyan-300">{transaction.noTransaksi}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{formatTanggal(transaction.tanggal)}</td>
                    <td className="py-2.5 px-3 font-semibold text-white">
                      {transaction.namaPelanggan}{' '}
                      <span className="text-slate-400 font-mono text-[11px]">({transaction.idPelanggan})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-400">
                      {formatRupiah(transaction.jumlahBayar)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-700 text-slate-200">
                        {transaction.metode}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {transaction.kasir} — {transaction.keterangan}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
