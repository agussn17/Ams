/**
 * AMS — appSession.ts
 * Application state helpers grouped by responsibility.
 */
import type { AuthSessionUser } from '../types';
import { normalizeUserRole } from './auth';

export const PERSISTED_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const USERS_FETCH_COOLDOWN_MS = 60_000;

interface PersistedSessionEnvelope {
  version: 1;
  savedAt: number;
  expiresAt: number;
  user: AuthSessionUser;
}

export interface PersistedSessionBounds {
  savedAt?: number;
  expiresAt?: number;
}

export interface ParsedPersistedSession {
  user: AuthSessionUser;
  expired: boolean;
  savedAt?: number;
  expiresAt?: number;
}

export function serializePersistedSession(
  user: AuthSessionUser,
  nowMs = Date.now(),
  existingBounds?: PersistedSessionBounds
): string {
  const existingExpiresAt = Number(existingBounds?.expiresAt);
  const existingSavedAt = Number(existingBounds?.savedAt);
  const hasPreservedExpiry = Number.isFinite(existingExpiresAt);
  const expiresAt = hasPreservedExpiry ? existingExpiresAt : nowMs + PERSISTED_SESSION_TTL_MS;
  const savedAt = hasPreservedExpiry
    ? (Number.isFinite(existingSavedAt) ? existingSavedAt : expiresAt - PERSISTED_SESSION_TTL_MS)
    : nowMs;
  const envelope: PersistedSessionEnvelope = {
    version: 1,
    savedAt,
    expiresAt,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      namaLengkap: user.namaLengkap,
      token: user.token || ''
    }
  };
  return JSON.stringify(envelope);
}

export function parsePersistedSession(
  raw: string | null,
  nowMs = Date.now()
): ParsedPersistedSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version === 1 && parsed.user && typeof parsed.user === 'object') {
      const expiresAt = Number(parsed.expiresAt);
      const savedAt = Number(parsed.savedAt);
      const hasValidSavedAt = Number.isFinite(savedAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
        return {
          user: {
            id: String(parsed.user.id || 'U001'),
            username: String(parsed.user.username || ''),
            role: normalizeUserRole(parsed.user.role),
            namaLengkap: String(parsed.user.namaLengkap || parsed.user.username || ''),
            token: typeof parsed.user.token === 'string' ? parsed.user.token : ''
          },
          expired: true,
          ...(hasValidSavedAt ? { savedAt } : {}),
          ...(Number.isFinite(expiresAt) ? { expiresAt } : {})
        };
      }
      if (!parsed.user.username) return null;
      return {
        user: {
          id: String(parsed.user.id || 'U001'),
          username: String(parsed.user.username),
          role: normalizeUserRole(parsed.user.role),
          namaLengkap: String(parsed.user.namaLengkap || parsed.user.username),
          token: typeof parsed.user.token === 'string' ? parsed.user.token : ''
        },
        expired: false,
        savedAt: hasValidSavedAt ? savedAt : expiresAt - PERSISTED_SESSION_TTL_MS,
        expiresAt
      };
    }
    if (!parsed.username) return null;
    return {
      user: {
        id: String(parsed.id || 'U001'),
        username: String(parsed.username),
        role: normalizeUserRole(parsed.role),
        namaLengkap: String(parsed.namaLengkap || parsed.username),
        token: typeof parsed.token === 'string' ? parsed.token : ''
      },
      expired: false
    };
  } catch {
    return null;
  }
}

export function persistSessionEnvelopeForUser(
  existingRaw: string | null,
  user: AuthSessionUser,
  nowMs = Date.now(),
  fallbackBounds?: PersistedSessionBounds
): { serialized: string; savedAt: number; expiresAt: number; expired: boolean } {
  const existing = parsePersistedSession(existingRaw, nowMs);
  const targetUser = user.username.trim().toLowerCase();
  const targetToken = user.token || '';
  const matchesExisting = Boolean(
    existing &&
    existing.user.username.trim().toLowerCase() === targetUser &&
    (existing.user.token || '') === targetToken
  );
  if (matchesExisting && existing?.expired) {
    const expiredAt = Number.isFinite(Number(existing.expiresAt)) ? Number(existing.expiresAt) : nowMs;
    const savedAt = Number.isFinite(Number(existing.savedAt))
      ? Number(existing.savedAt)
      : expiredAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: '',
      savedAt,
      expiresAt: expiredAt,
      expired: true
    };
  }
  if (matchesExisting && existing && !existing.expired && Number.isFinite(Number(existing.expiresAt))) {
    const expiresAt = Number(existing.expiresAt);
    const savedAt = Number.isFinite(Number(existing.savedAt))
      ? Number(existing.savedAt)
      : expiresAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: serializePersistedSession(user, nowMs, { savedAt, expiresAt }),
      savedAt,
      expiresAt,
      expired: false
    };
  }
  const fallbackExpiresAt = Number(fallbackBounds?.expiresAt);
  if (Number.isFinite(fallbackExpiresAt)) {
    if (fallbackExpiresAt <= nowMs) {
      const savedAt = Number.isFinite(Number(fallbackBounds?.savedAt))
        ? Number(fallbackBounds?.savedAt)
        : fallbackExpiresAt - PERSISTED_SESSION_TTL_MS;
      return {
        serialized: '',
        savedAt,
        expiresAt: fallbackExpiresAt,
        expired: true
      };
    }
    const savedAt = Number.isFinite(Number(fallbackBounds?.savedAt))
      ? Number(fallbackBounds?.savedAt)
      : fallbackExpiresAt - PERSISTED_SESSION_TTL_MS;
    return {
      serialized: serializePersistedSession(user, nowMs, { savedAt, expiresAt: fallbackExpiresAt }),
      savedAt,
      expiresAt: fallbackExpiresAt,
      expired: false
    };
  }
  const expiresAt = nowMs + PERSISTED_SESSION_TTL_MS;
  return {
    serialized: serializePersistedSession(user, nowMs),
    savedAt: nowMs,
    expiresAt,
    expired: false
  };
}

export function isSameActiveAsyncSession(
  sessionEpochBefore: number,
  actionUsername: string,
  currentSessionEpoch: number,
  currentUsername?: string | null
): boolean {
  const normalizedAction = String(actionUsername || '').trim().toLowerCase();
  const normalizedCurrent = String(currentUsername || '').trim().toLowerCase();
  return Boolean(
    normalizedAction &&
    currentSessionEpoch === sessionEpochBefore &&
    normalizedCurrent === normalizedAction
  );
}
