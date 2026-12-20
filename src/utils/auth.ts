import { AppUser, UserRole } from '../types';

export const MIN_PASSWORD_LENGTH = 8;

export function validateNewPassword(
  password: string,
  username?: string
): { ok: boolean; message: string } {
  const pass = String(password || '');
  const cleanUser = String(username || '').trim().toLowerCase();
  if (pass.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, message: `Password minimal ${MIN_PASSWORD_LENGTH} karakter.` };
  }
  if (cleanUser && pass.trim().toLowerCase() === cleanUser) {
    return { ok: false, message: 'Password tidak boleh sama dengan username.' };
  }
  return { ok: true, message: '' };
}

export async function hashPasswordSha256(plainText: string): Promise<string> {
  const normalized = String(plainText);
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    const bytes = Array.from(new Uint8Array(digest));
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `sha256:${hex}`;
  }
  // Fallback deterministic SHA-256 hex only when Web Crypto is unavailable in insecure test contexts
  return `sha256:${sha256Fallback(normalized)}`;
}

export async function verifyLocalUserPassword(plainText: string, user: AppUser): Promise<boolean> {
  const stored = typeof user.passwordHash === 'string' ? user.passwordHash.trim() : '';
  if (!stored || !plainText) return false;
  const computed = (await hashPasswordSha256(plainText)).toLowerCase();
  if (stored.toLowerCase().startsWith('sha256:')) {
    return computed === stored.toLowerCase();
  }
  if (/^[0-9a-f]{64}$/i.test(stored)) {
    return computed === `sha256:${stored.toLowerCase()}`;
  }
  return plainText === stored;
}

export function normalizeUserRole(role: unknown): UserRole {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'admin') return 'admin';
  if (normalized === 'pencatat') return 'pencatat';
  return 'petugas';
}

export function stripUserSecrets(user: AppUser): Omit<AppUser, 'passwordHash'> {
  const { passwordHash: _ignored, ...safeUser } = user;
  return safeUser;
}

// Pure JS SHA-256 fallback (only used if crypto.subtle is unavailable)
function sha256Fallback(str: string): string {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';

  const words: number[] = [];
  const utf8Bytes = new TextEncoder().encode(str);
  const bitLength = utf8Bytes.length * 8;

  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;

  const isComposite: Record<number, boolean> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = true;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  const paddedBytes = Array.from(utf8Bytes);
  paddedBytes.push(0x80);
  while (paddedBytes.length % 64 !== 56) paddedBytes.push(0x00);
  for (let i = 0; i < paddedBytes.length; i++) {
    words[i >> 2] |= paddedBytes[i] << (((3 - i) % 4) * 8);
  }
  words.push(Math.floor(bitLength / maxWord) | 0);
  words.push(bitLength | 0);

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);

    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];

      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);

      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));

      hash.unshift((temp1 + temp2) | 0);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }

    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}
