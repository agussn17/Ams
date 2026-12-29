import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  Droplets,
  CreditCard,
  AlertCircle,
  TrendingUp,
  Receipt,
  ArrowRight,
  Send,
  CheckCircle2,
  Clock,
  Copy,
  Check,
  Scale,
  ClipboardList,
  Gauge,
  FileEdit,
  XCircle,
  ChevronDown
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, RevisionRequest, SystemSettings, UserRole } from '../../types';
import {
  formatPeriode,
  formatRupiah,
  formatNumber,
  generateWhatsAppMessage,
  generateGroupSummaryWhatsApp,
  safeOpenWhatsApp,
  copyTextToClipboard
} from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { TabKey } from '../Navigation';

interface DashboardViewProps {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  revisionRequests?: RevisionRequest[];
  onApproveRevisionRequest?: (idAjuan: string, catatanAdmin?: string) => void;
  onRejectRevisionRequest?: (idAjuan: string, catatanAdmin?: string) => void;
  onNavigate: (tab: TabKey) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  onOpenMeterModal: (customerId?: string) => void;
  onOpenReconciliation?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
  currentUsername?: string;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  settings,
  customers,
  meterRecords,
  transactions,
  revisionRequests = [],
  onApproveRevisionRequest,
  onRejectRevisionRequest,
  onNavigate,
  onSelectCustomerForPayment,
  onOpenMeterModal,
  onOpenReconciliation,
  onShowToast,
  userRole = 'admin',
  currentUsername
}) => {
  const isAdmin = userRole === 'admin';
  const isPencatat = userRole === 'pencatat';
  const pendingRequests = useMemo(
    () => revisionRequests.filter(r => r.status === 'PENDING'),
    [revisionRequests]
  );
  const myRequests = useMemo(() => {
    if (!currentUsername) return revisionRequests;
    const lowerUser = currentUsername.trim().toLowerCase();
    return revisionRequests.filter(
      r => String(r.pemohonUsername || '').trim().toLowerCase() === lowerUser
    );
  }, [revisionRequests, currentUsername]);
  const myPendingCount = useMemo(
    () => myRequests.filter(r => r.status === 'PENDING').length,
    [myRequests]
  );
  const [isCollectionAccordionOpen, setIsCollectionAccordionOpen] = useState(false);
  const [isGuideAccordionOpen, setIsGuideAccordionOpen] = useState(false);
  const [isMyRequestsOpen, setIsMyRequestsOpen] = useState(() => myPendingCount > 0);
  useEffect(() => {
    if (myPendingCount > 0) {
      setIsMyRequestsOpen(true);
    }
  }, [myPendingCount]);
  const [reviewingAction, setReviewingAction] = useState<{
    idAjuan: string;
    mode: 'approve' | 'reject';
    catatan: string;
  } | null>(null);

  const getRequestTypeLabel = (tipe: RevisionRequest['tipe']) => {
    switch (tipe) {
      case 'REVISI_METER': return 'Revisi Meter';
      case 'RESET_METER': return 'Batal Catat Meter';
      case 'REVISI_BAYAR': return 'Revisi Pembayaran';
      case 'BATAL_BAYAR': return 'Batal Transaksi';
      default: return tipe;
    }
  };

  const getRequestDiffSummary = (req: RevisionRequest) => {
    const oldData = req.dataLama || {};
    const newData = req.dataBaru || {};
    if (req.tipe === 'REVISI_METER') {
      const oldLalu = Number(oldData.meterLalu);
      const newLalu = Number(newData.meterLalu);
      const oldKini = Number(oldData.meterKini);
      const newKini = Number(newData.meterKini);
      const laluPart = Number.isFinite(oldLalu) && Number.isFinite(newLalu) && oldLalu !== newLalu
        ? `Lalu ${formatNumber(oldLalu)}→${formatNumber(newLalu)}, `
        : '';
      return `${laluPart}Kini ${formatNumber(Number.isFinite(oldKini) ? oldKini : 0)} → ${formatNumber(Number.isFinite(newKini) ? newKini : 0)} m³`;
    }
    if (req.tipe === 'RESET_METER') {
      const oldKini = Number(oldData.meterKini);
      return `Meter ${formatNumber(Number.isFinite(oldKini) ? oldKini : 0)} m³ → Belum Dicatat`;
    }
    if (req.tipe === 'REVISI_BAYAR') {
      const oldAmt = Number(oldData.jumlahBayar) || 0;
      const newAmt = Number(newData.jumlahBayar) || 0;
      const oldMethod = String(oldData.metode || '-');
      const newMethod = String(newData.metode || '-');
      return `${formatRupiah(oldAmt)} (${oldMethod}) → ${formatRupiah(newAmt)} (${newMethod})`;
    }
    if (req.tipe === 'BATAL_BAYAR') {
      const oldAmt = Number(oldData.jumlahBayar) || 0;
      const oldMethod = String(oldData.metode || '-');
      return `Batalkan ${formatRupiah(oldAmt)} (${oldMethod})`;
    }
    return '';
  };

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const activePeriodTransactions = useMemo(() => {
    return filterTransactionsByPeriod(transactions, displayPeriode).filter(t =>
      !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase())
    );
  }, [transactions, displayPeriode]);

  const meterMap = useMemo(() => {
    const map = new Map<string, (typeof meterRecords)[number]>();
    meterRecords.forEach(m => {
      const key = String(m.id || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, m);
    });
    return map;
  }, [meterRecords]);

  const customersWithSyncedDebt = useMemo(() => {
    return customers.map(c => {
      const m = meterMap.get(String(c.id || '').trim().toUpperCase());
      const effectiveTunggakan = m ? Math.max(0, Number(m.sisaTagihan) || 0) : Math.max(0, Number(c.tunggakan) || 0);
      return {
        ...c,
        tunggakan: effectiveTunggakan,
        status: (effectiveTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS') as 'LUNAS' | 'BELUM LUNAS'
      };
    });
  }, [customers, meterMap]);

  const totalPelanggan = customersWithSyncedDebt.length;
  const lunasCount = customersWithSyncedDebt.filter(c => c.status === 'LUNAS').length;
  const belumLunasCount = customersWithSyncedDebt.filter(c => c.status === 'BELUM LUNAS').length;

  const recordedMetersCount = meterRecords.filter(m => m.isRecorded).length;
  const unrecordedMetersCount = Math.max(0, totalPelanggan - recordedMetersCount);

  const totalPemakaian = meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
  const totalBiayaAir = meterRecords.reduce((acc, m) => acc + (m.biayaAir || 0), 0);
  const totalTagihanBerjalan = meterRecords.reduce((acc, m) => acc + (m.totalTagihan || 0), 0);
  const totalKasMasuk = activePeriodTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
  const totalTunggakan = customersWithSyncedDebt.reduce((acc, c) => acc + c.tunggakan, 0);

  const lunasPercentage = totalPelanggan > 0 ? Math.round((lunasCount / totalPelanggan) * 100) : 0;

  const overdueCustomers = useMemo(
    () =>
      [...customersWithSyncedDebt]
        .filter(c => c.tunggakan > 0)
        .sort((a, b) => b.tunggakan - a.tunggakan),
    [customersWithSyncedDebt]
  );

  const unrecordedCustomers = useMemo(
    () => customersWithSyncedDebt.filter(c => !meterMap.get(String(c.id || '').trim().toUpperCase())?.isRecorded),
    [customersWithSyncedDebt, meterMap]
  );

  const handleSendReminderWA = (c: Customer) => {
    const meter = meterMap.get(String(c.id || '').trim().toUpperCase());
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: c.nama,
      idPelanggan: c.id,
      periode: displayPeriode,
      meterLalu: meter ? meter.meterLalu : c.meterAwal,
      meterKini: meter ? meter.meterKini : c.meterAwal,
      pemakaian: meter ? meter.pemakaian : 0,
      tarif: meter?.tarif && meter.tarif > 0 ? meter.tarif : settings.tarifDefault,
      biayaAir: meter ? meter.biayaAir : 0,
      tunggakanLalu: meter ? meter.tunggakanLalu : c.tunggakan,
      totalTagihan: meter ? meter.totalTagihan : c.tunggakan,
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk,
      usageOnly: isPencatat
    });

    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Pemberitahuan tagihan untuk ${c.nama} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  const [isCopiedGroup, setIsCopiedGroup] = useState(false);

  const handleCopyGroupWhatsApp = async () => {
    const text = generateGroupSummaryWhatsApp(
      customersWithSyncedDebt.map(c => ({ nama: c.nama, totalTagihan: c.tunggakan, sisaTagihan: c.tunggakan })),
      displayPeriode
    );
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setIsCopiedGroup(true);
      setTimeout(() => setIsCopiedGroup(false), 2500);
      if (onShowToast) {
        onShowToast('Rekapitulasi tagihan grup telah disalin ke clipboard!', 'success');
      }
    } else if (onShowToast) {
      onShowToast('Gagal menyalin rekapitulasi ke clipboard di perangkat ini.', 'error');
    }
  };

  const handleShareGroupWhatsApp = () => {
    const text = generateGroupSummaryWhatsApp(
      customersWithSyncedDebt.map(c => ({ nama: c.nama, totalTagihan: c.tunggakan, sisaTagihan: c.tunggakan })),
      displayPeriode
    );
    safeOpenWhatsApp(text);
    if (onShowToast) {
      onShowToast('Rekapitulasi tagihan grup telah disalin & diarahkan ke WhatsApp.', 'info');
    }
  };
  return (
    <div className="space-y-6">
      {/* Header Ringkasan Periode */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-cyan-400">
            {isAdmin ? 'Ringkasan Operasional & Keuangan' : 'Ringkasan Tugas Lapangan'}
          </p>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-0.5">
            {settings.namaUsaha}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Periode <span className="text-slate-200 font-medium">{displayPeriode}</span>
            <span className="mx-2 text-slate-600">·</span>
            Tarif <span className="font-mono tabular-nums text-cyan-400 font-medium">{formatRupiah(settings.tarifDefault)} / m³</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <button
            type="button"
            onClick={() => onOpenMeterModal()}
            className="flex-1 md:flex-initial bg-cyan-700 hover:bg-cyan-600 text-white font-semibold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Droplets className="w-4 h-4 shrink-0" />
            <span>Input Meter Cepat</span>
          </button>
          {!isPencatat && (
            <button
              type="button"
              onClick={() => onNavigate('pembayaran')}
              className="flex-1 md:flex-initial bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span>Catat Pembayaran</span>
            </button>
          )}
        </div>
      </div>

      {/* Antrean Persetujuan Revisi (Khusus Admin bila ada PENDING) */}
      {isAdmin && pendingRequests.length > 0 && (
        <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                <FileEdit className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white">
                  Antrean Persetujuan Revisi
                </h3>
                <p className="text-[11px] text-slate-400">
                  {pendingRequests.length} pengajuan dari petugas menunggu tinjauan Admin
                </p>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
              {pendingRequests.length} Menunggu ACC
            </span>
          </div>

          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
            {pendingRequests.map((req) => {
              const isReviewing = reviewingAction?.idAjuan === req.idAjuan;
              const isDangerType = req.tipe === 'RESET_METER' || req.tipe === 'BATAL_BAYAR';
              return (
                <div key={req.idAjuan} className="p-3.5 bg-slate-950/60 space-y-2.5">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${
                          isDangerType
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                        }`}>
                          {getRequestTypeLabel(req.tipe)}
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          {req.targetId}
                        </span>
                        <span className="text-xs font-semibold text-slate-200">
                          {req.namaPelanggan}
                        </span>
                      </div>

                      <p className="text-xs font-mono text-amber-300 font-semibold">
                        {getRequestDiffSummary(req)}
                      </p>

                      <p className="text-[11px] text-slate-300">
                        <span className="text-slate-400">Alasan:</span> {req.alasan}
                      </p>

                      <p className="text-[11px] text-slate-400">
                        Diajukan oleh <strong className="text-slate-200">{req.pemohonNama}</strong>{' '}
                        <span className="uppercase text-[10px] text-slate-500">({req.pemohonRole})</span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span>{req.timestamp}</span>
                      </p>
                    </div>

                    {!isReviewing && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setReviewingAction({ idAjuan: req.idAjuan, mode: 'approve', catatan: '' })}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Setujui</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewingAction({ idAjuan: req.idAjuan, mode: 'reject', catatan: '' })}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {isReviewing && reviewingAction && (
                    <div className={`p-3 rounded-xl border space-y-2 ${
                      reviewingAction.mode === 'approve'
                        ? 'bg-emerald-500/10 border-emerald-500/30'
                        : 'bg-rose-500/10 border-rose-500/30'
                    }`}>
                      <p className="text-xs font-semibold text-white">
                        {reviewingAction.mode === 'approve'
                          ? 'Konfirmasi Setujui Pengajuan Revisi'
                          : 'Konfirmasi Tolak Pengajuan Revisi'}
                      </p>
                      <input
                        type="text"
                        placeholder="Catatan Admin (opsional)..."
                        value={reviewingAction.catatan}
                        onChange={(e) => setReviewingAction({ ...reviewingAction, catatan: e.target.value })}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-500"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setReviewingAction(null)}
                          className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const note = reviewingAction.catatan.trim();
                            if (reviewingAction.mode === 'approve') {
                              onApproveRevisionRequest?.(req.idAjuan, note || undefined);
                            } else {
                              onRejectRevisionRequest?.(req.idAjuan, note || undefined);
                            }
                            setReviewingAction(null);
                          }}
                          className={`px-3.5 py-1 rounded-lg text-xs font-bold text-white cursor-pointer ${
                            reviewingAction.mode === 'approve'
                              ? 'bg-emerald-700 hover:bg-emerald-600'
                              : 'bg-rose-600 hover:bg-rose-500'
                          }`}
                        >
                          {reviewingAction.mode === 'approve' ? 'Ya, Setujui & Terapkan' : 'Ya, Tolak Pengajuan'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Status Pengajuan Revisi Saya (Khusus Non-Admin bila ada riwayat pengajuan) */}
      {!isAdmin && myRequests.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setIsMyRequestsOpen(prev => !prev)}
            aria-expanded={isMyRequestsOpen}
            className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                <FileEdit className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-white">
                  Status Pengajuan Revisi Saya
                </h3>
                <p className="text-[11px] text-slate-400 truncate mt-0.5">
                  Pantau status tinjauan Admin atas koreksi yang Anda ajukan
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {myPendingCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
                  {myPendingCount} Menunggu ACC
                </span>
              )}
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                  isMyRequestsOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {isMyRequestsOpen && (
          <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-3 border-t border-slate-800">
          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
            {myRequests.slice(0, 5).map((req) => (
              <div key={req.idAjuan} className="p-3 bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-white">{getRequestTypeLabel(req.tipe)}</span>
                    <span className="font-mono text-cyan-400 font-bold">{req.targetId}</span>
                    <span className="text-slate-300">· {req.namaPelanggan}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-300">{getRequestDiffSummary(req)}</p>
                  {req.catatanAdmin && (
                    <p className="text-[11px] text-amber-300">
                      Catatan Admin: {req.catatanAdmin}
                    </p>
                  )}
                </div>

                <span className={`self-start sm:self-center shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                  req.status === 'PENDING'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : req.status === 'APPROVED'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                }`}>
                  {req.status === 'PENDING' ? 'Menunggu ACC' : req.status === 'APPROVED' ? 'Disetujui' : 'Ditolak'}
                </span>
              </div>
            ))}
          </div>
          </div>
          )}
        </div>
      )}

      {/* KPI Cards: 2 kolom di HP, 4 kolom sejajar di Desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Pelanggan (Admin & Petugas) */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Total Pelanggan</span>
            <div className="w-8 h-8 rounded-lg bg-slate-800 text-blue-400 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-white mt-3 font-mono tabular-nums">
            {formatNumber(totalPelanggan)}
          </p>
          {isAdmin ? (
            <p className="mt-2 text-xs text-slate-400">
              <span className="text-emerald-400 font-medium">{lunasCount} Lunas</span>
              <span className="mx-1.5 text-slate-600">·</span>
              <span className="text-rose-400 font-medium">{belumLunasCount} Nunggak</span>
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-400">
              <span className="text-cyan-400 font-medium">{recordedMetersCount}</span> dari {totalPelanggan} meter tercatat
            </p>
          )}
        </div>

        {/* Total Pemakaian Air (Admin & Petugas) */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Total Pemakaian Air</span>
            <div className="w-8 h-8 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
              <Droplets className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-cyan-400 mt-3 font-mono tabular-nums">
            {formatNumber(totalPemakaian)} <span className="text-sm font-normal text-slate-400">m³</span>
          </p>
          {isAdmin ? (
            <p className="mt-2 text-xs text-slate-400 truncate font-mono tabular-nums">
              Biaya: {formatRupiah(totalBiayaAir)}
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-400 truncate">
              Periode {displayPeriode}
            </p>
          )}
        </div>

        {isAdmin ? (
          <>
            {/* Total Kas Masuk (Khusus Admin) */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">Total Kas Masuk</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onOpenReconciliation && (
                    <button
                      type="button"
                      onClick={onOpenReconciliation}
                      className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                      title="Sesuaikan kas fisik"
                    >
                      <Scale className="w-3 h-3 text-emerald-400" />
                      <span className="hidden sm:inline">Koreksi</span>
                    </button>
                  )}
                  <div className="w-8 h-8 rounded-lg bg-slate-800 text-emerald-400 flex items-center justify-center">
                    <CreditCard className="w-4 h-4" />
                  </div>
                </div>
              </div>
              <p className="text-lg sm:text-2xl font-bold text-emerald-400 mt-3 font-mono tabular-nums">
                {formatRupiah(totalKasMasuk)}
              </p>
              <p className="mt-2 text-xs text-slate-400 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{activePeriodTransactions.length} Transaksi · Bulan Ini</span>
              </p>
            </div>

            {/* Total Sisa Tunggakan (Khusus Admin) */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">Total Sisa Tunggakan</span>
                <div className="w-8 h-8 rounded-lg bg-slate-800 text-rose-400 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-4 h-4" />
                </div>
              </div>
              <p className="text-lg sm:text-2xl font-bold text-rose-400 mt-3 font-mono tabular-nums">
                {formatRupiah(totalTunggakan)}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                <span className="text-rose-400 font-medium">{belumLunasCount} Pelanggan</span> belum lunas
              </p>
            </div>
          </>
        ) : (
          /* Ringkasan Tugas Petugas / Pencatat (Pengganti Total Kas & Tunggakan) */
          <div className={`col-span-2 bg-slate-900 border rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3 ${
            isPencatat ? 'border-teal-500/30' : 'border-amber-500/30'
          }`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wider ${
                  isPencatat
                    ? 'bg-teal-500/15 text-teal-400 border-teal-500/30'
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                }`}>
                  {isPencatat ? 'Mode Pencatat' : 'Mode Petugas'}
                </span>
                <h3 className="text-sm sm:text-base font-bold text-white mt-1.5">
                  {isPencatat
                    ? 'Tugas Hari Ini: Catat Meteran Air'
                    : 'Tugas Hari Ini: Catat Meteran & Pembayaran'}
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {totalPelanggan === 0
                    ? 'Memuat data pelanggan periode ini...'
                    : unrecordedMetersCount > 0
                    ? `${unrecordedMetersCount} pelanggan belum dicatat meternya`
                    : 'Semua meter pelanggan periode ini sudah tercatat'}
                  {!isPencatat && totalPelanggan > 0 && (
                    <>
                      <span className="mx-1.5 text-slate-600">·</span>
                      {belumLunasCount} warga memiliki tagihan berjalan
                    </>
                  )}
                </p>
              </div>
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isPencatat ? 'bg-teal-500/15 text-teal-400' : 'bg-amber-500/15 text-amber-400'
              }`}>
                <ClipboardList className="w-5 h-5" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenMeterModal()}
                className="px-3 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Gauge className="w-3.5 h-3.5" />
                <span>Mulai Input Meter</span>
              </button>
              {!isPencatat && (
                <button
                  type="button"
                  onClick={() => onNavigate('pembayaran')}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Terima Pembayaran</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {/* Panel Bawah: Status Pelunasan (Admin) / Ringkasan Tugas (Petugas) + Daftar Tagihan Per Warga */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {isAdmin ? (
          /* Status Pelunasan (Khusus Admin) */
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setIsCollectionAccordionOpen(prev => !prev)}
              aria-expanded={isCollectionAccordionOpen}
              className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <h3 className="font-semibold text-base text-white truncate">
                  Pelunasan
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm font-mono tabular-nums font-bold text-cyan-400">
                  {lunasPercentage}%
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                    isCollectionAccordionOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            {isCollectionAccordionOpen && (
            <div className="px-5 pb-5 pt-4 border-t border-slate-800 space-y-4">
              <div className="space-y-4">

              <div className="space-y-2">
                <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="bg-gradient-to-r from-cyan-500 to-emerald-500 h-full rounded-full transition-all duration-500"
                    style={{ width: `${lunasPercentage}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {lunasCount} Lunas
                  </span>
                  <span className="flex items-center gap-1 text-rose-400 font-medium">
                    <Clock className="w-3.5 h-3.5" />
                    {belumLunasCount} Belum Lunas
                  </span>
                </div>
              </div>

              <div className="border-t border-slate-800 pt-4 space-y-2.5 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Total Tagihan Berjalan</span>
                  <span className="font-mono tabular-nums font-semibold text-white">
                    {formatRupiah(totalTagihanBerjalan)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Kas Diterima ({displayPeriode})</span>
                  <span className="font-mono tabular-nums font-semibold text-emerald-400">
                    {formatRupiah(totalKasMasuk)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Sisa Piutang</span>
                  <span className="font-mono tabular-nums font-semibold text-rose-400">
                    {formatRupiah(totalTunggakan)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('laporan')}
              className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>Buka Laporan Lengkap</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            </div>
            )}
          </div>
        ) : (
          /* Panel Panduan Tugas Harian (Khusus Petugas — Tanpa Persentase & Total Keuangan) */
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setIsGuideAccordionOpen(prev => !prev)}
              aria-expanded={isGuideAccordionOpen}
              className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-800 text-amber-400 flex items-center justify-center shrink-0">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm text-white">
                    {isPencatat ? 'Panduan Tugas Pencatat' : 'Panduan Tugas Petugas'}
                  </h3>
                  <p className="text-xs text-slate-400 truncate mt-0.5">
                    Klik untuk lihat langkah &amp; tips lapangan
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                  isGuideAccordionOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isGuideAccordionOpen && (
            <div className="px-5 pb-5 pt-4 border-t border-slate-800 space-y-4">
              <div className="space-y-4">

              <div className="space-y-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                  <Gauge className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">1. Catat Meteran Warga</p>
                    <p className="text-slate-400 mt-0.5">
                      Masukkan angka meter terbaru untuk periode {displayPeriode}.
                    </p>
                  </div>
                </div>

                {!isPencatat && (
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                    <CreditCard className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">2. Catat Pembayaran &amp; Struk</p>
                      <p className="text-slate-400 mt-0.5">
                        Klik tombol Bayar pada warga yang membayar lalu kirim kwitansi WhatsApp.
                      </p>
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">{isPencatat ? '2. Cek Status Warga' : '3. Cek Tagihan Per Warga'}</p>
                    <p className="text-slate-400 mt-0.5">
                      Gunakan menu Pelanggan atau daftar di bawah untuk melihat rincian per warga.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 text-xs">
                <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Tips Praktis Lapangan</span>
                </p>
                <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                  <li>
                    <strong className="text-white">Salah Input? Ajukan Revisi:</strong> Jika terlanjur salah mencatat {isPencatat ? 'angka meter' : 'angka meter atau nominal pembayaran'}, klik tombol <strong className="text-white">Ajukan Revisi</strong> agar Admin meninjau dan menyetujui perubahan.
                  </li>
                  <li>
                    <strong className="text-white">Cek Peringatan Lonjakan:</strong> Periksa ulang digit meteran jika muncul peringatan pemakaian tinggi (&gt; {settings.batasLonjakan || 40} m³) agar tidak kelebihan angka nol.
                  </li>
                  <li>
                    <strong className="text-white">Lampirkan Foto Meteran:</strong> Biasakan memotret angka meter fisik saat mencatat agar tersedia bukti visual jika perlu dicek Admin.
                  </li>
                </ul>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('pelanggan')}
              className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>Lihat Daftar Pelanggan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            </div>
            )}
          </div>
        )}
        {/* Daftar Pelanggan Menunggak (Admin & Petugas) / Meter Belum Dicatat (Pencatat) */}
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-base text-white flex items-center gap-2">
                {isPencatat ? (
                  <Gauge className="w-4 h-4 text-cyan-400" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-400" />
                )}
                <span>
                  {isPencatat
                    ? 'Daftar Meter Belum Dicatat'
                    : isAdmin
                    ? 'Daftar Pelanggan Menunggak'
                    : 'Tagihan Individu Warga (Belum Lunas)'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isPencatat
                  ? `Warga yang belum diinput angka meternya periode ${displayPeriode}`
                  : isAdmin
                  ? 'Diurutkan berdasarkan nilai tunggakan tertinggi'
                  : 'Daftar tagihan per warga untuk penagihan di lapangan'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyGroupWhatsApp}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                      isCopiedGroup
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                    }`}
                  >
                    {isCopiedGroup ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Salin List WA</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleShareGroupWhatsApp}
                    className="p-2 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-xl transition-colors cursor-pointer"
                    title="Kirim Ringkasan ke Grup WhatsApp"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              {isPencatat ? (
                <button
                  type="button"
                  onClick={() => onOpenMeterModal()}
                  className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 ml-1 cursor-pointer whitespace-nowrap"
                >
                  <span>Semua Meter</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('pelanggan')}
                  className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 ml-1 cursor-pointer whitespace-nowrap"
                >
                  <span>Semua Pelanggan</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {isPencatat ? (
            unrecordedCustomers.length === 0 ? (
              <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-800 rounded-xl">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                Seluruh pelanggan sudah dicatat meternya pada periode ini.
              </div>
            ) : (
              <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
                {unrecordedCustomers.slice(0, 6).map((c) => (
                  <div
                    key={c.id}
                    className="p-3 sm:px-4 bg-slate-900/50 hover:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <span className="font-mono text-xs font-bold text-cyan-400 w-11 shrink-0">
                        {c.id}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm text-white break-words">
                          {c.nama}
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                          Meter Awal: {formatNumber(c.meterAwal)} m³
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <span className="text-[10px] font-semibold uppercase text-amber-400/90">
                        BELUM INPUT
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenMeterModal(c.id)}
                        className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Catat
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : overdueCustomers.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-800 rounded-xl">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
              Seluruh pelanggan telah melunasi tagihan periode ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
              {overdueCustomers.slice(0, 6).map((c) => {
                const mRec = meterMap.get(String(c.id || '').trim().toUpperCase());
                return (
                  <div
                    key={c.id}
                    className="p-3 sm:px-4 bg-slate-900/50 hover:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <span className="font-mono text-xs font-bold text-cyan-400 w-11 shrink-0">
                        {c.id}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm text-white break-words">
                          {c.nama}
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                          Meter: {formatNumber(c.meterAwal)}
                          {mRec ? ` → ${formatNumber(mRec.meterKini)}` : ''} m³
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <div className="text-right">
                        <p className="font-mono tabular-nums font-bold text-sm text-rose-400">
                          {formatRupiah(c.tunggakan)}
                        </p>
                        <span className="text-[10px] font-semibold uppercase text-rose-400/90">
                          {c.status}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSendReminderWA(c)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 transition-colors cursor-pointer"
                        title="Kirim Tagihan WhatsApp"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectCustomerForPayment(c.id)}
                        className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Bayar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
