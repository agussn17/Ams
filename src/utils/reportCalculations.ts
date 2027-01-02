/**
 * Pure report balance calculations.
 */
import type { Customer, MeterRecord } from '../types';

export function resolveReportRecordRemainingBalance(
  m: MeterRecord,
  cust: Customer | undefined,
  isActivePeriod: boolean
): number {
  if (isActivePeriod) {
    if (cust && cust.tunggakan !== undefined && cust.tunggakan !== null && Number.isFinite(Number(cust.tunggakan))) {
      return Math.max(0, Number(cust.tunggakan) || 0);
    }
    if (m.sisaTagihan !== undefined && m.sisaTagihan !== null && Number.isFinite(Number(m.sisaTagihan))) {
      return Math.max(0, Number(m.sisaTagihan) || 0);
    }
    return Math.max(0, Number(m.totalTagihan) || 0);
  }
  // Arsip periode lampau: pertahankan prioritas data arsip periode tersebut
  return cust
    ? Math.max(0, Number(cust.tunggakan) || 0)
    : Math.max(0, Number(m.sisaTagihan ?? m.totalTagihan ?? 0) || 0);
}
