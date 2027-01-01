import React from 'react';
import { Printer, Receipt, Send, X } from 'lucide-react';
import { PaymentTransaction } from '../../types';
import { formatTanggal, formatRupiah } from '../../utils/formatters';

interface PaymentReceiptPreviewProps {
  transaction: PaymentTransaction | null;
  businessName: string;
  displayPeriode: string;
  isQueued: boolean;
  onDismiss: () => void;
  onPrint: (transaction: PaymentTransaction) => void;
  onSendWhatsApp: (transaction: PaymentTransaction) => void;
}

export const PaymentReceiptPreview: React.FC<PaymentReceiptPreviewProps> = ({
  transaction,
  businessName,
  displayPeriode,
  isQueued,
  onDismiss,
  onPrint,
  onSendWhatsApp
}) => {
  if (!transaction) return null;

  return (
                <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-base text-white flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-emerald-400" />
                      <span>Struk Pembayaran Baru</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        onDismiss();
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                      title="Tutup Struk"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
    
                  <div
                    id="preview-receipt"
                    className="bg-slate-950 p-4 rounded-xl border border-slate-800 font-mono text-xs text-slate-200 space-y-2"
                  >
                    {isQueued && (
                      <div className="text-[10px] font-bold text-amber-300 bg-amber-500/15 border border-amber-500/40 px-2 py-1 rounded text-center">
                        STRUK SEMENTARA (OFFLINE — MENUNGGU SINKRONISASI)
                      </div>
                    )}
                    <div className="flex flex-wrap justify-between gap-2 pb-2 border-b border-dashed border-slate-800">
                      <div>
                        <p className="font-bold text-sm text-cyan-400">{businessName}</p>
                        <p className="text-[11px] text-slate-400">{transaction.noTransaksi}</p>
                      </div>
                      <div className="text-right text-[11px]">
                        <p className="text-slate-300">{formatTanggal(transaction.tanggal)}</p>
                        <p className="text-slate-400">Periode {displayPeriode}</p>
                      </div>
                    </div>
    
                    <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                      <div>
                        <span className="text-slate-400 block">Pelanggan</span>
                        <span className="font-bold text-white">
                          {transaction.idPelanggan} · {transaction.namaPelanggan}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">Bayar ({transaction.metode})</span>
                        <span className="font-bold text-emerald-400">
                          {formatRupiah(transaction.jumlahBayar)}
                        </span>
                      </div>
                    </div>
    
                    <div className="flex justify-between items-center border-t border-dashed border-slate-800 pt-2 text-[11px]">
                      <span className="text-slate-400">
                        Sisa Tunggakan: <strong className="text-rose-400">{formatRupiah(transaction.sisaTunggakan)}</strong>
                      </span>
                      <span className={`font-bold ${transaction.statusPembayaran === 'LUNAS' ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {transaction.statusPembayaran}
                      </span>
                    </div>
                  </div>
    
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onPrint(transaction)}
                      className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Cetak Struk</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSendWhatsApp(transaction)}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span>Kirim WhatsApp</span>
                    </button>
                  </div>
                </div>
  );
};
