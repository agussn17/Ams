import * as XLSX from 'xlsx';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';
import { formatPeriode, formatTanggal, isRevisionLogMethod } from './formatters';
import { filterTransactionsByPeriod } from './periodReports';

function sanitizeExcelCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (!value) return value;
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function sanitizeExcelRows(rows: unknown[][]): unknown[][] {
  return rows.map(row => row.map(sanitizeExcelCell));
}

export function downloadGoogleSheetsTemplate(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[]
) {
  const wb = XLSX.utils.book_new();

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const activePeriodKas = filterTransactionsByPeriod(transactions, displayPeriode)
    .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode))
    .reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  // 1. DASHBOARD
  const dashboardData = [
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
  const wsDashboard = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(dashboardData));
  XLSX.utils.book_append_sheet(wb, wsDashboard, 'DASHBOARD');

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
  const wsPelanggan = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(pelangganRows));
  XLSX.utils.book_append_sheet(wb, wsPelanggan, 'DATA PELANGGAN');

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
  const wsInput = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(inputMeterRows));
  XLSX.utils.book_append_sheet(wb, wsInput, 'INPUT METER');

  // 4. PEMBAYARAN
  // Kolom: No Transaksi, Tanggal, ID Pelanggan, Nama Pelanggan, Total Tagihan, Jumlah Bayar, Sisa Tunggakan, Status Pembayaran, Keterangan / Kasir
  const pembayaranRows: unknown[][] = [
    ['No Transaksi', 'Tanggal', 'ID Pelanggan', 'Nama Pelanggan', 'Total Tagihan', 'Jumlah Bayar', 'Sisa Tunggakan', 'Status Pembayaran', 'Keterangan / Kasir']
  ];
  transactions.forEach(t => {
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
  const wsPembayaran = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(pembayaranRows));
  XLSX.utils.book_append_sheet(wb, wsPembayaran, 'PEMBAYARAN');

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
  const wsLaporan = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(laporanRows));
  XLSX.utils.book_append_sheet(wb, wsLaporan, 'LAPORAN');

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
      t.kasir || ''
    ]);
  });
  const wsRiwayat = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(riwayatRows));
  XLSX.utils.book_append_sheet(wb, wsRiwayat, 'RIWAYAT PEMBAYARAN');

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
  const wsSetting = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(settingRows));
  XLSX.utils.book_append_sheet(wb, wsSetting, 'SETTING');

  // 8. USERS (header saja, password tidak pernah diekspor)
  const wsUsers = XLSX.utils.aoa_to_sheet(sanitizeExcelRows([
    ['ID', 'Username', 'Password', 'Role', 'Nama Lengkap', 'LAST_ACTIVE']
  ]));
  XLSX.utils.book_append_sheet(wb, wsUsers, 'USERS');

  // 9. AUDIT_LOG (11 kolom: A:K)
  const wsAuditLog = XLSX.utils.aoa_to_sheet(sanitizeExcelRows([
    ['Timestamp', 'RequestId', 'Username', 'Role', 'Aksi', 'EntityType', 'EntityId', 'Sebelum', 'Sesudah', 'Alasan', 'Meta']
  ]));
  XLSX.utils.book_append_sheet(wb, wsAuditLog, 'AUDIT_LOG');

  // 10. PENGAJUAN_REVISI (16 kolom: A:P)
  const wsPengajuan = XLSX.utils.aoa_to_sheet(sanitizeExcelRows([
    [
      'ID_AJUAN', 'TIMESTAMP', 'TIPE', 'TARGET_ID', 'NAMA_PELANGGAN', 'PERIODE',
      'DATA_LAMA_JSON', 'DATA_BARU_JSON', 'ALASAN', 'PEMOHON_USERNAME',
      'PEMOHON_NAMA', 'PEMOHON_ROLE', 'STATUS', 'ADMIN_NAMA', 'ADMIN_TIMESTAMP', 'CATATAN_ADMIN'
    ]
  ]));
  XLSX.utils.book_append_sheet(wb, wsPengajuan, 'PENGAJUAN_REVISI');

  // Generate filename & download
  const fileName = `AIR_Management_System_Template_${displayPeriode.replace(/\s+/g, '_')}.xlsx`;
  XLSX.writeFile(wb, fileName);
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

  const rekapRows: unknown[][] = [
    [`LAPORAN DISTRIBUSI AIR - ${settings.namaUsaha.toUpperCase()}`],
    [`Periode: ${displayPeriode} | Tarif Default: Rp ${settings.tarifDefault.toLocaleString('id-ID')} / m³${subtitle ? ` | ${subtitle}` : ''}`],
    [`Kas Diterima Periode Ini: Rp ${totalKasMasuk.toLocaleString('id-ID')} (${activeTransactions.length} Transaksi) | Sisa Piutang: Rp ${totalSisaPiutang.toLocaleString('id-ID')}`],
    [],
    ['No', 'ID', 'Nama Pelanggan', 'Meter Lalu', 'Meter Kini', 'Pemakaian (m³)', 'Biaya Air', 'Tunggakan Lalu', 'Total Tagihan', 'Terbayar', 'Sisa Piutang', 'Status']
  ];

  meterRecords.forEach((m, index) => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? cust.tunggakan : (m.sisaTagihan ?? m.totalTagihan);
    const status = sisa <= 0 ? 'LUNAS' : 'BELUM LUNAS';
    rekapRows.push([
      index + 1,
      m.id,
      m.nama,
      m.meterLalu,
      m.meterKini,
      m.pemakaian,
      m.biayaAir,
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
    totalPemakaian,
    totalBiayaAir,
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

  return { rekapRows: sanitizeExcelRows(rekapRows), trxRows: sanitizeExcelRows(trxRows) };
}

export function exportLaporanPeriodToExcel(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  subtitle?: string
) {
  const wb = XLSX.utils.book_new();
  const { rekapRows, trxRows } = buildPeriodReportWorksheetRows(
    settings,
    customers,
    meterRecords,
    transactions,
    subtitle
  );

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const wsRekap = XLSX.utils.aoa_to_sheet(rekapRows);
  wsRekap['!cols'] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 24 },
    { wch: 12 },
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 14 }
  ];
  XLSX.utils.book_append_sheet(wb, wsRekap, sanitizeSheetName(`Laporan ${displayPeriode}`, 'Laporan'));

  const wsTrx = XLSX.utils.aoa_to_sheet(trxRows);
  wsTrx['!cols'] = [
    { wch: 5 },
    { wch: 22 },
    { wch: 20 },
    { wch: 12 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 30 }
  ];
  XLSX.utils.book_append_sheet(wb, wsTrx, sanitizeSheetName(`Kas ${displayPeriode}`, 'Transaksi'));

  XLSX.writeFile(wb, `Laporan_Air_${displayPeriode.replace(/\s+/g, '_')}.xlsx`);
}

