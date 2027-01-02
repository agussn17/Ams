/**
 * Meter reading limits and pure input normalization/validation helpers.
 */
import { formatNumber } from './formatters';

export const MAX_METER_READING = 9_999_999;

export function validateMeterReadingInput(
  rawMeterKini: string,
  meterLalu: number
): { ok: true; value: number } | { ok: false; message: string } {
  const safeLalu = Number.isFinite(meterLalu) && meterLalu >= 0 ? meterLalu : 0;
  const trimmed = String(rawMeterKini ?? '').trim();
  if (!trimmed) {
    return { ok: false, message: 'Angka Meter Kini wajib diisi.' };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > MAX_METER_READING) {
    return {
      ok: false,
      message: `Angka Meter Kini harus berupa angka antara 0 dan ${formatNumber(MAX_METER_READING)}.`
    };
  }
  if (value < safeLalu) {
    return {
      ok: false,
      message: `Meter Kini (${value}) tidak boleh lebih kecil dari Meter Lalu (${safeLalu})!`
    };
  }
  return { ok: true, value };
}

export const normalizeCustomerId = (id?: string) => String(id || '').trim().toUpperCase();
