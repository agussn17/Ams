/**
 * ====================================================================
 * 💧 AIR Management System - File: Setup.gs
 * Konfigurasi Awal: Distribusi Air (Periode dinamis Asia/Jakarta)
 * Tarif Aktif: Rp 19.000 / m³
 * ====================================================================
 * Fungsi otomatis untuk membuat dan memformat seluruh Sheet sistem
 * (SETTING, DATA PELANGGAN, INPUT METER, PEMBAYARAN, RIWAYAT PEMBAYARAN,
 * LAPORAN, DASHBOARD, USERS, AUDIT_LOG, PENGAJUAN_REVISI).
 *
 * Keamanan:
 * - setupSemuaSheet() / setupSheet*() TIDAK menghapus sheet yang sudah
 *   berisi data (getLastRow() > 1 hanya memformat header & lebar kolom).
 * - Untuk menghapus seluruh data dan memulai ulang, gunakan fungsi terpisah
 *   resetTotalDenganKonfirmasi() yang mewajibkan frasa "HAPUS SEMUA DATA"
 *   dan membuat backup Drive BACKUP_AIR_RESET_yyyyMMdd-HHmmss terlebih dahulu.
 * ====================================================================
 */

function getPeriodeSaatIniJakarta_() {
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  var ym = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM").split("-");
  var idx = parseInt(ym[1], 10) - 1;
  return (bulanId[idx] || ym[1]) + " " + ym[0];
}

function setupSemuaSheetInternal_(forceReset) {
  var isForce = forceReset === true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  setupSheetSetting(ss, isForce);
  setupSheetDataPelanggan(ss, isForce);
  setupSheetInputMeter(ss, isForce);
  setupSheetPembayaran(ss, isForce);
  setupSheetRiwayatPembayaran(ss, isForce);
  setupSheetLaporan(ss, isForce);
  setupSheetDashboard(ss, isForce);
  // AMS-19: pertahankan USERS, AUDIT_LOG, PENGAJUAN_REVISI, dan arsip periode saat reset operasional dari menu Sheet.
  setupSheetUsers(ss, false);
  setupSheetAuditLog(ss, false);
  setupSheetPengajuanRevisi(ss, false);
  SpreadsheetApp.flush();
}

function setupSemuaSheet() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    try {
      SpreadsheetApp.getUi().alert(
        "⏳ Sistem Sedang Sibuk",
        "Operasi setup atau sinkronisasi lain sedang berjalan. Silakan coba beberapa saat lagi.",
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (errBusyUi) {}
    return;
  }
  try {
    setupSemuaSheetInternal_(false);
  } finally {
    lock.releaseLock();
  }
  try {
    SpreadsheetApp.getUi().alert(
      "✅ Sukses Setup Sistem!",
      "Struktur sheet AIR Management System (termasuk USERS dan AUDIT_LOG) telah diperiksa & diformat. Sheet yang sudah berisi data tetap dipertahankan tanpa dihapus.",
      SpreadsheetApp.getUi().ButtonSet.OK
    );
  } catch (errUi) {}
}

function resetTotalDenganKonfirmasi() {
  var ui = SpreadsheetApp.getUi();
  var promptRes = ui.prompt(
    "⚠️ RESET TOTAL SEMUA DATA",
    "PERINGATAN: Tindakan ini akan MENGHAPUS seluruh data pada semua sheet dan mengembalikannya ke kondisi kosong awal.\n\n" +
    "Sebelum menghapus, sistem akan membuat backup otomatis di Google Drive.\n" +
    "Ketik persis kalimat berikut untuk melanjutkan:\n\nHAPUS SEMUA DATA",
    ui.ButtonSet.OK_CANCEL
  );

  if (promptRes.getSelectedButton() !== ui.Button.OK) {
    return { success: false, cancelled: true, message: "Reset dibatalkan." };
  }
  if (String(promptRes.getResponseText() || "").trim() !== "HAPUS SEMUA DATA") {
    ui.alert("❌ Reset Dibatalkan", "Frasa konfirmasi tidak cocok. Tidak ada data yang dihapus.", ui.ButtonSet.OK);
    return { success: false, cancelled: true, message: "Frasa konfirmasi tidak cocok." };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    ui.alert(
      "⏳ Reset Ditunda",
      "Operasi lain sedang mengakses spreadsheet. Tidak ada data yang dihapus; silakan coba lagi setelah selesai.",
      ui.ButtonSet.OK
    );
    return { success: false, message: "Sistem sedang sibuk memproses operasi lain." };
  }

  var backupName = "";
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var stamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    backupName = "BACKUP_AIR_RESET_" + stamp;
    var backupCopy = null;
    try {
      backupCopy = typeof buatBackupSpreadsheet_ === "function"
        ? buatBackupSpreadsheet_(ss, backupName, "Reset")
        : DriveApp.getFileById(ss.getId()).makeCopy(backupName);
      bersihkanSheetUsersPadaBackup_(backupCopy);
    } catch (errBackup) {
      if (backupCopy && backupCopy.setTrashed) {
        try { backupCopy.setTrashed(true); } catch (eTrashBackup) {}
      }
      ui.alert(
        "❌ Reset Dibatalkan!",
        "Gagal membuat salinan backup Drive yang aman (" + errBackup + "). Tidak ada data yang dihapus.",
        ui.ButtonSet.OK
      );
      return { success: false, message: "Gagal membuat backup Drive: " + errBackup };
    }

    setupSemuaSheetInternal_(true);

    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    if (typeof tulisAudit_ === "function") {
      try {
        tulisAudit_({
          username: "sheet-owner",
          role: "admin",
          aksi: "resetTotalDenganKonfirmasi",
          entityType: "SYSTEM",
          entityId: ss.getId(),
          sebelum: "",
          sesudah: "RESET_TOTAL",
          alasan: "Konfirmasi HAPUS SEMUA DATA",
          meta: { backupName: backupName }
        });
      } catch (errAudit) {}
    }
  } finally {
    lock.releaseLock();
  }

  ui.alert(
    "✅ Reset Total Selesai",
    "Backup Drive berhasil dibuat dengan nama:\n" + backupName + "\n\nSeluruh sheet telah dikembalikan ke kondisi awal kosong.",
    ui.ButtonSet.OK
  );
  return { success: true, backupName: backupName };
}

