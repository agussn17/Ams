import React from 'react';
import { formatNumber, formatRupiah } from '../../utils/formatters';

interface ReportSummaryCardsProps {
  isAdmin: boolean;
  isPencatat: boolean;
  displayPeriode: string;
  isReconstructed: boolean;
  totalPemakaian: number;
  totalBiayaAir: number;
  totalTunggakanLalu: number;
  totalTagihan: number;
  totalKasMasuk: number;
  totalPembayaranMasuk: number;
  totalPenyesuaianKas: number;
  totalSisaPiutang: number;
}

export const ReportSummaryCards: React.FC<ReportSummaryCardsProps> = ({
  isAdmin,
  isPencatat,
  displayPeriode,
  isReconstructed,
  totalPemakaian,
  totalBiayaAir,
  totalTunggakanLalu,
  totalTagihan,
  totalKasMasuk,
  totalPembayaranMasuk,
  totalPenyesuaianKas,
  totalSisaPiutang
}) => (
  isAdmin ? (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Pemakaian</span>
        <span
          className="text-lg font-bold font-mono text-cyan-400 block mt-1"
          title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
        >
          {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
        </span>
      </div>
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Biaya Air Berjalan</span>
        <span
          className="text-lg font-bold font-mono text-white block mt-1"
          title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
        >
          {isReconstructed ? '—' : formatRupiah(totalBiayaAir)}
        </span>
      </div>
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Tunggakan / Tagihan Lalu</span>
        <span className="text-lg font-bold font-mono text-amber-400 block mt-1">
          {formatRupiah(totalTunggakanLalu)}
        </span>
      </div>
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Tagihan</span>
        <span className="text-lg font-bold font-mono text-cyan-300 block mt-1">
          {formatRupiah(totalTagihan)}
        </span>
      </div>
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Kas Diterima</span>
        <span className="text-lg font-bold font-mono text-emerald-400 block mt-1">
          {formatRupiah(totalKasMasuk)}
        </span>
        {totalPenyesuaianKas !== 0 && (
          <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
            Bayar: {formatRupiah(totalPembayaranMasuk)} · Penyesuaian:{' '}
            <span className={totalPenyesuaianKas > 0 ? 'text-emerald-300' : 'text-amber-300'}>
              {totalPenyesuaianKas > 0
                ? `+${formatRupiah(totalPenyesuaianKas)}`
                : `-${formatRupiah(Math.abs(totalPenyesuaianKas))}`}
            </span>
          </span>
        )}
      </div>
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Sisa Piutang</span>
        <span className="text-lg font-bold font-mono text-rose-400 block mt-1">
          {formatRupiah(totalSisaPiutang)}
        </span>
      </div>
    </div>
  ) : (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="bg-slate-800/80 border border-slate-700 p-3 rounded-xl">
        <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Pemakaian ({displayPeriode})</span>
        <span
          className="text-lg font-bold font-mono text-cyan-400 block mt-1"
          title={isReconstructed ? 'Tidak tersedia pada laporan hasil rekonstruksi' : undefined}
        >
          {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
        </span>
      </div>
      <div className="bg-slate-800/80 border border-amber-500/30 p-3 rounded-xl">
        <span className="text-[10px] text-amber-400 uppercase tracking-wider block">
          {isPencatat ? 'Akses Pencatat' : 'Akses Petugas'}
        </span>
        <span className="text-xs text-slate-300 block mt-1.5">
          {isPencatat
            ? 'Ringkasan kas, tunggakan, dan riwayat pembayaran tidak ditampilkan untuk akun Pencatat.'
            : 'Ringkasan total kas & piutang usaha hanya ditampilkan untuk Admin. Daftar transaksi di bawah menampilkan seluruh pembayaran pada periode aktif.'}
        </span>
      </div>
    </div>
  )
);
