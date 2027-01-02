import React, { useEffect, useState } from 'react';
import type { SystemSettings } from '../types';
import { formatPeriode } from '../utils/formatters';
import { validateSystemSettingsInput } from '../utils/settingsValidation';

type SettingsBusinessTextField = Pick<
  SystemSettings,
  'namaUsaha' | 'alamatUsaha' | 'kontakHp' | 'namaBankRek' | 'catatanStruk'
> extends infer T ? keyof T : never;

interface UseSettingsBusinessFormOptions {
  settings: SystemSettings;
  activePeriod: string;
  onUpdateSettings: (newSettings: SystemSettings, reason: string) => void;
  onShowToast?: (
    message: string,
    type?: 'success' | 'error' | 'warning' | 'info',
    title?: string
  ) => void;
}

export function useSettingsBusinessForm({
  settings,
  activePeriod,
  onUpdateSettings,
  onShowToast
}: UseSettingsBusinessFormOptions) {
  const [formSettings, setFormSettings] = useState<SystemSettings>({
    ...settings,
    periodeAktif: activePeriod
  });
  const [tarifInput, setTarifInput] = useState<string>(String(settings.tarifDefault ?? 0));
  const [surgeLimitInput, setSurgeLimitInput] = useState<string>(String(settings.batasLonjakan ?? 40));
  const [reconciliationLimitInput, setReconciliationLimitInput] = useState<string>(
    String(settings.batasSelisihRekonsiliasi ?? 50000)
  );
  const [changeReason, setChangeReasonState] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    setFormSettings({
      ...settings,
      periodeAktif: formatPeriode(settings.periodeAktif) || settings.periodeAktif
    });
    setTarifInput(String(settings.tarifDefault ?? 0));
    setSurgeLimitInput(String(settings.batasLonjakan ?? 40));
    setReconciliationLimitInput(String(settings.batasSelisihRekonsiliasi ?? 50000));
  }, [settings]);

  const onFormFieldChange = (field: SettingsBusinessTextField, value: string) => {
    setFormSettings({ ...formSettings, [field]: value });
  };

  const setChangeReason = (value: string) => {
    setChangeReasonState(value);
    if (settingsError) setSettingsError('');
  };

  const handleSave: React.FormEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    const validation = validateSystemSettingsInput({
      tarifInput,
      batasLonjakanInput: surgeLimitInput,
      batasSelisihInput: reconciliationLimitInput,
      kontakHp: formSettings.kontakHp || '',
      reason: changeReason
    });
    if (!validation.ok) {
      setSettingsError(validation.message);
      return;
    }

    setSettingsError('');
    onUpdateSettings(
      {
        ...formSettings,
        kontakHp: validation.kontakHp,
        periodeAktif: activePeriod,
        tarifDefault: validation.tarifDefault,
        batasLonjakan: validation.batasLonjakan,
        batasSelisihRekonsiliasi: validation.batasSelisihRekonsiliasi
      },
      validation.reason
    );
    setChangeReasonState('');
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
    onShowToast?.('Pengaturan sistem berhasil disimpan.', 'success', 'Tersimpan');
  };

  return {
    formSettings,
    onFormFieldChange,
    tariffInput: tarifInput,
    setTariffInput: setTarifInput,
    surgeLimitInput,
    setSurgeLimitInput,
    reconciliationLimitInput,
    setReconciliationLimitInput,
    changeReason,
    setChangeReason,
    settingsError,
    savedSuccess,
    handleSave
  };
}
