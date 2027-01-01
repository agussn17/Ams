import type { Customer, MeterRecord } from '../../types';
import { formatNumber, formatRupiah } from '../../utils/formatters';
import { resolveReportRecordRemainingBalance } from '../../utils/reportCalculations';

type ReportRecordStatus = 'LUNAS' | 'BELUM LUNAS' | 'BELUM INPUT';

interface ReportRecordsTableProps {
  filteredRecords: MeterRecord[];
  activeCustomerMap: Map<string, Customer>;
  isActivePeriod: boolean;
  isReconstructed: boolean;
  isPencatat: boolean;
  isAdmin: boolean;
  getRecordStatus: (record: MeterRecord) => ReportRecordStatus;
  totalPemakaian: number;
  totalBiayaAir: number;
  totalTunggakanLalu: number;
  totalTagihan: number;
  totalTerbayar: number;
  totalSisaPiutang: number;
}

export function ReportRecordsTable({
  filteredRecords,
  activeCustomerMap,
  isActivePeriod,
  isReconstructed,
  isPencatat,
  isAdmin,
  getRecordStatus,
  totalPemakaian,
  totalBiayaAir,
  totalTunggakanLalu,
  totalTagihan,
  totalTerbayar,
  totalSisaPiutang
}: ReportRecordsTableProps) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs text-slate-200">
          <thead className="bg-slate-950/70 font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
            <tr>
              <th className="py-3 px-3 whitespace-nowrap sticky left-0 z-20 bg-slate-950">ID</th>
              <th className="py-3 px-3 whitespace-nowrap min-w-[130px]">Nama Pelanggan</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Meter Lalu</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Meter Kini</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap">Pemakaian</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Biaya Air</th>
              {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Tunggakan Lalu</th>}
              {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Total Tagihan</th>}
              {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Terbayar</th>}
              {!isPencatat && <th className="py-3 px-3 text-right whitespace-nowrap">Sisa Piutang</th>}
              <th className="py-3 px-3 text-center whitespace-nowrap">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700/60 font-medium">
            {filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={isPencatat ? 7 : 11} className="py-10 text-center text-slate-400 text-xs">
                  Tidak ada data laporan yang cocok.
                </td>
              </tr>
            ) : (
              filteredRecords.map((m) => {
                const targetUpper = String(m.id || '').trim().toUpperCase();
                const cust = activeCustomerMap.get(targetUpper);
                const sisa = resolveReportRecordRemainingBalance(m, cust, isActivePeriod);
                const rowStatus = getRecordStatus(m);

                return (
                  <tr key={m.id} className="hover:bg-slate-700/30 transition-colors">
                    <td className="py-3 px-3 font-mono font-bold text-cyan-300 sticky left-0 z-10 bg-slate-900">{m.id}</td>
                    <td className="py-3 px-3 font-semibold text-white">{m.nama}</td>
                    <td className="py-3 px-2 text-right font-mono text-slate-400">{formatNumber(m.meterLalu)}</td>
                    <td className="py-3 px-2 text-right font-mono text-slate-300">{m.isRecorded ? formatNumber(m.meterKini) : '-'}</td>
                    <td className="py-3 px-2 text-right font-mono font-bold text-cyan-300">
                      {isReconstructed ? '—' : (m.pemakaian > 0 ? `${formatNumber(m.pemakaian)} m³` : '-')}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200">
                      {isReconstructed ? '—' : formatRupiah(m.biayaAir)}
                    </td>
                    {!isPencatat && <td className="py-3 px-3 text-right font-mono text-amber-400">{formatRupiah(m.tunggakanLalu)}</td>}
                    {!isPencatat && <td className="py-3 px-3 text-right font-mono font-bold text-white">{formatRupiah(m.totalTagihan)}</td>}
                    {!isPencatat && <td className="py-3 px-3 text-right font-mono font-semibold text-emerald-400">{formatRupiah(m.terbayar || 0)}</td>}
                    {!isPencatat && <td className="py-3 px-3 text-right font-mono font-bold text-rose-400">{formatRupiah(sisa)}</td>}
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                          rowStatus === 'LUNAS'
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : rowStatus === 'BELUM LUNAS'
                            ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                        }`}
                      >
                        {rowStatus}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {/* Table Footer Totals (Khusus Admin) */}
          {isAdmin && (
            <tfoot className="bg-slate-900/90 font-bold border-t-2 border-slate-600 text-white">
              <tr>
                <td colSpan={4} className="py-3 px-3 text-right uppercase tracking-wider text-slate-400">
                  Total Ringkasan:
                </td>
                <td className="py-3 px-2 text-right font-mono text-cyan-400">
                  {isReconstructed ? '—' : `${formatNumber(totalPemakaian)} m³`}
                </td>
                <td className="py-3 px-3 text-right font-mono">
                  {isReconstructed ? '—' : formatRupiah(totalBiayaAir)}
                </td>
                <td className="py-3 px-3 text-right font-mono text-amber-400">
                  {formatRupiah(totalTunggakanLalu)}
                </td>
                <td className="py-3 px-3 text-right font-mono text-cyan-300 text-sm">
                  {formatRupiah(totalTagihan)}
                </td>
                <td className="py-3 px-3 text-right font-mono text-emerald-400">
                  {formatRupiah(totalTerbayar)}
                </td>
                <td className="py-3 px-3 text-right font-mono text-rose-400">
                  {formatRupiah(totalSisaPiutang)}
                </td>
                <td className="py-3 px-3"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
