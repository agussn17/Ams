import React from 'react';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

function isChunkLoadFailure(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error || '');
  return (
    /ChunkLoadError/i.test(msg) ||
    /Loading chunk [\d]+ failed/i.test(msg) ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg)
  );
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isChunkError: false
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi kesalahan saat memuat tampilan.',
      isChunkError: isChunkLoadFailure(error)
    };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '', isChunkError: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { isChunkError, errorMessage } = this.state;

    return (
      <div
        role="alert"
        className="w-full max-w-lg mx-auto my-8 bg-slate-900 border border-slate-700/80 rounded-2xl p-6 shadow-xl text-center space-y-4"
      >
        <div
          className={`w-12 h-12 rounded-xl border flex items-center justify-center mx-auto ${
            isChunkError
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
          }`}
        >
          {isChunkError ? (
            <WifiOff className="w-6 h-6" />
          ) : (
            <AlertTriangle className="w-6 h-6" />
          )}
        </div>

        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-white">
            {isChunkError
              ? 'Halaman Gagal Dimuat (Koneksi Terputus)'
              : 'Terjadi Kesalahan Tampilan'}
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            {isChunkError
              ? 'Modul halaman tidak dapat diunduh karena jaringan sedang offline atau aplikasi baru saja diperbarui. Pastikan koneksi internet aktif lalu coba muat ulang.'
              : errorMessage}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 transition-colors cursor-pointer"
          >
            Coba Lagi
          </button>
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang Aplikasi
          </button>
        </div>
      </div>
    );
  }
}