// -------------------------------------------------------------
// 1. SETUP SHEET: SETTING (SETTING!A1:B9)
// -------------------------------------------------------------
function setupSheetSetting(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "SETTING");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;

  if (!hasData) {
    sheet.clear();
    var settingData = [
      ["Tarif Default", 19000],
      ["Nama Usaha", "Distribusi Air"],
      ["Periode Aktif", getPeriodeSaatIniJakarta_()],
      ["Alamat Usaha", "Wilayah Operasional Distribusi Air"],
      ["Kontak / No WA", "081234567890"],
      ["Catatan Struk", "Terima kasih."],
      ["Rekening Kasir", "Kasir Tunai / Rekening Operasional"],
      ["Batas Lonjakan Pemakaian (m³)", 40],
      ["Batas Selisih Rekonsiliasi", 50000]
    ];
    sheet.getRange("B3").setNumberFormat("@");
    sheet.getRange(1, 1, settingData.length, 2).setValues(settingData);
  } else {
    if (sheet.getMaxRows() < 9) {
      sheet.insertRowsAfter(sheet.getMaxRows(), 9 - sheet.getMaxRows());
    }
    if (String(sheet.getRange("A8").getValue() || "").trim() === "") {
      sheet.getRange("A8").setValue("Batas Lonjakan Pemakaian (m³)");
    }
    var b8Val = sheet.getRange("B8").getValue();
    if (b8Val === "" || b8Val === null || b8Val === undefined) {
      sheet.getRange("B8").setValue(40);
    }
    if (String(sheet.getRange("A9").getValue() || "").trim() === "") {
      sheet.getRange("A9").setValue("Batas Selisih Rekonsiliasi");
    }
    var b9Val = sheet.getRange("B9").getValue();
    if (b9Val === "" || b9Val === null || b9Val === undefined) {
      sheet.getRange("B9").setValue(50000);
    }
  }

  // Format visual
  sheet.getRange("A1:A9").setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8");
  sheet.getRange("B1").setNumberFormat("Rp #,##0");
  sheet.getRange("B3").setNumberFormat("@");
  sheet.getRange("B5").setNumberFormat("@");
  sheet.getRange("B8").setNumberFormat("#,##0");
  sheet.getRange("B9").setNumberFormat("Rp #,##0");
  sheet.getRange("B1:B9").setBackground("#f8fafc");

  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 340);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 2. SETUP SHEET: DATA PELANGGAN
