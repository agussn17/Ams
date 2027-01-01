const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  januari: 0, jan: 0, january: 0,
  februari: 1, feb: 1, february: 1,
  maret: 2, mar: 2, march: 2,
  april: 3, apr: 3,
  mei: 4, may: 4,
  juni: 5, jun: 5, june: 5,
  juli: 6, jul: 6, july: 6,
  agustus: 7, agu: 7, ags: 7, aug: 7, august: 7,
  september: 8, sep: 8, sept: 8,
  oktober: 9, okt: 9, oct: 9, october: 9,
  november: 10, nov: 10, nopember: 10,
  desember: 11, des: 11, dec: 11, december: 11
};

function formatDateInJakarta(date: Date): string {
  const formatted = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  }).format(date);
  return formatted ? formatted.charAt(0).toUpperCase() + formatted.slice(1) : '';
}

export function formatPeriode(value?: unknown): string {
  if (value === null || value === undefined) return '';

  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : formatDateInJakarta(value);
  }

  const raw = String(value).trim();
  if (!raw) return '';

  // 1. Direct "YYYY-MM" or "YYYY/MM" or "YYYY-MM-DD" without time component
  const ymdOnly = raw.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (ymdOnly) {
    const year = parseInt(ymdOnly[1], 10);
    const month = parseInt(ymdOnly[2], 10);
    if (year >= 1900 && month >= 1 && month <= 12) {
      return `${INDONESIAN_MONTHS[month - 1]} ${year}`;
    }
  }

  // 2. ISO datetime or full Date string (e.g. "2026-11-30T17:00:00.000Z", "Tue Dec 01 2026 ...")
  const looksLikeTimestamp =
    /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(raw) ||
    /\b(GMT|UTC)\b/i.test(raw) ||
    /^\w{3}\s+\w{3}\s+\d{1,2}\s+\d{4}/.test(raw);

  if (looksLikeTimestamp) {
    const parsed = new Date(raw);
    if (!isNaN(parsed.getTime())) {
      return formatDateInJakarta(parsed);
    }
  }

  // 3. Already formatted "Month YYYY" (normalize Indonesian month capitalization if matched)
  const monthYearMatch = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (monthYearMatch) {
    const idx = MONTH_NAME_TO_INDEX[monthYearMatch[1].toLowerCase()];
    if (idx !== undefined) {
      return `${INDONESIAN_MONTHS[idx]} ${monthYearMatch[2]}`;
    }
  }

  return raw;
}

const SHORT_MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, agustus: 8, agu: 8, ags: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, oktober: 10, okt: 10,
  nov: 11, november: 11, nopember: 11,
  dec: 12, december: 12, desember: 12, des: 12
};

function formatDateTimeInJakarta(date: Date): string {
  if (isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta'
  }).formatToParts(date);

  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(p => p.type === type)?.value || '';

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  let hour = getPart('hour');
  if (hour === '24') hour = '00';
  const minute = getPart('minute');
  const second = getPart('second');

  if (!year || !month || !day) return '';
  return `${year}-${month}-${day} ${hour || '00'}:${minute || '00'}:${second || '00'}`;
}

