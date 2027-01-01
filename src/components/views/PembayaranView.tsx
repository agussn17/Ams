import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CreditCard,
  Search,
  CheckCircle2,
  Printer,
  Send,
  Receipt,
  User,
  History,
  X,
  ArrowRight,
  Edit3
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, RevisionRequest, SystemSettings, UserRole } from '../../types';
import {
  formatPeriode,
  formatTanggal,
  formatRupiah,
  formatNumber,
  generateWhatsAppMessage,
  isRevisionLogMethod,
  resolveMeterTarif,
  safeOpenWhatsApp
} from '../../utils/formatters';
import { filterTransactionsByPeriod, getTxMonthKey, periodNameToKey } from '../../utils/periodReports';
import { loadOfflineQueue, OFFLINE_QUEUE_CHANGED_EVENT } from '../../utils/offlineSync';
import { PaymentRevisionModal } from '../modals/PaymentRevisionModal';

interface PembayaranViewProps {
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions?: PaymentTransaction[];
  revisionRequests?: RevisionRequest[];
  onSubmitRevisionRequest?: (payload: {
    tipe: 'REVISI_BAYAR' | 'BATAL_BAYAR';
    targetId: string;
    namaPelanggan: string;
    dataLama: Record<string, unknown>;
    dataBaru: Record<string, unknown>;
    alasan: string;
  }) => void;
  settings: SystemSettings;
  onProcessPayment: (transaction: PaymentTransaction) => void;
  lastConfirmedPayment?: PaymentTransaction | null;
  onClearLastConfirmedPayment?: () => void;
  isSubmittingPayment?: boolean;
  selectedCustomerId?: string;
  onPrintReceipt: (transaction: PaymentTransaction) => void;
  onNavigateToHistory?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
  currentUserName?: string;
}

export const MAX_PAYMENT_INPUT = 999_999_999;

export function validatePaymentAmount(
  rawAmount: string | number,
  sisaBelumDibayar: number
): { ok: true; value: number } | { ok: false; message: string; title: string } {
  if (!Number.isFinite(sisaBelumDibayar) || sisaBelumDibayar <= 0) {
    return {
      ok: false,
      title: 'Tidak Ada Tagihan',
      message: 'Pelanggan ini tidak memiliki tagihan yang harus dibayar.'
    };
  }
  const value = typeof rawAmount === 'number'
    ? rawAmount
    : (String(rawAmount ?? '').trim() === '' ? NaN : Number(rawAmount));
  if (!Number.isFinite(value) || value <= 0) {
    return {
      ok: false,
      title: 'Nominal Pembayaran',
      message: 'Jumlah pembayaran harus lebih besar dari Rp 0!'
    };
  }
  if (value > MAX_PAYMENT_INPUT) {
    return {
      ok: false,
      title: 'Nominal Terlalu Besar',
      message: `Jumlah pembayaran maksimal ${formatRupiah(MAX_PAYMENT_INPUT)}.`
    };
  }
  return { ok: true, value };
}

const normalizeKey = (value?: string) => String(value || '').trim().toUpperCase();

