/**
 * User administration and account-management actions used by the Settings view.
 * All server calls and local state updates are kept behaviorally identical to App.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AppUser, AuthSessionUser, GoogleSyncConfig, UserRole } from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
export interface UserManagementActionsOptions {
  users: AppUser[];
  setUsers: Dispatch<SetStateAction<AppUser[]>>;
  currentUser: AuthSessionUser | null;
  setCurrentUser: Dispatch<SetStateAction<AuthSessionUser | null>>;
  syncConfig: GoogleSyncConfig;
  isAdmin: boolean;
  deletingUserIds: Set<string>;
  setDeletingUserIds: Dispatch<SetStateAction<Set<string>>>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  sessionEpochRef: MutableRefObject<number>;
  lastUsersFetchAtRef: MutableRefObject<number>;
}

import { FETCH_TIMEOUT_MS, fetchJsonWithTimeout, isSameActiveAsyncSession, mergeRemoteUsersList } from '../utils/appStateHelpers';
import { hashPasswordLocal, normalizeUserRole, validateNewPassword, verifyLocalUserPassword } from '../utils/auth';
import { isValidGasWebAppUrl } from '../utils/formatters';

export function useUserManagementActions(options: UserManagementActionsOptions) {
  const {
    users,
    setUsers,
    currentUser,
    setCurrentUser,
    syncConfig,
    isAdmin,
    deletingUserIds,
    setDeletingUserIds,
    showToast,
    requireAdminAction,
    requireWritableBackend,
    currentUserRef,
    sessionEpochRef,
    lastUsersFetchAtRef
  } = options;

  const handleRefreshUsers = async () => {
    if (!requireAdminAction('sinkronisasi daftar pengguna')) return;
    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl)) { showToast('URL belum diatur atau tidak valid.', 'warning', 'URL Tidak Valid'); return; }
    if (!activeToken) { showToast('Sesi offline. Login ulang saat online.', 'warning', 'Butuh Token'); return; }
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const sessionEpochBefore = sessionEpochRef.current;
    try {
      const { data } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'getUsers', token: activeToken })
        },
        FETCH_TIMEOUT_MS.short
      );
      if (
        !isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        )
      ) {
        return;
      }
      if (data && data.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return;
      }
      if (data && data.success && Array.isArray(data.users)) {
        lastUsersFetchAtRef.current = Date.now();
        setUsers(prev => mergeRemoteUsersList(prev, data.users));
        showToast(`Daftar pengguna (${data.users.length} akun) disinkronkan.`, 'success', 'Users Disinkronkan');
      } else { showToast((data && data.message) || 'Gagal mengambil user.', 'error', 'Gagal'); }
    } catch (err: any) {
      if (
        !isSameActiveAsyncSession(
          sessionEpochBefore,
          actionUsername,
          sessionEpochRef.current,
          currentUserRef.current?.username
        )
      ) {
        return;
      }
      showToast(err?.message || 'Gagal koneksi.', 'error', 'Koneksi Gagal');
    }
  };

  const handleAddUser = async (payload: { username: string; password: string; namaLengkap: string; role: UserRole; }): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('menambah pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const cleanUsername = payload.username.trim();
    const cleanNama = payload.namaLengkap.trim();
    const cleanRole = normalizeUserRole(payload.role);
    if (!cleanUsername || !payload.password || !cleanNama) return { success: false, message: 'Semua kolom wajib diisi.' };
    const pwCheck = validateNewPassword(payload.password, cleanUsername);
    if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    if (users.some(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) return { success: false, message: 'Username sudah dipakai.' };

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    let remoteAssignedId = '';

    if (isValidGasWebAppUrl(activeUrl) && activeToken) {
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'addUser', token: activeToken, username: cleanUsername, password: payload.password, namaLengkap: cleanNama, role: cleanRole })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal simpan ke server.' };
        if (resData.user?.id) remoteAssignedId = String(resData.user.id);
      } catch (err: any) { return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` }; }
    }

    const passwordHash = await hashPasswordLocal(payload.password);
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    const existingUserIds = new Set(users.map(u => String(u.id || '').trim().toUpperCase()));
    let nextUserNum = users.reduce((max, u) => { const m = String(u.id).match(/\d+/); const n = m ? parseInt(m[0], 10) : 0; return n > max ? n : max; }, 0) + 1;
    let fallbackId = `U${nextUserNum < 1000 ? String(nextUserNum).padStart(3, '0') : String(nextUserNum)}`;
    while (existingUserIds.has(fallbackId.toUpperCase())) {
      nextUserNum += 1;
      fallbackId = `U${nextUserNum < 1000 ? String(nextUserNum).padStart(3, '0') : String(nextUserNum)}`;
    }
    const newId = remoteAssignedId || fallbackId;

    setUsers(prev => [...prev, { id: newId, username: cleanUsername, role: cleanRole, namaLengkap: cleanNama, passwordHash, createdAt: new Date().toISOString().slice(0, 10) }]);
    return { success: true, message: `Pengguna "${cleanNama}" ditambahkan.` };
  };

  const handleUpdateUser = async (userId: string, newPassword: string, newRole: UserRole): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('mengubah pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) return { success: false, message: 'Tidak bisa ubah akun yang sedang login.' };

    const cleanRole = normalizeUserRole(newRole);
    const adminCount = users.filter(u => u.role === 'admin').length;
    if (targetUser.role === 'admin' && cleanRole !== 'admin' && adminCount <= 1) return { success: false, message: 'Harus ada minimal 1 admin.' };
    if (newPassword) {
      const pwCheck = validateNewPassword(newPassword, targetUser.username);
      if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    }

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    if (isValidGasWebAppUrl(activeUrl) && activeToken) {
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'updateUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username, newPassword: newPassword || '', role: cleanRole })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) return { success: false, message: (resData && resData.message) || 'Gagal update di server.' };
      } catch (err: any) { return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` }; }
    }

    const updatedHash = newPassword ? await hashPasswordLocal(newPassword) : targetUser.passwordHash;
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, role: cleanRole, passwordHash: updatedHash } : u));
    return { success: true, message: `User "${targetUser.namaLengkap}" diperbarui.` };
  };

  const handleDeleteUser = async (userId: string): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('menghapus pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    if (deletingUserIds.has(userId)) return { success: false, message: 'Sedang memproses penghapusan...' };

    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) return { success: false, message: 'Tidak bisa hapus akun yang sedang login.' };

    const adminCount = users.filter(u => u.role === 'admin').length;
    if (targetUser.role === 'admin' && adminCount <= 1) return { success: false, message: 'Tidak bisa hapus admin terakhir.' };

    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    setDeletingUserIds(prev => new Set(prev).add(userId));

    try {
      const activeUrl = (syncConfig.webAppUrl || '').trim();
      const activeToken = currentUser?.token || '';

      if (isValidGasWebAppUrl(activeUrl) && activeToken) {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'deleteUser', token: activeToken, userId: targetUser.id, id: targetUser.id, username: targetUser.username })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }

        if (!resData || resData.success === false) {
          if (resData?.message && resData.message.includes('tidak ditemukan')) {
            setUsers(prev => prev.filter(u => u.id !== targetUser.id));
            return { success: true, message: 'Pengguna sudah tidak ada (mungkin sudah dihapus).' };
          }
          return { success: false, message: (resData && resData.message) || 'Gagal hapus di server.' };
        }
      }

      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      setUsers(prev => prev.filter(u => u.id !== targetUser.id));
      return { success: true, message: `User "${targetUser.namaLengkap}" dihapus.` };
    } catch (err: any) {
      return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` };
    } finally {
      setDeletingUserIds(prev => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const handleForceLogoutUser = async (userId: string): Promise<{ success: boolean; message: string }> => {
    if (!isAdmin) return { success: false, message: 'Hanya Admin.' };
    if (!requireWritableBackend('memaksa keluar pengguna')) return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'User tidak ditemukan.' };
    if (currentUser && (targetUser.id === currentUser.id || targetUser.username.toLowerCase() === currentUser.username.toLowerCase())) {
      return { success: false, message: 'Gunakan tombol Keluar untuk akun yang sedang aktif.' };
    }

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser?.token || '';
    if (!isValidGasWebAppUrl(activeUrl) || !activeToken) {
      return { success: false, message: 'Perlu koneksi online dan URL Web App untuk logout paksa.' };
    }

    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );
    try {
      const { data: resData } = await fetchJsonWithTimeout<any>(
        activeUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'forceLogoutUser',
            token: activeToken,
            userId: targetUser.id,
            id: targetUser.id,
            username: targetUser.username
          })
        },
        FETCH_TIMEOUT_MS.short
      );
      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      if (resData && resData.authRequired) {
        window.dispatchEvent(new Event('auth-expired'));
        return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
      }
      if (!resData || resData.success === false) {
        return { success: false, message: (resData && resData.message) || 'Gagal memutus sesi user.' };
      }

      setUsers(prev => prev.map(u => u.id === targetUser.id ? { ...u, lastActive: 'Offline' } : u));
      return { success: true, message: resData.message || `Sesi "${targetUser.namaLengkap}" diputus.` };
    } catch (err: any) {
      return { success: false, message: err?.name === 'AbortError' ? 'Waktu tunggu habis (15 detik).' : `Gagal koneksi: ${err?.message}` };
    }
  };

  const handleChangeOwnPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    if (!currentUser) return { success: false, message: 'Silakan login terlebih dahulu.' };
    if (!currentPassword || !newPassword) return { success: false, message: 'Password saat ini dan password baru wajib diisi.' };
    const pwCheck = validateNewPassword(newPassword, currentUser.username);
    if (!pwCheck.ok) return { success: false, message: pwCheck.message };
    if (newPassword === currentPassword) return { success: false, message: 'Password baru harus berbeda dari password saat ini.' };

    const activeUrl = (syncConfig.webAppUrl || '').trim();
    const activeToken = currentUser.token || '';
    const hasRemote = isValidGasWebAppUrl(activeUrl);
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    const isSameSession = () =>
      isSameActiveAsyncSession(
        sessionEpochBefore,
        actionUsername,
        sessionEpochRef.current,
        currentUserRef.current?.username
      );

    if (hasRemote) {
      if (!requireWritableBackend('mengganti password')) {
        return { success: false, message: 'Backend Apps Script perlu diperbarui ke versi terbaru.' };
      }
      if (!activeToken || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return { success: false, message: 'Ganti password memerlukan koneksi online dan sesi aktif ke server.' };
      }
      try {
        const { data: resData } = await fetchJsonWithTimeout<any>(
          activeUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'changeOwnPassword',
              token: activeToken,
              currentPassword,
              newPassword
            })
          },
          FETCH_TIMEOUT_MS.short
        );
        if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
        if (resData && resData.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: false, message: resData.message || 'Sesi login telah berakhir.' };
        }
        if (!resData || resData.success === false) {
          return { success: false, message: (resData && resData.message) || 'Gagal mengganti password.' };
        }
        if (resData.reloginRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return { success: true, message: resData.message || 'Password berhasil diperbarui. Silakan login kembali.' };
        }
        if (typeof resData.token === 'string' && resData.token) {
          setCurrentUser(prev => (prev ? { ...prev, token: resData.token } : prev));
        }
      } catch (err: any) {
        return {
          success: false,
          message: err?.name === 'AbortError'
            ? 'Waktu tunggu habis saat mengganti password (15 detik).'
            : `Gagal koneksi: ${err?.message || 'periksa internet Anda.'}`
        };
      }
    } else {
      const localTarget = users.find(
        u => u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
      );
      if (!localTarget) return { success: false, message: 'Akun pengguna tidak ditemukan.' };
      const isMatch = await verifyLocalUserPassword(currentPassword, localTarget);
      if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
      if (!isMatch) return { success: false, message: 'Password saat ini salah.' };
    }

    const updatedHash = await hashPasswordLocal(newPassword);
    if (!isSameSession()) return { success: false, message: 'Sesi telah berubah. Silakan ulangi tindakan.' };
    const updatedOnlineTs = hasRemote ? new Date().toISOString() : undefined;
    setUsers(prev =>
      prev.map(u =>
        u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
          ? {
              ...u,
              passwordHash: updatedHash,
              lastOnlineLoginAt: updatedOnlineTs || u.lastOnlineLoginAt
            }
          : u
      )
    );
    return { success: true, message: 'Password berhasil diperbarui.' };
  };
  return {
    handleRefreshUsers,
    handleAddUser,
    handleUpdateUser,
    handleDeleteUser,
    handleForceLogoutUser,
    handleChangeOwnPassword
  };
}