const pad2 = (n: number | string): string => String(n).padStart(2, '0');

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function formatTanggal(value?: unknown): string {
  if (value === null || value === undefined) return '';

  if (value instanceof Date) {
    return formatDateTimeInJakarta(value);
  }

  if (typeof value === 'number' && !isNaN(value) && value > 20000 && value < 100000) {
    // Handle Google Sheets / Excel serial date number if passed directly
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    return formatDateTimeInJakarta(new Date(utcMs));
  }

  const raw = String(value).trim();
  if (!raw || raw === '-') return raw;

  // 1. "YYYY-MM-DD" or "YYYY/MM/DD" with optional "HH:mm[:ss]" (without T/timezone)
  const ymdMatch = raw.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10);
    const day = parseInt(ymdMatch[3], 10);
    if (!isValidCalendarDate(year, month, day)) return '';
    const hh = ymdMatch[4] !== undefined ? pad2(parseInt(ymdMatch[4], 10)) : '00';
    const mm = ymdMatch[5] !== undefined ? pad2(parseInt(ymdMatch[5], 10)) : '00';
    const ss = ymdMatch[6] !== undefined ? pad2(parseInt(ymdMatch[6], 10)) : '00';
    return `${year}-${pad2(month)}-${pad2(day)} ${hh}:${mm}:${ss}`;
  }

  // 2. "DD/MM/YYYY" or "DD-MM-YYYY" with optional "HH:mm[:ss]"
  const dmyMatch = raw.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    if (!isValidCalendarDate(year, month, day)) return '';
    const hh = dmyMatch[4] !== undefined ? pad2(parseInt(dmyMatch[4], 10)) : '00';
    const mm = dmyMatch[5] !== undefined ? pad2(parseInt(dmyMatch[5], 10)) : '00';
    const ss = dmyMatch[6] !== undefined ? pad2(parseInt(dmyMatch[6], 10)) : '00';
    return `${year}-${pad2(month)}-${pad2(day)} ${hh}:${mm}:${ss}`;
  }

  // 3. Long JS Date string e.g. "Thu Dec 10 2026 21:26:39 GMT+0700 (Waktu Indonesia Barat)"
  // Strip localized parenthetical timezone label first so JS Date parsing never chokes on it
  const stripped = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const hasExplicitTz = /(?:GMT|UTC|[+-]\d{2}:?\d{2}|Z)\b/i.test(stripped);

  const isoPrefixMatch = stripped.match(/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}/);
  if (isoPrefixMatch) {
    const y = parseInt(isoPrefixMatch[1], 10);
    const m = parseInt(isoPrefixMatch[2], 10);
    const d = parseInt(isoPrefixMatch[3], 10);
    if (!isValidCalendarDate(y, m, d)) return '';
  }

  if (isoPrefixMatch || hasExplicitTz) {
    const parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      return formatDateTimeInJakarta(parsed);
    }
  }

  // 4. Fallback regex for JS-style date without timezone or with unparsed GMT offset
  const jsLongMatch = stripped.match(
    /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (jsLongMatch) {
    const monthNum = SHORT_MONTH_MAP[jsLongMatch[1].toLowerCase()];
    const dayNum = parseInt(jsLongMatch[2], 10);
    const yearNum = parseInt(jsLongMatch[3], 10);
    if (monthNum) {
      if (!isValidCalendarDate(yearNum, monthNum, dayNum)) return '';
      if (hasExplicitTz) {
        const parsedAlt = new Date(stripped);
        if (!isNaN(parsedAlt.getTime())) {
          return formatDateTimeInJakarta(parsedAlt);
        }
      }
      const hh = jsLongMatch[4] !== undefined ? pad2(parseInt(jsLongMatch[4], 10)) : '00';
      const mm = jsLongMatch[5] !== undefined ? pad2(parseInt(jsLongMatch[5], 10)) : '00';
      const ss = jsLongMatch[6] !== undefined ? pad2(parseInt(jsLongMatch[6], 10)) : '00';
      return `${yearNum}-${pad2(monthNum)}-${pad2(dayNum)} ${hh}:${mm}:${ss}`;
    }
  }

  // 5. Generic Date parse fallback
  const fallbackParsed = new Date(raw);
  if (!isNaN(fallbackParsed.getTime())) {
    return formatDateTimeInJakarta(fallbackParsed);
  }

  return raw;
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(amount || 0);
}

export function formatNumber(num: number): string {
  return new Intl.NumberFormat('id-ID').format(num || 0);
}

