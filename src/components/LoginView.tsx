import React, { useState } from 'react';
import {
  Droplet,
  User,
  Lock,
  Eye,
  EyeOff,
  LogIn,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Globe,
  UserPlus,
  Download,
  CheckCircle2,
  Smartphone,
  ExternalLink
} from 'lucide-react';
import { AppUser, AuthSessionUser } from '../types';
import {
  MIN_PASSWORD_LENGTH,
  hashPasswordLocal,
  normalizeUserRole,
  stripUserSecrets,
  validateNewPassword,
  verifyLocalUserPassword
} from '../utils/auth';
import { isValidGasWebAppUrl } from '../utils/formatters';
import { ThemeSwitcher } from './ThemeSwitcher';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface LoginViewProps {
  webAppUrl?: string;
  localUsers: AppUser[];
  onLoginSuccess: (user: AuthSessionUser, passwordHash?: string) => void;
  onSaveWebAppUrl?: (url: string) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  webAppUrl,
  localUsers,
  onLoginSuccess,
  onSaveWebAppUrl
}) => {
  const normalizedUrl = (webAppUrl || '').trim();
  const hasValidRemote = isValidGasWebAppUrl(normalizedUrl);
  const needsFirstRunSetup = !hasValidRemote && localUsers.length === 0;
  const { canInstall, isInstalled, promptInstall } = usePwaInstall();

  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isInAppBrowser = /WhatsApp|FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(userAgent);
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (typeof navigator !== 'undefined' &&
      /Macintosh/i.test(userAgent) &&
      navigator.maxTouchPoints > 1);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [namaLengkap, setNamaLengkap] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showRemoteConnect, setShowRemoteConnect] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState(normalizedUrl);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [connectionTestResult, setConnectionTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showManualInstallGuide, setShowManualInstallGuide] = useState(false);

  const authenticateLocally = async (
    cleanUser: string,
    rawPass: string,
    enforceOnlineGrace: boolean
  ): Promise<AuthSessionUser | null> => {
    const target = localUsers.find(
      (u) => u.username.trim().toLowerCase() === cleanUser.toLowerCase()
    );
    if (!target) return null;
    if (enforceOnlineGrace) {
      const lastOnlineRaw = typeof target.lastOnlineLoginAt === 'string' ? target.lastOnlineLoginAt.trim() : '';
      const lastOnlineTime = lastOnlineRaw ? new Date(lastOnlineRaw).getTime() : NaN;
      const maxGraceMs = 7 * 24 * 60 * 60 * 1000;
      if (!Number.isFinite(lastOnlineTime) || Date.now() - lastOnlineTime > maxGraceMs) {
        return null;
      }
    }
    const isMatch = await verifyLocalUserPassword(rawPass, target);
    if (!isMatch) return null;
    return stripUserSecrets(target);
  };

  const handleTestRemoteUrl = async () => {
    const cleaned = remoteUrlInput.trim();
    if (!isValidGasWebAppUrl(cleaned)) {
      setConnectionTestResult({
        ok: false,
        message: 'Format URL tidak valid. Gunakan URL Web App https://script.google.com/.../exec.'
      });
      return;
    }
    setErrorMessage('');
    setConnectionTestResult(null);
    setIsTestingConnection(true);
    try {
      const sep = cleaned.includes('?') ? '&' : '?';
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
      let res: Response;
      try {
        res = await fetch(`${cleaned}${sep}action=ping&_t=${Date.now()}`, {
          method: 'GET',
          signal: controller.signal
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data && data.status === 'success') {
        const versionText = data.apiVersion ? ` (API v${data.apiVersion})` : '';
        setConnectionTestResult({
          ok: true,
          message: `Koneksi berhasil${versionText}. Server siap dihubungkan.`
        });
      } else {
        setConnectionTestResult({
          ok: false,
          message: 'Server merespons tetapi bukan endpoint API BANYU yang valid.'
        });
      }
    } catch {
      setConnectionTestResult({
        ok: false,
        message:
          'Gagal terhubung. Pastikan URL berakhiran /exec, koneksi internet aktif, dan akses Web App disetel ke "Anyone".'
      });
    } finally {
      setIsTestingConnection(false);
    }
  };

  const handleSaveRemoteUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = remoteUrlInput.trim();
    if (!isValidGasWebAppUrl(cleaned)) {
      setErrorMessage('Masukkan URL Web App Google Apps Script yang valid (https://script.google.com/.../exec).');
      return;
    }
    setErrorMessage('');
    setConnectionTestResult(null);
    onSaveWebAppUrl?.(cleaned);
    setShowRemoteConnect(false);
  };

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = namaLengkap.trim();
    const cleanUser = username.trim();

    if (!cleanName || !cleanUser || !password) {
      setErrorMessage('Nama lengkap, username, dan password wajib diisi.');
      return;
    }
    if (cleanUser.length < 3 || /\s/.test(cleanUser)) {
      setErrorMessage('Username minimal 3 karakter dan tidak boleh mengandung spasi.');
      return;
    }
    const pwCheck = validateNewPassword(password, cleanUser);
    if (!pwCheck.ok) {
      setErrorMessage(pwCheck.message);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Konfirmasi password tidak cocok.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const passwordHash = await hashPasswordLocal(password);
      onLoginSuccess(
        {
          id: 'U001',
          username: cleanUser,
          role: 'admin',
          namaLengkap: cleanName,
          token: '',
          lastActive: new Date().toISOString()
        },
        passwordHash
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setErrorMessage('Username dan password wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');

    if (hasValidRemote) {
      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
        let res: Response;
        try {
          res = await fetch(normalizedUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'login',
              username: cleanUser,
              password
            }),
            signal: controller.signal
          });
        } finally {
          window.clearTimeout(timeoutId);
        }

        const data = await res.json();
        if (data && data.success && data.user) {
          const passwordHash = await hashPasswordLocal(password);
          onLoginSuccess(
            {
              id: String(data.user.id || 'U001'),
              username: String(data.user.username || cleanUser),
              role: normalizeUserRole(data.user.role),
              namaLengkap: String(data.user.namaLengkap || data.user.username || cleanUser),
              token: typeof data.token === 'string' ? data.token : '',
              lastActive: typeof data.user.lastActive === 'string' ? data.user.lastActive : ''
            },
            passwordHash
          );
          setIsSubmitting(false);
          return;
        }

        setErrorMessage((data && data.message) || 'Username atau password salah.');
        setIsSubmitting(false);
        return;
      } catch {
        const localMatch = await authenticateLocally(cleanUser, password, true);
        if (localMatch) {
          onLoginSuccess(localMatch);
          setIsSubmitting(false);
          return;
        }
        setErrorMessage('Gagal terhubung ke server. Username atau password salah, atau masa login offline 7 hari telah habis — silakan login online.');
        setIsSubmitting(false);
        return;
      }
    }

    const localMatch = await authenticateLocally(cleanUser, password, false);
    if (localMatch) {
      onLoginSuccess(localMatch);
    } else {
      setErrorMessage('Username atau password salah.');
    }
    setIsSubmitting(false);
  };

  return (
    <main className="relative min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="absolute top-4 right-4 z-50">
        <ThemeSwitcher />
      </div>
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-cyan-600/20 border border-cyan-500/30 flex items-center justify-center mx-auto text-cyan-400">
            <Droplet className="w-6 h-6 fill-cyan-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              BANYU
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Air Management System
            </p>
            {needsFirstRunSetup && !showRemoteConnect && (
              <p className="text-xs text-slate-400 mt-2">
                Hubungkan ke server Google Apps Script atau buat akun Admin lokal untuk memulai.
              </p>
            )}
          </div>
        </div>

        {!isInstalled && isInAppBrowser && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-2">
            <ExternalLink className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <span>
              Anda membuka lewat browser dalam aplikasi. Untuk memasang BANYU ke layar utama, buka link ini di{' '}
              <strong>Chrome</strong> atau <strong>Safari</strong>.
            </span>
          </div>
        )}

        {needsFirstRunSetup && showRemoteConnect && onSaveWebAppUrl ? (
          <form onSubmit={handleSaveRemoteUrl} className="space-y-4">
            {errorMessage && (
              <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {connectionTestResult && (
              <div
                role="status"
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  connectionTestResult.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {connectionTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                )}
                <span>{connectionTestResult.message}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="login-webapp-url"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                URL Web App Google Apps Script
              </label>
              <div className="relative">
                <Globe className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-webapp-url"
                  type="url"
                  autoFocus
                  value={remoteUrlInput}
                  onChange={(e) => {
                    setRemoteUrlInput(e.target.value);
                    if (errorMessage) setErrorMessage('');
                    if (connectionTestResult) setConnectionTestResult(null);
                  }}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 outline-none transition-colors"
                  required
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => {
                  void handleTestRemoteUrl();
                }}
                disabled={isTestingConnection || !remoteUrlInput.trim()}
                className="sm:flex-1 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-800/60 disabled:text-slate-500 text-slate-200 border border-slate-700 font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
              >
                {isTestingConnection ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Menguji...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Tes Koneksi</span>
                  </>
                )}
              </button>

              <button
                type="submit"
                className="sm:flex-1 bg-cyan-700 hover:bg-cyan-600 text-white font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-sm cursor-pointer shadow-lg shadow-cyan-700/20"
              >
                <Globe className="w-4 h-4" />
                <span>Hubungkan</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setErrorMessage('');
                setConnectionTestResult(null);
                setShowRemoteConnect(false);
              }}
              className="w-full text-xs text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer py-1"
            >
              Kembali ke pembuatan akun Admin lokal
            </button>
          </form>
        ) : needsFirstRunSetup ? (
          <form onSubmit={handleFirstRunSetup} className="space-y-4">
            {onSaveWebAppUrl && (
              <div className="p-3.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-2.5">
                <p className="text-xs text-cyan-200 leading-relaxed">
                  <strong>Petugas atau pengguna server yang sudah aktif?</strong> Hubungkan langsung ke Google Apps Script tanpa membuat akun lokal.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage('');
                    setConnectionTestResult(null);
                    setShowRemoteConnect(true);
                  }}
                  className="w-full bg-cyan-700 hover:bg-cyan-600 text-white font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
                >
                  <Globe className="w-4 h-4" />
                  <span>Hubungkan ke Server Google Apps Script</span>
                </button>
              </div>
            )}

            {errorMessage && (
              <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-slate-800" />
              <span className="shrink mx-3 text-[11px] font-medium text-slate-400">
                Atau Mode Lokal Baru
              </span>
              <div className="flex-grow border-t border-slate-800" />
            </div>

            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-slate-300 text-xs flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 text-cyan-400 mt-0.5" />
              <span>Password akun lokal disimpan sebagai hash PBKDF2-SHA256.</span>
            </div>

            <div>
              <label htmlFor="setup-nama" className="block text-xs font-medium text-slate-300 mb-1.5">
                Nama Lengkap
              </label>
              <input
                id="setup-nama"
                type="text"
                autoFocus
                value={namaLengkap}
                onChange={(e) => {
                  setNamaLengkap(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="Contoh: Admin Pengelola"
                className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors"
                required
              />
            </div>

            <div>
              <label htmlFor="setup-username" className="block text-xs font-medium text-slate-300 mb-1.5">
                Username Admin
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="setup-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Minimal 3 karakter, tanpa spasi"
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="setup-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="setup-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  minLength={MIN_PASSWORD_LENGTH}
                  placeholder={`Minimal ${MIN_PASSWORD_LENGTH} karakter, beda dari username`}
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-12 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-0 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="setup-confirm-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                Konfirmasi Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="setup-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Ulangi password Anda"
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-slate-800 hover:bg-slate-700 disabled:bg-slate-800/60 disabled:text-slate-500 text-white border border-slate-700 font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-sm cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Menyiapkan Akun...</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>Buat Akun Admin Lokal &amp; Masuk</span>
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMessage && (
              <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Masukkan username Anda"
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 transition-colors"
                  required
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Masukkan password Anda"
                  className="w-full min-h-12 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-12 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 transition-colors"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-0 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 text-white font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-sm cursor-pointer shadow-lg shadow-cyan-600/20"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Memverifikasi...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Masuk ke Sistem</span>
                </>
              )}
            </button>
          </form>
        )}

        {!isInstalled && (
          <div className="pt-4 border-t border-slate-800 space-y-2.5">
            {canInstall ? (
              <button
                type="button"
                onClick={() => {
                  void promptInstall();
                }}
                className="w-full bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 font-semibold py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Install Aplikasi BANYU</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShowManualInstallGuide((prev) => !prev)}
                  className="w-full bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700 font-medium py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>
                    {showManualInstallGuide ? 'Tutup Panduan Pasang' : 'Cara Pasang ke Layar Utama'}
                  </span>
                </button>
                {showManualInstallGuide && (
                  <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300 space-y-1.5 leading-relaxed">
                    {isIosDevice ? (
                      <p>
                        <strong>iPhone / iPad (Safari):</strong> ketuk tombol <strong>Bagikan</strong> lalu pilih <strong>Tambah ke Layar Utama</strong>.
                      </p>
                    ) : (
                      <>
                        <p>
                          <strong>Android (Chrome):</strong> ketuk menu <strong>&#8942;</strong> di kanan atas, lalu pilih <strong>Install aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.
                        </p>
                        <p className="text-slate-400">
                          <strong>iPhone / iPad (Safari):</strong> ketuk <strong>Bagikan</strong> &rarr; <strong>Tambah ke Layar Utama</strong>.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
};
