/**
 * Payment input limits, normalization and validation.
 */
import { formatRupiah } from './formatters';

export const MAX_PAYMENT_INPUT = 999_999_999;

export function validatePaymentAmount(
  rawAmount: string | number,
  sisaBelumDibayar: number
): { ok: true; value: number } | { ok: false; message: string; title: string } {
  if (!Number.isFinite(sisaBelumDibayar) || sisaBelumDibayar <= 0) {
    return {
      ok: false,
      title: 'Tidak Ada Tagihan',
      message: 'Pelanggan ini tidak memiliki tagihan yang harus dibayar.'
    };
  }
  const value = typeof rawAmount === 'number'
    ? rawAmount
    : (String(rawAmount ?? '').trim() === '' ? NaN : Number(rawAmount));
  if (!Number.isFinite(value) || value <= 0) {
    return {
      ok: false,
      title: 'Nominal Pembayaran',
      message: 'Jumlah pembayaran harus lebih besar dari Rp 0!'
    };
  }
  if (value > MAX_PAYMENT_INPUT) {
    return {
      ok: false,
      title: 'Nominal Terlalu Besar',
      message: `Jumlah pembayaran maksimal ${formatRupiah(MAX_PAYMENT_INPUT)}.`
    };
  }
  return { ok: true, value };
}

export const normalizeKey = (value?: string) => String(value || '').trim().toUpperCase();
