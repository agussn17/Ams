import { AlertTriangle, RefreshCw } from 'lucide-react';

interface AppOperationalAlertsProps {
  deadLetterCount: number;
  unownedQueueCount: number;
  showRestoreNotice: boolean;
  onRetryDeadLetters: () => void;
  onExportDeadLetters: () => void;
  onClearDeadLetters: () => void;
  onOpenSync: () => void;
  onPullServerData: () => void;
}

export function AppOperationalAlerts({
  deadLetterCount,
  unownedQueueCount,
  showRestoreNotice,
  onRetryDeadLetters,
  onExportDeadLetters,
  onClearDeadLetters,
  onOpenSync,
  onPullServerData
}: AppOperationalAlertsProps) {
  return (
    <>
      {deadLetterCount > 0 && (
        <div role="alert" className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5">
          <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-snug">
                <strong className="font-bold text-amber-200">{deadLetterCount} aksi offline ditolak server</strong>{' '}
                dan gagal disinkronkan. Tarik ulang data server untuk menyelaraskan tampilan.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={onRetryDeadLetters} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-200 border border-emerald-500/40 font-semibold shrink-0 transition-colors">
                <span>Coba Ulang</span>
              </button>
              <button type="button" onClick={onExportDeadLetters} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-200 border border-amber-500/40 font-semibold shrink-0 transition-colors">
                <span>Unduh Daftar</span>
              </button>
              <button type="button" onClick={onClearDeadLetters} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold shrink-0 transition-colors">
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tarik Ulang Data Server</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {unownedQueueCount > 0 && (
        <div role="alert" className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5">
          <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-snug">
                <strong className="font-bold text-amber-200">{unownedQueueCount} antrean offline tanpa pemilik akun</strong>{' '}
                dikarantina dan tidak dikirim otomatis demi keamanan identitas petugas. Hubungi Admin untuk pemeriksaan manual.
              </p>
            </div>
          </div>
        </div>
      )}

      {showRestoreNotice && (
        <div className="w-full bg-amber-950/95 border-b border-amber-500/40 text-amber-100 px-4 py-2.5" role="status" aria-live="polite">
          <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-snug">
                <strong className="font-bold text-amber-200">Restore backup lokal belum disinkronkan.</strong>{' '}
                Sinkronisasi otomatis dijeda agar data lokal tidak tertimpa server tanpa persetujuan.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={onOpenSync} className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition-colors cursor-pointer">
                Buka Sinkronisasi
              </button>
              <button type="button" onClick={onPullServerData} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-100 border border-amber-500/40 font-semibold transition-colors cursor-pointer">
                Tarik Data Server
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
