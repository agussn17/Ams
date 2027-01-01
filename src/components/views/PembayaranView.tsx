import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CreditCard,
  Printer,
  Send,
  Receipt,
  History,
  ArrowRight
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
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { loadOfflineQueue, OFFLINE_QUEUE_CHANGED_EVENT } from '../../utils/offlineSync';
import { PaymentRevisionModal } from '../modals/PaymentRevisionModal';
import { PaymentHistoryTable } from '../payments/PaymentHistoryTable';
import { PaymentEntryForm } from '../payments/PaymentEntryForm';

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

import { MAX_PAYMENT_INPUT, validatePaymentAmount, normalizeKey } from '../../utils/paymentValidation';
export { MAX_PAYMENT_INPUT, validatePaymentAmount } from '../../utils/paymentValidation';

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
        <PaymentEntryForm
          activeCustomer={activeCustomer}
          displayPeriode={displayPeriode}
          filteredCustomers={filteredCustomers}
          meterMap={meterMap}
          selectedId={selectedId}
          customerSearch={customerSearch}
          pemakaian={pemakaian}
          activeTarif={activeTarif}
          biayaAir={biayaAir}
          tunggakanLalu={tunggakanLalu}
          totalTagihan={totalTagihan}
          sudahTerbayar={sudahTerbayar}
          sisaBelumDibayar={sisaBelumDibayar}
          inputBayar={inputBayar}
          sisaTunggakan={sisaTunggakan}
          statusPembayaran={statusPembayaran}
          kembalian={kembalian}
          metode={metode}
          kasir={kasir}
          keterangan={keterangan}
          numBayar={numBayar}
          isBayarOverMax={isBayarOverMax}
          isSubmittingPayment={isSubmittingPayment}
          onSubmitPayment={handleSubmitPayment}
          onCustomerSearchChange={setCustomerSearch}
          onSelectCustomer={setSelectedId}
          onInputBayarChange={setInputBayar}
          onMetodeChange={setMetode}
          onKasirChange={setKasir}
          onKeteranganChange={setKeterangan}
        />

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
          <PaymentHistoryTable
            filteredHistory={filteredHistory}
            displayPeriode={displayPeriode}
            showAllPeriods={showAllPeriods}
            historySearch={historySearch}
            totalPeriodPaid={totalPeriodPaid}
            userRole={userRole}
            pendingTxMap={pendingTxMap}
            canSubmitRevisionRequest={Boolean(onSubmitRevisionRequest)}
            onToggleAllPeriods={() => setShowAllPeriods(prev => !prev)}
            onHistorySearchChange={setHistorySearch}
            onSelectCustomer={setSelectedId}
            onRequestRevision={(tx) => {
              setRevisionTx(tx);
              setIsRevisionModalOpen(true);
            }}
            onPrintReceipt={onPrintReceipt}
            onSendWhatsApp={handleSendWA}
          />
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
