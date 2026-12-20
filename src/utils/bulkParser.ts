import { Customer } from '../types';

export interface BulkParseError {
  line: number;
  raw: string;
  message: string;
}

export interface BulkParseResult {
  parsed: Customer[];
  errors: BulkParseError[];
}

export function getNextCustomerId(customers: Customer[], offset = 0): string {
  const existingNums = customers
    .map(c => {
      const match = c.id.match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    })
    .filter(n => !isNaN(n));
  const maxNum = existingNums.length > 0 ? Math.max(...existingNums) : 0;
  return `A${String(maxNum + 1 + offset).padStart(3, '0')}`;
}

/**
 * Mengurai angka format Indonesia (mis. "1.500.000", "Rp 50.000", "Rp 50.000,-", "125,5")
 * maupun desimal standar ("125.5") secara akurat tanpa mengubah ribuan menjadi desimal.
 */
export function parseIndonesianNumber(raw: string, isCurrency: boolean): number | null {
  let cleaned = String(raw ?? '').trim();
  if (!cleaned) return null;

  // Hapus awalan/akhiran mata uang, satuan meter, dan tanda ",-"
  cleaned = cleaned
    .replace(/^(?:rp\.?|idr)\s*/i, '')
    .replace(/\s*(?:m³|m3)\s*$/i, '')
    .replace(/,-\s*$/, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  const isNegative = cleaned.startsWith('-');
  if (isNegative) cleaned = cleaned.slice(1);
  if (!cleaned || !/^[0-9.,]+$/.test(cleaned)) return null;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Format Indonesia: 1.500.000,50
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Format US: 1,500,000.50
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      // Pemisah ribuan Indonesia: 1.500, 50.000, 1.500.000
      normalized = cleaned.replace(/\./g, '');
    } else if (/^\d+\.\d+$/.test(cleaned)) {
      // Desimal titik tunggal (mis. 125.5 m³)
      normalized = cleaned;
    } else {
      return null;
    }
  } else if (hasComma) {
    if (isCurrency && /^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      // Pemisah ribuan koma pada nominal Rupiah (mis. 50,000)
      normalized = cleaned.replace(/,/g, '');
    } else if (/^\d+,\d+$/.test(cleaned)) {
      // Desimal koma Indonesia (mis. 125,5 atau 50000,00)
      normalized = cleaned.replace(',', '.');
    } else {
      return null;
    }
  } else if (!/^\d+$/.test(cleaned)) {
    return null;
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return isNegative ? -num : num;
}

/**
 * Mengurai teks tempel massal pelanggan (Tab, |, ;, koma, atau spasi ganda)
 * dengan deteksi header, validasi ID duplikat, dan dukungan mode replaceAll.
 */
export function parseBulkCustomersText(
  text: string,
  customers: Customer[],
  isReplaceMode = false
): BulkParseResult {
  const rawLines = text.split(/\r?\n/);
  const parsed: Customer[] = [];
  const errors: BulkParseError[] = [];
  const existingIds = new Set(customers.map(c => c.id.trim().toUpperCase()));
  const seenIds = new Set<string>();
  let autoIdCounter = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const lineNumber = i + 1;
    const line = rawLines[i].trim();
    if (!line) continue;

    const lowerLine = line.toLowerCase();
    if (
      /\bnama\b/.test(lowerLine) &&
      (/\bmeter\b/.test(lowerLine) || /\btunggakan\b/.test(lowerLine) || /\bid\b/.test(lowerLine))
    ) {
      continue;
    }

    let parts: string[] = [];
    if (line.includes('\t')) {
      parts = line.split('\t');
    } else if (line.includes('|')) {
      parts = line.split('|');
    } else if (line.includes(';')) {
      parts = line.split(';');
    } else if (line.includes(',')) {
      parts = line.split(',');
    } else {
      parts = line.split(/\s{2,}/);
    }

    parts = parts.map(p => p.trim());

    if (parts.length < 2) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: 'Format kolom tidak lengkap (minimal Nama dan Meter Awal, pisahkan dengan |, ;, koma, atau Tab).'
      });
      continue;
    }

    let id = '';
    let nama = '';
    let rawMeter = '';
    let rawTunggakan = '';

    const firstLooksLikeId =
      /^[A-Za-z0-9_-]{1,10}$/.test(parts[0]) &&
      parts.length >= 3 &&
      parseIndonesianNumber(parts[1], false) === null;

    if (firstLooksLikeId) {
      id = parts[0].toUpperCase();
      nama = parts[1];
      rawMeter = parts[2] ?? '';
      rawTunggakan = parts[3] ?? '';
    } else {
      id = isReplaceMode
        ? `A${String(autoIdCounter + 1).padStart(3, '0')}`
        : getNextCustomerId(customers, autoIdCounter);
      autoIdCounter++;
      nama = parts[0];
      rawMeter = parts[1] ?? '';
      rawTunggakan = parts[2] ?? '';
    }

    if (!nama) {
      errors.push({ line: lineNumber, raw: line, message: 'Nama pelanggan tidak boleh kosong.' });
      continue;
    }

    if (seenIds.has(id)) {
      errors.push({ line: lineNumber, raw: line, message: `ID "${id}" duplikat di dalam daftar.` });
      continue;
    }

    if (!isReplaceMode && existingIds.has(id)) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: `ID "${id}" sudah terdaftar. Ubah ID atau centang opsi "Gantikan seluruh data".`
      });
      continue;
    }

    const parsedMeter = parseIndonesianNumber(rawMeter, false);
    if (parsedMeter === null) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: `Angka meter awal "${rawMeter || '(kosong)'}" tidak valid.`
      });
      continue;
    }
    if (parsedMeter < 0) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: `Angka meter awal "${rawMeter}" tidak boleh negatif.`
      });
      continue;
    }

    let tunggakan = 0;
    const trimmedTunggakan = rawTunggakan.trim();
    const isEmptyDash = trimmedTunggakan === '' || trimmedTunggakan === '-' || /^rp\.?\s*-$/i.test(trimmedTunggakan);
    if (!isEmptyDash) {
      const parsedTunggakan = parseIndonesianNumber(trimmedTunggakan, true);
      if (parsedTunggakan === null) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: `Nominal tunggakan "${trimmedTunggakan}" tidak valid.`
        });
        continue;
      }
      if (parsedTunggakan < 0) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: `Nominal tunggakan "${trimmedTunggakan}" tidak boleh negatif.`
        });
        continue;
      }
      tunggakan = Math.round(parsedTunggakan);
    }

    seenIds.add(id);
    parsed.push({
      id,
      nama,
      meterAwal: parsedMeter,
      tunggakan,
      status: tunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'
    });
  }

  return { parsed, errors };
}
