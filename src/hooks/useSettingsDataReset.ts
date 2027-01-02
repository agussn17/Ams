import React, { useState } from 'react';
import { useModalDialog } from './useModalDialog';

export type ResetDefaultHandler = (
  adminPassword: string
) => Promise<{ success: boolean; message: string }>;

export function useSettingsDataReset(onResetDefault?: ResetDefaultHandler) {
  const [isOpen, setIsOpen] = useState(false);
  const [confirmText, setConfirmTextState] = useState('');
  const [adminPassword, setAdminPasswordState] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setConfirmTextState('');
    setAdminPasswordState('');
    setShowPassword(false);
    setError(null);
    setIsResetting(false);
    setIsOpen(true);
  };

  const close = () => {
    if (isResetting) return;
    setIsOpen(false);
    setConfirmTextState('');
    setAdminPasswordState('');
    setShowPassword(false);
    setError(null);
  };

  const dialogRef = useModalDialog(isOpen, close, isResetting);

  const handleSubmit: React.FormEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    if (
      confirmText !== 'RESET' ||
      adminPassword.length === 0 ||
      isResetting ||
      !onResetDefault
    ) {
      return;
    }

    setError(null);
    setIsResetting(true);
    try {
      const result = await onResetDefault(adminPassword);
      if (result.success) {
        setIsOpen(false);
        setConfirmTextState('');
        setAdminPasswordState('');
        setShowPassword(false);
        setError(null);
      } else {
        setError(result.message || 'Verifikasi gagal: Password Admin salah atau akses ditolak.');
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Gagal menjalankan reset data.';
      setError(message || 'Gagal menjalankan reset data.');
    } finally {
      setIsResetting(false);
    }
  };

  return {
    isOpen,
    confirmText,
    adminPassword,
    showPassword,
    isResetting,
    error,
    dialogRef,
    open,
    close,
    handleSubmit,
    setConfirmText: (value: string) => {
      setConfirmTextState(value);
      if (error) setError(null);
    },
    setAdminPassword: (value: string) => {
      setAdminPasswordState(value);
      if (error) setError(null);
    },
    setShowPassword,
    clearError: () => setError(null)
  };
}
