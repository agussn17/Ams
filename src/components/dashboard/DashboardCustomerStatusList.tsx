import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  Send
} from 'lucide-react';
import type { Customer, MeterRecord } from '../../types';
import { formatNumber, formatRupiah } from '../../utils/formatters';
import type { TabKey } from '../Navigation';

interface DashboardCustomerStatusListProps {
  isAdmin: boolean;
  isPencatat: boolean;
  displayPeriode: string;
  unrecordedCustomers: Customer[];
  overdueCustomers: Customer[];
  meterMap: Map<string, MeterRecord>;
  isCopiedGroup: boolean;
  onCopyGroupWhatsApp: () => void;
  onShareGroupWhatsApp: () => void;
  onOpenMeterModal: (customerId?: string) => void;
  onNavigate: (tab: TabKey) => void;
  onSendReminder: (customer: Customer) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
}

export function DashboardCustomerStatusList({
  isAdmin,
  isPencatat,
  displayPeriode,
  unrecordedCustomers,
  overdueCustomers,
  meterMap,
  isCopiedGroup,
  onCopyGroupWhatsApp,
  onShareGroupWhatsApp,
  onOpenMeterModal,
  onNavigate,
  onSendReminder,
  onSelectCustomerForPayment
}: DashboardCustomerStatusListProps) {
  return (
    <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-base text-white flex items-center gap-2">
            {isPencatat ? (
              <Gauge className="w-4 h-4 text-cyan-400" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-400" />
            )}
            <span>
              {isPencatat
                ? 'Daftar Meter Belum Dicatat'
                : isAdmin
                ? 'Daftar Pelanggan Menunggak'
                : 'Tagihan Individu Warga (Belum Lunas)'}
            </span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {isPencatat
              ? `Warga yang belum diinput angka meternya periode ${displayPeriode}`
              : isAdmin
              ? 'Diurutkan berdasarkan nilai tunggakan tertinggi'
              : 'Daftar tagihan per warga untuk penagihan di lapangan'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={onCopyGroupWhatsApp}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                  isCopiedGroup
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                {isCopiedGroup ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Salin List WA</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onShareGroupWhatsApp}
                className="p-2 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-xl transition-colors cursor-pointer"
                title="Kirim Ringkasan ke Grup WhatsApp"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isPencatat ? (
            <button
              type="button"
              onClick={() => onOpenMeterModal()}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 ml-1 cursor-pointer whitespace-nowrap"
            >
              <span>Semua Meter</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('pelanggan')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 ml-1 cursor-pointer whitespace-nowrap"
            >
              <span>Semua Pelanggan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {isPencatat ? (
        unrecordedCustomers.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-800 rounded-xl">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
            Seluruh pelanggan sudah dicatat meternya pada periode ini.
          </div>
        ) : (
          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
            {unrecordedCustomers.slice(0, 6).map((c) => (
              <div
                key={c.id}
                className="p-3 sm:px-4 bg-slate-900/50 hover:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <span className="font-mono text-xs font-bold text-cyan-400 w-11 shrink-0">
                    {c.id}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-sm text-white break-words">
                      {c.nama}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      Meter Awal: {formatNumber(c.meterAwal)} m³
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                  <span className="text-[10px] font-semibold uppercase text-amber-400/90">
                    BELUM INPUT
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenMeterModal(c.id)}
                    className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Catat
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : overdueCustomers.length === 0 ? (
        <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-800 rounded-xl">
          <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
          Seluruh pelanggan telah melunasi tagihan periode ini.
        </div>
      ) : (
        <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
          {overdueCustomers.slice(0, 6).map((c) => {
            const mRec = meterMap.get(String(c.id || '').trim().toUpperCase());
            return (
              <div
                key={c.id}
                className="p-3 sm:px-4 bg-slate-900/50 hover:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <span className="font-mono text-xs font-bold text-cyan-400 w-11 shrink-0">
                    {c.id}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-sm text-white break-words">
                      {c.nama}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      Meter: {formatNumber(c.meterAwal)}
                      {mRec ? ` → ${formatNumber(mRec.meterKini)}` : ''} m³
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                  <div className="text-right">
                    <p className="font-mono tabular-nums font-bold text-sm text-rose-400">
                      {formatRupiah(c.tunggakan)}
                    </p>
                    <span className="text-[10px] font-semibold uppercase text-rose-400/90">
                      {c.status}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSendReminder(c)}
                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 transition-colors cursor-pointer"
                    title="Kirim Tagihan WhatsApp"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectCustomerForPayment(c.id)}
                    className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Bayar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
