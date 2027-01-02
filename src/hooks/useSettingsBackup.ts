import React, { useMemo, useState } from 'react';
import type {
  ArchivedPeriodReport,
  Customer,
  MeterRecord,
  PaymentTransaction
} from '../types';
import { filterTransactionsByPeriod } from '../utils/periodReports';
import { MAX_IMPORT_JSON_BYTES } from '../utils/settingsValidation';

interface UseSettingsBackupOptions {
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  periodReports: ArchivedPeriodReport[];
  activePeriod: string;
  onExportJson: (includeSyncUrl?: boolean) => void;
  onImportJson: (jsonString: string) => void;
  onShowToast?: (
    message: string,
    type?: 'success' | 'error' | 'warning' | 'info',
    title?: string
  ) => void;
}

export function useSettingsBackup({
  customers,
  meterRecords,
  transactions,
  periodReports,
  activePeriod,
  onExportJson,
  onImportJson,
  onShowToast
}: UseSettingsBackupOptions) {
  const [includeSyncUrl, setIncludeSyncUrl] = useState(false);

  const totalCash = useMemo(
    () => filterTransactionsByPeriod(transactions, activePeriod)
      .filter(transaction => !transaction.isCancelled)
      .reduce((sum, transaction) => sum + (transaction.jumlahBayar || 0), 0),
    [transactions, activePeriod]
  );
  const recordedMeterCount = useMemo(
    () => meterRecords.filter(record => record.isRecorded || record.meterKini > record.meterLalu).length,
    [meterRecords]
  );

  const handleFileChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_JSON_BYTES) {
      onShowToast?.(
        `Ukuran file JSON melebihi batas aman (${Math.round(MAX_IMPORT_JSON_BYTES / 1_000_000)} MB).`,
        'error',
        'File Terlalu Besar'
      );
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (loadEvent) => {
      const content = loadEvent.target?.result as string;
      if (content) {
        onImportJson(content);
      } else {
        onShowToast?.('File JSON kosong atau tidak dapat dibaca.', 'error', 'Gagal Membaca File');
      }
    };
    reader.onerror = () => {
      onShowToast?.('Terjadi kesalahan saat membaca file JSON.', 'error', 'Gagal Membaca File');
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleExportJson = () => onExportJson(includeSyncUrl);

  return {
    customerCount: customers.length,
    recordedMeterCount,
    totalCash,
    archiveCount: periodReports.length,
    includeSyncUrl,
    setIncludeSyncUrl,
    handleExportJson,
    handleFileChange
  };
}
