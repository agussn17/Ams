import { useMemo } from 'react';
import { Check, CreditCard, Edit3, Image as ImageIcon, Search, Send } from 'lucide-react';
import type { Customer, MeterRecord, RevisionRequest } from '../../types';
import { normalizeCustomerId } from '../../utils/meterValidation';
import { formatNumber, formatRupiah } from '../../utils/formatters';

export type MeterListFilterMode = 'all' | 'unrecorded' | 'recorded' | 'revised';

export interface InputMeterRecordsTableProps {
  customers: Customer[];
  meterRecords: MeterRecord[];
  revisionRequests: RevisionRequest[];
  isAdmin: boolean;
  isPencatat: boolean;
  selectedCustomerId: string;
  filterMode: MeterListFilterMode;
  onFilterModeChange: (mode: MeterListFilterMode) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  getMeterPhotoSrc: (record?: MeterRecord) => string | undefined;
  onSelectCustomer: (customerId: string) => void;
  onOpenRevision: (record: MeterRecord) => void;
  onSendWhatsApp: (record: MeterRecord) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  onPreviewPhoto: (photoSrc: string) => void;
  canSubmitRevisionRequest: boolean;
}

export function InputMeterRecordsTable({
  customers,
  meterRecords,
  revisionRequests,
  isAdmin,
  isPencatat,
  selectedCustomerId,
  filterMode,
  onFilterModeChange,
  searchTerm,
  onSearchTermChange,
  getMeterPhotoSrc,
  onSelectCustomer,
  onOpenRevision,
  onSendWhatsApp,
  onSelectCustomerForPayment,
  onPreviewPhoto,
  canSubmitRevisionRequest
}: InputMeterRecordsTableProps) {
  const pendingMeterMap = useMemo(() => {
    const map = new Map<string, RevisionRequest>();
    revisionRequests
      .filter(r => r.status === 'PENDING' && (r.tipe === 'REVISI_METER' || r.tipe === 'RESET_METER'))
      .forEach(request => {
        const key = String(request.targetId || '').trim().toUpperCase();
        if (key && !map.has(key)) map.set(key, request);
      });
    return map;
  }, [revisionRequests]);

  const counts = useMemo(() => {
    const recordedCustomerIds = new Set(
      meterRecords.filter(record => record.isRecorded).map(record => normalizeCustomerId(record.id))
    );
    const recordedCount = customers.filter(customer => recordedCustomerIds.has(normalizeCustomerId(customer.id))).length;
    return {
      totalCount: customers.length,
      recordedCount,
      unrecordedCount: customers.length - recordedCount,
      revisedCount: meterRecords.filter(record => record.isRevised).length
    };
  }, [customers, meterRecords]);

  const filteredRecords = useMemo(() => meterRecords.filter(record => {
    const query = searchTerm.toLowerCase();
    const matchesSearch =
      record.id.toLowerCase().includes(query) ||
      record.nama.toLowerCase().includes(query);
    if (!matchesSearch) return false;

    if (filterMode === 'recorded') return record.isRecorded === true;
    if (filterMode === 'unrecorded') return !record.isRecorded;
    if (filterMode === 'revised') return record.isRevised === true;
    return true;
  }), [meterRecords, searchTerm, filterMode]);

  return (
    <div className="lg:col-span-7 space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 overflow-x-auto">
          <button
            type="button"
            onClick={() => onFilterModeChange('all')}
            className={'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ' +
              (filterMode === 'all' ? 'bg-cyan-600 text-white border-cyan-600' : 'bg-transparent text-slate-400 border-transparent hover:text-white hover:bg-slate-800')}
          >
            Semua ({counts.totalCount})
          </button>
          <button
            type="button"
            onClick={() => onFilterModeChange('unrecorded')}
            className={'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ' +
              (filterMode === 'unrecorded' ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold' : 'bg-transparent text-slate-400 border-transparent hover:text-amber-300 hover:bg-slate-800')}
          >
            Belum Dicatat ({counts.unrecordedCount})
          </button>
          <button
            type="button"
            onClick={() => onFilterModeChange('recorded')}
            className={'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ' +
              (filterMode === 'recorded' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold' : 'bg-transparent text-slate-400 border-transparent hover:text-emerald-300 hover:bg-slate-800')}
          >
            Sudah Dicatat ({counts.recordedCount})
          </button>
          {counts.revisedCount > 0 && (
            <button
              type="button"
              onClick={() => onFilterModeChange('revised')}
              className={'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ' +
                (filterMode === 'revised' ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold' : 'bg-transparent text-slate-400 border-transparent hover:text-amber-300 hover:bg-slate-800')}
            >
              Revisi ({counts.revisedCount})
            </button>
          )}
        </div>
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Cari ID atau Nama..."
            value={searchTerm}
            onChange={(event) => onSearchTermChange(event.target.value)}
            className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-xs text-white placeholder-slate-500 outline-none"
          />
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-950 font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-3 sticky left-0 z-20 bg-slate-950 whitespace-nowrap">ID</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Nama</th>
                <th className="py-3 px-2 text-right">Lalu</th>
                <th className="py-3 px-2 text-right">Kini</th>
                <th className="py-3 px-2 text-right">Pakai</th>
                <th className="py-3 px-2 text-right">Biaya</th>
                {!isPencatat && <th className="py-3 px-2 text-right">Tunggakan</th>}
                {!isPencatat && <th className="py-3 px-3 text-right">Total</th>}
                <th className="py-3 px-2 text-center">Foto</th>
                <th className="py-3 px-2 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={isPencatat ? 9 : 11} className="py-12 text-center text-slate-400 text-xs">
                    Tidak ada data meter yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filteredRecords.map(record => {
                  const isRecorded = record.isRecorded === true;
                  const isRevised = record.isRevised === true;
                  const photoSrc = getMeterPhotoSrc(record);
                  const customerKey = record.id.trim().toUpperCase();
                  return (
                    <tr
                      key={record.id}
                      onClick={() => onSelectCustomer(record.id)}
                      className={'cursor-pointer hover:bg-slate-800/60 transition-colors ' +
                        (record.id === selectedCustomerId ? 'bg-cyan-500/10' : '')}
                    >
                      <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap sticky left-0 z-10 bg-slate-900">
                        {record.id}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          {isRecorded ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                              <Check className="w-3 h-3" />
                              <span>Dicatat</span>
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-amber-400">Belum</span>
                          )}
                          {isRevised && isAdmin && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpenRevision(record);
                              }}
                              className="text-[10px] font-medium text-amber-300 hover:underline text-left cursor-pointer"
                              title={'Direvisi ' + (record.revisionCount || 1) + 'x: ' + (record.lastRevisionReason || '')}
                            >
                              Direvisi
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-white whitespace-nowrap">{record.nama}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">{formatNumber(record.meterLalu)}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-cyan-300">
                        {isRecorded ? formatNumber(record.meterKini) : '-'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-400 font-semibold whitespace-nowrap">
                        {isRecorded ? (formatNumber(record.pemakaian) + ' m³') : '-'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">{formatRupiah(record.biayaAir)}</td>
                      {!isPencatat && (
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-rose-400 whitespace-nowrap">{formatRupiah(record.tunggakanLalu)}</td>
                      )}
                      {!isPencatat && (
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-white whitespace-nowrap">{formatRupiah(record.totalTagihan)}</td>
                      )}
                      <td className="py-2.5 px-2 text-center" onClick={(event) => event.stopPropagation()}>
                        {photoSrc ? (
                          <button
                            type="button"
                            onClick={() => onPreviewPhoto(photoSrc)}
                            className="p-2 sm:p-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25 transition-colors inline-flex items-center justify-center cursor-pointer"
                            title="Lihat Foto Meteran"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-slate-600">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-center" onClick={(event) => event.stopPropagation()}>
                        <div className="flex items-center justify-center gap-2 sm:gap-1">
                          {isRecorded ? (
                            isAdmin ? (
                              <button
                                type="button"
                                onClick={() => onOpenRevision(record)}
                                className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                                title="Revisi / Koreksi"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span className="hidden xl:inline">Revisi</span>
                              </button>
                            ) : pendingMeterMap.has(customerKey) ? (
                              <span
                                title={'Menunggu ACC (oleh ' + (pendingMeterMap.get(customerKey)?.pemohonNama || '-') + ')'}
                                className="px-2 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-semibold whitespace-nowrap"
                              >
                                Menunggu ACC
                              </span>
                            ) : canSubmitRevisionRequest ? (
                              <button
                                type="button"
                                onClick={() => onOpenRevision(record)}
                                className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                title="Ajukan Revisi ke Admin"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span className="hidden xl:inline">Ajukan Revisi</span>
                              </button>
                            ) : (
                              <span className="px-2 py-1 text-[11px] font-semibold text-emerald-400">Selesai</span>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectCustomer(record.id)}
                              className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors text-[11px] font-semibold cursor-pointer"
                            >
                              Catat
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSendWhatsApp(record)}
                            className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 transition-colors cursor-pointer"
                            title="Kirim WA Tagihan"
                          >
                            <Send className="w-3 h-3" />
                          </button>
                          {!isPencatat && (
                            <button
                              type="button"
                              onClick={() => onSelectCustomerForPayment(record.id)}
                              className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 transition-colors cursor-pointer"
                              title="Bayar"
                            >
                              <CreditCard className="w-3 h-3" />
                            </button>
                          )}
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
    </div>
  );
}
