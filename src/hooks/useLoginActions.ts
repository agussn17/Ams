/**
 * Login session activation and local profile synchronization.
 * The original state reset and persistence sequence is preserved.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AppUser, AuthSessionUser, SystemSettings } from '../types';
import type { TabKey } from '../components/Navigation';
import { normalizeUserRole } from '../utils/auth';
import {
  STORAGE_KEY_CURRENT_USER,
  PERSISTED_SESSION_TTL_MS,
  safeSetLocalStorage,
  serializePersistedSession
} from '../utils/appStateHelpers';
import { setOfflineContext } from '../utils/offlineSync';
import type { ToastType } from '../components/modals/ToastNotification';

interface SessionMeta {
  username: string;
  token: string;
  savedAt: number;
  expiresAt: number;
}

export interface LoginActionsOptions {
  settings: SystemSettings;
  setUsers: Dispatch<SetStateAction<AppUser[]>>;
  setCurrentUser: Dispatch<SetStateAction<AuthSessionUser | null>>;
  setActiveTab: Dispatch<SetStateAction<TabKey>>;
  sessionMetaRef: MutableRefObject<SessionMeta | null>;
  sessionEpochRef: MutableRefObject<number>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
}

export function useLoginActions(options: LoginActionsOptions) {
  const {
    settings,
    setUsers,
    setCurrentUser,
    setActiveTab,
    sessionMetaRef,
    sessionEpochRef,
    showToast
  } = options;

  const handleLoginSuccess = (sessionUser: AuthSessionUser, passwordHash?: string) => {
    const cleanUser: AuthSessionUser = {
      id: String(sessionUser.id || 'U001'), username: String(sessionUser.username).trim(),
      role: normalizeUserRole(sessionUser.role), namaLengkap: String(sessionUser.namaLengkap || sessionUser.username),
      token: typeof sessionUser.token === 'string' ? sessionUser.token : '',
      lastActive: sessionUser.lastActive || new Date().toISOString()
    };
    const loginNowMs = Date.now();
    const loginExpiresAt = loginNowMs + PERSISTED_SESSION_TTL_MS;
    sessionMetaRef.current = {
      username: cleanUser.username.toLowerCase(),
      token: cleanUser.token || '',
      savedAt: loginNowMs,
      expiresAt: loginExpiresAt
    };
    safeSetLocalStorage(
      STORAGE_KEY_CURRENT_USER,
      serializePersistedSession(cleanUser, loginNowMs, { savedAt: loginNowMs, expiresAt: loginExpiresAt })
    );
    try { sessionStorage.removeItem(STORAGE_KEY_CURRENT_USER); } catch {}
    sessionEpochRef.current += 1;
    setOfflineContext({ username: cleanUser.username, periode: settings.periodeAktif });
    setCurrentUser(cleanUser);
    const onlineLoginTs = Boolean(cleanUser.token) ? new Date().toISOString() : undefined;
    setUsers(prev => {
      const exists = prev.some(u => u.username.toLowerCase() === cleanUser.username.toLowerCase());
      if (exists) {
        return prev.map(u =>
          u.username.toLowerCase() === cleanUser.username.toLowerCase()
            ? {
                ...u,
                id: cleanUser.id,
                role: cleanUser.role,
                namaLengkap: cleanUser.namaLengkap,
                passwordHash: passwordHash || u.passwordHash,
                lastActive: cleanUser.lastActive,
                lastOnlineLoginAt: onlineLoginTs || u.lastOnlineLoginAt
              }
            : u
        );
      }
      return [
        ...prev,
        {
          id: cleanUser.id,
          username: cleanUser.username,
          role: cleanUser.role,
          namaLengkap: cleanUser.namaLengkap,
          passwordHash: passwordHash || '',
          lastActive: cleanUser.lastActive,
          lastOnlineLoginAt: onlineLoginTs
        }
      ];
    });
    setActiveTab('dashboard');
    showToast(`Selamat datang, ${cleanUser.namaLengkap}!`, 'success', 'Login Berhasil');
  };
  return { handleLoginSuccess };
}
