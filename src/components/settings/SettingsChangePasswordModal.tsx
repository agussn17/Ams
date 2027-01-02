import React from 'react';
import type { AuthSessionUser } from '../../types';
import { KeyRound, X, AlertCircle, Loader2, Save } from 'lucide-react';

export interface SettingsChangePasswordModalProps {
  isOpen: boolean;
  dialogRef: React.Ref<HTMLDivElement>;
  currentUser?: AuthSessionUser | null;
  isChanging: boolean;
  error: string | null;
  showPasswords: boolean;
  ownCurrentPassword: string;
  ownNewPassword: string;
  ownConfirmPassword: string;
  minPasswordLength: number;
  onClose: () => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  onCurrentPasswordChange: (value: string) => void;
  onNewPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onShowPasswordsChange: (show: boolean) => void;
  onClearError: () => void;
}

export const SettingsChangePasswordModal: React.FC<SettingsChangePasswordModalProps> = ({
  isOpen,
  dialogRef,
  currentUser,
  isChanging,
  error,
  showPasswords,
  ownCurrentPassword,
  ownNewPassword,
  ownConfirmPassword,
  minPasswordLength,
  onClose,
  onSubmit,
  onCurrentPasswordChange,
  onNewPasswordChange,
  onConfirmPasswordChange,
  onShowPasswordsChange,
  onClearError
}) => {
  if (!isOpen) return null;
  return (
    <div
          ref={dialogRef}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-own-pw-modal-title"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
              <div>
                <h4 id="change-own-pw-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-cyan-400" />
                  <span>Ganti Password Saya</span>
                </h4>
                {currentUser && (
                  <p className="text-xs text-slate-400 mt-0.5">
                    {currentUser.namaLengkap} (<span className="font-mono text-cyan-300">@{currentUser.username}</span>)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isChanging}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Tutup modal ganti password"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
    
            <form onSubmit={onSubmit} className="p-5 space-y-4">
              {error && (
                <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              )}
    
              <div>
                <label htmlFor="own-current-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password Saat Ini *
                </label>
                <input
                  id="own-current-password"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={ownCurrentPassword}
                  onChange={(e) => {
                    onCurrentPasswordChange(e.target.value);
                    if (error) onClearError();
                  }}
                  placeholder="Masukkan password saat ini"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
                  required
                />
              </div>
    
              <div>
                <label htmlFor="own-new-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password Baru *
                </label>
                <input
                  id="own-new-password"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={minPasswordLength}
                  value={ownNewPassword}
                  onChange={(e) => {
                    onNewPasswordChange(e.target.value);
                    if (error) onClearError();
                  }}
                  placeholder={`Minimal ${minPasswordLength} karakter, beda dari username`}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
                  required
                />
              </div>
    
              <div>
                <label htmlFor="own-confirm-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Konfirmasi Password Baru *
                </label>
                <input
                  id="own-confirm-password"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={minPasswordLength}
                  value={ownConfirmPassword}
                  onChange={(e) => {
                    onConfirmPasswordChange(e.target.value);
                    if (error) onClearError();
                  }}
                  placeholder="Ulangi password baru"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
                  required
                />
              </div>
    
              <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showPasswords}
                  onChange={(e) => onShowPasswordsChange(e.target.checked)}
                  className="rounded border-slate-700 text-cyan-500 focus:ring-cyan-500"
                />
                <span>Tampilkan password</span>
              </label>
    
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Setelah password diganti, sesi login Anda di perangkat lain akan otomatis diputus demi keamanan.
              </p>
    
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isChanging}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isChanging}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {isChanging ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      <span>Simpan Password</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
  );
};
