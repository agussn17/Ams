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

interface CashReconciliationModalProps {
  isOpen: boolean;
  onClose: () => void;
  transactions: PaymentTransaction[];
  settings?: SystemSettings;
  onReconcileCash: (targetAmount: number, kategori: string, alasan: string) => void;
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
  const totalKasSistem = activeTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  const [targetCashInput, setTargetCashInput] = useState<string>(String(totalKasSistem));
  const [kategori, setKategori] = useState<string>('');
  const [alasan, setAlasan] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState('');
  const wasOpenRef = useRef(false);
  const prevTotalKasRef = useRef(totalKasSistem);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    const totalChangedWhileOpen = isOpen && prevTotalKasRef.current !== totalKasSistem;
    if (justOpened) {
      setTargetCashInput(String(totalKasSistem));
      setKategori('');
      setAlasan('');
      setErrorMsg('');
      setSuccessMsg('');
    } else if (totalChangedWhileOpen) {
      setTargetCashInput(String(totalKasSistem));
    }
    wasOpenRef.current = isOpen;
    prevTotalKasRef.current = totalKasSistem;
  }, [isOpen, totalKasSistem]);

  useModalDialog(isOpen, onClose);

  if (!isOpen) return null;

  const numTarget = Number(targetCashInput) || 0;
  const isTargetValid = Number.isFinite(numTarget) && numTarget >= 0;
  const selisih = numTarget - totalKasSistem;
  const rawBatasSelisih = settings?.batasSelisihRekonsiliasi;
  const batasSelisih = typeof rawBatasSelisih === 'number' && Number.isFinite(rawBatasSelisih) && rawBatasSelisih >= 0
    ? rawBatasSelisih
    : 50000;
  const isOverSelisihLimit = Math.abs(selisih) > batasSelisih;
  const minAlasanLength = isOverSelisihLimit ? 15 : 10;
  const trimmedKategori = kategori.trim();
  const trimmedAlasan = alasan.trim();
  const isFormValid = isTargetValid && selisih !== 0 && trimmedKategori.length >= 2 && trimmedAlasan.length >= minAlasanLength;

  const handleApplyFix = () => {
    setErrorMsg('');
    if (!isTargetValid) {
      setErrorMsg('Jumlah uang fisik harus berupa angka nol atau lebih.');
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

    onReconcileCash(numTarget, trimmedKategori, trimmedAlasan);
    setSuccessMsg(`Penyesuaian kas berhasil dicatat menuju ${formatRupiah(numTarget)}.`);

    setTimeout(() => {
      setSuccessMsg('');
      onClose();
    }, 1800);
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
                Penyelarasan uang fisik yang diterima di tangan dengan catatan pembukuan sistem.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 flex items-center gap-2 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-emerald-300 flex items-center gap-2 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Perbandingan Kas Sistem vs Fisik */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Kas Sistem */}
            <div className="bg-slate-900/90 p-3.5 rounded-xl border border-slate-700/80">
              <span className="text-[11px] text-slate-400 block mb-1">Kas Tercatat di Sistem</span>
              <span className="font-mono text-xl font-bold text-rose-400">
                {formatRupiah(totalKasSistem)}
              </span>
              <span className="text-[10px] text-slate-500 block mt-1">
                {activeTransactions.length} transaksi aktif
              </span>
            </div>

            {/* Uang Fisik Di Tangan */}
            <div className="bg-slate-900/90 p-3.5 rounded-xl border border-cyan-500/50">
              <span className="text-[11px] text-cyan-300 block mb-1 font-semibold">Uang Fisik Diterima *</span>
              <div className="relative">
                <input
                  type="number"
                  inputMode="numeric"
                  step="1"
                  min="0"
                  placeholder="0"
                  value={targetCashInput}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                    if (e.target.value !== cleaned) e.target.value = cleaned;
                    setTargetCashInput(cleaned);
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-base font-bold font-mono text-emerald-400 outline-none focus:border-cyan-400"
                />
              </div>
              <div className="flex gap-1 mt-1">
                <button
                  type="button"
                  onClick={() => setTargetCashInput(String(totalKasSistem))}
                  className="text-[10px] text-cyan-400 hover:underline"
                >
                  Samakan: {formatRupiah(totalKasSistem)}
                </button>
              </div>
            </div>

            {/* Selisih */}
            <div className={`p-3.5 rounded-xl border ${
              selisih === 0
                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-950/30 border-amber-500/40 text-amber-300'
            }`}>
              <span className="text-[11px] text-slate-400 block mb-1">Status Selisih</span>
              <span className="font-mono text-xl font-bold">
                {selisih > 0
                  ? `+${formatRupiah(selisih)}`
                  : selisih < 0
                  ? `-${formatRupiah(Math.abs(selisih))}`
                  : formatRupiah(0)}
              </span>
              <span className="text-[10px] block mt-1">
                {selisih === 0
                  ? 'Uang kas cocok sempurna'
                  : selisih > 0
                  ? 'Uang fisik lebih besar dari sistem (kas bertambah)'
                  : 'Uang fisik lebih kecil dari sistem (kas berkurang)'}
              </span>
            </div>
          </div>

          {/* Form Pencatatan Penyesuaian Rekonsiliasi */}
          {selisih !== 0 && (
            <div className="p-4 bg-amber-500/10 border-2 border-amber-500/40 rounded-xl space-y-3">
              <div className="flex items-start gap-2.5 text-amber-300">
                <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
                <div>
                  <h4 className="font-bold text-sm text-white">Catat Penyesuaian Rekonsiliasi Kas</h4>
                  <p className="text-slate-300 mt-0.5 leading-relaxed">
                    Uang fisik Anda adalah <strong>{formatRupiah(numTarget)}</strong>, sedangkan di sistem tercatat{' '}
                    <strong>{formatRupiah(totalKasSistem)}</strong> (
                    {selisih > 0 ? 'uang fisik lebih / kekurangan di sistem' : 'uang fisik kurang / kelebihan di sistem'}{' '}
                    <strong>{formatRupiah(Math.abs(selisih))}</strong>). Waktu pencatatan mengikuti jam server.
                  </p>
                </div>
              </div>

              {isOverSelisihLimit && (
                <div role="alert" className="p-3 bg-rose-500/15 border border-rose-500/50 rounded-xl text-rose-200 flex items-start gap-2 text-[11px]">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>
                    <strong className="font-bold text-rose-100">Peringatan Selisih Besar:</strong>{' '}
                    Selisih kas sebesar <strong className="font-mono">{formatRupiah(Math.abs(selisih))}</strong> melebihi batas wajar rekonsiliasi (<strong className="font-mono">{formatRupiah(batasSelisih)}</strong>). Diperlukan konfirmasi khusus dan alasan minimal <strong>15 karakter</strong> sebelum menyimpan penyesuaian.
                  </span>
                </div>
              )}

              <div className="space-y-3 bg-slate-900/80 p-3.5 rounded-xl border border-slate-700/80">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-200 mb-1">
                    Kategori Selisih Kas *
                  </label>
                  <select
                    value={kategori}
                    onChange={(e) => {
                      setKategori(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none"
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
                    onChange={(e) => {
                      setAlasan(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder={`Jelaskan penyebab selisih kas secara singkat dan jelas (min. ${minAlasanLength} karakter)...`}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none resize-none"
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
                  disabled={!isFormValid || Boolean(successMsg)}
                  onClick={handleApplyFix}
                  className="bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-bold px-4 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md shadow-cyan-600/20"
                >
                  <Scale className="w-3.5 h-3.5" />
                  <span>Simpan Penyesuaian ke {formatRupiah(numTarget)}</span>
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
            Penyesuaian ini hanya mencatat baris rekonsiliasi (PENYESUAIAN) dan tidak mengubah atau membatalkan tagihan pelanggan. Untuk koreksi transaksi pelanggan, gunakan menu Riwayat Pembayaran.
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white shrink-0"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
