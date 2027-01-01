/**
 * ====================================================================
 * 💧 AIR Management System - File: Migrasi.gs
 * ====================================================================
 * Skrip migrasi skema V2 yang aman dan idempoten (aman dijalankan ulang).
 *
 * Perubahan yang dilakukan migrasiV2(dryRun):
 * 1. Membuat salinan backup spreadsheet di Google Drive sebelum mengubah data.
 * 2. Menyiapkan header kolom tambahan pada sheet RIWAYAT PEMBAYARAN:
 *    I: SERVER_TS, J: CLIENT_TS, K: CATATAN, L: KASIR_USERNAME.
 * 3. Membuat sheet AUDIT_LOG jika belum ada.
 * 4. Membekukan nilai tarif (kolom F) pada baris INPUT METER yang sudah tercatat
 *    agar perubahan tarif di masa depan tidak mengubah tagihan lama.
 * 5. Menyiapkan SETTING!B8 (batas lonjakan pemakaian: 40) dan
 *    SETTING!B9 (batas selisih rekonsiliasi: 50000).
 * 6. Memastikan proteksi warning-only terpasang pada seluruh 10 sheet inti (idempoten).
 *
 * Cara Menjalankan di Editor Google Apps Script:
 * - Simulasi tanpa mengubah data: pilih fungsi 'migrasiV2DryRun' lalu klik Jalankan.
 * - Jalankan migrasi sebenarnya : pilih fungsi 'migrasiV2' lalu klik Jalankan.
 * ====================================================================
 */

function migrasiV2DryRun() {
  return migrasiV2(true);
}