// Kolom: A=ID, B=Nama Pelanggan, C=Meter Awal, D=Tunggakan, E=Status
// -------------------------------------------------------------
function setupSheetDataPelanggan(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "DATA PELANGGAN");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [["ID", "Nama Pelanggan", "Meter Awal", "Tunggakan", "Status"]];

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:E1").setValues(headers);
    // Data Awal Pelanggan (kosong - diisi dari aplikasi web)
    var customerData = [];
    if (customerData.length > 0) {
      sheet.getRange(2, 1, customerData.length, 1).setNumberFormat("@");
      sheet.getRange(2, 1, customerData.length, 5).setValues(customerData);
    }
  } else {
    var existingH = sheet.getRange("A1:E1").getValues()[0];
    for (var chIdx = 0; chIdx < headers[0].length; chIdx++) {
      if (String(existingH[chIdx] || "").trim() === "") {
        sheet.getRange(1, chIdx + 1).setValue(headers[0][chIdx]);
      }
    }
  }

  sheet.getRange("A1:E1")
    .setFontWeight("bold")
    .setBackground("#0284c7")
    .setFontColor("#ffffff")
    .setHorizontalAlignment("center");

  var lastRow = Math.max(100, sheet.getLastRow());
  sheet.getRange("A2:A" + lastRow).setNumberFormat("@");
  sheet.getRange("C2:C" + lastRow).setNumberFormat("#,##0");
  sheet.getRange("D2:D" + lastRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A2:A" + lastRow).setHorizontalAlignment("center");
  sheet.getRange("E2:E" + lastRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 100);
  sheet.setColumnWidth(2, 220);
  sheet.setColumnWidth(3, 130);
  sheet.setColumnWidth(4, 150);
  sheet.setColumnWidth(5, 140);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 3. SETUP SHEET: INPUT METER
// -------------------------------------------------------------
function setupSheetInputMeter(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "INPUT METER");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "ID", "Nama Pelanggan", "Meter Lalu", "Meter Kini",
    "Pemakaian (m³)", "Tarif", "Biaya Air", "Tunggakan Lalu",
    "Total Tagihan", "Status", "LINK FOTO"
  ]];

  if (sheet.getMaxColumns() < 11) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 11 - sheet.getMaxColumns());
  }

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:K1").setValues(headers);
    // Data Input Meter Awal (kosong)
    var meterData = [];
    if (meterData.length > 0) {
      sheet.getRange(2, 1, meterData.length, 1).setNumberFormat("@");
      sheet.getRange(2, 1, meterData.length, meterData[0].length).setValues(meterData);
      var statusFormulas = [];
      for (var statusIdx = 0; statusIdx < meterData.length; statusIdx++) {
        var statusRow = statusIdx + 2;
        statusFormulas.push([
          '=IF(D' + statusRow + '=""; IF(H' + statusRow + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + statusRow + '<=0; IF(H' + statusRow + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))'
        ]);
      }
      sheet.getRange(2, 10, statusFormulas.length, 1).setFormulas(statusFormulas);
    }
  } else {
    var existingH = sheet.getRange("A1:K1").getValues()[0];
    for (var mhIdx = 0; mhIdx < headers[0].length; mhIdx++) {
      if (String(existingH[mhIdx] || "").trim() === "") {
        sheet.getRange(1, mhIdx + 1).setValue(headers[0][mhIdx]);
      }
    }
  }

  sheet.getRange("A1:K1")
    .setFontWeight("bold")
    .setBackground("#0369a1")
    .setFontColor("#ffffff")
    .setHorizontalAlignment("center");

  var lastRow = Math.max(100, sheet.getLastRow());
  sheet.getRange("A2:A" + lastRow).setNumberFormat("@");
  sheet.getRange("C2:E" + lastRow).setNumberFormat("#,##0");
  sheet.getRange("F2:I" + lastRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A2:A" + lastRow).setHorizontalAlignment("center");
  sheet.getRange("J2:J" + lastRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 90);
  sheet.setColumnWidth(2, 200);
  sheet.setColumnWidth(3, 110);
  sheet.setColumnWidth(4, 110);
  sheet.setColumnWidth(5, 130);
  sheet.setColumnWidth(6, 120);
  sheet.setColumnWidth(7, 140);
  sheet.setColumnWidth(8, 140);
  sheet.setColumnWidth(9, 150);
  sheet.setColumnWidth(10, 140);
  sheet.setColumnWidth(11, 220);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 4. SETUP SHEET: PEMBAYARAN
// -------------------------------------------------------------
function setupSheetPembayaran(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "PEMBAYARAN");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "No Transaksi", "Tanggal", "ID Pelanggan", "Nama Pelanggan",
    "Total Tagihan", "Jumlah Bayar", "Sisa Tunggakan", "Status Pembayaran", "Keterangan / Kasir"
  ]];

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:I1").setValues(headers);
    var sample = [];
    var initRows = Math.max(100, sample.length + 1);
    sheet.getRange("B2:B" + initRows).setNumberFormat("@");
    if (sample.length > 0) {
      sheet.getRange(2, 1, sample.length, 9).setValues(sample);
    }
  } else {
    var existingH = sheet.getRange("A1:I1").getValues()[0];
    for (var phIdx = 0; phIdx < headers[0].length; phIdx++) {
      if (String(existingH[phIdx] || "").trim() === "") {
        sheet.getRange(1, phIdx + 1).setValue(headers[0][phIdx]);
      }
    }
  }

  sheet.getRange("A1:I1")
    .setFontWeight("bold")
    .setBackground("#059669")
    .setFontColor("#ffffff")
    .setHorizontalAlignment("center");

  var lastRow = Math.max(100, sheet.getLastRow());
  sheet.getRange("A2:C" + lastRow).setNumberFormat("@");
  sheet.getRange("E2:G" + lastRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A2:C" + lastRow).setHorizontalAlignment("center");
  sheet.getRange("H2:H" + lastRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 160);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 110);
  sheet.setColumnWidth(4, 200);
  sheet.setColumnWidth(5, 140);
  sheet.setColumnWidth(6, 140);
  sheet.setColumnWidth(7, 140);
  sheet.setColumnWidth(8, 150);
  sheet.setColumnWidth(9, 200);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 5. SETUP SHEET: RIWAYAT PEMBAYARAN (A:L)
