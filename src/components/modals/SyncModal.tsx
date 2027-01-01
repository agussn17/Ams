import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpFromLine,
  Globe,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  FileSpreadsheet,
  ShieldCheck,
  HelpCircle,
  Database,
  Radio
} from 'lucide-react';
import { ArchivedPeriodReport, GoogleSyncConfig, Customer, MeterRecord, PaymentTransaction, SystemSettings, UserRole } from '../../types';
import { copyTextToClipboard, formatPeriode, formatTanggal, formatRupiah, isValidGasWebAppUrl, resolveMeterTarif } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { canApplySnapshotResponse, flushOfflineActions, hasAnyPendingOfflineActions, isSnapshotUnstableResponse } from '../../utils/offlineSync';
import { useModalDialog } from '../../hooks/useModalDialog';

function readJsonWithAbort<T = any>(res: Response, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    res.json().then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value as T);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

interface SyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  syncConfig: GoogleSyncConfig;
  onUpdateSyncConfig: (config: GoogleSyncConfig) => void;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  settings: SystemSettings;
  onApplySyncedData: (data: {
    customers: Customer[];
    meterRecords: MeterRecord[];
    transactions: PaymentTransaction[];
    settings?: SystemSettings;
    archivedReports?: ArchivedPeriodReport[];
  }) => void;
  onDownloadSheet: () => void;
  authToken?: string;
  userRole?: UserRole;
  isBackendOutdated?: boolean;
  onApiVersionDetected?: (apiVersion: unknown) => void;
  onDataVersionDetected?: (version: number) => void;
  expectedDataVersion?: number | null;
  onPushSuccess?: () => void;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  isOpen,
  onClose,
  syncConfig,
  onUpdateSyncConfig,
  customers,
  meterRecords,
  transactions,
  settings,
  onApplySyncedData,
  onDownloadSheet,
  authToken = '',
  userRole = 'admin',
  isBackendOutdated = false,
  onApiVersionDetected,
  onDataVersionDetected,
  expectedDataVersion = null,
  onPushSuccess
}) => {
  const [urlInput, setUrlInput] = useState(syncConfig.webAppUrl || '');
  const [activeMode, setActiveMode] = useState<'sync' | 'guide'>('sync');
  const [isLoading, setIsLoading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    type: 'idle' | 'success' | 'error' | 'warning';
    title: string;
    message: string;
    details?: string;
  }>({
    type: 'idle',
    title: '',
    message: ''
  });
  const [copiedScript, setCopiedScript] = useState<'setup' | 'code' | 'api' | 'migrasi' | null>(null);
  const [loadingScript, setLoadingScript] = useState<'setup' | 'code' | 'api' | 'migrasi' | null>(null);
  const [scriptCodes, setScriptCodes] = useState<Partial<Record<'setup' | 'code' | 'api' | 'migrasi', string>>>({});
  const [pushMode, setPushMode] = useState<'append-missing' | 'replace-master'>('append-missing');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [pulledDataVersion, setPulledDataVersion] = useState<number | null>(null);
  const effectiveExpectedDataVersion = pulledDataVersion ?? expectedDataVersion;
  const isMountedRef = useRef(true);
  const isOpenRef = useRef(isOpen);
  const wasOpenRef = useRef(false);
  isOpenRef.current = isOpen;
  const latestAuthTokenRef = useRef(authToken);
  latestAuthTokenRef.current = authToken;
  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const abortActiveRequest = () => {
    requestSeqRef.current += 1;
    const controller = activeAbortControllerRef.current;
    activeAbortControllerRef.current = null;
    if (controller) {
      controller.abort();
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortActiveRequest();
    };
  }, []);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setUrlInput(syncConfig.webAppUrl || '');
      setSyncStatus({ type: 'idle', title: '', message: '' });
      setPushMode('append-missing');
      setConfirmPhrase('');
      setPulledDataVersion(null);
    } else if (!isOpen && wasOpenRef.current) {
      abortActiveRequest();
      setIsLoading(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, syncConfig.webAppUrl]);

  useModalDialog(isOpen, onClose, isLoading);

  if (!isOpen) return null;

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const activePeriodTransactions = filterTransactionsByPeriod(transactions, displayPeriode)
    .filter(
      t =>
        !t.isCancelled &&
        !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase())
    );
  const totalKas = activePeriodTransactions.reduce((sum, t) => sum + (t.jumlahBayar || 0), 0);

  const handleCopyScript = async (target: 'setup' | 'code' | 'api' | 'migrasi') => {
    try {
      let code = scriptCodes[target];
      if (code === undefined) {
        setLoadingScript(target);
        const mod = await import('../../utils/appsScriptCode');
        code =
          target === 'setup'
            ? await mod.loadSetupGsCode()
            : target === 'code'
            ? await mod.loadCodeGsCode()
            : target === 'api'
            ? await mod.loadApiGsCode()
            : await mod.loadMigrasiGsCode();
        setScriptCodes(prev => ({ ...prev, [target]: code }));
      }
      const ok = await copyTextToClipboard(code);
      if (ok) {
        setCopiedScript(target);
        setTimeout(() => setCopiedScript(null), 2500);
      }
    } finally {
      setLoadingScript(null);
    }
  };

  const handleSaveUrl = () => {
    const trimmed = urlInput.trim();
    if (trimmed && !isValidGasWebAppUrl(trimmed)) {
      setSyncStatus({
        type: 'warning',
        title: 'URL Tidak Valid',
        message: 'URL Web App harus menggunakan https://script.google.com/.../exec yang valid.'
      });
      return;
    }
    const unchanged = trimmed === (syncConfig.webAppUrl || '').trim();
    onUpdateSyncConfig({
      ...syncConfig,
      webAppUrl: trimmed,
      status: !trimmed ? 'disconnected' : (unchanged ? syncConfig.status : 'disconnected')
    });
    setSyncStatus({
      type: 'success',
      title: 'URL Berhasil Disimpan',
      message: trimmed
        ? 'URL Google Apps Script Web App telah disimpan. Klik "Tarik Data dari Sheets" untuk memverifikasi koneksi.'
        : 'URL Google Apps Script Web App telah dikosongkan.'
    });
  };

  // 1. Tarik Data dari Google Sheets (Pull / Fetch)
  const handlePullFromSheets = async () => {
    const targetUrl = (urlInput.trim() || syncConfig.webAppUrl || '').trim();
    if (!targetUrl) {
      setSyncStatus({
        type: 'warning',
        title: 'URL Belum Diisi',
        message: 'Silakan masukkan URL Web App Google Apps Script terlebih dahulu di bawah.'
      });
      return;
    }
    if (!isValidGasWebAppUrl(targetUrl)) {
      setSyncStatus({
        type: 'warning',
        title: 'URL Tidak Valid',
        message: 'URL Web App harus menggunakan https://script.google.com/.../exec yang valid.'
      });
      return;
    }

    abortActiveRequest();
    const reqSeq = requestSeqRef.current;
    setIsLoading(true);
    setSyncStatus({
      type: 'idle',
      title: 'Menghubungi Google Sheets...',
      message: 'Sedang menarik data terbaru...'
    });

    const sessionTokenBefore = authToken;
    const isActiveSession = () =>
      isMountedRef.current &&
      isOpenRef.current &&
      requestSeqRef.current === reqSeq &&
      latestAuthTokenRef.current === sessionTokenBefore;

    let controller: AbortController | null = null;
    let timeoutId: number | null = null;
    let timedOut = false;

    try {
      if (authToken && !isBackendOutdated && targetUrl === (syncConfig.webAppUrl || '').trim()) {
        await flushOfflineActions(targetUrl, authToken);
        if (!isActiveSession()) return;
      }

      if (hasAnyPendingOfflineActions()) {
        setSyncStatus({
          type: 'warning',
          title: 'Antrean Offline Belum Terkirim',
          message: 'Masih ada data offline (termasuk antrean akun lain atau item tanpa pemilik yang dikarantina) yang belum tersinkronisasi ke server. Selesaikan atau periksa antrean terlebih dahulu agar data lokal tidak tertimpa.'
        });
        return;
      }

      controller = new AbortController();
      activeAbortControllerRef.current = controller;
      timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller?.abort();
      }, 30_000);
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({
          action: 'getAllData',
          token: authToken
        }),
        signal: controller.signal
      });
      if (!isActiveSession()) return;

      if (!response.ok) {
        throw new Error(`HTTP Error status: ${response.status} (${response.statusText})`);
      }

      const data = await readJsonWithAbort(response, controller.signal);
      if (!isActiveSession()) return;

      if (data && data.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        throw new Error(data.message || 'Sesi login telah berakhir. Silakan login kembali.');
      }

      if (isSnapshotUnstableResponse(data)) {
        throw new Error('Data server sedang berubah dan belum dapat dibaca secara konsisten. Silakan coba tarik ulang sesaat lagi.');
      }

      if (canApplySnapshotResponse(data)) {
        onApiVersionDetected?.(data.apiVersion);
        if (typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
          setPulledDataVersion(data.dataVersion);
          onDataVersionDetected?.(data.dataVersion);
        }
        const pulledCustomers = Array.isArray(data.customers) ? data.customers : undefined;
        const pulledMeters = Array.isArray(data.meterRecords) ? data.meterRecords : undefined;
        const pulledTransactions = Array.isArray(data.transactions)
          ? data.transactions.map((t: PaymentTransaction) => ({
              ...t,
              tanggal: formatTanggal(t.tanggal) || t.tanggal
            }))
          : undefined;
        const pulledSettings = data.settings
          ? {
              ...data.settings,
              periodeAktif: formatPeriode(data.settings.periodeAktif) || settings.periodeAktif
            }
          : undefined;

        onApplySyncedData({
          customers: pulledCustomers !== undefined ? pulledCustomers : customers,
          meterRecords: pulledMeters !== undefined ? pulledMeters : meterRecords,
          transactions: pulledTransactions !== undefined ? pulledTransactions : transactions,
          settings: pulledSettings,
          archivedReports: Array.isArray(data.archivedReports) ? data.archivedReports : undefined
        });

        const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        onUpdateSyncConfig({
          ...syncConfig,
          webAppUrl: targetUrl,
          lastSync: `${new Date().toLocaleDateString('id-ID')} ${timeStr}`,
          status: 'connected'
        });

        setSyncStatus({
          type: 'success',
          title: '✅ Tarik Data Berhasil!',
          message: `Berhasil menarik ${(pulledCustomers ?? customers).length} data pelanggan, ${(pulledMeters ?? meterRecords).length} meter, dan ${(pulledTransactions ?? transactions).length} transaksi dari Google Sheets Anda.`
        });
      } else {
        throw new Error(data.message || 'Respons tidak memuat data yang valid.');
      }
    } catch (err: any) {
      if (!isActiveSession()) return;
      console.error('Gagal sinkronisasi tarik:', err);
      const message = timedOut || err?.name === 'AbortError'
        ? 'Waktu tunggu habis saat menghubungi Google Sheets (30 detik). Silakan coba lagi.'
        : (err.message || 'Terjadi kesalahan saat menghubungi URL Web App.');
      setSyncStatus({
        type: 'error',
        title: 'Gagal Menghubungkan Google Sheets',
        message,
        details: 'Pastikan file Api.gs sudah di-deploy dengan akses "Siapa saja (Anyone)" dan URL berakhiran /exec.'
      });
      onUpdateSyncConfig({
        ...syncConfig,
        status: 'error',
        errorMessage: message
      });
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (controller && activeAbortControllerRef.current === controller) {
        activeAbortControllerRef.current = null;
      }
      if (isMountedRef.current && requestSeqRef.current === reqSeq) {
        setIsLoading(false);
      }
    }
  };
  // 2. Kirim Data ke Google Sheets (Push / Upload)
  const handlePushToSheets = async () => {
    if (isBackendOutdated) {
      setSyncStatus({
        type: 'error',
        title: 'Versi Backend Kedaluwarsa',
        message: 'Backend Apps Script perlu diperbarui ke versi terbaru sebelum mengirim data ke Google Spreadsheet.'
      });
      return;
    }
    if (userRole !== 'admin') {
      setSyncStatus({
        type: 'error',
        title: 'Akses Ditolak',
        message: 'Hanya pengguna dengan peran Admin yang dapat menimpa data Google Spreadsheet.'
      });
      return;
    }
    if (hasAnyPendingOfflineActions()) {
      setSyncStatus({
        type: 'warning',
        title: 'Antrean Offline Belum Terkirim',
        message: 'Masih ada perubahan offline (termasuk antrean akun lain atau item tanpa pemilik yang dikarantina) yang menunggu sinkronisasi. Selesaikan atau periksa antrean terlebih dahulu sebelum mengunggah data ke Google Spreadsheet.'
      });
      return;
    }
    const targetUrl = (urlInput.trim() || syncConfig.webAppUrl || '').trim();
    if (!targetUrl) {
      setSyncStatus({
        type: 'warning',
        title: 'URL Belum Diisi',
        message: 'Silakan masukkan URL Web App Google Apps Script terlebih dahulu di bawah.'
      });
      return;
    }
    if (!isValidGasWebAppUrl(targetUrl)) {
      setSyncStatus({
        type: 'warning',
        title: 'URL Tidak Valid',
        message: 'URL Web App harus menggunakan https://script.google.com/.../exec yang valid.'
      });
      return;
    }
    if (pushMode === 'replace-master' && (effectiveExpectedDataVersion === null || effectiveExpectedDataVersion === undefined)) {
      setSyncStatus({
        type: 'warning',
        title: 'Tarik Data Terbaru Dulu',
        message: 'Mode ganti data master wajib memiliki versi data server terbaru. Klik "Tarik Data Sekarang" terlebih dahulu agar data terbaru di server tidak tertimpa.'
      });
      return;
    }
    if (pushMode === 'replace-master' && confirmPhrase.trim() !== 'GANTI DATA MASTER') {
      setSyncStatus({
        type: 'warning',
        title: 'Konfirmasi Diperlukan',
        message: 'Untuk mengganti data master, ketik frasa persis GANTI DATA MASTER terlebih dahulu.'
      });
      return;
    }

    abortActiveRequest();
    const reqSeq = requestSeqRef.current;
    setIsLoading(true);
    setSyncStatus({
      type: 'idle',
      title: 'Mengirim Data...',
      message: 'Sedang mengunggah data aplikasi ke Google Spreadsheet...'
    });

    const normalizedCustomers = customers.map(c => {
      const cleanTunggakan = Math.max(0, Number(c.tunggakan) || 0);
      return {
        ...c,
        meterAwal: Number(c.meterAwal) || 0,
        tunggakan: cleanTunggakan,
        status: (cleanTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS') as 'LUNAS' | 'BELUM LUNAS'
      };
    });

    const customerMap = new Map(normalizedCustomers.map(c => [c.id, c]));

    const normalizedMeterRecords = meterRecords.map(m => {
      const cust = customerMap.get(m.id);
      const meterLalu = Number(m.meterLalu) || 0;
      const meterKini = Number(m.meterKini) || meterLalu;
      const pemakaian = Math.max(0, m.pemakaian !== undefined ? Number(m.pemakaian) : meterKini - meterLalu);
      const tarif = resolveMeterTarif(m, settings.tarifDefault);
      const biayaAir = m.biayaAir !== undefined ? Number(m.biayaAir) : pemakaian * tarif;
      const tunggakanLalu = Number(m.tunggakanLalu) || 0;
      const totalTagihan = Math.max(Number(m.totalTagihan) || 0, biayaAir + tunggakanLalu);
      const terbayar = Number(m.terbayar) || 0;
      let sisaTagihan = Math.max(0, totalTagihan - terbayar);

      if (cust && cust.status === 'LUNAS' && cust.tunggakan <= 0 && (terbayar > 0 || totalTagihan === 0 || m.status === 'LUNAS')) {
        sisaTagihan = 0;
      }

      const status: 'LUNAS' | 'BELUM LUNAS' = sisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS';

      return {
        ...m,
        meterLalu,
        meterKini,
        pemakaian,
        tarif,
        biayaAir,
        tunggakanLalu,
        totalTagihan,
        terbayar: status === 'LUNAS' ? Math.max(terbayar, totalTagihan) : terbayar,
        sisaTagihan,
        status
      };
    });

    const normalizedTransactions = transactions.map(t => ({
      ...t,
      tanggal: formatTanggal(t.tanggal) || t.tanggal
    }));

    const payload = {
      action: 'syncAllData',
      token: authToken,
      mode: pushMode,
      ...(pushMode === 'replace-master' ? { confirmPhrase: confirmPhrase.trim() } : {}),
      ...(effectiveExpectedDataVersion !== null && effectiveExpectedDataVersion !== undefined ? { expectedDataVersion: effectiveExpectedDataVersion } : {}),
      customers: normalizedCustomers,
      meterRecords: normalizedMeterRecords,
      transactions: normalizedTransactions,
      settings: {
        ...settings,
        periodeAktif: displayPeriode
      },
      timestamp: new Date().toISOString()
    };

    const sessionTokenBefore = authToken;
    const isActiveSession = () =>
      isMountedRef.current &&
      isOpenRef.current &&
      requestSeqRef.current === reqSeq &&
      latestAuthTokenRef.current === sessionTokenBefore;

    const controller = new AbortController();
    activeAbortControllerRef.current = controller;
    let timeoutId: number | null = null;
    let timedOut = false;

    try {
      timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 30_000);
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      if (!isActiveSession()) return;

      if (!response.ok) {
        throw new Error(`HTTP Error status: ${response.status} (${response.statusText || 'Gagal'})`);
      }

      let resData: any = null;
      try {
        resData = await readJsonWithAbort(response, controller.signal);
      } catch (jsonErr: any) {
        if (timedOut || jsonErr?.name === 'AbortError') throw jsonErr;
        throw new Error('Respons server bukan JSON yang valid. Pastikan Web App Apps Script sudah di-deploy dengan akses "Siapa saja (Anyone)".');
      }
      if (!isActiveSession()) return;

      if (resData && resData.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        throw new Error(resData.message || 'Sesi login telah berakhir. Silakan login kembali.');
      }

      if (!resData || (resData.status !== 'success' && resData.success !== true)) {
        throw new Error(resData?.message || 'Server menolak atau tidak mengonfirmasi keberhasilan sinkronisasi.');
      }

      const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      onUpdateSyncConfig({
        ...syncConfig,
        webAppUrl: targetUrl,
        lastSync: `${new Date().toLocaleDateString('id-ID')} ${timeStr}`,
        status: 'connected'
      });

      setConfirmPhrase('');
      setSyncStatus({
        type: 'success',
        title: 'Kirim Data Berhasil!',
        message: resData?.message || `Seluruh data (${customers.length} pelanggan, ${transactions.length} transaksi) berhasil dikirimkan ke Google Spreadsheet Anda!`
      });
      onPushSuccess?.();
    } catch (err: any) {
      if (!isActiveSession()) return;
      console.error('Gagal kirim data:', err);
      const message = timedOut || err?.name === 'AbortError'
        ? 'Waktu tunggu habis saat mengirim data ke Spreadsheet (30 detik). Silakan periksa data server sebelum mengulang.'
        : (err.message || 'Tidak dapat mengirim data ke Apps Script.');
      setSyncStatus({
        type: 'error',
        title: 'Gagal Mengirim Data ke Spreadsheet',
        message,
        details: 'Jika menggunakan CORS dari browser, pastikan file Api.gs di spreadsheet memiliki handler doPost yang aktif.'
      });
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (activeAbortControllerRef.current === controller) {
        activeAbortControllerRef.current = null;
      }
      if (isMountedRef.current && requestSeqRef.current === reqSeq) {
        setIsLoading(false);
      }
    }
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col my-auto max-h-[92vh]">
        {/* Modal Header */}
        <div className="bg-slate-800/90 border-b border-slate-700/80 px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 flex items-center justify-center">
              <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin text-cyan-300' : ''}`} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-white">Sinkronisasi Google Sheets</h3>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex items-center gap-1 border whitespace-nowrap shrink-0 ${
                  syncConfig.webAppUrl 
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' 
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${syncConfig.webAppUrl ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                  {syncConfig.webAppUrl ? 'Siap Sinkron' : 'Belum Terhubung'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Hubungkan aplikasi ini dua arah dengan Google Spreadsheet Anda secara live
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            aria-label="Tutup modal sinkronisasi"
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Selector */}
        <div className="flex border-b border-slate-800 bg-slate-900/60 px-5 pt-3 gap-2">
          <button
            onClick={() => setActiveMode('sync')}
            className={`pb-2.5 px-3 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all ${
              activeMode === 'sync'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Aksi Sinkronisasi Langsung</span>
          </button>
          <button
            onClick={() => setActiveMode('guide')}
            className={`pb-2.5 px-3 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all ${
              activeMode === 'guide'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Panduan Pasang Script (3 Menit)</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {activeMode === 'sync' ? (
            <>
              {/* Status Alert Banner */}
              {syncStatus.type !== 'idle' && (
                <div className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                  syncStatus.type === 'success'
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : syncStatus.type === 'error'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                    : 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                }`}>
                  <div className="flex items-center gap-2 font-bold text-sm">
                    {syncStatus.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                    {syncStatus.type === 'error' && <AlertTriangle className="w-4 h-4 text-rose-400" />}
                    {syncStatus.type === 'warning' && <HelpCircle className="w-4 h-4 text-amber-400" />}
                    <span>{syncStatus.title}</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">{syncStatus.message}</p>
                  {syncStatus.details && (
                    <p className="text-[11px] text-slate-400 pt-1 border-t border-slate-700/50 mt-1.5">
                      💡 {syncStatus.details}
                    </p>
                  )}
                </div>
              )}

              {/* URL Input Box */}
              <div className="bg-slate-800/60 border border-slate-700/70 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <Globe className="w-4 h-4 text-cyan-400" />
                    <span>Google Apps Script Web App URL (doGet/doPost)</span>
                  </label>
                  {syncConfig.lastSync && (
                    <span className="text-[10px] text-slate-400 font-mono">
                      Terakhir: {syncConfig.lastSync}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    placeholder="https://script.google.com/macros/s/.../exec"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    className="flex-1 bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-xl px-3.5 py-2 text-xs text-white outline-none font-mono"
                  />
                  <button
                    onClick={handleSaveUrl}
                    className="bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-colors shrink-0"
                  >
                    Simpan
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  Dapatkan URL ini dari menu <strong>Terapkan &gt; Penerapan Baru &gt; Aplikasi Web</strong> pada editor Apps Script di Google Sheets Anda.
                </p>
              </div>

              {/* Action Buttons: Pull & Push */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* 1. Tarik Data (Pull) */}
                <div className="bg-gradient-to-b from-cyan-950/40 to-slate-900 border border-cyan-800/40 hover:border-cyan-500/60 rounded-xl p-4 flex flex-col justify-between space-y-3 transition-colors">
                  <div>
                    <div className="w-8 h-8 rounded-lg bg-cyan-500/20 text-cyan-400 flex items-center justify-center mb-2">
                      <ArrowDownToLine className="w-4 h-4" />
                    </div>
                    <h4 className="font-bold text-sm text-cyan-200">Tarik dari Spreadsheet</h4>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                      Mengambil data terbaru (pelanggan, angka meter, riwayat kasir) yang ada di spreadsheet ke dalam web app ini.
                    </p>
                  </div>
                  <button
                    onClick={handlePullFromSheets}
                    disabled={isLoading}
                    className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-2 shadow-md shadow-cyan-900/40 transition-all active:scale-95"
                  >
                    <ArrowDownToLine className="w-4 h-4" />
                    <span>{isLoading ? 'Menghubungi...' : 'Tarik Data Sekarang'}</span>
                  </button>
                </div>

                {/* 2. Kirim Data (Push) */}
                <div className="bg-gradient-to-b from-emerald-950/40 to-slate-900 border border-emerald-800/40 hover:border-emerald-500/60 rounded-xl p-4 flex flex-col justify-between space-y-3 transition-colors">
                  <div className="space-y-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                      <ArrowUpFromLine className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-emerald-200">Kirim ke Spreadsheet</h4>
                      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                        Kirim data aktif ({customers.length} pelanggan, {activePeriodTransactions.length} kas {displayPeriode}) ke Google Sheets. Backup Drive otomatis dibuat sebelum proses berjalan.
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <label className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer text-[11px] transition-colors ${
                        pushMode === 'append-missing'
                          ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-100'
                          : 'bg-slate-950/60 border-slate-700/70 text-slate-300 hover:border-slate-600'
                      }`}>
                        <input
                          type="radio"
                          name="syncPushMode"
                          value="append-missing"
                          checked={pushMode === 'append-missing'}
                          onChange={() => {
                            setPushMode('append-missing');
                            setConfirmPhrase('');
                          }}
                          className="mt-0.5 accent-emerald-500"
                        />
                        <span>
                          <strong className="block font-semibold">Tambah Data Baru Saja (Aman)</strong>
                          <span className="text-[10px] text-slate-400">Hanya menambah data yang belum ada di Spreadsheet.</span>
                        </span>
                      </label>

                      <label className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer text-[11px] transition-colors ${
                        pushMode === 'replace-master'
                          ? 'bg-amber-500/15 border-amber-500/50 text-amber-100'
                          : 'bg-slate-950/60 border-slate-700/70 text-slate-300 hover:border-slate-600'
                      }`}>
                        <input
                          type="radio"
                          name="syncPushMode"
                          value="replace-master"
                          checked={pushMode === 'replace-master'}
                          onChange={() => setPushMode('replace-master')}
                          className="mt-0.5 accent-amber-500"
                        />
                        <span>
                          <strong className="block font-semibold">Ganti Data Master (Pelanggan &amp; Meter)</strong>
                          <span className="text-[10px] text-slate-400">Menimpa DATA PELANGGAN &amp; INPUT METER saja.</span>
                        </span>
                      </label>
                    </div>

                    {pushMode === 'replace-master' && (
                      <div className="p-2.5 rounded-lg bg-amber-950/50 border border-amber-500/50 space-y-1.5 text-[10px] text-amber-200">
                        <p className="leading-snug">
                          <strong>Perhatian:</strong> Sheet <span className="font-mono">RIWAYAT PEMBAYARAN</span> &amp;{' '}
                          <span className="font-mono">PEMBAYARAN</span> <strong>tidak akan pernah ditimpa</strong>. Ketik{' '}
                          <strong className="font-mono text-white">GANTI DATA MASTER</strong> untuk melanjutkan:
                        </p>
                        <input
                          type="text"
                          value={confirmPhrase}
                          onChange={(e) => setConfirmPhrase(e.target.value)}
                          placeholder="GANTI DATA MASTER"
                          className="w-full bg-slate-950 border border-amber-500/50 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-[11px] font-mono text-white outline-none"
                        />
                      </div>
                    )}
                  </div>
                  <button
                    onClick={handlePushToSheets}
                    disabled={
                      isLoading ||
                      isBackendOutdated ||
                      (pushMode === 'replace-master' && (
                        confirmPhrase.trim() !== 'GANTI DATA MASTER' ||
                        effectiveExpectedDataVersion === null ||
                        effectiveExpectedDataVersion === undefined
                      ))
                    }
                    className={`w-full disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 ${
                      pushMode === 'replace-master'
                        ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-900/40'
                        : 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-900/40'
                    }`}
                  >
                    <ArrowUpFromLine className="w-4 h-4" />
                    <span>
                      {isLoading
                        ? 'Mengirim...'
                        : isBackendOutdated
                        ? 'Perbarui Backend Dulu'
                        : pushMode === 'replace-master'
                        ? 'Ganti Data Master'
                        : 'Kirim Data Sekarang'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Data Summary Card */}
              <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-cyan-400" />
                  <span className="text-slate-300 font-medium">Data {displayPeriode}:</span>
                </div>
                <div className="flex items-center gap-3 text-slate-400 font-mono text-[11px]">
                  <span><strong>{customers.length}</strong> Pelanggan</span>
                  <span>•</span>
                  <span><strong>{activePeriodTransactions.length}</strong> Transaksi ({displayPeriode})</span>
                  <span>•</span>
                  <span className="text-emerald-400 font-bold">{formatRupiah(totalKas)}</span>
                </div>
              </div>

              {/* Alternatif Cepat: Unduh Template File Langsung */}
              <div className="pt-1 flex items-center justify-between border-t border-slate-800/80">
                <span className="text-xs text-slate-400">
                  Belum sempat deploy Web App? Anda bisa mengunduh file spreadsheet secara instan:
                </span>
                <button
                  onClick={onDownloadSheet}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors shrink-0 ml-2"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Unduh .xlsx</span>
                </button>
              </div>
            </>
          ) : (
            /* Guide Tab */
            <div className="space-y-4 text-xs">
              <div className="bg-cyan-950/30 border border-cyan-800/50 p-4 rounded-xl space-y-2">
                <h4 className="font-bold text-sm text-cyan-300 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-cyan-400" />
                  <span>3 Langkah Mudah Mengaktifkan Sinkronisasi Live</span>
                </h4>
                <p className="text-slate-300 leading-relaxed">
                  Ikuti langkah berikut agar data aplikasi web di HP Android atau Laptop langsung terhubung ke Google Spreadsheet Anda:
                </p>
              </div>

              {/* Step 1 */}
              <div className="bg-slate-800/60 border border-slate-700/70 p-3.5 rounded-xl space-y-1.5">
                <div className="font-bold text-white flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-cyan-600 text-white flex items-center justify-center text-[11px]">1</span>
                  <span>Buka Google Spreadsheet &amp; Menu Apps Script</span>
                </div>
                <p className="text-slate-400 leading-relaxed pl-7">
                  Buka Google Spreadsheet baru (ketik: <code>sheets.new</code>) atau buka spreadsheet Anda, lalu klik menu <strong>Ekstensi</strong> &gt; <strong>Apps Script</strong>.
                </p>
              </div>

              {/* Step 2 */}
              <div className="bg-slate-800/60 border border-slate-700/70 p-3.5 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-white flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-cyan-600 text-white flex items-center justify-center text-[11px]">2</span>
                    <span>Buat 4 File Script (Setup.gs, Code.gs, Api.gs, Migrasi.gs)</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      disabled={loadingScript !== null}
                      onClick={() => void handleCopyScript('setup')}
                      className="bg-slate-700 hover:bg-slate-600 text-cyan-300 border border-slate-600 text-[11px] font-semibold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {copiedScript === 'setup' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : loadingScript === 'setup' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedScript === 'setup' ? 'Setup.gs Tersalin!' : loadingScript === 'setup' ? 'Memuat...' : 'Salin Setup.gs'}</span>
                    </button>
                    <button
                      disabled={loadingScript !== null}
                      onClick={() => void handleCopyScript('code')}
                      className="bg-slate-700 hover:bg-slate-600 text-cyan-300 border border-slate-600 text-[11px] font-semibold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {copiedScript === 'code' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : loadingScript === 'code' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedScript === 'code' ? 'Code.gs Tersalin!' : loadingScript === 'code' ? 'Memuat...' : 'Salin Code.gs'}</span>
                    </button>
                    <button
                      disabled={loadingScript !== null}
                      onClick={() => void handleCopyScript('api')}
                      className="bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {copiedScript === 'api' ? <Check className="w-3.5 h-3.5" /> : loadingScript === 'api' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedScript === 'api' ? 'Api.gs Tersalin!' : loadingScript === 'api' ? 'Memuat...' : 'Salin Api.gs'}</span>
                    </button>
                    <button
                      disabled={loadingScript !== null}
                      onClick={() => void handleCopyScript('migrasi')}
                      className="bg-slate-700 hover:bg-slate-600 text-amber-300 border border-slate-600 text-[11px] font-semibold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {copiedScript === 'migrasi' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : loadingScript === 'migrasi' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedScript === 'migrasi' ? 'Migrasi.gs Tersalin!' : loadingScript === 'migrasi' ? 'Memuat...' : 'Salin Migrasi.gs'}</span>
                    </button>
                  </div>
                </div>
                <p className="text-slate-400 leading-relaxed pl-7">
                  Buat 4 file skrip bernama <code>Setup.gs</code>, <code>Code.gs</code>, <code>Api.gs</code>, dan <code>Migrasi.gs</code> di Apps Script, lalu tempel masing-masing kode di atas. Jalankan <code>setupSemuaSheet</code> untuk menyiapkan ke-10 sheet (termasuk <code>USERS</code>, <code>AUDIT_LOG</code>, &amp; <code>PENGAJUAN_REVISI</code>).
                </p>
              </div>

              {/* Step 3 */}
              <div className="bg-slate-800/60 border border-slate-700/70 p-3.5 rounded-xl space-y-1.5">
                <div className="font-bold text-white flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-cyan-600 text-white flex items-center justify-center text-[11px]">3</span>
                  <span>Terapkan Sebagai Aplikasi Web (Deploy)</span>
                </div>
                <div className="text-slate-400 leading-relaxed pl-7 space-y-1">
                  <div>1. Klik tombol biru <strong>Terapkan (Deploy)</strong> di pojok kanan atas &gt; <strong>Penerapan baru (New deployment)</strong>.</div>
                  <div>2. Klik ikon gerigi (Pilih jenis) &gt; pilih <strong>Aplikasi web (Web app)</strong>.</div>
                  <div>3. Jalankan sebagai: <strong>Saya (Me)</strong>.</div>
                  <div>4. Siapa yang memiliki akses: <strong>Siapa saja (Anyone)</strong>.</div>
                  <div>5. Klik <strong>Terapkan</strong>, berikan izin, lalu salin URL yang berakhiran <code>/exec</code> ke kolom di tab sebelumnya!</div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-800/90 border-t border-slate-700/80 px-5 py-3 flex items-center justify-end">
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            className="bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white font-semibold py-2 px-5 rounded-xl text-xs transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
