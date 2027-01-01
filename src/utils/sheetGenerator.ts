import ExcelJS from 'exceljs';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';
import { formatPeriode, formatTanggal, isRevisionLogMethod, sanitizeFileNameSegment, sanitizeSpreadsheetFormulaValue } from './formatters';
import { filterTransactionsByPeriod } from './periodReports';

function sanitizeExcelCell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const str = String(value);
  return sanitizeSpreadsheetFormulaValue(str);
}

function sanitizeExcelRows(rows: unknown[][]): (string | number | boolean | null)[][] {
  return rows.map(row => row.map(sanitizeExcelCell));
}

function appendWorksheet(
  wb: ExcelJS.Workbook,
  name: string,
  rows: unknown[][],
  colWidths?: number[],
  colNumFormats?: Record<number, string>,
  firstDataRow = 5
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  const safeRows = sanitizeExcelRows(rows);
  if (safeRows.length > 0) {
    ws.addRows(safeRows);
  }
  if (colWidths && colWidths.length > 0) {
    ws.columns = colWidths.map(width => ({ width }));
  }
  if (colNumFormats) {
    ws.eachRow((row, rowNumber) => {
      if (rowNumber < firstDataRow) return;
      Object.entries(colNumFormats).forEach(([colStr, fmt]) => {
        const colIdx = Number(colStr);
        if (Number.isInteger(colIdx) && colIdx >= 1) {
          const cell = row.getCell(colIdx);
          if (typeof cell.value === 'number') {
            cell.numFmt = fmt;
          }
        }
      });
    });
  }
  return ws;
}

