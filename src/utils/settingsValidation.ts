/**
 * Settings input limits and pure validation.
 * Kept separate from presentation so validation can be tested and reused independently.
 */
export const MAX_IMPORT_JSON_BYTES = 5_000_000;
export const MAX_TARIF_AIR = 100_000_000;
export const MAX_BATAS_LONJAKAN = 999_999;
export const MAX_BATAS_SELISIH_REKONSILIASI = 999_999_999;

export function validateSystemSettingsInput(params: {
  tarifInput: string;
  batasLonjakanInput: string;
  batasSelisihInput: string;
  kontakHp: string;
  reason: string;
}):
  | {
      ok: true;
      tarifDefault: number;
      batasLonjakan: number;
      batasSelisihRekonsiliasi: number;
      kontakHp: string;
      reason: string;
    }
  | { ok: false; message: string } {
  const cleanReason = String(params.reason ?? '').trim();
  if (cleanReason.length < 5) {
    return { ok: false, message: 'Alasan perubahan pengaturan wajib diisi minimal 5 karakter.' };
  }
  const rawTarif = String(params.tarifInput ?? '').trim();
  const parsedTarif = rawTarif === '' ? NaN : Number(rawTarif);
  if (!Number.isFinite(parsedTarif) || parsedTarif <= 0 || parsedTarif > MAX_TARIF_AIR) {
    return { ok: false, message: `Tarif air harus berupa angka antara Rp 1 dan Rp ${MAX_TARIF_AIR.toLocaleString('id-ID')}.` };
  }
  const cleanKontak = String(params.kontakHp ?? '').trim();
  if (cleanKontak) {
    const digitsOnly = cleanKontak.replace(/\D/g, '');
    const validChars = /^[+\d\s\-()]+$/.test(cleanKontak);
    if (!validChars || digitsOnly.length < 8 || digitsOnly.length > 15) {
      return {
        ok: false,
        message: 'Format No. WhatsApp Admin tidak valid. Gunakan 8–15 digit angka (boleh diawali + atau dipisah spasi/tanda hubung).'
      };
    }
  }
  const rawLonjakan = String(params.batasLonjakanInput ?? '').trim();
  const parsedLonjakan = rawLonjakan === '' ? 40 : Number(rawLonjakan);
  if (!Number.isFinite(parsedLonjakan) || parsedLonjakan < 1 || parsedLonjakan > MAX_BATAS_LONJAKAN) {
    return {
      ok: false,
      message: `Batas lonjakan pemakaian harus antara 1 dan ${MAX_BATAS_LONJAKAN.toLocaleString('id-ID')} m³.`
    };
  }
  const rawSelisih = String(params.batasSelisihInput ?? '').trim();
  const parsedSelisih = rawSelisih === '' ? 50000 : Number(rawSelisih);
  if (!Number.isFinite(parsedSelisih) || parsedSelisih < 0 || parsedSelisih > MAX_BATAS_SELISIH_REKONSILIASI) {
    return {
      ok: false,
      message: `Batas selisih rekonsiliasi harus antara Rp 0 dan Rp ${MAX_BATAS_SELISIH_REKONSILIASI.toLocaleString('id-ID')}.`
    };
  }
  return {
    ok: true,
    tarifDefault: Math.round(parsedTarif),
    batasLonjakan: Math.round(parsedLonjakan),
    batasSelisihRekonsiliasi: Math.round(parsedSelisih),
    kontakHp: cleanKontak,
    reason: cleanReason
  };
}
