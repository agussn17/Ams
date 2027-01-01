import { KeyRound, LogOut, Pencil, Loader2, Trash2 } from 'lucide-react';
import type { AppUser, AuthSessionUser } from '../../types';

export interface SettingsUsersTableProps {
  users: AppUser[];
  currentUser?: AuthSessionUser | null;
  activityClock: number;
  deletingUserId: string | null;
  forcingLogoutId: string | null;
  onChangePassword?: () => void;
  onEditUser?: (user: AppUser) => void;
  onForceLogout?: (user: AppUser) => void;
  onDeleteUser?: (user: AppUser) => void;
}

export function SettingsUsersTable({
  users,
  currentUser,
  activityClock,
  deletingUserId,
  forcingLogoutId,
  onChangePassword,
  onEditUser,
  onForceLogout,
  onDeleteUser
}: SettingsUsersTableProps) {
  return (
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
              users.map((user) => {
                const isSelf = Boolean(
                  currentUser &&
                    (user.id === currentUser.id ||
                      user.username.toLowerCase() === currentUser.username.toLowerCase())
                );
                const isDeletingThis = deletingUserId === user.id;
                const lastActiveValue = String(user.lastActive || '').trim();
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
                  <tr key={user.id} className="hover:bg-slate-900/60">
                    <td className="py-2 px-3 font-mono font-semibold text-cyan-400 whitespace-nowrap sticky left-0 z-10 bg-slate-950">
                      {user.id}
                    </td>
                    <td className="py-2 px-3 font-mono text-white whitespace-nowrap">
                      {user.username}
                    </td>
                    <td className="py-2 px-3 text-slate-300">
                      {user.namaLengkap}
                    </td>
                    <td className="py-2 px-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                          user.role === 'admin'
                            ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                            : user.role === 'pencatat'
                            ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {user.role}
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
                        onChangePassword ? (
                          <button
                            type="button"
                            onClick={onChangePassword}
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
                          {onEditUser && (
                            <button
                              type="button"
                              onClick={() => onEditUser(user)}
                              disabled={isDeletingThis}
                              title={`Edit ${user.namaLengkap}`}
                              aria-label={`Edit ${user.username}`}
                              className="p-2 sm:p-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onForceLogout && (
                            <button
                              type="button"
                              disabled={forcingLogoutId === user.id || isDeletingThis}
                              onClick={() => onForceLogout(user)}
                              className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-amber-600/30 text-amber-400 border border-slate-700 hover:border-amber-500/40 disabled:opacity-50 transition-colors cursor-pointer"
                              title="Logout Paksa Perangkat Petugas"
                              aria-label={`Logout paksa ${user.username}`}
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteUser && (
                            <button
                              type="button"
                              onClick={() => onDeleteUser(user)}
                              disabled={isDeletingThis}
                              title={`Hapus ${user.namaLengkap}`}
                              aria-label={`Hapus ${user.username}`}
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
  );
}
