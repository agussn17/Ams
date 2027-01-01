import React, { useState, useMemo, useEffect } from 'react';
import {
  Code2,
  Copy,
  Check,
  Download,
  BookOpen,
  Terminal,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../../types';
import {
  generateSetupGsCode,
  loadApiGsCode,
  loadCodeGsCode,
  loadMigrasiGsCode,
  loadSetupGsCode
} from '../../utils/appsScriptCode';
import { copyTextToClipboard, formatPeriode, formatRupiah } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';

interface AppsScriptHubViewProps {
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  onDownloadTemplate: () => void;
}

export const AppsScriptHubView: React.FC<AppsScriptHubViewProps> = ({
  settings,
  customers,
  meterRecords,
  transactions,
  onDownloadTemplate
}) => {
  const [activeFile, setActiveFile] = useState<'setup' | 'code' | 'api' | 'migrasi'>('setup');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rawCodes, setRawCodes] = useState<Partial<Record<'setup' | 'code' | 'api' | 'migrasi', string>>>({});
  const [loadingFile, setLoadingFile] = useState<'setup' | 'code' | 'api' | 'migrasi' | null>(null);
  const [loadError, setLoadError] = useState<string>('');

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  useEffect(() => {
    if (rawCodes[activeFile] !== undefined) {
      setLoadError('');
      return;
    }
    let cancelled = false;
    setLoadingFile(activeFile);
    setLoadError('');

    const loader =
      activeFile === 'setup'
        ? loadSetupGsCode
        : activeFile === 'code'
        ? loadCodeGsCode
        : activeFile === 'api'
        ? loadApiGsCode
        : loadMigrasiGsCode;

    void loader()
      .then((content) => {
        if (!cancelled) {
          setRawCodes((prev) => ({ ...prev, [activeFile]: content }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Gagal memuat file skrip. Periksa koneksi internet lalu coba lagi.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFile(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeFile, rawCodes]);

  const dynamicSetupCode = useMemo(() => {
    if (!rawCodes.setup) return '';
    return generateSetupGsCode(rawCodes.setup, settings, customers, meterRecords, transactions);
  }, [rawCodes.setup, settings, customers, meterRecords, transactions]);

  const totalKasTerkini = useMemo(() => {
    return filterTransactionsByPeriod(transactions, displayPeriode)
      .filter(t => !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase()))
      .reduce((sum, t) => sum + (t.jumlahBayar || 0), 0);
  }, [transactions, displayPeriode]);

  const totalTunggakanTerkini = useMemo(() => {
    return customers.reduce((sum, c) => sum + (c.tunggakan || 0), 0);
  }, [customers]);

  const files = [
    {
      id: 'setup' as const,
      fileName: 'Setup.gs',
      desc: 'Skrip setup dinamis berisi data pelanggan, tarif, periode, dan transaksi terbaru dari aplikasi web.',
      code: dynamicSetupCode,
      tag: '10 SHEET & DATA TERBARU'
    },
    {
      id: 'code' as const,
      fileName: 'Code.gs',
      desc: 'Backend logika: Menu kustom "💧 AIR System", Cek Sheet USERS, Catat Meter, Revisi Meter, Pembayaran, Pembatalan Kas (Void), dan Tutup Periode.',
      code: rawCodes.code || '',
      tag: 'MENU & LOGIKA GOOGLE SHEET'
    },
    {
      id: 'api' as const,
      fileName: 'Api.gs',
      desc: 'Endpoint Web App (doGet / doPost) dengan autentikasi Login (USERS), Token Sesi, Hak Akses (admin/petugas), dan sinkronisasi data.',
      code: rawCodes.api || '',
      tag: 'REST API & KONEKSI HP'
    },
    {
      id: 'migrasi' as const,
      fileName: 'Migrasi.gs',
      desc: 'Skrip migrasi skema V2 yang aman dan idempoten (backup otomatis, header RIWAYAT PEMBAYARAN I:L, sheet AUDIT_LOG, bekukan tarif tercatat, SETTING!B8–B9).',
      code: rawCodes.migrasi || '',
      tag: 'MIGRASI SKEMA V2'
    }
  ];

  const currentFile = files.find(f => f.id === activeFile)!;
  const isCurrentFileLoading = loadingFile === activeFile && !currentFile.code;

  const handleCopy = async (code: string, id: string) => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2500);
    }
  };

  const handleDownloadFile = (fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="space-y-6 pb-20 md:pb-6">
      {/* Hero Banner */}
      <div className="bg-gradient-to-r from-blue-900/60 via-slate-800 to-cyan-950/60 border border-cyan-800/40 rounded-2xl p-5 shadow-xl relative overflow-hidden">
        <div className="max-w-3xl space-y-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/20 text-cyan-300 text-xs font-semibold">
            <Code2 className="w-3.5 h-3.5" />
            <span>Google Apps Script &amp; Spreadsheet Center</span>
          </div>
          <h2 className="text-2xl font-extrabold text-white tracking-tight">
            Kode Google Apps Script Resmi (10 Sheet &amp; Sistem Login)
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            Seluruh skrip di bawah ini sudah mencakup sistem Login &amp; Hak Akses (<code>USERS</code>), token sesi, hashing password, normalisasi tanggal, rumus kas Dashboard yang mengecualikan transaksi batal/revisi, serta fitur revisi dan pembatalan kas untuk <strong>{customers.length} pelanggan</strong> (Kas {displayPeriode}: {formatRupiah(totalKasTerkini)}).
          </p>
        </div>

        {/* Status Snapshot Banner */}
        <div className="mt-4 pt-3 border-t border-cyan-800/30 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="bg-slate-900/80 p-2.5 rounded-lg border border-cyan-900/40">
            <span className="text-slate-400 block text-[10px]">Data Pelanggan</span>
            <span className="font-bold text-white text-sm">{customers.length} Pelanggan</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-lg border border-cyan-900/40">
            <span className="text-slate-400 block text-[10px]">Tarif Aktif</span>
            <span className="font-bold text-cyan-400 text-sm">{formatRupiah(settings.tarifDefault)}/m³</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-lg border border-cyan-900/40">
            <span className="text-slate-400 block text-[10px]">Kas Diterima ({displayPeriode})</span>
            <span className="font-bold text-emerald-400 text-sm">{formatRupiah(totalKasTerkini)}</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-lg border border-cyan-900/40">
            <span className="text-slate-400 block text-[10px]">Total Tunggakan</span>
            <span className="font-bold text-amber-400 text-sm">{formatRupiah(totalTunggakanTerkini)}</span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={onDownloadTemplate}
            className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-lg shadow-emerald-600/30 flex items-center gap-2 transition-all active:scale-95"
          >
            <Download className="w-4 h-4" />
            <span>Unduh File Spreadsheet Template (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* 4 Langkah Pemasangan Step-by-Step */}
      <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-5 shadow-xl space-y-4">
        <h3 className="font-bold text-base text-white flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-cyan-400" />
          <span>Panduan Langkah Demi Langkah (Step-by-Step Tanpa Keliru)</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-900/80 p-3.5 rounded-xl border border-slate-700 space-y-1.5">
            <span className="w-6 h-6 rounded-full bg-cyan-600 text-white font-bold flex items-center justify-center text-xs">
              1
            </span>
            <p className="font-bold text-white text-sm">Buka Google Sheets</p>
            <p className="text-slate-400 text-[11px] leading-relaxed">
              Buka Google Sheets baru di browser (ketik <code>sheets.new</code>) di akun Google Anda.
            </p>
          </div>

          <div className="bg-slate-900/80 p-3.5 rounded-xl border border-slate-700 space-y-1.5">
            <span className="w-6 h-6 rounded-full bg-cyan-600 text-white font-bold flex items-center justify-center text-xs">
              2
            </span>
            <p className="font-bold text-white text-sm">Buka Apps Script</p>
            <p className="text-slate-400 text-[11px] leading-relaxed">
              Di menu atas Google Sheets, klik menu <strong>Ekstensi</strong> &gt; <strong>Apps Script</strong>.
            </p>
          </div>

          <div className="bg-slate-900/80 p-3.5 rounded-xl border border-slate-700 space-y-1.5">
            <span className="w-6 h-6 rounded-full bg-cyan-600 text-white font-bold flex items-center justify-center text-xs">
              3
            </span>
            <p className="font-bold text-white text-sm">Tempel Script</p>
            <p className="text-slate-400 text-[11px] leading-relaxed">
              Buat file <code>Setup.gs</code>, <code>Code.gs</code>, <code>Api.gs</code>, dan <code>Migrasi.gs</code> di Apps Script, lalu klik <strong>Salin Semua Kode</strong> di tab bawah.
            </p>
          </div>

          <div className="bg-slate-900/80 p-3.5 rounded-xl border border-slate-700 space-y-1.5">
            <span className="w-6 h-6 rounded-full bg-cyan-600 text-white font-bold flex items-center justify-center text-xs">
              4
            </span>
            <p className="font-bold text-white text-sm">Jalankan Setup &amp; Deploy</p>
            <p className="text-slate-400 text-[11px] leading-relaxed">
              Jalankan fungsi <code>setupSemuaSheet</code> untuk membuat ke-10 sheet (termasuk <code>USERS</code>, <code>AUDIT_LOG</code>, &amp; <code>PENGAJUAN_REVISI</code>) &amp; {customers.length} data pelanggan, lalu deploy <code>Api.gs</code> sebagai Web App!
            </p>
          </div>
        </div>
      </div>
      {/* Tabs Pilihan File Script */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {files.map((file) => (
            <button
              key={file.id}
              onClick={() => setActiveFile(file.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                activeFile === file.id
                  ? 'bg-cyan-600 text-white shadow-md shadow-cyan-600/30'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>{file.fileName}</span>
            </button>
          ))}
        </div>

        {/* Code Viewer Container */}
        <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
          {/* Header File Info */}
          <div className="bg-slate-900/90 border-b border-slate-800 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-sm text-cyan-400">
                  {currentFile.fileName}
                </span>
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                  {currentFile.tag}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {currentFile.desc}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                disabled={!currentFile.code || isCurrentFileLoading}
                onClick={() => handleDownloadFile(currentFile.fileName, currentFile.code)}
                className="bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 border border-slate-700 font-semibold text-xs px-3 py-2 rounded-xl flex items-center justify-center gap-1.5 transition-all"
                title="Unduh file script"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Unduh File</span>
              </button>
              
              <button
                disabled={!currentFile.code || isCurrentFileLoading}
                onClick={() => handleCopy(currentFile.code, currentFile.id)}
                className="bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs px-4 py-2 rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-cyan-600/30 transition-all active:scale-95"
              >
                {copiedKey === currentFile.id ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-300" />
                    <span>Tersalin ke Clipboard!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Salin Semua Kode</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Pre Code Box */}
          <div className="relative max-h-[520px] overflow-auto p-4 bg-slate-950 text-slate-300 font-mono text-xs leading-relaxed select-all">
            {isCurrentFileLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-slate-400 font-sans">
                <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                <span>Memuat {currentFile.fileName}...</span>
              </div>
            ) : loadError ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-rose-300 font-sans text-center">
                <AlertCircle className="w-5 h-5 text-rose-400" />
                <span>{loadError}</span>
              </div>
            ) : (
              <pre>
                <code>{currentFile.code}</code>
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
