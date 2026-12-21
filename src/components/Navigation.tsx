import React from 'react';
import {
  LayoutDashboard,
  Users,
  Gauge,
  CreditCard,
  FileText,
  History,
  ScrollText,
  Settings,
  LogOut
} from 'lucide-react';
import { UserRole } from '../types';

export type TabKey =
  | 'dashboard'
  | 'pelanggan'
  | 'input_meter'
  | 'pembayaran'
  | 'laporan'
  | 'riwayat'
  | 'audit_log'
  | 'setting'
  | 'apps_script';

interface NavigationProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  unpaidCount: number;
  userRole: UserRole;
  onLogout?: () => void;
}

export const Navigation: React.FC<NavigationProps> = ({
  activeTab,
  onSelectTab,
  unpaidCount,
  userRole,
  onLogout
}) => {
  const allSidebarItems: Array<{
    id: TabKey;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeCount?: number;
    adminOnly?: boolean;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      mobileLabel: 'Dashboard',
      icon: LayoutDashboard
    },
    {
      id: 'pelanggan',
      label: 'Pelanggan',
      mobileLabel: 'Pelanggan',
      icon: Users,
      badgeCount: unpaidCount > 0 ? unpaidCount : undefined
    },
    {
      id: 'input_meter',
      label: 'Input Meter',
      mobileLabel: 'Meter',
      icon: Gauge
    },
    {
      id: 'pembayaran',
      label: 'Pembayaran',
      mobileLabel: 'Bayar',
      icon: CreditCard
    },
    {
      id: 'laporan',
      label: 'Laporan',
      mobileLabel: 'Laporan',
      icon: FileText
    },
    {
      id: 'riwayat',
      label: 'Riwayat',
      mobileLabel: 'Riwayat',
      icon: History,
      adminOnly: true
    },
    {
      id: 'audit_log',
      label: 'Log Audit',
      mobileLabel: 'Audit',
      icon: ScrollText,
      adminOnly: true
    },
    {
      id: 'setting',
      label: userRole === 'admin' ? 'Setting' : 'Akun',
      mobileLabel: userRole === 'admin' ? 'Setting' : 'Akun',
      icon: Settings
    }
  ];

  const visibleSidebarItems = allSidebarItems.filter((item) => {
    if (item.adminOnly && userRole !== 'admin') return false;
    if (item.id === 'pembayaran' && userRole === 'pencatat') return false;
    return true;
  });

  // Mobile bottom navigation:
  // Admin: Dashboard, Pelanggan, Meter, Bayar, Laporan, Setting (6 items)
  // Petugas: Dashboard, Pelanggan, Meter, Bayar, Laporan, Akun (6 items)
  // Pencatat: Dashboard, Pelanggan, Meter, Laporan, Akun (5 items)
  const mobileBottomItems = visibleSidebarItems.filter((item) => item.id !== 'riwayat' && item.id !== 'audit_log');

  return (
    <>
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:flex-col w-60 lg:w-64 shrink-0 border-r border-slate-800 bg-slate-900/95 sticky top-[65px] h-[calc(100vh-65px)] justify-between">
        <nav className="p-3 space-y-1 overflow-y-auto">
          <p className="px-3 pt-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Menu Utama
          </p>
          {visibleSidebarItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeTab === item.id ||
              (item.id === 'setting' && activeTab === 'apps_script');

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>

                {item.badgeCount !== undefined && (
                  <span className="font-mono tabular-nums text-[11px] font-semibold text-rose-400 shrink-0">
                    {item.badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {onLogout && (
          <div className="p-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Logout</span>
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Bottom Fixed Navigation */}
      <nav
        className={`md:hidden fixed bottom-0 left-0 right-0 z-50 bg-slate-900/95 backdrop-blur-lg border-t border-slate-800 px-1.5 py-1 grid ${
          mobileBottomItems.length === 5 ? 'grid-cols-5' : 'grid-cols-6'
        } gap-0.5`}
      >
        {mobileBottomItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeTab === item.id ||
            (item.id === 'setting' && activeTab === 'apps_script');

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1 transition-colors cursor-pointer ${
                isActive ? 'text-cyan-400 bg-cyan-500/10' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-medium leading-none whitespace-nowrap">
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