async function downloadWorkbookAsXlsx(wb: ExcelJS.Workbook, fileName: string): Promise<void> {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.className = 'hidden';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadGoogleSheetsTemplate(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[]
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const activePeriodKas = filterTransactionsByPeriod(transactions, displayPeriode)
    .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode))
    .reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  // 1. DASHBOARD
  const dashboardData: unknown[][] = [
    ['💧 AIR MANAGEMENT SYSTEM - DASHBOARD DISTRIBUSI AIR'],
    ['Ringkasan Statistik Sistem & Keuangan'],
    [],
    ['Metrik', 'Nilai'],
    ['Tarif Default (SETTING!B1)', settings.tarifDefault],
    ['Nama Usaha (SETTING!B2)', settings.namaUsaha],
    ['Periode Aktif', displayPeriode],
    ['Total Pelanggan Terdaftar', customers.length],
    ['Total Pemakaian Air Bulan Ini (m³)', meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0)],
    ['Total Tagihan Berjalan (Rp)', meterRecords.reduce((acc, m) => acc + (m.totalTagihan || 0), 0)],
    [`Total Kas Masuk (${displayPeriode}) (Rp)`, activePeriodKas],
    ['Total Sisa Tunggakan (Rp)', customers.reduce((acc, c) => acc + (c.tunggakan || 0), 0)]
  ];
  appendWorksheet(wb, 'DASHBOARD', dashboardData);

  // 2. DATA PELANGGAN
  // Kolom: A=ID, B=Nama Pelanggan, C=Meter Awal, D=Tunggakan, E=Status
  const pelangganRows: unknown[][] = [
    ['ID', 'Nama Pelanggan', 'Meter Awal', 'Tunggakan', 'Status']
  ];
  customers.forEach(c => {
    pelangganRows.push([
      c.id,
      c.nama,
      c.meterAwal,
      c.tunggakan,
      c.status
    ]);
  });
  appendWorksheet(wb, 'DATA PELANGGAN', pelangganRows, undefined, { 3: '#,##0', 4: '"Rp "#,##0' }, 2);

  // 3. INPUT METER (11 kolom: A:K termasuk LINK FOTO)
  const inputMeterRows: unknown[][] = [
    ['ID', 'Nama Pelanggan', 'Meter Lalu', 'Meter Kini', 'Pemakaian (m³)', 'Tarif', 'Biaya Air', 'Tunggakan Lalu', 'Total Tagihan', 'Status', 'LINK FOTO']
  ];
  meterRecords.forEach(m => {
    inputMeterRows.push([
      m.id,
      m.nama,
      m.meterLalu,
      m.meterKini,
      m.pemakaian,
      m.tarif,
      m.biayaAir,
      m.tunggakanLalu,
      m.totalTagihan,
      m.status,
      m.fotoUrl || ''
    ]);
  });
  appendWorksheet(wb, 'INPUT METER', inputMeterRows, undefined, { 3: '#,##0', 4: '#,##0', 5: '#,##0', 6: '"Rp "#,##0', 7: '"Rp "#,##0', 8: '"Rp "#,##0', 9: '"Rp "#,##0' }, 2);

  // 4. PEMBAYARAN
  // Kolom: No Transaksi, Tanggal, ID Pelanggan, Nama Pelanggan, Total Tagihan, Jumlah Bayar, Sisa Tunggakan, Status Pembayaran, Keterangan / Kasir
  const pembayaranRows = buildTemplatePembayaranRows(transactions);
  appendWorksheet(wb, 'PEMBAYARAN', pembayaranRows, undefined, { 5: '"Rp "#,##0', 6: '"Rp "#,##0', 7: '"Rp "#,##0' }, 2);

  // 5. LAPORAN
  const laporanRows: unknown[][] = [
    ['LAPORAN REKAPITULASI DISTRIBUSI AIR'],
    [`Nama Usaha: ${settings.namaUsaha} | Periode: ${displayPeriode}`],
    [],
    ['ID', 'Nama Pelanggan', 'Pemakaian (m³)', 'Biaya Air', 'Tunggakan Lalu', 'Total Tagihan', 'Status']
  ];
  meterRecords.forEach(m => {
    laporanRows.push([
      m.id,
      m.nama,
      m.pemakaian,
      m.biayaAir,
      m.tunggakanLalu,
      m.totalTagihan,
      m.status
    ]);
  });
  appendWorksheet(wb, 'LAPORAN', laporanRows);

  // 6. RIWAYAT PEMBAYARAN (12 kolom: A:L)
  const riwayatRows: unknown[][] = [
    [
      'ID Transaksi',
      'Tanggal & Waktu',
      'ID Pelanggan',
      'Nama Pelanggan',
      'Jumlah Bayar',
      'Sisa Tunggakan',
      'Metode',
      'Petugas / Kasir',
      'SERVER_TS',
      'CLIENT_TS',
      'CATATAN',
      'KASIR_USERNAME'
    ]
  ];
  transactions.forEach(t => {
    riwayatRows.push([
      t.noTransaksi,
      formatTanggal(t.tanggal),
      t.idPelanggan,
      t.namaPelanggan,
      t.jumlahBayar,
      t.sisaTunggakan,
      t.isCancelled ? 'DIBATALKAN' : t.metode,
      t.kasir,
      formatTanggal(t.tanggal),
      '',
      t.isCancelled ? `Dibatalkan: ${t.cancelReason || t.keterangan}` : (t.keterangan || ''),
      ''
    ]);
  });
  appendWorksheet(wb, 'RIWAYAT PEMBAYARAN', riwayatRows, undefined, { 5: '"Rp "#,##0', 6: '"Rp "#,##0' }, 2);

  // 7. SETTING (baris 1-9)
  const settingRows: unknown[][] = [
    ['Tarif Default', settings.tarifDefault],
    ['Nama Usaha', settings.namaUsaha],
    ['Periode Aktif', displayPeriode],
    ['Alamat Usaha', settings.alamatUsaha],
    ['Kontak / No WA', settings.kontakHp],
    ['Catatan Struk', settings.catatanStruk],
    ['Rekening Kasir', settings.namaBankRek],
    ['Batas Lonjakan Pemakaian (m³)', settings.batasLonjakan ?? 40],
    ['Batas Selisih Rekonsiliasi', settings.batasSelisihRekonsiliasi ?? 50000]
  ];
  appendWorksheet(wb, 'SETTING', settingRows);

  // 8. USERS (header saja, password tidak pernah diekspor)
  appendWorksheet(wb, 'USERS', [
    ['ID', 'Username', 'Password', 'Role', 'Nama Lengkap', 'LAST_ACTIVE']
  ]);

  // 9. AUDIT_LOG (11 kolom: A:K)
  appendWorksheet(wb, 'AUDIT_LOG', [
    ['Timestamp', 'RequestId', 'Username', 'Role', 'Aksi', 'EntityType', 'EntityId', 'Sebelum', 'Sesudah', 'Alasan', 'Meta']
  ]);

  // 10. PENGAJUAN_REVISI (16 kolom: A:P)
  appendWorksheet(wb, 'PENGAJUAN_REVISI', [
    [
      'ID_AJUAN', 'TIMESTAMP', 'TIPE', 'TARGET_ID', 'NAMA_PELANGGAN', 'PERIODE',
      'DATA_LAMA_JSON', 'DATA_BARU_JSON', 'ALASAN', 'PEMOHON_USERNAME',
      'PEMOHON_NAMA', 'PEMOHON_ROLE', 'STATUS', 'ADMIN_NAMA', 'ADMIN_TIMESTAMP', 'CATATAN_ADMIN'
    ]
  ]);

  // Generate filename & download
  const fileName = `AIR_Management_System_Template_${sanitizeFileNameSegment(displayPeriode, 'Periode')}.xlsx`;
  await downloadWorkbookAsXlsx(wb, fileName);
}

