import React, { useEffect, useMemo, useState } from 'react';
import {
  Settings,
  KeyRound,
} from 'lucide-react';
import {
  AppUser,
  ArchivedPeriodReport,
  AuthSessionUser,
  Customer,
  GoogleSyncConfig,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  UserRole
} from '../../types';
import { formatPeriode } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { useModalDialog } from '../../hooks/useModalDialog';
import { useSettingsPasswordChange } from '../../hooks/useSettingsPasswordChange';
import { SettingsChangePasswordModal } from '../settings/SettingsChangePasswordModal';
import { SettingsResetDataModal } from '../settings/SettingsResetDataModal';
import { SettingsBackupSection } from '../settings/SettingsBackupSection';
import { SettingsBusinessSection } from '../settings/SettingsBusinessSection';
import { SettingsUserManagementSection } from '../settings/SettingsUserManagementSection';
import { SettingsOperationalActions } from '../settings/SettingsOperationalActions';
import { SettingsGoogleAppsScriptSection } from '../settings/SettingsGoogleAppsScriptSection';
import { SettingsAccountSection } from '../settings/SettingsAccountSection';

interface SettingViewProps {
  settings: SystemSettings;
  customers?: Customer[];
  meterRecords?: MeterRecord[];
  transactions?: PaymentTransaction[];
  periodReports?: ArchivedPeriodReport[];
  onUpdateSettings: (newSettings: SystemSettings, alasan: string) => void;
  onExportJson: (includeSyncUrl?: boolean) => void;
  onImportJson: (jsonString: string) => void;
  onResetDefault?: (adminPassword: string) => Promise<{ success: boolean; message: string }>;
  syncConfig: GoogleSyncConfig;
  onUpdateSyncConfig: (config: GoogleSyncConfig) => void;
  onOpenSyncModal: () => void;
  onOpenRollover: () => void;
  onOpenGuide: () => void;
  onDownloadSheet?: () => void;
  onOpenAppsScriptHub?: () => void;
  onOpenHistory?: () => void;
  onOpenAuditLog?: () => void;
  currentUser?: AuthSessionUser | null;
  users?: AppUser[];
  onAddUser?: (payload: {
    username: string;
    password: string;
    namaLengkap: string;
    role: UserRole;
  }) => Promise<{ success: boolean; message: string }>;
  onUpdateUser?: (
    userId: string,
    newPassword: string,
    newRole: UserRole
  ) => Promise<{ success: boolean; message: string }>;
  onDeleteUser?: (userId: string) => Promise<{ success: boolean; message: string }>;
  onForceLogoutUser?: (userId: string) => Promise<{ success: boolean; message: string }>;
  onRefreshUsers?: () => Promise<void>;
  onChangeOwnPassword?: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ success: boolean; message: string }>;
  onLogout?: () => void;
  onRequestConfirm?: (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmText?: string,
    isDanger?: boolean
  ) => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
}

import {
  MAX_IMPORT_JSON_BYTES,
  validateSystemSettingsInput
} from '../../utils/settingsValidation';
export {
  MAX_IMPORT_JSON_BYTES,
  MAX_TARIF_AIR,
  MAX_BATAS_LONJAKAN,
  MAX_BATAS_SELISIH_REKONSILIASI,
  validateSystemSettingsInput
} from '../../utils/settingsValidation';

