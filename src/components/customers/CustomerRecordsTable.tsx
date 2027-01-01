import React from 'react';
import { CreditCard, Edit2, Gauge, Send, Trash2 } from 'lucide-react';
import { Customer } from '../../types';
import { formatNumber, formatRupiah } from '../../utils/formatters';

interface CustomerRecordsTableProps {
  customers: Customer[];
  isAdmin: boolean;
  isPencatat: boolean;
  onOpenMeterModal: (customerId: string) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  onSendWhatsApp: (customer: Customer) => void;
  onEditCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customerId: string, customerName: string) => void;
}

export const CustomerRecordsTable: React.FC<CustomerRecordsTableProps> = ({
  customers,
  isAdmin,
  isPencatat,
  onOpenMeterModal,
  onSelectCustomerForPayment,
  onSendWhatsApp,
  onEditCustomer,
  onDeleteCustomer
}) => (
  <>
      {/* Table Container */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm text-slate-200">
            <thead className="bg-slate-950/70 text-[11px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-3 sm:px-4 w-20 whitespace-nowrap sticky left-0 z-20 bg-slate-950">ID</th>
                <th className="py-3.5 px-3 sm:px-4 min-w-[140px] whitespace-nowrap">Nama Pelanggan</th>
                <th className="py-3.5 px-3 sm:px-4 text-right whitespace-nowrap">Meter Awal</th>
                {!isPencatat && <th className="py-3.5 px-3 sm:px-4 text-right whitespace-nowrap">Tunggakan</th>}
                <th className="py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">Status</th>
                <th className="py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">Aksi Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-medium">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={isPencatat ? 5 : 6} className="py-12 text-center text-slate-400 text-xs">
                    Tidak ada data pelanggan yang cocok dengan pencarian.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-800/50 transition-colors group"
                  >
                    {/* ID */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 font-mono font-bold text-cyan-300 text-xs whitespace-nowrap sticky left-0 z-10 bg-slate-900">
                      {c.id}
                    </td>

                    {/* Nama Pelanggan */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-white font-semibold whitespace-nowrap">
                      {c.nama}
                    </td>

                    {/* Meter Awal */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {formatNumber(c.meterAwal)} <span className="text-[10px] text-slate-500">m³</span>
                    </td>

                    {/* Tunggakan */}
                    {!isPencatat && (
                      <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                        <span className={c.tunggakan > 0 ? 'text-rose-400' : 'text-slate-400'}>
                          {formatRupiah(c.tunggakan)}
                        </span>
                      </td>
                    )}

                    {/* Status */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                          c.status === 'LUNAS'
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-2 sm:gap-1.5">
                        {/* Input Meter Button */}
                        <button
                          onClick={() => onOpenMeterModal(c.id)}
                          title="Input Meter"
                          className="p-2 sm:p-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-400 transition-colors"
                        >
                          <Gauge className="w-3.5 h-3.5" />
                        </button>

                        {/* Bayar / Cicilan Button */}
                        {!isPencatat && (
                          <button
                            onClick={() => onSelectCustomerForPayment(c.id)}
                            title="Catat Pembayaran"
                            className="p-2 sm:p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 transition-colors"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* WhatsApp Tagihan */}
                        <button
                          onClick={() => onSendWhatsApp(c)}
                          title="Kirim Tagihan via WhatsApp"
                          className="p-2 sm:p-1.5 rounded-lg bg-green-500/15 hover:bg-green-500/25 text-green-400 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>

                        {isAdmin && (
                          <>
                            {/* Edit */}
                            <button
                              onClick={() => onEditCustomer(c)}
                              title="Edit Pelanggan"
                              className="p-2 sm:p-1.5 rounded-lg bg-slate-700/60 hover:bg-slate-700 text-slate-300 transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete */}
                            <button
                              onClick={() => onDeleteCustomer(c.id, c.nama)}
                              title="Hapus Pelanggan"
                              className="p-2 sm:p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

  </>
);
