import React, { useMemo, useState } from 'react';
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
  Gauge
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings, UserRole } from '../../types';
import {
  formatPeriode,
  formatRupiah,
  formatNumber,
  generateWhatsAppMessage,
  generateGroupSummaryWhatsApp,
  safeOpenWhatsApp
} from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';

interface DashboardViewProps {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  onNavigate: (tab: any) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  onOpenMeterModal: (customerId?: string) => void;
  onOpenReconciliation?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  settings,
  customers,
  meterRecords,
  transactions,
  onNavigate,
  onSelectCustomerForPayment,
  onOpenMeterModal,
  onOpenReconciliation,
  onShowToast,
  userRole = 'admin'
}) => {
  const isAdmin = userRole === 'admin';
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const activePeriodTransactions = useMemo(() => {
    return filterTransactionsByPeriod(transactions, displayPeriode).filter(t =>
      !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase())
    );
  }, [transactions, displayPeriode]);

  const meterMap = useMemo(() => new Map(meterRecords.map(m => [m.id, m])), [meterRecords]);

  const customersWithSyncedDebt = useMemo(() => {
    return customers.map(c => {
      const m = meterMap.get(c.id);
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

  const overdueCustomers = [...customersWithSyncedDebt]
    .filter(c => c.tunggakan > 0)
    .sort((a, b) => b.tunggakan - a.tunggakan);

  const handleSendReminderWA = (c: Customer) => {
    const meter = meterRecords.find(m => m.id === c.id);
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
      catatan: settings.catatanStruk
    });

    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Pemberitahuan tagihan untuk ${c.nama} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  const [isCopiedGroup, setIsCopiedGroup] = useState(false);

  const handleCopyGroupWhatsApp = () => {
    const text = generateGroupSummaryWhatsApp(
      customersWithSyncedDebt.map(c => ({ nama: c.nama, totalTagihan: c.tunggakan, sisaTagihan: c.tunggakan })),
      displayPeriode
    );
    navigator.clipboard.writeText(text);
    setIsCopiedGroup(true);
    setTimeout(() => setIsCopiedGroup(false), 2500);
    if (onShowToast) {
      onShowToast('Rekapitulasi tagihan grup telah disalin ke clipboard!', 'success');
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
            className="flex-1 md:flex-initial bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Droplets className="w-4 h-4 shrink-0" />
            <span>Input Meter Cepat</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pembayaran')}
            className="flex-1 md:flex-initial bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>Catat Pembayaran</span>
          </button>
        </div>
      </div>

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
                <span className="truncate">{activePeriodTransactions.length} Transaksi ({displayPeriode})</span>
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
          /* Ringkasan Tugas Petugas (Pengganti Total Kas & Tunggakan) */
          <div className="col-span-2 bg-slate-900 border border-amber-500/30 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[10px] font-bold uppercase tracking-wider">
                  Mode Petugas
                </span>
                <h3 className="text-sm sm:text-base font-bold text-white mt-1.5">
                  Tugas Hari Ini: Catat Meteran &amp; Pembayaran
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {unrecordedMetersCount > 0
                    ? `${unrecordedMetersCount} pelanggan belum dicatat meternya`
                    : 'Semua meter pelanggan periode ini sudah tercatat'}
                  <span className="mx-1.5 text-slate-600">·</span>
                  {belumLunasCount} warga memiliki tagihan berjalan
                </p>
              </div>
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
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
              <button
                type="button"
                onClick={() => onNavigate('pembayaran')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Terima Pembayaran</span>
              </button>
            </div>
          </div>
        )}
      </div>
      {/* Panel Bawah: Status Pelunasan (Admin) / Ringkasan Tugas (Petugas) + Daftar Tagihan Per Warga */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {isAdmin ? (
          /* Status Pelunasan (Khusus Admin) */
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-base text-white flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-cyan-400" />
                  <span>Status Pelunasan</span>
                </h3>
                <span className="text-sm font-mono tabular-nums font-bold text-cyan-400">
                  {lunasPercentage}%
                </span>
              </div>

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
        ) : (
          /* Panel Panduan Tugas Harian (Khusus Petugas — Tanpa Persentase & Total Keuangan) */
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-base text-white flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-amber-400" />
                  <span>Panduan Tugas Petugas</span>
                </h3>
              </div>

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

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                  <CreditCard className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">2. Catat Pembayaran &amp; Struk</p>
                    <p className="text-slate-400 mt-0.5">
                      Klik tombol Bayar pada warga yang membayar lalu kirim kwitansi WhatsApp.
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">3. Cek Tagihan Per Warga</p>
                    <p className="text-slate-400 mt-0.5">
                      Gunakan menu Pelanggan atau daftar di samping untuk melihat tagihan individu.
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
                    <strong className="text-white">Teliti Sebelum Simpan:</strong> Akun Petugas tidak memiliki akses tombol Revisi—jika terlanjur salah input angka meter atau nominal bayar, segera hubungi Admin untuk koreksi.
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
        {/* Daftar Pelanggan Menunggak (Tagihan Individu Per Warga — Admin & Petugas) */}
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-base text-white flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400" />
                <span>{isAdmin ? 'Daftar Pelanggan Menunggak' : 'Tagihan Individu Warga (Belum Lunas)'}</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isAdmin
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

              <button
                type="button"
                onClick={() => onNavigate('pelanggan')}
                className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 ml-1 cursor-pointer whitespace-nowrap"
              >
                <span>Semua Pelanggan</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {overdueCustomers.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-800 rounded-xl">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
              Seluruh pelanggan telah melunasi tagihan periode ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
              {overdueCustomers.slice(0, 6).map((c) => {
                const mRec = meterRecords.find(m => m.id === c.id);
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
                        className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors cursor-pointer"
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
