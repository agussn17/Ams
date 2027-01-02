import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  UserPlus,
  Users
} from 'lucide-react';
import type { AppUser, AuthSessionUser, GoogleSyncConfig, UserRole } from '../../types';
import { MIN_PASSWORD_LENGTH, validateNewPassword } from '../../utils/auth';
import { useModalDialog } from '../../hooks/useModalDialog';
import { SettingsEditUserModal } from './SettingsEditUserModal';
import { SettingsUsersTable } from './SettingsUsersTable';

type UserActionResult = { success: boolean; message: string };
type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface SettingsUserManagementSectionProps {
  currentUser?: AuthSessionUser | null;
  users: AppUser[];
  syncConfig: GoogleSyncConfig;
  activeMobileSection: 'operational' | 'business' | 'system';
  onAddUser?: (payload: {
    username: string;
    password: string;
    namaLengkap: string;
    role: UserRole;
  }) => Promise<UserActionResult>;
  onUpdateUser?: (userId: string, newPassword: string, newRole: UserRole) => Promise<UserActionResult>;
  onDeleteUser?: (userId: string) => Promise<UserActionResult>;
  onForceLogoutUser?: (userId: string) => Promise<UserActionResult>;
  onRefreshUsers?: () => Promise<void>;
  onOpenChangePassword?: () => void;
  onRequestConfirm?: (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmText?: string,
    isDanger?: boolean
  ) => void;
  onShowToast?: (message: string, type?: ToastType, title?: string) => void;
}

export const SettingsUserManagementSection: React.FC<SettingsUserManagementSectionProps> = ({
  currentUser,
  users,
  syncConfig,
  activeMobileSection,
  onAddUser,
  onUpdateUser,
  onDeleteUser,
  onForceLogoutUser,
  onRefreshUsers,
  onOpenChangePassword,
  onRequestConfirm,
  onShowToast
}) => {
  const [isUsersAccordionOpen, setIsUsersAccordionOpen] = useState(false);
  const [activityClock, setActivityClock] = useState(Date.now());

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

  useEffect(() => {
    const intervalId = window.setInterval(() => setActivityClock(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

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

  const handleForceLogoutUserClick = (target: AppUser) => {
    if (!onForceLogoutUser) return;
    const runForceLogout = async () => {
      setForcingLogoutId(target.id);
      const result = await onForceLogoutUser(target.id);
      setForcingLogoutId(null);
      onShowToast?.(result.message, result.success ? 'success' : 'error', result.success ? 'Logout Paksa' : 'Gagal');
    };
    if (onRequestConfirm) {
      onRequestConfirm(
        'Logout Paksa Pengguna',
        `Putus sesi login "${target.namaLengkap}" (${target.username}) sekarang? Perangkat petugas akan otomatis keluar ke halaman login.`,
        () => void runForceLogout(),
        'Ya, Logout Paksa',
        true
      );
    } else {
      void runForceLogout();
    }
  };


  const editUserDialogRef = useModalDialog(Boolean(editingUser), closeEditUserModal, isUpdatingUser);

  return (
    <>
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

              <SettingsUsersTable
                users={users}
                currentUser={currentUser}
                activityClock={activityClock}
                deletingUserId={deletingUserId}
                forcingLogoutId={forcingLogoutId}
                onChangePassword={onOpenChangePassword}
                onEditUser={onUpdateUser ? openEditUserModal : undefined}
                onForceLogout={onForceLogoutUser ? handleForceLogoutUserClick : undefined}
                onDeleteUser={onDeleteUser ? handleRequestDeleteUser : undefined}
              />

              </div>
              )}
            </div>
          )}
      <SettingsEditUserModal
        editingUser={editingUser}
        dialogRef={editUserDialogRef}
        isUpdating={isUpdatingUser}
        error={editModalError}
        password={editPassword}
        role={editRole}
        showPassword={showEditPassword}
        minPasswordLength={MIN_PASSWORD_LENGTH}
        onClose={closeEditUserModal}
        onSubmit={handleSubmitEditUser}
        onPasswordChange={(value) => {
          setEditPassword(value);
          if (editModalError) setEditModalError(null);
        }}
        onRoleChange={(role) => {
          setEditRole(role);
          if (editModalError) setEditModalError(null);
        }}
        onToggleShowPassword={setShowEditPassword}
        onClearError={() => setEditModalError(null)}
      />
    </>
  );
};
