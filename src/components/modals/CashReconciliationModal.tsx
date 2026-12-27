import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Scale,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { PaymentTransaction, SystemSettings } from '../../types';
import { formatPeriode, formatRupiah } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { useModalDialog } from '../../hooks/useModalDialog';

const RECONCILIATION_CATEGORIES = [
  'Selisih Kembalian',
  'Biaya Operasional Tunai',
  'Salah Hitung Kasir',
  'Setoran Belum Tercatat',
  'Uang Rusak / Hilang',
  'Lainnya'
];

export interface ReconcileCashResult {
  ok: boolean;
  status?: 'synced' | 'queued' | 'rejected' | 'failed';
  message?: string;
}

export interface CashBreakdownSummary {
  totalKasSistem: number;
  totalTunai: number;
  totalTransfer: number;
  totalPenyesuaian: number;
  totalLainnya: number;
  activeCount: number;
}

export function summarizeCashBreakdown(activeTransactions: PaymentTransaction[]): CashBreakdownSummary {
  let totalKasSistem = 0;
  let totalTunai = 0;
  let totalTransfer = 0;
  let totalPenyesuaian = 0;
  let totalLainnya = 0;
  for (const t of activeTransactions) {
    const amt = Number(t.jumlahBayar) || 0;
    totalKasSistem += amt;
    const metode = String(t.metode || '').trim().toUpperCase();
    if (metode === 'TUNAI') {
      totalTunai += amt;
    } else if (metode === 'TRANSFER') {
      totalTransfer += amt;
    } else if (metode === 'PENYESUAIAN') {
      totalPenyesuaian += amt;
    } else {
      totalLainnya += amt;
    }
  }
  return {
    totalKasSistem,
    totalTunai,
    totalTransfer,
    totalPenyesuaian,
    totalLainnya,
    activeCount: activeTransactions.length
  };
}

export function parseCashReconciliationInput(raw: string): { valid: boolean; value: number; message?: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: false, value: NaN, message: 'Nominal kas aktual wajib diisi (tidak boleh kosong).' };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, value: NaN, message: 'Nominal kas aktual harus berupa bilangan bulat nol atau lebih (tanpa desimal/tanda minus).' };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { valid: false, value: NaN, message: 'Nominal kas aktual tidak valid atau terlalu besar.' };
  }
  return { valid: true, value };
}

interface CashReconciliationModalProps {
  isOpen: boolean;
  onClose: () => void;
  transactions: PaymentTransaction[];
  settings?: SystemSettings;
  onReconcileCash: (
    targetAmount: number,
    kategori: string,
    alasan: string,
    konfirmasiSelisihBesar: boolean
  ) => Promise<ReconcileCashResult>;
}

