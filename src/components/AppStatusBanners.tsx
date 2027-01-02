import { AlertTriangle, RefreshCw } from 'lucide-react';

interface AppStatusBannersProps {
  swUpdateAvailable: boolean;
  onDismissSwUpdate: () => void;
  isBackendOutdated: boolean;
  backendApiVersion: number | null;
  requiredApiVersion: number;
  isCheckingApiVersion: boolean;
  onCheckBackendVersion: () => void;
  canOpenAppsScript: boolean;
  onOpenAppsScript: () => void;
}

export function AppStatusBanners({
  swUpdateAvailable,
  onDismissSwUpdate,
  isBackendOutdated,
  backendApiVersion,
  requiredApiVersion,
  isCheckingApiVersion,
  onCheckBackendVersion,
  canOpenAppsScript,
  onOpenAppsScript
}: AppStatusBannersProps) {
  return (
    <>
      {swUpdateAvailable && (
        <div role="status" className="w-full bg-cyan-950/95 border-b border-cyan-500/60 text-cyan-100 px-4 sm:px-6 py-2.5">
          <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <p className="leading-snug">
              <strong className="font-bold text-cyan-200">Versi aplikasi baru tersedia.</strong>{' '}
              Muat ulang saat pekerjaan Anda selesai untuk mengaktifkan pembaruan.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={onDismissSwUpdate} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold transition-colors">
                Nanti
              </button>
              <button type="button" onClick={() => window.dispatchEvent(new Event('ams-sw-apply-update'))} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold transition-colors">
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Muat Ulang</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {isBackendOutdated && (
        <div role="alert" className="w-full bg-amber-950/95 border-b border-amber-500/60 text-amber-100 px-4 sm:px-6 py-2.5">
          <div className="w-full max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-snug">
                <strong className="font-bold text-amber-200">Backend Apps Script perlu diperbarui ke versi terbaru</strong>{' '}
                (terdeteksi {backendApiVersion && backendApiVersion > 0 ? `v${backendApiVersion}` : 'versi lama'}, dibutuhkan v{requiredApiVersion}). Aksi tulis sementara dinonaktifkan.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" disabled={isCheckingApiVersion} onClick={onCheckBackendVersion} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-semibold disabled:opacity-50 transition-colors">
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingApiVersion ? 'animate-spin' : ''}`} />
                <span>{isCheckingApiVersion ? 'Memeriksa...' : 'Cek Ulang'}</span>
              </button>
              {canOpenAppsScript && (
                <button type="button" onClick={onOpenAppsScript} className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold transition-colors">
                  Buka Kode Script
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
