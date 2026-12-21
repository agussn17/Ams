import { useEffect, useRef } from 'react';

const activeModalStack: symbol[] = [];
let originalBodyOverflow: string | null = null;

/**
 * Menangani penutupan modal teratas via tombol Escape, mengunci scroll body
 * selama ada modal aktif, dan mengembalikan fokus ke elemen sebelumnya saat ditutup.
 */
export function useModalDialog(
  isOpen: boolean,
  onClose: () => void,
  disabled = false
) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    if (!isOpen) return;

    const modalId = Symbol('modal');
    activeModalStack.push(modalId);

    if (activeModalStack.length === 1 && typeof document !== 'undefined' && document.body) {
      originalBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    const previouslyFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || disabledRef.current) return;
      if (activeModalStack[activeModalStack.length - 1] !== modalId) return;
      event.stopPropagation();
      onCloseRef.current();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = activeModalStack.indexOf(modalId);
      if (idx !== -1) {
        activeModalStack.splice(idx, 1);
      }
      if (activeModalStack.length === 0 && typeof document !== 'undefined' && document.body) {
        document.body.style.overflow = originalBodyOverflow ?? '';
        originalBodyOverflow = null;
      }
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        try {
          if (previouslyFocused.isConnected) {
            previouslyFocused.focus();
          }
        } catch {
          // Abaikan jika elemen sudah dilepas atau tidak dapat difokus
        }
      }
    };
  }, [isOpen]);

  return dialogRef;
}