export interface MultiPeriodExportItem {
  periode: string;
  sourceLabel: string;
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
}

export function exportAllPeriodsToExcel(
  namaUsaha: string,
  periods: MultiPeriodExportItem[]
) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary across all periods
  const summaryRows: unknown[][] = [
    [`REKAPITULASI LAPORAN BULANAN - ${namaUsaha.toUpperCase()}`],
    [`Dicetak pada: ${new Date().toLocaleString('id-ID')}`],
    [],
    ['No', 'Periode', 'Sumber Data', 'Jml Pelanggan', 'Pelanggan Lunas', 'Pelanggan Belum Lunas', 'Total Pemakaian (m³)', 'Total Tagihan', 'Kas Masuk (Aktif)', 'Sisa Piutang']
  ];

  periods.forEach((p, idx) => {
    const cleanPeriode = formatPeriode(p.periode) || p.periode;
    const activeTxs = filterTransactionsByPeriod(p.transactions, cleanPeriode)
      .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode));
    const totalPakai = p.meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
    const totalTagihan = p.meterRecords.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
    const totalKas = activeTxs.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
    const totalSisa = p.meterRecords.reduce((acc, m) => {
      const cust = p.customers.find(c => c.id === m.id);
      return acc + (cust ? Math.max(0, cust.tunggakan || 0) : Math.max(0, m.sisaTagihan ?? m.totalTagihan ?? 0));
    }, 0);
    const lunasCount = p.customers.filter(c => c.status === 'LUNAS').length;
    const belumLunasCount = p.customers.filter(c => c.status === 'BELUM LUNAS').length;

    summaryRows.push([
      idx + 1,
      cleanPeriode,
      p.sourceLabel,
      p.customers.length,
      lunasCount,
      belumLunasCount,
      totalPakai,
      totalTagihan,
      totalKas,
      totalSisa
    ]);
  });

  const wsSummary = XLSX.utils.aoa_to_sheet(sanitizeExcelRows(summaryRows));
  wsSummary['!cols'] = [
    { wch: 5 },
    { wch: 18 },
    { wch: 24 },
    { wch: 14 },
    { wch: 15 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 }
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan Semua Bulan');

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

    let rekapName = sanitizeSheetName(cleanPeriode, 'Periode');
    let suffix = 2;
    while (usedSheetNames.has(rekapName)) {
      rekapName = sanitizeSheetName(`${cleanPeriode}_${suffix}`, 'Periode');
      suffix++;
    }
    usedSheetNames.add(rekapName);

    // Combine rekap and transactions cleanly or add separate sheets
    const combinedRows: unknown[][] = [
      ...rekapRows,
      [],
      [],
      ...trxRows
    ];
    const ws = XLSX.utils.aoa_to_sheet(combinedRows);
    ws['!cols'] = [
      { wch: 5 },
      { wch: 22 },
      { wch: 24 },
      { wch: 12 },
      { wch: 22 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
      { wch: 15 },
      { wch: 14 },
      { wch: 15 },
      { wch: 26 }
    ];
    XLSX.utils.book_append_sheet(wb, ws, rekapName);
  });

  XLSX.writeFile(wb, `Laporan_Lengkap_Semua_Bulan_${namaUsaha.replace(/\s+/g, '_')}.xlsx`);
}