// -------------------------------------------------------------
function setupSheetRiwayatPembayaran(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "RIWAYAT PEMBAYARAN");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "ID Transaksi", "Tanggal & Waktu", "ID Pelanggan", "Nama Pelanggan",
    "Jumlah Bayar", "Sisa Tunggakan", "Metode", "Petugas / Kasir",
    "SERVER_TS", "CLIENT_TS", "CATATAN", "KASIR_USERNAME"
  ]];

  if (sheet.getMaxColumns() < 12) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 12 - sheet.getMaxColumns());
  }

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:L1").setValues(headers);
    var txData = [];
    var initRows = Math.max(100, txData.length + 1);
    sheet.getRange("B2:B" + initRows).setNumberFormat("@");
    if (txData.length > 0) {
      var txColCount = Array.isArray(txData[0]) ? Math.min(12, txData[0].length) : 8;
      sheet.getRange(2, 1, txData.length, txColCount).setValues(txData);
    }
  } else {
    var existingH = sheet.getRange("A1:L1").getValues()[0];
    for (var colIdx = 0; colIdx < headers[0].length; colIdx++) {
      if (String(existingH[colIdx] || "").trim() === "") {
        sheet.getRange(1, colIdx + 1).setValue(headers[0][colIdx]);
      }
    }
  }

  sheet.getRange("A1:L1")
    .setFontWeight("bold")
    .setBackground("#475569")
    .setFontColor("#ffffff")
    .setHorizontalAlignment("center");

  var lastRow = Math.max(100, sheet.getLastRow());
  sheet.getRange("A2:C" + lastRow).setNumberFormat("@");
  sheet.getRange("I2:J" + lastRow).setNumberFormat("@");
  sheet.getRange("E2:F" + lastRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A2:C" + lastRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 160);
  sheet.setColumnWidth(2, 160);
  sheet.setColumnWidth(3, 110);
  sheet.setColumnWidth(4, 200);
  sheet.setColumnWidth(5, 140);
  sheet.setColumnWidth(6, 140);
  sheet.setColumnWidth(7, 120);
  sheet.setColumnWidth(8, 160);
  sheet.setColumnWidth(9, 175);
  sheet.setColumnWidth(10, 175);
  sheet.setColumnWidth(11, 240);
  sheet.setColumnWidth(12, 150);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 6. SETUP SHEET: LAPORAN
// -------------------------------------------------------------
function setupSheetLaporan(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "LAPORAN");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "ID", "Nama Pelanggan", "Pemakaian (m³)", "Biaya Air", "Tunggakan Lalu", "Total Tagihan", "Status"
  ]];

  var sheetInput = ss.getSheetByName("INPUT METER");
  var maxReportRow = Math.max(1001, sheetInput ? sheetInput.getLastRow() + 100 : 1001);

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1").setValue("LAPORAN DISTRIBUSI AIR & KEUANGAN");
    sheet.getRange("A2").setFormula('=CONCATENATE("Nama Usaha: "; SETTING!$B$2; " | Periode: "; SETTING!$B$3)');
    sheet.getRange("A4:G4").setValues(headers);

    // Sediakan kapasitas laporan dinamis (minimal 1000 pelanggan).
    var laporanFormulas = [];
    for (var row = 2; row <= maxReportRow; row++) {
      laporanFormulas.push([
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$A:$A; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$B:$B; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$E:$E; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$G:$G; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$H:$H; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$I:$I; ROW()-3)); \"\")",
        "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$J:$J; ROW()-3)); \"\")"
      ]);
    }
    sheet.getRange(5, 1, laporanFormulas.length, 7).setFormulas(laporanFormulas);
  } else {
    if (String(sheet.getRange("A1").getValue() || "").trim() === "") {
      sheet.getRange("A1").setValue("LAPORAN DISTRIBUSI AIR & KEUANGAN");
    }
    var a2Cell = sheet.getRange("A2");
    if (String(a2Cell.getValue() || "").trim() === "" && String(a2Cell.getFormula ? a2Cell.getFormula() : "").trim() === "") {
      a2Cell.setFormula('=CONCATENATE("Nama Usaha: "; SETTING!$B$2; " | Periode: "; SETTING!$B$3)');
    }
    var existingLapH = sheet.getRange("A4:G4").getValues()[0];
    for (var lhIdx = 0; lhIdx < headers[0].length; lhIdx++) {
      if (String(existingLapH[lhIdx] || "").trim() === "") {
        sheet.getRange(4, lhIdx + 1).setValue(headers[0][lhIdx]);
      }
    }
    if (sheet.getLastRow() < 5) {
      ensureLaporanRowCapacity_(ss, maxReportRow);
    }
  }

  sheet.getRange("A1").setFontWeight("bold").setFontSize(14);
  sheet.getRange("A4:G4")
    .setFontWeight("bold")
    .setBackground("#1e293b")
    .setFontColor("#38bdf8")
    .setHorizontalAlignment("center");

  var lastReportRow = Math.max(maxReportRow + 3, sheet.getLastRow());
  sheet.getRange("C5:C" + lastReportRow).setNumberFormat("#,##0");
  sheet.getRange("D5:F" + lastReportRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A5:A" + lastReportRow).setHorizontalAlignment("center");
  sheet.getRange("G5:G" + lastReportRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 100);
  sheet.setColumnWidth(2, 220);
  sheet.setColumnWidth(3, 130);
  sheet.setColumnWidth(4, 140);
  sheet.setColumnWidth(5, 140);
  sheet.setColumnWidth(6, 150);
  sheet.setColumnWidth(7, 140);
  applyWarningOnlyProtection_(sheet);
}

