import React from 'react';
import { CheckCircle2, Search, User, X } from 'lucide-react';
import { Customer, MeterRecord } from '../../types';
import { formatNumber, formatRupiah } from '../../utils/formatters';

interface PaymentEntryFormProps {
  activeCustomer?: Customer;
  displayPeriode: string;
  filteredCustomers: Customer[];
  meterMap: Map<string, MeterRecord>;
  selectedId: string;
  customerSearch: string;
  pemakaian: number;
  activeTarif: number;
  biayaAir: number;
  tunggakanLalu: number;
  totalTagihan: number;
  sudahTerbayar: number;
  sisaBelumDibayar: number;
  inputBayar: string;
  sisaTunggakan: number;
  statusPembayaran: 'LUNAS' | 'CICILAN';
  kembalian: number;
  metode: 'Tunai' | 'Transfer';
  kasir: string;
  keterangan: string;
  numBayar: number;
  isBayarOverMax: boolean;
  isSubmittingPayment: boolean;
  onSubmitPayment: (event: React.FormEvent<HTMLFormElement>) => void;
  onCustomerSearchChange: (value: string) => void;
  onSelectCustomer: (customerId: string) => void;
  onInputBayarChange: (value: string) => void;
  onMetodeChange: (value: 'Tunai' | 'Transfer') => void;
  onKasirChange: (value: string) => void;
  onKeteranganChange: (value: string) => void;
}