export function generateWhatsAppMessage(params: {
  namaUsaha?: string;
  namaPelanggan: string;
  idPelanggan: string;
  periode: string;
  meterLalu: number;
  meterKini: number;
  pemakaian: number;
  tarif: number;
  biayaAir: number;
  tunggakanLalu: number;
  totalTagihan: number;
  sudahDibayar?: number;
  jumlahBayar?: number;
  sisaTunggakan?: number;
  noTransaksi?: string;
  namaBankRek?: string;
  catatan?: string;
  usageOnly?: boolean;
}): string {
  const isBayar = params.jumlahBayar !== undefined && params.jumlahBayar > 0;
  const displayPeriode = formatPeriode(params.periode) || params.periode;
  const namaUsahaClean = params.namaUsaha?.trim();
  const headerPrefix = namaUsahaClean ? `*${namaUsahaClean.toUpperCase()}*\n` : '';
  const rekeningClean = params.namaBankRek?.trim();
  const rekeningSection = rekeningClean
    ? `Pembayaran Transfer:\n${rekeningClean}\n----------------------------------------\n`
    : '';
  
  if (isBayar) {
    return `${headerPrefix}*BUKTI PEMBAYARAN AIR*
----------------------------------------
Nama : *${params.namaPelanggan}*
Periode : *${displayPeriode}*
No. Kwitansi : ${params.noTransaksi || '-'}
----------------------------------------
Total Tagihan  : ${formatRupiah(params.totalTagihan)}
*Jumlah Bayar  : ${formatRupiah(params.jumlahBayar || 0)}*
Sisa Tunggakan : *${formatRupiah(params.sisaTunggakan || 0)}*
Status : *${(params.sisaTunggakan || 0) <= 0 ? 'LUNAS ✅' : 'CICILAN ⏳'}*
----------------------------------------
Terima kasih.`;
  }

  if (params.usageOnly === true) {
    return `${headerPrefix}*RINCIAN PEMAKAIAN AIR*
----------------------------------------
Nama : *${params.namaPelanggan}*
Periode : *${displayPeriode}*
----------------------------------------
Rincian Meter:
• Meter Lalu : ${formatNumber(params.meterLalu)} m³
• Meter Kini : ${formatNumber(params.meterKini)} m³
• Pemakaian : *${formatNumber(params.pemakaian)} m³*
• Tarif : ${formatRupiah(params.tarif)} / m³
• Biaya Air : *${formatRupiah(params.biayaAir)}*
----------------------------------------
Terima kasih.`;
  }

  const paid = Math.max(0, Number(params.sudahDibayar) || 0);
  const hasExplicitSisa = params.sisaTunggakan !== undefined && params.sisaTunggakan !== null;
  const sisa = hasExplicitSisa
    ? Math.max(0, Number(params.sisaTunggakan) || 0)
    : Math.max(0, params.totalTagihan - paid);
  const showBalanceBreakdown = (paid > 0) || (hasExplicitSisa && sisa !== Math.max(0, params.totalTagihan));
  const summarySection = showBalanceBreakdown
    ? `Total Tagihan : ${formatRupiah(params.totalTagihan)}${paid > 0 ? `\nSudah Dibayar : ${formatRupiah(paid)}` : ''}
${sisa <= 0 ? '*STATUS : LUNAS ✅*' : `*SISA TAGIHAN : ${formatRupiah(sisa)}*`}`
    : `*TOTAL TAGIHAN : ${formatRupiah(params.totalTagihan)}*`;

  return `${headerPrefix}*TAGIHAN PEMAKAIAN AIR*
----------------------------------------
Nama : *${params.namaPelanggan}*
Periode : *${displayPeriode}*
----------------------------------------
Rincian Meter:
• Meter Lalu : ${formatNumber(params.meterLalu)} m³
• Meter Kini : ${formatNumber(params.meterKini)} m³
• Pemakaian : *${formatNumber(params.pemakaian)} m³*

Rincian Tagihan:
• Biaya Air : ${formatRupiah(params.biayaAir)}
• Tunggakan Lalu : ${formatRupiah(params.tunggakanLalu)}
----------------------------------------
${summarySection}
----------------------------------------
${rekeningSection}Terima kasih.`;
}

export function generateGroupSummaryWhatsApp(
  records: { nama: string; totalTagihan: number; sisaTagihan?: number }[],
  periode: string
): string {
  const unpaid = records.filter(r => (r.sisaTagihan !== undefined ? r.sisaTagihan : r.totalTagihan) > 0);
  const displayPeriode = (formatPeriode(periode) || periode).toUpperCase();
  
  if (unpaid.length === 0) {
    return `*TAGIHAN AIR ${displayPeriode}*\nSemua tagihan sudah lunas.`;
  }

  let text = `*TAGIHAN AIR ${displayPeriode}*\n`;
  let totalSemua = 0;

  unpaid.forEach((r, idx) => {
    const sisa = r.sisaTagihan !== undefined ? r.sisaTagihan : r.totalTagihan;
    totalSemua += sisa;
    text += `${idx + 1}. ${r.nama} : ${formatRupiah(sisa)}\n`;
  });

  text += `----------------------------------------\n`;
  text += `*Total : ${formatRupiah(totalSemua)}*`;

  return text;
}

export function safeOpenWhatsApp(message: string): boolean {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(message).catch(() => {});
    }
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch (err) {
    console.warn('Gagal membuka WhatsApp:', err);
    return false;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below when Clipboard API is blocked in iframe
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch (err) {
    console.warn('Clipboard copy failed:', err);
    return false;
  }
}

export function isSafeImageSrc(src?: string | null): string | undefined {
  if (!src || typeof src !== 'string') return undefined;
  const trimmed = src.trim();
  if (!trimmed) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'drive.google.com' ||
        host === 'docs.google.com' ||
        host.endsWith('.googleusercontent.com')
      ) {
        return parsed.toString();
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,120}$/;
const DRIVE_PHOTO_REF_RE = /^drive:([A-Za-z0-9_-]{10,120})$/;