export function buildTemplatePembayaranRows(
  transactions: PaymentTransaction[]
): unknown[][] {
  const pembayaranRows: unknown[][] = [
    ['No Transaksi', 'Tanggal', 'ID Pelanggan', 'Nama Pelanggan', 'Total Tagihan', 'Jumlah Bayar', 'Sisa Tunggakan', 'Status Pembayaran', 'Keterangan / Kasir']
  ];
  transactions
    .filter(t => !isRevisionLogMethod(t.metode))
    .forEach(t => {
      pembayaranRows.push([
        t.noTransaksi,
        formatTanggal(t.tanggal),
        t.idPelanggan,
        t.namaPelanggan,
        t.totalTagihan,
        t.jumlahBayar,
        t.sisaTunggakan,
        t.isCancelled ? 'DIBATALKAN' : (t.metode === 'PENYESUAIAN' ? 'PENYESUAIAN' : t.statusPembayaran),
        t.isCancelled ? `Dibatalkan: ${t.cancelReason || t.keterangan}` : `${t.keterangan} (${t.kasir})`
      ]);
    });
  return pembayaranRows;
}

function sanitizeSheetName(name: string, fallback = 'Sheet'): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, '-').trim();
  return (cleaned || fallback).slice(0, 31);
}

function buildPeriodReportWorksheetRows(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  subtitle?: string
): { rekapRows: unknown[][]; trxRows: unknown[][] } {
  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const periodTransactions = filterTransactionsByPeriod(transactions, displayPeriode)
    .filter(t => !isRevisionLogMethod(t.metode));
  const activeTransactions = periodTransactions.filter(t => !t.isCancelled);
  const totalPemakaian = meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
  const totalBiayaAir = meterRecords.reduce((acc, m) => acc + (m.biayaAir || 0), 0);
  const totalTunggakanLalu = meterRecords.reduce((acc, m) => acc + (m.tunggakanLalu || 0), 0);
  const totalTagihan = meterRecords.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
  const totalTerbayar = meterRecords.reduce((acc, m) => acc + Math.max(0, m.terbayar || 0), 0);
  const totalSisaPiutang = meterRecords.reduce((acc, m) => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? Math.max(0, cust.tunggakan || 0) : Math.max(0, m.sisaTagihan ?? m.totalTagihan ?? 0);
    return acc + sisa;
  }, 0);
  const totalKasMasuk = activeTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  const isReconstructed = Boolean(subtitle && /rekonstruksi/i.test(subtitle));
  const rekapRows: unknown[][] = [
    [`LAPORAN DISTRIBUSI AIR - ${settings.namaUsaha.toUpperCase()}`],
    [`Periode: ${displayPeriode} | Tarif Default: Rp ${settings.tarifDefault.toLocaleString('id-ID')} / m³${subtitle ? ` | ${subtitle}` : ''}`],
    [`Kas Diterima Periode Ini: Rp ${totalKasMasuk.toLocaleString('id-ID')} (${activeTransactions.length} Transaksi) | Sisa Piutang: Rp ${totalSisaPiutang.toLocaleString('id-ID')}`],
    ...(isReconstructed
      ? [['Catatan: Kolom Pemakaian (m³) dan Biaya Air tidak tersedia (ditandai "—") karena laporan direkonstruksi dari riwayat pembayaran tanpa snapshot arsip tutup periode.']]
      : []),
    [],
    ['No', 'ID', 'Nama Pelanggan', 'Meter Lalu', 'Meter Kini', 'Pemakaian (m³)', 'Biaya Air', 'Tunggakan Lalu', 'Total Tagihan', 'Terbayar', 'Sisa Piutang', 'Status']
  ];

  meterRecords.forEach((m, index) => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? Math.max(0, Number(cust.tunggakan) || 0) : Math.max(0, Number(m.sisaTagihan ?? m.totalTagihan ?? 0) || 0);
    const status = sisa <= 0 ? 'LUNAS' : 'BELUM LUNAS';
    rekapRows.push([
      index + 1,
      m.id,
      m.nama,
      m.meterLalu,
      m.meterKini,
      isReconstructed ? '—' : m.pemakaian,
      isReconstructed ? '—' : m.biayaAir,
      m.tunggakanLalu,
      m.totalTagihan,
      m.terbayar || 0,
      sisa,
      status
    ]);
  });

  rekapRows.push([]);
  rekapRows.push([
    '',
    '',
    'TOTAL KESELURUHAN',
    '',
    '',
    isReconstructed ? '—' : totalPemakaian,
    isReconstructed ? '—' : totalBiayaAir,
    totalTunggakanLalu,
    totalTagihan,
    totalTerbayar,
    totalSisaPiutang,
    ''
  ]);

  const trxRows: unknown[][] = [
    [`RINCIAN PEMBAYARAN MASUK - ${settings.namaUsaha.toUpperCase()}`],
    [`Periode: ${displayPeriode}`],
    [],
    ['No', 'No Transaksi', 'Tanggal', 'ID Pelanggan', 'Nama Pelanggan', 'Total Tagihan', 'Jumlah Bayar', 'Sisa Tunggakan', 'Metode', 'Status', 'Kasir', 'Keterangan']
  ];

  periodTransactions.forEach((t, idx) => {
    trxRows.push([
      idx + 1,
      t.noTransaksi,
      formatTanggal(t.tanggal),
      t.idPelanggan,
      t.namaPelanggan,
      t.totalTagihan,
      t.isCancelled ? 0 : t.jumlahBayar,
      t.sisaTunggakan,
      t.metode,
      t.statusPembayaran,
      t.kasir,
      t.isCancelled ? `DIBATALKAN: ${t.cancelReason || t.keterangan}` : t.keterangan
    ]);
  });

  trxRows.push([]);
  trxRows.push([
    '',
    '',
    '',
    '',
    'TOTAL KAS MASUK (AKTIF)',
    '',
    totalKasMasuk,
    '',
    '',
    `${activeTransactions.length} Trx`,
    '',
    ''
  ]);

  return { rekapRows, trxRows };
}

