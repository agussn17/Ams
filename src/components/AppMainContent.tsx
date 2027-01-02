import React from 'react';
import type { TabKey } from './Navigation';
import { ErrorBoundary } from './ErrorBoundary';

const DashboardView = React.lazy(() => import('./views/DashboardView').then(m => ({ default: m.DashboardView })));
const DataPelangganView = React.lazy(() => import('./views/DataPelangganView').then(m => ({ default: m.DataPelangganView })));
const InputMeterView = React.lazy(() => import('./views/InputMeterView').then(m => ({ default: m.InputMeterView })));
const PembayaranView = React.lazy(() => import('./views/PembayaranView').then(m => ({ default: m.PembayaranView })));
const LaporanView = React.lazy(() => import('./views/LaporanView').then(m => ({ default: m.LaporanView })));
const RiwayatPembayaranView = React.lazy(() => import('./views/RiwayatPembayaranView').then(m => ({ default: m.RiwayatPembayaranView })));
const AuditLogView = React.lazy(() => import('./views/AuditLogView').then(m => ({ default: m.AuditLogView })));
const SettingView = React.lazy(() => import('./views/SettingView').then(m => ({ default: m.SettingView })));
const AppsScriptHubView = React.lazy(() => import('./views/AppsScriptHubView').then(m => ({ default: m.AppsScriptHubView })));

interface AppMainContentProps {
  activeTab: TabKey;
  isAdmin: boolean;
  dashboardProps: React.ComponentProps<typeof DashboardView>;
  customerProps: React.ComponentProps<typeof DataPelangganView>;
  meterProps: React.ComponentProps<typeof InputMeterView>;
  paymentProps: React.ComponentProps<typeof PembayaranView>;
  reportProps: React.ComponentProps<typeof LaporanView>;
  historyProps: React.ComponentProps<typeof RiwayatPembayaranView>;
  auditLogProps: React.ComponentProps<typeof AuditLogView>;
  settingProps: React.ComponentProps<typeof SettingView>;
  appsScriptHubProps: React.ComponentProps<typeof AppsScriptHubView>;
}

export function AppMainContent({
  activeTab,
  isAdmin,
  dashboardProps,
  customerProps,
  meterProps,
  paymentProps,
  reportProps,
  historyProps,
  auditLogProps,
  settingProps,
  appsScriptHubProps
}: AppMainContentProps) {
  return (
    <main className="flex-1 min-w-0 w-full p-4 md:p-6 lg:p-8 pb-24 md:pb-8">
      <ErrorBoundary resetKey={activeTab}>
        <React.Suspense fallback={<div className="p-6 text-slate-400 text-sm">Memuat halaman...</div>}>
          {activeTab === 'dashboard' && <DashboardView {...dashboardProps} />}
          {activeTab === 'pelanggan' && <DataPelangganView {...customerProps} />}
          {activeTab === 'input_meter' && <InputMeterView {...meterProps} />}
          {activeTab === 'pembayaran' && paymentProps.userRole !== 'pencatat' && <PembayaranView {...paymentProps} />}
          {activeTab === 'laporan' && <LaporanView {...reportProps} />}
          {isAdmin && activeTab === 'riwayat' && <RiwayatPembayaranView {...historyProps} />}
          {isAdmin && activeTab === 'audit_log' && <AuditLogView {...auditLogProps} />}
          {activeTab === 'setting' && <SettingView {...settingProps} />}
          {isAdmin && activeTab === 'apps_script' && <AppsScriptHubView {...appsScriptHubProps} />}
        </React.Suspense>
      </ErrorBoundary>
    </main>
  );
}