export function isLegacyDrivePhotoRef(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  return DRIVE_PHOTO_REF_RE.test(src.trim());
}

export function extractDriveFileId(src?: string | null): string | undefined {
  if (!src || typeof src !== 'string') return undefined;
  const trimmed = src.trim();
  if (!trimmed) return undefined;

  const legacyMatch = trimmed.match(DRIVE_PHOTO_REF_RE);
  if (legacyMatch) return legacyMatch[1];

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    const host = parsed.hostname.toLowerCase();

    if (host === 'drive.google.com' || host === 'docs.google.com') {
      const pathMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,120})(?:\/|$)/i);
      if (pathMatch && DRIVE_ID_RE.test(pathMatch[1])) return pathMatch[1];

      const idParam = parsed.searchParams.get('id')?.trim();
      if (idParam && DRIVE_ID_RE.test(idParam)) return idParam;
    } else if (host === 'lh3.googleusercontent.com') {
      const lhMatch = parsed.pathname.match(/^\/d\/([A-Za-z0-9_-]{10,120})(?:[=/]|$)/i);
      if (lhMatch && DRIVE_ID_RE.test(lhMatch[1])) return lhMatch[1];
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function isDrivePhotoRef(src?: string | null): boolean {
  return Boolean(extractDriveFileId(src));
}

export function getDriveThumbnailUrl(src?: string | null, size = 1000): string | undefined {
  const fileId = extractDriveFileId(src);
  if (!fileId) return undefined;
  const safeSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 1000;
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${safeSize}`;
}

export function getDriveLh3Url(src?: string | null): string | undefined {
  const fileId = extractDriveFileId(src);
  if (!fileId) return undefined;
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`;
}

export function getDriveViewUrl(src?: string | null): string | undefined {
  const fileId = extractDriveFileId(src);
  if (!fileId) return undefined;
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

const OFFLINE_PHOTO_REF_RE = /^idb:[A-Za-z0-9_.:-]{4,120}$/;

export function isSafeMeterPhotoRef(src?: string | null): string | undefined {
  if (!src || typeof src !== 'string') return undefined;
  const trimmed = src.trim();
  if (!trimmed) return undefined;
  if (OFFLINE_PHOTO_REF_RE.test(trimmed)) return trimmed;
  if (DRIVE_PHOTO_REF_RE.test(trimmed)) return trimmed;
  return isSafeImageSrc(trimmed);
}

export function isRevisionLogMethod(metode?: string | null): boolean {
  const normalized = String(metode || '').trim().toUpperCase();
  return normalized === 'REVISI METER' || normalized === 'REVISI PEMBAYARAN';
}

export function isValidGasWebAppUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host === 'script.google.com' || host === 'script.googleusercontent.com') &&
      /\/exec\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** Netralkan nilai sel ekspor Excel/CSV dari formula injection termasuk spasi/tab/newline awal. */
export function sanitizeSpreadsheetFormulaValue(raw: string): string {
  if (!raw) return raw;
  if (/^[ \t\r\n]*[=+\-@]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/** Bersihkan segmen nama file unduhan (PDF/Excel) dari karakter ilegal sistem file. */
export function sanitizeFileNameSegment(raw?: string | null, fallback = 'AIR'): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function parseNonNegFiniteTarif(raw: unknown): number | null {
  if (raw === undefined || raw === null || typeof raw === 'boolean') return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** True bila baris meter memiliki tarif terkunci yang valid (termasuk tarif = 0 saat sudah tercatat). */
export function isFrozenMeterTarif(
  meter?: { tarif?: unknown; isRecorded?: unknown } | null
): boolean {
  if (!meter) return false;
  const parsed = parseNonNegFiniteTarif(meter.tarif);
  if (parsed === null) return false;
  return Boolean(meter.isRecorded === true) || parsed > 0;
}

/** Kembalikan tarif efektif baris meter tanpa menimpa tarif beku 0 dengan tarif default. */
export function resolveMeterTarif(
  meter: { tarif?: unknown; isRecorded?: unknown } | null | undefined,
  defaultTarif: unknown
): number {
  if (meter && isFrozenMeterTarif(meter)) {
    return parseNonNegFiniteTarif(meter.tarif) ?? 0;
  }
  return parseNonNegFiniteTarif(defaultTarif) ?? 0;
}