function ensureLaporanRowCapacity_(ss, targetInputRow) {
  if (!ss) return;
  var target = Math.floor(Number(targetInputRow) || 0);
  if (target < 2) return;
  var sheet = ss.getSheetByName("LAPORAN");
  if (!sheet) return;
  var lastRow = sheet.getLastRow();
  var currentMaxInputRow = lastRow >= 5 ? (lastRow - 3) : 1;
  if (target <= currentMaxInputRow) return;

  var startInputRow = currentMaxInputRow + 1;
  var formulas = [];
  for (var row = startInputRow; row <= target; row++) {
    formulas.push([
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$A:$A; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$B:$B; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$E:$E; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$G:$G; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$H:$H; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$I:$I; ROW()-3)); \"\")",
      "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$J:$J; ROW()-3)); \"\")"
    ]);
  }
  var startReportRow = startInputRow + 3;
  var endReportRow = target + 3;
  sheet.getRange(startReportRow, 1, formulas.length, 7).setFormulas(formulas);
  sheet.getRange("C" + startReportRow + ":C" + endReportRow).setNumberFormat("#,##0");
  sheet.getRange("D" + startReportRow + ":F" + endReportRow).setNumberFormat("Rp #,##0");
  sheet.getRange("A" + startReportRow + ":A" + endReportRow).setHorizontalAlignment("center");
  sheet.getRange("G" + startReportRow + ":G" + endReportRow).setHorizontalAlignment("center");
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 7. SETUP SHEET: DASHBOARD
// -------------------------------------------------------------
function setupSheetDashboard(ss, forceReset) {
  var sheet = getOrCreateSheet(ss, "DASHBOARD");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;

  var exprY = 'IF(ISNUMBER(SETTING!$B$3);YEAR(SETTING!$B$3);IF(ISNUMBER(FIND("-";TRIM(SETTING!$B$3)));VALUE(LEFT(TRIM(SETTING!$B$3);4));VALUE(RIGHT(TRIM(SETTING!$B$3);4))))';
  var exprM = 'IF(ISNUMBER(SETTING!$B$3);MONTH(SETTING!$B$3);IF(ISNUMBER(FIND("-";TRIM(SETTING!$B$3)));VALUE(MID(TRIM(SETTING!$B$3);FIND("-";TRIM(SETTING!$B$3))+1;2));SWITCH(IFERROR(LOWER(TRIM(LEFT(TRIM(SETTING!$B$3);FIND(" ";TRIM(SETTING!$B$3))-1)));"");"januari";1;"jan";1;"january";1;"februari";2;"feb";2;"february";2;"maret";3;"mar";3;"march";3;"april";4;"apr";4;"mei";5;"may";5;"juni";6;"jun";6;"june";6;"juli";7;"jul";7;"july";7;"agustus";8;"agu";8;"ags";8;"aug";8;"august";8;"september";9;"sep";9;"sept";9;"oktober";10;"okt";10;"oct";10;"october";10;"november";11;"nov";11;"nopember";11;"desember";12;"des";12;"dec";12;"december";12;MONTH(TODAY()))))';
  var kasMasukFormula =
    '=IFERROR(' +
    'SUMPRODUCT((IFERROR(TEXT(\'RIWAYAT PEMBAYARAN\'!$B$2:$B;"yyyy-mm");LEFT(TO_TEXT(\'RIWAYAT PEMBAYARAN\'!$B$2:$B);7))=(' + exprY + '&"-"&TEXT(' + exprM + ';"00")))*IFERROR(VALUE(\'RIWAYAT PEMBAYARAN\'!$E$2:$E);0)*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"DIBATALKAN")*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"REVISI METER")*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"REVISI PEMBAYARAN"))' +
    ';0)';

  var kpiLabels = [
    ["Tarif Aktif", "=IFERROR(SETTING!$B$1; 0)"],
    ["Periode Aktif", "=IFERROR(SETTING!$B$3; \"-\")"],
    ["Total Pelanggan", "=IFERROR(COUNTA('DATA PELANGGAN'!A2:A); 0)"],
    ["Total Pemakaian Air (m³)", "=IFERROR(SUM('INPUT METER'!E2:E); 0)"],
    ["Total Tagihan Berjalan", "=IFERROR(SUM('INPUT METER'!I2:I); 0)"],
    ["Total Kas Masuk (Periode Aktif)", kasMasukFormula],
    ["Total Sisa Tunggakan", "=IFERROR(SUM('DATA PELANGGAN'!D2:D); 0)"]
  ];

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:F1").merge().setValue("💧 AIR MANAGEMENT SYSTEM - DASHBOARD RINGKASAN");

    for (var i = 0; i < kpiLabels.length; i++) {
      var r = 3 + i * 2;
      sheet.getRange(r, 1, 1, 2).merge().setValue(kpiLabels[i][0])
        .setFontWeight("bold").setBackground("#e2e8f0").setHorizontalAlignment("left");
      sheet.getRange(r + 1, 1, 1, 2).merge().setValue(kpiLabels[i][1])
        .setFontWeight("bold").setFontSize(13).setBackground("#ffffff").setFontColor("#0369a1");
    }
  } else {
    for (var kd = 0; kd < kpiLabels.length; kd++) {
      var kr = 3 + kd * 2;
      var kValCell = sheet.getRange(kr + 1, 1);
      var kHasVal = String(kValCell.getValue() || "").trim() !== "";
      var kHasFormula = String(kValCell.getFormula ? kValCell.getFormula() : "").trim() !== "";
      if (!kHasVal && !kHasFormula) {
        if (String(sheet.getRange(kr, 1).getValue() || "").trim() === "") {
          sheet.getRange(kr, 1, 1, 2).merge().setValue(kpiLabels[kd][0])
            .setFontWeight("bold").setBackground("#e2e8f0").setHorizontalAlignment("left");
        }
        sheet.getRange(kr + 1, 1, 1, 2).merge().setValue(kpiLabels[kd][1])
          .setFontWeight("bold").setFontSize(13).setBackground("#ffffff").setFontColor("#0369a1");
      }
    }
  }

  sheet.getRange("A1:F1")
    .setFontWeight("bold").setFontSize(16).setBackground("#0284c7").setFontColor("#ffffff")
    .setHorizontalAlignment("center");

  sheet.getRange("A4").setNumberFormat("Rp #,##0");
  sheet.getRange("A6").setNumberFormat("@");
  sheet.getRange("A8").setNumberFormat("#,##0");
  sheet.getRange("A10").setNumberFormat("#,##0 \"m³\"");
  sheet.getRange("A12").setNumberFormat("Rp #,##0");
  sheet.getRange("A14").setNumberFormat("Rp #,##0");
  sheet.getRange("A16").setNumberFormat("Rp #,##0");

  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 180);
  applyWarningOnlyProtection_(sheet);
}

// -------------------------------------------------------------
// 8. SETUP SHEET: USERS (Login & Hak Akses: admin / petugas / pencatat)
// Kolom: A=ID, B=Username, C=Password, D=Role, E=Nama Lengkap, F=LAST_ACTIVE
// -------------------------------------------------------------
function setupSheetUsers(ss, forceReset) {
  if (!ss) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  var sheet = getOrCreateSheet(ss, "USERS");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [["ID", "Username", "Password", "Role", "Nama Lengkap", "LAST_ACTIVE"]];

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:F1").setValues(headers);
  } else {
    var existingH = sheet.getRange("A1:F1").getValues()[0];
    for (var i = 0; i < headers[0].length; i++) {
      if (String(existingH[i] || "").trim() === "") {
        sheet.getRange(1, i + 1).setValue(headers[0][i]);
      }
    }
  }

  sheet.getRange("A1:F1")
    .setFontWeight("bold")
    .setBackground("#0f172a")
    .setFontColor("#38bdf8")
    .setHorizontalAlignment("center");

  var lastRow = Math.max(100, sheet.getLastRow());
  sheet.getRange("A2:F" + lastRow).setNumberFormat("@");
  sheet.getRange("A2:A" + lastRow).setHorizontalAlignment("center");
  sheet.getRange("D2:D" + lastRow).setHorizontalAlignment("center");

  sheet.setColumnWidth(1, 90);
  sheet.setColumnWidth(2, 180);
  sheet.setColumnWidth(3, 260);
  sheet.setColumnWidth(4, 120);
  sheet.setColumnWidth(5, 220);
  sheet.setColumnWidth(6, 180);

  applyRestrictedSheetProtection_(sheet);
}

