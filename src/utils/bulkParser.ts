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

function splitCsvLineRespectingQuotes(line: string): string[] | null {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (inQuotes) return null;
  result.push(current);
  return result;
}

function isHeaderLine(line: string): boolean {
  const lowerLine = line.toLowerCase();
  return (
    /\bnama\b/.test(lowerLine) &&
    (/\bmeter\b/.test(lowerLine) || /\btunggakan\b/.test(lowerLine) || /\bid\b/.test(lowerLine))
  );
}

function splitBulkLine(line: string): { parts: string[] | null; usedComma: boolean; unclosedQuote?: boolean } {
  if (line.includes('\t')) {
    return { parts: line.split('\t').map(p => p.trim()), usedComma: false };
  }
  if (line.includes('|')) {
    return { parts: line.split('|').map(p => p.trim()), usedComma: false };
  }
  if (line.includes(';')) {
    return { parts: line.split(';').map(p => p.trim()), usedComma: false };
  }
  if (line.includes(',')) {
    const csvParts = splitCsvLineRespectingQuotes(line);
    if (csvParts === null) {
      return { parts: null, usedComma: true, unclosedQuote: true };
    }
    return { parts: csvParts.map(p => p.trim()), usedComma: true };
  }
  return { parts: line.split(/\s{2,}/).map(p => p.trim()), usedComma: false };
}

function looksLikeExplicitCustomerId(parts: string[]): boolean {
  return (
    /^[A-Za-z0-9_-]{1,10}$/.test(parts[0]) &&
    parts.length >= 3 &&
    parseIndonesianNumber(parts[1], false) === null
  );
}

/**
 * Mengurai teks tempel massal pelanggan (Tab, |, ;, koma, atau spasi ganda)
 * dengan deteksi header, penolakan format koma ambigu/kolom berlebih, reservasi ID eksplisit batch,
 * validasi ID duplikat, dan dukungan mode replaceAll.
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
  const reservedIds = new Set<string>(isReplaceMode ? [] : Array.from(existingIds));

  // Pass 1 (BULK-002): pada mode tambah (!isReplaceMode), reservasi semua ID eksplisit di dalam batch
  // agar ID otomatis tidak bertabrakan dengan baris eksplisit mana pun (termasuk baris yang muncul lebih akhir).
  // Pada mode replaceAll, alokasi mengikuti urutan baris agar duplikat eksplisit terhadap baris sebelumnya tetap terdeteksi.
  if (!isReplaceMode) {
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i].trim();
      if (!line || isHeaderLine(line)) continue;
      const split = splitBulkLine(line);
      if (!split.parts || split.parts.length < 2) continue;
      if (looksLikeExplicitCustomerId(split.parts)) {
        reservedIds.add(split.parts[0].toUpperCase());
      }
    }
  }

  let autoIdCounter = 0;
  const allocateAutoId = (): string => {
    let candidate = '';
    do {
      candidate = isReplaceMode
        ? `A${String(autoIdCounter + 1).padStart(3, '0')}`
        : getNextCustomerId(customers, autoIdCounter);
      autoIdCounter++;
    } while (reservedIds.has(candidate.toUpperCase()) || seenIds.has(candidate.toUpperCase()));
    reservedIds.add(candidate.toUpperCase());
    return candidate;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const lineNumber = i + 1;
    const line = rawLines[i].trim();
    if (!line) continue;

    if (isHeaderLine(line)) {
      continue;
    }

    const split = splitBulkLine(line);
    if (split.unclosedQuote || !split.parts) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: 'Tanda kutip CSV tidak tertutup. Periksa kembali format baris atau gunakan pemisah Tab, |, atau ;.'
      });
      continue;
    }

    const parts = split.parts;

    if (parts.length < 2) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: 'Format kolom tidak lengkap (minimal Nama dan Meter Awal, pisahkan dengan Tab, |, ;, atau koma).'
      });
      continue;
    }

    let id = '';
    let nama = '';
    let rawMeter = '';
    let rawTunggakan = '';

    const firstLooksLikeId = looksLikeExplicitCustomerId(parts);
    const maxExpectedParts = firstLooksLikeId ? 4 : 3;

    // BULK-001: jangan membuang kolom ekstra secara diam-diam (sering terjadi akibat desimal koma pada baris CSV tanpa tanda kutip).
    if (parts.length > maxExpectedParts) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: split.usedComma
          ? 'Format koma ambigu atau memiliki kolom berlebih (mis. angka desimal koma). Gunakan Tab, |, atau ; sebagai pemisah kolom, atau apit angka berkoma dengan tanda kutip.'
          : `Jumlah kolom berlebih (${parts.length} kolom, maksimal ${maxExpectedParts} kolom).`
      });
      continue;
    }

    if (firstLooksLikeId) {
      id = parts[0].toUpperCase();
      nama = parts[1];
      rawMeter = parts[2] ?? '';
      rawTunggakan = parts[3] ?? '';
    } else {
      id = allocateAutoId();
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
    if (parsedMeter > 9_999_999) {
      errors.push({
        line: lineNumber,
        raw: line,
        message: `Angka meter awal "${rawMeter}" melebihi batas maksimum (9.999.999).`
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
