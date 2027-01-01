import React from 'react';
import { AlertTriangle, Users } from 'lucide-react';
import { Customer } from '../../types';

interface CustomerFormModalProps {
  isOpen: boolean;
  dialogRef: React.Ref<HTMLDivElement>;
  editingCustomer: Customer | null;
  errorMsg: string;
  formId: string;
  formNama: string;
  formMeterAwal: string;
  formTunggakan: string;
  formAlasan: string;
  numFormTunggakan: number;
  isEditingMeterRecorded: boolean;
  onFormIdChange: (value: string) => void;
  onFormNamaChange: (value: string) => void;
  onFormMeterAwalChange: (value: string) => void;
  onFormTunggakanChange: (value: string) => void;
  onFormAlasanChange: (value: string) => void;
  onClearError: () => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  onClose: () => void;
}

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  isOpen,
  dialogRef,
  editingCustomer,
  errorMsg,
  formId,
  formNama,
  formMeterAwal,
  formTunggakan,
  formAlasan,
  numFormTunggakan,
  isEditingMeterRecorded,
  onFormIdChange,
  onFormNamaChange,
  onFormMeterAwalChange,
  onFormTunggakanChange,
  onFormAlasanChange,
  onClearError,
  onSubmit,
  onClose
}) => (
  <>
      {/* Modal Tambah / Edit Pelanggan */}
      {isModalOpen && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={editingCustomer ? 'Edit Data Pelanggan' : 'Tambah Pelanggan Baru'}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl relative">
            <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-400" />
              <span>{editingCustomer ? 'Edit Data Pelanggan' : 'Tambah Pelanggan Baru'}</span>
            </h3>

            {errorMsg && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={onSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  ID Pelanggan
                </label>
                <input
                  type="text"
                  value={formId}
                  onChange={(e) => onFormIdChange(e.target.value)}
                  placeholder="Contoh: A001"
                  disabled={!!editingCustomer}
                  className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono uppercase outline-none disabled:opacity-50"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Kode identitas unik pelanggan (contoh: A001).
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Nama Pelanggan
                </label>
                <input
                  type="text"
                  value={formNama}
                  onChange={(e) => onFormNamaChange(e.target.value)}
                  placeholder="Contoh: Budi Santoso / Siti Aminah"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Meter Awal
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={formMeterAwal}
                    readOnly={isEditingMeterRecorded}
                    onChange={(e) => {
                      if (isEditingMeterRecorded) return;
                      const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                      if (e.target.value !== cleaned) e.target.value = cleaned;
                      onFormMeterAwalChange(cleaned);
                    }}
                    className={`w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white font-mono outline-none ${
                      isEditingMeterRecorded ? 'opacity-60 cursor-not-allowed' : 'focus:border-cyan-500'
                    }`}
                  />
                  <span className={`text-[10px] ${isEditingMeterRecorded ? 'text-amber-300' : 'text-slate-400'}`}>
                    {isEditingMeterRecorded
                      ? 'Meter sudah tercatat. Ubah melalui menu Revisi Meter.'
                      : 'Angka meteran awal (m³)'}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Tunggakan
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    placeholder="0"
                    value={formTunggakan}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                      if (e.target.value !== cleaned) e.target.value = cleaned;
                      onFormTunggakanChange(cleaned);
                    }}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono outline-none"
                  />
                  <span className="text-[10px] text-slate-400">Dalam Rupiah (Rp)</span>
                </div>
              </div>

              <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-700/60 text-xs text-slate-300">
                <div className="flex justify-between items-center">
                  <span>Status Otomatis:</span>
                  <span className={`font-bold font-mono px-2 py-0.5 rounded ${numFormTunggakan <= 0 ? 'text-emerald-400 bg-emerald-500/10' : 'text-rose-400 bg-rose-500/10'}`}>
                    {numFormTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'}
                  </span>
                </div>
              </div>

              {editingCustomer && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Alasan Perubahan Data *
                    </label>
                    <span className={`text-[10px] font-mono ${formAlasan.trim().length >= 5 ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {formAlasan.trim().length}/5 min
                    </span>
                  </div>
                  <input
                    type="text"
                    value={formAlasan}
                    onChange={(e) => {
                      onFormAlasanChange(e.target.value);
                      if (errorMsg) onClearError();
                    }}
                    placeholder="Contoh: Koreksi ejaan nama / penyesuaian tunggakan..."
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                    required
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onClose()}
                  className="px-4 py-2 rounded-xl bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={Boolean(editingCustomer) && formAlasan.trim().length < 5}
                  className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-md shadow-cyan-600/30 transition-all active:scale-95"
                >
                  Simpan Pelanggan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

  </>
);
