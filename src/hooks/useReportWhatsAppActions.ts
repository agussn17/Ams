import { useMemo, useState } from 'react';
import { Customer } from '../types';
import { generateGroupSummaryWhatsApp, safeOpenWhatsApp, copyTextToClipboard } from '../utils/formatters';
import { resolveReportRecordRemainingBalance } from '../utils/reportCalculations';

interface UseReportWhatsAppActionsParams {
  isAdmin: boolean;
  isActivePeriod: boolean;
  activeCustomers: Customer[];
  activeMeterMap: Map<string, any>;
  displayPeriode: string;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
}

export const useReportWhatsAppActions = ({
  isAdmin,
  isActivePeriod,
  activeCustomers,
  activeMeterMap,
  displayPeriode,
  onShowToast
}: UseReportWhatsAppActionsParams) => {
  const [isCopiedGroup, setIsCopiedGroup] = useState(false);

  const summaryCustomersForWA = useMemo(() => {
    if (!isActivePeriod) return activeCustomers;
    return activeCustomers.map(customer => {
      const meter = activeMeterMap.get(String(customer.id || '').trim().toUpperCase());
      const effectiveTunggakan = meter
        ? resolveReportRecordRemainingBalance(meter, customer, true)
        : Math.max(0, Number(customer.tunggakan) || 0);
      return { ...customer, tunggakan: effectiveTunggakan };
    });
  }, [activeCustomers, activeMeterMap, isActivePeriod]);

  const createGroupMessage = () => generateGroupSummaryWhatsApp(
    summaryCustomersForWA.map(customer => ({
      nama: customer.nama,
      totalTagihan: customer.tunggakan,
      sisaTagihan: customer.tunggakan
    })),
    displayPeriode
  );

  const handleCopyGroupWhatsApp = async () => {
    if (!isAdmin) return;
    const copied = await copyTextToClipboard(createGroupMessage());
    if (copied) {
      setIsCopiedGroup(true);
      setTimeout(() => setIsCopiedGroup(false), 2500);
    } else {
      onShowToast?.('Gagal menyalin ringkasan ke clipboard.', 'error', 'Gagal Menyalin');
    }
  };

  const handleShareGroupWhatsApp = () => {
    if (!isAdmin) return;
    safeOpenWhatsApp(createGroupMessage());
  };

  return { isCopiedGroup, handleCopyGroupWhatsApp, handleShareGroupWhatsApp };
};
