import React from 'react';
import { Edit3, History, Printer, Search, Send } from 'lucide-react';
import { PaymentTransaction, RevisionRequest, UserRole } from '../../types';
import { formatTanggal, formatRupiah, isRevisionLogMethod } from '../../utils/formatters';
import { getTxMonthKey, periodNameToKey } from '../../utils/periodReports';

interface PaymentHistoryTableProps {
  filteredHistory: PaymentTransaction[];
  displayPeriode: string;
  showAllPeriods: boolean;
  historySearch: string;
  totalPeriodPaid: number;
  userRole: UserRole;
  pendingTxMap: Map<string, RevisionRequest>;
  canSubmitRevisionRequest: boolean;
  onToggleAllPeriods: () => void;
  onHistorySearchChange: (value: string) => void;
  onSelectCustomer: (customerId: string) => void;
  onRequestRevision: (transaction: PaymentTransaction) => void;
  onPrintReceipt: (transaction: PaymentTransaction) => void;
  onSendWhatsApp: (transaction: PaymentTransaction) => void;
}

export const PaymentHistoryTable: React.FC<PaymentHistoryTableProps> = ({
  filteredHistory,
  displayPeriode,
  showAllPeriods,
  historySearch,
  totalPeriodPaid,
  userRole,
  pendingTxMap,
  canSubmitRevisionRequest,
  onToggleAllPeriods,
  onHistorySearchChange,
  onSelectCustomer,
  onRequestRevision,
  onPrintReceipt,
  onSendWhatsApp
}) => {
  return (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-base text-white flex items-center gap-2">
                      <History className="w-4 h-4 text-cyan-400" />
                      <span>Riwayat Pembayaran Masuk</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {filteredHistory.filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode)).length} transaksi aktif
                      {userRole === 'admin' && (
                        <>
                          <span className="mx-1.5 text-slate-600">·</span>
                          Total <span className="font-mono tabular-nums text-emerald-400 font-semibold">{formatRupiah(totalPeriodPaid)}</span>
                        </>
                      )}
                    </p>
                  </div>
    
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleAllPeriods()}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        showAllPeriods
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {showAllPeriods ? 'Semua Periode' : displayPeriode}
                    </button>
    
                    <div className="relative flex-1 sm:w-48">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Cari nama / ID..."
                        value={historySearch}
                        onChange={(e) => onHistorySearchChange(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
                      />
                    </div>
                  </div>
                </div>
    
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-200">
                    <thead className="bg-slate-950 font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="py-3 px-3">Waktu / No. TRX</th>
                        <th className="py-3 px-3">Pelanggan</th>
                        <th className="py-3 px-3 text-right">Bayar</th>
                        <th className="py-3 px-2 text-center">Metode</th>
                        <th className="py-3 px-2 text-center">Status</th>
                        <th className="py-3 px-3 text-center">Struk / WA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {filteredHistory.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                            Belum ada transaksi pembayaran pada {showAllPeriods ? 'riwayat' : `periode ${displayPeriode}`}.
                          </td>
                        </tr>
                      ) : (
                        filteredHistory.map((tx) => {
                          const isVoid = tx.isCancelled || tx.statusPembayaran === 'DIBATALKAN';
                          const isAdjustment = String(tx.metode || '').toUpperCase() === 'PENYESUAIAN';
                          const isRevLog = isRevisionLogMethod(tx.metode);
                          const txKey = getTxMonthKey(tx);
                          const activeKey = periodNameToKey(displayPeriode);
                          const isActivePeriod = Boolean(txKey && activeKey && txKey === activeKey);
                          const canRequestRevision =
                            userRole === 'petugas' &&
                            !isVoid &&
                            !isAdjustment &&
                            !isRevLog &&
                            isActivePeriod &&
                            canSubmitRevisionRequest;
                          const pendingTxReq = pendingTxMap.get(String(tx.noTransaksi || '').trim().toUpperCase());
                          const hasPendingRev = Boolean(pendingTxReq);
                          return (
                            <tr
                              key={tx.noTransaksi}
                              className={`hover:bg-slate-800/50 transition-colors ${isVoid ? 'opacity-50' : ''}`}
                            >
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <p className="font-mono tabular-nums text-[11px] text-slate-300">
                                  {formatTanggal(tx.tanggal)}
                                </p>
                                <p className="font-mono text-[10px] text-slate-500">{tx.noTransaksi}</p>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onSelectCustomer(tx.idPelanggan)}
                                  className="text-left hover:text-cyan-300 cursor-pointer"
                                >
                                  <span className="font-mono font-bold text-cyan-400 mr-1.5">
                                    {tx.idPelanggan}
                                  </span>
                                  <span className="font-medium text-white">{tx.namaPelanggan}</span>
                                </button>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-400 whitespace-nowrap">
                                {formatRupiah(tx.jumlahBayar)}
                              </td>
                              <td className="py-2.5 px-2 text-center text-[11px] text-slate-300 whitespace-nowrap">
                                {tx.metode}
                              </td>
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                <span
                                  className={`text-[11px] font-semibold ${
                                    isVoid
                                      ? 'text-rose-400 line-through'
                                      : tx.statusPembayaran === 'LUNAS'
                                      ? 'text-emerald-400'
                                      : 'text-amber-400'
                                  }`}
                                >
                                  {tx.statusPembayaran}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <div className="flex items-center justify-center gap-2 sm:gap-1.5">
                                  {canRequestRevision && (
                                    hasPendingRev ? (
                                      <span
                                        title={`Menunggu ACC (oleh ${pendingTxReq?.pemohonNama || '-'})`}
                                        className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-semibold"
                                      >
                                        Menunggu ACC
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onRequestRevision(tx);
                                        }}
                                        className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                        title="Ajukan Revisi ke Admin"
                                      >
                                        <Edit3 className="w-3 h-3" />
                                        <span className="hidden xl:inline">Ajukan Revisi</span>
                                      </button>
                                    )
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onPrintReceipt(tx)}
                                    className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 transition-colors cursor-pointer"
                                    title="Cetak Struk"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onSendWhatsApp(tx)}
                                    className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 transition-colors cursor-pointer"
                                    title="Kirim Kwitansi WA"
                                  >
                                    <Send className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
  );
};
