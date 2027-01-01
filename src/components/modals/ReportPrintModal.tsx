import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Printer } from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../../types';
import { formatPeriode, formatTanggal, formatRupiah, formatNumber, isRevisionLogMethod } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { useModalDialog } from '../../hooks/useModalDialog';

export function isReconstructedSubtitle(subtitle?: string): boolean {
  return Boolean(subtitle && /rekonstruksi/i.test(subtitle));
}

export function resolvePrintRemainingBalance(m: MeterRecord, cust: Customer | undefined): number {
  if (cust && cust.tunggakan !== undefined && cust.tunggakan !== null && Number.isFinite(Number(cust.tunggakan))) {
    return Math.max(0, Number(cust.tunggakan) || 0);
  }
  if (m.sisaTagihan !== undefined && m.sisaTagihan !== null && Number.isFinite(Number(m.sisaTagihan))) {
    return Math.max(0, Number(m.sisaTagihan) || 0);
  }
  return Math.max(0, Number(m.totalTagihan) || 0);
}

interface ReportPrintModalProps {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  subtitle?: string;
  onClose: () => void;
}

export const ReportPrintModal: React.FC<ReportPrintModalProps> = ({
  settings,
  customers,
  meterRecords,
  transactions,
  subtitle,
  onClose
}) => {
  useModalDialog(true, onClose);
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    document.body.classList.add('printing-report');
    return () => {
      document.body.classList.remove('printing-report');
    };
  }, []);
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const periodTransactions = filterTransactionsByPeriod(transactions, displayPeriode);
  const activeTransactions = periodTransactions.filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode));
  const totalPemakaian = meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
  const totalBiayaAir = meterRecords.reduce((acc, m) => acc + (m.biayaAir || 0), 0);
  const totalTunggakanLalu = meterRecords.reduce((acc, m) => acc + (m.tunggakanLalu || 0), 0);
  const totalTagihan = meterRecords.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
  const totalTerbayar = meterRecords.reduce((acc, m) => acc + Math.max(0, m.terbayar || 0), 0);
  const totalKasMasuk = activeTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
  const isReconstructed = isReconstructedSubtitle(subtitle);
  const totalSisaPiutang = meterRecords.reduce((acc, m) => {
    const cust = customers.find(c => c.id === m.id);
    return acc + resolvePrintRemainingBalance(m, cust);
  }, 0);

  const [pdfError, setPdfError] = React.useState('');

  const handleDownloadPDF = async () => {
    setPdfError('');
    try {
      const { exportLaporanToPDF } = await import('../../utils/pdfGenerator');
      exportLaporanToPDF(settings, customers, meterRecords, periodTransactions, subtitle ? { subtitle } : undefined);
    } catch {
      setPdfError('Modul ekspor PDF gagal dimuat. Pastikan koneksi tersedia lalu coba lagi.');
    }
  };

  const handleBrowserPrint = () => {
    window.print();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      className="print-report-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div className="print-report-shell bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-5xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden my-auto">
        {/* Header Action Bar */}
        <div className="no-print p-4 bg-slate-800/90 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <span>Preview Cetak Laporan (A4)</span>
            </h3>
            <p className="text-xs text-slate-400">
              Periode: <strong className="text-cyan-400">{displayPeriode}</strong> • {customers.length} Pelanggan
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadPDF}
              className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-md shadow-cyan-600/30 transition-all active:scale-95 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download File PDF (.pdf)</span>
            </button>

            <button
              onClick={handleBrowserPrint}
              className="bg-slate-700 hover:bg-slate-600 text-white font-semibold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Dialog</span>
            </button>

            <button
              onClick={onClose}
              aria-label="Tutup preview cetak"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {pdfError && (
          <div role="alert" className="no-print px-4 py-2 bg-rose-950/90 border-b border-rose-500/40 text-rose-200 text-xs font-medium">
            {pdfError}
          </div>
        )}

        {/* Scrollable Printable Document Paper */}
        <div className="print-report-scroll p-4 sm:p-6 overflow-y-auto bg-slate-950 flex justify-center">
          <div
            id="printable-report"
            className="bg-white text-slate-900 w-full max-w-4xl p-6 sm:p-8 rounded-xl shadow-2xl text-[11px] print:p-0 print:shadow-none print:w-full"
          >
            {/* Kop Surat Laporan */}
            <div className="border-b-2 border-slate-900 pb-3 mb-4">
              <div className="flex justify-between items-start">
                <div>
                  <h1 className="text-lg font-black tracking-wide text-slate-950 uppercase">
                    {settings.namaUsaha}
                  </h1>
                  <p className="text-[11px] text-slate-600">
                    {settings.alamatUsaha} • Kontak/WA: {settings.kontakHp}
                  </p>
                </div>
                <div className="text-right">
                  <span className="inline-block bg-slate-100 text-slate-800 text-[10px] font-bold px-2 py-0.5 rounded border border-slate-300 uppercase">
                    Rekapitulasi Bulanan
                  </span>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Periode: <strong className="text-slate-900">{displayPeriode}</strong>
                  </p>
                  {subtitle && (
                    <p className="text-[9px] text-slate-500 italic">{subtitle}</p>
                  )}
                </div>
              </div>
              <h2 className="text-sm font-bold text-center mt-3 text-cyan-800 tracking-wide uppercase">
                Laporan Tagihan & Pemakaian Air Warga
              </h2>
            </div>

            {/* Ringkasan Finansial Singkat */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-200 text-[10px]">
              <div>
                <span className="text-slate-500 block">Tarif Air</span>
                <span className="font-bold font-mono text-slate-900">{formatRupiah(settings.tarifDefault)} / m³</span>
              </div>
              <div>
                <span className="text-slate-500 block">Total Pemakaian</span>
                <span className="font-bold font-mono text-slate-900">
                  {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Total Tagihan Berjalan</span>
                <span className="font-bold font-mono text-slate-900">{formatRupiah(totalTagihan)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Kas Masuk / Diterima</span>
                <span className="font-bold font-mono text-emerald-700">{formatRupiah(totalKasMasuk)}</span>
              </div>
            </div>

            {isReconstructed && (
              <div className="mb-4 px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-[10px] italic">
                Catatan: Kolom Pemakaian (m³) dan Biaya Air tidak tersedia (ditandai &ldquo;—&rdquo;) karena laporan direkonstruksi dari riwayat pembayaran tanpa snapshot arsip tutup periode.
              </div>
            )}

            {/* Tabel Data Rekapitulasi */}
            <div className="overflow-x-auto border border-slate-300 rounded-lg mb-6">
              <table className="w-full text-left border-collapse text-[10px]">
                <thead className="bg-slate-800 text-white font-bold">
                  <tr>
                    <th className="py-2 px-1.5 text-center border-r border-slate-700 w-8">No</th>
                    <th className="py-2 px-2 border-r border-slate-700 w-14">ID</th>
                    <th className="py-2 px-3 border-r border-slate-700">Nama Pelanggan</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">M. Lalu</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">M. Kini</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Pakai (m³)</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Biaya Air</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Tunggakan Lalu</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Total Tagihan</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Terbayar</th>
                    <th className="py-2 px-2 text-right border-r border-slate-700">Sisa Piutang</th>
                    <th className="py-2 px-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-medium">
                  {meterRecords.map((m, idx) => {
                    const cust = customers.find(c => c.id === m.id);
                    const sisa = resolvePrintRemainingBalance(m, cust);
                    const isLunas = sisa <= 0;

                    return (
                      <tr key={m.id} className={idx % 2 === 1 ? 'bg-slate-50/70' : ''}>
                        <td className="py-1.5 px-1.5 text-center border-r border-slate-200 text-slate-500 font-mono">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-200 font-mono font-bold text-slate-800">
                          {m.id}
                        </td>
                        <td className="py-1.5 px-3 border-r border-slate-200 font-semibold text-slate-900">
                          {m.nama}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono text-slate-600">
                          {formatNumber(m.meterLalu)}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono text-slate-900 font-semibold">
                          {m.isRecorded ? formatNumber(m.meterKini) : '-'}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono text-cyan-900 font-bold">
                          {isReconstructed ? '—' : (m.isRecorded && m.pemakaian > 0 ? `${formatNumber(m.pemakaian)} m³` : '0 m³')}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono text-slate-800">
                          {isReconstructed ? '—' : formatRupiah(m.biayaAir)}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono text-rose-700">
                          {formatRupiah(m.tunggakanLalu)}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono font-bold text-slate-900">
                          {formatRupiah(m.totalTagihan)}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono font-semibold text-emerald-700">
                          {formatRupiah(m.terbayar || 0)}
                        </td>
                        <td className="py-1.5 px-2 text-right border-r border-slate-200 font-mono font-bold text-rose-800">
                          {formatRupiah(sisa)}
                        </td>
                        <td className="py-1.5 px-2 text-center font-bold text-[9px]">
                          {isLunas ? (
                            <span className="text-emerald-700">LUNAS</span>
                          ) : (
                            <span className="text-rose-700">BELUM</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-300 text-slate-900">
                  <tr>
                    <td colSpan={3} className="py-2 px-3 text-center border-r border-slate-300">
                      TOTAL KESELURUHAN
                    </td>
                    <td className="border-r border-slate-300" />
                    <td className="border-r border-slate-300" />
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono text-cyan-900">
                      {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
                    </td>
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono">
                      {isReconstructed ? '—' : formatRupiah(totalBiayaAir)}
                    </td>
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono text-rose-700">
                      {formatRupiah(totalTunggakanLalu)}
                    </td>
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono">
                      {formatRupiah(totalTagihan)}
                    </td>
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono text-emerald-700">
                      {formatRupiah(totalTerbayar)}
                    </td>
                    <td className="py-2 px-2 text-right border-r border-slate-300 font-mono text-rose-700">
                      {formatRupiah(totalSisaPiutang)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            {activeTransactions.length > 0 && (
              <div className="mt-4">
                <h3 className="text-[11px] font-bold text-slate-800 uppercase mb-2">
                  Rincian Pembayaran Masuk ({activeTransactions.length} Transaksi)
                </h3>
                <div className="overflow-x-auto border border-slate-300 rounded-lg">
                  <table className="w-full text-left border-collapse text-[9.5px]">
                    <thead className="bg-slate-700 text-white font-bold">
                      <tr>
                        <th className="py-1.5 px-2 border-r border-slate-600">No Transaksi</th>
                        <th className="py-1.5 px-2 border-r border-slate-600">Tanggal</th>
                        <th className="py-1.5 px-2 border-r border-slate-600">ID</th>
                        <th className="py-1.5 px-2 border-r border-slate-600">Pelanggan</th>
                        <th className="py-1.5 px-2 text-right border-r border-slate-600">Jumlah Bayar</th>
                        <th className="py-1.5 px-2 text-center border-r border-slate-600">Metode</th>
                        <th className="py-1.5 px-2">Kasir / Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {activeTransactions.map(t => (
                        <tr key={t.noTransaksi}>
                          <td className="py-1 px-2 border-r border-slate-200 font-mono">{t.noTransaksi}</td>
                          <td className="py-1 px-2 border-r border-slate-200 font-mono">{formatTanggal(t.tanggal)}</td>
                          <td className="py-1 px-2 border-r border-slate-200 font-mono font-bold">{t.idPelanggan}</td>
                          <td className="py-1 px-2 border-r border-slate-200 font-semibold">{t.namaPelanggan}</td>
                          <td className="py-1 px-2 text-right border-r border-slate-200 font-mono font-bold text-emerald-700">
                            {formatRupiah(t.jumlahBayar)}
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-200">{t.metode}</td>
                          <td className="py-1 px-2 text-slate-600">{t.kasir} - {t.keterangan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined' || !document.body) {
    return modalContent;
  }
  return createPortal(modalContent, document.body);
};