// -------------------------------------------------------------
// 9. SETUP SHEET: AUDIT_LOG (11 kolom)
// -------------------------------------------------------------
function setupSheetAuditLog(ss, forceReset) {
  if (!ss) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  var sheet = getOrCreateSheet(ss, "AUDIT_LOG");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "Timestamp", "RequestId", "Username", "Role", "Aksi",
    "EntityType", "EntityId", "Sebelum", "Sesudah", "Alasan", "Meta"
  ]];

  if (sheet.getMaxColumns() < 11) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 11 - sheet.getMaxColumns());
  }

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:K1").setValues(headers);
  } else {
    var existingH = sheet.getRange("A1:K1").getValues()[0];
    for (var i = 0; i < headers[0].length; i++) {
      if (String(existingH[i] || "").trim() === "") {
        sheet.getRange(1, i + 1).setValue(headers[0][i]);
      }
    }
  }

  sheet.getRange("A1:K1")
    .setFontWeight("bold")
    .setBackground("#0f172a")
    .setFontColor("#38bdf8")
    .setHorizontalAlignment("center");
  sheet.setFrozenRows(1);

  var lastRow = Math.max(1000, sheet.getLastRow());
  sheet.getRange("A2:B" + lastRow).setNumberFormat("@");
  sheet.getRange("G2:G" + lastRow).setNumberFormat("@");

  sheet.setColumnWidth(1, 175);
  sheet.setColumnWidth(2, 200);
  sheet.setColumnWidth(3, 140);
  sheet.setColumnWidth(4, 90);
  sheet.setColumnWidth(5, 160);
  sheet.setColumnWidth(6, 120);
  sheet.setColumnWidth(7, 150);
  sheet.setColumnWidth(8, 240);
  sheet.setColumnWidth(9, 240);
  sheet.setColumnWidth(10, 240);
  sheet.setColumnWidth(11, 220);

  applyRestrictedSheetProtection_(sheet);
}

// -------------------------------------------------------------
// 10. SETUP SHEET: PENGAJUAN_REVISI (16 kolom: A:P)
// -------------------------------------------------------------
function setupSheetPengajuanRevisi(ss, forceReset) {
  if (!ss) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  var sheet = getOrCreateSheet(ss, "PENGAJUAN_REVISI");
  var isForce = forceReset === true;
  var hasData = !isForce && sheet.getLastRow() > 1;
  var headers = [[
    "ID_AJUAN", "TIMESTAMP", "TIPE", "TARGET_ID", "NAMA_PELANGGAN", "PERIODE",
    "DATA_LAMA_JSON", "DATA_BARU_JSON", "ALASAN", "PEMOHON_USERNAME",
    "PEMOHON_NAMA", "PEMOHON_ROLE", "STATUS", "ADMIN_NAMA", "ADMIN_TIMESTAMP", "CATATAN_ADMIN"
  ]];

  if (sheet.getMaxColumns() < 16) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 16 - sheet.getMaxColumns());
  }

  if (!hasData) {
    sheet.clear();
    sheet.getRange("A1:P1").setValues(headers);
  } else {
    var existingH = sheet.getRange("A1:P1").getValues()[0];
    for (var i = 0; i < headers[0].length; i++) {
      if (String(existingH[i] || "").trim() === "") {
        sheet.getRange(1, i + 1).setValue(headers[0][i]);
      }
    }
  }

  sheet.getRange("A1:P1")
    .setFontWeight("bold")
    .setBackground("#0f172a")
    .setFontColor("#38bdf8")
    .setHorizontalAlignment("center");
  sheet.setFrozenRows(1);

  var lastRow = Math.max(500, sheet.getLastRow());
  sheet.getRange("A2:F" + lastRow).setNumberFormat("@");
  sheet.getRange("I2:P" + lastRow).setNumberFormat("@");

  sheet.setColumnWidth(1, 185);
  sheet.setColumnWidth(2, 165);
  sheet.setColumnWidth(3, 130);
  sheet.setColumnWidth(4, 145);
  sheet.setColumnWidth(5, 180);
  sheet.setColumnWidth(6, 130);
  sheet.setColumnWidth(7, 240);
  sheet.setColumnWidth(8, 240);
  sheet.setColumnWidth(9, 240);
  sheet.setColumnWidth(10, 140);
  sheet.setColumnWidth(11, 160);
  sheet.setColumnWidth(12, 100);
  sheet.setColumnWidth(13, 110);
  sheet.setColumnWidth(14, 150);
  sheet.setColumnWidth(15, 165);
  sheet.setColumnWidth(16, 220);
  applyRestrictedSheetProtection_(sheet);
}

