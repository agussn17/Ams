import React, { useMemo, useState } from 'react';
import {
  History,
  Search,
  Printer,
  Send,
  Calendar,
  Info,
  Edit3,
  Ban,
  Scale,
  AlertTriangle,
  RefreshCw,
  ScrollText
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings, UserRole } from '../../types';
import { formatPeriode, formatTanggal, formatRupiah, generateWhatsAppMessage, isRevisionLogMethod, resolveMeterTarif, safeOpenWhatsApp } from '../../utils/formatters';
import { getTxMonthKey, keyToPeriodName, periodNameToKey } from '../../utils/periodReports';
import { PaymentRevisionModal } from '../modals/PaymentRevisionModal';
import { RevisionLogModal } from '../modals/RevisionLogModal';
import { useModalDialog } from '../../hooks/useModalDialog';

export function resolveReceiptMeterContext(
  tx: PaymentTransaction,
  meterRecords: MeterRecord[],
  activeMonthKey: string | null
): MeterRecord | undefined {
  const txMonthKey = getTxMonthKey(tx);
  if (txMonthKey && activeMonthKey && txMonthKey !== activeMonthKey) {
    return undefined;
  }
  const targetUpper = String(tx.idPelanggan || '').trim().toUpperCase();
  return meterRecords.find(m => String(m.id || '').trim().toUpperCase() === targetUpper);
}

interface RiwayatPembayaranViewProps {
  transactions: PaymentTransaction[];
  meterRecords: MeterRecord[];
  customers?: Customer[];
  settings: SystemSettings;
  onPrintReceipt: (transaction: PaymentTransaction) => void;
  onRevisePayment: (
    noTransaksi: string,
    newJumlahBayar: number,
    newMetode: string,
    newKasir: string,
    newKeterangan: string,
    reason: string,
    allowClosedPeriod?: boolean
  ) => void;
  onCancelPayment: (noTransaksi: string, reason: string, allowClosedPeriod?: boolean) => void;
  onOpenReconciliation?: () => void;
  onOpenAuditLog?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
  onLoadAllHistory?: () => void;
  isLoadingAllHistory?: boolean;
  hasAllHistoryLoaded?: boolean;
  hasOlderHistory?: boolean;
}