export async function exportLaporanPeriodToExcel(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  subtitle?: string
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const { rekapRows, trxRows } = buildPeriodReportWorksheetRows(
    settings,
    customers,
    meterRecords,
    transactions,
    subtitle
  );

  const rekapNumFormats: Record<number, string> = {
    4: '#,##0',
    5: '#,##0',
    6: '#,##0',
    7: '"Rp "#,##0',
    8: '"Rp "#,##0',
    9: '"Rp "#,##0',
    10: '"Rp "#,##0',
    11: '"Rp "#,##0'
  };
  const trxNumFormats: Record<number, string> = {
    6: '"Rp "#,##0',
    7: '"Rp "#,##0',
    8: '"Rp "#,##0'
  };

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  appendWorksheet(
    wb,
    sanitizeSheetName(`Laporan ${displayPeriode}`, 'Laporan'),
    rekapRows,
    [5, 10, 24, 12, 12, 15, 14, 16, 15, 14, 15, 14],
    rekapNumFormats
  );

  appendWorksheet(
    wb,
    sanitizeSheetName(`Kas ${displayPeriode}`, 'Transaksi'),
    trxRows,
    [5, 22, 20, 12, 24, 15, 15, 15, 10, 14, 14, 30],
    trxNumFormats
  );

  await downloadWorkbookAsXlsx(wb, `Laporan_Air_${sanitizeFileNameSegment(displayPeriode, 'Periode')}.xlsx`);
}

export interface MultiPeriodExportItem {
  periode: string;
  sourceLabel: string;
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
}

