/**
 * AIR Management System — DailyBackup.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function readDailyBackupStatus_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props ? props.getProperty(DAILY_BACKUP_STATUS_PROP_KEY) : "";
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (eReadBkSt) {
    return {};
  }
}

function writeDailyBackupStatus_(statusObj) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props) props.setProperty(DAILY_BACKUP_STATUS_PROP_KEY, JSON.stringify(statusObj || {}));
  } catch (eWriteBkSt) {}
}

function clearDailyBackupRetryTriggers_() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === "retryBackupHarianOtomatis") {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }
  } catch (eClrTrig) {}
}

function scheduleDailyBackupRetry_(todayKey, currentRetryCount) {
  if (currentRetryCount >= DAILY_BACKUP_MAX_RETRIES_PER_DAY) return false;
  try {
    clearDailyBackupRetryTriggers_();
    ScriptApp.newTrigger("retryBackupHarianOtomatis")
      .timeBased()
      .after(5 * 60 * 1000)
      .create();
    return true;
  } catch (eSchedRetry) {
    console.error("Gagal menjadwalkan retry backup harian: " + eSchedRetry);
    return false;
  }
}

function retryBackupHarianOtomatis() {
  return buatBackupHarianOtomatis({ isRetry: true });
}

function buatBackupHarianOtomatis(opts) {
  var isRetry = Boolean(opts && opts.isRetry === true);
  var now = new Date();
  var nowIso = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var todayKey = nowIso.slice(0, 10);
  var prevStatus = readDailyBackupStatus_();

  if (isRetry && prevStatus.lastSuccessDate === todayKey) {
    clearDailyBackupRetryTriggers_();
    return {
      success: true,
      alreadyCompletedToday: true,
      backupId: prevStatus.lastBackupId || "",
      backupName: prevStatus.lastBackupName || ""
    };
  }

  var lock = LockService.getScriptLock();
  var hasLock = false;
  var backupFile = null;
  var retryCount = prevStatus.retryDate === todayKey ? (Number(prevStatus.retryCount) || 0) : 0;

  try {
    hasLock = lock.tryLock(15000);
    if (!hasLock) {
      var scheduled = scheduleDailyBackupRetry_(todayKey, retryCount);
      var nextRetryCount = scheduled ? retryCount + 1 : retryCount;
      writeDailyBackupStatus_({
        lastAttemptAt: nowIso,
        lastStatus: "SKIPPED_LOCK_BUSY",
        lastSuccessAt: prevStatus.lastSuccessAt || "",
        lastSuccessDate: prevStatus.lastSuccessDate || "",
        lastBackupId: prevStatus.lastBackupId || "",
        lastBackupName: prevStatus.lastBackupName || "",
        lastFailureAt: nowIso,
        lastError: "Lock sibuk saat backup harian.",
        retryDate: todayKey,
        retryCount: nextRetryCount,
        retryScheduled: scheduled
      });
      console.warn("Backup harian dilewati karena server sedang sibuk memproses transaksi.");
      return {
        success: false,
        retryable: true,
        retryScheduled: scheduled,
        message: scheduled
          ? "Backup harian ditunda karena server sedang sibuk dan dijadwalkan ulang 5 menit lagi."
          : "Backup harian ditunda karena server sedang sibuk."
      };
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error("Spreadsheet aktif tidak ditemukan.");
    var stamp = Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd-HHmmss");
    var backupName = "BACKUP_HARIAN_AMS_" + stamp;
    backupFile = typeof buatBackupSpreadsheet_ === "function"
      ? buatBackupSpreadsheet_(ss, backupName, "Harian")
      : DriveApp.getFileById(ss.getId()).makeCopy(backupName);
    if (typeof bersihkanSheetUsersPadaBackup_ === "function") {
      bersihkanSheetUsersPadaBackup_(backupFile);
    }
    if (typeof bersihkanBackupDriveLama_ === "function") {
      try { bersihkanBackupDriveLama_(); } catch (errHarianCleanup) {}
    }
    var photoCleanupSummary = null;
    if (typeof processFailedPhotoCleanupQueue_ === "function") {
      try {
        photoCleanupSummary = processFailedPhotoCleanupQueue_(20);
      } catch (errPhotoRetry) {
        console.error("Worker retry foto gagal hapus error: " + errPhotoRetry);
      }
    }
    var auditFlushed = 0;
    try {
      var auditSheet = ensureAuditLogSheet_(ss);
      if (auditSheet && typeof flushPendingAuditLogs_ === "function") {
        auditFlushed = flushPendingAuditLogs_(auditSheet);
      }
    } catch (errAuditFlushDaily) {
      console.error("Worker flush audit harian error: " + errAuditFlushDaily);
    }
    clearDailyBackupRetryTriggers_();
    writeDailyBackupStatus_({
      lastAttemptAt: nowIso,
      lastStatus: "VERIFIED",
      lastSuccessAt: nowIso,
      lastSuccessDate: todayKey,
      lastBackupId: backupFile.getId(),
      lastBackupName: backupName,
      lastFailureAt: prevStatus.lastFailureAt || "",
      lastError: "",
      retryDate: todayKey,
      retryCount: 0,
      retryScheduled: false
    });
    return {
      success: true,
      backupId: backupFile.getId(),
      backupName: backupName,
      photoCleanup: photoCleanupSummary,
      auditFlushed: auditFlushed
    };
  } catch (errDailyBackup) {
    // DR-005: hapus salinan jika redaksi atau verifikasi gagal.
    if (backupFile && typeof backupFile.setTrashed === "function") {
      try { backupFile.setTrashed(true); } catch (eTrashDaily) {}
    }
    writeDailyBackupStatus_({
      lastAttemptAt: nowIso,
      lastStatus: "FAILED",
      lastSuccessAt: prevStatus.lastSuccessAt || "",
      lastSuccessDate: prevStatus.lastSuccessDate || "",
      lastBackupId: prevStatus.lastBackupId || "",
      lastBackupName: prevStatus.lastBackupName || "",
      lastFailureAt: nowIso,
      lastError: String(errDailyBackup),
      retryDate: todayKey,
      retryCount: retryCount,
      retryScheduled: false
    });
    throw errDailyBackup;
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRelDaily) {}
    }
  }
}

function pasangTriggerBackupHarian() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "buatBackupHarianOtomatis") {
      return { success: true, message: "Trigger backup harian sudah terpasang." };
    }
  }
  ScriptApp.newTrigger("buatBackupHarianOtomatis")
    .timeBased()
    .everyDays(1)
    .atHour(2)
    .create();
  return { success: true, message: "Trigger backup harian berhasil dipasang (sekitar pukul 02:00)." };
}

function bersihkanFotoArsipLama_(retentionMonths) {
  var months = Math.max(1, Math.floor(Number(retentionMonths) || 12));
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, message: "Server sedang sibuk. Coba lagi sesaat." };
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var allSheets = ss.getSheets();
    var nowYm = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM").split("-");
    var nowTotalMonths = parseInt(nowYm[0], 10) * 12 + parseInt(nowYm[1], 10);

    var monthAliases = {
      januari: 1, jan: 1, january: 1,
      februari: 2, feb: 2, february: 2,
      maret: 3, mar: 3, march: 3,
      april: 4, apr: 4,
      mei: 5, may: 5,
      juni: 6, jun: 6, june: 6,
      juli: 7, jul: 7, july: 7,
      agustus: 8, agu: 8, ags: 8, aug: 8, august: 8,
      september: 9, sep: 9, sept: 9,
      oktober: 10, okt: 10, oct: 10, october: 10,
      november: 11, nov: 11, nopember: 11,
      desember: 12, des: 12, dec: 12, december: 12
    };

    var scannedSheets = 0;
    var cleanedSheets = [];
    var deletedPhotos = 0;
    var skippedSharedPhotos = 0;
    var failedPhotos = 0;

    var expiredSheetNames = {};
    for (var ei = 0; ei < allSheets.length; ei++) {
      var esh = allSheets[ei];
      var eName = esh.getName();
      if (eName.indexOf("ARSIP METER ") !== 0) continue;
      var ePeriodText = eName.slice("ARSIP METER ".length).trim();
      var eMatchYm = ePeriodText.match(/^(\d{4})[-/\s](\d{1,2})$/);
      var eMatchName = ePeriodText.match(/^([A-Za-z]+)\s+(\d{4})$/);
      var eSheetYear = 0;
      var eSheetMonth = 0;
      if (eMatchYm) {
        eSheetYear = parseInt(eMatchYm[1], 10);
        eSheetMonth = parseInt(eMatchYm[2], 10);
      } else if (eMatchName) {
        eSheetYear = parseInt(eMatchName[2], 10);
        eSheetMonth = monthAliases[eMatchName[1].toLowerCase()] || 0;
      }
      if (!eSheetYear || !eSheetMonth || eSheetMonth < 1 || eSheetMonth > 12) continue;
      var eAgeMonths = nowTotalMonths - (eSheetYear * 12 + eSheetMonth);
      if (eAgeMonths > months) {
        expiredSheetNames[eName] = true;
      }
    }

    var activeReferencedFileIds = {};
    var registerRefsFromSheet_ = function(shRef) {
      if (!shRef || shRef.getLastRow() < 2 || shRef.getMaxColumns() < 11) return;
      var refVals = shRef.getRange(2, 11, shRef.getLastRow() - 1, 1).getValues();
      for (var rv = 0; rv < refVals.length; rv++) {
        var rId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(refVals[rv][0]) : "";
        if (rId) activeReferencedFileIds[rId] = true;
      }
    };
    for (var ai = 0; ai < allSheets.length; ai++) {
      var ash = allSheets[ai];
      var aName = ash.getName();
      if (aName === "INPUT METER" || (aName.indexOf("ARSIP METER ") === 0 && !expiredSheetNames[aName])) {
        registerRefsFromSheet_(ash);
      }
    }

    for (var i = 0; i < allSheets.length; i++) {
      var sh = allSheets[i];
      var name = sh.getName();
      if (!expiredSheetNames[name]) continue;

      scannedSheets++;
      var lastRow = sh.getLastRow();
      if (lastRow < 2 || sh.getMaxColumns() < 11) continue;

      var photoRange = sh.getRange(2, 11, lastRow - 1, 1);
      var photoVals = photoRange.getValues();
      var sheetDeleted = 0;
      for (var r = 0; r < photoVals.length; r++) {
        var ref = photoVals[r][0];
        if (!ref) continue;
        var targetFileId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(ref) : "";
        if (targetFileId && activeReferencedFileIds[targetFileId]) {
          skippedSharedPhotos++;
          continue;
        }
        var trashRes = hapusFotoMeterDrive_(ref);
        if (trashRes && trashRes.ok) {
          photoVals[r][0] = "";
          deletedPhotos++;
          sheetDeleted++;
        } else {
          failedPhotos++;
        }
      }
      if (sheetDeleted > 0) {
        photoRange.setValues(photoVals);
        cleanedSheets.push(name);
      }
    }

    if (deletedPhotos > 0) {
      SpreadsheetApp.flush();
    }

    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "updateSettings",
      entityType: "SYSTEM",
      entityId: "ARSIP_FOTO",
      sebelum: "",
      sesudah: {
        retentionMonths: months,
        scannedSheets: scannedSheets,
        cleanedSheets: cleanedSheets,
        deletedPhotos: deletedPhotos,
        skippedSharedPhotos: skippedSharedPhotos,
        failedPhotos: failedPhotos
      },
      alasan: "Pembersihan foto arsip meter lebih dari " + months + " bulan",
      meta: { source: "sheet-menu" }
    });

    return {
      success: failedPhotos === 0,
      retentionMonths: months,
      scannedSheets: scannedSheets,
      cleanedSheets: cleanedSheets,
      deletedPhotos: deletedPhotos,
      skippedSharedPhotos: skippedSharedPhotos,
      failedPhotos: failedPhotos,
      message: deletedPhotos > 0
        ? ("Berhasil membersihkan " + deletedPhotos + " foto arsip dari " + cleanedSheets.length + " sheet arsip (>" + months + " bulan)." +
          (skippedSharedPhotos > 0 ? " " + skippedSharedPhotos + " foto dilewati karena masih direferensikan sheet lain." : "") +
          (failedPhotos > 0 ? " " + failedPhotos + " foto gagal dihapus (tautan tetap disimpan)." : "") +
          " Angka meter tetap utuh.")
        : (failedPhotos > 0
          ? ("Gagal menghapus " + failedPhotos + " foto arsip; tautan tetap dipertahankan.")
          : ("Tidak ada foto arsip (> " + months + " bulan) yang perlu dibersihkan. Sheet arsip lama diperiksa: " + scannedSheets + "."))
    };
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function dialogBersihkanFotoArsipLama() {
  var ui = SpreadsheetApp.getUi();
  var confirm = ui.alert(
    "🧹 Bersihkan Foto Arsip (>12 Bulan)",
    "Tindakan ini akan memindahkan file foto Google Drive yang tertaut pada kolom K di sheet ARSIP METER berusia lebih dari 12 bulan ke Trash dan mengosongkan tautan fotonya.\n\nSheet arsip dan angka meter (kolom A:J) TIDAK akan dihapus. Lanjutkan?",
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  var result = bersihkanFotoArsipLama_(12);
  if (result && result.success) {
    ui.alert("✅ Selesai", result.message, ui.ButtonSet.OK);
  } else {
    ui.alert("❌ Gagal", (result && result.message) || "Gagal membersihkan foto arsip.", ui.ButtonSet.OK);
  }
}
