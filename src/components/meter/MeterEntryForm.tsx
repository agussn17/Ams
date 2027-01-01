import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Edit3,
  Save,
  Search,
  X
} from 'lucide-react';
import { Customer, MeterRecord, SystemSettings } from '../../types';
import { formatNumber, formatRupiah } from '../../utils/formatters';
import { MeterPhotoField } from './MeterPhotoField';
import type { ResolvedMeterPhoto } from '../../hooks/useResolvedMeterPhoto';

interface MeterEntryFormProps {
  activeMeterRecord?: MeterRecord;
  customers: Customer[];
  filteredCustomerOptions: Customer[];
  meterRecords: MeterRecord[];
  selectedCustomerId: string;
  customerSearch: string;
  inputMeterKini: string;
  meterLalu: number;
  pemakaian: number;
  isTarifFrozen: boolean;
  tarif: number;
  tarifDefault: number;
  biayaAir: number;
  tunggakanLalu: number;
  totalTagihan: number;
  isPencatat: boolean;
  isAdmin: boolean;
  isMeterInvalid: boolean;
  isReadOnlyRecorded: boolean;
  isCompressingPhoto: boolean;
  fotoMeter?: string;
  displayCompressedKb: number | null;
  photoErrorMsg: string;
  thumbPhoto: ResolvedMeterPhoto;
  cameraInputRef: React.Ref<HTMLInputElement>;
  galleryInputRef: React.Ref<HTMLInputElement>;
  unrecordedCount: number;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onJumpToNextUnrecorded: () => void;
  onCustomerSearchChange: (value: string) => void;
  onSelectCustomer: (customerId: string) => void;
  onInputMeterKiniChange: (value: string) => void;
  onPhotoCapture: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onRemovePhoto: () => void;
  onOpenPhoto: (photoReference: string) => void;
}

export const MeterEntryForm: React.FC<MeterEntryFormProps> = ({
  activeMeterRecord,
  filteredCustomerOptions,
  meterRecords,
  selectedCustomerId,
  customerSearch,
  inputMeterKini,
  meterLalu,
  pemakaian,
  isTarifFrozen,
  tarif,
  tarifDefault,
  biayaAir,
  tunggakanLalu,
  totalTagihan,
  isPencatat,
  isAdmin,
  isMeterInvalid,
  isReadOnlyRecorded,
  isCompressingPhoto,
  fotoMeter,
  displayCompressedKb,
  photoErrorMsg,
  thumbPhoto,
  cameraInputRef,
  galleryInputRef,
  unrecordedCount,
  onSubmit,
  onJumpToNextUnrecorded,
  onCustomerSearchChange,
  onSelectCustomer,
  onInputMeterKiniChange,
  onPhotoCapture,
  onRemovePhoto,
  onOpenPhoto
}) => {
  return (
              <form onSubmit={onSubmit} className="space-y-4">
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-medium text-slate-300">Pilih Pelanggan</label>
                    {unrecordedCount > 0 && (
                      <button
                        type="button"
                        onClick={onJumpToNextUnrecorded}
                        className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <span>Berikutnya Belum Dicatat</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="relative mb-2">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Cari cepat ID atau nama pelanggan..."
                      value={customerSearch}
                      onChange={(e) => onCustomerSearchChange(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
                    />
                    {customerSearch && (
                      <button
                        type="button"
                        onClick={() => onCustomerSearchChange('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Hapus pencarian pelanggan"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => onSelectCustomer(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                  >
                    {filteredCustomerOptions.length === 0 ? (
                      <option value="">Pelanggan tidak ditemukan</option>
                    ) : (
                      filteredCustomerOptions.map((c) => {
                        const m = meterRecords.find(rec => rec.id === c.id);
                        const isDone = m?.isRecorded;
                        const isRev = m?.isRevised;
                        return (
                          <option key={c.id} value={c.id}>
                            {isDone ? (isRev ? '[Rev] ' : '[OK] ') : '[Baru] '}{c.id} - {c.nama} (Awal: {c.meterAwal} m³)
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
    
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-0.5">Meter Lalu</span>
                    <span className="font-mono tabular-nums text-lg font-bold text-slate-200">
                      {formatNumber(meterLalu)}
                    </span>
                    <span className="text-xs text-slate-400 ml-1">m³</span>
                  </div>
    
                  <div>
                    <label className="block text-[11px] font-semibold text-cyan-300 mb-1">
                      Meter Kini *
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min={meterLalu}
                      max={9999999}
                      value={inputMeterKini}
                      readOnly={Boolean(activeMeterRecord?.isRecorded && !isAdmin)}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                        if (e.target.value !== cleaned) e.target.value = cleaned;
                        onInputMeterKiniChange(cleaned);
                      }}
                      placeholder="0"
                      className="w-full bg-slate-950 border-2 border-cyan-500/50 focus:border-cyan-400 rounded-xl px-3 py-2 text-lg font-bold text-white font-mono tabular-nums outline-none text-right read-only:opacity-70 read-only:cursor-not-allowed"
                      required
                    />
                  </div>
                </div>
    
                <MeterPhotoField
                  fotoMeter={fotoMeter}
                  isReadOnlyRecorded={isReadOnlyRecorded}
                  displayCompressedKb={displayCompressedKb}
                  isCompressingPhoto={isCompressingPhoto}
                  photoErrorMsg={photoErrorMsg}
                  thumbPhoto={thumbPhoto}
                  cameraInputRef={cameraInputRef}
                  galleryInputRef={galleryInputRef}
                  onPhotoCapture={handlePhotoCapture}
                  onRemovePhoto={handleRemovePhoto}
                  onOpenPhoto={setActivePhotoModal}
                />
                {/* Live Calculation Preview */}
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-300">
                    <span>Pemakaian</span>
                    <span className="font-mono tabular-nums font-bold text-cyan-300 text-sm">
                      {formatNumber(pemakaian)} m³
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Tarif Air{isTarifFrozen && tarif !== settings.tarifDefault ? ' (terkunci)' : ''}</span>
                    <span className="font-mono tabular-nums text-slate-200">{formatRupiah(tarif)} / m³</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Biaya Pemakaian</span>
                    <span className="font-mono tabular-nums font-semibold text-white">{formatRupiah(biayaAir)}</span>
                  </div>
                  {!isPencatat && (
                    <>
                      <div className="flex justify-between text-slate-300">
                        <span>Tunggakan Sebelumnya</span>
                        <span className="font-mono tabular-nums font-semibold text-rose-400">{formatRupiah(tunggakanLalu)}</span>
                      </div>
                      <div className="border-t border-slate-800 pt-2 flex justify-between items-center text-sm font-bold">
                        <span className="text-white">Total Tagihan</span>
                        <span className="font-mono tabular-nums text-cyan-400 text-base">{formatRupiah(totalTagihan)}</span>
                      </div>
                    </>
                  )}
                </div>
    
                <button
                  type="submit"
                  disabled={isMeterInvalid || isCompressingPhoto || isReadOnlyRecorded}
                  className={`w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    activeMeterRecord?.isRecorded
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                  }`}
                >
                  {activeMeterRecord?.isRecorded ? (
                    <>
                      <Edit3 className="w-4 h-4" />
                      <span>{isAdmin ? 'Simpan Revisi Catatan' : 'Sudah Dicatat'}</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Simpan Catatan Meter</span>
                    </>
                  )}
                </button>
              </form>
  );
};
