import { ChevronDown, FileEdit } from 'lucide-react';
import type { RevisionRequest } from '../../types';

interface MyRevisionRequestsPanelProps {
  myRequests: RevisionRequest[];
  myPendingCount: number;
  isOpen: boolean;
  onToggleOpen: () => void;
  getRequestTypeLabel: (tipe: RevisionRequest['tipe']) => string;
  getRequestDiffSummary: (req: RevisionRequest) => string;
}

export function MyRevisionRequestsPanel({
  myRequests,
  myPendingCount,
  isOpen,
  onToggleOpen,
  getRequestTypeLabel,
  getRequestDiffSummary
}: MyRevisionRequestsPanelProps) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
            <FileEdit className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white">
              Status Pengajuan Revisi Saya
            </h3>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              Pantau status tinjauan Admin atas koreksi yang Anda ajukan
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {myPendingCount > 0 && (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
              {myPendingCount} Menunggu ACC
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {isOpen && (
        <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-3 border-t border-slate-800">
          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
            {myRequests.slice(0, 5).map((req) => (
              <div key={req.idAjuan} className="p-3 bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-white">{getRequestTypeLabel(req.tipe)}</span>
                    <span className="font-mono text-cyan-400 font-bold">{req.targetId}</span>
                    <span className="text-slate-300">· {req.namaPelanggan}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-300">{getRequestDiffSummary(req)}</p>
                  {req.catatanAdmin && (
                    <p className="text-[11px] text-amber-300">
                      Catatan Admin: {req.catatanAdmin}
                    </p>
                  )}
                </div>

                <span className={`self-start sm:self-center shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                  req.status === 'PENDING'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : req.status === 'APPROVED'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                }`}>
                  {req.status === 'PENDING' ? 'Menunggu ACC' : req.status === 'APPROVED' ? 'Disetujui' : 'Ditolak'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
