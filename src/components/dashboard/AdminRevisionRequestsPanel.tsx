import { useState } from 'react';
import { CheckCircle2, FileEdit, XCircle } from 'lucide-react';
import type { RevisionRequest } from '../../types';

interface AdminRevisionRequestsPanelProps {
  pendingRequests: RevisionRequest[];
  getRequestTypeLabel: (tipe: RevisionRequest['tipe']) => string;
  getRequestDiffSummary: (req: RevisionRequest) => string;
  onApproveRevisionRequest?: (idAjuan: string, catatanAdmin?: string) => void;
  onRejectRevisionRequest?: (idAjuan: string, catatanAdmin?: string) => void;
}

export function AdminRevisionRequestsPanel({
  pendingRequests,
  getRequestTypeLabel,
  getRequestDiffSummary,
  onApproveRevisionRequest,
  onRejectRevisionRequest
}: AdminRevisionRequestsPanelProps) {
  const [reviewingAction, setReviewingAction] = useState<{
    idAjuan: string;
    mode: 'approve' | 'reject';
    catatan: string;
  } | null>(null);

  return (
    <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <FileEdit className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white">
              Antrean Persetujuan Revisi
            </h3>
            <p className="text-[11px] text-slate-400">
              {pendingRequests.length} pengajuan dari petugas menunggu tinjauan Admin
            </p>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
          {pendingRequests.length} Menunggu ACC
        </span>
      </div>

      <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
        {pendingRequests.map((req) => {
          const isReviewing = reviewingAction?.idAjuan === req.idAjuan;
          const isDangerType = req.tipe === 'RESET_METER' || req.tipe === 'BATAL_BAYAR';
          return (
            <div key={req.idAjuan} className="p-3.5 bg-slate-950/60 space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${
                      isDangerType
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    }`}>
                      {getRequestTypeLabel(req.tipe)}
                    </span>
                    <span className="font-mono text-xs font-bold text-white">
                      {req.targetId}
                    </span>
                    <span className="text-xs font-semibold text-slate-200">
                      {req.namaPelanggan}
                    </span>
                  </div>

                  <p className="text-xs font-mono text-amber-300 font-semibold">
                    {getRequestDiffSummary(req)}
                  </p>

                  <p className="text-[11px] text-slate-300">
                    <span className="text-slate-400">Alasan:</span> {req.alasan}
                  </p>

                  <p className="text-[11px] text-slate-400">
                    Diajukan oleh <strong className="text-slate-200">{req.pemohonNama}</strong>{' '}
                    <span className="uppercase text-[10px] text-slate-500">({req.pemohonRole})</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span>{req.timestamp}</span>
                  </p>
                </div>

                {!isReviewing && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setReviewingAction({ idAjuan: req.idAjuan, mode: 'approve', catatan: '' })}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Setujui</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReviewingAction({ idAjuan: req.idAjuan, mode: 'reject', catatan: '' })}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Tolak</span>
                    </button>
                  </div>
                )}
              </div>

              {isReviewing && reviewingAction && (
                <div className={`p-3 rounded-xl border space-y-2 ${
                  reviewingAction.mode === 'approve'
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-rose-500/10 border-rose-500/30'
                }`}>
                  <p className="text-xs font-semibold text-white">
                    {reviewingAction.mode === 'approve'
                      ? 'Konfirmasi Setujui Pengajuan Revisi'
                      : 'Konfirmasi Tolak Pengajuan Revisi'}
                  </p>
                  <input
                    type="text"
                    placeholder="Catatan Admin (opsional)..."
                    value={reviewingAction.catatan}
                    onChange={(e) => setReviewingAction({ ...reviewingAction, catatan: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReviewingAction(null)}
                      className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const note = reviewingAction.catatan.trim();
                        if (reviewingAction.mode === 'approve') {
                          onApproveRevisionRequest?.(req.idAjuan, note || undefined);
                        } else {
                          onRejectRevisionRequest?.(req.idAjuan, note || undefined);
                        }
                        setReviewingAction(null);
                      }}
                      className={`px-3.5 py-1 rounded-lg text-xs font-bold text-white cursor-pointer ${
                        reviewingAction.mode === 'approve'
                          ? 'bg-emerald-700 hover:bg-emerald-600'
                          : 'bg-rose-600 hover:bg-rose-500'
                      }`}
                    >
                      {reviewingAction.mode === 'approve' ? 'Ya, Setujui & Terapkan' : 'Ya, Tolak Pengajuan'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
