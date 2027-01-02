import React from 'react';
import { Download, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import type { AuthSessionUser } from '../../types';

interface SettingsAccountSectionProps {
  currentUser: AuthSessionUser;
  onChangePassword?: () => void;
  canInstall: boolean;
  isInstalled: boolean;
  onPromptInstall: () => void;
  showManualInstallGuide: boolean;
  onToggleManualInstallGuide: () => void;
  onLogout?: () => void;
  changePasswordModal: React.ReactNode;
}

export const SettingsAccountSection: React.FC<SettingsAccountSectionProps> = ({
  currentUser,
  onChangePassword,
  canInstall,
  isInstalled,
  onPromptInstall,
  showManualInstallGuide,
  onToggleManualInstallGuide,
  onLogout,
  changePasswordModal
}) => (
  <div className="space-y-6 max-w-2xl">
    <div className="bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-2xl">
      <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-cyan-400" />
        <span>Pengaturan Akun</span>
      </h2>
      <p className="text-xs text-slate-400 mt-1">
        Kelola keamanan password dan sesi akun Anda.
      </p>
    </div>

    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <p className="text-base font-bold text-white">{currentUser.namaLengkap}</p>
          <p className="text-xs text-slate-400 font-mono mt-0.5">@{currentUser.username}</p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border ${
            currentUser.role === 'pencatat'
              ? 'bg-teal-500/15 text-teal-300 border-teal-500/30'
              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          }`}
        >
          {currentUser.role === 'pencatat' ? 'PENCATAT' : 'PETUGAS'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {onChangePassword && (
          <button
            type="button"
            onClick={onChangePassword}
            className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>Ganti Password Saya</span>
          </button>
        )}
        {canInstall && (
          <button
            type="button"
            onClick={onPromptInstall}
            className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Install Aplikasi</span>
          </button>
        )}
        {!isInstalled && !canInstall && (
          <button
            type="button"
            onClick={onToggleManualInstallGuide}
            className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{showManualInstallGuide ? 'Tutup Panduan Install' : 'Cara Install Aplikasi'}</span>
          </button>
        )}
        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="bg-slate-800 hover:bg-rose-600/20 hover:border-rose-500/40 hover:text-rose-300 text-slate-200 border border-slate-700 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>
        )}
      </div>
      {!isInstalled && !canInstall && showManualInstallGuide && (
        <div className="p-3.5 rounded-xl bg-slate-950 border border-cyan-500/30 text-xs text-slate-300 space-y-1.5">
          <p className="font-semibold text-cyan-300">Pasang ke Layar Utama (Manual)</p>
          <p>
            Android (Chrome): ketuk menu titik tiga (⋮) di pojok kanan atas, lalu pilih{' '}
            <span className="font-semibold text-white">Instal aplikasi</span> atau{' '}
            <span className="font-semibold text-white">Tambahkan ke layar utama</span>.
          </p>
          <p>
            iPhone / iPad (Safari): ketuk tombol <span className="font-semibold text-white">Bagikan</span>, lalu pilih{' '}
            <span className="font-semibold text-white">Tambah ke Layar Utama</span>.
          </p>
        </div>
      )}
    </div>

    {changePasswordModal}
  </div>
);