export const SettingView: React.FC<SettingViewProps> = ({
  settings,
  customers = [],
  meterRecords = [],
  transactions = [],
  periodReports = [],
  onUpdateSettings,
  onExportJson,
  onImportJson,
  onResetDefault,
  syncConfig,
  onUpdateSyncConfig,
  onOpenSyncModal,
  onOpenRollover,
  onOpenGuide,
  onDownloadSheet,
  onOpenAppsScriptHub,
  onOpenHistory,
  onOpenAuditLog,
  currentUser,
  users = [],
  onAddUser,
  onUpdateUser,
  onDeleteUser,
  onForceLogoutUser,
  onRefreshUsers,
  onChangeOwnPassword,
  onLogout,
  onRequestConfirm,
  onShowToast
}) => {
  const isAdmin = !currentUser || currentUser.role === 'admin';
  const { canInstall, isInstalled, promptInstall } = usePwaInstall();
  const [showManualInstallGuide, setShowManualInstallGuide] = useState(false);
  const formattedActivePeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const [formSettings, setFormSettings] = useState<SystemSettings>({
    ...settings,
    periodeAktif: formattedActivePeriode
  });
  const [tarifInput, setTarifInput] = useState<string>(String(settings.tarifDefault ?? 0));
  const [batasLonjakanInput, setBatasLonjakanInput] = useState<string>(String(settings.batasLonjakan ?? 40));
  const [batasSelisihInput, setBatasSelisihInput] = useState<string>(String(settings.batasSelisihRekonsiliasi ?? 50000));
  const [changeReason, setChangeReason] = useState<string>('');
  const [settingsError, setSettingsError] = useState<string>('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isBusinessAccordionOpen, setIsBusinessAccordionOpen] = useState(false);
  const [isBackupAccordionOpen, setIsBackupAccordionOpen] = useState(false);
  const [activeMobileSection, setActiveMobileSection] = useState<'operational' | 'business' | 'system'>('operational');
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetAdminPassword, setResetAdminPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [includeSyncUrlInExport, setIncludeSyncUrlInExport] = useState(false);

  const ownPasswordChange = useSettingsPasswordChange({
    currentUser,
    onChangeOwnPassword,
    onShowToast
  });

  useEffect(() => {
    setFormSettings({
      ...settings,
      periodeAktif: formatPeriode(settings.periodeAktif) || settings.periodeAktif
    });
    setTarifInput(String(settings.tarifDefault ?? 0));
    setBatasLonjakanInput(String(settings.batasLonjakan ?? 40));
    setBatasSelisihInput(String(settings.batasSelisihRekonsiliasi ?? 50000));
  }, [settings]);

  const periodActiveTransactions = useMemo(
    () => filterTransactionsByPeriod(transactions, formattedActivePeriode).filter(t => !t.isCancelled),
    [transactions, formattedActivePeriode]
  );
  const totalKasTerkini = useMemo(
    () => periodActiveTransactions.reduce((sum, t) => sum + (t.jumlahBayar || 0), 0),
    [periodActiveTransactions]
  );
  const recordedMeterCount = useMemo(
    () => meterRecords.filter(m => m.isRecorded || m.meterKini > m.meterLalu).length,
    [meterRecords]
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateSystemSettingsInput({
      tarifInput,
      batasLonjakanInput,
      batasSelisihInput,
      kontakHp: formSettings.kontakHp || '',
      reason: changeReason
    });
    if (!validation.ok) {
      setSettingsError(validation.message);
      return;
    }
    setSettingsError('');
    onUpdateSettings(
      {
        ...formSettings,
        kontakHp: validation.kontakHp,
        periodeAktif: formattedActivePeriode,
        tarifDefault: validation.tarifDefault,
        batasLonjakan: validation.batasLonjakan,
        batasSelisihRekonsiliasi: validation.batasSelisihRekonsiliasi
      },
      validation.reason
    );
    setChangeReason('');
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
    onShowToast?.('Pengaturan sistem berhasil disimpan.', 'success', 'Tersimpan');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_JSON_BYTES) {
      onShowToast?.(
        `Ukuran file JSON melebihi batas aman (${Math.round(MAX_IMPORT_JSON_BYTES / 1_000_000)} MB).`,
        'error',
        'File Terlalu Besar'
      );
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        onImportJson(content);
      } else {
        onShowToast?.('File JSON kosong atau tidak dapat dibaca.', 'error', 'Gagal Membaca File');
      }
    };
    reader.onerror = () => {
      onShowToast?.('Terjadi kesalahan saat membaca file JSON.', 'error', 'Gagal Membaca File');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const closeResetModal = () => {
    if (isResettingData) return;
    setIsResetModalOpen(false);
    setResetConfirmText('');
    setResetAdminPassword('');
    setShowResetPassword(false);
    setResetError(null);
  };

  const handleSubmitResetModal: React.FormEventHandler<HTMLFormElement> = async (e) => {
    e.preventDefault();
    if (resetConfirmText !== 'RESET' || resetAdminPassword.length === 0 || isResettingData || !onResetDefault) {
      return;
    }
    setResetError(null);
    setIsResettingData(true);
    try {
      const result = await onResetDefault(resetAdminPassword);
      if (result.success) {
        setIsResetModalOpen(false);
        setResetConfirmText('');
        setResetAdminPassword('');
        setShowResetPassword(false);
        setResetError(null);
      } else {
        setResetError(result.message || 'Verifikasi gagal: Password Admin salah atau akses ditolak.');
      }
    } catch (err: any) {
      setResetError(err?.message || 'Gagal menjalankan reset data.');
    } finally {
      setIsResettingData(false);
    }
  };

  const resetDialogRef = useModalDialog(isResetModalOpen, closeResetModal, isResettingData);

  const changePasswordModal = (
    <SettingsChangePasswordModal
      isOpen={ownPasswordChange.isOpen}
      dialogRef={ownPasswordChange.dialogRef}
      currentUser={currentUser}
      isChanging={ownPasswordChange.isChanging}
      error={ownPasswordChange.error}
      showPasswords={ownPasswordChange.showPasswords}
      ownCurrentPassword={ownPasswordChange.currentPassword}
      ownNewPassword={ownPasswordChange.newPassword}
      ownConfirmPassword={ownPasswordChange.confirmPassword}
      minPasswordLength={ownPasswordChange.minPasswordLength}
      onClose={ownPasswordChange.close}
      onSubmit={ownPasswordChange.handleSubmit}
      onCurrentPasswordChange={ownPasswordChange.setCurrentPassword}
      onNewPasswordChange={ownPasswordChange.setNewPassword}
      onConfirmPasswordChange={ownPasswordChange.setConfirmPassword}
      onShowPasswordsChange={ownPasswordChange.setShowPasswords}
      onClearError={ownPasswordChange.clearError}
    />
  );

  if (!isAdmin && currentUser) {
    return (
      <SettingsAccountSection
        currentUser={currentUser}
        onChangePassword={onChangeOwnPassword ? ownPasswordChange.open : undefined}
        canInstall={canInstall}
        isInstalled={isInstalled}
        onPromptInstall={() => {
          void promptInstall();
        }}
        showManualInstallGuide={showManualInstallGuide}
        onToggleManualInstallGuide={() => setShowManualInstallGuide(prev => !prev)}
        onLogout={onLogout}
        changePasswordModal={changePasswordModal}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Settings className="w-5 h-5 text-cyan-400" />
            <span>Pengaturan &amp; Manajemen Sistem</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Kelola tarif air, profil usaha, akun pengguna, pergantian periode bulanan, sinkronisasi, dan cadangan data.
          </p>
        </div>

        {currentUser && onChangeOwnPassword && (
          <button
            type="button"
            onClick={ownPasswordChange.open}
            className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-cyan-600/20 hover:border-cyan-500/40 text-cyan-300 border border-slate-700 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-4 h-4" />
            <span>Ganti Password Saya</span>
          </button>
        )}
      </div>

      <nav className="grid grid-cols-3 gap-2 md:hidden" aria-label="Bagian pengaturan">
        {([
          ['operational', 'Operasional'],
          ['business', 'Usaha & Akun'],
          ['system', 'Sistem & Backup']
        ] as const).map(([section, label]) => (
          <button
            key={section}
            type="button"
            onClick={() => setActiveMobileSection(section)}
            aria-pressed={activeMobileSection === section}
            className={`rounded-full border px-2 py-2 text-[11px] font-semibold transition-colors cursor-pointer ${
              activeMobileSection === section
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      <SettingsOperationalActions
        activeMobileSection={activeMobileSection}
        isAdmin={isAdmin}
        activePeriod={formattedActivePeriode}
        syncConfig={syncConfig}
        onOpenSyncModal={onOpenSyncModal}
        onOpenRollover={onOpenRollover}
        onOpenGuide={onOpenGuide}
        onOpenHistory={onOpenHistory}
        onOpenAuditLog={onOpenAuditLog}
        canInstall={canInstall}
        isInstalled={isInstalled}
        onPromptInstall={() => {
          void promptInstall();
        }}
        showManualInstallGuide={showManualInstallGuide}
        onToggleManualInstallGuide={() => setShowManualInstallGuide(prev => !prev)}
      />

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        <SettingsBusinessSection
          isVisibleOnMobile={activeMobileSection === 'business'}
          isOpen={isBusinessAccordionOpen}
          onToggle={() => setIsBusinessAccordionOpen(prev => !prev)}
          currentTariff={settings.tarifDefault}
          formSettings={formSettings}
          onFormFieldChange={(field, value) => setFormSettings({ ...formSettings, [field]: value })}
          activePeriod={formattedActivePeriode}
          tariffInput={tarifInput}
          onTariffInputChange={setTarifInput}
          surgeLimitInput={batasLonjakanInput}
          onSurgeLimitInputChange={setBatasLonjakanInput}
          reconciliationLimitInput={batasSelisihInput}
          onReconciliationLimitInputChange={setBatasSelisihInput}
          changeReason={changeReason}
          onChangeReason={(value) => {
            setChangeReason(value);
            if (settingsError) setSettingsError('');
          }}
          settingsError={settingsError}
          savedSuccess={savedSuccess}
          onSave={handleSave}
        />

        {/* Kolom Kanan: Manajemen Pengguna + Backup JSON + Google Apps Script */}
        <div className="contents md:block md:space-y-6">
          <SettingsUserManagementSection
            currentUser={currentUser}
            users={users}
            syncConfig={syncConfig}
            activeMobileSection={activeMobileSection}
            onAddUser={onAddUser}
            onUpdateUser={onUpdateUser}
            onDeleteUser={onDeleteUser}
            onForceLogoutUser={onForceLogoutUser}
            onRefreshUsers={onRefreshUsers}
            onOpenChangePassword={onChangeOwnPassword ? ownPasswordChange.open : undefined}
            onRequestConfirm={onRequestConfirm}
            onShowToast={onShowToast}
          />
          <SettingsBackupSection
            isVisibleOnMobile={activeMobileSection === 'system'}
            isOpen={isBackupAccordionOpen}
            onToggle={() => setIsBackupAccordionOpen(prev => !prev)}
            activePeriod={formattedActivePeriode}
            customerCount={customers.length}
            recordedMeterCount={recordedMeterCount}
            totalCash={totalKasTerkini}
            archiveCount={periodReports.length}
            includeSyncUrl={includeSyncUrlInExport}
            onIncludeSyncUrlChange={setIncludeSyncUrlInExport}
            onExportJson={() => onExportJson(includeSyncUrlInExport)}
            onImportFileChange={handleFileChange}
            onOpenResetModal={() => {
              setResetConfirmText('');
              setResetAdminPassword('');
              setShowResetPassword(false);
              setResetError(null);
              setIsResettingData(false);
              setIsResetModalOpen(true);
            }}
          />

          <SettingsGoogleAppsScriptSection
            isVisibleOnMobile={activeMobileSection === 'system'}
            syncConfig={syncConfig}
            onUpdateSyncConfig={onUpdateSyncConfig}
            onOpenSyncModal={onOpenSyncModal}
            onDownloadSheet={onDownloadSheet}
            onOpenAppsScriptHub={onOpenAppsScriptHub}
            onShowToast={onShowToast}
          />
        </div>
      </div>
      <SettingsResetDataModal
        isOpen={isResetModalOpen}
        dialogRef={resetDialogRef}
        isResetting={isResettingData}
        canReset={Boolean(onResetDefault)}
        confirmText={resetConfirmText}
        adminPassword={resetAdminPassword}
        showPassword={showResetPassword}
        error={resetError}
        onClose={closeResetModal}
        onSubmit={handleSubmitResetModal}
        onConfirmTextChange={(value) => {
          setResetConfirmText(value);
          if (resetError) setResetError(null);
        }}
        onAdminPasswordChange={(value) => {
          setResetAdminPassword(value);
          if (resetError) setResetError(null);
        }}
        onToggleShowPassword={setShowResetPassword}
        onClearError={() => setResetError(null)}
      />
      {changePasswordModal}
    </div>
  );
};