export const CashReconciliationModal: React.FC<CashReconciliationModalProps> = ({
  isOpen,
  onClose,
  transactions,
  settings,
  onReconcileCash
}) => {
  const displayPeriode = settings?.periodeAktif ? (formatPeriode(settings.periodeAktif) || settings.periodeAktif) : '';
  const scopedTransactions = displayPeriode ? filterTransactionsByPeriod(transactions, displayPeriode) : transactions;
  const activeTransactions = scopedTransactions.filter(t =>
    !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase())
  );
  const breakdown = summarizeCashBreakdown(activeTransactions);
  const { totalKasSistem, totalTunai, totalTransfer, totalPenyesuaian, totalLainnya } = breakdown;

  const [targetCashInput, setTargetCashInput] = useState<string>(String(totalKasSistem));
  const [kategori, setKategori] = useState<string>('');
  const [alasan, setAlasan] = useState<string>('');
  const [confirmLargeDiff, setConfirmLargeDiff] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState('');
  const [openedTotalKas, setOpenedTotalKas] = useState<number>(totalKasSistem);
  const wasOpenRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    if (justOpened) {
      clearCloseTimer();
      setTargetCashInput(String(totalKasSistem));
      setOpenedTotalKas(totalKasSistem);
      setKategori('');
      setAlasan('');
      setConfirmLargeDiff(false);
      setIsSubmitting(false);
      setErrorMsg('');
      setSuccessMsg('');
    } else if (!isOpen && wasOpenRef.current) {
      clearCloseTimer();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, totalKasSistem]);

  useEffect(() => () => clearCloseTimer(), []);

  useModalDialog(isOpen, () => {
    if (!isSubmitting) onClose();
  });

  if (!isOpen) return null;

  const parsedTarget = parseCashReconciliationInput(targetCashInput);
  const numTarget = parsedTarget.valid ? parsedTarget.value : NaN;
  const isTargetValid = parsedTarget.valid;
  const selisih = isTargetValid ? numTarget - totalKasSistem : 0;
  const totalChangedSinceOpen = openedTotalKas !== totalKasSistem;
  const rawBatasSelisih = settings?.batasSelisihRekonsiliasi;
  const batasSelisih = typeof rawBatasSelisih === 'number' && Number.isFinite(rawBatasSelisih) && rawBatasSelisih >= 0
    ? rawBatasSelisih
    : 50000;
  const isOverSelisihLimit = isTargetValid && Math.abs(selisih) > batasSelisih;
  const minAlasanLength = isOverSelisihLimit ? 15 : 10;
  const trimmedKategori = kategori.trim();
  const trimmedAlasan = alasan.trim();
  const isFormValid =
    isTargetValid &&
    selisih !== 0 &&
    trimmedKategori.length >= 2 &&
    trimmedAlasan.length >= minAlasanLength &&
    (!isOverSelisihLimit || confirmLargeDiff);

  const handleApplyFix = async () => {
    if (isSubmitting || successMsg) return;
    setErrorMsg('');
    if (!parsedTarget.valid) {
      setErrorMsg(parsedTarget.message || 'Nominal kas aktual tidak valid.');
      return;
    }
    if (selisih === 0) {
      setErrorMsg('Tidak ada selisih kas untuk disesuaikan.');
      return;
    }
    if (trimmedKategori.length < 2) {
      setErrorMsg('Kategori selisih kas wajib dipilih.');
      return;
    }
    if (trimmedAlasan.length < minAlasanLength) {
      setErrorMsg(
        isOverSelisihLimit
          ? `Selisih melebihi batas toleransi (${formatRupiah(batasSelisih)}). Alasan penyesuaian kas wajib diisi minimal 15 karakter.`
          : 'Alasan penyesuaian kas wajib diisi minimal 10 karakter.'
      );
      return;
    }
    if (isOverSelisihLimit && !confirmLargeDiff) {
      setErrorMsg('Centang konfirmasi selisih besar terlebih dahulu sebelum menyimpan.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await onReconcileCash(
        numTarget,
        trimmedKategori,
        trimmedAlasan,
        isOverSelisihLimit ? confirmLargeDiff : false
      );
      if (result.ok) {
        setSuccessMsg(
          result.status === 'queued'
            ? (result.message || `Penyesuaian kas menuju ${formatRupiah(numTarget)} disimpan ke antrean offline.`)
            : (result.message || `Penyesuaian kas berhasil dicatat menuju ${formatRupiah(numTarget)}.`)
        );
        clearCloseTimer();
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          setSuccessMsg('');
          onClose();
        }, 1600);
      } else {
        setErrorMsg(result.message || 'Gagal mencatat penyesuaian rekonsiliasi kas. Silakan periksa kembali dan coba lagi.');
      }
    } catch {
      setErrorMsg('Terjadi kesalahan saat menyimpan penyesuaian rekonsiliasi kas.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl my-auto animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-slate-900/90 px-5 py-4 border-b border-slate-700/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>Alat Rekonsiliasi & Koreksi Kas Masuk</span>
              </h3>
              <p className="text-xs text-slate-400">
                Penyelarasan total kas aktual (Tunai + Transfer) dengan catatan pembukuan sistem.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Tutup modal rekonsiliasi kas"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {totalChangedSinceOpen && (
            <div role="status" className="p-3 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-200 flex items-start gap-2 text-[11px]">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
              <span>
                Total kas sistem berubah dari <strong className="font-mono">{formatRupiah(openedTotalKas)}</strong> menjadi{' '}
                <strong className="font-mono">{formatRupiah(totalKasSistem)}</strong> saat modal terbuka. Input Anda tidak ditimpa otomatis — klik &ldquo;Samakan&rdquo; bila ingin mengikuti angka terbaru.
              </span>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 flex items-center gap-2 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div role="status" className="p-3 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-emerald-300 flex items-center gap-2 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Perbandingan Kas Sistem vs Aktual (Tunai + Transfer) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Kas Sistem */}
            <div className="bg-slate-900/90 p-3.5 rounded-xl border border-slate-700/80">
              <span className="text-[11px] text-slate-400 block mb-1">Kas Sistem (Tunai + Transfer)</span>
              <span className="font-mono text-xl font-bold text-rose-400">
                {formatRupiah(totalKasSistem)}
              </span>
              <div className="text-[10px] text-slate-400 mt-1.5 space-y-0.5 font-mono">
                <div className="flex justify-between gap-2">
                  <span>Tunai:</span>
                  <span className="text-slate-200">{formatRupiah(totalTunai)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Transfer:</span>
                  <span className="text-slate-200">{formatRupiah(totalTransfer)}</span>
                </div>
                {totalPenyesuaian !== 0 && (
                  <div className="flex justify-between gap-2">
                    <span>Penyesuaian:</span>
                    <span className={totalPenyesuaian < 0 ? 'text-rose-300' : 'text-amber-300'}>
                      {totalPenyesuaian < 0 ? `-${formatRupiah(Math.abs(totalPenyesuaian))}` : `+${formatRupiah(totalPenyesuaian)}`}
                    </span>
                  </div>
                )}
                {totalLainnya !== 0 && (
                  <div className="flex justify-between gap-2">
                    <span>Lainnya:</span>
                    <span className="text-slate-200">{formatRupiah(totalLainnya)}</span>
                  </div>
                )}
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                {activeTransactions.length} transaksi aktif
              </span>
            </div>

            {/* Total Kas Aktual (Tunai + Transfer) */}
            <div className="bg-slate-900/90 p-3.5 rounded-xl border border-cyan-500/50">
              <span className="text-[11px] text-cyan-300 block mb-1 font-semibold">Total Kas Aktual (Tunai + Transfer) *</span>
              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Contoh: 1754000"
                  value={targetCashInput}
                  disabled={isSubmitting || Boolean(successMsg)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTargetCashInput(val);
                    setConfirmLargeDiff(false);
                    if (errorMsg) setErrorMsg('');
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-base font-bold font-mono text-emerald-400 outline-none focus:border-cyan-400 disabled:opacity-60"
                />
              </div>
              {!parsedTarget.valid && targetCashInput.trim().length > 0 && (
                <span className="text-[10px] text-rose-400 block mt-1">{parsedTarget.message}</span>
              )}
              <div className="flex gap-1 mt-1">
                <button
                  type="button"
                  disabled={isSubmitting || Boolean(successMsg)}
                  onClick={() => {
                    setTargetCashInput(String(totalKasSistem));
                    setOpenedTotalKas(totalKasSistem);
                    setConfirmLargeDiff(false);
                    if (errorMsg) setErrorMsg('');
                  }}
                  className="text-[10px] text-cyan-400 hover:underline disabled:opacity-50"
                >
                  Samakan: {formatRupiah(totalKasSistem)}
                </button>
              </div>
            </div>

            {/* Selisih */}
            <div className={`p-3.5 rounded-xl border ${
              !isTargetValid
                ? 'bg-rose-950/30 border-rose-500/40 text-rose-300'
                : selisih === 0
                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-950/30 border-amber-500/40 text-amber-300'
            }`}>
              <span className="text-[11px] text-slate-400 block mb-1">Status Selisih</span>
              <span className="font-mono text-xl font-bold">
                {!isTargetValid
                  ? '—'
                  : selisih > 0
                  ? `+${formatRupiah(selisih)}`
                  : selisih < 0
                  ? `-${formatRupiah(Math.abs(selisih))}`
                  : formatRupiah(0)}
              </span>
              <span className="text-[10px] block mt-1">
                {!isTargetValid
                  ? 'Isi bilangan bulat nol atau lebih'
                  : selisih === 0
                  ? 'Total kas cocok sempurna'
                  : selisih > 0
                  ? 'Kas aktual lebih besar dari sistem (kas bertambah)'
                  : 'Kas aktual lebih kecil dari sistem (kas berkurang)'}
              </span>
            </div>
          </div>

          {/* Form Pencatatan Penyesuaian Rekonsiliasi */}
          {isTargetValid && selisih !== 0 && (
            <div className="p-4 bg-amber-500/10 border-2 border-amber-500/40 rounded-xl space-y-3">
              <div className="flex items-start gap-2.5 text-amber-300">
                <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
                <div>
                  <h4 className="font-bold text-sm text-white">Catat Penyesuaian Rekonsiliasi Kas</h4>
                  <p className="text-slate-300 mt-0.5 leading-relaxed">
                    Total kas aktual (Tunai + Transfer) Anda adalah <strong>{formatRupiah(numTarget)}</strong>, sedangkan di sistem tercatat{' '}
                    <strong>{formatRupiah(totalKasSistem)}</strong> (
                    {selisih > 0 ? 'kas aktual lebih / kekurangan di sistem' : 'kas aktual kurang / kelebihan di sistem'}{' '}
                    <strong>{formatRupiah(Math.abs(selisih))}</strong>). Waktu pencatatan mengikuti jam server.
                  </p>
                </div>
              </div>

              {isOverSelisihLimit && (
                <div role="alert" className="p-3 bg-rose-500/15 border border-rose-500/50 rounded-xl text-rose-200 space-y-2 text-[11px]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                    <span>
                      <strong className="font-bold text-rose-100">Peringatan Selisih Besar:</strong>{' '}
                      Selisih kas sebesar <strong className="font-mono">{formatRupiah(Math.abs(selisih))}</strong> melebihi batas wajar rekonsiliasi (<strong className="font-mono">{formatRupiah(batasSelisih)}</strong>). Diperlukan konfirmasi eksplisit dan alasan minimal <strong>15 karakter</strong> sebelum menyimpan penyesuaian.
                    </span>
                  </div>
                  <label className="flex items-start gap-2 cursor-pointer select-none text-rose-100 font-semibold pt-1 border-t border-rose-500/30">
                    <input
                      type="checkbox"
                      checked={confirmLargeDiff}
                      disabled={isSubmitting || Boolean(successMsg)}
                      onChange={(e) => {
                        setConfirmLargeDiff(e.target.checked);
                        if (errorMsg) setErrorMsg('');
                      }}
                      className="mt-0.5 accent-rose-500"
                    />
                    <span>Saya mengonfirmasi jumlah selisih besar ini sudah dihitung ulang (Tunai + Transfer) dan alasan di bawah benar.</span>
                  </label>
                </div>
              )}

              <div className="space-y-3 bg-slate-900/80 p-3.5 rounded-xl border border-slate-700/80">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-200 mb-1">
                    Kategori Selisih Kas *
                  </label>
                  <select
                    value={kategori}
                    disabled={isSubmitting || Boolean(successMsg)}
                    onChange={(e) => {
                      setKategori(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none disabled:opacity-60"
                    required
                  >
                    <option value="">-- Pilih kategori selisih --</option>
                    {RECONCILIATION_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-slate-200">
                      Alasan / Penjelasan Penyesuaian *
                    </label>
                    <span className={`text-[10px] font-mono ${trimmedAlasan.length >= minAlasanLength ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {trimmedAlasan.length}/{minAlasanLength} min
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={alasan}
                    disabled={isSubmitting || Boolean(successMsg)}
                    onChange={(e) => {
                      setAlasan(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder={`Jelaskan penyebab selisih kas secara singkat dan jelas (min. ${minAlasanLength} karakter)...`}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none resize-none disabled:opacity-60"
                    required
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                <span className="text-slate-400 text-[11px]">
                  Akan dicatat baris <strong className="text-amber-300">PENYESUAIAN</strong> sebesar{' '}
                  <strong className="font-mono text-white">
                    {selisih > 0 ? `+${formatRupiah(Math.abs(selisih))}` : `-${formatRupiah(Math.abs(selisih))}`}
                  </strong>.
                </span>
                <button
                  type="button"
                  disabled={!isFormValid || isSubmitting || Boolean(successMsg)}
                  onClick={() => { void handleApplyFix(); }}
                  className="bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-bold px-4 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md shadow-cyan-600/20"
                >
                  <Scale className="w-3.5 h-3.5" />
                  <span>{isSubmitting ? 'Menyimpan...' : `Simpan Penyesuaian ke ${formatRupiah(numTarget)}`}</span>
                </button>
              </div>
            </div>
          )}

          {/* Rincian Seluruh Transaksi Aktif yang Membentuk Total Kas */}
          <div className="space-y-2">
            <span className="font-bold text-slate-300 block">
              Daftar Transaksi Aktif Pembentuk Kas Masuk ({activeTransactions.length}):
            </span>

            <div className="bg-slate-900/80 rounded-xl border border-slate-700/70 overflow-hidden max-h-56 overflow-y-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950/80 text-slate-400 font-bold border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3">No TRX</th>
                    <th className="py-2 px-2">Pelanggan / Keterangan</th>
                    <th className="py-2 px-2 text-right">Jumlah</th>
                    <th className="py-2 px-2 text-center">Metode</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 font-mono">
                  {activeTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        Tidak ada transaksi aktif.
                      </td>
                    </tr>
                  ) : (
                    activeTransactions.map(t => {
                      const amt = Number(t.jumlahBayar) || 0;
                      return (
                        <tr
                          key={t.noTransaksi}
                          className="hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2 px-3 text-slate-300">{t.noTransaksi}</td>
                          <td className="py-2 px-2 font-sans font-medium text-white">{t.namaPelanggan} ({t.idPelanggan})</td>
                          <td className={`py-2 px-2 text-right font-bold ${amt < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {amt < 0 ? `-${formatRupiah(Math.abs(amt))}` : formatRupiah(amt)}
                          </td>
                          <td className="py-2 px-2 text-center font-sans text-[10px] text-slate-400">{t.metode}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-900 border-t border-slate-700/80 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <span className="text-[11px] text-slate-400">
            Penyesuaian ini hanya mencatat baris rekonsiliasi (PENYESUAIAN) atas total Tunai + Transfer dan tidak mengubah atau membatalkan tagihan pelanggan. Untuk koreksi transaksi pelanggan, gunakan menu Riwayat Pembayaran.
          </span>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white shrink-0"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

