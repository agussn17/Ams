import React, { useEffect, useMemo, useState } from 'react';
import {
  Settings,
  Save,
  CheckCircle2,
  Database,
  Download,
  Upload,
  RotateCcw,
  Globe,
  RefreshCw,
  BookOpen,
  CalendarClock,
  ChevronDown,
  FileSpreadsheet,
  Code2,
  History,
  ScrollText,
  Users,
  UserPlus,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  Pencil,
  Trash2,
  LogOut,
  X,
  KeyRound,
  ShieldCheck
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
import { formatPeriode, formatRupiah, isValidGasWebAppUrl } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { MIN_PASSWORD_LENGTH, validateNewPassword } from '../../utils/auth';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { useModalDialog } from '../../hooks/useModalDialog';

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

export const MAX_IMPORT_JSON_BYTES = 5_000_000;
export const MAX_TARIF_AIR = 100_000_000;
export const MAX_BATAS_LONJAKAN = 999_999;
export const MAX_BATAS_SELISIH_REKONSILIASI = 999_999_999;

export function validateSystemSettingsInput(params: {
  tarifInput: string;
  batasLonjakanInput: string;
  batasSelisihInput: string;
  kontakHp: string;
  reason: string;
}):
  | {
      ok: true;
      tarifDefault: number;
      batasLonjakan: number;
      batasSelisihRekonsiliasi: number;
      kontakHp: string;
      reason: string;
    }
  | { ok: false; message: string } {
  const cleanReason = String(params.reason ?? '').trim();
  if (cleanReason.length < 5) {
    return { ok: false, message: 'Alasan perubahan pengaturan wajib diisi minimal 5 karakter.' };
  }
  const rawTarif = String(params.tarifInput ?? '').trim();
  const parsedTarif = rawTarif === '' ? NaN : Number(rawTarif);
  if (!Number.isFinite(parsedTarif) || parsedTarif <= 0 || parsedTarif > MAX_TARIF_AIR) {
    return { ok: false, message: `Tarif air harus berupa angka antara Rp 1 dan Rp ${MAX_TARIF_AIR.toLocaleString('id-ID')}.` };
  }
  const cleanKontak = String(params.kontakHp ?? '').trim();
  if (cleanKontak) {
    const digitsOnly = cleanKontak.replace(/\D/g, '');
    const validChars = /^[+\d\s\-()]+$/.test(cleanKontak);
    if (!validChars || digitsOnly.length < 8 || digitsOnly.length > 15) {
      return {
        ok: false,
        message: 'Format No. WhatsApp Admin tidak valid. Gunakan 8–15 digit angka (boleh diawali + atau dipisah spasi/tanda hubung).'
      };
    }
  }
  const rawLonjakan = String(params.batasLonjakanInput ?? '').trim();
  const parsedLonjakan = rawLonjakan === '' ? 40 : Number(rawLonjakan);
  if (!Number.isFinite(parsedLonjakan) || parsedLonjakan < 1 || parsedLonjakan > MAX_BATAS_LONJAKAN) {
    return {
      ok: false,
      message: `Batas lonjakan pemakaian harus antara 1 dan ${MAX_BATAS_LONJAKAN.toLocaleString('id-ID')} m³.`
    };
  }
  const rawSelisih = String(params.batasSelisihInput ?? '').trim();
  const parsedSelisih = rawSelisih === '' ? 50000 : Number(rawSelisih);
  if (!Number.isFinite(parsedSelisih) || parsedSelisih < 0 || parsedSelisih > MAX_BATAS_SELISIH_REKONSILIASI) {
    return {
      ok: false,
      message: `Batas selisih rekonsiliasi harus antara Rp 0 dan Rp ${MAX_BATAS_SELISIH_REKONSILIASI.toLocaleString('id-ID')}.`
    };
  }
  return {
    ok: true,
    tarifDefault: Math.round(parsedTarif),
    batasLonjakan: Math.round(parsedLonjakan),
    batasSelisihRekonsiliasi: Math.round(parsedSelisih),
    kontakHp: cleanKontak,
    reason: cleanReason
  };
}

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
  const [webAppUrlInput, setWebAppUrlInput] = useState(syncConfig.webAppUrl || '');
  const [isWebAppUrlEditable, setIsWebAppUrlEditable] = useState(false);
  const [isGasAccordionOpen, setIsGasAccordionOpen] = useState(false);
  const [isBusinessAccordionOpen, setIsBusinessAccordionOpen] = useState(false);
  const [isUsersAccordionOpen, setIsUsersAccordionOpen] = useState(false);
  const [isBackupAccordionOpen, setIsBackupAccordionOpen] = useState(false);
  const [activeMobileSection, setActiveMobileSection] = useState<'operational' | 'business' | 'system'>('operational');
  const [isDeveloperAccordionOpen, setIsDeveloperAccordionOpen] = useState(false);
  const [activityClock, setActivityClock] = useState(Date.now());
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetAdminPassword, setResetAdminPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [includeSyncUrlInExport, setIncludeSyncUrlInExport] = useState(false);

  // State Form Tambah Pengguna
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('petugas');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [isRefreshingUsers, setIsRefreshingUsers] = useState(false);
  const [userFeedback, setUserFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // State Modal Edit & Hapus Pengguna
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('petugas');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [isUpdatingUser, setIsUpdatingUser] = useState(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [forcingLogoutId, setForcingLogoutId] = useState<string | null>(null);

  // State Modal Ganti Password Saya (Admin & Petugas)
  const [isChangePwModalOpen, setIsChangePwModalOpen] = useState(false);
  const [ownCurrentPassword, setOwnCurrentPassword] = useState('');
  const [ownNewPassword, setOwnNewPassword] = useState('');
  const [ownConfirmPassword, setOwnConfirmPassword] = useState('');
  const [showOwnPasswords, setShowOwnPasswords] = useState(false);
  const [isChangingOwnPw, setIsChangingOwnPw] = useState(false);
  const [ownPwError, setOwnPwError] = useState<string | null>(null);

  useEffect(() => {
    setFormSettings({
      ...settings,
      periodeAktif: formatPeriode(settings.periodeAktif) || settings.periodeAktif
    });
    setTarifInput(String(settings.tarifDefault ?? 0));
    setBatasLonjakanInput(String(settings.batasLonjakan ?? 40));
    setBatasSelisihInput(String(settings.batasSelisihRekonsiliasi ?? 50000));
  }, [settings]);

  useEffect(() => {
    setWebAppUrlInput(syncConfig.webAppUrl || '');
  }, [syncConfig.webAppUrl]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setActivityClock(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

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

  const handleSaveSync = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUrl = webAppUrlInput.trim();
    if (cleanedUrl && !isValidGasWebAppUrl(cleanedUrl)) {
      onShowToast?.('URL Web App harus menggunakan https://script.google.com/.../exec yang valid.', 'error', 'URL Tidak Valid');
      return;
    }
    onUpdateSyncConfig({
      ...syncConfig,
      webAppUrl: cleanedUrl,
      status: cleanedUrl ? 'connected' : 'disconnected'
    });
    setWebAppUrlInput(cleanedUrl);
    setIsWebAppUrlEditable(false);
    onShowToast?.('URL Google Apps Script berhasil disimpan.', 'success', 'Pengaturan Tersimpan');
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

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddUser) return;

    const cleanUsername = newUsername.trim();
    const cleanName = newFullName.trim();
    if (!cleanUsername || !newPassword || !cleanName) {
      setUserFeedback({ type: 'error', message: 'Username, password, dan nama lengkap wajib diisi.' });
      return;
    }
    if (/\s/.test(cleanUsername) || /^[=+\-@]/.test(cleanUsername) || !/^[A-Za-z0-9._]{3,32}$/.test(cleanUsername)) {
      setUserFeedback({
        type: 'error',
        message: 'Username harus 3–32 karakter (huruf, angka, titik, atau garis bawah), tanpa spasi atau karakter formula (=, +, -, @).'
      });
      return;
    }
    const pwCheck = validateNewPassword(newPassword, cleanUsername);
    if (!pwCheck.ok) {
      setUserFeedback({ type: 'error', message: pwCheck.message });
      return;
    }

    setIsAddingUser(true);
    setUserFeedback(null);
    const result = await onAddUser({
      username: cleanUsername,
      password: newPassword,
      namaLengkap: cleanName,
      role: newRole
    });
    setIsAddingUser(false);

    if (result.success) {
      setNewUsername('');
      setNewPassword('');
      setNewFullName('');
      setNewRole('petugas');
      setUserFeedback({ type: 'success', message: result.message });
      onShowToast?.(result.message, 'success', 'Pengguna Ditambahkan');
      setTimeout(() => setUserFeedback(null), 4000);
    } else {
      setUserFeedback({ type: 'error', message: result.message });
    }
  };

  const handleRefreshUsersClick = async () => {
    if (!onRefreshUsers) return;
    setIsRefreshingUsers(true);
    await onRefreshUsers();
    setIsRefreshingUsers(false);
  };

  const openEditUserModal = (target: AppUser) => {
    setEditingUser(target);
    setEditPassword('');
    setEditRole(target.role);
    setShowEditPassword(false);
    setEditModalError(null);
  };

  const closeEditUserModal = () => {
    if (isUpdatingUser) return;
    setEditingUser(null);
    setEditPassword('');
    setEditModalError(null);
  };

  const handleSubmitEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !onUpdateUser) return;

    if (editPassword) {
      const editPwCheck = validateNewPassword(editPassword, editingUser.username);
      if (!editPwCheck.ok) {
        setEditModalError(editPwCheck.message);
        return;
      }
    }

    setIsUpdatingUser(true);
    setEditModalError(null);
    const result = await onUpdateUser(editingUser.id, editPassword, editRole);
    setIsUpdatingUser(false);

    if (result.success) {
      setEditingUser(null);
      setEditPassword('');
      setUserFeedback({ type: 'success', message: result.message });
      onShowToast?.(result.message, 'success', 'Pengguna Diperbarui');
      setTimeout(() => setUserFeedback(null), 4000);
    } else {
      setEditModalError(result.message);
    }
  };

  const executeDeleteUser = async (target: AppUser) => {
    if (!onDeleteUser) return;
    setDeletingUserId(target.id);
    setUserFeedback(null);
    const result = await onDeleteUser(target.id);
    setDeletingUserId(null);

    if (result.success) {
      setUserFeedback({ type: 'success', message: result.message });
      onShowToast?.(result.message, 'success', 'Pengguna Dihapus');
      setTimeout(() => setUserFeedback(null), 4000);
    } else {
      setUserFeedback({ type: 'error', message: result.message });
      onShowToast?.(result.message, 'error', 'Gagal Menghapus');
    }
  };

  const handleRequestDeleteUser = (target: AppUser) => {
    if (!onDeleteUser) return;
    if (onRequestConfirm) {
      onRequestConfirm(
        'Hapus Pengguna?',
        `Apakah Anda yakin ingin menghapus akun "${target.namaLengkap}" (@${target.username})? Akun ini tidak akan bisa login lagi.`,
        () => {
          void executeDeleteUser(target);
        },
        'Ya, Hapus Pengguna',
        true
      );
    } else {
      void executeDeleteUser(target);
    }
  };

  const openChangePwModal = () => {
    setOwnCurrentPassword('');
    setOwnNewPassword('');
    setOwnConfirmPassword('');
    setShowOwnPasswords(false);
    setOwnPwError(null);
    setIsChangePwModalOpen(true);
  };

  const closeChangePwModal = () => {
    if (isChangingOwnPw) return;
    setIsChangePwModalOpen(false);
    setOwnCurrentPassword('');
    setOwnNewPassword('');
    setOwnConfirmPassword('');
    setOwnPwError(null);
  };

  const closeResetModal = () => {
    if (isResettingData) return;
    setIsResetModalOpen(false);
    setResetConfirmText('');
    setResetAdminPassword('');
    setShowResetPassword(false);
    setResetError(null);
  };

  const changePwDialogRef = useModalDialog(isChangePwModalOpen, closeChangePwModal, isChangingOwnPw);
  const editUserDialogRef = useModalDialog(Boolean(editingUser), closeEditUserModal, isUpdatingUser);
  const resetDialogRef = useModalDialog(isResetModalOpen, closeResetModal, isResettingData);

  const handleSubmitChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onChangeOwnPassword) return;
    if (!ownCurrentPassword || !ownNewPassword || !ownConfirmPassword) {
      setOwnPwError('Semua kolom password wajib diisi.');
      return;
    }
    const pwCheck = validateNewPassword(ownNewPassword, currentUser?.username);
    if (!pwCheck.ok) {
      setOwnPwError(pwCheck.message);
      return;
    }
    if (ownNewPassword === ownCurrentPassword) {
      setOwnPwError('Password baru harus berbeda dari password saat ini.');
      return;
    }
    if (ownNewPassword !== ownConfirmPassword) {
      setOwnPwError('Konfirmasi password baru tidak cocok.');
      return;
    }

    setIsChangingOwnPw(true);
    setOwnPwError(null);
    const result = await onChangeOwnPassword(ownCurrentPassword, ownNewPassword);
    setIsChangingOwnPw(false);

    if (result.success) {
      setIsChangePwModalOpen(false);
      setOwnCurrentPassword('');
      setOwnNewPassword('');
      setOwnConfirmPassword('');
      onShowToast?.(result.message || 'Password berhasil diperbarui.', 'success', 'Password Diperbarui');
    } else {
      setOwnPwError(result.message);
    }
  };

  const changePasswordModal = isChangePwModalOpen ? (
    <div
      ref={changePwDialogRef}
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-own-pw-modal-title"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
          <div>
            <h4 id="change-own-pw-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-cyan-400" />
              <span>Ganti Password Saya</span>
            </h4>
            {currentUser && (
              <p className="text-xs text-slate-400 mt-0.5">
                {currentUser.namaLengkap} (<span className="font-mono text-cyan-300">@{currentUser.username}</span>)
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={closeChangePwModal}
            disabled={isChangingOwnPw}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Tutup modal ganti password"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitChangeOwnPassword} className="p-5 space-y-4">
          {ownPwError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{ownPwError}</span>
            </div>
          )}

          <div>
            <label htmlFor="own-current-password" className="block text-xs font-medium text-slate-300 mb-1.5">
              Password Saat Ini *
            </label>
            <input
              id="own-current-password"
              type={showOwnPasswords ? 'text' : 'password'}
              autoComplete="current-password"
              value={ownCurrentPassword}
              onChange={(e) => {
                setOwnCurrentPassword(e.target.value);
                if (ownPwError) setOwnPwError(null);
              }}
              placeholder="Masukkan password saat ini"
              className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="own-new-password" className="block text-xs font-medium text-slate-300 mb-1.5">
              Password Baru *
            </label>
            <input
              id="own-new-password"
              type={showOwnPasswords ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              value={ownNewPassword}
              onChange={(e) => {
                setOwnNewPassword(e.target.value);
                if (ownPwError) setOwnPwError(null);
              }}
              placeholder={`Minimal ${MIN_PASSWORD_LENGTH} karakter, beda dari username`}
              className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="own-confirm-password" className="block text-xs font-medium text-slate-300 mb-1.5">
              Konfirmasi Password Baru *
            </label>
            <input
              id="own-confirm-password"
              type={showOwnPasswords ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              value={ownConfirmPassword}
              onChange={(e) => {
                setOwnConfirmPassword(e.target.value);
                if (ownPwError) setOwnPwError(null);
              }}
              placeholder="Ulangi password baru"
              className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
              required
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showOwnPasswords}
              onChange={(e) => setShowOwnPasswords(e.target.checked)}
              className="rounded border-slate-700 text-cyan-500 focus:ring-cyan-500"
            />
            <span>Tampilkan password</span>
          </label>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Setelah password diganti, sesi login Anda di perangkat lain akan otomatis diputus demi keamanan.
          </p>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={closeChangePwModal}
              disabled={isChangingOwnPw}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isChangingOwnPw}
              className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              {isChangingOwnPw ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Simpan Password</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  if (!isAdmin && currentUser) {
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-2xl">
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-cyan-400" />
            <span>Pengaturan Akun</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Kelola keamanan password dan sesi akun Anda.
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <p className="text-base font-bold text-white">{currentUser.namaLengkap}</p>
              <p className="text-xs text-slate-400 font-mono mt-0.5">@{currentUser.username}</p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border ${
                currentUser.role === 'pencatat'
                  ? 'bg-teal-500/15 text-teal-300 border-teal-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {currentUser.role === 'pencatat' ? 'PENCATAT' : 'PETUGAS'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {onChangeOwnPassword && (
              <button
                type="button"
                onClick={openChangePwModal}
                className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>Ganti Password Saya</span>
              </button>
            )}
            {canInstall && (
              <button
                type="button"
                onClick={() => {
                  void promptInstall();
                }}
                className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Install Aplikasi</span>
              </button>
            )}
            {!isInstalled && !canInstall && (
              <button
                type="button"
                onClick={() => setShowManualInstallGuide(prev => !prev)}
                className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{showManualInstallGuide ? 'Tutup Panduan Install' : 'Cara Install Aplikasi'}</span>
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="bg-slate-800 hover:bg-rose-600/20 hover:border-rose-500/40 hover:text-rose-300 text-slate-200 border border-slate-700 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            )}
          </div>
          {!isInstalled && !canInstall && showManualInstallGuide && (
            <div className="p-3.5 rounded-xl bg-slate-950 border border-cyan-500/30 text-xs text-slate-300 space-y-1.5">
              <p className="font-semibold text-cyan-300">Pasang ke Layar Utama (Manual)</p>
              <p>Android (Chrome): ketuk menu titik tiga (⋮) di pojok kanan atas, lalu pilih <span className="font-semibold text-white">Instal aplikasi</span> atau <span className="font-semibold text-white">Tambahkan ke layar utama</span>.</p>
              <p>iPhone / iPad (Safari): ketuk tombol <span className="font-semibold text-white">Bagikan</span>, lalu pilih <span className="font-semibold text-white">Tambah ke Layar Utama</span>.</p>
            </div>
          )}
        </div>

        {changePasswordModal}
      </div>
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
            onClick={openChangePwModal}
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

      {/* Tindakan Operasional */}
      <div className={`${activeMobileSection === 'operational' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3`}>
        <div>
          <h3 className="font-semibold text-base text-white">Tindakan Operasional &amp; Bantuan</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Akses cepat untuk sinkronisasi spreadsheet, tutup buku bulanan, dan panduan pengguna.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 pt-1">
          <button
            type="button"
            onClick={onOpenSyncModal}
            className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
          >
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
              <RefreshCw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">Sinkronisasi</p>
              <p className="text-[11px] text-slate-400 line-clamp-2">
                {syncConfig.webAppUrl ? 'Terhubung ke Google Sheets' : 'Tarik / Kirim data'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenRollover}
            className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-amber-500/40 text-left transition-colors cursor-pointer"
          >
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">Ganti Bulan</p>
              <p className="text-[11px] text-slate-400 line-clamp-2">
                Tutup periode {formattedActivePeriode}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenGuide}
            className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-purple-500/40 text-left transition-colors cursor-pointer"
          >
            <div className="w-9 h-9 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">Panduan</p>
              <p className="text-[11px] text-slate-400 line-clamp-2">Alur kerja &amp; revisi</p>
            </div>
          </button>

          {onOpenHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/40 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                <History className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">Riwayat Transaksi</p>
                <p className="text-[11px] text-slate-400 line-clamp-2">Log lengkap &amp; pembatalan</p>
              </div>
            </button>
          )}

          {isAdmin && onOpenAuditLog && (
            <button
              type="button"
              onClick={onOpenAuditLog}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                <ScrollText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">Log Audit Server</p>
                <p className="text-[11px] text-slate-400 line-clamp-2">Jejak perubahan AUDIT_LOG</p>
              </div>
            </button>
          )}

          {canInstall && (
            <button
              type="button"
              onClick={() => {
                void promptInstall();
              }}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                <Download className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">Install Aplikasi</p>
                <p className="text-[11px] text-slate-400 line-clamp-2">Pasang ke layar utama</p>
              </div>
            </button>
          )}
          {!isInstalled && !canInstall && (
            <button
              type="button"
              onClick={() => setShowManualInstallGuide(prev => !prev)}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/40 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                <Download className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">Cara Install</p>
                <p className="text-[11px] text-slate-400 line-clamp-2">Panduan pasang manual</p>
              </div>
            </button>
          )}
        </div>
        {!isInstalled && !canInstall && showManualInstallGuide && (
          <div className="p-3.5 rounded-xl bg-slate-950 border border-cyan-500/30 text-xs text-slate-300 space-y-1.5">
            <p className="font-semibold text-cyan-300">Pasang ke Layar Utama (Manual)</p>
            <p>Android (Chrome): ketuk menu titik tiga (⋮) di pojok kanan atas, lalu pilih <span className="font-semibold text-white">Instal aplikasi</span> atau <span className="font-semibold text-white">Tambahkan ke layar utama</span>.</p>
            <p>iPhone / iPad (Safari): ketuk tombol <span className="font-semibold text-white">Bagikan</span>, lalu pilih <span className="font-semibold text-white">Tambah ke Layar Utama</span>.</p>
          </div>
        )}
      </div>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        {/* Kolom Kiri: Profil Usaha & Tarif */}
        <div className={`${activeMobileSection === 'business' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
          <button
            type="button"
            onClick={() => setIsBusinessAccordionOpen(prev => !prev)}
            aria-expanded={isBusinessAccordionOpen}
            className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                <Settings className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm text-white">
                  Profil Usaha &amp; Tarif Air
                </h3>
                <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                  Tarif {formatRupiah(settings.tarifDefault)}/m³ · Klik untuk ubah profil &amp; tarif
                </p>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                isBusinessAccordionOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isBusinessAccordionOpen && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-800 space-y-4">
          <p className="text-xs text-slate-400">
            Perubahan tarif hanya berlaku untuk pelanggan yang meternya belum dicatat; tagihan yang sudah dicatat tetap memakai tarif saat pencatatan.
          </p>

          {savedSuccess && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Pengaturan berhasil disimpan.</span>
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4">
            <div className="p-3.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1.5">
              <label className="block text-xs font-semibold text-white">
                Tarif Air (Rp / m³) *
              </label>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                placeholder="0"
                value={tarifInput}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                  if (e.target.value !== cleaned) e.target.value = cleaned;
                  setTarifInput(cleaned);
                }}
                className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-lg font-bold text-cyan-300 font-mono tabular-nums outline-none"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Batas Lonjakan Pemakaian (m³)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={batasLonjakanInput}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                    if (e.target.value !== cleaned) e.target.value = cleaned;
                    setBatasLonjakanInput(cleaned);
                  }}
                  placeholder="40"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono tabular-nums outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Minta konfirmasi jika pemakaian &gt; batas (default 40 m³).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Batas Selisih Rekonsiliasi (Rp)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  value={batasSelisihInput}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                    if (e.target.value !== cleaned) e.target.value = cleaned;
                    setBatasSelisihInput(cleaned);
                  }}
                  placeholder="50000"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono tabular-nums outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Tampilkan peringatan jika selisih kas &gt; batas (default Rp 50.000).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nama Usaha *
                </label>
                <input
                  type="text"
                  value={formSettings.namaUsaha}
                  onChange={(e) => setFormSettings({ ...formSettings, namaUsaha: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Periode Aktif
                </label>
                <input
                  type="text"
                  value={formattedActivePeriode}
                  readOnly
                  aria-readonly="true"
                  className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-400 cursor-not-allowed outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Gunakan menu Ganti Bulan untuk tutup periode.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Alamat Usaha
                </label>
                <input
                  type="text"
                  value={formSettings.alamatUsaha}
                  onChange={(e) => setFormSettings({ ...formSettings, alamatUsaha: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  No. WhatsApp Admin
                </label>
                <input
                  type="text"
                  value={formSettings.kontakHp}
                  onChange={(e) => setFormSettings({ ...formSettings, kontakHp: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Info Rekening Bank / Pembayaran
              </label>
              <input
                type="text"
                value={formSettings.namaBankRek}
                onChange={(e) => setFormSettings({ ...formSettings, namaBankRek: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Catatan Pada Struk / Kwitansi
              </label>
              <textarea
                rows={2}
                value={formSettings.catatanStruk}
                onChange={(e) => setFormSettings({ ...formSettings, catatanStruk: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">
                  Alasan Perubahan Pengaturan *
                </label>
                <span className={`text-[10px] font-mono ${changeReason.trim().length >= 5 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {changeReason.trim().length}/5 min
                </span>
              </div>
              <input
                type="text"
                value={changeReason}
                onChange={(e) => {
                  setChangeReason(e.target.value);
                  if (settingsError) setSettingsError('');
                }}
                placeholder="Contoh: Penyesuaian tarif air hasil rapat RT..."
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                required
              />
              {settingsError && (
                <p className="text-[11px] text-rose-300 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>{settingsError}</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={changeReason.trim().length < 5}
              className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors text-xs cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Perubahan Setting</span>
            </button>
          </form>
          </div>
          )}
        </div>

        {/* Kolom Kanan: Manajemen Pengguna + Backup JSON + Google Apps Script */}
        <div className="contents md:block md:space-y-6">
          {/* Card Manajemen Pengguna (Admin Only) */}
          {(!currentUser || currentUser.role === 'admin') && (
            <div className={`${activeMobileSection === 'business' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
              <button
                type="button"
                onClick={() => setIsUsersAccordionOpen(prev => !prev)}
                aria-expanded={isUsersAccordionOpen}
                className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm text-white">
                      Manajemen Pengguna
                    </h3>
                    <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                      {users.length} akun terdaftar · Klik untuk tambah atau kelola user
                    </p>
                  </div>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                    isUsersAccordionOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isUsersAccordionOpen && (
              <div className="px-5 pb-5 pt-3 border-t border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-slate-400">
                  Tambahkan akun Petugas lapangan atau Admin pengelola sistem.
                </p>
                {onRefreshUsers && syncConfig.webAppUrl && (
                  <button
                    type="button"
                    onClick={handleRefreshUsersClick}
                    disabled={isRefreshingUsers}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isRefreshingUsers ? 'animate-spin' : ''}`} />
                    <span>Sync Users</span>
                  </button>
                )}
              </div>

              {userFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                    userFeedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  }`}
                >
                  {userFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  )}
                  <span>{userFeedback.message}</span>
                </div>
              )}

              <form onSubmit={handleCreateUser} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Username *
                    </label>
                    <input
                      type="text"
                      value={newUsername}
                      onChange={(e) => {
                        setNewUsername(e.target.value);
                        if (userFeedback) setUserFeedback(null);
                      }}
                      placeholder="Contoh: budi_petugas"
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Password *
                    </label>
                    <div className="relative">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (userFeedback) setUserFeedback(null);
                        }}
                        minLength={MIN_PASSWORD_LENGTH}
                        placeholder={`Minimal ${MIN_PASSWORD_LENGTH} karakter`}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-3.5 pr-9 py-2 text-xs text-white placeholder-slate-500 outline-none"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                        aria-label={showNewPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      >
                        {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Nama Lengkap *
                    </label>
                    <input
                      type="text"
                      value={newFullName}
                      onChange={(e) => {
                        setNewFullName(e.target.value);
                        if (userFeedback) setUserFeedback(null);
                      }}
                      placeholder="Contoh: Budi Santoso"
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Hak Akses (Role)
                    </label>
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as UserRole)}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="petugas">Petugas (Catat Meter &amp; Bayar)</option>
                      <option value="pencatat">Pencatat Meter (Hanya Catat Meter)</option>
                      <option value="admin">Admin (Akses Penuh)</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAddingUser}
                  className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 text-white font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors text-xs cursor-pointer"
                >
                  {isAddingUser ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Menyimpan Pengguna...</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-4 h-4" />
                      <span>Tambah Pengguna Baru</span>
                    </>
                  )}
                </button>
              </form>

              {/* Tabel Daftar Pengguna */}
              <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-200">
                    <thead className="bg-slate-900/90 text-[11px] font-semibold text-slate-400 uppercase border-b border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 sticky left-0 z-20 bg-slate-900">ID</th>
                        <th className="py-2.5 px-3">Username</th>
                        <th className="py-2.5 px-3">Nama Lengkap</th>
                        <th className="py-2.5 px-3 text-center">Role</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                        <th className="py-2.5 px-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {users.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-4 text-center text-slate-500 text-xs">
                            Belum ada daftar pengguna.
                          </td>
                        </tr>
                      ) : (
                        users.map((u) => {
                          const isSelf = Boolean(
                            currentUser &&
                              (u.id === currentUser.id ||
                                u.username.toLowerCase() === currentUser.username.toLowerCase())
                          );
                          const isDeletingThis = deletingUserId === u.id;
                          const lastActiveValue = String(u.lastActive || '').trim();
                          const isOffline = !lastActiveValue || lastActiveValue.toUpperCase() === 'OFFLINE';
                          const lastActiveTime = !isOffline ? new Date(lastActiveValue).getTime() : NaN;
                          const activityAge = activityClock - lastActiveTime;
                          const isOnline = Number.isFinite(lastActiveTime) && activityAge >= 0 && activityAge < 15 * 60 * 1000;
                          const activityLabel = isOffline
                            ? 'Offline'
                            : !Number.isFinite(lastActiveTime)
                              ? 'Belum login'
                              : isOnline
                                ? 'Online'
                                : new Date(lastActiveTime).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });

                          return (
                            <tr key={u.id} className="hover:bg-slate-900/60">
                              <td className="py-2 px-3 font-mono font-semibold text-cyan-400 whitespace-nowrap sticky left-0 z-10 bg-slate-950">
                                {u.id}
                              </td>
                              <td className="py-2 px-3 font-mono text-white whitespace-nowrap">
                                {u.username}
                              </td>
                              <td className="py-2 px-3 text-slate-300">
                                {u.namaLengkap}
                              </td>
                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                                    u.role === 'admin'
                                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                                      : u.role === 'pencatat'
                                      ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  }`}
                                >
                                  {u.role}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    isOnline
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                                  }`}
                                  title={Number.isFinite(lastActiveTime) ? new Date(lastActiveTime).toLocaleString('id-ID') : undefined}
                                >
                                  {isOnline && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                                  {activityLabel}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                {isSelf ? (
                                  onChangeOwnPassword ? (
                                    <button
                                      type="button"
                                      onClick={openChangePwModal}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[11px] font-semibold transition-colors cursor-pointer"
                                    >
                                      <KeyRound className="w-3 h-3" />
                                      <span>Ganti Password</span>
                                    </button>
                                  ) : (
                                    <span className="text-[11px] text-slate-500 italic">
                                      Akun Anda
                                    </span>
                                  )
                                ) : (
                                  <div className="inline-flex items-center justify-end gap-2 sm:gap-1.5">
                                    {onUpdateUser && (
                                      <button
                                        type="button"
                                        onClick={() => openEditUserModal(u)}
                                        disabled={isDeletingThis}
                                        title={`Edit ${u.namaLengkap}`}
                                        aria-label={`Edit ${u.username}`}
                                        className="p-2 sm:p-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onForceLogoutUser && (
                                      <button
                                        type="button"
                                        disabled={forcingLogoutId === u.id || isDeletingThis}
                                        onClick={() => {
                                          const runForceLogout = async () => {
                                            setForcingLogoutId(u.id);
                                            const res = await onForceLogoutUser(u.id);
                                            setForcingLogoutId(null);
                                            onShowToast?.(res.message, res.success ? 'success' : 'error', res.success ? 'Logout Paksa' : 'Gagal');
                                          };
                                          if (onRequestConfirm) {
                                            onRequestConfirm(
                                              'Logout Paksa Pengguna',
                                              `Putus sesi login "${u.namaLengkap}" (${u.username}) sekarang? Perangkat petugas akan otomatis keluar ke halaman login.`,
                                              () => void runForceLogout(),
                                              'Ya, Logout Paksa',
                                              true
                                            );
                                          } else {
                                            void runForceLogout();
                                          }
                                        }}
                                        className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-amber-600/30 text-amber-400 border border-slate-700 hover:border-amber-500/40 disabled:opacity-50 transition-colors cursor-pointer"
                                        title="Logout Paksa Perangkat Petugas"
                                        aria-label={`Logout paksa ${u.username}`}
                                      >
                                        <LogOut className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onDeleteUser && (
                                      <button
                                        type="button"
                                        onClick={() => handleRequestDeleteUser(u)}
                                        disabled={isDeletingThis}
                                        title={`Hapus ${u.namaLengkap}`}
                                        aria-label={`Hapus ${u.username}`}
                                        className="p-2 sm:p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        {isDeletingThis ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Trash2 className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              </div>
              )}
            </div>
          )}

          {/* Card Backup & Import JSON */}
          <div className={`${activeMobileSection === 'system' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
            <button
              type="button"
              onClick={() => setIsBackupAccordionOpen(prev => !prev)}
              aria-expanded={isBackupAccordionOpen}
              className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-800 text-emerald-400 flex items-center justify-center shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm text-white">
                    Cadangan Data (Backup JSON)
                  </h3>
                  <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                    {customers.length} pelanggan · Ekspor, impor JSON, atau reset data
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                  isBackupAccordionOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isBackupAccordionOpen && (
            <div className="px-5 pb-5 pt-3 border-t border-slate-800 space-y-4">
              <p className="text-xs text-slate-400">
                Simpan salinan data ke file JSON atau pulihkan data dari file cadangan Anda.
              </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-950 border border-slate-800 p-3 rounded-xl text-xs">
              <div>
                <span className="text-slate-400 block text-[11px]">Periode</span>
                <span className="font-semibold text-cyan-300">{formattedActivePeriode}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Pelanggan</span>
                <span className="font-semibold text-white font-mono tabular-nums">
                  {customers.length} ({recordedMeterCount} catat)
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Kas Aktif</span>
                <span className="font-semibold text-emerald-400 font-mono tabular-nums">
                  {formatRupiah(totalKasTerkini)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Arsip Periode</span>
                <span className="font-semibold text-amber-300 font-mono tabular-nums">
                  {periodReports.length} Bulan
                </span>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSyncUrlInExport}
                onChange={(e) => setIncludeSyncUrlInExport(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
              />
              <span>Sertakan URL koneksi Apps Script (nonaktif secara default agar aman dibagikan)</span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onExportJson(includeSyncUrlInExport)}
                className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors border border-slate-700 cursor-pointer"
              >
                <Download className="w-4 h-4 text-cyan-400" />
                <span>Export JSON</span>
              </button>

              <label className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors border border-slate-700 cursor-pointer">
                <Upload className="w-4 h-4 text-emerald-400" />
                <span>Import JSON</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            <div className="border-t border-slate-800 pt-3 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">Pemulihan ke pengaturan awal</span>
              <button
                type="button"
                onClick={() => {
                  setResetConfirmText('');
                  setResetAdminPassword('');
                  setShowResetPassword(false);
                  setResetError(null);
                  setIsResettingData(false);
                  setIsResetModalOpen(true);
                }}
                className="text-xs text-rose-400 hover:text-rose-300 font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Data Default</span>
              </button>
            </div>
            </div>
            )}
          </div>

          {/* Accordion Koneksi Google Apps Script URL */}
          <div className={`${activeMobileSection === 'system' ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
            <button
              type="button"
              onClick={() => setIsGasAccordionOpen(prev => !prev)}
              aria-expanded={isGasAccordionOpen}
              className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm text-white">
                    Pengaturan Google Apps Script URL
                  </h3>
                  <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                    {syncConfig.webAppUrl
                      ? 'URL Web App terpasang · Klik untuk ubah atau lihat alat spreadsheet'
                      : 'Opsional · Klik untuk menghubungkan URL Web App Google Sheets'}
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                  isGasAccordionOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isGasAccordionOpen && (
              <div className="px-5 pb-5 pt-2 border-t border-slate-800 space-y-4">
                <form onSubmit={handleSaveSync} className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-3 mb-1.5">
                      <label className="block text-xs font-medium text-slate-300">
                        Google Apps Script Web App URL
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsWebAppUrlEditable((editable) => !editable)}
                        className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {isWebAppUrlEditable ? 'Kunci URL' : 'Ubah URL'}
                      </button>
                    </div>
                    <input
                      type="url"
                      placeholder="https://script.google.com/macros/s/.../exec"
                      value={webAppUrlInput}
                      onChange={(e) => setWebAppUrlInput(e.target.value)}
                      readOnly={!isWebAppUrlEditable}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none font-mono read-only:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-colors cursor-pointer"
                    >
                      Simpan URL
                    </button>
                    <button
                      type="button"
                      onClick={onOpenSyncModal}
                      className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Panel Sinkronisasi</span>
                    </button>
                  </div>
                </form>

                {(onDownloadSheet || onOpenAppsScriptHub) && (
                  <div className="border-t border-slate-800 pt-3">
                    <button
                      type="button"
                      onClick={() => setIsDeveloperAccordionOpen((open) => !open)}
                      aria-expanded={isDeveloperAccordionOpen}
                      className="w-full flex items-center justify-between gap-3 text-left text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
                    >
                      <span>Alat Setup &amp; Developer</span>
                      <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isDeveloperAccordionOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isDeveloperAccordionOpen && (
                      <div className="pt-3 flex flex-wrap items-center gap-2">
                        {onDownloadSheet && (
                          <button
                            type="button"
                            onClick={onDownloadSheet}
                            className="bg-slate-950 hover:bg-slate-800 border border-slate-800 text-emerald-400 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>Unduh Template Sheet (.xlsx)</span>
                          </button>
                        )}
                        {onOpenAppsScriptHub && (
                          <button
                            type="button"
                            onClick={onOpenAppsScriptHub}
                            className="bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                            <span>Lihat Kode Apps Script</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {/* Modal Edit Pengguna (Ganti Password & Role) */}
      {editingUser && (
        <div
          ref={editUserDialogRef}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-user-modal-title"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
              <div>
                <h4 id="edit-user-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-cyan-400" />
                  <span>Edit Pengguna</span>
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  {editingUser.namaLengkap} (<span className="font-mono text-cyan-300">@{editingUser.username}</span>)
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditUserModal}
                disabled={isUpdatingUser}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Tutup modal edit"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEditUser} className="p-5 space-y-4">
              {editModalError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{editModalError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password Baru <span className="text-slate-500">(Opsional)</span>
                </label>
                <div className="relative">
                  <input
                    type={showEditPassword ? 'text' : 'password'}
                    value={editPassword}
                    onChange={(e) => {
                      setEditPassword(e.target.value);
                      if (editModalError) setEditModalError(null);
                    }}
                    placeholder="Kosongkan jika sandi tidak diubah"
                    className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-3.5 pr-9 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label={showEditPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  >
                    {showEditPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Minimal {MIN_PASSWORD_LENGTH} karakter dan berbeda dari username jika ingin mengganti password.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Hak Akses (Role)
                </label>
                <select
                  value={editRole}
                  onChange={(e) => {
                    setEditRole(e.target.value as UserRole);
                    if (editModalError) setEditModalError(null);
                  }}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
                >
                  <option value="petugas">Petugas (Catat Meter &amp; Bayar)</option>
                  <option value="pencatat">Pencatat Meter (Hanya Catat Meter)</option>
                  <option value="admin">Admin (Akses Penuh)</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={closeEditUserModal}
                  disabled={isUpdatingUser}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingUser}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {isUpdatingUser ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      <span>Simpan Perubahan</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Reset Data Default */}
      {isResetModalOpen && (
        <div
          ref={resetDialogRef}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-default-modal-title"
        >
          <div className="bg-slate-900 border border-rose-500/30 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <h4 id="reset-default-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-400" />
                <span>Reset Data Default</span>
              </h4>
              <button
                type="button"
                disabled={isResettingData}
                onClick={closeResetModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                aria-label="Tutup modal reset"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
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
              }}
              className="p-5 space-y-4"
            >
              <p className="text-xs text-slate-300 leading-relaxed">
                Tindakan ini akan mengosongkan seluruh data operasional (pelanggan, input meter, pembayaran, riwayat transaksi, laporan, arsip, titik pulih lokal, dan antrean offline). Akun pengguna dan pengaturan tetap dipertahankan. Cadangan JSON akan diunduh otomatis tepat sebelum penghapusan.
              </p>

              {resetError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{resetError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="reset-confirm-word" className="block text-xs font-medium text-slate-300">
                  Ketik <span className="font-mono font-bold text-rose-400">RESET</span> untuk konfirmasi
                </label>
                <input
                  id="reset-confirm-word"
                  type="text"
                  value={resetConfirmText}
                  onChange={(e) => {
                    setResetConfirmText(e.target.value);
                    if (resetError) setResetError(null);
                  }}
                  disabled={isResettingData}
                  placeholder="Ketik RESET"
                  autoComplete="off"
                  autoFocus
                  className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono placeholder-slate-500 outline-none disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-admin-password" className="block text-xs font-medium text-slate-300">
                  Password Admin
                </label>
                <div className="relative">
                  <input
                    id="reset-admin-password"
                    type={showResetPassword ? 'text' : 'password'}
                    value={resetAdminPassword}
                    onChange={(e) => {
                      setResetAdminPassword(e.target.value);
                      if (resetError) setResetError(null);
                    }}
                    disabled={isResettingData}
                    placeholder="Masukkan password Admin Anda"
                    autoComplete="current-password"
                    className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-white placeholder-slate-500 outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={isResettingData}
                    onClick={() => setShowResetPassword(prev => !prev)}
                    aria-label={showResetPassword ? 'Sembunyikan password Admin' : 'Tampilkan password Admin'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isResettingData}
                  onClick={() => {
                    setIsResetModalOpen(false);
                    setResetConfirmText('');
                    setResetAdminPassword('');
                    setShowResetPassword(false);
                    setResetError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resetConfirmText !== 'RESET' || resetAdminPassword.length === 0 || isResettingData || !onResetDefault}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {isResettingData ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Mereset Data...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Ya, Reset Data</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {changePasswordModal}
    </div>
  );
};