function applyRestrictedSheetProtectionDetailed_(sheet) {
  if (!sheet || typeof sheet.getProtections !== "function" || typeof sheet.protect !== "function") {
    return {
      ok: false,
      status: "failed",
      reason: "INVALID_SHEET_API",
      error: "Objek sheet tidak mendukung getProtections/protect."
    };
  }
  var getUserEmailLower_ = function(u) {
    if (!u) return "";
    try {
      if (typeof u.getEmail === "function") return String(u.getEmail() || "").trim().toLowerCase();
      if (typeof u.email === "string") return String(u.email).trim().toLowerCase();
    } catch (eMail) {}
    return "";
  };
  var getIdentityContext_ = function() {
    var me = null;
    var hasSessionUserApi = typeof Session !== "undefined" && typeof Session.getEffectiveUser === "function";
    if (hasSessionUserApi) {
      try {
        me = Session.getEffectiveUser();
      } catch (eMe) {
        me = null;
      }
    }
    var myEmail = getUserEmailLower_(me);
    var ownerEmail = "";
    try {
      if (typeof sheet.getParent === "function") {
        var parentSs = sheet.getParent();
        if (parentSs && typeof parentSs.getOwner === "function") {
          ownerEmail = getUserEmailLower_(parentSs.getOwner());
        }
      }
    } catch (eOwnerRead) {}
    return {
      hasSessionUserApi: hasSessionUserApi,
      me: me,
      myEmail: myEmail,
      ownerEmail: ownerEmail
    };
  };
  var inspectProtection_ = function(protection, ctx) {
    if (!protection) {
      return {
        ok: false,
        status: "failed",
        reason: "NULL_PROTECTION_OBJECT",
        error: "Objek proteksi tidak valid."
      };
    }
    try {
      if (typeof protection.isWarningOnly === "function" && protection.isWarningOnly() === true) {
        return {
          ok: false,
          status: "warning-only",
          reason: "STILL_WARNING_ONLY",
          error: "Proteksi sheet masih berstatus warning-only."
        };
      }
    } catch (eWarnVerify) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_FAILED",
        error: "Gagal membaca status warning-only: " + String(eWarnVerify)
      };
    }
    try {
      if (typeof protection.canDomainEdit === "function" && protection.canDomainEdit() === true) {
        return {
          ok: false,
          status: "failed",
          reason: "DOMAIN_EDIT_ENABLED",
          error: "Izin edit domain masih aktif pada proteksi sheet."
        };
      }
    } catch (eDomVerify) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_FAILED",
        error: "Gagal membaca status domainEdit: " + String(eDomVerify)
      };
    }
    if (typeof protection.getEditors === "function") {
      try {
        var verifiedEditors = protection.getEditors() || [];
        var unexpected = [];
        for (var i = 0; i < verifiedEditors.length; i++) {
          var ed = verifiedEditors[i];
          if (ctx.me && ed === ctx.me) continue;
          var edEmail = getUserEmailLower_(ed);
          if (ctx.myEmail && edEmail === ctx.myEmail) continue;
          if (ctx.ownerEmail && edEmail === ctx.ownerEmail) continue;
          unexpected.push(edEmail || "(tanpa email)");
        }
        if (unexpected.length > 0) {
          return {
            ok: false,
            status: "failed",
            reason: "UNEXPECTED_EDITORS",
            error: "Masih ada editor di luar effective user/owner: " + unexpected.join(", ")
          };
        }
      } catch (eEdVerify) {
        return {
          ok: false,
          status: "failed",
          reason: "VERIFICATION_FAILED",
          error: "Gagal memverifikasi daftar editor proteksi: " + String(eEdVerify)
        };
      }
    }
    return {
      ok: true,
      status: "restricted",
      reason: "",
      error: ""
    };
  };
  var hasAnyWarningOnly_ = function(list) {
    for (var i = 0; i < list.length; i++) {
      try {
        if (list[i] && typeof list[i].isWarningOnly === "function" && list[i].isWarningOnly() === true) {
          return true;
        }
      } catch (eHasWarn) {}
    }
    return false;
  };
  var restrictSingleProtection_ = function(protection, isExisting, ctx) {
    if (!protection) {
      return {
        ok: false,
        status: "failed",
        reason: "NULL_PROTECTION_OBJECT",
        error: "Objek proteksi tidak ditemukan."
      };
    }
    var wasWarningOnly = false;
    try {
      if (typeof protection.isWarningOnly === "function") {
        wasWarningOnly = protection.isWarningOnly() === true;
      }
    } catch (eWarnRead) {}
    if (
      ctx.hasSessionUserApi &&
      ctx.me &&
      typeof protection.addEditor === "function" &&
      typeof protection.removeEditors === "function" &&
      typeof protection.getEditors === "function"
    ) {
      try {
        if (wasWarningOnly && typeof protection.setWarningOnly === "function") {
          protection.setWarningOnly(false);
        }
        protection.addEditor(ctx.me);
        var currentEditors = protection.getEditors() || [];
        var toRemove = [];
        for (var i = 0; i < currentEditors.length; i++) {
          var ed = currentEditors[i];
          if (ed === ctx.me) continue;
          var edEmail = getUserEmailLower_(ed);
          if (ctx.myEmail && edEmail === ctx.myEmail) continue;
          if (ctx.ownerEmail && edEmail === ctx.ownerEmail) continue;
          toRemove.push(ed);
        }
        if (toRemove.length > 0 && !ctx.myEmail) {
          // Email effective user kosong sehingga identitas tidak dapat dipastikan terhadap daftar editor;
          // jangan memanggil removeEditors() secara membabi buta. Pulihkan warningOnly bila proteksi baru/sebelumnya warningOnly.
          if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
            try { protection.setWarningOnly(true); } catch (eRestoreEmptyMail) {}
          }
          return {
            ok: false,
            status: (!isExisting || wasWarningOnly) ? "warning-only" : "failed",
            reason: "EFFECTIVE_USER_EMAIL_EMPTY",
            error: "Email effective user kosong sehingga editor lain tidak dihapus."
          };
        }
        if (toRemove.length > 0) {
          protection.removeEditors(toRemove);
        }
        if (typeof protection.canDomainEdit === "function" && typeof protection.setDomainEdit === "function" && protection.canDomainEdit()) {
          protection.setDomainEdit(false);
        }
        return inspectProtection_(protection, ctx);
      } catch (errRestrict) {
        if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
          try { protection.setWarningOnly(true); } catch (eRestoreWarn) {}
        }
        var stillWarnAfterErr = false;
        try {
          stillWarnAfterErr = typeof protection.isWarningOnly === "function" && protection.isWarningOnly() === true;
        } catch (eCheckWarnErr) {}
        return {
          ok: false,
          status: stillWarnAfterErr ? "warning-only" : "failed",
          reason: "INSUFFICIENT_PERMISSION_OR_ERROR",
          error: String(errRestrict)
        };
      }
    }
    if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
      try { protection.setWarningOnly(true); } catch (eFallbackWarn) {}
    }
    return {
      ok: false,
      status: (!isExisting || wasWarningOnly) ? "warning-only" : "failed",
      reason: "NO_EFFECTIVE_USER_OR_EDITOR_API",
      error: "Session.getEffectiveUser() atau API editor proteksi tidak tersedia."
    };
  };
  try {
    var ctx = getIdentityContext_();
    var existingProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    var firstFailure = null;
    if (existingProtections.length > 0) {
      // Rekonsiliasi seluruh proteksi SHEET yang sudah ada tanpa membuat duplikat
      for (var p = 0; p < existingProtections.length; p++) {
        var updRes = restrictSingleProtection_(existingProtections[p], true, ctx);
        if (!updRes.ok && !firstFailure) {
          firstFailure = updRes;
        }
      }
    } else {
      var newProtection = sheet.protect();
      var newRes = restrictSingleProtection_(newProtection, false, ctx);
      if (!newRes.ok) {
        firstFailure = newRes;
      }
    }
    // Verifikasi ulang konfigurasi proteksi aktual dari sheet setelah perubahan
    var verifiedProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    if (firstFailure) {
      if (hasAnyWarningOnly_(verifiedProtections)) {
        firstFailure.status = "warning-only";
      }
      return firstFailure;
    }
    if (verifiedProtections.length === 0) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_NO_PROTECTION",
        error: "Verifikasi ulang tidak menemukan proteksi SHEET pada sheet."
      };
    }
    for (var v = 0; v < verifiedProtections.length; v++) {
      var verRes = inspectProtection_(verifiedProtections[v], ctx);
      if (!verRes.ok) {
        if (hasAnyWarningOnly_(verifiedProtections)) {
          verRes.status = "warning-only";
        }
        return verRes;
      }
    }
    return {
      ok: true,
      status: "restricted",
      reason: "",
      error: "",
      protectionCount: verifiedProtections.length
    };
  } catch (errProtect) {
    return {
      ok: false,
      status: "failed",
      reason: "PROTECTION_EXCEPTION",
      error: String(errProtect)
    };
  }
}