export const PaymentEntryForm: React.FC<PaymentEntryFormProps> = ({
  activeCustomer,
  displayPeriode,
  filteredCustomers,
  meterMap,
  selectedId,
  customerSearch,
  pemakaian,
  activeTarif,
  biayaAir,
  tunggakanLalu,
  totalTagihan,
  sudahTerbayar,
  sisaBelumDibayar,
  inputBayar,
  sisaTunggakan,
  statusPembayaran,
  kembalian,
  metode,
  kasir,
  keterangan,
  numBayar,
  isBayarOverMax,
  isSubmittingPayment,
  onSubmitPayment,
  onCustomerSearchChange,
  onSelectCustomer,
  onInputBayarChange,
  onMetodeChange,
  onKasirChange,
  onKeteranganChange
}) => {
  return (
            <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
              <div className="border-b border-slate-800 pb-3">
                <h3 className="font-semibold text-base text-white">Form Pembayaran Pelanggan</h3>
              </div>
    
              <form onSubmit={onSubmitPayment} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Pilih Pelanggan</span>
                  </label>
                  <div className="relative mb-2">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Cari cepat ID atau nama pelanggan..."
                      value={customerSearch}
                      onChange={(e) => onCustomerSearchChange(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
                    />
                    {customerSearch && (
                      <button
                        type="button"
                        onClick={() => onCustomerSearchChange('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Hapus pencarian pelanggan"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedId}
                    onChange={(e) => onSelectCustomer(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-sm text-white font-medium outline-none"
                  >
                    {filteredCustomers.length === 0 ? (
                      <option value="">Pelanggan tidak ditemukan</option>
                    ) : (
                      filteredCustomers.map((c) => {
                        const mRec = meterMap.get(String(c.id || '').trim().toUpperCase());
                        const sisa = mRec !== undefined ? Math.max(0, Number(mRec.sisaTagihan) || 0) : Math.max(0, Number(c.tunggakan) || 0);
                        return (
                          <option key={c.id} value={c.id}>
                            {c.id} - {c.nama} ({sisa > 0 ? `Tagihan ${formatRupiah(sisa)}` : 'LUNAS'})
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
    
                {activeCustomer && (
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">Pelanggan</span>
                      <span className="font-semibold text-white font-mono">
                        {activeCustomer.id} · {activeCustomer.nama}
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-between items-baseline gap-x-3 gap-y-0.5">
                      <span className="text-slate-400">Pemakaian ({displayPeriode})</span>
                      <span className="font-mono tabular-nums text-slate-300 text-right">
                        {formatNumber(pemakaian)} m³ × {formatRupiah(activeTarif)} = <strong className="text-white">{formatRupiah(biayaAir)}</strong>
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">Tunggakan Lalu</span>
                      <span className="font-mono tabular-nums text-rose-400 font-semibold">
                        {formatRupiah(tunggakanLalu)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center border-t border-slate-800 pt-2">
                      <span className="text-slate-300">Total Tagihan Periode Ini</span>
                      <span className="font-mono tabular-nums text-white font-semibold">
                        {formatRupiah(totalTagihan)}
                      </span>
                    </div>
                    {sudahTerbayar > 0 && (
                      <div className="flex justify-between items-center text-emerald-400">
                        <span>Sudah Terbayar</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {formatRupiah(sudahTerbayar)}
                        </span>
                      </div>
                    )}
                    <div className="border-t border-slate-800 pt-2 flex justify-between items-center">
                      <span className="text-sm font-semibold text-white">Sisa Tagihan</span>
                      <span className={`text-lg font-bold font-mono tabular-nums ${sisaBelumDibayar <= 0 ? 'text-emerald-400' : 'text-cyan-400'}`}>
                        {formatRupiah(sisaBelumDibayar)}
                      </span>
                    </div>
    
                    {sisaBelumDibayar <= 0 && (
                      <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Tagihan pelanggan ini sudah <strong>LUNAS</strong>.</span>
                      </div>
                    )}
                  </div>
                )}
    
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nominal Pembayaran *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-base">
                      Rp
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="1"
                      disabled={sisaBelumDibayar <= 0}
                      value={inputBayar}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                        if (e.target.value !== cleaned) e.target.value = cleaned;
                        onInputBayarChange(cleaned);
                      }}
                      placeholder="0"
                      className="w-full bg-slate-950 border-2 border-emerald-500/50 focus:border-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl pl-12 pr-4 py-2.5 text-xl font-bold text-emerald-400 font-mono tabular-nums outline-none text-right"
                      required
                    />
                  </div>
                </div>
    
                <div>
                  <span className="text-[11px] text-slate-400 block mb-1.5">Pilihan Nominal Cepat</span>
                  <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={sisaBelumDibayar <= 0}
                      onClick={() => onInputBayarChange(String(sisaBelumDibayar))}
                      className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold py-1.5 px-2 rounded-lg truncate border border-slate-700 cursor-pointer"
                    >
                      Uang Pas
                    </button>
                    {biayaAir > 0 && biayaAir !== sisaBelumDibayar && sisaBelumDibayar > 0 && (
                      <button
                        type="button"
                        disabled={sisaBelumDibayar <= 0}
                        onClick={() => onInputBayarChange(String(biayaAir))}
                        className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-cyan-300 text-xs font-semibold py-1.5 px-2 rounded-lg truncate border border-slate-700 cursor-pointer"
                      >
                        Bln Ini Saja
                      </button>
                    )}
                    {[50000, 100000, 200000, 500000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        disabled={sisaBelumDibayar <= 0}
                        onClick={() => onInputBayarChange(String(amt))}
                        className="bg-slate-950 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-slate-300 text-xs font-mono py-1.5 px-2 rounded-lg border border-slate-800 truncate cursor-pointer"
                      >
                        {formatNumber(amt / 1000)}k
                      </button>
                    ))}
                  </div>
                </div>
    
                <div className="grid grid-cols-2 gap-3 p-3.5 bg-slate-950 rounded-xl border border-slate-800">
                  <div>
                    <span className="text-[11px] text-slate-400 block">Sisa Tunggakan</span>
                    <span className={`text-base font-bold font-mono tabular-nums ${sisaTunggakan > 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                      {formatRupiah(sisaTunggakan)}
                    </span>
                    <span className="text-[11px] block text-slate-500 mt-0.5">
                      Status: <strong className={statusPembayaran === 'LUNAS' ? 'text-emerald-400' : 'text-amber-400'}>{statusPembayaran}</strong>
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] text-slate-400 block">Kembalian</span>
                    <span className="text-base font-bold font-mono tabular-nums text-emerald-400">
                      {formatRupiah(kembalian)}
                    </span>
                    <span className="text-[11px] block text-slate-500 mt-0.5">
                      {kembalian > 0 ? 'Kembalikan ke pelanggan' : 'Pas'}
                    </span>
                  </div>
                </div>
    
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Metode</label>
                    <select
                      value={metode}
                      onChange={(e) => onMetodeChange(e.target.value as 'Tunai' | 'Transfer')}
                      className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
                    >
                      <option value="Tunai">Tunai</option>
                      <option value="Transfer">Transfer Bank / QRIS</option>
                    </select>
                  </div>
    
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Petugas / Kasir</label>
                    <input
                      type="text"
                      value={kasir}
                      onChange={(e) => onKasirChange(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>
                </div>
    
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Keterangan</label>
                  <input
                    type="text"
                    value={keterangan}
                    onChange={(e) => onKeteranganChange(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
    
                <button
                  type="submit"
                  disabled={sisaBelumDibayar <= 0 || numBayar <= 0 || isBayarOverMax || isSubmittingPayment}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors text-sm cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmittingPayment ? 'Menyimpan Pembayaran...' : 'Simpan Pembayaran'}</span>
                </button>
              </form>
            </div>
  );
};