export const PembayaranView: React.FC<PembayaranViewProps> = ({
  customers,
  meterRecords,
  transactions = [],
  revisionRequests = [],
  onSubmitRevisionRequest,
  settings,
  onProcessPayment,
  lastConfirmedPayment = null,
  onClearLastConfirmedPayment,
  isSubmittingPayment = false,
  selectedCustomerId: initialId,
  onPrintReceipt,
  onNavigateToHistory,
  onShowToast,
  userRole = 'admin',
  currentUserName
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    initialId || (customers.length > 0 ? customers[0].id : '')
  );
  const [customerSearch, setCustomerSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [showAllPeriods, setShowAllPeriods] = useState(false);
  const [revisionTx, setRevisionTx] = useState<PaymentTransaction | null>(null);
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const pendingTxMap = useMemo(() => {
    const map = new Map<string, RevisionRequest>();
    revisionRequests
      .filter(r => r.status === 'PENDING' && (r.tipe === 'REVISI_BAYAR' || r.tipe === 'BATAL_BAYAR'))
      .forEach(r => {
        const key = String(r.targetId || '').trim().toUpperCase();
        if (key && !map.has(key)) map.set(key, r);
      });
    return map;
  }, [revisionRequests]);

  useEffect(() => {
    if (initialId) {
      setSelectedId(initialId);
    }
  }, [initialId]);

  useEffect(() => {
    if (customers.length === 0) {
      if (selectedId !== '') setSelectedId('');
      return;
    }
    if (!customers.some(c => c.id === selectedId)) {
      setSelectedId(customers[0]?.id || '');
    }
  }, [customers, selectedId]);

  const meterMap = useMemo(() => {
    const map = new Map<string, MeterRecord>();
    meterRecords.forEach(m => {
      map.set(String(m.id || '').trim().toUpperCase(), m);
    });
    return map;
  }, [meterRecords]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      c => c.id.toLowerCase().includes(q) || c.nama.toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  useEffect(() => {
    if (customerSearch.trim() && filteredCustomers.length > 0 && !filteredCustomers.some(c => c.id === selectedId)) {
      setSelectedId(filteredCustomers[0].id);
    }
  }, [customerSearch, filteredCustomers, selectedId]);

  const selectedKey = normalizeKey(selectedId);
  const activeCustomer = customers.find(c => normalizeKey(c.id) === selectedKey);
  const activeMeter = meterMap.get(selectedKey);
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const pemakaian = activeMeter ? activeMeter.pemakaian : 0;
  const activeTarif = resolveMeterTarif(activeMeter, settings.tarifDefault);
  const biayaAir = activeMeter ? activeMeter.biayaAir : 0;
  const tunggakanLalu = activeMeter ? activeMeter.tunggakanLalu : (activeCustomer ? activeCustomer.tunggakan : 0);
  const totalTagihan = activeMeter ? activeMeter.totalTagihan : tunggakanLalu;
  const sudahTerbayar = activeMeter ? (activeMeter.terbayar || 0) : 0;
  const sisaBelumDibayar = activeMeter ? activeMeter.sisaTagihan : (activeCustomer ? activeCustomer.tunggakan : 0);

  const [inputBayar, setInputBayar] = useState<string>(String(sisaBelumDibayar));
  const [metode, setMetode] = useState<'Tunai' | 'Transfer'>('Tunai');
  const [kasir, setKasir] = useState(currentUserName || 'Admin Air');
  const [keterangan, setKeterangan] = useState('Pembayaran Air');
  const [lastTransaction, setLastTransaction] = useState<PaymentTransaction | null>(null);
  const [queueVersion, setQueueVersion] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const prevSelectedIdRef = useRef<string>(selectedId);

  useEffect(() => {
    const bumpQueue = () => setQueueVersion(v => v + 1);
    const handleOnline = () => { setIsOnline(true); bumpQueue(); };
    const handleOffline = () => { setIsOnline(false); bumpQueue(); };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, bumpQueue);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, bumpQueue);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const queuedTxIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of loadOfflineQueue()) {
      const noTx = item.payload?.noTransaksi;
      if (typeof noTx === 'string' && noTx.trim()) {
        ids.add(noTx.trim());
      }
    }
    return ids;
  }, [queueVersion]);

  useEffect(() => {
    if (currentUserName) {
      setKasir(currentUserName);
    }
  }, [currentUserName]);

  useEffect(() => {
    setInputBayar(String(sisaBelumDibayar));
  }, [selectedId, sisaBelumDibayar]);

  useEffect(() => {
    if (prevSelectedIdRef.current !== selectedId) {
      prevSelectedIdRef.current = selectedId;
      setLastTransaction(null);
      onClearLastConfirmedPayment?.();
    }
  }, [selectedId, onClearLastConfirmedPayment]);

  useEffect(() => {
    if (!lastConfirmedPayment) {
      setLastTransaction(null);
      return;
    }
    if (normalizeKey(lastConfirmedPayment.idPelanggan) === selectedKey) {
      setLastTransaction(lastConfirmedPayment);
    }
  }, [lastConfirmedPayment, selectedKey]);

  useEffect(() => {
    if (!lastTransaction) return;
    const lastTxKey = normalizeKey(lastTransaction.noTransaksi);
    const stillExists = transactions.some(t => normalizeKey(t.noTransaksi) === lastTxKey && !t.isCancelled);
    if (!stillExists) {
      setLastTransaction(null);
      onClearLastConfirmedPayment?.();
    }
  }, [transactions, lastTransaction, onClearLastConfirmedPayment]);

  const parsedBayar = inputBayar.trim() === '' ? NaN : Number(inputBayar);
  const numBayar = Number.isFinite(parsedBayar) ? parsedBayar : 0;
  const isBayarOverMax = Number.isFinite(parsedBayar) && parsedBayar > MAX_PAYMENT_INPUT;
  const kembalian = Math.max(0, numBayar - sisaBelumDibayar);
  const sisaTunggakan = Math.max(0, sisaBelumDibayar - numBayar);
  const statusPembayaran = sisaTunggakan <= 0 ? 'LUNAS' : 'CICILAN';

  const handleSubmitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer || isSubmittingPayment) return;
    const check = validatePaymentAmount(inputBayar, sisaBelumDibayar);
    if (!check.ok) {
      if (onShowToast) {
        onShowToast(check.message, 'warning', check.title);
      }
      return;
    }

    const now = new Date();
    const dateStr = formatTanggal(now);
    const requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
    const trxId = `TRX-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}-${requestId}`;

    const diterapkan = Math.min(numBayar, sisaBelumDibayar);

    const newTx: PaymentTransaction = {
      noTransaksi: trxId,
      tanggal: dateStr,
      idPelanggan: activeCustomer.id,
      namaPelanggan: activeCustomer.nama,
      totalTagihan: totalTagihan > 0 ? totalTagihan : sisaBelumDibayar,
      jumlahBayar: diterapkan,
      sisaTunggakan: sisaTunggakan,
      statusPembayaran: statusPembayaran,
      keterangan: (keterangan || `Pembayaran ${statusPembayaran}`).trim(),
      metode: metode,
      kasir: kasir || 'Admin Air',
      isOfflineCreated: typeof navigator !== 'undefined' && !navigator.onLine,
      ...(numBayar > diterapkan ? { uangDiterima: numBayar } : {})
    };

    onProcessPayment(newTx);
  };

  const handleSendWA = (tx: PaymentTransaction) => {
    const custMeter = meterMap.get(normalizeKey(tx.idPelanggan));
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: tx.namaPelanggan,
      idPelanggan: tx.idPelanggan,
      periode: displayPeriode,
      meterLalu: custMeter?.meterLalu || 0,
      meterKini: custMeter?.meterKini || 0,
      pemakaian: custMeter?.pemakaian || 0,
      tarif: resolveMeterTarif(custMeter, settings.tarifDefault),
      biayaAir: custMeter?.biayaAir || 0,
      tunggakanLalu: custMeter?.tunggakanLalu || 0,
      totalTagihan: tx.totalTagihan,
      jumlahBayar: tx.jumlahBayar,
      sisaTunggakan: tx.sisaTunggakan,
      noTransaksi: tx.noTransaksi,
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk
    });
    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Kwitansi pembayaran untuk ${tx.namaPelanggan} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  const filteredHistory = useMemo(() => {
    const base = showAllPeriods
      ? transactions
      : filterTransactionsByPeriod(transactions, displayPeriode);

    return base.filter(t => {
      if (!historySearch.trim()) return true;
      const q = historySearch.toLowerCase();
      return (
        t.noTransaksi.toLowerCase().includes(q) ||
        t.idPelanggan.toLowerCase().includes(q) ||
        t.namaPelanggan.toLowerCase().includes(q)
      );
    });
  }, [transactions, displayPeriode, showAllPeriods, historySearch]);

  const totalPeriodPaid = useMemo(() => {
    return filteredHistory
      .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode))
      .reduce((sum, t) => sum + (t.jumlahBayar || 0), 0);
  }, [filteredHistory]);
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-emerald-400" />
            <span>Pembayaran & Cicilan</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Penerimaan pembayaran tagihan air, cetak struk thermal, dan kirim kwitansi WhatsApp.
          </p>
        </div>

        {userRole === 'admin' && onNavigateToHistory && (
          <button
            type="button"
            onClick={onNavigateToHistory}
            className="self-start sm:self-auto flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5 text-cyan-400" />
            <span>Kelola & Revisi Transaksi</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* 2-Column Layout on Desktop: Form Left, Receipt & History Table Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Kiri: Form Input Pembayaran */}
        <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="border-b border-slate-800 pb-3">
            <h3 className="font-semibold text-base text-white">Form Pembayaran Pelanggan</h3>
          </div>

          <form onSubmit={handleSubmitPayment} className="space-y-4">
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
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
                {customerSearch && (
                  <button
                    type="button"
                    onClick={() => setCustomerSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Hapus pencarian pelanggan"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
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
                    setInputBayar(cleaned);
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
                  onClick={() => setInputBayar(String(sisaBelumDibayar))}
                  className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold py-1.5 px-2 rounded-lg truncate border border-slate-700 cursor-pointer"
                >
                  Uang Pas
                </button>
                {biayaAir > 0 && biayaAir !== sisaBelumDibayar && sisaBelumDibayar > 0 && (
                  <button
                    type="button"
                    disabled={sisaBelumDibayar <= 0}
                    onClick={() => setInputBayar(String(biayaAir))}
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
                    onClick={() => setInputBayar(String(amt))}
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
                  onChange={(e) => setMetode(e.target.value as 'Tunai' | 'Transfer')}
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
                  onChange={(e) => setKasir(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Keterangan</label>
              <input
                type="text"
                value={keterangan}
                onChange={(e) => setKeterangan(e.target.value)}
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

        {/* Kanan: Preview Struk Terbaru (saat baru bayar) + Tabel Riwayat Pembayaran */}
        <div className="lg:col-span-7 space-y-5">
          {lastTransaction && (
            <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-base text-white flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-emerald-400" />
                  <span>Struk Pembayaran Baru</span>
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setLastTransaction(null);
                    onClearLastConfirmedPayment?.();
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
                {(queuedTxIds.has(String(lastTransaction.noTransaksi || '').trim()) ||
                  (Boolean(lastTransaction.isOfflineCreated) && !isOnline)) && (
                  <div className="text-[10px] font-bold text-amber-300 bg-amber-500/15 border border-amber-500/40 px-2 py-1 rounded text-center">
                    STRUK SEMENTARA (OFFLINE — MENUNGGU SINKRONISASI)
                  </div>
                )}
                <div className="flex flex-wrap justify-between gap-2 pb-2 border-b border-dashed border-slate-800">
                  <div>
                    <p className="font-bold text-sm text-cyan-400">{settings.namaUsaha}</p>
                    <p className="text-[11px] text-slate-400">{lastTransaction.noTransaksi}</p>
                  </div>
                  <div className="text-right text-[11px]">
                    <p className="text-slate-300">{formatTanggal(lastTransaction.tanggal)}</p>
                    <p className="text-slate-400">Periode {displayPeriode}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                  <div>
                    <span className="text-slate-400 block">Pelanggan</span>
                    <span className="font-bold text-white">
                      {lastTransaction.idPelanggan} · {lastTransaction.namaPelanggan}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block">Bayar ({lastTransaction.metode})</span>
                    <span className="font-bold text-emerald-400">
                      {formatRupiah(lastTransaction.jumlahBayar)}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between items-center border-t border-dashed border-slate-800 pt-2 text-[11px]">
                  <span className="text-slate-400">
                    Sisa Tunggakan: <strong className="text-rose-400">{formatRupiah(lastTransaction.sisaTunggakan)}</strong>
                  </span>
                  <span className={`font-bold ${lastTransaction.statusPembayaran === 'LUNAS' ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {lastTransaction.statusPembayaran}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onPrintReceipt(lastTransaction)}
                  className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Struk</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSendWA(lastTransaction)}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Kirim WhatsApp</span>
                </button>
              </div>
            </div>
          )}
          {/* Tabel Riwayat Pembayaran Masuk */}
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
                  onClick={() => setShowAllPeriods(prev => !prev)}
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
                    onChange={(e) => setHistorySearch(e.target.value)}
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
                        Boolean(onSubmitRevisionRequest);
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
                              onClick={() => setSelectedId(tx.idPelanggan)}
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
                                      setRevisionTx(tx);
                                      setIsRevisionModalOpen(true);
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
                                onClick={() => handleSendWA(tx)}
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
        </div>
      </div>

      {/* Modal Pengajuan Revisi Pembayaran (Non-Admin Request Mode) */}
      <PaymentRevisionModal
        isOpen={isRevisionModalOpen}
        onClose={() => {
          setIsRevisionModalOpen(false);
          setRevisionTx(null);
        }}
        transaction={revisionTx}
        customerBalance={
          revisionTx
            ? (meterMap.get(normalizeKey(revisionTx.idPelanggan))?.sisaTagihan ??
              customers.find(c => normalizeKey(c.id) === normalizeKey(revisionTx.idPelanggan))?.tunggakan)
            : undefined
        }
        settings={settings}
        onSaveRevision={() => {}}
        onCancelTransaction={() => {}}
        onSubmitRevisionRequest={onSubmitRevisionRequest}
        userRole={userRole}
      />
    </div>
  );
};
