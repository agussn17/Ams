import React from 'react';
import type { AppUser, UserRole } from '../../types';
import { Pencil, X, AlertCircle, Eye, EyeOff, Loader2, Save } from 'lucide-react';

export interface SettingsEditUserModalProps {
  editingUser: AppUser | null;
  dialogRef: React.Ref<HTMLDivElement>;
  isUpdating: boolean;
  error: string | null;
  password: string;
  role: UserRole;
  showPassword: boolean;
  minPasswordLength: number;
  onClose: () => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  onPasswordChange: (value: string) => void;
  onRoleChange: (role: UserRole) => void;
  onToggleShowPassword: (show: boolean) => void;
  onClearError: () => void;
}

export const SettingsEditUserModal: React.FC<SettingsEditUserModalProps> = ({
  editingUser,
  dialogRef,
  isUpdating,
  error,
  password,
  role,
  showPassword,
  minPasswordLength,
  onClose,
  onSubmit,
  onPasswordChange,
  onRoleChange,
  onToggleShowPassword,
  onClearError
}) => {
  if (!editingUser) return null;
  return (
    <div
              ref={dialogRef}
              className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-user-modal-title"
            >
              <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
                  <div>
                    <h4 id="edit-user-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                      <Pencil className="w-4 h-4 text-cyan-400" />
                      <span>Edit Pengguna</span>
                    </h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {editingUser.namaLengkap} (<span className="font-mono text-cyan-300">@{editingUser.username}</span>)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isUpdating}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    aria-label="Tutup modal edit"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
    
                <form onSubmit={onSubmit} className="p-5 space-y-4">
                  {error && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                      <span>{error}</span>
                    </div>
                  )}
    
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Password Baru <span className="text-slate-500">(Opsional)</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          onPasswordChange(e.target.value);
                          if (error) onClearError();
                        }}
                        placeholder="Kosongkan jika sandi tidak diubah"
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-3.5 pr-9 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onToggleShowPassword((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                        aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      >
                        {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Minimal {minPasswordLength} karakter dan berbeda dari username jika ingin mengganti password.
                    </p>
                  </div>
    
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Hak Akses (Role)
                    </label>
                    <select
                      value={role}
                      onChange={(e) => {
                        onRoleChange(e.target.value as UserRole);
                        if (error) onClearError();
                      }}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
                    >
                      <option value="petugas">Petugas (Catat Meter &amp; Bayar)</option>
                      <option value="pencatat">Pencatat Meter (Hanya Catat Meter)</option>
                      <option value="admin">Admin (Akses Penuh)</option>
                    </select>
                  </div>
    
                  <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={onClose}
                      disabled={isUpdating}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isUpdating}
                      className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      {isUpdating ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Menyimpan...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          <span>Simpan Perubahan</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
  );
};
