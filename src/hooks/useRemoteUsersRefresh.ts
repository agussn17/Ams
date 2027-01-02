import { useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AppUser, AuthSessionUser } from '../types';
import {
  FETCH_TIMEOUT_MS,
  USERS_FETCH_COOLDOWN_MS,
  fetchJsonWithTimeout,
  isSameActiveAsyncSession,
  mergeRemoteUsersList
} from '../utils/appStateHelpers';
import { isValidGasWebAppUrl } from '../utils/formatters';

interface UseRemoteUsersRefreshOptions {
  activeTab: string;
  currentUser: AuthSessionUser | null;
  webAppUrl?: string;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
  sessionEpochRef: MutableRefObject<number>;
  lastUsersFetchAtRef: MutableRefObject<number>;
  setUsers: Dispatch<SetStateAction<AppUser[]>>;
}

export function useRemoteUsersRefresh({
  activeTab,
  currentUser,
  webAppUrl,
  currentUserRef,
  sessionEpochRef,
  lastUsersFetchAtRef,
  setUsers
}: UseRemoteUsersRefreshOptions) {
  useEffect(() => {
    if (activeTab !== 'setting') return;
    if (currentUser?.role !== 'admin' || !currentUser?.token || !webAppUrl) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (Date.now() - lastUsersFetchAtRef.current < USERS_FETCH_COOLDOWN_MS) return;

    const activeUrl = (webAppUrl || '').trim();
    if (!isValidGasWebAppUrl(activeUrl)) return;
    const activeToken = currentUser.token;
    const sessionEpochBefore = sessionEpochRef.current;
    const actionUsername = (currentUserRef.current?.username || '').trim().toLowerCase();
    fetchJsonWithTimeout<any>(
      activeUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getUsers', token: activeToken })
      },
      FETCH_TIMEOUT_MS.short,
      { requireOk: true }
    )
      .then(({ ok, data: d }) => {
        if (!ok) return;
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
        if (d && d.authRequired) {
          window.dispatchEvent(new Event('auth-expired'));
          return;
        }
        if (d && d.success && Array.isArray(d.users)) {
          lastUsersFetchAtRef.current = Date.now();
          setUsers(prev => mergeRemoteUsersList(prev, d.users));
        }
      })
      .catch(() => {});
  }, [currentUser?.role, currentUser?.token, webAppUrl, activeTab]);
}
