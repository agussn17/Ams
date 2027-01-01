import React, { useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Droplets,
  Receipt,
  ArrowRight,
  CheckCircle2,
  Clock,
  ChevronDown
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, RevisionRequest, SystemSettings, UserRole } from '../../types';
import {
  formatPeriode,
  formatRupiah,
  formatNumber,
  generateWhatsAppMessage,
  generateGroupSummaryWhatsApp,
  resolveMeterTarif,
  safeOpenWhatsApp,
  copyTextToClipboard
} from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { TabKey } from '../Navigation';
import { DashboardSummaryCards } from '../dashboard/DashboardSummaryCards';
import { MyRevisionRequestsPanel } from '../dashboard/MyRevisionRequestsPanel';
import { AdminRevisionRequestsPanel } from '../dashboard/AdminRevisionRequestsPanel';
import { DashboardFieldGuide } from '../dashboard/DashboardFieldGuide';
import { DashboardCustomerStatusList } from '../dashboard/DashboardCustomerStatusList';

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
  const [isMyRequestsOpen, setIsMyRequestsOpen] = useState(() => myPendingCount > 0);
  useEffect(() => {
    if (myPendingCount > 0) {
      setIsMyRequestsOpen(true);
    }
  }, [myPendingCount]);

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
      tarif: resolveMeterTarif(meter, settings.tarifDefault),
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
        <AdminRevisionRequestsPanel
          pendingRequests={pendingRequests}
          getRequestTypeLabel={getRequestTypeLabel}
          getRequestDiffSummary={getRequestDiffSummary}
          onApproveRevisionRequest={onApproveRevisionRequest}
          onRejectRevisionRequest={onRejectRevisionRequest}
        />
      )}

      {/* Status Pengajuan Revisi Saya (Khusus Non-Admin bila ada riwayat pengajuan) */}
      {!isAdmin && myRequests.length > 0 && (
        <MyRevisionRequestsPanel
          myRequests={myRequests}
          myPendingCount={myPendingCount}
          isOpen={isMyRequestsOpen}
          onToggleOpen={() => setIsMyRequestsOpen(prev => !prev)}
          getRequestTypeLabel={getRequestTypeLabel}
          getRequestDiffSummary={getRequestDiffSummary}
        />
      )}

      <DashboardSummaryCards
        isAdmin={isAdmin}
        isPencatat={isPencatat}
        totalPelanggan={totalPelanggan}
        lunasCount={lunasCount}
        belumLunasCount={belumLunasCount}
        recordedMetersCount={recordedMetersCount}
        totalPemakaian={totalPemakaian}
        totalBiayaAir={totalBiayaAir}
        displayPeriode={displayPeriode}
        onOpenReconciliation={onOpenReconciliation}
        totalKasMasuk={totalKasMasuk}
        activePeriodTransactionCount={activePeriodTransactions.length}
        totalTunggakan={totalTunggakan}
        unrecordedMetersCount={unrecordedMetersCount}
        onOpenMeterModal={onOpenMeterModal}
        onNavigate={onNavigate}
      />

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
          <DashboardFieldGuide
            isPencatat={isPencatat}
            displayPeriode={displayPeriode}
            batasLonjakan={settings.batasLonjakan}
            onNavigate={onNavigate}
          />
        )}
        <DashboardCustomerStatusList
          isAdmin={isAdmin}
          isPencatat={isPencatat}
          displayPeriode={displayPeriode}
          unrecordedCustomers={unrecordedCustomers}
          overdueCustomers={overdueCustomers}
          meterMap={meterMap}
          isCopiedGroup={isCopiedGroup}
          onCopyGroupWhatsApp={handleCopyGroupWhatsApp}
          onShareGroupWhatsApp={handleShareGroupWhatsApp}
          onOpenMeterModal={onOpenMeterModal}
          onNavigate={onNavigate}
          onSendReminder={handleSendReminderWA}
          onSelectCustomerForPayment={onSelectCustomerForPayment}
        />
      </div>
    </div>
  );
};
