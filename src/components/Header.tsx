import React from 'react';
import { Droplet, LogOut, RefreshCw, UserCheck } from 'lucide-react';
import { AuthSessionUser, SystemSettings } from '../types';
import { formatPeriode } from '../utils/formatters';
import { ThemeSwitcher } from './ThemeSwitcher';

interface HeaderProps {
  settings: SystemSettings;
  currentUser?: AuthSessionUser | null;
  onLogout?: () => void;
  isSyncing?: boolean;
  onManualSync?: () => void;
  pendingSyncCount?: number;
}

export const Header: React.FC<HeaderProps> = ({
  settings,
  currentUser,
  onLogout,
  isSyncing = false,
  onManualSync,
  pendingSyncCount = 0
}) => {
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const isAdmin = currentUser?.role === 'admin';
  const isPencatat = currentUser?.role === 'pencatat';
  const cleanSubtitle =
    (settings.namaUsaha || 'Distribusi Air')
      .replace(/\s*Kp\.\s*Maja/gi, '')
      .trim() || 'Distribusi Air';

  return (
    <header className="bg-slate-900/95 backdrop-blur-md border-b border-slate-800 sticky top-0 z-40 px-4 sm:px-6 py-2.5 sm:py-3">
      <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
        {/* Logo & Nama Aplikasi */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-cyan-600 flex items-center justify-center shadow-md shadow-cyan-600/20 text-white shrink-0">
            <Droplet className="w-5 h-5 fill-white" />
          </div>
          <div className="min-w-0">
            <h1 className="font-bold text-base sm:text-lg text-white tracking-tight truncate">
              AIR <span className="text-cyan-400 font-semibold">Management System</span>
            </h1>
            <p className="text-xs text-slate-400 truncate">
              {cleanSubtitle}
            </p>
          </div>
        </div>

        {/* Periode Aktif & Info Pengguna */}
        <div className="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2">
            <div className="text-left sm:text-right">
              <span className="text-[11px] text-slate-400 block leading-tight">Periode Aktif</span>
              <span className="text-xs sm:text-sm font-semibold text-white whitespace-nowrap">
                {displayPeriode}
              </span>
            </div>

            {currentUser && onManualSync && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onManualSync}
                  disabled={isSyncing}
                  title="Sinkronkan data terbaru dari server"
                  className="p-1.5 sm:p-2 rounded-xl bg-slate-800/90 hover:bg-cyan-600/20 hover:border-cyan-500/40 text-cyan-400 border border-slate-700 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                </button>
                {pendingSyncCount > 0 && (
                  <span
                    title={`${pendingSyncCount} aksi offline menunggu sinkronisasi`}
                    className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold tabular-nums leading-none"
                  >
                    {pendingSyncCount}
                  </span>
                )}
              </div>
            )}
          </div>

          {currentUser && (
            <>
              <div className="hidden sm:block w-px h-7 bg-slate-800" />

              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <ThemeSwitcher />
                <div className="flex items-center gap-1.5 sm:gap-2 bg-slate-950 border border-slate-800 rounded-xl px-2 sm:px-3 py-1 sm:py-1.5 min-w-0">
                  <UserCheck
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isAdmin
                        ? 'text-sky-400'
                        : isPencatat
                        ? 'text-teal-400'
                        : 'text-amber-400'
                    }`}
                  />
                  <div className="text-left leading-tight min-w-0">
                    <span className="block text-[11px] sm:text-xs font-semibold text-white max-w-[72px] sm:max-w-[150px] truncate">
                      {currentUser.namaLengkap}
                    </span>
                    <span
                      className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-bold uppercase tracking-wider leading-none border ${
                        isAdmin
                          ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                          : isPencatat
                          ? 'bg-teal-500/15 text-teal-300 border-teal-500/30'
                          : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      }`}
                    >
                      {isAdmin ? 'ADMIN' : isPencatat ? 'PENCATAT' : 'PETUGAS'}
                    </span>
                  </div>
                </div>

                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-slate-800 hover:bg-rose-600/20 hover:border-rose-500/40 hover:text-rose-300 border border-slate-700 text-slate-200 text-[11px] sm:text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    title={`Keluar (${currentUser.namaLengkap})`}
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Logout</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
};
