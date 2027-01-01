import type { FormEventHandler } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Save, Settings } from 'lucide-react';
import type { SystemSettings } from '../../types';
import { formatRupiah } from '../../utils/formatters';

type SettingsFormTextField = 'namaUsaha' | 'alamatUsaha' | 'kontakHp' | 'namaBankRek' | 'catatanStruk';

export interface SettingsBusinessSectionProps {
  isVisibleOnMobile: boolean;
  isOpen: boolean;
  onToggle: () => void;
  currentTariff: number;
  formSettings: SystemSettings;
  onFormFieldChange: (field: SettingsFormTextField, value: string) => void;
  activePeriod: string;
  tariffInput: string;
  onTariffInputChange: (value: string) => void;
  surgeLimitInput: string;
  onSurgeLimitInputChange: (value: string) => void;
  reconciliationLimitInput: string;
  onReconciliationLimitInputChange: (value: string) => void;
  changeReason: string;
  onChangeReason: (value: string) => void;
  settingsError: string;
  savedSuccess: boolean;
  onSave: FormEventHandler<HTMLFormElement>;
}

export function SettingsBusinessSection({
  isVisibleOnMobile,
  isOpen,
  onToggle,
  currentTariff,
  formSettings,
  onFormFieldChange,
  activePeriod,
  tariffInput,
  onTariffInputChange,
  surgeLimitInput,
  onSurgeLimitInputChange,
  reconciliationLimitInput,
  onReconciliationLimitInputChange,
  changeReason,
  onChangeReason,
  settingsError,
  savedSuccess,
  onSave
}: SettingsBusinessSectionProps) {
  return (
    <div className={`${isVisibleOnMobile ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
            <Settings className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-sm text-white">Profil Usaha &amp; Tarif Air</h3>
            <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
              Tarif {formatRupiah(currentTariff)}/m³ · Klik untuk ubah profil &amp; tarif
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
            Perubahan tarif hanya berlaku untuk pelanggan yang meternya belum dicatat; tagihan yang sudah dicatat tetap memakai tarif saat pencatatan.
          </p>

          {savedSuccess && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Pengaturan berhasil disimpan.</span>
            </div>
          )}

          <form onSubmit={onSave} className="space-y-4">
            <div className="p-3.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1.5">
              <label className="block text-xs font-semibold text-white">
                Tarif Air (Rp / m³) *
              </label>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                placeholder="0"
                value={tariffInput}
                onChange={(event) => {
                  const cleaned = event.target.value.replace(/^0+(?=\d)/, '');
                  if (event.target.value !== cleaned) event.target.value = cleaned;
                  onTariffInputChange(cleaned);
                }}
                className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-lg font-bold text-cyan-300 font-mono tabular-nums outline-none"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Batas Lonjakan Pemakaian (m³)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={surgeLimitInput}
                  onChange={(event) => {
                    const cleaned = event.target.value.replace(/^0+(?=\d)/, '');
                    if (event.target.value !== cleaned) event.target.value = cleaned;
                    onSurgeLimitInputChange(cleaned);
                  }}
                  placeholder="40"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono tabular-nums outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Minta konfirmasi jika pemakaian &gt; batas (default 40 m³).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Batas Selisih Rekonsiliasi (Rp)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  value={reconciliationLimitInput}
                  onChange={(event) => {
                    const cleaned = event.target.value.replace(/^0+(?=\d)/, '');
                    if (event.target.value !== cleaned) event.target.value = cleaned;
                    onReconciliationLimitInputChange(cleaned);
                  }}
                  placeholder="50000"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono tabular-nums outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Tampilkan peringatan jika selisih kas &gt; batas (default Rp 50.000).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Nama Usaha *</label>
                <input
                  type="text"
                  value={formSettings.namaUsaha}
                  onChange={(event) => onFormFieldChange('namaUsaha', event.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Periode Aktif</label>
                <input
                  type="text"
                  value={activePeriod}
                  readOnly
                  aria-readonly="true"
                  className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-400 cursor-not-allowed outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">Gunakan menu Ganti Bulan untuk tutup periode.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Alamat Usaha</label>
                <input
                  type="text"
                  value={formSettings.alamatUsaha}
                  onChange={(event) => onFormFieldChange('alamatUsaha', event.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">No. WhatsApp Admin</label>
                <input
                  type="text"
                  value={formSettings.kontakHp}
                  onChange={(event) => onFormFieldChange('kontakHp', event.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Info Rekening Bank / Pembayaran</label>
              <input
                type="text"
                value={formSettings.namaBankRek}
                onChange={(event) => onFormFieldChange('namaBankRek', event.target.value)}
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Catatan Pada Struk / Kwitansi</label>
              <textarea
                rows={2}
                value={formSettings.catatanStruk}
                onChange={(event) => onFormFieldChange('catatanStruk', event.target.value)}
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">Alasan Perubahan Pengaturan *</label>
                <span className={`text-[10px] font-mono ${changeReason.trim().length >= 5 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {changeReason.trim().length}/5 min
                </span>
              </div>
              <input
                type="text"
                value={changeReason}
                onChange={(event) => onChangeReason(event.target.value)}
                placeholder="Contoh: Penyesuaian tarif air hasil rapat RT..."
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                required
              />
              {settingsError && (
                <p className="text-[11px] text-rose-300 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>{settingsError}</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={changeReason.trim().length < 5}
              className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors text-xs cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Perubahan Setting</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