function migrasiV2(dryRun) {
  var isDryRun = dryRun === true;
  var migrasiLock = null;
  var hasMigrasiLock = false;
  if (!isDryRun) {
    migrasiLock = LockService.getScriptLock();
    hasMigrasiLock = migrasiLock.tryLock(25000);
    if (!hasMigrasiLock) {
      throw new Error("Migrasi dibatalkan: sistem sedang sibuk memproses transaksi lain. Coba beberapa saat lagi.");
    }
  }
  try {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var steps = [];
  var warnings = [];
  var changedCount = 0;
  var backupName = "";

  // 1. Backup spreadsheet sebelum modifikasi
  var stamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
  var plannedBackupName = "BACKUP_MIGRASI_V2_" + stamp;
  if (isDryRun) {
    steps.push("[DRY-RUN] Akan membuat salinan backup: " + plannedBackupName);
  } else {
    var backupCopy = null;
    try {
      backupCopy = typeof buatBackupSpreadsheet_ === "function"
        ? buatBackupSpreadsheet_(ss, plannedBackupName, "Migrasi")
        : DriveApp.getFileById(ss.getId()).makeCopy(plannedBackupName);
      bersihkanSheetUsersPadaBackup_(backupCopy);
      backupName = plannedBackupName;
      steps.push("Backup dibuat: " + backupName);
      if (typeof bersihkanBackupDriveLama_ === "function") {
        try { bersihkanBackupDriveLama_(); } catch (errMigCleanup) {}
      }
    } catch (errBackup) {
      if (backupCopy && backupCopy.setTrashed) {
        try { backupCopy.setTrashed(true); } catch (eTrashMig) {}
      }
      throw new Error("Migrasi dibatalkan karena gagal membuat backup Drive yang aman: " + errBackup);
    }
  }

  // 2. Header kolom tambahan pada RIWAYAT PEMBAYARAN (I:L)
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetRiwayat) {
    warnings.push("Sheet RIWAYAT PEMBAYARAN tidak ditemukan; langkah header I:L dilewati.");
  } else {
    var expectedHeaders = ["SERVER_TS", "CLIENT_TS", "CATATAN", "KASIR_USERNAME"];
    var maxCols = sheetRiwayat.getMaxColumns();
    var addedCols = [];
    var currentHeaders = maxCols >= 9
      ? sheetRiwayat.getRange(1, 9, 1, Math.min(4, maxCols - 8)).getValues()[0]
      : [];

    for (var hIdx = 0; hIdx < expectedHeaders.length; hIdx++) {
      var targetHeader = expectedHeaders[hIdx];
      var existingHeader = String(currentHeaders[hIdx] || "").trim();
      if (existingHeader.toUpperCase() === targetHeader) {
        continue;
      }
      if (existingHeader) {
        warnings.push(
          "RIWAYAT PEMBAYARAN!" + String.fromCharCode(73 + hIdx) +
          "1 sudah berisi '" + existingHeader + "' (bukan '" + targetHeader + "'); tidak ditimpa."
        );
        continue;
      }
      addedCols.push({ col: 9 + hIdx, label: targetHeader });
    }

    if (addedCols.length === 0) {
      steps.push("RIWAYAT PEMBAYARAN header I:L sudah sesuai (tidak ada perubahan).");
    } else if (isDryRun) {
      steps.push("[DRY-RUN] Akan menambahkan header RIWAYAT PEMBAYARAN: " + addedCols.map(function(c) { return c.label; }).join(", "));
      changedCount += addedCols.length;
    } else {
      if (maxCols < 12) {
        sheetRiwayat.insertColumnsAfter(maxCols, 12 - maxCols);
      }
      var formatRows = Math.max(100, sheetRiwayat.getLastRow() - 1);
      for (var aIdx = 0; aIdx < addedCols.length; aIdx++) {
        var colInfo = addedCols[aIdx];
        sheetRiwayat.getRange(1, colInfo.col)
          .setValue(colInfo.label)
          .setFontWeight("bold")
          .setBackground("#475569")
          .setFontColor("#ffffff")
          .setHorizontalAlignment("center");
        if (colInfo.col === 9 || colInfo.col === 10) {
          sheetRiwayat.getRange(2, colInfo.col, formatRows, 1).setNumberFormat("@");
          sheetRiwayat.setColumnWidth(colInfo.col, 175);
        } else if (colInfo.col === 11) {
          sheetRiwayat.setColumnWidth(colInfo.col, 240);
        } else if (colInfo.col === 12) {
          sheetRiwayat.setColumnWidth(colInfo.col, 150);
        }
      }
      changedCount += addedCols.length;
      steps.push("Header RIWAYAT PEMBAYARAN ditambahkan: " + addedCols.map(function(c) { return c.label; }).join(", "));
    }
  }

  // 3. Sheet AUDIT_LOG (11 kolom)
  var auditHeaders = [[
    "Timestamp", "RequestId", "Username", "Role", "Aksi",
    "EntityType", "EntityId", "Sebelum", "Sesudah", "Alasan", "Meta"
  ]];
  var sheetAudit = ss.getSheetByName("AUDIT_LOG");
  if (!sheetAudit) {
    if (isDryRun) {
      steps.push("[DRY-RUN] Akan membuat sheet baru: AUDIT_LOG (11 kolom).");
      changedCount += 1;
    } else {
      sheetAudit = ss.insertSheet("AUDIT_LOG");
      sheetAudit.getRange("A1:K1").setValues(auditHeaders)
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
      sheetAudit.setFrozenRows(1);
      sheetAudit.getRange("A2:A1000").setNumberFormat("@");
      sheetAudit.setColumnWidth(1, 175);
      sheetAudit.setColumnWidth(2, 200);
      sheetAudit.setColumnWidth(3, 140);
      sheetAudit.setColumnWidth(4, 90);
      sheetAudit.setColumnWidth(5, 160);
      sheetAudit.setColumnWidth(6, 120);
      sheetAudit.setColumnWidth(7, 150);
      sheetAudit.setColumnWidth(8, 240);
      sheetAudit.setColumnWidth(9, 240);
      sheetAudit.setColumnWidth(10, 240);
      sheetAudit.setColumnWidth(11, 220);
      changedCount += 1;
      steps.push("Sheet AUDIT_LOG (11 kolom) berhasil dibuat.");
    }
  } else {
    var auditMaxCols = sheetAudit.getMaxColumns();
    var auditHasData = sheetAudit.getLastRow() > 1;
    var existingAuditRow1 = sheetAudit.getRange(1, 1, 1, Math.min(11, auditMaxCols)).getValues()[0];
    var auditRow1Empty = existingAuditRow1.every(function(v) { return String(v || "").trim() === ""; });
    var isLegacyHeader = String(existingAuditRow1[0] || "").trim() === "SERVER_TS" && !auditHasData;
    if (auditRow1Empty || isLegacyHeader) {
      if (isDryRun) {
        steps.push("[DRY-RUN] Sheet AUDIT_LOG akan dilengkapi/diperbarui ke header 11 kolom A1:K1.");
        changedCount += 1;
      } else {
        if (auditMaxCols < 11) {
          sheetAudit.insertColumnsAfter(auditMaxCols, 11 - auditMaxCols);
        }
        sheetAudit.getRange("A1:K1").setValues(auditHeaders)
          .setFontWeight("bold")
          .setBackground("#0f172a")
          .setFontColor("#38bdf8")
          .setHorizontalAlignment("center");
        sheetAudit.setFrozenRows(1);
        changedCount += 1;
        steps.push("Header sheet AUDIT_LOG berhasil diperbarui ke 11 kolom.");
      }
    } else {
      steps.push("Sheet AUDIT_LOG sudah ada (tidak ada perubahan).");
    }
  }

  // 3b. Sheet PENGAJUAN_REVISI (16 kolom: A:P)
  var revReqHeaders = [[
    "ID_AJUAN", "TIMESTAMP", "TIPE", "TARGET_ID", "NAMA_PELANGGAN", "PERIODE",
    "DATA_LAMA_JSON", "DATA_BARU_JSON", "ALASAN", "PEMOHON_USERNAME",
    "PEMOHON_NAMA", "PEMOHON_ROLE", "STATUS", "ADMIN_NAMA", "ADMIN_TIMESTAMP", "CATATAN_ADMIN"
  ]];
  var sheetRevReq = ss.getSheetByName("PENGAJUAN_REVISI");
  if (!sheetRevReq) {
    if (isDryRun) {
      steps.push("[DRY-RUN] Akan membuat sheet baru: PENGAJUAN_REVISI (16 kolom A:P).");
      changedCount += 1;
    } else {
      sheetRevReq = ss.insertSheet("PENGAJUAN_REVISI");
      sheetRevReq.getRange("A1:P1").setValues(revReqHeaders)
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
      sheetRevReq.setFrozenRows(1);
      sheetRevReq.getRange("A2:F500").setNumberFormat("@");
      sheetRevReq.getRange("I2:P500").setNumberFormat("@");
      var revWidths = [185, 165, 130, 145, 180, 130, 240, 240, 240, 140, 160, 100, 110, 150, 165, 220];
      for (var rw = 0; rw < revWidths.length; rw++) {
        sheetRevReq.setColumnWidth(rw + 1, revWidths[rw]);
      }
      changedCount += 1;
      steps.push("Sheet PENGAJUAN_REVISI (16 kolom A:P) berhasil dibuat.");
    }
  } else {
    var revMaxCols = sheetRevReq.getMaxColumns();
    var missingRevHeaders = [];
    var existingRevRow1 = revMaxCols >= 1
      ? sheetRevReq.getRange(1, 1, 1, Math.min(16, revMaxCols)).getValues()[0]
      : [];
    for (var rh = 0; rh < revReqHeaders[0].length; rh++) {
      if (String(existingRevRow1[rh] || "").trim() === "") {
        missingRevHeaders.push({ col: rh + 1, label: revReqHeaders[0][rh] });
      }
    }
    if (missingRevHeaders.length === 0 && revMaxCols >= 16) {
      steps.push("Sheet PENGAJUAN_REVISI sudah ada dan lengkap (tidak ada perubahan).");
    } else if (isDryRun) {
      steps.push("[DRY-RUN] Akan melengkapi kolom/header sheet PENGAJUAN_REVISI (A1:P1).");
      changedCount += 1;
    } else {
      if (revMaxCols < 16) {
        sheetRevReq.insertColumnsAfter(revMaxCols, 16 - revMaxCols);
      }
      for (var mrh = 0; mrh < missingRevHeaders.length; mrh++) {
        sheetRevReq.getRange(1, missingRevHeaders[mrh].col).setValue(missingRevHeaders[mrh].label);
      }
      sheetRevReq.getRange("A1:P1")
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
      sheetRevReq.setFrozenRows(1);
      var revLastRow = Math.max(500, sheetRevReq.getLastRow());
      sheetRevReq.getRange("A2:F" + revLastRow).setNumberFormat("@");
      sheetRevReq.getRange("I2:P" + revLastRow).setNumberFormat("@");
      changedCount += 1;
      steps.push("Header sheet PENGAJUAN_REVISI berhasil dilengkapi ke 16 kolom A:P.");
    }
  }

  // Pastikan seluruh perubahan struktur sheet sudah tersimpan sebelum membekukan tarif
  if (!isDryRun) {
    SpreadsheetApp.flush();
  }

  // 4. Bekukan nilai tarif (kolom F) pada baris INPUT METER yang sudah tercatat
  var sheetSetting = ss.getSheetByName("SETTING");
  var defaultTarif = 0;
  if (sheetSetting) {
    var rawTarif = Number(sheetSetting.getRange("B1").getValue());
    if (isFinite(rawTarif) && rawTarif >= 0) defaultTarif = rawTarif;
  }

  var sheetInput = ss.getSheetByName("INPUT METER");
  if (!sheetInput) {
    warnings.push("Sheet INPUT METER tidak ditemukan; langkah pembekuan tarif dilewati.");
  } else {
    var lastInputRow = sheetInput.getLastRow();
    var rowsToFreeze = [];
    if (lastInputRow > 1) {
      var numRows = lastInputRow - 1;
      var inputVals = sheetInput.getRange(2, 1, numRows, 6).getValues();
      var tarifFormulas = sheetInput.getRange(2, 6, numRows, 1).getFormulas();
      for (var rIdx = 0; rIdx < numRows; rIdx++) {
        var rowId = String(inputVals[rIdx][0] || "").trim();
        var meterKiniRaw = inputVals[rIdx][3];
        var isRecorded = rowId !== "" &&
          meterKiniRaw !== "" &&
          meterKiniRaw !== null &&
          meterKiniRaw !== undefined &&
          isFinite(Number(meterKiniRaw));
        if (!isRecorded) continue;

        var formulaStr = String(tarifFormulas[rIdx][0] || "").trim();
        if (formulaStr.indexOf("=") === 0) {
          var rawTarifCell = inputVals[rIdx][5];
          var currentTarifNum = Number(rawTarifCell);
          var hasExplicitTarif = rawTarifCell !== "" && rawTarifCell !== null && rawTarifCell !== undefined &&
            typeof rawTarifCell !== "boolean" && String(rawTarifCell).trim() !== "" &&
            isFinite(currentTarifNum) && currentTarifNum >= 0;
          var frozenValue = hasExplicitTarif ? currentTarifNum : defaultTarif;
          rowsToFreeze.push({ row: rIdx + 2, value: frozenValue });
        }
      }
    }

    if (rowsToFreeze.length === 0) {
      steps.push("Tarif baris INPUT METER yang sudah tercatat sudah beku (tidak ada perubahan).");
    } else if (isDryRun) {
      steps.push("[DRY-RUN] Akan membekukan nilai tarif (kolom F) pada " + rowsToFreeze.length + " baris INPUT METER.");
      changedCount += rowsToFreeze.length;
    } else {
      for (var fIdx = 0; fIdx < rowsToFreeze.length; fIdx++) {
        sheetInput.getRange(rowsToFreeze[fIdx].row, 6)
          .setValue(rowsToFreeze[fIdx].value)
          .setNumberFormat("Rp #,##0");
      }
      changedCount += rowsToFreeze.length;
      steps.push("Membekukan nilai tarif (kolom F) pada " + rowsToFreeze.length + " baris INPUT METER.");
    }
  }

  // 5. SETTING!B8 (batas lonjakan = 40) & SETTING!B9 (batas selisih rekonsiliasi = 50000)
  if (!sheetSetting) {
    warnings.push("Sheet SETTING tidak ditemukan; SETTING!B8 dan SETTING!B9 dilewati.");
  } else {
    var maxSettingRows = sheetSetting.getMaxRows();
    var settingSpecs = [
      { row: 8, label: "Batas Lonjakan Pemakaian (m³)", defaultValue: 40, numberFormat: "#,##0" },
      { row: 9, label: "Batas Selisih Rekonsiliasi", defaultValue: 50000, numberFormat: "Rp #,##0" }
    ];
    var pendingSettings = [];
    for (var sIdx = 0; sIdx < settingSpecs.length; sIdx++) {
      var spec = settingSpecs[sIdx];
      var existingLabel = maxSettingRows >= spec.row
        ? String(sheetSetting.getRange(spec.row, 1).getValue() || "").trim()
        : "";
      var existingVal = maxSettingRows >= spec.row
        ? sheetSetting.getRange(spec.row, 2).getValue()
        : "";
      var isValEmpty = existingVal === "" || existingVal === null || existingVal === undefined;
      if (!existingLabel || isValEmpty) {
        pendingSettings.push({
          row: spec.row,
          label: spec.label,
          defaultValue: spec.defaultValue,
          numberFormat: spec.numberFormat,
          writeLabel: !existingLabel,
          writeValue: isValEmpty
        });
      }
    }

    if (pendingSettings.length === 0) {
      steps.push("SETTING!B8 dan SETTING!B9 sudah terisi (tidak ada perubahan).");
    } else if (isDryRun) {
      steps.push("[DRY-RUN] Akan melengkapi SETTING: " + pendingSettings.map(function(p) {
        return "B" + p.row + (p.writeValue ? "=" + p.defaultValue : " (label saja)");
      }).join(", "));
      changedCount += pendingSettings.length;
    } else {
      if (maxSettingRows < 9) {
        sheetSetting.insertRowsAfter(maxSettingRows, 9 - maxSettingRows);
      }
      for (var pIdx = 0; pIdx < pendingSettings.length; pIdx++) {
        var ps = pendingSettings[pIdx];
        if (ps.writeLabel) {
          sheetSetting.getRange(ps.row, 1)
            .setValue(ps.label)
            .setFontWeight("bold")
            .setBackground("#0f172a")
            .setFontColor("#38bdf8");
        }
        if (ps.writeValue) {
          sheetSetting.getRange(ps.row, 2)
            .setValue(ps.defaultValue)
            .setBackground("#f8fafc")
            .setNumberFormat(ps.numberFormat);
        }
      }
      changedCount += pendingSettings.length;
      steps.push("SETTING diperbarui: " + pendingSettings.map(function(p) {
        return "B" + p.row + (p.writeValue ? "=" + p.defaultValue : " (label)");
      }).join(", "));
    }
  }

  // 6. Pastikan proteksi warning-only terpasang pada seluruh sheet inti (idempoten)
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
  var unprotectedSheets = [];
  var protectedNowCount = 0;
  for (var csIdx = 0; csIdx < coreSheetNames.length; csIdx++) {
    var csName = coreSheetNames[csIdx];
    var csSheet = ss.getSheetByName(csName);
    if (!csSheet) continue;
    var hasProt = false;
    try {
      hasProt = typeof csSheet.getProtections === "function" &&
        csSheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length > 0;
    } catch (errCheckProt) {}
    if (!hasProt) {
      unprotectedSheets.push(csName);
      if (!isDryRun) {
        var applied = false;
        if (typeof applyWarningOnlyProtection_ === "function") {
          applied = applyWarningOnlyProtection_(csSheet) === true;
        } else if (typeof csSheet.protect === "function") {
          try {
            csSheet.protect().setWarningOnly(true);
            applied = true;
          } catch (errDirectProt) {}
        }
        if (applied) {
          protectedNowCount++;
          changedCount++;
        }
      }
    }
  }
  if (unprotectedSheets.length > 0) {
    steps.push(
      isDryRun
        ? "[DRY-RUN] Akan memasang proteksi warning-only pada " + unprotectedSheets.length + " sheet: " + unprotectedSheets.join(", ")
        : "Proteksi warning-only dipasang pada " + protectedNowCount + " sheet: " + unprotectedSheets.join(", ")
    );
  } else {
    steps.push("Proteksi warning-only seluruh sheet inti sudah aktif.");
  }

  var dataVersion = typeof getDataVersion_ === "function" ? getDataVersion_() : 0;
  if (!isDryRun && changedCount > 0) {
    SpreadsheetApp.flush();
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { dataVersion = naikkanDataVersion_(); } catch (errVer) {}
    }
  }

  var title = isDryRun ? "Laporan Simulasi Migrasi V2 (DRY-RUN)" : "Laporan Migrasi V2 Selesai";
  var summaryLines = [title, ""];
  for (var i = 0; i < steps.length; i++) {
    summaryLines.push("- " + steps[i]);
  }
  if (warnings.length > 0) {
    summaryLines.push("", "Peringatan:");
    for (var w = 0; w < warnings.length; w++) {
      summaryLines.push("! " + warnings[w]);
    }
  }
  summaryLines.push("", "Total item " + (isDryRun ? "yang akan diubah" : "diubah") + ": " + changedCount);
  if (!isDryRun) {
    summaryLines.push("DATA_VERSION saat ini: " + dataVersion);
  }
  var summary = summaryLines.join("\n");
  Logger.log(summary);

  try {
    SpreadsheetApp.getUi().alert(title, summary, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (errUi) {
    // Abaikan jika dijalankan tanpa konteks UI spreadsheet
  }

  return {
    success: true,
    dryRun: isDryRun,
    backupName: backupName,
    changedCount: changedCount,
    dataVersion: dataVersion,
    steps: steps,
    warnings: warnings,
    summary: summary
  };
  } finally {
    if (hasMigrasiLock && migrasiLock) {
      try { migrasiLock.releaseLock(); } catch (eRelMigLock) {}
    }
  }
}
