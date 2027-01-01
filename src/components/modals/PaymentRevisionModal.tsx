import React, { useState, useEffect } from 'react';
import {
  X,
  AlertTriangle,
  History,
  Save,
  Ban,
  Receipt
} from 'lucide-react';
import { PaymentTransaction, SystemSettings, UserRole } from '../../types';
import { formatRupiah, formatNumber, formatPeriode } from '../../utils/formatters';
import { getTxMonthKey, periodNameToKey } from '../../utils/periodReports';
import { useModalDialog } from '../../hooks/useModalDialog';

interface PaymentRevisionModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: PaymentTransaction | null;
  customerBalance?: number;
  settings: SystemSettings;
  onSaveRevision: (
    noTransaksi: string,
    newJumlahBayar: number,
    newMetode: string,
    newKasir: string,
    newKeterangan: string,
    reason: string,
    allowClosedPeriod?: boolean
  ) => void;
  onCancelTransaction: (noTransaksi: string, reason: string, allowClosedPeriod?: boolean) => void;
  onSubmitRevisionRequest?: (payload: {
    tipe: 'REVISI_BAYAR' | 'BATAL_BAYAR';
    targetId: string;
    namaPelanggan: string;
    dataLama: Record<string, unknown>;
    dataBaru: Record<string, unknown>;
    alasan: string;
  }) => void;
  userRole?: UserRole;
}

const COMMON_PAYMENT_REASONS = [
  'Salah ketik nominal bayar',
  'Salah pilih metode (Tunai/Transfer)',
  'Koreksi uang kembalian',
  'Input dobel / ganda',
  'Permintaan koreksi pelanggan',
  'Koreksi kasir'
];