function applyRestrictedSheetProtection_(sheet) {
  return applyRestrictedSheetProtectionDetailed_(sheet).ok === true;
}

function upgradeCoreSheetsToRestrictedProtection(ssOpt) {
  var ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
  var coreSheetNames = [
    "SETTING",
    "DATA PELANGGAN",
    "INPUT METER",
    "PEMBAYARAN",
    "RIWAYAT PEMBAYARAN",
    "LAPORAN",
    "DASHBOARD",
    "USERS",
    "AUDIT_LOG",
    "PENGAJUAN_REVISI"
  ];
  var results = [];
  var restrictedCount = 0;
  var warningOnlyCount = 0;
  var failedCount = 0;
  var missingCount = 0;
  if (!ss || typeof ss.getSheetByName !== "function") {
    var invalidRes = {
      success: false,
      restrictedCount: 0,
      warningOnlyCount: 0,
      failedCount: coreSheetNames.length,
      missingCount: 0,
      sheets: []
    };
    if (typeof Logger !== "undefined" && typeof Logger.log === "function") {
      try { Logger.log(JSON.stringify(invalidRes, null, 2)); } catch (eLogInv) {}
    }
    return invalidRes;
  }
  for (var i = 0; i < coreSheetNames.length; i++) {
    var name = coreSheetNames[i];
    try {
      var sheet = ss.getSheetByName(name);
      if (!sheet) {
        missingCount++;
        results.push({
          sheet: name,
          status: "missing",
          reason: "SHEET_NOT_FOUND"
        });
        continue;
      }
      var detail = applyRestrictedSheetProtectionDetailed_(sheet);
      if (detail.ok) {
        restrictedCount++;
        results.push({
          sheet: name,
          status: "restricted",
          protectionCount: detail.protectionCount || 1
        });
        continue;
      }
      if (detail.status === "warning-only") {
        warningOnlyCount++;
        results.push({
          sheet: name,
          status: "warning-only",
          reason: detail.reason || "STILL_WARNING_ONLY",
          error: detail.error || ""
        });
      } else {
        failedCount++;
        results.push({
          sheet: name,
          status: "failed",
          reason: detail.reason || "PROTECTION_FAILED",
          error: detail.error || ""
        });
      }
    } catch (eSheet) {
      failedCount++;
      results.push({
        sheet: name,
        status: "failed",
        reason: "SHEET_EXCEPTION",
        error: String(eSheet)
      });
    }
  }
  var summary = {
    success: restrictedCount === coreSheetNames.length && warningOnlyCount === 0 && failedCount === 0 && missingCount === 0,
    restrictedCount: restrictedCount,
    warningOnlyCount: warningOnlyCount,
    failedCount: failedCount,
    missingCount: missingCount,
    sheets: results
  };
  if (typeof Logger !== "undefined" && typeof Logger.log === "function") {
    try { Logger.log(JSON.stringify(summary, null, 2)); } catch (eLogSum) {}
  }
  return summary;
}

function applyWarningOnlyProtection_(sheet) {
  if (!sheet || typeof sheet.getProtections !== "function" || typeof sheet.protect !== "function") return false;
  try {
    if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
      sheet.protect().setWarningOnly(true);
      return true;
    }
  } catch (errProtect) {}
  return false;
}

function getOrCreateSheet(ss, sheetName) {
  if (!ss) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  return sheet;
}
