import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollText,
  Search,
  RefreshCw,
  Download,
  Eye,
  X,
  WifiOff,
  AlertCircle,
  Filter,
  Copy,
  Check,
  ShieldCheck,
  Info
} from 'lucide-react';
import { AuditLogEntry } from '../../types';
import { copyTextToClipboard, isValidGasWebAppUrl, sanitizeSpreadsheetFormulaValue } from '../../utils/formatters';
import { useModalDialog } from '../../hooks/useModalDialog';

interface AuditLogViewProps {
  webAppUrl?: string;
  authToken?: string;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
}

const ACTION_LABELS: Record<string, string> = {
  saveMeter: 'Catat Meter',
  reviseMeter: 'Revisi Meter',
  resetMeter: 'Reset Meter',
  processPayment: 'Pembayaran',
  revisePayment: 'Revisi Bayar',
  cancelPayment: 'Batal Bayar',
  reconcileCash: 'Rekonsiliasi Kas',
  rolloverPeriod: 'Tutup Periode',
  addCustomer: 'Tambah Pelanggan',
  updateCustomer: 'Edit Pelanggan',
  deleteCustomer: 'Hapus Pelanggan',
  addUser: 'Tambah User',
  updateUser: 'Edit User',
  deleteUser: 'Hapus User',
  forceLogoutUser: 'Logout Paksa',
  changeOwnPassword: 'Ganti Password',
  updateSettings: 'Ubah Pengaturan',
  syncAllData: 'Sinkronisasi Data',
  syncDatabase: 'Sinkronisasi Database',
  resetAllData: 'Reset Total Data',
  submitRevisionRequest: 'Ajukan Revisi',
  approveRevisionRequest: 'Setujui Revisi',
  rejectRevisionRequest: 'Tolak Revisi'
};

const ENTITY_OPTIONS = [
  { value: 'ALL', label: 'Semua Entitas' },
  { value: 'METER', label: 'METER' },
  { value: 'PAYMENT', label: 'PAYMENT' },
  { value: 'CUSTOMER', label: 'CUSTOMER' },
  { value: 'USER', label: 'USER' },
  { value: 'SETTINGS', label: 'SETTINGS' },
  { value: 'PERIOD', label: 'PERIOD' },
  { value: 'RECONCILIATION', label: 'RECONCILIATION' },
  { value: 'REVISION_REQUEST', label: 'REVISION_REQUEST' },
  { value: 'SYNC', label: 'SYNC' },
  { value: 'SYSTEM', label: 'SYSTEM' }
];

function getActionLabel(aksi: string): string {
  return ACTION_LABELS[aksi] || aksi || '-';
}

