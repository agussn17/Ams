import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Customer } from '../../types';

interface ForceDeleteCustomerModalProps {
  target: { customer: Customer; reasons: string[] } | null;
  dialogRef: React.Ref<HTMLDivElement>;
  checked: boolean;
  reason: string;
  onCheckedChange: (checked: boolean) => void;
  onReasonChange: (reason: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const ForceDeleteCustomerModal: React.FC<ForceDeleteCustomerModalProps> = ({
  target,
  dialogRef,
  checked,
  reason,
  onCheckedChange,
  onReasonChange,
  onClose,
  onConfirm
}) => (
  <>
      {/* Modal Konfirmasi Hapus Paksa Pelanggan Terlindungi */}
      {target && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi Hapus Paksa Pelanggan"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-800 border border-rose-500/40 rounded-2xl w-full max-w-md p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-white">Pelanggan Masih Aktif / Memiliki Tagihan</h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {target.customer.id} — <strong>{target.customer.nama}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onClose()}
                aria-label="Tutup konfirmasi hapus paksa"
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200 space-y-1.5">
              <p className="font-semibold">Penghapusan biasa diblokir karena:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-200/90">
                {target.reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onCheckedChange(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 text-rose-500 focus:ring-rose-500"
              />
              <span>Hapus paksa pelanggan ini beserta baris input meternya (riwayat pembayaran tidak dihapus).</span>
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300 font-medium">Alasan hapus paksa (wajib)</span>
                <span className={`font-mono ${reason.trim().length >= 15 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {reason.trim().length}/15 min
                </span>
              </div>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => onReasonChange(e.target.value)}
                placeholder="Jelaskan alasan penghapusan paksa (minimal 15 karakter)..."
                className="w-full bg-slate-900 border border-slate-700 focus:border-rose-400 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => onClose()}
                className="px-4 py-2 rounded-xl bg-slate-700 text-slate-200 hover:bg-slate-600 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={!checked || reason.trim().length < 15}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-bold"
              >
                Hapus Paksa
              </button>
            </div>
          </div>
        </div>
      )}
  </>
);
