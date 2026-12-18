import { ArchivedPeriodReport, Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';

const BULAN_ID = [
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

export function getCurrentJakartaPeriode(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: 'numeric'
    }).formatToParts(now);
    const monthPart = Number(parts.find(p => p.type === 'month')?.value);
    const yearPart = Number(parts.find(p => p.type === 'year')?.value);
    if (monthPart >= 1 && monthPart <= 12 && Number.isFinite(yearPart)) {
      return `${BULAN_ID[monthPart - 1]} ${yearPart}`;
    }
  } catch {
    // Fallback offset UTC+7 (Asia/Jakarta tanpa DST)
  }
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${BULAN_ID[wib.getUTCMonth()]} ${wib.getUTCFullYear()}`;
}

export const INITIAL_SETTINGS: SystemSettings = {
  tarifDefault: 19000,
  namaUsaha: 'Distribusi Air',
  periodeAktif: getCurrentJakartaPeriode(),
  alamatUsaha: 'Wilayah Operasional Distribusi Air',
  kontakHp: '081234567890',
  catatanStruk: 'Terima kasih.',
  namaBankRek: 'Kasir Tunai / Rekening Operasional'
};

// Data Awal Pelanggan (kosong - diisi langsung dari aplikasi web)
export const INITIAL_CUSTOMERS: Customer[] = [];

// Data Input Meter Awal (kosong)
export const INITIAL_METER_RECORDS: MeterRecord[] = [];

// Riwayat Transaksi Kas Awal (kosong)
export const INITIAL_TRANSACTIONS: PaymentTransaction[] = [];

// Arsip Laporan Periode Awal (kosong)
export const INITIAL_PERIOD_REPORTS: ArchivedPeriodReport[] = [];
