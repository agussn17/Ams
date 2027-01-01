import React from 'react';
import {
  BookOpen,
  CalendarClock,
  Download,
  History,
  RefreshCw,
  ScrollText
} from 'lucide-react';
import type { GoogleSyncConfig } from '../../types';

interface SettingsOperationalActionsProps {
  activeMobileSection: 'operational' | 'business' | 'system';
  isAdmin: boolean;
  activePeriod: string;
  syncConfig: GoogleSyncConfig;
  onOpenSyncModal: () => void;
  onOpenRollover: () => void;
  onOpenGuide: () => void;
  onOpenHistory?: () => void;
  onOpenAuditLog?: () => void;
  canInstall: boolean;
  isInstalled: boolean;
  onPromptInstall: () => void;
  showManualInstallGuide: boolean;
  onToggleManualInstallGuide: () => void;
}

export const SettingsOperationalActions: React.FC<SettingsOperationalActionsProps> = ({
  activeMobileSection,
  isAdmin,
  activePeriod,
  syncConfig,
  onOpenSyncModal,
  onOpenRollover,
  onOpenGuide,
  onOpenHistory,
  onOpenAuditLog,
  canInstall,
  isInstalled,
  onPromptInstall,
  showManualInstallGuide,
  onToggleManualInstallGuide
}) => (
  <div className={`${activeMobileSection === 'operational' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3`}>
    <div>
      <h3 className="font-semibold text-base text-white">Tindakan Operasional &amp; Bantuan</h3>
      <p className="text-xs text-slate-400 mt-0.5">
        Akses cepat untuk sinkronisasi spreadsheet, tutup buku bulanan, dan panduan pengguna.
      </p>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 pt-1">
      <button
        type="button"
        onClick={onOpenSyncModal}
        className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
      >
        <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
          <RefreshCw className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">Sinkronisasi</p>
          <p className="text-[11px] text-slate-400 line-clamp-2">
            {syncConfig.webAppUrl ? 'Terhubung ke Google Sheets' : 'Tarik / Kirim data'}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={onOpenRollover}
        className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-amber-500/40 text-left transition-colors cursor-pointer"
      >
        <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
          <CalendarClock className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">Ganti Bulan</p>
          <p className="text-[11px] text-slate-400 line-clamp-2">
            Tutup periode {activePeriod}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={onOpenGuide}
        className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-purple-500/40 text-left transition-colors cursor-pointer"
      >
        <div className="w-9 h-9 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
          <BookOpen className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">Panduan</p>
          <p className="text-[11px] text-slate-400 line-clamp-2">Alur kerja &amp; revisi</p>
        </div>
      </button>

      {onOpenHistory && (
        <button
          type="button"
          onClick={onOpenHistory}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/40 text-left transition-colors cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
            <History className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Riwayat Transaksi</p>
            <p className="text-[11px] text-slate-400 line-clamp-2">Log lengkap &amp; pembatalan</p>
          </div>
        </button>
      )}

      {isAdmin && onOpenAuditLog && (
        <button
          type="button"
          onClick={onOpenAuditLog}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <ScrollText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Log Audit Server</p>
            <p className="text-[11px] text-slate-400 line-clamp-2">Jejak perubahan AUDIT_LOG</p>
          </div>
        </button>
      )}

      {canInstall && (
        <button
          type="button"
          onClick={onPromptInstall}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <Download className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Install Aplikasi</p>
            <p className="text-[11px] text-slate-400 line-clamp-2">Pasang ke layar utama</p>
          </div>
        </button>
      )}

      {!isInstalled && !canInstall && (
        <button
          type="button"
          onClick={onToggleManualInstallGuide}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <Download className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Cara Install</p>
            <p className="text-[11px] text-slate-400 line-clamp-2">Panduan pasang manual</p>
          </div>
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
);
