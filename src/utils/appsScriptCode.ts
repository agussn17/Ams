import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';
import { formatPeriode, formatTanggal, isRevisionLogMethod, resolveMeterTarif, sanitizeSpreadsheetFormulaValue } from './formatters';

// Dynamic loaders per file agar setiap skrip GAS terpisah menjadi chunk sendiri
export async function loadSetupGsCode(): Promise<string> {
  const mod = await import('../../Setup.gs?raw');
  return mod.default;
}

export async function loadCodeGsCode(): Promise<string> {
  const mod = await import('../../Code.gs?raw');
  return mod.default;
}

export async function loadApiGsCode(): Promise<string> {
  const mod = await import('../../Api.gs?raw');
  return mod.default;
}

export async function loadMigrasiGsCode(): Promise<string> {
  const mod = await import('../../Migrasi.gs?raw');
  return mod.default;
}

function escapeGsString(value: string): string {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function escapeSafeGsCell(value: string): string {
  return escapeGsString(sanitizeSpreadsheetFormulaValue(String(value ?? '')));
}

function formatGsArray(rows: string[]): string {
  if (rows.length === 0) return '[]';
  return `[\n${rows.join(',\n')}\n  ]`;
}

function replaceVarArrayAssignment(source: string, varName: string, replacementArray: string): string {
  const declPattern = new RegExp(`var\\s+${varName}\\s*=\\s*\\[`);
  const match = declPattern.exec(source);
  if (!match) return source;

  const openBracketIdx = match.index + match[0].length - 1;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let endIdx = -1;

  for (let i = openBracketIdx; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }

  if (endIdx === -1) return source;
  while (endIdx < source.length && source[endIdx] === ';') {
    endIdx++;
    break;
  }

  return `${source.slice(0, match.index)}var ${varName} = ${replacementArray};${source.slice(endIdx)}`;
}

export function generateSetupGsCode(
  setupRaw: string,
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[]
): string {
  const cleanPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const customerRows = customers.map((c, idx) => {
    const rowNum = idx + 2;
    const cleanId = escapeSafeGsCell(c.id);
    const cleanName = escapeSafeGsCell(c.nama);
    return `    ["${cleanId}", "${cleanName}", ${Number(c.meterAwal) || 0}, ${Number(c.tunggakan) || 0}, '=IF(D${rowNum}<=0;"LUNAS";"BELUM LUNAS")']`;
  });

  const meterRows = customers.map((c, idx) => {
    const rowNum = idx + 2;
    const cleanId = escapeSafeGsCell(c.id);
    const m = meterRecords.find(item => String(item.id || '').trim().toUpperCase() === String(c.id || '').trim().toUpperCase());
    const hasMeterInput = m && (m.isRecorded || (m.meterKini !== undefined && m.meterKini !== c.meterAwal));
    const meterKiniVal = hasMeterInput ? m!.meterKini : '""';
    const tarifVal = hasMeterInput ? resolveMeterTarif({ ...m, isRecorded: true }, settings.tarifDefault) : '"=SETTING!$B$1"';
    const tunggakanLaluVal = hasMeterInput
      ? (Number(m!.tunggakanLalu) || 0)
      : `"=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)"`;
    return `    [
      "${cleanId}",
      "=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;2;FALSE); \\"\\")",
      "=IFERROR(VLOOKUP(A${rowNum};'DATA PELANGGAN'!$A$2:$E;3;FALSE); 0)",
      ${meterKiniVal},
      "=IF(D${rowNum}=\\"\\"; \\"\\"; MAX(0; D${rowNum}-C${rowNum}))",
      ${tarifVal},
      "=IF(E${rowNum}=\\"\\"; \\"\\"; E${rowNum}*F${rowNum})",
      ${tunggakanLaluVal},
      "=IF(G${rowNum}=\\"\\"; H${rowNum}; G${rowNum}+H${rowNum})",
      "",
      "${escapeSafeGsCell(m?.fotoUrl || '')}"
    ]`;
  });

  const exportTransactions = transactions.filter(t => !isRevisionLogMethod(t.metode));

  const transactionRows = exportTransactions.map(t => {
    const formattedDate = formatTanggal(t.tanggal) || t.tanggal;
    const metodeCol = t.isCancelled ? 'DIBATALKAN' : (t.metode || 'Tunai');
    const catatan = t.isCancelled
      ? `Dibatalkan: ${t.cancelReason || t.keterangan || ''}`
      : (t.keterangan || '');
    return `    ["${escapeSafeGsCell(t.noTransaksi)}", "${escapeSafeGsCell(formattedDate)}", "${escapeSafeGsCell(t.idPelanggan)}", "${escapeSafeGsCell(t.namaPelanggan)}", ${Number(t.jumlahBayar) || 0}, ${Number(t.sisaTunggakan) || 0}, "${escapeSafeGsCell(metodeCol)}", "${escapeSafeGsCell(t.kasir || 'Admin Air')}", "${escapeSafeGsCell(formattedDate)}", "", "${escapeSafeGsCell(catatan)}", ""]`;
  });

  const pembayaranRows = exportTransactions.map(t => {
    const statusCol = t.isCancelled
      ? 'DIBATALKAN'
      : (t.metode === 'PENYESUAIAN' ? 'PENYESUAIAN' : t.statusPembayaran);
    const ketCol = t.isCancelled
      ? `Dibatalkan: ${t.cancelReason || t.keterangan || ''}`
      : `${t.keterangan || 'Pembayaran Air'} (${t.kasir || 'Admin Air'})`;
    return `    ["${escapeSafeGsCell(t.noTransaksi)}", "${escapeSafeGsCell(formatTanggal(t.tanggal) || t.tanggal)}", "${escapeSafeGsCell(t.idPelanggan)}", "${escapeSafeGsCell(t.namaPelanggan)}", ${Number(t.totalTagihan) || Number(t.jumlahBayar) || 0}, ${Number(t.jumlahBayar) || 0}, ${Number(t.sisaTunggakan) || 0}, "${escapeSafeGsCell(statusCol)}", "${escapeSafeGsCell(ketCol)}"]`;
  });

  const batasLonjakan =
    Number(settings.batasLonjakan) > 0 ? Math.round(Number(settings.batasLonjakan)) : 40;
  const batasSelisihRekonsiliasi =
    typeof settings.batasSelisihRekonsiliasi === 'number' &&
    Number.isFinite(settings.batasSelisihRekonsiliasi) &&
    settings.batasSelisihRekonsiliasi >= 0
      ? Math.round(settings.batasSelisihRekonsiliasi)
      : 50000;

  let code = setupRaw
    .replace(/\["Tarif Default",\s*\d+\]/, () => `["Tarif Default", ${Number(settings.tarifDefault) || 0}]`)
    .replace(/\["Nama Usaha",\s*"[^"]*"\]/, () => `["Nama Usaha", "${escapeGsString(settings.namaUsaha)}"]`)
    .replace(/\["Periode Aktif",\s*[^\]]+\]/, () => `["Periode Aktif", "${escapeGsString(cleanPeriode)}"]`)
    .replace(/\["Alamat Usaha",\s*"[^"]*"\]/, () => `["Alamat Usaha", "${escapeGsString(settings.alamatUsaha)}"]`)
    .replace(/\["Kontak \/ No WA",\s*"[^"]*"\]/, () => `["Kontak / No WA", "${escapeGsString(settings.kontakHp)}"]`)
    .replace(/\["Catatan Struk",\s*"[^"]*"\]/, () => `["Catatan Struk", "${escapeGsString(settings.catatanStruk)}"]`)
    .replace(/\["Rekening Kasir",\s*"[^"]*"\]/, () => `["Rekening Kasir", "${escapeGsString(settings.namaBankRek)}"]`)
    .replace(/\["Batas Lonjakan Pemakaian \(m³\)",\s*\d+\]/, () => `["Batas Lonjakan Pemakaian (m³)", ${batasLonjakan}]`)
    .replace(/\["Batas Selisih Rekonsiliasi",\s*\d+\]/, () => `["Batas Selisih Rekonsiliasi", ${batasSelisihRekonsiliasi}]`);

  code = replaceVarArrayAssignment(code, 'customerData', formatGsArray(customerRows));
  code = replaceVarArrayAssignment(code, 'meterData', formatGsArray(meterRows));
  code = replaceVarArrayAssignment(code, 'sample', formatGsArray(pembayaranRows));
  code = replaceVarArrayAssignment(code, 'txData', formatGsArray(transactionRows));
  return code;
}
