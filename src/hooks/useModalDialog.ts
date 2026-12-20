import { useEffect, useRef } from 'react';

/**
 * Menangani penutupan modal via tombol Escape dan mengembalikan fokus
 * ke elemen sebelumnya saat modal ditutup.
 */
export function useModalDialog(
  isOpen: boolean,
  onClose: () => void,
  disabled = false
) {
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

    const previouslyFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disabledRef.current) {
        event.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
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
}