export const RiwayatPembayaranView: React.FC<RiwayatPembayaranViewProps> = ({
  transactions,
  meterRecords,
  customers = [],
  settings,
  onPrintReceipt,
  onRevisePayment,
  onCancelPayment,
  onOpenReconciliation,
  onOpenAuditLog,
  onShowToast,
  userRole = 'admin',
  onLoadAllHistory,
  isLoadingAllHistory = false,
  hasAllHistoryLoaded = false,
  hasOlderHistory = false
}) => {
  const isAdmin = userRole === 'admin';
  const displayActivePeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const activeMonthKey = periodNameToKey(displayActivePeriode);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('ACTIVE');
  const [metodeFilter, setMetodeFilter] = useState<'ALL' | 'Tunai' | 'Transfer' | 'PENYESUAIAN'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'AKTIF' | 'DIREVISI' | 'DIBATALKAN'>('ALL');

  // Modal states
  const [selectedTx, setSelectedTx] = useState<PaymentTransaction | null>(null);
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);

  // Quick cancel prompt state
  const [cancelPromptTx, setCancelPromptTx] = useState<PaymentTransaction | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [cancelAllowClosed, setCancelAllowClosed] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const cancelModalRef = useModalDialog(Boolean(cancelPromptTx), () => {
    setCancelPromptTx(null);
    setCancelError('');
  });

  const availableMonths = useMemo(() => {
    const keys = new Set<string>();
    if (activeMonthKey) keys.add(activeMonthKey);
    transactions.forEach(t => {
      const k = getTxMonthKey(t);
      if (k) keys.add(k);
    });
    return Array.from(keys)
      .sort((a, b) => b.localeCompare(a))
      .map(k => ({
        key: k,
        label: keyToPeriodName(k),
        isActive: k === activeMonthKey
      }));
  }, [transactions, activeMonthKey]);

  const effectiveMonthKey = selectedMonthKey === 'ACTIVE'
    ? activeMonthKey
    : (selectedMonthKey === 'ALL' && isAdmin ? null : (selectedMonthKey === 'ALL' ? activeMonthKey : selectedMonthKey));

  const periodScopedTransactions = useMemo(() => {
    const nonRevisionLogs = transactions.filter(t => !isRevisionLogMethod(t.metode));
    if (!effectiveMonthKey) return nonRevisionLogs;
    return nonRevisionLogs.filter(t => getTxMonthKey(t) === effectiveMonthKey);
  }, [transactions, effectiveMonthKey]);

  const activeTransactions = periodScopedTransactions.filter(t => !t.isCancelled);
  const revisedTransactions = periodScopedTransactions.filter(t => t.isRevised);
  const cancelledTransactions = periodScopedTransactions.filter(t => t.isCancelled);

  const filteredTransactions = periodScopedTransactions.filter(t => {
    const matchesSearch =
      t.noTransaksi.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.idPelanggan.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.namaPelanggan.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesMetode =
      metodeFilter === 'ALL' || String(t.metode || '').toUpperCase() === metodeFilter.toUpperCase();

    let matchesStatus = true;
    if (statusFilter === 'AKTIF') matchesStatus = !t.isCancelled;
    if (statusFilter === 'DIREVISI') matchesStatus = t.isRevised === true;
    if (statusFilter === 'DIBATALKAN') matchesStatus = t.isCancelled === true;

    return matchesSearch && matchesMetode && matchesStatus;
  });

  // Calculate cash in from active transactions only (within selected period)
  const totalDiterima = filteredTransactions
    .filter(t => !t.isCancelled)
    .reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  const selectedPeriodLabel =
    selectedMonthKey === 'ALL'
      ? 'Semua Bulan'
      : effectiveMonthKey
      ? keyToPeriodName(effectiveMonthKey)
      : displayActivePeriode;

  const handleOpenRevision = (t: PaymentTransaction) => {
    setSelectedTx(t);
    setIsRevisionModalOpen(true);
  };

  const cancelTxMonthKey = cancelPromptTx ? getTxMonthKey(cancelPromptTx) : null;
  const cancelIsClosedPeriod = Boolean(cancelTxMonthKey && activeMonthKey && cancelTxMonthKey < activeMonthKey);
  const cancelMinLen = cancelIsClosedPeriod ? 15 : 5;
  const trimmedCancelInput = cancelReasonInput.trim();
  const isQuickCancelDisabled =
    trimmedCancelInput.length < cancelMinLen || (cancelIsClosedPeriod && !cancelAllowClosed);

  const handleOpenCancelPrompt = (t: PaymentTransaction) => {
    setCancelPromptTx(t);
    setCancelReasonInput('');
    setCancelAllowClosed(false);
    setCancelError('');
  };

  const handleConfirmCancelPrompt = () => {
    if (!cancelPromptTx) return;
    if (trimmedCancelInput.length < cancelMinLen) {
      setCancelError(
        cancelIsClosedPeriod
          ? `Transaksi pada periode tertutup (${cancelTxMonthKey}) wajib alasan minimal 15 karakter.`
          : 'Alasan pembatalan wajib diisi minimal 5 karakter.'
      );
      return;
    }
    if (cancelIsClosedPeriod && !cancelAllowClosed) {
      setCancelError(`Centang persetujuan pembatalan periode tertutup (${cancelTxMonthKey}) terlebih dahulu.`);
      return;
    }
    onCancelPayment(
      cancelPromptTx.noTransaksi,
      trimmedCancelInput,
      cancelIsClosedPeriod ? cancelAllowClosed : false
    );
    setCancelPromptTx(null);
    setCancelError('');
  };

  const handleSendWA = (t: PaymentTransaction) => {
    if (t.isCancelled) {
      if (onShowToast) {
        onShowToast('Transaksi ini telah dibatalkan (void). Bukti tidak dapat dikirim.', 'warning', 'Transaksi Dibatalkan');
      }
      return;
    }
    const custMeter = resolveReceiptMeterContext(t, meterRecords, activeMonthKey);
    const txMonthKey = getTxMonthKey(t);
    const txPeriode = (txMonthKey ? keyToPeriodName(txMonthKey) : '') || formatPeriode(settings.periodeAktif) || settings.periodeAktif;
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: t.namaPelanggan,
      idPelanggan: t.idPelanggan,
      periode: txPeriode,
      meterLalu: custMeter?.meterLalu || 0,
      meterKini: custMeter?.meterKini || 0,
      pemakaian: custMeter?.pemakaian || 0,
      tarif: resolveMeterTarif(custMeter, settings.tarifDefault),
      biayaAir: custMeter?.biayaAir || 0,
      tunggakanLalu: custMeter?.tunggakanLalu || 0,
      totalTagihan: t.totalTagihan,
      jumlahBayar: t.jumlahBayar,
      sisaTunggakan: t.sisaTunggakan,
      noTransaksi: t.noTransaksi,
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk
    });
    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Bukti kwitansi untuk ${t.namaPelanggan} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <History className="w-5 h-5 text-cyan-400" />
              <span>Riwayat Pembayaran</span>
            </h2>
            {revisedTransactions.length > 0 && (
              <span className="text-xs bg-amber-500/20 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-full font-semibold flex items-center gap-1">
                <Edit3 className="w-3 h-3" />
                <span>{revisedTransactions.length} Direvisi</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>Buku kas penerimaan & kwitansi kasir. Dilengkapi fitur revisi nominal & pembatalan transaksi salah input.</span>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {isAdmin && onOpenReconciliation && (
            <button
              onClick={onOpenReconciliation}
              className="flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
              title="Cek selisih kas fisik vs sistem"
            >
              <Scale className="w-4 h-4 text-amber-400" />
              <span>Rekonsiliasi Kas</span>
            </button>
          )}

          <button
            onClick={() => setIsLogModalOpen(true)}
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
          >
            <History className="w-4 h-4 text-cyan-400" />
            <span className="hidden sm:inline">Buku Log Revisi</span>
          </button>

          {isAdmin && onOpenAuditLog && (
            <button
              type="button"
              onClick={onOpenAuditLog}
              className="flex items-center gap-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
              title="Buka jejak audit server dari Google Sheets"
            >
              <ScrollText className="w-4 h-4 text-cyan-400" />
              <span className="hidden sm:inline">Log Audit Server</span>
            </button>
          )}

          <div className="bg-slate-900 px-4 py-2 rounded-xl border border-slate-700/70 text-right self-start sm:self-auto">
            <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Kas Masuk ({selectedPeriodLabel})</span>
            <span className="text-lg font-bold font-mono text-emerald-400">
              {formatRupiah(totalDiterima)}
            </span>
          </div>
        </div>
      </div>

      {/* Filter and Search */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        {/* Search & Period Selector */}
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Cari No TRX, ID, atau Nama..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-800/90 border border-slate-700 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-sm text-white placeholder-slate-400 outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 rounded-xl px-3 py-2 text-xs">
            <Calendar className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={selectedMonthKey}
              onChange={(e) => setSelectedMonthKey(e.target.value)}
              className="bg-transparent text-slate-100 font-semibold outline-none cursor-pointer"
            >
              <option value="ACTIVE" className="bg-slate-900">
                {displayActivePeriode} (Bulan Aktif)
              </option>
              {availableMonths
                .filter(m => !m.isActive)
                .map(m => (
                  <option key={m.key} value={m.key} className="bg-slate-900">
                    {m.label}
                  </option>
                ))}
              {isAdmin && (
                <option value="ALL" className="bg-slate-900">
                  Semua Bulan ({transactions.filter(t => !isRevisionLogMethod(t.metode)).length} Trx)
                </option>
              )}
            </select>
          </div>

          {isAdmin && onLoadAllHistory && !hasAllHistoryLoaded && (
            <button
              type="button"
              onClick={onLoadAllHistory}
              disabled={isLoadingAllHistory}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 cursor-pointer ${
                hasOlderHistory
                  ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-800/90 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
              title="Muat seluruh riwayat transaksi (lebih dari 2 bulan lalu) dari Google Sheets"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAllHistory ? 'animate-spin' : ''}`} />
              <span>{isLoadingAllHistory ? 'Memuat...' : 'Muat Semua Riwayat'}</span>
            </button>
          )}
        </div>

        {/* Status & Method Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Status Tabs */}
          <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl border border-slate-700 overflow-x-auto">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'ALL' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Semua ({periodScopedTransactions.length})
            </button>
            <button
              onClick={() => setStatusFilter('AKTIF')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === 'AKTIF' ? 'bg-emerald-600/30 text-emerald-300 font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Aktif ({activeTransactions.length})
            </button>
            {revisedTransactions.length > 0 && (
              <button
                onClick={() => setStatusFilter('DIREVISI')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  statusFilter === 'DIREVISI' ? 'bg-amber-500/30 text-amber-300 font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                Direvisi ({revisedTransactions.length})
              </button>
            )}
            {cancelledTransactions.length > 0 && (
              <button
                onClick={() => setStatusFilter('DIBATALKAN')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  statusFilter === 'DIBATALKAN' ? 'bg-rose-500/30 text-rose-300 font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                Dibatalkan ({cancelledTransactions.length})
              </button>
            )}
          </div>

          {/* Metode filter */}
          <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl border border-slate-700 overflow-x-auto">
            <button
              onClick={() => setMetodeFilter('ALL')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                metodeFilter === 'ALL' ? 'bg-slate-700 text-white' : 'text-slate-400'
              }`}
            >
              Semua Metode
            </button>
            <button
              onClick={() => setMetodeFilter('Tunai')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                metodeFilter === 'Tunai' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
              }`}
            >
              Tunai
            </button>
            <button
              onClick={() => setMetodeFilter('Transfer')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                metodeFilter === 'Transfer' ? 'bg-purple-500/20 text-purple-300' : 'text-slate-400'
              }`}
            >
              Transfer
            </button>
            <button
              onClick={() => setMetodeFilter('PENYESUAIAN')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                metodeFilter === 'PENYESUAIAN' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
              }`}
            >
              Penyesuaian
            </button>
          </div>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-950/70 font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-3 whitespace-nowrap">No Transaksi</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Tanggal & Waktu</th>
                <th className="py-3.5 px-3 whitespace-nowrap">ID</th>
                <th className="py-3.5 px-3 whitespace-nowrap min-w-[130px]">Nama Pelanggan</th>
                <th className="py-3.5 px-3 text-right whitespace-nowrap">Jumlah Bayar</th>
                <th className="py-3.5 px-3 text-right whitespace-nowrap">Sisa Tunggakan</th>
                <th className="py-3.5 px-3 text-center whitespace-nowrap">Metode</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Kasir / Status</th>
                <th className="py-3.5 px-3 text-center whitespace-nowrap">Aksi / Revisi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/60 font-medium">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400 text-xs">
                    Tidak ada riwayat pembayaran yang cocok dengan filter.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((t) => {
                  const isCancelled = t.isCancelled === true;
                  const isRevised = t.isRevised === true;
                  return (
                    <tr
                      key={t.noTransaksi}
                      className={`hover:bg-slate-700/30 transition-colors ${
                        isCancelled ? 'bg-rose-950/20 opacity-70' : ''
                      }`}
                    >
                      <td className="py-3 px-3 font-mono font-bold">
                        <div className="flex flex-col gap-0.5 items-start">
                          <span className={isCancelled ? 'text-slate-400 line-through' : 'text-slate-200'}>
                            {t.noTransaksi}
                          </span>
                          <div className="flex items-center gap-1">
                            {isRevised && (
                              <span
                                onClick={() => handleOpenRevision(t)}
                                className="cursor-pointer text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.2 rounded hover:bg-amber-500/30 transition-colors inline-flex items-center gap-0.5"
                                title={`Direvisi ${t.revisionCount || 1}x: ${t.lastRevisionReason || ''}`}
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                <span>Direvisi</span>
                              </span>
                            )}
                            {isCancelled && (
                              <span className="text-[9px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5">
                                <Ban className="w-2.5 h-2.5" />
                                <span>Dibatalkan</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-400 font-mono">
                        {formatTanggal(t.tanggal)}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-cyan-300">
                        {t.idPelanggan}
                      </td>
                      <td className="py-3 px-3 font-semibold text-white">
                        {t.namaPelanggan}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold">
                        <span className={isCancelled ? 'text-slate-500 line-through' : 'text-emerald-400'}>
                          {formatRupiah(t.jumlahBayar)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-rose-400">
                        {formatRupiah(t.sisaTunggakan)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-700 text-slate-300">
                          {t.metode}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="text-slate-300 block">{t.kasir}</span>
                        {isCancelled && (
                          <span className="text-[10px] text-rose-400 block truncate max-w-[140px]" title={t.cancelReason}>
                            Alasan: {t.cancelReason}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="flex items-center justify-center gap-2 sm:gap-1">
                          {/* Revisi button (Admin only) */}
                          {isAdmin && !isCancelled && (
                            <button
                              onClick={() => handleOpenRevision(t)}
                              className="p-2 sm:p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors"
                              title="Revisi Nominal / Kasir / Keterangan"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Quick Cancel button (Admin only) */}
                          {isAdmin && !isCancelled && (
                            <button
                              onClick={() => handleOpenCancelPrompt(t)}
                              className="p-2 sm:p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 transition-colors"
                              title="Batalkan Transaksi (Void)"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Print Receipt */}
                          <button
                            onClick={() => onPrintReceipt(t)}
                            disabled={isCancelled}
                            className="p-2 sm:p-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Cetak Ulang Kwitansi"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          {/* Send WhatsApp */}
                          <button
                            onClick={() => handleSendWA(t)}
                            disabled={isCancelled}
                            className="p-2 sm:p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Kirim Bukti WA"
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

      {/* Quick Cancel Prompt Modal */}
      {cancelPromptTx && (
        <div
          ref={cancelModalRef}
          role="dialog"
          aria-modal="true"
          aria-label="Batalkan Transaksi Pembayaran"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-800 border-2 border-rose-500/50 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2.5 text-rose-400">
              <Ban className="w-5 h-5 shrink-0" />
              <h4 className="font-bold text-base text-white">Batalkan Transaksi Pembayaran</h4>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Anda akan membatalkan transaksi <strong className="text-white font-mono">{cancelPromptTx.noTransaksi}</strong> atas nama <strong className="text-white">{cancelPromptTx.namaPelanggan}</strong> sebesar <strong className="text-emerald-400 font-mono">{formatRupiah(cancelPromptTx.jumlahBayar)}</strong>.
              Tagihan pelanggan akan otomatis dikembalikan ke saldo semula.
            </p>

            {cancelError && (
              <div className="p-2.5 bg-rose-500/15 border border-rose-500/40 rounded-xl text-[11px] text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{cancelError}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-300">
                  Alasan Pembatalan Transaksi *
                </label>
                <span className={`text-[10px] font-mono ${trimmedCancelInput.length >= cancelMinLen ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {trimmedCancelInput.length}/{cancelMinLen} min
                </span>
              </div>
              <input
                type="text"
                value={cancelReasonInput}
                onChange={(e) => {
                  setCancelReasonInput(e.target.value);
                  if (cancelError) setCancelError('');
                }}
                placeholder={`Contoh: Salah input jumlah (min. ${cancelMinLen} karakter)...`}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-rose-400"
                required
              />
            </div>

            {cancelIsClosedPeriod && (
              <div className="p-3 bg-amber-500/15 border border-amber-500/50 rounded-xl space-y-1.5 text-[11px] text-amber-200">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Transaksi berada pada periode tertutup ({cancelTxMonthKey}).</span>
                </p>
                <label className="flex items-start gap-2 text-amber-100 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={cancelAllowClosed}
                    onChange={(e) => {
                      setCancelAllowClosed(e.target.checked);
                      if (cancelError) setCancelError('');
                    }}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    Saya memahami transaksi ini berada pada periode tertutup ({cancelTxMonthKey}) dan tetap ingin membatalkannya (wajib alasan min. 15 karakter).
                  </span>
                </label>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setCancelPromptTx(null);
                  setCancelError('');
                }}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-700 hover:bg-slate-600 text-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isQuickCancelDisabled}
                onClick={handleConfirmCancelPrompt}
                className="px-4 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white flex items-center gap-1.5"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Ya, Batalkan Transaksi</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Revisi Transaksi */}
      <PaymentRevisionModal
        isOpen={isRevisionModalOpen}
        onClose={() => {
          setIsRevisionModalOpen(false);
          setSelectedTx(null);
        }}
        transaction={selectedTx}
        customerBalance={(() => {
          if (!selectedTx) return undefined;
          const targetUpper = String(selectedTx.idPelanggan || '').trim().toUpperCase();
          const m = meterRecords.find(item => String(item.id || '').trim().toUpperCase() === targetUpper);
          if (m !== undefined) return Math.max(0, Number(m.sisaTagihan) || 0);
          const c = customers.find(item => String(item.id || '').trim().toUpperCase() === targetUpper);
          if (c !== undefined) return Math.max(0, Number(c.tunggakan) || 0);
          return undefined;
        })()}
        settings={settings}
        onSaveRevision={onRevisePayment}
        onCancelTransaction={onCancelPayment}
      />

      {/* Modal Log Revisi */}
      <RevisionLogModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
        meterRecords={meterRecords}
        transactions={transactions}
      />
    </div>
  );
};
