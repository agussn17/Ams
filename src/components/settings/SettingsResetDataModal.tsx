import React from 'react';
import { AlertCircle, Eye, EyeOff, Loader2, RotateCcw, X } from 'lucide-react';

export interface SettingsResetDataModalProps {
  isOpen: boolean;
  dialogRef: React.Ref<HTMLDivElement>;
  isResetting: boolean;
  confirmText: string;
  adminPassword: string;
  showPassword: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  onConfirmTextChange: (value: string) => void;
  onAdminPasswordChange: (value: string) => void;
  onToggleShowPassword: (show: boolean) => void;
  onClearError: () => void;
}

export const SettingsResetDataModal: React.FC<SettingsResetDataModalProps> = ({
  isOpen,
  dialogRef,
  isResetting,
  confirmText,
  adminPassword,
  showPassword,
  error,
  onClose,
  onSubmit,
  onConfirmTextChange,
  onAdminPasswordChange,
  onToggleShowPassword,
  onClearError
}) => {
  if (!isOpen) return null;
  return (
    <div
              ref={dialogRef}
              className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="reset-default-modal-title"
            >
              <div className="bg-slate-900 border border-rose-500/30 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
                  <h4 id="reset-default-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                    <RotateCcw className="w-4 h-4 text-rose-400" />
                    <span>Reset Data Default</span>
                  </h4>
                  <button
                    type="button"
                    disabled={isResetting}
                    onClick={onClose}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                    aria-label="Tutup modal reset"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (confirmText !== 'RESET' || adminPassword.length === 0 || isResetting || !onResetDefault) {
                      return;
                    }
                    setResetError(null);
                    setIsResettingData(true);
                    try {
                      const result = await onResetDefault(adminPassword);
                      if (result.success) {
                        onClose();
                      } else {
                        setResetError(result.message || 'Verifikasi gagal: Password Admin salah atau akses ditolak.');
                      }
                    } catch (err: any) {
                      setResetError(err?.message || 'Gagal menjalankan reset data.');
                    } finally {
                      setIsResettingData(false);
                    }
                  }}
                  className="p-5 space-y-4"
                >
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Tindakan ini akan mengosongkan seluruh data operasional (pelanggan, input meter, pembayaran, riwayat transaksi, laporan, arsip, titik pulih lokal, dan antrean offline). Akun pengguna dan pengaturan tetap dipertahankan. Cadangan JSON akan diunduh otomatis tepat sebelum penghapusan.
                  </p>
    
                  {error && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}
    
                  <div className="space-y-1.5">
                    <label htmlFor="reset-confirm-word" className="block text-xs font-medium text-slate-300">
                      Ketik <span className="font-mono font-bold text-rose-400">RESET</span> untuk konfirmasi
                    </label>
                    <input
                      id="reset-confirm-word"
                      type="text"
                      value={confirmText}
                      onChange={(e) => {
                        onConfirmTextChange(e.target.value);
                        if (error) onClearError();
                      }}
                      disabled={isResetting}
                      placeholder="Ketik RESET"
                      autoComplete="off"
                      autoFocus
                      className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono placeholder-slate-500 outline-none disabled:opacity-60"
                    />
                  </div>
    
                  <div className="space-y-1.5">
                    <label htmlFor="reset-admin-password" className="block text-xs font-medium text-slate-300">
                      Password Admin
                    </label>
                    <div className="relative">
                      <input
                        id="reset-admin-password"
                        type={showPassword ? 'text' : 'password'}
                        value={adminPassword}
                        onChange={(e) => {
                          onAdminPasswordChange(e.target.value);
                          if (error) onClearError();
                        }}
                        disabled={isResetting}
                        placeholder="Masukkan password Admin Anda"
                        autoComplete="current-password"
                        className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-white placeholder-slate-500 outline-none disabled:opacity-60"
                      />
                      <button
                        type="button"
                        disabled={isResetting}
                        onClick={() => onToggleShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Sembunyikan password Admin' : 'Tampilkan password Admin'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 disabled:opacity-50 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
    
                  <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      disabled={isResetting}
                      onClick={() => {
                        setIsResetModalOpen(false);
                        setResetConfirmText('');
                        setResetAdminPassword('');
                        setShowResetPassword(false);
                        setResetError(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={confirmText !== 'RESET' || adminPassword.length === 0 || isResetting || !onResetDefault}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      {isResetting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Mereset Data...</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Ya, Reset Data</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
  );
};
