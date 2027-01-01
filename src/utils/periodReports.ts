import {
  ArchivedPeriodReport,
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings
} from '../types';
import { formatPeriode, formatTanggal, isRevisionLogMethod } from './formatters';

export const MONTH_NAMES_ID = [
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

const MONTH_ALIASES: Record<string, number> = {
  januari: 1,
  jan: 1,
  january: 1,
  februari: 2,
  feb: 2,
  february: 2,
  maret: 3,
  mar: 3,
  march: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  june: 6,
  juli: 7,
  jul: 7,
  july: 7,
  agustus: 8,
  agu: 8,
  ags: 8,
  aug: 8,
  august: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  october: 10,
  november: 11,
  nov: 11,
  nopember: 11,
  desember: 12,
  des: 12,
  dec: 12,
  december: 12
};

export function periodNameToKey(periode: string): string | null {
  if (!periode) return null;
  const formatted = formatPeriode(periode) || periode;
  const trimmed = formatted.trim();

  // Direct YYYY-MM check
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    if (year >= 2000 && month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}`;
    }
  }

  // "Oktober 2026" or "Okt 2026"
  const parts = trimmed.split(/[\s\-/]+/);
  if (parts.length >= 2) {
    const mName = parts[0].toLowerCase();
    const yStr = parts[parts.length - 1];
    const monthNum = MONTH_ALIASES[mName];
    const yearNum = parseInt(yStr, 10);
    if (monthNum && !isNaN(yearNum) && yearNum >= 2000 && yearNum <= 2100) {
      return `${yearNum}-${String(monthNum).padStart(2, '0')}`;
    }
  }

  return null;
}

export function keyToPeriodName(key: string): string {
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (!match) return key;
  const year = match[1];
  const monthIdx = parseInt(match[2], 10) - 1;
  const monthName = MONTH_NAMES_ID[monthIdx] || match[2];
  return `${monthName} ${year}`;
}

export function shiftMonthKey(key: string, deltaMonths: number): string {
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (!match) return key;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return `${newYear}-${String(newMonth).padStart(2, '0')}`;
}

export function getTxMonthKey(tx: PaymentTransaction): string | null {
  if (tx.tanggal) {
    const normalizedDate = formatTanggal(tx.tanggal);
    const normalizedYmd = normalizedDate.match(/^(\d{4})-(\d{2})-\d{2}/);
    if (normalizedYmd) {
      const y = parseInt(normalizedYmd[1], 10);
      const m = parseInt(normalizedYmd[2], 10);
      if (y >= 2000 && m >= 1 && m <= 12) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }

    const rawDate = String(tx.tanggal).trim();
    // Match YYYY-MM-DD or YYYY/MM/DD
    const ymd = rawDate.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (ymd) {
      const y = parseInt(ymd[1], 10);
      const m = parseInt(ymd[2], 10);
      if (y >= 2000 && m >= 1 && m <= 12) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }
    // Match DD/MM/YYYY or DD-MM-YYYY
    const dmy = rawDate.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmy) {
      const y = parseInt(dmy[3], 10);
      const m = parseInt(dmy[2], 10);
      if (y >= 2000 && m >= 1 && m <= 12) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }
  }

  if (tx.noTransaksi) {
    const trxMatch = tx.noTransaksi.match(/TRX-(\d{4})(\d{2})/);
    if (trxMatch) {
      const y = parseInt(trxMatch[1], 10);
      const m = parseInt(trxMatch[2], 10);
      if (y >= 2000 && m >= 1 && m <= 12) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }
  }

  return null;
}

export function filterTransactionsByPeriod(
  transactions: PaymentTransaction[],
  periode: string
): PaymentTransaction[] {
  const targetKey = periodNameToKey(periode);
  if (!targetKey) return [];
  return transactions.filter(t => getTxMonthKey(t) === targetKey);
}

export function createSnapshotFromState(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  source: 'rollover' | 'manual' = 'manual'
): ArchivedPeriodReport {
  const cleanPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const periodKey = periodNameToKey(cleanPeriode);
  const id = periodKey || cleanPeriode.toLowerCase().replace(/\s+/g, '-');

  const periodTxs = periodKey
    ? transactions.filter(t => {
        const txKey = getTxMonthKey(t);
        return txKey === periodKey;
      })
    : [...transactions];

  return {
    id,
    periode: cleanPeriode,
    archivedAt: new Date().toISOString(),
    source,
    tarifDefault: settings.tarifDefault,
    namaUsaha: settings.namaUsaha,
    alamatUsaha: settings.alamatUsaha,
    kontakHp: settings.kontakHp,
    customers: customers.map(c => ({ ...c })),
    meterRecords: meterRecords.map(m => ({ ...m })),
    transactions: periodTxs.map(t => ({
      ...t,
      tanggal: formatTanggal(t.tanggal) || t.tanggal
    }))
  };
}

export function reconstructReportForMonthKey(
  monthKey: string,
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  isImmediatePrevious: boolean
): ArchivedPeriodReport {
  const periodeName = keyToPeriodName(monthKey);

  const monthTxs = transactions
    .filter(t => getTxMonthKey(t) === monthKey)
    .map(t => ({
      ...t,
      tanggal: formatTanggal(t.tanggal) || t.tanggal
    }))
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal) || String(a.noTransaksi || '').localeCompare(String(b.noTransaksi || '')));

  const activeMonthTxs = monthTxs.filter(t => !t.isCancelled);
  const customerPaymentTxs = activeMonthTxs.filter(t =>
    t.idPelanggan !== 'SYS' && String(t.metode || '').toUpperCase() !== 'PENYESUAIAN' && !isRevisionLogMethod(t.metode)
  );

  // Collect all unique customer IDs in consistent order (case-insensitive)
  const normalizeId = (raw?: string) => String(raw || '').trim().toUpperCase();
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  customers.forEach(c => {
    const key = normalizeId(c.id);
    if (key && !seen.has(key)) {
      seen.add(key);
      orderedIds.push(c.id);
    }
  });
  meterRecords.forEach(m => {
    const key = normalizeId(m.id);
    if (key && !seen.has(key)) {
      seen.add(key);
      orderedIds.push(m.id);
    }
  });
  monthTxs.filter(t => normalizeId(t.idPelanggan) !== 'SYS' && String(t.metode || '').toUpperCase() !== 'PENYESUAIAN' && !isRevisionLogMethod(t.metode)).forEach(t => {
    const key = normalizeId(t.idPelanggan);
    if (key && !seen.has(key)) {
      seen.add(key);
      orderedIds.push(t.idPelanggan);
    }
  });

  const reconstructedMeters: MeterRecord[] = [];
  const reconstructedCustomers: Customer[] = [];

  orderedIds.forEach(id => {
    const idKey = normalizeId(id);
    const cust = customers.find(c => normalizeId(c.id) === idKey);
    const curMeter = meterRecords.find(m => normalizeId(m.id) === idKey);
    const custActiveTxs = customerPaymentTxs.filter(t => normalizeId(t.idPelanggan) === idKey);
    const custAnyTx = monthTxs.find(t => normalizeId(t.idPelanggan) === idKey);

    const nama = cust?.nama || curMeter?.nama || custAnyTx?.namaPelanggan || id;
    const paidInMonth = custActiveTxs.reduce((sum, t) => sum + (t.jumlahBayar || 0), 0);

    let totalTagihan = 0;
    let sisaTagihan = 0;

    if (custActiveTxs.length > 0) {
      const firstTx = custActiveTxs[0];
      const lastTx = custActiveTxs[custActiveTxs.length - 1];
      sisaTagihan = Math.max(0, lastTx.sisaTunggakan ?? Math.max(0, (firstTx.totalTagihan || 0) - paidInMonth));
      totalTagihan = Math.max(firstTx.totalTagihan || 0, paidInMonth + sisaTagihan);
    } else if (isImmediatePrevious && curMeter) {
      // Unpaid balance carried forward from immediate previous month
      sisaTagihan = Math.max(0, curMeter.tunggakanLalu || 0);
      totalTagihan = sisaTagihan;
    } else if (isImmediatePrevious && cust) {
      sisaTagihan = Math.max(0, cust.tunggakan || 0);
      totalTagihan = sisaTagihan;
    }

    const meterKini = isImmediatePrevious && curMeter ? curMeter.meterLalu : 0;
    const meterLalu = meterKini;
    const hasReliableSource = custActiveTxs.length > 0 || isImmediatePrevious;
    const meterStatus: MeterRecord['status'] = !hasReliableSource
      ? 'BELUM INPUT'
      : (sisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS');
    const customerStatus: Customer['status'] = sisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS';

    reconstructedMeters.push({
      id,
      nama,
      meterLalu,
      meterKini,
      pemakaian: 0,
      tarif: settings.tarifDefault,
      biayaAir: 0,
      tunggakanLalu: totalTagihan,
      totalTagihan,
      status: meterStatus,
      terbayar: paidInMonth,
      sisaTagihan,
      isRecorded: paidInMonth > 0 || (isImmediatePrevious && meterKini > 0)
    });

    if (hasReliableSource) {
      reconstructedCustomers.push({
        id,
        nama,
        meterAwal: meterKini,
        tunggakan: sisaTagihan,
        status: customerStatus
      });
    }
  });

  return {
    id: monthKey,
    periode: periodeName,
    archivedAt: new Date().toISOString(),
    source: 'reconstructed',
    tarifDefault: settings.tarifDefault,
    namaUsaha: settings.namaUsaha,
    alamatUsaha: settings.alamatUsaha,
    kontakHp: settings.kontakHp,
    customers: reconstructedCustomers,
    meterRecords: reconstructedMeters,
    transactions: monthTxs
  };
}

export interface PeriodReportOption {
  id: string;                 // 'ACTIVE' or monthKey / archived id
  monthKey: string | null;
  periode: string;
  isActive: boolean;
  source: 'active' | 'rollover' | 'manual' | 'reconstructed';
  archivedAt?: string;
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
}

export function buildAllPeriodReports(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  archivedReports: ArchivedPeriodReport[]
): PeriodReportOption[] {
  const activePeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const activeKey = periodNameToKey(activePeriode);
  const activeMonthTxs = filterTransactionsByPeriod(transactions, activePeriode);

  const activeOption: PeriodReportOption = {
    id: 'ACTIVE',
    monthKey: activeKey,
    periode: activePeriode,
    isActive: true,
    source: 'active',
    settings: {
      ...settings,
      periodeAktif: activePeriode
    },
    customers,
    meterRecords,
    transactions: activeMonthTxs
  };

  // Map saved archives by monthKey (or id)
  const archiveByKey = new Map<string, ArchivedPeriodReport>();
  archivedReports.forEach(rep => {
    const k = periodNameToKey(rep.periode) || rep.id;
    // Prefer rollover/manual over reconstructed if somehow stored
    const existing = archiveByKey.get(k);
    if (!existing || existing.source === 'reconstructed' || rep.source === 'rollover') {
      archiveByKey.set(k, rep);
    }
  });

  // Detect all month keys from transactions
  const txKeys = new Set<string>();
  transactions.forEach(t => {
    const k = getTxMonthKey(t);
    if (k) txKeys.add(k);
  });

  // Determine candidate previous/other keys
  const candidateKeys = new Set<string>();

  // 1. All explicitly archived keys (excluding exact activeKey unless user archived active manually? Wait: keep active separate as 'ACTIVE', show previous periods below)
  archiveByKey.forEach((_, k) => {
    if (k !== activeKey) candidateKeys.add(k);
  });

  // 2. All transaction month keys different from activeKey
  txKeys.forEach(k => {
    if (k !== activeKey) candidateKeys.add(k);
  });

  // 3. Always ensure immediate previous month before activeKey is included
  let immediatePrevKey: string | null = null;
  if (activeKey) {
    immediatePrevKey = shiftMonthKey(activeKey, -1);
    candidateKeys.add(immediatePrevKey);

    // Fill intermediate months between earliest tx/archive and activeKey (capped at 18 months for safety)
    const allKnownKeys = Array.from(new Set([...txKeys, ...archiveByKey.keys()])).filter(k => /^\d{4}-\d{2}$/.test(k)).sort();
    if (allKnownKeys.length > 0) {
      const earliest = allKnownKeys[0];
      if (earliest < activeKey) {
        let cursor = earliest;
        let guard = 0;
        while (cursor < activeKey && guard < 18) {
          candidateKeys.add(cursor);
          cursor = shiftMonthKey(cursor, 1);
          guard++;
        }
      }
    }
  }

  const previousOptions: PeriodReportOption[] = Array.from(candidateKeys)
    .sort((a, b) => b.localeCompare(a)) // Newest first
    .map(k => {
      const saved = archiveByKey.get(k);
      if (saved) {
        const cleanSavedPeriode = formatPeriode(saved.periode) || saved.periode;
        return {
          id: saved.id,
          monthKey: periodNameToKey(cleanSavedPeriode) || k,
          periode: cleanSavedPeriode,
          isActive: false,
          source: saved.source,
          archivedAt: saved.archivedAt,
          settings: {
            ...settings,
            periodeAktif: cleanSavedPeriode,
            tarifDefault: saved.tarifDefault,
            namaUsaha: saved.namaUsaha,
            alamatUsaha: saved.alamatUsaha,
            kontakHp: saved.kontakHp
          },
          customers: saved.customers,
          meterRecords: saved.meterRecords,
          transactions: saved.transactions
        };
      }

      const reconstructed = reconstructReportForMonthKey(
        k,
        settings,
        customers,
        meterRecords,
        transactions,
        k === immediatePrevKey
      );

      return {
        id: reconstructed.id,
        monthKey: k,
        periode: reconstructed.periode,
        isActive: false,
        source: 'reconstructed',
        archivedAt: reconstructed.archivedAt,
        settings: {
          ...settings,
          periodeAktif: reconstructed.periode
        },
        customers: reconstructed.customers,
        meterRecords: reconstructed.meterRecords,
        transactions: reconstructed.transactions
      };
    });

  return [activeOption, ...previousOptions];
}
