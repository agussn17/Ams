import React from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardList,
  UploadCloud,
  X
} from 'lucide-react';
import { Customer } from '../../types';
import { BulkParseError } from '../../utils/bulkParser';
import { formatNumber, formatRupiah } from '../../utils/formatters';

interface BulkCustomerImportModalProps {
  isOpen: boolean;
  dialogRef: React.Ref<HTMLDivElement>;
  inputText: string;
  onInputChange: (value: string) => void;
  errors: BulkParseError[];
  parsedCustomers: Customer[];
  replaceAll: boolean;
  onReplaceAllChange: (checked: boolean) => void;
  confirmPhrase: string;
  onConfirmPhraseChange: (value: string) => void;
  customerCount: number;
  onClose: () => void;
  onSave: () => void;
}

export const BulkCustomerImportModal: React.FC<BulkCustomerImportModalProps> = ({
  isOpen,
  dialogRef,
  inputText,
  onInputChange,
  errors,
  parsedCustomers,
  replaceAll,
  onReplaceAllChange,
  confirmPhrase,
  onConfirmPhraseChange,
  customerCount,
  onClose,
  onSave
}) => (
  <>
      {/* Modal Tempel Data Banyak Sekaligus (Bulk Import) */}
      {isOpen && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Tempel Data Pelanggan Sekaligus"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl relative max-h-[90vh] flex flex-col">
            <button
              type="button"
              onClick={() => onClose()}
              aria-label="Tutup modal tempel massal"
              className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 mb-3">
              <ClipboardList className="w-5 h-5 text-cyan-400" />
              <h3 className="text-lg font-bold text-white">
                Tempel Data Pelanggan Sekaligus (Bulk Import)
              </h3>
            </div>

            <p className="text-xs text-slate-300 mb-3">
              Salin dan tempel baris data dari Excel, Google Sheets, atau WhatsApp. Sistem secara cerdas akan membaca <strong>ID</strong>, <strong>Nama</strong>, <strong>Meter Akhir Bulan Lalu (Meter Awal)</strong>, dan <strong>Sisa Tunggakan</strong>.
            </p>

            {/* Input Textarea */}
            <div className="space-y-1 mb-3">
              <div className="flex justify-between items-center text-[11px] text-slate-400">
                <span>Contoh Format yang Didukung:</span>
                <span className="font-mono text-cyan-400">A001 | Budi Santoso | 120 | 0</span>
              </div>
              <textarea
                rows={6}
                value={inputText}
                onChange={(e) => onInputChange(e.target.value)}
                placeholder={`Contoh 1 (Format dengan ID & angka Indonesia):
A001 | Budi Santoso | 120 | 0
A002 | Siti Aminah | 85,5 | Rp 50.000
A003 | Andi Wijaya | 1.250 | 1.500.000

Contoh 2 (Langsung copy kolom dari Excel / Google Sheets):
Dewi Lestari	145	0
Rudi Hartono	90	Rp 19.000`}
                className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl p-3 text-xs text-white font-mono outline-none resize-none"
              />
            </div>

            {errors.length > 0 && (
              <div
                role="alert"
                className="mb-3 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-[11px] space-y-1.5"
              >
                <div className="flex items-center gap-1.5 font-bold text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{errors.length} baris tidak valid — perbaiki sebelum menyimpan:</span>
                </div>
                <ul className="max-h-24 overflow-y-auto space-y-0.5 pl-5 list-disc font-mono">
                  {errors.map((err, idx) => (
                    <li key={`${err.line}-${idx}`}>
                      <strong className="text-rose-100">Baris {err.line}:</strong> {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Preview Parsed Rows */}
            <div className="flex-1 overflow-hidden flex flex-col mb-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>Hasil Pratinjau Terbaca ({parsedCustomers.length} Pelanggan)</span>
                </span>
                {parsedCustomers.length > 0 && errors.length === 0 && (
                  <span className="text-[11px] text-emerald-400 font-semibold">
                    Siap Dimasukkan
                  </span>
                )}
                {errors.length > 0 && (
                  <span className="text-[11px] text-rose-400 font-semibold">
                    {errors.length} Baris Bermasalah
                  </span>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-y-auto max-h-40 p-2 text-xs">
                {parsedCustomers.length === 0 ? (
                  <p className="text-center py-6 text-slate-500 text-[11px]">
                    Tempelkan teks di atas untuk melihat pratinjau tabel otomatis.
                  </p>
                ) : (
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800 pb-1">
                        <th className="py-1 px-2">ID</th>
                        <th className="py-1 px-2">Nama</th>
                        <th className="py-1 px-2 text-right">Meter Awal</th>
                        <th className="py-1 px-2 text-right">Tunggakan</th>
                        <th className="py-1 px-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {parsedCustomers.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-800/40">
                          <td className="py-1 px-2 text-cyan-300 font-bold">{item.id}</td>
                          <td className="py-1 px-2 text-white">{item.nama}</td>
                          <td className="py-1 px-2 text-right">{formatNumber(item.meterAwal)}</td>
                          <td className="py-1 px-2 text-right text-rose-300">{formatRupiah(item.tunggakan)}</td>
                          <td className="py-1 px-2 text-center">
                            <span className={item.tunggakan <= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {item.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Opsi Penggantian & Tombol Simpan */}
            <div className="space-y-3 pt-2 border-t border-slate-700">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={replaceAll}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onReplaceAllChange(checked);
                    }}
                    className="rounded border-slate-700 text-cyan-500 focus:ring-cyan-500"
                  />
                  <span>Gantikan seluruh data pelanggan yang ada saat ini</span>
                </label>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <button
                    type="button"
                    onClick={() => onClose()}
                    className="px-4 py-2 rounded-xl bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={onSave}
                    disabled={
                      parsedCustomers.length === 0 ||
                      errors.length > 0 ||
                      (replaceAll && confirmPhrase.trim() !== 'GANTI DATA MASTER')
                    }
                    className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-bold shadow-lg shadow-cyan-600/30 transition-all flex items-center gap-1.5"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>Simpan {parsedCustomers.length} Pelanggan</span>
                  </button>
                </div>
              </div>

              {replaceAll && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/50 space-y-1.5 text-[11px] text-amber-200">
                  <p>
                    <strong>Konfirmasi Wajib:</strong> Mode ini akan mengganti sheet{' '}
                    <span className="font-mono">DATA PELANGGAN</span> &amp;{' '}
                    <span className="font-mono">INPUT METER</span> (riwayat pembayaran tidak akan disentuh). Ketik{' '}
                    <strong className="font-mono text-white">GANTI DATA MASTER</strong> untuk melanjutkan:
                  </p>
                  <input
                    type="text"
                    value={confirmPhrase}
                    onChange={(e) => onConfirmPhraseChange(e.target.value)}
                    placeholder="GANTI DATA MASTER"
                    className="w-full bg-slate-950 border border-amber-500/50 focus:border-amber-400 rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

  </>
);
