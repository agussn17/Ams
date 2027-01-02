import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  CreditCard,
  Gauge,
  Users
} from 'lucide-react';
import type { TabKey } from '../Navigation';

interface DashboardFieldGuideProps {
  isPencatat: boolean;
  displayPeriode: string;
  batasLonjakan?: number;
  onNavigate: (tab: TabKey) => void;
}

export function DashboardFieldGuide({
  isPencatat,
  displayPeriode,
  batasLonjakan,
  onNavigate
}: DashboardFieldGuideProps) {
  const [isGuideAccordionOpen, setIsGuideAccordionOpen] = useState(false);

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
      <button
        type="button"
        onClick={() => setIsGuideAccordionOpen(prev => !prev)}
        aria-expanded={isGuideAccordionOpen}
        className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-amber-400 flex items-center justify-center shrink-0">
            <ClipboardList className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-sm text-white">
              {isPencatat ? 'Panduan Tugas Pencatat' : 'Panduan Tugas Petugas'}
            </h3>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              Klik untuk lihat langkah &amp; tips lapangan
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
            isGuideAccordionOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isGuideAccordionOpen && (
        <div className="px-5 pb-5 pt-4 border-t border-slate-800 space-y-4">
          <div className="space-y-4">
            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                <Gauge className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-white">1. Catat Meteran Warga</p>
                  <p className="text-slate-400 mt-0.5">
                    Masukkan angka meter terbaru untuk periode {displayPeriode}.
                  </p>
                </div>
              </div>

              {!isPencatat && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                  <CreditCard className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">2. Catat Pembayaran &amp; Struk</p>
                    <p className="text-slate-400 mt-0.5">
                      Klik tombol Bayar pada warga yang membayar lalu kirim kwitansi WhatsApp.
                    </p>
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2.5">
                <Users className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-white">{isPencatat ? '2. Cek Status Warga' : '3. Cek Tagihan Per Warga'}</p>
                  <p className="text-slate-400 mt-0.5">
                    Gunakan menu Pelanggan atau daftar di bawah untuk melihat rincian per warga.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 text-xs">
              <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Tips Praktis Lapangan</span>
              </p>
              <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                <li>
                  <strong className="text-white">Salah Input? Ajukan Revisi:</strong> Jika terlanjur salah mencatat {isPencatat ? 'angka meter' : 'angka meter atau nominal pembayaran'}, klik tombol <strong className="text-white">Ajukan Revisi</strong> agar Admin meninjau dan menyetujui perubahan.
                </li>
                <li>
                  <strong className="text-white">Cek Peringatan Lonjakan:</strong> Periksa ulang digit meteran jika muncul peringatan pemakaian tinggi (&gt; {batasLonjakan || 40} m³) agar tidak kelebihan angka nol.
                </li>
                <li>
                  <strong className="text-white">Lampirkan Foto Meteran:</strong> Biasakan memotret angka meter fisik saat mencatat agar tersedia bukti visual jika perlu dicek Admin.
                </li>
              </ul>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('pelanggan')}
            className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <span>Lihat Daftar Pelanggan</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