export const PaymentRevisionModal: React.FC<PaymentRevisionModalProps> = ({
  isOpen,
  onClose,
  transaction,
  customerBalance,
  settings,
  onSaveRevision,
  onCancelTransaction,
  onSubmitRevisionRequest,
  userRole = 'admin'
}) => {
  const isRequestMode = userRole !== 'admin';
  const [jumlahBayar, setJumlahBayar] = useState<string>(
    transaction?.jumlahBayar && transaction.jumlahBayar > 0 ? String(transaction.jumlahBayar) : ''
  );
  const [metode, setMetode] = useState<string>(transaction?.metode ?? 'Tunai');
  const [kasir, setKasir] = useState<string>(transaction?.kasir ?? 'Admin Air');
  const [keterangan, setKeterangan] = useState<string>(transaction?.keterangan ?? '');
  const [reason, setReason] = useState<string>('Salah ketik nominal bayar');
  const [customReason, setCustomReason] = useState<string>('');

  // Cancel / Void state
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [allowClosedPeriod, setAllowClosedPeriod] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && transaction) {
      setJumlahBayar(transaction.jumlahBayar > 0 ? String(transaction.jumlahBayar) : '');
      setMetode(transaction.metode === 'Transfer' ? 'Transfer' : 'Tunai');
      setKasir(transaction.kasir);
      setKeterangan(transaction.keterangan);
      setReason('Salah ketik nominal bayar');
      setCustomReason('');
      setIsCancelConfirmOpen(false);
      setCancelReason('');
      setAllowClosedPeriod(false);
      setErrorMsg(null);
    }
  }, [isOpen, transaction]);

  const dialogRef = useModalDialog(isOpen && Boolean(transaction), onClose);

  if (!isOpen || !transaction) return null;

  const txMonthKey = getTxMonthKey(transaction);
  const activeMonthKey = periodNameToKey(formatPeriode(settings.periodeAktif) || settings.periodeAktif);
  const isClosedPeriod = Boolean(txMonthKey && activeMonthKey && txMonthKey < activeMonthKey);
  const minReasonLen = isClosedPeriod ? 15 : 5;

  const oldBayar = Number(transaction.jumlahBayar) || 0;
  const txTotalTagihan = Math.max(0, Number(transaction.totalTagihan) || 0);
  const effectiveTxTotal = txTotalTagihan > 0
    ? txTotalTagihan
    : oldBayar + Math.max(0, Number(transaction.sisaTunggakan) || 0);
  const hasCustomerBalance = customerBalance !== undefined && Number.isFinite(customerBalance);
  const maxBayar = hasCustomerBalance
    ? Math.min(effectiveTxTotal, oldBayar + Math.max(0, Number(customerBalance)))
    : effectiveTxTotal;
  const numBayar = jumlahBayar.trim() === '' ? NaN : Number(jumlahBayar);
  const safeNumBayar = Number.isFinite(numBayar) ? numBayar : 0;
  const selisih = safeNumBayar - oldBayar;
  const isOverTagihan = Number.isFinite(numBayar) && numBayar > maxBayar;

  // New remaining balance taking other installments on the same bill into account
  const newSisaTunggakan = hasCustomerBalance
    ? Math.max(0, Math.max(0, Number(customerBalance)) - selisih)
    : Math.max(0, maxBayar - safeNumBayar);
  const newStatus = newSisaTunggakan <= 0 ? 'LUNAS' : 'CICILAN';

  const finalReason = reason === 'Lainnya' ? customReason.trim() : reason.trim();
  const trimmedCancelReason = cancelReason.trim();
  const initialMetode = transaction.metode === 'Transfer' ? 'Transfer' : 'Tunai';
  const hasAnyChange =
    numBayar !== oldBayar ||
    metode !== initialMetode ||
    kasir.trim() !== (transaction.kasir || '').trim() ||
    keterangan.trim() !== (transaction.keterangan || '').trim();
  const isSaveDisabled =
    Boolean(transaction.isCancelled) ||
    !hasAnyChange ||
    !Number.isFinite(numBayar) ||
    numBayar <= 0 ||
    isOverTagihan ||
    finalReason.length < minReasonLen ||
    (isClosedPeriod && !allowClosedPeriod);
  const isCancelDisabled =
    Boolean(transaction.isCancelled) ||
    trimmedCancelReason.length < minReasonLen ||
    (isClosedPeriod && !allowClosedPeriod);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (transaction.isCancelled) {
      setErrorMsg('Transaksi yang sudah dibatalkan tidak dapat direvisi.');
      return;
    }
    if (!Number.isFinite(numBayar) || numBayar <= 0) {
      setErrorMsg('Jumlah bayar tidak boleh 0 atau minus! Jika ingin membatalkan transaksi, gunakan tombol Batalkan Transaksi di bawah.');
      return;
    }
    if (isOverTagihan) {
      setErrorMsg(
        hasCustomerBalance
          ? `Jumlah bayar (${formatRupiah(numBayar)}) melebihi batas maksimal revisi (${formatRupiah(maxBayar)}) karena sisa tagihan pelanggan saat ini ${formatRupiah(Math.max(0, Number(customerBalance)))}.`
          : `Jumlah bayar (${formatRupiah(numBayar)}) tidak boleh melebihi total tagihan transaksi (${formatRupiah(maxBayar)}).`
      );
      return;
    }
    if (!hasAnyChange) {
      setErrorMsg('Tidak ada perubahan nilai dibanding data lama. Ubah nominal, metode, kasir, atau keterangan terlebih dahulu.');
      return;
    }
    if (finalReason.length < minReasonLen) {
      setErrorMsg(
        isClosedPeriod
          ? `Transaksi berada pada periode tertutup (${txMonthKey}). Alasan revisi wajib minimal 15 karakter.`
          : 'Alasan revisi pembayaran wajib diisi minimal 5 karakter.'
      );
      return;
    }
    if (isClosedPeriod && !allowClosedPeriod) {
      setErrorMsg(`Centang persetujuan perubahan periode tertutup (${txMonthKey}) sebelum menyimpan.`);
      return;
    }

    if (isRequestMode && onSubmitRevisionRequest) {
      onSubmitRevisionRequest({
        tipe: 'REVISI_BAYAR',
        targetId: transaction.noTransaksi,
        namaPelanggan: transaction.namaPelanggan,
        dataLama: {
          jumlahBayar: oldBayar,
          metode: transaction.metode,
          kasir: transaction.kasir,
          keterangan: transaction.keterangan
        },
        dataBaru: {
          jumlahBayar: numBayar,
          metode,
          kasir,
          keterangan
        },
        alasan: finalReason
      });
      onClose();
      return;
    }

    onSaveRevision(
      transaction.noTransaksi,
      numBayar,
      metode,
      kasir,
      keterangan,
      finalReason,
      isClosedPeriod ? allowClosedPeriod : false
    );
    onClose();
  };

  const handleConfirmCancel = () => {
    setErrorMsg(null);
    if (trimmedCancelReason.length < minReasonLen) {
      setErrorMsg(
        isClosedPeriod
          ? `Transaksi berada pada periode tertutup (${txMonthKey}). Alasan pembatalan wajib minimal 15 karakter.`
          : 'Alasan pembatalan transaksi wajib diisi minimal 5 karakter.'
      );
      return;
    }
    if (isClosedPeriod && !allowClosedPeriod) {
      setErrorMsg(`Centang persetujuan pembatalan periode tertutup (${txMonthKey}) sebelum melanjutkan.`);
      return;
    }
    if (isRequestMode && onSubmitRevisionRequest) {
      onSubmitRevisionRequest({
        tipe: 'BATAL_BAYAR',
        targetId: transaction.noTransaksi,
        namaPelanggan: transaction.namaPelanggan,
        dataLama: {
          jumlahBayar: oldBayar,
          metode: transaction.metode,
          kasir: transaction.kasir,
          keterangan: transaction.keterangan
        },
        dataBaru: {
          jumlahBayar: 0,
          metode: transaction.metode,
          kasir: transaction.kasir,
          keterangan: `Dibatalkan: ${trimmedCancelReason}`
        },
        alasan: trimmedCancelReason
      });
      setIsCancelConfirmOpen(false);
      onClose();
      return;
    }
    onCancelTransaction(
      transaction.noTransaksi,
      trimmedCancelReason,
      isClosedPeriod ? allowClosedPeriod : false
    );
    setIsCancelConfirmOpen(false);
    onClose();
  };
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl my-auto animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-slate-900/90 px-5 py-4 border-b border-slate-700/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>{isRequestMode ? 'Ajukan Revisi Pembayaran' : 'Revisi Catatan Pembayaran'}</span>
                <span className="text-xs font-mono bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-full">
                  {transaction.noTransaksi}
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                Pelanggan: <strong className="text-slate-200">{transaction.namaPelanggan} ({transaction.idPelanggan})</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal revisi pembayaran"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleSave} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl text-xs text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isRequestMode && (
            <div className="p-3 bg-cyan-500/10 border border-cyan-500/30 rounded-xl text-xs text-cyan-200 flex items-start gap-2">
              <History className="w-4 h-4 shrink-0 text-cyan-400 mt-0.5" />
              <span>
                Perubahan tidak langsung mengubah kas utama. Pengajuan akan dikirim ke antrean <strong>Persetujuan Admin</strong> untuk ditinjau terlebih dahulu.
              </span>
            </div>
          )}

          {transaction.isCancelled && (
            <div className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-center gap-2">
              <Ban className="w-4 h-4 shrink-0 text-rose-400" />
              <span>Transaksi ini sudah berstatus <strong>DIBATALKAN</strong> ({transaction.cancelReason || 'Tidak ada keterangan'})</span>
            </div>
          )}

          {transaction.isRevised && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300 flex items-start gap-2.5">
              <History className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
              <div>
                <span className="font-semibold block">Transaksi ini pernah direvisi {transaction.revisionCount || 1}x sebelumnya</span>
                <span className="text-slate-300">
                  Alasan: {transaction.lastRevisionReason || '-'}
                </span>
              </div>
            </div>
          )}

          {/* Form Input: Nominal Bayar */}
          <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-700 space-y-3">
            <div className="flex justify-between items-center">
              <label className="text-xs font-semibold text-slate-200">
                Jumlah Bayar Hasil Koreksi *
              </label>
              <span className="text-[11px] text-slate-400">
                Tercatat sebelumnya: <strong className="text-slate-200 font-mono">{formatRupiah(oldBayar)}</strong>
              </span>
            </div>

            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-base">
                Rp
              </span>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max={maxBayar}
                step="1"
                placeholder="0"
                value={jumlahBayar}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                  if (e.target.value !== cleaned) e.target.value = cleaned;
                  setJumlahBayar(cleaned);
                  if (errorMsg) setErrorMsg(null);
                }}
                className={`w-full bg-slate-950 border-2 rounded-xl pl-12 pr-4 py-2.5 text-xl font-mono font-bold text-white text-right outline-none transition-colors ${
                  isOverTagihan
                    ? 'border-rose-500 focus:border-rose-400 text-rose-300'
                    : 'border-cyan-500/50 focus:border-cyan-400'
                }`}
                required
              />
            </div>

            {isOverTagihan && (
              <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>
                  {hasCustomerBalance ? (
                    <>
                      Nominal bayar melebihi batas maksimal revisi (maksimal{' '}
                      <strong className="font-mono">{formatRupiah(maxBayar)}</strong>, memperhitungkan cicilan lain pada tagihan yang sama).
                    </>
                  ) : (
                    <>
                      Nominal bayar melebihi total tagihan transaksi (maksimal{' '}
                      <strong className="font-mono">{formatRupiah(maxBayar)}</strong>).
                    </>
                  )}
                </span>
              </p>
            )}

            {/* Quick Amount Buttons */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setJumlahBayar(maxBayar > 0 ? String(maxBayar) : '');
                  if (errorMsg) setErrorMsg(null);
                }}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300 rounded-lg border border-slate-700 font-medium cursor-pointer"
              >
                Uang Pas ({formatRupiah(maxBayar)})
              </button>
              {[20000, 50000, 100000, 200000].map(amt => (
                <button
                  key={amt}
                  type="button"
                  disabled={amt > maxBayar}
                  onClick={() => {
                    setJumlahBayar(String(amt));
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs text-slate-300 rounded-lg border border-slate-700 font-mono cursor-pointer"
                >
                  {formatNumber(amt / 1000)}k
                </button>
              ))}
            </div>
          </div>

          {/* Impact preview */}
          <div className="bg-slate-900/90 rounded-xl p-3.5 border border-slate-700/80 text-xs space-y-2">
            <span className="font-bold text-slate-300 block mb-1">
              Dampak Penyesuaian Saldo Kas & Tagihan:
            </span>
            <div className="flex justify-between items-center text-slate-300">
              <span>Total Tagihan Awal Transaksi:</span>
              <span className="font-mono text-white font-bold">{formatRupiah(effectiveTxTotal)}</span>
            </div>
            <div className="flex justify-between items-center text-slate-300">
              <span>Selisih Pembayaran (Efek Kas):</span>
              <span className={`font-mono font-bold ${selisih > 0 ? 'text-emerald-400' : selisih < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                {selisih > 0 ? `+${formatRupiah(selisih)}` : formatRupiah(selisih)}
              </span>
            </div>
            <div className="border-t border-slate-700 pt-2 flex justify-between items-center font-semibold">
              <span className="text-slate-200">Sisa Tunggakan Transaksi:</span>
              <span className="font-mono text-cyan-300">
                {formatRupiah(newSisaTunggakan)} ({newStatus})
              </span>
            </div>
          </div>

          {/* Metode & Kasir */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Metode Pembayaran
              </label>
              <select
                value={metode}
                onChange={(e) => setMetode(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
              >
                <option value="Tunai">Tunai</option>
                <option value="Transfer">Transfer Bank / QRIS</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Petugas / Kasir
              </label>
              <input
                type="text"
                value={kasir}
                onChange={(e) => setKasir(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                required
              />
            </div>
          </div>

          {/* Keterangan */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Keterangan Pembayaran
            </label>
            <input
              type="text"
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </div>

          {/* Alasan Revisi */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-300">
                Alasan Koreksi Transaksi *
              </label>
              <span className={`text-[10px] font-mono ${finalReason.length >= minReasonLen ? 'text-emerald-400' : 'text-amber-300'}`}>
                {finalReason.length}/{minReasonLen} min
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_PAYMENT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setReason(r);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className={`text-[11px] px-2.5 py-1 rounded-lg transition-colors border ${
                    reason === r
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 font-semibold'
                      : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                  }`}
                >
                  {r}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setReason('Lainnya');
                  if (errorMsg) setErrorMsg(null);
                }}
                className={`text-[11px] px-2.5 py-1 rounded-lg transition-colors border ${
                  reason === 'Lainnya'
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 font-semibold'
                    : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                }`}
              >
                Lainnya...
              </button>
            </div>

            {reason === 'Lainnya' && (
              <input
                type="text"
                placeholder={`Tulis alasan revisi pembayaran (min. ${minReasonLen} karakter)...`}
                value={customReason}
                onChange={(e) => {
                  setCustomReason(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                required
              />
            )}
          </div>

          {isClosedPeriod && (
            <div className="p-3 bg-amber-500/15 border border-amber-500/50 rounded-xl space-y-2 text-xs text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span className="font-semibold">
                  Peringatan: Transaksi ini termasuk periode tertutup ({txMonthKey}).
                </span>
              </div>
              <label className="flex items-start gap-2 text-[11px] text-amber-100 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowClosedPeriod}
                  onChange={(e) => {
                    setAllowClosedPeriod(e.target.checked);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  Saya memahami transaksi ini berada pada periode tertutup ({txMonthKey}) dan tetap ingin mengubah/membatalkannya (wajib alasan min. 15 karakter).
                </span>
              </label>
            </div>
          )}

          {/* Confirmation Box for Cancelling / Voiding Payment */}
          {isCancelConfirmOpen ? (
            <div className="p-4 bg-rose-500/15 border-2 border-rose-500/50 rounded-xl space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-white">
                    {isRequestMode ? 'Ajukan Pembatalan Transaksi' : 'Konfirmasi Batalkan Transaksi Ini (Void)'}
                  </h4>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {isRequestMode
                      ? <>Pengajuan ini meminta Admin membatalkan pembayaran <strong className="text-emerald-400">{formatRupiah(transaction.jumlahBayar)}</strong> milik <strong className="text-white">{transaction.namaPelanggan}</strong>.</>
                      : <>Uang masuk sebesar <strong className="text-emerald-400">{formatRupiah(transaction.jumlahBayar)}</strong> akan dibatalkan, dan tagihan pelanggan <strong className="text-white">{transaction.namaPelanggan}</strong> akan dikembalikan utuh ke status belum bayar.</>}
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-300 font-semibold">Alasan pembatalan (wajib)</span>
                  <span className={`font-mono ${trimmedCancelReason.length >= minReasonLen ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {trimmedCancelReason.length}/{minReasonLen} min
                  </span>
                </div>
                <input
                  type="text"
                  placeholder={`Alasan pembatalan transaksi (min. ${minReasonLen} karakter)...`}
                  value={cancelReason}
                  onChange={(e) => {
                    setCancelReason(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                  required
                />
              </div>

              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setIsCancelConfirmOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300 hover:text-white"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  disabled={isCancelDisabled}
                  onClick={handleConfirmCancel}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white flex items-center gap-1.5"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{isRequestMode ? 'Ya, Ajukan Pembatalan' : 'Ya, Batalkan Transaksi'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="pt-2 border-t border-slate-700/60 space-y-2.5">
              {!hasAnyChange && !transaction.isCancelled && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span>Tidak ada perubahan nilai dibanding data sebelumnya.</span>
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsCancelConfirmOpen(true)}
                  className="text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{isRequestMode ? 'Ajukan Pembatalan Transaksi' : 'Batalkan Transaksi (Void)'}</span>
                </button>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-750"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSaveDisabled}
                    className="bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed text-white font-bold px-5 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg shadow-cyan-600/20 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>{isRequestMode ? 'Kirim Pengajuan' : 'Simpan Revisi Pembayaran'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