export function buildAllPeriodsSummaryRows(
  namaUsaha: string,
  periods: MultiPeriodExportItem[]
): unknown[][] {
  const summaryRows: unknown[][] = [
    [`REKAPITULASI LAPORAN BULANAN - ${namaUsaha.toUpperCase()}`],
    [`Dicetak pada: ${new Date().toLocaleString('id-ID')}`],
    [],
    ['No', 'Periode', 'Sumber Data', 'Jml Pelanggan', 'Pelanggan Lunas', 'Pelanggan Belum Lunas', 'Total Pemakaian (m³)', 'Total Tagihan', 'Kas Masuk (Aktif)', 'Sisa Piutang']
  ];

  periods.forEach((p, idx) => {
    const cleanPeriode = formatPeriode(p.periode) || p.periode;
    const isReconstructed = /rekonstruksi/i.test(p.sourceLabel || '');
    const activeTxs = filterTransactionsByPeriod(p.transactions, cleanPeriode)
      .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode));
    const totalPakai = p.meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
    const totalTagihan = p.meterRecords.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
    const totalKas = activeTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
    const totalSisa = p.meterRecords.reduce((acc, m) => {
      const cust = p.customers.find(c => c.id === m.id);
      return acc + (cust ? Math.max(0, cust.tunggakan || 0) : Math.max(0, m.sisaTagihan ?? m.totalTagihan ?? 0));
    }, 0);
    const lunasCount = p.customers.filter(c => Math.max(0, Number(c.tunggakan) || 0) <= 0).length;
    const belumLunasCount = p.customers.length - lunasCount;

    summaryRows.push([
      idx + 1,
      cleanPeriode,
      p.sourceLabel,
      p.customers.length,
      lunasCount,
      belumLunasCount,
      isReconstructed ? '—' : totalPakai,
      totalTagihan,
      totalKas,
      totalSisa
    ]);
  });

  return summaryRows;
}

export async function exportAllPeriodsToExcel(
  namaUsaha: string,
  periods: MultiPeriodExportItem[]
): Promise<void> {
  const wb = new ExcelJS.Workbook();

  // Sheet 1: Summary across all periods
  const summaryRows = buildAllPeriodsSummaryRows(namaUsaha, periods);

  appendWorksheet(
    wb,
    'Ringkasan Semua Bulan',
    summaryRows,
    [5, 18, 24, 14, 15, 20, 20, 16, 18, 16],
    {
      7: '#,##0',
      8: '"Rp "#,##0',
      9: '"Rp "#,##0',
      10: '"Rp "#,##0'
    }
  );

  const usedSheetNames = new Set<string>(['Ringkasan Semua Bulan']);

  periods.forEach(p => {
    const cleanPeriode = formatPeriode(p.periode) || p.periode;
    const { rekapRows, trxRows } = buildPeriodReportWorksheetRows(
      p.settings,
      p.customers,
      p.meterRecords,
      p.transactions,
      p.sourceLabel
    );

    const baseName = sanitizeSheetName(cleanPeriode, 'Periode');
    let rekapName = baseName;
    let suffix = 2;
    while (usedSheetNames.has(rekapName)) {
      const suffixStr = `_${suffix}`;
      const maxBaseLen = Math.max(1, 31 - suffixStr.length);
      rekapName = `${baseName.slice(0, maxBaseLen).trim()}${suffixStr}`.slice(0, 31);
      suffix++;
    }
    usedSheetNames.add(rekapName);

    const combinedRows: unknown[][] = [
      ...rekapRows,
      [],
      [],
      ...trxRows
    ];
    const ws = appendWorksheet(
      wb,
      rekapName,
      combinedRows,
      [5, 22, 24, 12, 22, 15, 15, 16, 15, 14, 15, 26],
      {
        4: '#,##0',
        5: '#,##0',
        6: '#,##0',
        7: '"Rp "#,##0',
        8: '"Rp "#,##0',
        9: '"Rp "#,##0',
        10: '"Rp "#,##0',
        11: '"Rp "#,##0'
      }
    );
    const trxStartRow = rekapRows.length + 2 + 5;
    ws.eachRow((row, rowNumber) => {
      if (rowNumber < trxStartRow) return;
      [6, 7, 8].forEach(colIdx => {
        const cell = row.getCell(colIdx);
        if (typeof cell.value === 'number') {
          cell.numFmt = '"Rp "#,##0';
        }
      });
    });
  });

  await downloadWorkbookAsXlsx(wb, `Laporan_Lengkap_Semua_Bulan_${sanitizeFileNameSegment(namaUsaha, 'AIR')}.xlsx`);
}