function getActionBadgeClass(aksi: string): string {
  const key = aksi.toLowerCase();
  if (
    key.includes('delete') ||
    key.includes('cancel') ||
    key.includes('reset') ||
    key.includes('forcelogout') ||
    key.includes('reject')
  ) {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
  if (
    key.includes('revise') ||
    key.includes('reconcile') ||
    key.includes('rollover') ||
    key.includes('settings') ||
    key.includes('submitrevision') ||
    key.includes('password')
  ) {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  if (
    key.includes('payment') ||
    key.includes('approve') ||
    key.includes('savemeter') ||
    key.includes('add')
  ) {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (key.includes('sync')) {
    return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
  }
  return 'bg-slate-700/60 text-slate-200 border-slate-600';
}

function formatJsonBlock(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '-';
  try {
    const parsed = JSON.parse(trimmed);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return trimmed;
  }
}

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = sanitizeSpreadsheetFormulaValue(raw);
  return `"${safe.replace(/"/g, '""')}"`;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  webAppUrl,
  authToken,
  onShowToast
}) => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [selectedAksi, setSelectedAksi] = useState<string>('ALL');
  const [selectedEntityType, setSelectedEntityType] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isExportingCsv, setIsExportingCsv] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);
  const [copiedRequestId, setCopiedRequestId] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const abortControllerRef = useRef<AbortController | null>(null);

  const isUrlValid = isValidGasWebAppUrl(webAppUrl);
  const hasToken = Boolean(String(authToken || '').trim());
  const canQueryServer = isUrlValid && hasToken && isOnline;

  const detailDialogRef = useModalDialog(Boolean(selectedLog), () => setSelectedLog(null));

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timerId);
  }, [searchInput]);

  useEffect(() => {
    setCopiedRequestId(false);
  }, [selectedLog]);

  const fetchAuditLogs = useCallback(
    async (notifyOnError = false, offset = 0, append = false) => {
      if (!canQueryServer || !webAppUrl || !authToken) return;

      if (!append) {
        abortControllerRef.current?.abort();
      }
      const controller = new AbortController();
      if (!append) {
        abortControllerRef.current = controller;
      }
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 15_000);

      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setErrorMsg('');

      try {
        const res = await fetch(webAppUrl.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'getAuditLogs',
            token: authToken,
            limit: 250,
            offset,
            aksi: selectedAksi,
            entityType: selectedEntityType,
            search: debouncedSearch
          }),
          signal: controller.signal
        });

        const payload = await res.json();
        if (controller.signal.aborted || (!append && abortControllerRef.current !== controller)) return;

        if (payload?.authRequired === true) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }

        if (!res.ok || payload?.success === false || payload?.status === 'error') {
          const msg = payload?.message || 'Gagal memuat log audit dari server.';
          setErrorMsg(msg);
          if (notifyOnError) {
            onShowToast?.(msg, 'error', 'Gagal Memuat Log Audit');
          }
          return;
        }

        const nextRows: AuditLogEntry[] = Array.isArray(payload?.logs) ? payload.logs : [];
        if (append) {
          setLogs((prev) => [...prev, ...nextRows]);
        } else {
          setLogs(nextRows);
        }
        setTotalCount(Number(payload?.totalCount) || 0);
        if (Array.isArray(payload?.availableActions)) {
          setAvailableActions(payload.availableActions);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          if (timedOut && (append || abortControllerRef.current === controller)) {
            const msg = 'Waktu tunggu habis saat memuat log audit (15 detik). Silakan coba lagi.';
            setErrorMsg(msg);
            if (notifyOnError) {
              onShowToast?.(msg, 'error', 'Waktu Tunggu Habis');
            }
          }
          return;
        }
        if (!append && abortControllerRef.current !== controller) return;
        const msg = 'Tidak dapat terhubung ke server Google Apps Script. Periksa koneksi internet Anda.';
        setErrorMsg(msg);
        if (notifyOnError) {
          onShowToast?.(msg, 'error', 'Koneksi Gagal');
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (append) {
          setIsLoadingMore(false);
        } else if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [canQueryServer, webAppUrl, authToken, selectedAksi, selectedEntityType, debouncedSearch, onShowToast]
  );

  useEffect(() => {
    if (!canQueryServer) {
      abortControllerRef.current?.abort();
      setIsLoading(false);
      return;
    }
    void fetchAuditLogs(false);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [canQueryServer, fetchAuditLogs]);

  const mergedActionOptions = useMemo(() => {
    const knownKeys = Object.keys(ACTION_LABELS);
    const unique = new Set<string>([...knownKeys, ...availableActions]);
    return Array.from(unique).sort((a, b) => getActionLabel(a).localeCompare(getActionLabel(b), 'id'));
  }, [availableActions]);

  const handleExportCsv = async () => {
    if (logs.length === 0 || isExportingCsv) return;

    let rowsToExport: AuditLogEntry[] = logs;
    let exportTruncated = false;

    if (totalCount > logs.length && canQueryServer && webAppUrl && authToken) {
      setIsExportingCsv(true);
      try {
        const collected: AuditLogEntry[] = [];
        const pageSize = 500;
        const maxPages = 20;
        let offset = 0;
        let serverTotal = totalCount;

        for (let page = 0; page < maxPages; page++) {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
          let payload: any;
          try {
            const res = await fetch(webAppUrl.trim(), {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({
                action: 'getAuditLogs',
                token: authToken,
                limit: pageSize,
                offset,
                aksi: selectedAksi,
                entityType: selectedEntityType,
                search: debouncedSearch
              }),
              signal: controller.signal
            });
            payload = await res.json();
            if (payload?.authRequired === true) {
              window.dispatchEvent(new Event('auth-expired'));
              return;
            }
            if (!res.ok || payload?.success === false || payload?.status === 'error') {
              throw new Error(payload?.message || 'Gagal mengambil seluruh halaman log audit.');
            }
          } finally {
            window.clearTimeout(timeoutId);
          }

          const batch: AuditLogEntry[] = Array.isArray(payload?.logs) ? payload.logs : [];
          collected.push(...batch);
          serverTotal = Number(payload?.totalCount) || collected.length;
          offset += batch.length;

          if (!payload?.hasMore || batch.length === 0 || offset >= serverTotal) {
            break;
          }
          if (page === maxPages - 1 && offset < serverTotal) {
            exportTruncated = true;
          }
        }

        if (collected.length > 0) {
          rowsToExport = collected;
        }
      } catch (err) {
        const msg = (err as Error)?.message || 'Gagal memuat seluruh log audit dari server.';
        onShowToast?.(msg, 'error', 'Export CSV Gagal');
        setIsExportingCsv(false);
        return;
      } finally {
        setIsExportingCsv(false);
      }
    }

    const headers = [
      'Timestamp',
      'RequestId',
      'Username',
      'Role',
      'Aksi',
      'LabelAksi',
      'EntityType',
      'EntityId',
      'Sebelum',
      'Sesudah',
      'Alasan',
      'Meta'
    ];

    const lines = [
      headers.map(sanitizeCsvCell).join(','),
      ...rowsToExport.map((row) =>
        [
          row.timestamp,
          row.requestId,
          row.username,
          row.role,
          row.aksi,
          getActionLabel(row.aksi),
          row.entityType,
          row.entityId,
          row.sebelum,
          row.sesudah,
          row.alasan,
          row.meta
        ]
          .map(sanitizeCsvCell)
          .join(',')
      )
    ];

    const csvContent = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    anchor.href = url;
    anchor.download = `audit-log-${stamp}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    onShowToast?.(
      exportTruncated
        ? `${rowsToExport.length} dari ${totalCount} baris log audit diekspor (batas maksimum 10.000 baris per file). Gunakan filter untuk sisa data.`
        : `${rowsToExport.length} baris log audit berhasil diekspor ke CSV.`,
      exportTruncated ? 'warning' : 'success',
      'Export CSV Sukses'
    );
  };

  const handleCopyRequestId = async (requestId: string) => {
    if (!requestId) return;
    const ok = await copyTextToClipboard(requestId);
    if (ok) {
      setCopiedRequestId(true);
      window.setTimeout(() => setCopiedRequestId(false), 2000);
    } else {
      onShowToast?.('Gagal menyalin Request ID.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <ScrollText className="w-5 h-5 text-cyan-400" />
              <span>Log Audit Server</span>
            </h2>
            <span className="text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 px-2.5 py-0.5 rounded-full flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              Khusus Admin
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              Jejak aktivitas sensitif dari sheet <strong className="text-slate-200">AUDIT_LOG</strong>.
              {canQueryServer && (
                <>
                  {' '}Menampilkan <strong className="text-white font-mono">{logs.length}</strong> dari{' '}
                  <strong className="text-white font-mono">{totalCount}</strong> log.
                </>
              )}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAuditLogs(true)}
            disabled={!canQueryServer || isLoading}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 border border-slate-700 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Memuat...' : 'Muat Ulang'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={logs.length === 0 || isExportingCsv}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white px-3.5 py-2 rounded-xl text-xs font-semibold shadow-md shadow-emerald-600/20 transition-colors cursor-pointer"
          >
            {isExportingCsv ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isExportingCsv ? 'Mengekspor...' : 'Export CSV'}</span>
          </button>
        </div>
      </div>

      {/* Offline / Unconfigured State */}
      {!canQueryServer ? (
        <div className="bg-slate-900 border border-amber-500/30 rounded-2xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center mx-auto">
            <WifiOff className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-white">Koneksi Online ke Google Sheets Diperlukan</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {!isOnline
              ? 'Perangkat Anda sedang offline. Log Audit Server hanya dapat dibaca langsung dari Google Sheets saat terhubung ke internet.'
              : !isUrlValid
              ? 'URL Web App Google Apps Script belum diatur atau tidak valid. Atur URL Web App di menu Setting untuk melihat riwayat AUDIT_LOG.'
              : 'Sesi login server belum tersedia. Silakan login ulang secara online sebagai Admin untuk memuat Log Audit Server.'}
          </p>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="relative md:col-span-5">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari waktu, request ID, user, ID target, alasan, JSON..."
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-xs text-white placeholder-slate-400 outline-none"
              />
            </div>

            <div className="md:col-span-4 flex items-center gap-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2">
              <Filter className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                aria-label="Filter Aksi"
                value={selectedAksi}
                onChange={(e) => setSelectedAksi(e.target.value)}
                className="w-full bg-transparent text-xs text-white outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900 text-white">Semua Aksi</option>
                {mergedActionOptions.map((aksi) => (
                  <option key={aksi} value={aksi} className="bg-slate-900 text-white">
                    {getActionLabel(aksi)} ({aksi})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 flex items-center gap-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2">
              <Filter className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <select
                aria-label="Filter Entitas"
                value={selectedEntityType}
                onChange={(e) => setSelectedEntityType(e.target.value)}
                className="w-full bg-transparent text-xs text-white outline-none cursor-pointer"
              >
                {ENTITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-slate-900 text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-3.5 flex items-center gap-2.5 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-200">
                <thead className="bg-slate-950/70 font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-3 whitespace-nowrap">Waktu</th>
                    <th className="py-3 px-3 whitespace-nowrap">Pengguna</th>
                    <th className="py-3 px-3 whitespace-nowrap">Aksi</th>
                    <th className="py-3 px-3 whitespace-nowrap">Target</th>
                    <th className="py-3 px-3 min-w-[180px]">Alasan</th>
                    <th className="py-3 px-3 text-center whitespace-nowrap">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {isLoading && logs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-cyan-400" />
                        Memuat data log audit dari server...
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        Tidak ada catatan log audit yang cocok dengan filter saat ini.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log, idx) => (
                      <tr
                        key={`${log.requestId || 'log'}-${log.timestamp}-${idx}`}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {log.timestamp || '-'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-semibold text-white">{log.username || '-'}</div>
                          {log.role && (
                            <span className="text-[10px] uppercase tracking-wide text-slate-400">
                              {log.role}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getActionBadgeClass(
                              log.aksi
                            )}`}
                            title={log.aksi}
                          >
                            {getActionLabel(log.aksi)}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono text-[11px] text-cyan-300">
                            {log.entityType || '-'}
                          </div>
                          {log.entityId && (
                            <div className="font-mono text-[11px] text-slate-300">
                              {log.entityId}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-300 max-w-xs break-words">
                          {log.alasan || <span className="text-slate-500">-</span>}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(log)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Detail</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {totalCount > logs.length && (
              <div className="px-4 py-3 bg-slate-950/60 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  Menampilkan {logs.length} log terbaru dari total {totalCount} log yang cocok.
                </span>
                <button
                  type="button"
                  onClick={() => void fetchAuditLogs(true, logs.length, true)}
                  disabled={isLoadingMore || isLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-cyan-300 border border-slate-700 text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                >
                  {isLoadingMore && <RefreshCw className="w-3 h-3 animate-spin" />}
                  <span>{isLoadingMore ? 'Memuat...' : `Muat Berikutnya (${totalCount - logs.length} lagi)`}</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Detail JSON Comparison Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            ref={detailDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-detail-title"
            className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
              <div>
                <h3 id="audit-detail-title" className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                  <span>Detail Log Audit</span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getActionBadgeClass(
                      selectedLog.aksi
                    )}`}
                  >
                    {getActionLabel(selectedLog.aksi)}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-1">
                  {selectedLog.timestamp || '-'} • {selectedLog.username || '-'} ({selectedLog.role || '-'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                aria-label="Tutup modal detail audit"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Metadata summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Request ID</span>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="font-mono text-cyan-300 break-all">{selectedLog.requestId || '-'}</span>
                    {selectedLog.requestId && (
                      <button
                        type="button"
                        onClick={() => void handleCopyRequestId(selectedLog.requestId)}
                        className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0 cursor-pointer"
                        title="Salin Request ID"
                      >
                        {copiedRequestId ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Target Entitas</span>
                  <div className="font-mono text-white mt-1 break-all">
                    {selectedLog.entityType || '-'}
                    {selectedLog.entityId ? ` / ${selectedLog.entityId}` : ''}
                  </div>
                </div>
              </div>

              {selectedLog.alasan && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs">
                  <span className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold block">Alasan</span>
                  <p className="text-amber-100 mt-1 whitespace-pre-wrap break-words">{selectedLog.alasan}</p>
                </div>
              )}

              {/* Before vs After JSON */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                  <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                    Sebelum
                  </div>
                  <pre className="p-3 text-[11px] font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap break-words max-h-64">
                    {formatJsonBlock(selectedLog.sebelum)}
                  </pre>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                  <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                    Sesudah
                  </div>
                  <pre className="p-3 text-[11px] font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap break-words max-h-64">
                    {formatJsonBlock(selectedLog.sesudah)}
                  </pre>
                </div>
              </div>

              {/* Meta JSON */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                  Meta
                </div>
                <pre className="p-3 text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                  {formatJsonBlock(selectedLog.meta)}
                </pre>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
