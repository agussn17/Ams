import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';
import { formatPeriode, formatTanggal, isRevisionLogMethod } from './formatters';

// Impor langsung dari root project AI Studio agar 100% sinkron
import SETUP_GS_RAW from '../../Setup.gs?raw';
import CODE_GS_RAW from '../../Code.gs?raw';
import API_GS_RAW from '../../Api.gs?raw';
import MIGRASI_GS_RAW from '../../Migrasi.gs?raw';

export const SETUP_GS_CODE = SETUP_GS_RAW;
export const CODE_GS_CODE = CODE_GS_RAW;
export const API_GS_CODE = API_GS_RAW;
export const MIGRASI_GS_CODE = MIGRASI_GS_RAW;

function escapeGsString(value: string): string {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function formatGsArray(rows: string[]): string {
  if (rows.length === 0) return '[]';
  return `[\n${rows.join(',\n')}\n  ]`;
}

export function generateSetupGsCode(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[]
): string {
  const cleanPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const customerRows = customers.map((c, idx) => {
    const rowNum = idx + 2;
    const cleanId = escapeGsString(c.id);
    const cleanName = escapeGsString(c.nama);
    return `    ["${cleanId}", "${cleanName}", ${c.meterAwal || 0}, ${c.tunggakan || 0}, '=IF(D${rowNum}<=0;"LUNAS";"BELUM LUNAS")']`;
  });

  const meterRows = customers.map((c, idx) => {
    const rowNum = idx + 2;
    const cleanId = escapeGsString(c.id);
    const m = meterRecords.find(item => item.id === c.id);
    const hasMeterInput = m && (m.isRecorded || (m.meterKini !== undefined && m.meterKini !== c.meterAwal));
    const meterKiniVal = hasMeterInput ? m!.meterKini : '""';
    return `    [
      "${cleanId}",
      "=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;2;FALSE); \\"\\")",
      "=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;3;FALSE); 0)",
      ${meterKiniVal},
      "=IF(D${rowNum}=\\"\\"; \\"\\"; MAX(0; D${rowNum}-C${rowNum}))",
      "=SETTING!$B$1",
      "=IF(E${rowNum}=\\"\\"; \\"\\"; E${rowNum}*F${rowNum})",
      "=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)",
      "=IF(G${rowNum}=\\"\\"; H${rowNum}; G${rowNum}+H${rowNum})",
      "",
      "${escapeGsString(m?.fotoUrl || '')}"
    ]`;
  });

  const validTransactions = transactions.filter(
    t => !t.isCancelled && !isRevisionLogMethod(t.metode) && t.jumlahBayar > 0
  );

  const transactionRows = validTransactions.map(
    t =>
      `    ["${escapeGsString(t.noTransaksi)}", "${escapeGsString(formatTanggal(t.tanggal) || t.tanggal)}", "${escapeGsString(t.idPelanggan)}", "${escapeGsString(t.namaPelanggan)}", ${t.jumlahBayar}, ${t.sisaTunggakan}, "${escapeGsString(t.metode || 'Tunai')}", "${escapeGsString(t.kasir || 'Admin Air')}"]`
  );

  const pembayaranRows = validTransactions.map(
    t =>
      `    ["${escapeGsString(t.noTransaksi)}", "${escapeGsString(formatTanggal(t.tanggal) || t.tanggal)}", "${escapeGsString(t.idPelanggan)}", "${escapeGsString(t.namaPelanggan)}", ${Number(t.totalTagihan) || Number(t.jumlahBayar) || 0}, ${t.jumlahBayar}, ${t.sisaTunggakan}, "${escapeGsString(t.statusPembayaran)}", "${escapeGsString(`${t.keterangan || 'Pembayaran Air'} (${t.kasir || 'Admin Air'})`)}"]`
  );

  const batasLonjakan =
    Number(settings.batasLonjakan) > 0 ? Math.round(Number(settings.batasLonjakan)) : 40;
  const batasSelisihRekonsiliasi =
    typeof settings.batasSelisihRekonsiliasi === 'number' &&
    Number.isFinite(settings.batasSelisihRekonsiliasi) &&
    settings.batasSelisihRekonsiliasi >= 0
      ? Math.round(settings.batasSelisihRekonsiliasi)
      : 50000;

  return SETUP_GS_RAW
    .replace(/\["Tarif Default",\s*\d+\]/, () => `["Tarif Default", ${Number(settings.tarifDefault) || 0}]`)
    .replace(/\["Nama Usaha",\s*"[^"]*"\]/, () => `["Nama Usaha", "${escapeGsString(settings.namaUsaha)}"]`)
    .replace(/\["Periode Aktif",\s*[^\]]+\]/, () => `["Periode Aktif", "${escapeGsString(cleanPeriode)}"]`)
    .replace(/\["Alamat Usaha",\s*"[^"]*"\]/, () => `["Alamat Usaha", "${escapeGsString(settings.alamatUsaha)}"]`)
    .replace(/\["Kontak \/ No WA",\s*"[^"]*"\]/, () => `["Kontak / No WA", "${escapeGsString(settings.kontakHp)}"]`)
    .replace(/\["Catatan Struk",\s*"[^"]*"\]/, () => `["Catatan Struk", "${escapeGsString(settings.catatanStruk)}"]`)
    .replace(/\["Rekening Kasir",\s*"[^"]*"\]/, () => `["Rekening Kasir", "${escapeGsString(settings.namaBankRek)}"]`)
    .replace(/\["Batas Lonjakan Pemakaian \(m³\)",\s*\d+\]/, () => `["Batas Lonjakan Pemakaian (m³)", ${batasLonjakan}]`)
    .replace(/\["Batas Selisih Rekonsiliasi",\s*\d+\]/, () => `["Batas Selisih Rekonsiliasi", ${batasSelisihRekonsiliasi}]`)
    .replace(/var customerData = \[[\s\S]*?\];/, () => `var customerData = ${formatGsArray(customerRows)};`)
    .replace(/var meterData = \[[\s\S]*?\];/, () => `var meterData = ${formatGsArray(meterRows)};`)
    .replace(/var sample = \[[\s\S]*?\];/, () => `var sample = ${formatGsArray(pembayaranRows)};`)
    .replace(/var txData = \[[\s\S]*?\];/, () => `var txData = ${formatGsArray(transactionRows)};`);
}
