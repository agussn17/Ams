/**
 * Customer meter opening balance and arrears validation.
 */
export const MAX_CUSTOMER_METER_AWAL = 9_999_999;

export function validateCustomerFormInput(
  rawMeterAwal: string,
  rawTunggakan: string
): { valid: boolean; meterAwal: number; tunggakan: number; message?: string } {
  const cleanMeter = String(rawMeterAwal ?? '').trim();
  const cleanTunggakan = String(rawTunggakan ?? '').trim();
  const meterAwal = cleanMeter === '' ? 0 : Number(cleanMeter);
  if (!Number.isFinite(meterAwal) || meterAwal < 0) {
    return { valid: false, meterAwal: NaN, tunggakan: NaN, message: 'Meter awal harus berupa angka nol atau lebih.' };
  }
  if (meterAwal > MAX_CUSTOMER_METER_AWAL) {
    return { valid: false, meterAwal: NaN, tunggakan: NaN, message: 'Meter awal melebihi batas maksimum (9.999.999 m³).' };
  }
  const tunggakanRaw = cleanTunggakan === '' ? 0 : Number(cleanTunggakan);
  if (!Number.isFinite(tunggakanRaw) || tunggakanRaw < 0) {
    return { valid: false, meterAwal: NaN, tunggakan: NaN, message: 'Tunggakan harus berupa angka nol atau lebih.' };
  }
  const tunggakan = Math.round(tunggakanRaw);
  if (!Number.isSafeInteger(tunggakan)) {
    return { valid: false, meterAwal: NaN, tunggakan: NaN, message: 'Nominal tunggakan terlalu besar atau tidak valid.' };
  }
  return { valid: true, meterAwal, tunggakan };
}
