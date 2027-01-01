import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  Code2,
  FileSpreadsheet,
  Globe,
  RefreshCw
} from 'lucide-react';
import type { GoogleSyncConfig } from '../../types';
import { isValidGasWebAppUrl } from '../../utils/formatters';

interface SettingsGoogleAppsScriptSectionProps {
  isVisibleOnMobile: boolean;
  syncConfig: GoogleSyncConfig;
  onUpdateSyncConfig: (config: GoogleSyncConfig) => void;
  onOpenSyncModal: () => void;
  onDownloadSheet?: () => void;
  onOpenAppsScriptHub?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
}

export const SettingsGoogleAppsScriptSection: React.FC<SettingsGoogleAppsScriptSectionProps> = ({
  isVisibleOnMobile,
  syncConfig,
  onUpdateSyncConfig,
  onOpenSyncModal,
  onDownloadSheet,
  onOpenAppsScriptHub,
  onShowToast
}) => {
  const [webAppUrlInput, setWebAppUrlInput] = useState(syncConfig.webAppUrl || '');
  const [isWebAppUrlEditable, setIsWebAppUrlEditable] = useState(false);
  const [isGasAccordionOpen, setIsGasAccordionOpen] = useState(false);
  const [isDeveloperAccordionOpen, setIsDeveloperAccordionOpen] = useState(false);

  useEffect(() => {
    setWebAppUrlInput(syncConfig.webAppUrl || '');
  }, [syncConfig.webAppUrl]);

  const handleSaveSync = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanedUrl = webAppUrlInput.trim();
    if (cleanedUrl && !isValidGasWebAppUrl(cleanedUrl)) {
      onShowToast?.(
        'URL Web App harus menggunakan https://script.google.com/.../exec yang valid.',
        'error',
        'URL Tidak Valid'
      );
      return;
    }

    onUpdateSyncConfig({
      ...syncConfig,
      webAppUrl: cleanedUrl,
      status: cleanedUrl ? 'connected' : 'disconnected'
    });
    setWebAppUrlInput(cleanedUrl);
    setIsWebAppUrlEditable(false);
    onShowToast?.('URL Google Apps Script berhasil disimpan.', 'success', 'Pengaturan Tersimpan');
  };

  return (
    <div className={`${isVisibleOnMobile ? '' : 'hidden'} md:block bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden`}>
      <button
        type="button"
        onClick={() => setIsGasAccordionOpen(prev => !prev)}
        aria-expanded={isGasAccordionOpen}
        className="w-full p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-sm text-white">
              Pengaturan Google Apps Script URL
            </h3>
            <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
              {syncConfig.webAppUrl
                ? 'URL Web App terpasang · Klik untuk ubah atau lihat alat spreadsheet'
                : 'Opsional · Klik untuk menghubungkan URL Web App Google Sheets'}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
            isGasAccordionOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isGasAccordionOpen && (
        <div className="px-5 pb-5 pt-2 border-t border-slate-800 space-y-4">
          <form onSubmit={handleSaveSync} className="space-y-3">
            <div>
              <div className="flex items-center justify-between gap-3 mb-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Google Apps Script Web App URL
                </label>
                <button
                  type="button"
                  onClick={() => setIsWebAppUrlEditable(editable => !editable)}
                  className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isWebAppUrlEditable ? 'Kunci URL' : 'Ubah URL'}
                </button>
              </div>
              <input
                type="url"
                placeholder="https://script.google.com/macros/s/.../exec"
                value={webAppUrlInput}
                onChange={event => setWebAppUrlInput(event.target.value)}
                readOnly={!isWebAppUrlEditable}
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none font-mono read-only:text-slate-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-colors cursor-pointer"
              >
                Simpan URL
              </button>
              <button
                type="button"
                onClick={onOpenSyncModal}
                className="bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Panel Sinkronisasi</span>
              </button>
            </div>
          </form>

          {(onDownloadSheet || onOpenAppsScriptHub) && (
            <div className="border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => setIsDeveloperAccordionOpen(open => !open)}
                aria-expanded={isDeveloperAccordionOpen}
                className="w-full flex items-center justify-between gap-3 text-left text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                <span>Alat Setup &amp; Developer</span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform ${
                    isDeveloperAccordionOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {isDeveloperAccordionOpen && (
                <div className="pt-3 flex flex-wrap items-center gap-2">
                  {onDownloadSheet && (
                    <button
                      type="button"
                      onClick={onDownloadSheet}
                      className="bg-slate-950 hover:bg-slate-800 border border-slate-800 text-emerald-400 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Unduh Template Sheet (.xlsx)</span>
                    </button>
                  )}
                  {onOpenAppsScriptHub && (
                    <button
                      type="button"
                      onClick={onOpenAppsScriptHub}
                      className="bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Lihat Kode Apps Script</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
