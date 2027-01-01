import React, { useState } from 'react';
import type { AuthSessionUser } from '../types';
import { MIN_PASSWORD_LENGTH, validateNewPassword } from '../utils/auth';
import { useModalDialog } from './useModalDialog';

interface UseSettingsPasswordChangeOptions {
  currentUser?: AuthSessionUser | null;
  onChangeOwnPassword?: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ success: boolean; message: string }>;
  onShowToast?: (
    message: string,
    type?: 'success' | 'error' | 'warning' | 'info',
    title?: string
  ) => void;
}

export function useSettingsPasswordChange({
  currentUser,
  onChangeOwnPassword,
  onShowToast
}: UseSettingsPasswordChangeOptions) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setError(null);
    setIsOpen(true);
  };

  const close = () => {
    if (isChanging) return;
    setIsOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
  };

  const dialogRef = useModalDialog(isOpen, close, isChanging);

  const handleSubmit: React.FormEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    if (!onChangeOwnPassword) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Semua kolom password wajib diisi.');
      return;
    }

    const passwordCheck = validateNewPassword(newPassword, currentUser?.username);
    if (!passwordCheck.ok) {
      setError(passwordCheck.message);
      return;
    }
    if (newPassword === currentPassword) {
      setError('Password baru harus berbeda dari password saat ini.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi password baru tidak cocok.');
      return;
    }

    setIsChanging(true);
    setError(null);
    const result = await onChangeOwnPassword(currentPassword, newPassword);
    setIsChanging(false);

    if (result.success) {
      setIsOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onShowToast?.(result.message || 'Password berhasil diperbarui.', 'success', 'Password Diperbarui');
    } else {
      setError(result.message);
    }
  };

  return {
    isOpen,
    isChanging,
    error,
    showPasswords,
    currentPassword,
    newPassword,
    confirmPassword,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    dialogRef,
    open,
    close,
    handleSubmit,
    setCurrentPassword: (value: string) => {
      setCurrentPassword(value);
      if (error) setError(null);
    },
    setNewPassword: (value: string) => {
      setNewPassword(value);
      if (error) setError(null);
    },
    setConfirmPassword: (value: string) => {
      setConfirmPassword(value);
      if (error) setError(null);
    },
    setShowPasswords,
    clearError: () => setError(null)
  };
}
