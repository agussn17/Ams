import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../types';
import { formatPeriode, formatTanggal, formatRupiah, formatNumber, isRevisionLogMethod, sanitizeFileNameSegment } from './formatters';
import { filterTransactionsByPeriod } from './periodReports';

export interface PdfExportOptions {
  subtitle?: string;
}

export function exportLaporanToPDF(
  settings: SystemSettings,
  customers: Customer[],
  meterRecords: MeterRecord[],
  transactions: PaymentTransaction[],
  options?: PdfExportOptions
) {
  // Create jsPDF instance in A4 landscape for complete column visibility
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
  const periodTransactions = filterTransactionsByPeriod(transactions, displayPeriode);
  const activeTransactions = periodTransactions.filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode));
  const totalPemakaian = meterRecords.reduce((acc, m) => acc + (m.pemakaian || 0), 0);
  const totalBiayaAir = meterRecords.reduce((acc, m) => acc + (m.biayaAir || 0), 0);
  const totalTunggakanLalu = meterRecords.reduce((acc, m) => acc + (m.tunggakanLalu || 0), 0);
  const totalTagihan = meterRecords.reduce((acc, m) => acc + Math.max(0, m.totalTagihan || 0), 0);
  const totalTerbayarMeter = meterRecords.reduce((acc, m) => acc + Math.max(0, m.terbayar || 0), 0);
  const totalKasMasuk = activeTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
  const totalSisaPiutang = meterRecords.reduce((acc, m) => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? Math.max(0, cust.tunggakan || 0) : Math.max(0, m.sisaTagihan ?? m.totalTagihan ?? 0);
    return acc + sisa;
  }, 0);
  const lunasCount = meterRecords.filter(m => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? Math.max(0, Number(cust.tunggakan) || 0) : Math.max(0, Number(m.sisaTagihan ?? m.totalTagihan ?? 0) || 0);
    return sisa <= 0;
  }).length;
  const belumLunasCount = meterRecords.length - lunasCount;

  // Title & Header Information
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text(settings.namaUsaha.toUpperCase(), 14, 15);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105); // slate-600
  doc.text(`${settings.alamatUsaha} | Telp/WA: ${settings.kontakHp}`, 14, 20);

  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(2, 132, 199); // sky-600
  doc.text(`LAPORAN REKAPITULASI TAGIHAN AIR - PERIODE ${displayPeriode.toUpperCase()}`, 14, 27);

  if (options?.subtitle) {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    doc.text(options.subtitle, 283, 27, { align: 'right' });
  }

  // Line separator
  doc.setDrawColor(203, 213, 225); // slate-300
  doc.setLineWidth(0.5);
  doc.line(14, 30.5, 283, 30.5);

  // Summary Metrics Box
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);

  const isReconstructed = Boolean(options?.subtitle && /rekonstruksi/i.test(options.subtitle));
  const summaryY = 35.5;
  doc.text(`Tarif Air: ${formatRupiah(settings.tarifDefault)} / m3`, 14, summaryY);
  doc.text(`Total Pelanggan: ${customers.length} Warga (${lunasCount} Lunas, ${belumLunasCount} Belum Lunas)`, 72, summaryY);
  doc.text(`Total Pemakaian: ${isReconstructed ? '-' : `${formatNumber(totalPemakaian)} m3`}`, 182, summaryY);

  doc.text(`Total Tagihan: ${formatRupiah(totalTagihan)}`, 14, summaryY + 5);
  doc.text(`Kas Diterima (${activeTransactions.length} Trx): ${formatRupiah(totalKasMasuk)}`, 72, summaryY + 5);
  doc.text(`Sisa Piutang: ${formatRupiah(totalSisaPiutang)}`, 182, summaryY + 5);

  if (isReconstructed) {
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(180, 83, 9);
    doc.text(
      "Catatan: Kolom Pemakaian (m3) dan Biaya Air tidak tersedia (ditandai '-') karena laporan direkonstruksi dari riwayat pembayaran tanpa snapshot arsip tutup periode.",
      14,
      summaryY + 9.5
    );
  }

  // Prepare table data
  const tableData = meterRecords.map((m, index) => {
    const cust = customers.find(c => c.id === m.id);
    const sisa = cust ? Math.max(0, Number(cust.tunggakan) || 0) : Math.max(0, Number(m.sisaTagihan ?? m.totalTagihan ?? 0) || 0);
    const status = sisa <= 0 ? 'LUNAS' : 'BELUM LUNAS';

    return [
      (index + 1).toString(),
      m.id,
      m.nama,
      formatNumber(m.meterLalu),
      m.isRecorded || m.meterKini > 0 ? formatNumber(m.meterKini) : '-',
      isReconstructed ? '-' : ((m.isRecorded || m.meterKini > 0) && m.pemakaian > 0 ? formatNumber(m.pemakaian) : '0'),
      isReconstructed ? '-' : formatRupiah(m.biayaAir),
      formatRupiah(m.tunggakanLalu),
      formatRupiah(m.totalTagihan),
      formatRupiah(m.terbayar || 0),
      formatRupiah(sisa),
      status
    ];
  });

  // Add autoTable
  autoTable(doc, {
    startY: isReconstructed ? 49.5 : 45,
    head: [[
      'No',
      'ID',
      'Nama Pelanggan',
      'M. Lalu',
      'M. Kini',
      'Pakai (m3)',
      'Biaya Air',
      'Tunggakan Lalu',
      'Total Tagihan',
      'Terbayar',
      'Sisa Piutang',
      'Status'
    ]],
    body: tableData,
    foot: [[
      '',
      '',
      'TOTAL KESELURUHAN',
      '',
      '',
      isReconstructed ? '-' : `${formatNumber(totalPemakaian)} m3`,
      isReconstructed ? '-' : formatRupiah(totalBiayaAir),
      formatRupiah(totalTunggakanLalu),
      formatRupiah(totalTagihan),
      formatRupiah(totalTerbayarMeter),
      formatRupiah(totalSisaPiutang),
      ''
    ]],
    theme: 'grid',
    styles: {
      fontSize: 7.8,
      cellPadding: 2,
      font: 'helvetica'
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center'
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold'
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      1: { halign: 'center', cellWidth: 14 },
      2: { cellWidth: 36 },
      3: { halign: 'right', cellWidth: 16 },
      4: { halign: 'right', cellWidth: 16 },
      5: { halign: 'right', cellWidth: 18 },
      6: { halign: 'right', cellWidth: 25 },
      7: { halign: 'right', cellWidth: 25 },
      8: { halign: 'right', cellWidth: 25 },
      9: { halign: 'right', cellWidth: 25 },
      10: { halign: 'right', cellWidth: 25 },
      11: { halign: 'center', cellWidth: 24 }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 11) {
        if (data.cell.raw === 'LUNAS') {
          data.cell.styles.textColor = [16, 185, 129]; // emerald
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.textColor = [225, 29, 72]; // rose
          data.cell.styles.fontStyle = 'bold';
        }
      }
    }
  });

  // Add payment transaction breakdown table below if there are active transactions in this period
  if (activeTransactions.length > 0) {
    const prevFinalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 140;
    const nextStartY = prevFinalY > 155 ? 20 : prevFinalY + 10;
    if (prevFinalY > 155) {
      doc.addPage();
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`RINCIAN TRANSAKSI PEMBAYARAN MASUK - ${displayPeriode.toUpperCase()}`, 14, nextStartY);

    autoTable(doc, {
      startY: nextStartY + 3.5,
      head: [[
        'No',
        'No Transaksi',
        'Tanggal',
        'ID',
        'Nama Pelanggan',
        'Jumlah Bayar',
        'Sisa Tunggakan',
        'Metode',
        'Status',
        'Kasir / Keterangan'
      ]],
      body: activeTransactions.map((t, idx) => [
        (idx + 1).toString(),
        t.noTransaksi,
        formatTanggal(t.tanggal),
        t.idPelanggan,
        t.namaPelanggan,
        formatRupiah(t.jumlahBayar),
        formatRupiah(t.sisaTunggakan),
        t.metode,
        t.statusPembayaran,
        `${t.kasir} - ${t.keterangan}`
      ]),
      foot: [[
        '',
        '',
        '',
        '',
        'TOTAL KAS MASUK',
        formatRupiah(totalKasMasuk),
        '',
        '',
        '',
        `${activeTransactions.length} Transaksi`
      ]],
      theme: 'grid',
      styles: {
        fontSize: 7.5,
        cellPadding: 2,
        font: 'helvetica'
      },
      headStyles: {
        fillColor: [3, 105, 161],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        halign: 'center'
      },
      footStyles: {
        fillColor: [236, 253, 245],
        textColor: [6, 95, 70],
        fontStyle: 'bold'
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 9 },
        1: { cellWidth: 34 },
        2: { cellWidth: 30 },
        3: { halign: 'center', cellWidth: 14 },
        4: { cellWidth: 34 },
        5: { halign: 'right', cellWidth: 26 },
        6: { halign: 'right', cellWidth: 26 },
        7: { halign: 'center', cellWidth: 18 },
        8: { halign: 'center', cellWidth: 20 },
        9: { cellWidth: 48 }
      }
    });
  }

  // Save the PDF directly to user's device
  const safeUsaha = sanitizeFileNameSegment(settings.namaUsaha, 'AIR');
  const safePeriode = sanitizeFileNameSegment(displayPeriode, 'Periode');
  const filename = `Laporan_Air_${safeUsaha}_${safePeriode}.pdf`;
  doc.save(filename);
}
