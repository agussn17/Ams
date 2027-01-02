/**
 * AIR Management System — ApiDriveBackup.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function bersihkanBackupDriveLama_(maxKeepRecent, dailyRetentionDays) {
  var keepRecent = Math.max(1, Number(maxKeepRecent) || MAX_DRIVE_BACKUPS);
  var keepDays = Math.max(1, Number(dailyRetentionDays) || MAX_DAILY_BACKUP_DAYS);
  var keepHarian = 14;
  var keepTutupPeriode = 12;
  var keepOps = 10;
  var groups = {
    manual: [],
    harian: [],
    tutup: [],
    ops: []
  };
  var seenIds = {};
  var collectFromIter = function(iter) {
    while (iter.hasNext()) {
      var file = iter.next();
      var fid = file.getId ? file.getId() : "";
      if (fid && seenIds[fid]) continue;
      if (fid) seenIds[fid] = true;
      var fname = String(file.getName() || "");
      var createdMs = file.getDateCreated ? file.getDateCreated().getTime() : 0;
      var mManual = fname.match(/^BACKUP_AIR_(\d{8})-(\d{6})$/);
      if (mManual) {
        groups.manual.push({ file: file, createdMs: createdMs, name: fname, dateKey: mManual[1] });
        continue;
      }
      var mHarian = fname.match(/^BACKUP_HARIAN_AMS_(\d{8})-(\d{6})$/);
      if (mHarian) {
        groups.harian.push({ file: file, createdMs: createdMs, name: fname, dateKey: mHarian[1] });
        continue;
      }
      var mTutup = fname.match(/^BACKUP_TUTUP_PERIODE_.+_(\d{8})-(\d{6})$/);
      if (mTutup) {
        groups.tutup.push({ file: file, createdMs: createdMs, name: fname, dateKey: mTutup[1] });
        continue;
      }
      var mOps = fname.match(/^BACKUP_(?:AIR_RESET|MIGRASI_V2)_.*(\d{8})-(\d{6})$/);
      if (mOps) {
        groups.ops.push({ file: file, createdMs: createdMs, name: fname, dateKey: mOps[1] });
      }
    }
  };

  var usedAnyFolder = false;
  var searchQuery = "(title contains 'BACKUP_AIR_' or title contains 'BACKUP_HARIAN_AMS_' or title contains 'BACKUP_TUTUP_PERIODE_' or title contains 'BACKUP_MIGRASI_V2_') and trashed = false";
  var collectFolderFiles = function(folder) {
    if (!folder) return;
    usedAnyFolder = true;
    if (folder.searchFiles) {
      collectFromIter(folder.searchFiles(searchQuery));
    } else if (folder.getFiles) {
      collectFromIter(folder.getFiles());
    }
  };
  try {
    if (typeof getBanyuBackupFolder_ === "function") {
      var cats = ["Harian", "Tutup Periode", "Migrasi", "Manual", "Reset"];
      for (var cIdx = 0; cIdx < cats.length; cIdx++) {
        try {
          collectFolderFiles(getBanyuBackupFolder_(cats[cIdx]));
        } catch (errCatScan) {}
      }
    }
  } catch (errBanyuScan) {}
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss && ss.getId) {
      var parents = DriveApp.getFileById(ss.getId()).getParents();
      while (parents.hasNext()) {
        collectFolderFiles(parents.next());
      }
    }
  } catch (errParent) {}

  if (!usedAnyFolder && DriveApp.searchFiles) {
    collectFromIter(DriveApp.searchFiles(searchQuery));
  }

  var sortNewestFirst = function(a, b) {
    if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
    return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0);
  };

  var trashFailures = 0;
  var pruneSimple = function(list, maxKeep) {
    if (list.length <= maxKeep) return;
    list.sort(sortNewestFirst);
    for (var idx = maxKeep; idx < list.length; idx++) {
      try {
        list[idx].file.setTrashed(true);
      } catch (errTrashSimple) {
        trashFailures++;
        console.error("Gagal membuang backup lama '" + list[idx].name + "': " + errTrashSimple);
      }
    }
  };

  var backups = groups.manual;
  if (backups.length > keepRecent) {
    backups.sort(sortNewestFirst);
    var cutoffDate = new Date(Date.now() - (keepDays - 1) * 24 * 60 * 60 * 1000);
    var cutoffKey = Utilities.formatDate(cutoffDate, "Asia/Jakarta", "yyyyMMdd");
    var keptByDay = {};
    for (var i = 0; i < backups.length; i++) {
      var b = backups[i];
      if (i < keepRecent) {
        keptByDay[b.dateKey] = true;
        continue;
      }
      if (b.dateKey >= cutoffKey && !keptByDay[b.dateKey]) {
        keptByDay[b.dateKey] = true;
        continue;
      }
      try {
        b.file.setTrashed(true);
      } catch (errTrash) {
        trashFailures++;
        console.error("Gagal membuang backup manual lama '" + b.name + "': " + errTrash);
      }
    }
  }

  pruneSimple(groups.harian, keepHarian);
  pruneSimple(groups.tutup, keepTutupPeriode);
  pruneSimple(groups.ops, keepOps);
  if (trashFailures > 0) {
    console.error("Peringatan pembersihan backup Drive: " + trashFailures + " file gagal dibuang.");
  }
}

function bersihkanSheetUsersPadaBackup_(backupFile) {
  if (!backupFile || !backupFile.getId) return;
  var backupSs = SpreadsheetApp.openById(backupFile.getId());
  var sheetUsers = backupSs.getSheetByName("USERS");
  if (!sheetUsers) return;
  var lastRow = sheetUsers.getLastRow();
  if (lastRow >= 2) {
    var count = lastRow - 1;
    var redactedValues = [];
    for (var r = 0; r < count; r++) {
      redactedValues.push(["[REDACTED]"]);
    }
    sheetUsers.getRange(2, 3, count, 1).setValues(redactedValues);
    SpreadsheetApp.flush();
    // DR-005: verifikasi ulang seluruh kolom password benar-benar ter-redaksi.
    var verifiedValues = sheetUsers.getRange(2, 3, count, 1).getValues();
    for (var vr = 0; vr < verifiedValues.length; vr++) {
      if (String(verifiedValues[vr][0] || "") !== "[REDACTED]") {
        throw new Error("Verifikasi redaksi password backup gagal pada baris USERS " + (vr + 2) + ".");
      }
    }
  }
}
