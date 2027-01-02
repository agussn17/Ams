/**
 * AIR Management System — ApiCustomers.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function addCustomerApi(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var id = String(data.id || "").trim();
  var nama = String(data.nama || "").trim();
  var maxMeterAdd = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
  var hasMeterAwalInput = data.meterAwal !== undefined && data.meterAwal !== null && String(data.meterAwal).trim() !== "";
  if (hasMeterAwalInput) {
    var parsedMeterAwalAdd = Number(data.meterAwal);
    if (typeof data.meterAwal === "boolean" || typeof data.meterAwal === "object" || !isFinite(parsedMeterAwalAdd) || parsedMeterAwalAdd < 0 || parsedMeterAwalAdd > maxMeterAdd) {
      return { success: false, status: "error", message: "Meter awal harus berupa angka valid (0 - " + maxMeterAdd.toLocaleString("id-ID") + ")." };
    }
  }
  var hasTunggakanInput = data.tunggakan !== undefined && data.tunggakan !== null && String(data.tunggakan).trim() !== "";
  if (hasTunggakanInput) {
    var parsedTunggakanAdd = Number(data.tunggakan);
    if (typeof data.tunggakan === "boolean" || typeof data.tunggakan === "object" || !isFinite(parsedTunggakanAdd) || parsedTunggakanAdd < 0) {
      return { success: false, status: "error", message: "Tunggakan awal harus berupa angka valid >= 0." };
    }
  }
  var meterAwal = hasMeterAwalInput ? Number(data.meterAwal) : 0;
  var tunggakan = hasTunggakanInput ? Number(data.tunggakan) : 0;

  if (!id || !nama) return { success: false, status: "error", message: "ID dan Nama wajib diisi." };
  if (!sheetPelanggan || !sheetInput) throw new Error("Sheet DATA PELANGGAN atau INPUT METER belum dibuat.");

  var customers = sheetPelanggan.getDataRange().getValues();
  for (var i = 1; i < customers.length; i++) {
    if (String(customers[i][0]).trim().toUpperCase() === id.toUpperCase()) {
      if (String(customers[i][1]).trim() === nama &&
          (Number(customers[i][2]) || 0) === meterAwal &&
          (Number(customers[i][3]) || 0) === tunggakan) {
        var existingInputRows = sheetInput.getDataRange().getValues();
        var hasMeterRow = false;
        for (var mr = 1; mr < existingInputRows.length; mr++) {
          if (String(existingInputRows[mr][0]).trim().toUpperCase() === id.toUpperCase()) {
            hasMeterRow = true;
            break;
          }
        }
        if (!hasMeterRow) {
          var repairRow = -1;
          var repairAppended = false;
          try {
            repairRow = sheetInput.getLastRow() + 1;
            sheetInput.getRange(repairRow, 1).setNumberFormat("@");
            sheetInput.getRange(repairRow, 1, 1, 10).setValues([[
              safeCell_(id),
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
              "",
              '=IF(D' + repairRow + '=""; ""; MAX(0; D' + repairRow + '-C' + repairRow + '))',
              '=SETTING!$B$1',
              '=IF(E' + repairRow + '=""; ""; E' + repairRow + '*F' + repairRow + ')',
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
              '=IF(G' + repairRow + '=""; H' + repairRow + '; G' + repairRow + '+H' + repairRow + ')',
              '=IF(D' + repairRow + '=""; IF(H' + repairRow + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + repairRow + '<=0; IF(H' + repairRow + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))'
            ]]);
            repairAppended = true;
            if (typeof ensureLaporanRowCapacity_ === "function") {
              ensureLaporanRowCapacity_(ss, repairRow);
            }
            SpreadsheetApp.flush();
          } catch (errRepairCust) {
            var repairRbErrors = [];
            if (repairAppended && repairRow > 1) {
              try { sheetInput.deleteRow(repairRow); } catch (eRbRepInp) { repairRbErrors.push("INPUT METER: " + eRbRepInp); }
            }
            try { SpreadsheetApp.flush(); } catch (eRbRepFlush) {}
            return {
              success: false,
              status: "error",
              code: "ADD_CUSTOMER_REPAIR_FAILED",
              rollbackSucceeded: repairRbErrors.length === 0,
              message: repairRbErrors.length === 0
                ? "Gagal memulihkan baris INPUT METER pelanggan (" + errRepairCust + "). Baris parsial telah dibatalkan; silakan coba lagi."
                : "Gagal memulihkan baris INPUT METER pelanggan (" + errRepairCust + ") dan pemulihan sebagian gagal (" + repairRbErrors.join("; ") + ")."
            };
          }
        }
        return { success: true, alreadyProcessed: true, status: "success", message: "Pelanggan sudah tersimpan." };
      }
      return { success: false, status: "error", message: "ID Pelanggan sudah ada." };
    }
  }

  var status = tunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
  var custNewRow = -1;
  var inputNewRow = -1;
  var custAppended = false;
  var inputAppended = false;
  try {
    custNewRow = sheetPelanggan.getLastRow() + 1;
    sheetPelanggan.getRange(custNewRow, 1).setNumberFormat("@");
    sheetPelanggan.getRange(custNewRow, 1, 1, 5).setValues([[safeCell_(id), safeCell_(nama), meterAwal, tunggakan, status]]);
    custAppended = true;

    inputNewRow = sheetInput.getLastRow() + 1;
    sheetInput.getRange(inputNewRow, 1).setNumberFormat("@");
    sheetInput.getRange(inputNewRow, 1, 1, 10).setValues([[
      safeCell_(id),
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
      "",
      '=IF(D' + inputNewRow + '=""; ""; MAX(0; D' + inputNewRow + '-C' + inputNewRow + '))',
      '=SETTING!$B$1',
      '=IF(E' + inputNewRow + '=""; ""; E' + inputNewRow + '*F' + inputNewRow + ')',
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
      '=IF(G' + inputNewRow + '=""; H' + inputNewRow + '; G' + inputNewRow + '+H' + inputNewRow + ')',
      '=IF(D' + inputNewRow + '=""; IF(H' + inputNewRow + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + inputNewRow + '<=0; IF(H' + inputNewRow + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))'
    ]]);
    inputAppended = true;
    if (typeof ensureLaporanRowCapacity_ === "function") {
      ensureLaporanRowCapacity_(ss, inputNewRow);
    }
    SpreadsheetApp.flush();
  } catch (errAddCust) {
    var addRbErrors = [];
    if (inputAppended && inputNewRow > 1) {
      try { sheetInput.deleteRow(inputNewRow); } catch (eRbAddInp) { addRbErrors.push("INPUT METER: " + eRbAddInp); }
    }
    if (custAppended && custNewRow > 1) {
      try { sheetPelanggan.deleteRow(custNewRow); } catch (eRbAddCust) { addRbErrors.push("DATA PELANGGAN: " + eRbAddCust); }
    }
    try { SpreadsheetApp.flush(); } catch (eRbAddFlush) {}
    return {
      success: false,
      status: "error",
      code: "ADD_CUSTOMER_FAILED",
      rollbackSucceeded: addRbErrors.length === 0,
      message: addRbErrors.length === 0
        ? "Gagal menambahkan pelanggan ke sheet (" + errAddCust + "). Seluruh baris parsial telah dipulihkan."
        : "Gagal menambahkan pelanggan (" + errAddCust + ") dan pemulihan sebagian gagal (" + addRbErrors.join("; ") + ")."
    };
  }
  return {
    success: true,
    status: "success",
    message: "Pelanggan ditambahkan ke server.",
    _audit: {
      entityType: "CUSTOMER",
      entityId: id,
      sebelum: "",
      sesudah: { id: id, nama: nama, meterAwal: meterAwal, tunggakan: tunggakan, status: status },
      alasan: String(data.alasan || data.reason || "")
    }
  };
}

function deleteCustomerApi(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var id = String((data && (data.id || data.idPelanggan)) || "").trim();
  if (!id) return { success: false, status: "error", message: "ID kosong." };
  if (!sheetPelanggan || !sheetInput) throw new Error("Sheet DATA PELANGGAN atau INPUT METER belum dibuat.");

  var targetId = id.toUpperCase();
  var customers = sheetPelanggan.getDataRange().getValues();
  var custRow = -1;
  var deletedSnapshot = "";
  var tunggakan = 0;
  for (var i = customers.length - 1; i >= 1; i--) {
    if (String(customers[i][0]).trim().toUpperCase() === targetId) {
      custRow = i + 1;
      tunggakan = Math.max(0, Number(customers[i][3]) || 0);
      deletedSnapshot = {
        id: String(customers[i][0]),
        nama: String(customers[i][1]),
        meterAwal: Number(customers[i][2]) || 0,
        tunggakan: tunggakan,
        status: String(customers[i][4] || "")
      };
      break;
    }
  }

  var meterRows = sheetInput.getDataRange().getValues();
  var meterRow = -1;
  var hasRecordedMeter = false;
  for (var j = meterRows.length - 1; j >= 1; j--) {
    if (String(meterRows[j][0]).trim().toUpperCase() === targetId) {
      meterRow = j + 1;
      hasRecordedMeter = meterRows[j][3] !== "" && meterRows[j][3] !== null && meterRows[j][3] !== undefined;
      break;
    }
  }

  if (custRow === -1 && meterRow === -1) {
    var sheetRevAlready = ss.getSheetByName("PENGAJUAN_REVISI");
    if (sheetRevAlready && sheetRevAlready.getLastRow() >= 2 && sheetRevAlready.getMaxColumns() >= 16) {
      var revAlreadyRows = sheetRevAlready.getRange(2, 1, sheetRevAlready.getLastRow() - 1, 16).getValues();
      var rejectAlreadyTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var revAlreadyChanged = false;
      for (var raIdx = 0; raIdx < revAlreadyRows.length; raIdx++) {
        var raTarget = String(revAlreadyRows[raIdx][3] || "").trim().toUpperCase();
        var raStatus = String(revAlreadyRows[raIdx][12] || "").trim().toUpperCase();
        if (raTarget === targetId && raStatus === "PENDING") {
          var raRowNum = raIdx + 2;
          sheetRevAlready.getRange(raRowNum, 13, 1, 4).setValues([[
            "REJECTED",
            "Sistem",
            rejectAlreadyTs,
            "Ditolak otomatis karena data pelanggan telah dihapus"
          ]]);
          sheetRevAlready.getRange(raRowNum, 15).setNumberFormat("@").setValue(rejectAlreadyTs);
          revAlreadyChanged = true;
        }
      }
      if (revAlreadyChanged) SpreadsheetApp.flush();
    }
    return {
      success: true,
      alreadyProcessed: true,
      status: "success",
      message: "Pelanggan sudah tidak ada."
    };
  }

  var sheetSetting = ss.getSheetByName("SETTING");
  var activePeriod = sheetSetting ? formatPeriodeSheet(sheetSetting.getRange("B3").getValue()) : "";
  var activeMonthKey = activePeriod ? periodToMonthKeySheet(activePeriod) : "";
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var hasActiveTxThisMonth = false;
  if (sheetRiwayat && activeMonthKey) {
    var txRows = sheetRiwayat.getDataRange().getValues();
    for (var t = 1; t < txRows.length; t++) {
      if (String(txRows[t][2] || "").trim().toUpperCase() !== targetId) continue;
      var mth = String(txRows[t][6] || "").trim().toUpperCase();
      if (mth === "DIBATALKAN" || mth.indexOf("REVISI") === 0) continue;
      if (getTxMonthKeySheet(txRows[t][1], txRows[t][0]) === activeMonthKey) {
        hasActiveTxThisMonth = true;
        break;
      }
    }
  }

  var reasons = [];
  if (tunggakan > 0) reasons.push("tunggakan aktif (Rp " + tunggakan + ")");
  if (hasRecordedMeter) reasons.push("catatan meter bulan berjalan sudah terisi");
  if (hasActiveTxThisMonth) reasons.push("transaksi aktif pada periode " + activePeriod);

  var isForce = Boolean(data && data.force === true);
  var cleanAlasan = String((data && (data.alasan || data.reason)) || "").trim();
  if (reasons.length > 0 && (!isForce || cleanAlasan.length < 15)) {
    return {
      success: false,
      status: "error",
      code: "DELETE_PROTECTED",
      reasons: reasons,
      message: "Pelanggan tidak dapat dihapus karena masih memiliki " + reasons.join(", ") +
        ". Aktifkan hapus paksa dan isi alasan minimal 15 karakter."
    };
  }

  var custRowSnapshot = null;
  var custFormatsSnapshot = null;
  var meterRowSnapshot = null;
  var meterFormulasSnapshot = null;
  var meterFormatsSnapshot = null;
  var oldFotoRef = "";
  if (custRow !== -1) {
    var custCols = Math.max(1, sheetPelanggan.getLastColumn());
    var custRangeSnap = sheetPelanggan.getRange(custRow, 1, 1, custCols);
    custRowSnapshot = custRangeSnap.getValues()[0];
    try {
      custFormatsSnapshot = custRangeSnap.getNumberFormats()[0];
    } catch (eCapCustFmt) {
      custFormatsSnapshot = null;
    }
  }
  if (meterRow !== -1) {
    var meterCols = Math.max(1, sheetInput.getLastColumn());
    var meterRangeSnap = sheetInput.getRange(meterRow, 1, 1, meterCols);
    meterRowSnapshot = meterRangeSnap.getValues()[0];
    try {
      meterFormulasSnapshot = meterRangeSnap.getFormulas()[0];
    } catch (eCapMeterF) {
      meterFormulasSnapshot = null;
    }
    try {
      meterFormatsSnapshot = meterRangeSnap.getNumberFormats()[0];
    } catch (eCapMeterFmt) {
      meterFormatsSnapshot = null;
    }
    if (sheetInput.getMaxColumns() >= 11 && meterCols >= 11) {
      oldFotoRef = sheetInput.getRange(meterRow, 11).getValue();
    }
  }

  var deleted = false;
  var custDeleted = false;
  var meterDeleted = false;
  var modifiedRevRows = [];
  try {
    if (custRow !== -1) {
      sheetPelanggan.deleteRow(custRow);
      custDeleted = true;
      deleted = true;
    }
    if (meterRow !== -1) {
      sheetInput.deleteRow(meterRow);
      meterDeleted = true;
      deleted = true;
    }
    if (deleted) {
      var sheetRev = ss.getSheetByName("PENGAJUAN_REVISI");
      if (sheetRev && sheetRev.getLastRow() >= 2 && sheetRev.getMaxColumns() >= 16) {
        var revLastRow = sheetRev.getLastRow();
        var revRows = sheetRev.getRange(2, 1, revLastRow - 1, 16).getValues();
        var rejectTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
        for (var rIdx = 0; rIdx < revRows.length; rIdx++) {
          var rTarget = String(revRows[rIdx][3] || "").trim().toUpperCase();
          var rStatus = String(revRows[rIdx][12] || "").trim().toUpperCase();
          if (rTarget === targetId && rStatus === "PENDING") {
            var sheetRowNum = rIdx + 2;
            var prevCol15Fmt = "";
            try {
              prevCol15Fmt = sheetRev.getRange(sheetRowNum, 15).getNumberFormat();
            } catch (eCapRevFmt) {}
            modifiedRevRows.push({
              rowNum: sheetRowNum,
              vals: [
                revRows[rIdx][12],
                revRows[rIdx][13],
                revRows[rIdx][14],
                revRows[rIdx][15]
              ],
              col15Format: prevCol15Fmt
            });
            sheetRev.getRange(sheetRowNum, 13, 1, 4).setValues([[
              "REJECTED",
              "Sistem",
              rejectTs,
              "Ditolak otomatis karena data pelanggan telah dihapus"
            ]]);
            sheetRev.getRange(sheetRowNum, 15).setNumberFormat("@").setValue(rejectTs);
          }
        }
      }
    }
    SpreadsheetApp.flush();
  } catch (errDelCust) {
    var delRbErrors = [];
    // Kembalikan perubahan status PENGAJUAN_REVISI ke kondisi semula
    if (modifiedRevRows.length > 0) {
      var sheetRevRb = ss.getSheetByName("PENGAJUAN_REVISI");
      if (sheetRevRb) {
        for (var rv = modifiedRevRows.length - 1; rv >= 0; rv--) {
          var revSnap = modifiedRevRows[rv];
          try {
            sheetRevRb.getRange(revSnap.rowNum, 13, 1, 4).setValues([revSnap.vals]);
            if (revSnap.col15Format) {
              try {
                sheetRevRb.getRange(revSnap.rowNum, 15).setNumberFormat(revSnap.col15Format);
              } catch (eRbRevFmt) {}
            }
          } catch (eRbRev) {
            delRbErrors.push("PENGAJUAN_REVISI baris " + revSnap.rowNum + ": " + eRbRev);
          }
        }
      } else {
        delRbErrors.push("PENGAJUAN_REVISI tidak ditemukan saat rollback");
      }
    }
    var restoreRowAtPosition_ = function(sheet, origRowNum, valuesArr, formulasArr, formatsArr) {
      var colsCount = valuesArr.length;
      var payload = [];
      for (var rc = 0; rc < colsCount; rc++) {
        var fm = formulasArr && formulasArr[rc];
        payload.push(fm ? fm : valuesArr[rc]);
      }
      var targetRowNum;
      if (typeof sheet.insertRowBefore === "function" && origRowNum <= sheet.getLastRow()) {
        sheet.insertRowBefore(origRowNum);
        targetRowNum = origRowNum;
      } else {
        sheet.appendRow(payload);
        targetRowNum = sheet.getLastRow();
      }
      var targetRange = sheet.getRange(targetRowNum, 1, 1, colsCount);
      targetRange.setValues([payload]);
      if (formatsArr && formatsArr.length === colsCount) {
        try {
          if (typeof targetRange.setNumberFormats === "function") {
            targetRange.setNumberFormats([formatsArr]);
          }
        } catch (eRbFmts) {}
      }
      try {
        sheet.getRange(targetRowNum, 1).setNumberFormat("@").setValue(valuesArr[0]);
      } catch (eRbIdFmt) {}
    };
    if (custDeleted && custRowSnapshot) {
      try {
        restoreRowAtPosition_(sheetPelanggan, custRow, custRowSnapshot, null, custFormatsSnapshot);
      } catch (eRbDelCust) {
        delRbErrors.push("DATA PELANGGAN: " + eRbDelCust);
      }
    }
    if (meterDeleted && meterRowSnapshot) {
      try {
        restoreRowAtPosition_(sheetInput, meterRow, meterRowSnapshot, meterFormulasSnapshot, meterFormatsSnapshot);
      } catch (eRbDelMeter) {
        delRbErrors.push("INPUT METER: " + eRbDelMeter);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushDelRb) {}
    return {
      success: false,
      status: "error",
      code: "DELETE_CUSTOMER_FAILED",
      rollbackSucceeded: delRbErrors.length === 0,
      message: delRbErrors.length === 0
        ? "Penghapusan pelanggan gagal (" + errDelCust + "). Seluruh data pelanggan, meter, dan status pengajuan revisi telah dipulihkan ke posisi semula."
        : "Penghapusan pelanggan gagal (" + errDelCust + ") dan pemulihan sebagian gagal (" + delRbErrors.join("; ") + "). Segera periksa integritas sheet."
    };
  }

  // Hapus foto Drive HANYA setelah seluruh penghapusan sheet & flush berhasil
  var photoDeleteWarning = "";
  var photoDeleteError = "";
  var photoQueueFailed = false;
  if (deleted && oldFotoRef && typeof hapusFotoMeterDrive_ === "function") {
    try {
      var delPhotoRes = hapusFotoMeterDrive_(oldFotoRef);
      if (!delPhotoRes || delPhotoRes.ok === false) {
        photoDeleteError = (delPhotoRes && delPhotoRes.error) || "Gagal menghapus foto lama dari Drive.";
        var delQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          delQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoRef, id, "deleteCustomer", photoDeleteError);
        }
        photoQueueFailed = !delQueuedOk;
        photoDeleteWarning = delQueuedOk
          ? "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eDelFoto) {
      photoDeleteError = String((eDelFoto && eDelFoto.message) || eDelFoto);
      var delQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        delQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoRef, id, "deleteCustomer", photoDeleteError);
      }
      photoQueueFailed = !delQueuedOkCatch;
      photoDeleteWarning = delQueuedOkCatch
        ? "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  var delAuditMeta = { force: isForce, reasons: reasons };
  if (photoDeleteError) {
    delAuditMeta.photoDeleteFailed = true;
    delAuditMeta.photoDeleteError = photoDeleteError;
    if (photoQueueFailed) {
      delAuditMeta.photoQueueFailed = true;
    }
  }
  var delResponse = {
    success: true,
    alreadyProcessed: !deleted,
    status: "success",
    message: deleted ? "Pelanggan dihapus." : "Pelanggan sudah tidak ada.",
    _audit: deleted ? {
      entityType: "CUSTOMER",
      entityId: id,
      sebelum: deletedSnapshot,
      sesudah: "",
      alasan: cleanAlasan,
      meta: delAuditMeta
    } : undefined
  };
  if (photoDeleteWarning) {
    delResponse.photoDeleteWarning = photoDeleteWarning;
    if (photoQueueFailed) {
      delResponse.photoQueueError = true;
    }
  }
  return delResponse;
}

function updateCustomerApi(data) {
  var alasanCheck = typeof validasiAlasanMin_ === "function"
    ? validasiAlasanMin_(data && (data.alasan || data.reason), 5, "Alasan perubahan data pelanggan")
    : (String((data && (data.alasan || data.reason)) || "").trim().length >= 5
      ? { ok: true, value: String(data.alasan || data.reason).trim() }
      : { ok: false, message: "Alasan perubahan data pelanggan wajib diisi minimal 5 karakter." });
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var id = String(data.id || "").trim();
  if (!id) return { success: false, status: "error", message: "ID kosong." };
  if (!sheetPelanggan) throw new Error("Sheet DATA PELANGGAN belum dibuat.");

  var customers = sheetPelanggan.getDataRange().getValues();
  var targetUpperCust = id.toUpperCase();
  var matchCountCust = 0;
  var matchedIdxCust = -1;
  for (var dupChk = 1; dupChk < customers.length; dupChk++) {
    if (String(customers[dupChk][0]).trim().toUpperCase() === targetUpperCust) {
      matchCountCust++;
      matchedIdxCust = dupChk;
    }
  }
  if (matchCountCust > 1) {
    return {
      success: false,
      status: "error",
      code: "DUPLICATE_CUSTOMER_ID",
      message: "Ditemukan ID pelanggan duplikat '" + id + "' di DATA PELANGGAN. Perbaiki duplikasi terlebih dahulu sebelum mengubah data."
    };
  }
  for (var i = (matchedIdxCust >= 1 ? matchedIdxCust : customers.length); i <= matchedIdxCust; i++) {
    if (i >= 1 && String(customers[i][0]).trim().toUpperCase() === targetUpperCust) {
      var row = i + 1;
      var before = {
        id: String(customers[i][0]),
        nama: String(customers[i][1]),
        meterAwal: Number(customers[i][2]) || 0,
        tunggakan: Number(customers[i][3]) || 0,
        status: String(customers[i][4] || "")
      };
      var nextNama = before.nama;
      if (data.nama !== undefined) {
        nextNama = String(data.nama).trim();
        if (!nextNama) {
          return { success: false, status: "error", message: "Nama pelanggan tidak boleh kosong." };
        }
      }
      var maxMeterEdit = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
      if (data.meterAwal !== undefined) {
        if (data.meterAwal === null || String(data.meterAwal).trim() === "" || typeof data.meterAwal === "boolean" || typeof data.meterAwal === "object" || !isFinite(Number(data.meterAwal)) || Number(data.meterAwal) < 0 || Number(data.meterAwal) > maxMeterEdit) {
          return { success: false, status: "error", message: "Meter awal harus berupa angka valid (0 - " + maxMeterEdit.toLocaleString("id-ID") + ")." };
        }
      }
      if (data.tunggakan !== undefined) {
        if (data.tunggakan === null || String(data.tunggakan).trim() === "" || typeof data.tunggakan === "boolean" || typeof data.tunggakan === "object" || !isFinite(Number(data.tunggakan)) || Number(data.tunggakan) < 0) {
          return { success: false, status: "error", message: "Saldo tunggakan harus berupa angka valid >= 0." };
        }
      }
      // AMS-02: cegah edit pelanggan dari layar lama menimpa pembayaran/perubahan terbaru di server.
      if (data.expectedDataVersion !== undefined && data.expectedDataVersion !== null && data.expectedDataVersion !== "") {
        var curCustVer = getDataVersion_();
        if (Number(data.expectedDataVersion) !== Number(curCustVer)) {
          return {
            success: false,
            status: "error",
            code: "VERSION_CONFLICT",
            serverDataVersion: curCustVer,
            message: "Data server telah berubah (v" + curCustVer + "). Muat ulang data sebelum mengubah data pelanggan."
          };
        }
      }

      var hasMeterAwalChangeReq = data.meterAwal !== undefined;
      var hasTunggakanChangeReq = data.tunggakan !== undefined;
      var effectiveUpdateMeterAwal = hasMeterAwalChangeReq;
      var effectiveUpdateTunggakan = hasTunggakanChangeReq;

      if (hasMeterAwalChangeReq && data.prevMeterAwal !== undefined && Number(data.meterAwal) === Number(data.prevMeterAwal)) {
        effectiveUpdateMeterAwal = false;
      } else if (hasMeterAwalChangeReq && data.prevMeterAwal !== undefined && Number(data.prevMeterAwal) !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          code: "STALE_CUSTOMER",
          message: "Meter awal pelanggan sudah berubah di server. Muat ulang data sebelum mengubah meter awal."
        };
      } else if (hasMeterAwalChangeReq && data.prevMeterAwal === undefined && data.expectedDataVersion === undefined && Number(data.meterAwal) !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          code: "VERSION_REQUIRED",
          message: "Perubahan meter awal memerlukan expectedDataVersion terbaru dari server."
        };
      }

      if (hasTunggakanChangeReq && data.prevTunggakan !== undefined && Number(data.tunggakan) === Number(data.prevTunggakan)) {
        effectiveUpdateTunggakan = false;
      } else if (hasTunggakanChangeReq && data.prevTunggakan !== undefined && Number(data.prevTunggakan) !== before.tunggakan) {
        return {
          success: false,
          status: "error",
          code: "STALE_CUSTOMER",
          message: "Saldo tunggakan pelanggan sudah berubah di server (kemungkinan baru ada pembayaran). Muat ulang data terlebih dahulu."
        };
      } else if (hasTunggakanChangeReq && data.prevTunggakan === undefined && data.expectedDataVersion === undefined && Number(data.tunggakan) !== before.tunggakan) {
        return {
          success: false,
          status: "error",
          code: "VERSION_REQUIRED",
          message: "Perubahan saldo tunggakan memerlukan expectedDataVersion terbaru dari server."
        };
      }

      var nextMeterAwal = effectiveUpdateMeterAwal ? Math.max(0, Number(data.meterAwal) || 0) : before.meterAwal;
      var nextTunggakan = effectiveUpdateTunggakan ? Math.max(0, Number(data.tunggakan) || 0) : before.tunggakan;
      var deltaTunggakan = nextTunggakan - before.tunggakan;

      // Validasi INPUT METER sebelum menulis perubahan apa pun ke DATA PELANGGAN
      var sheetInputUpd = ss.getSheetByName("INPUT METER");
      var inputTargetRow = -1;
      var hasMeterKini = false;
      var oldTunggakanLalu = 0;
      if (sheetInputUpd) {
        var inputLastRow = sheetInputUpd.getLastRow();
        if (inputLastRow >= 2) {
          var inputRowsUpd = sheetInputUpd.getRange(2, 1, inputLastRow - 1, 8).getValues();
          for (var mr = 0; mr < inputRowsUpd.length; mr++) {
            if (String(inputRowsUpd[mr][0]).trim().toUpperCase() === id.toUpperCase()) {
              var mKiniVal = inputRowsUpd[mr][3];
              hasMeterKini = mKiniVal !== "" && mKiniVal !== null && !isNaN(Number(mKiniVal));
              inputTargetRow = mr + 2;
              oldTunggakanLalu = Number(inputRowsUpd[mr][7]) || 0;
              break;
            }
          }
        }
      }

      if (hasMeterKini && effectiveUpdateMeterAwal && nextMeterAwal !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          message: "Meter periode aktif sudah dicatat. Gunakan Revisi Meter -> Koreksi Meter Lalu untuk mengubah meter awal."
        };
      }
      if (hasMeterKini && effectiveUpdateTunggakan && deltaTunggakan !== 0 && (oldTunggakanLalu + deltaTunggakan < 0)) {
        return {
          success: false,
          status: "error",
          message: "Perubahan tunggakan tidak valid karena menghasilkan tunggakan lalu negatif (potensi pembayaran fiktif). Gunakan pembatalan/revisi pembayaran atau revisi meter."
        };
      }

      if (data.nama !== undefined) {
        sheetPelanggan.getRange(row, 2).setValue(safeCell_(nextNama));
        if (sheetInputUpd && inputTargetRow !== -1) {
          var nameCell = sheetInputUpd.getRange(inputTargetRow, 2);
          var nameFormula = nameCell.getFormula ? nameCell.getFormula() : "";
          if (!nameFormula) {
            nameCell.setValue(safeCell_(nextNama));
          }
        }
      }
      if (effectiveUpdateMeterAwal) sheetPelanggan.getRange(row, 3).setValue(nextMeterAwal);
      if (effectiveUpdateTunggakan) {
        sheetPelanggan.getRange(row, 4).setValue(nextTunggakan);
        if (sheetInputUpd && hasMeterKini && inputTargetRow !== -1 && deltaTunggakan !== 0) {
          var updatedTunggakanLalu = oldTunggakanLalu + deltaTunggakan;
          sheetInputUpd.getRange(inputTargetRow, 8).setValue(updatedTunggakanLalu);
          if (typeof pastikanKalkulasiBarisMeter_ === "function") {
            SpreadsheetApp.flush();
            var mCalcVals = sheetInputUpd.getRange(inputTargetRow, 3, 1, 5).getValues()[0];
            var mLaluVal = Number(mCalcVals[0]) || 0;
            var mKiniValCalc = Number(mCalcVals[1]) || 0;
            var mPakaiVal = Math.max(0, mKiniValCalc - mLaluVal);
            var rawTarifCell = mCalcVals[3];
            var hasValidFrozenTarif = rawTarifCell !== "" && rawTarifCell !== null && rawTarifCell !== undefined &&
              typeof rawTarifCell !== "boolean" && isFinite(Number(rawTarifCell)) && Number(rawTarifCell) >= 0;
            var mTarifVal = hasValidFrozenTarif
              ? Number(rawTarifCell)
              : (Number(ambilSettings().settings.tarifDefault) || 0);
            var mBiayaVal = Math.round(mPakaiVal * mTarifVal);
            pastikanKalkulasiBarisMeter_(sheetInputUpd, inputTargetRow, mPakaiVal, mBiayaVal, Math.round(mBiayaVal + updatedTunggakanLalu));
          }
        }
      }
      var outstanding = Math.max(0, nextTunggakan);
      var status = outstanding > 0 ? "BELUM LUNAS" : "LUNAS";
      sinkronkanStatusPelanggan(ss, id, status);
      SpreadsheetApp.flush();
      return {
        success: true,
        status: "success",
        message: "Pelanggan diperbarui.",
        _audit: {
          entityType: "CUSTOMER",
          entityId: id,
          sebelum: before,
          sesudah: { id: id, nama: nextNama, meterAwal: nextMeterAwal, tunggakan: nextTunggakan, status: status },
          alasan: alasanCheck.value
        }
      };
    }
  }
  return { success: false, status: "error", message: "ID tidak ditemukan." };
}

function ambilDataPelanggan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var customers = [];
  if (sheetPelanggan) {
    var cData = sheetPelanggan.getDataRange().getValues();
    for (var i = 1; i < cData.length; i++) {
      if (cData[i][0]) {
        var cTunggakan = Math.max(0, Number(cData[i][3]) || 0);
        customers.push({
          id: String(cData[i][0]),
          nama: String(cData[i][1]),
          meterAwal: Number(cData[i][2]) || 0,
          tunggakan: cTunggakan,
          status: cTunggakan > 0 ? "BELUM LUNAS" : "LUNAS"
        });
      }
    }
  }
  return { status: "success", customers: customers };
}
