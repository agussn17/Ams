import React, { useEffect, useRef, useState } from 'react';
import { Check, Contrast, Moon, Sun } from 'lucide-react';
import { Theme, useTheme } from '../context/ThemeContext';

const themeOptions: Array<{
  value: Theme;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Terang', Icon: Sun },
  { value: 'dark', label: 'Gelap', Icon: Moon },
  { value: 'system', label: 'Sistem', Icon: Contrast }
];

export const ThemeSwitcher: React.FC = () => {
  const { theme, setTheme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const CurrentIcon = themeOptions.find((option) => option.value === theme)?.Icon ?? Contrast;

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !popoverRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div ref={popoverRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className="w-9 h-9 rounded-full flex items-center justify-center bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition-colors cursor-pointer"
        aria-label={`Tema tampilan: ${themeOptions.find((option) => option.value === theme)?.label}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <CurrentIcon className="w-4 h-4" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          role="menu"
          aria-label="Pilih tema"
          className="absolute right-0 top-full mt-2 z-50 w-36 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-xl"
        >
          {themeOptions.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={theme === value}
              onClick={() => {
                setTheme(value);
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Icon className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <span className="flex-1">{label}</span>
              {theme === value && <Check className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
