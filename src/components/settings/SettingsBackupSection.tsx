import type { ChangeEventHandler } from 'react';
import { ChevronDown, Database, Download, RotateCcw, Upload } from 'lucide-react';
import { formatRupiah } from '../../utils/formatters';

export interface SettingsBackupSectionProps {
  isVisibleOnMobile: boolean;
  isOpen: boolean;
  onToggle: () => void;
  activePeriod: string;
  customerCount: number;
  recordedMeterCount: number;
  totalCash: number;
  archiveCount: number;
  includeSyncUrl: boolean;
  onIncludeSyncUrlChange: (checked: boolean) => void;
  onExportJson: () => void;
  onImportFileChange: ChangeEventHandler<HTMLInputElement>;
  onOpenResetModal: () => void;
}

export function SettingsBackupSection({
  isVisibleOnMobile,
  isOpen,
  onToggle,
  activePeriod,
  customerCount,
  recordedMeterCount,
  totalCash,
  archiveCount,
  includeSyncUrl,
  onIncludeSyncUrlChange,
  onExportJson,
  onImportFileChange,
  onOpenResetModal
}: SettingsBackupSectionProps) {
  return (
    <div className={`${isVisibleOnMobile ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-emerald-400 flex items-center justify-center shrink-0">
            <Database className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-sm text-white">
              Cadangan Data (Backup JSON)
            </h3>
            <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
              {customerCount} pelanggan · Ekspor, impor JSON, atau reset data
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div className="px-5 pb-5 pt-3 border-t border-slate-800 space-y-4">
          <p className="text-xs text-slate-400">
            Simpan salinan data ke file JSON atau pulihkan data dari file cadangan Anda.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-950 border border-slate-800 p-3 rounded-xl text-xs">
            <div>
              <span className="text-slate-400 block text-[11px]">Periode</span>
              <span className="font-semibold text-cyan-300">{activePeriod}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px]">Pelanggan</span>
              <span className="font-semibold text-white font-mono tabular-nums">
                {customerCount} ({recordedMeterCount} catat)
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px]">Kas Aktif</span>
              <span className="font-semibold text-emerald-400 font-mono tabular-nums">
                {formatRupiah(totalCash)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px]">Arsip Periode</span>
              <span className="font-semibold text-amber-300 font-mono tabular-nums">
                {archiveCount} Bulan
              </span>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSyncUrl}
              onChange={(event) => onIncludeSyncUrlChange(event.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
            />
            <span>Sertakan URL koneksi Apps Script (nonaktif secara default agar aman dibagikan)</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onExportJson}
              className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors border border-slate-700 cursor-pointer"
            >
              <Download className="w-4 h-4 text-cyan-400" />
              <span>Export JSON</span>
            </button>

            <label className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors border border-slate-700 cursor-pointer">
              <Upload className="w-4 h-4 text-emerald-400" />
              <span>Import JSON</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={onImportFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div className="border-t border-slate-800 pt-3 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Pemulihan ke pengaturan awal</span>
            <button
              type="button"
              onClick={onOpenResetModal}
              className="text-xs text-rose-400 hover:text-rose-300 font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Data Default</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
