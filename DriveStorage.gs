/**
 * AIR Management System — DriveStorage.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function extractDriveFileIdGas_(fileIdOrRef) {
  var raw = String(fileIdOrRef || "").trim();
  if (!raw) return "";
  if (raw.indexOf("drive:") === 0) {
    var legacyId = raw.slice(6).trim();
    return /^[A-Za-z0-9_-]{10,120}$/.test(legacyId) ? legacyId : "";
  }
  if (/^[A-Za-z0-9_-]{10,120}$/.test(raw)) {
    return raw;
  }
  if (!/^https?:\/\//i.test(raw)) {
    return "";
  }
  var hostMatch = raw.match(/^https?:\/\/([^/?#]+)/i);
  var host = hostMatch ? hostMatch[1].toLowerCase() : "";
  if (host === "drive.google.com" || host === "docs.google.com") {
    var pathMatch = raw.match(/\/file\/d\/([A-Za-z0-9_-]{10,120})(?:[/?#]|$)/i);
    if (pathMatch) return pathMatch[1];
    var idParamMatch = raw.match(/[?&]id=([A-Za-z0-9_-]{10,120})(?:[&#]|$)/i);
    if (idParamMatch) return idParamMatch[1];
  } else if (host === "lh3.googleusercontent.com") {
    var lhMatch = raw.match(/\/d\/([A-Za-z0-9_-]{10,120})(?:[=/?#]|$)/i);
    if (lhMatch) return lhMatch[1];
  }
  return "";
}

function deteksiMimeFotoBytes_(bytes) {
  if (!bytes || bytes.length < 12) return null;
  var b = function(i) { return bytes[i] & 0xFF; };
  // JPEG: FF D8 FF
  if (b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47 &&
    b(4) === 0x0D && b(5) === 0x0A && b(6) === 0x1A && b(7) === 0x0A
  ) {
    return { mimeType: "image/png", ext: "png" };
  }
  // WEBP: RIFF....WEBP
  if (
    b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 &&
    b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

function validasiFotoBase64_(fotoDataUrl) {
  if (!fotoDataUrl || typeof fotoDataUrl !== "string") {
    return { ok: false, message: "Data foto tidak valid." };
  }
  var trimmed = fotoDataUrl.trim();
  var commaIdx = trimmed.indexOf(",");
  if (commaIdx === -1) {
    return { ok: false, message: "Format data URL foto tidak valid." };
  }
  var meta = trimmed.slice(0, commaIdx);
  if (!/^data:image\/(?:png|jpeg|jpg|webp);base64$/i.test(meta)) {
    return { ok: false, message: "Format foto tidak didukung. Gunakan hanya JPEG, PNG, atau WebP." };
  }
  var rawB64 = trimmed.slice(commaIdx + 1);
  if (!rawB64 || rawB64.length > 546140) {
    return { ok: false, message: "Ukuran foto melebihi batas maksimal 400 KB." };
  }
  var cleanB64 = rawB64.replace(/\s+/g, "");
  if (!cleanB64 || cleanB64.length > MAX_PHOTO_BASE64_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(cleanB64)) {
    return { ok: false, message: "Data base64 foto tidak valid atau terlalu besar (maksimal 400 KB)." };
  }
  var bytes;
  try {
    bytes = Utilities.base64Decode(cleanB64);
  } catch (errDecode) {
    return { ok: false, message: "Gagal membaca data foto." };
  }
  if (!bytes || bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
    return { ok: false, message: "Ukuran foto melebihi batas maksimal 400 KB." };
  }
  var detected = deteksiMimeFotoBytes_(bytes);
  if (!detected) {
    return { ok: false, message: "Isi file bukan gambar JPEG, PNG, atau WebP yang valid." };
  }
  return { ok: true, bytes: bytes, mimeType: detected.mimeType, ext: detected.ext };
}

function sanitizeDriveCacheKey_(raw) {
  return String(raw || "DEFAULT").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 60);
}

function getOrCreateDriveFolderCached_(parentFolder, folderName, propKey) {
  var cache = null;
  var props = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {}

  var cachedId = "";
  if (cache && propKey) {
    try { cachedId = String(cache.get(propKey) || "").trim(); } catch (eCG) {}
  }
  if (!cachedId && props && propKey) {
    try { cachedId = String(props.getProperty(propKey) || "").trim(); } catch (ePG) {}
  }

  if (cachedId) {
    try {
      var byId = DriveApp.getFolderById ? DriveApp.getFolderById(cachedId) : null;
      if (byId && (!byId.isTrashed || !byId.isTrashed())) {
        if (cache && propKey) {
          try { cache.put(propKey, cachedId, 21600); } catch (eCP) {}
        }
        return byId;
      }
    } catch (eById) {}
  }

  var container = parentFolder || DriveApp;
  var iter = container.getFoldersByName(folderName);
  var folder = null;
  while (iter && iter.hasNext && iter.hasNext()) {
    var candidate = iter.next();
    if (!candidate.isTrashed || !candidate.isTrashed()) {
      folder = candidate;
      break;
    }
  }
  if (!folder) {
    folder = container.createFolder(folderName);
  }

  var newId = folder && folder.getId ? String(folder.getId() || "").trim() : "";
  if (newId && propKey) {
    if (cache) {
      try { cache.put(propKey, newId, 21600); } catch (eCP2) {}
    }
    if (props) {
      try { props.setProperty(propKey, newId); } catch (ePP2) {}
    }
  }
  return folder;
}

function getBanyuRootFolder_() {
  return getOrCreateDriveFolderCached_(null, DRIVE_ROOT_FOLDER_NAME, "BANYU_DRV_ROOT");
}

function getBanyuPhotoFolder_(periodeText) {
  var root = getBanyuRootFolder_();
  var fotoRoot = getOrCreateDriveFolderCached_(root, FOTO_SUBFOLDER_NAME, "BANYU_DRV_FOTO_ROOT");
  var periodName = formatPeriodeCode(periodeText) || "Umum";
  var periodKey = "BANYU_DRV_FOTO_" + sanitizeDriveCacheKey_(periodName);
  return getOrCreateDriveFolderCached_(fotoRoot, periodName, periodKey);
}

function getBanyuBackupFolder_(category) {
  var safeCat = BACKUP_CATEGORY_FOLDERS[category] || "Manual";
  var root = getBanyuRootFolder_();
  var backupRoot = getOrCreateDriveFolderCached_(root, BACKUP_SUBFOLDER_NAME, "BANYU_DRV_BACKUP_ROOT");
  var catKey = "BANYU_DRV_BACKUP_" + sanitizeDriveCacheKey_(safeCat);
  return getOrCreateDriveFolderCached_(backupRoot, safeCat, catKey);
}

function buatBackupSpreadsheet_(ss, backupName, category) {
  var sourceFile = DriveApp.getFileById(ss.getId());
  var targetFolder = null;
  try {
    targetFolder = getBanyuBackupFolder_(category);
  } catch (errFolder) {
    console.error("Peringatan folder backup Drive (" + category + "): " + errFolder);
  }
  if (targetFolder) {
    try {
      return sourceFile.makeCopy(backupName, targetFolder);
    } catch (errCopyDest) {
      console.error("Gagal menyalin backup langsung ke folder tujuan (" + category + "), mencoba salin lalu pindah: " + errCopyDest);
      var fallbackCopy = sourceFile.makeCopy(backupName);
      if (fallbackCopy && fallbackCopy.moveTo) {
        try {
          fallbackCopy.moveTo(targetFolder);
        } catch (errMove) {
          console.error("Peringatan: backup '" + backupName + "' berhasil dibuat tetapi gagal dipindahkan ke folder '" + category + "': " + errMove);
        }
        try {
          if (fallbackCopy.getParents && targetFolder.getId) {
            var expectedFolderId = targetFolder.getId();
            var parentsIter = fallbackCopy.getParents();
            var inTarget = false;
            while (parentsIter && parentsIter.hasNext && parentsIter.hasNext()) {
              var parent = parentsIter.next();
              if (parent && parent.getId && parent.getId() === expectedFolderId) {
                inTarget = true;
                break;
              }
            }
            if (!inTarget) {
              console.error("Peringatan: backup '" + backupName + "' tidak berada di folder tujuan '" + category + "'.");
            }
          }
        } catch (errVerifyParent) {}
      }
      return fallbackCopy;
    }
  }
  return sourceFile.makeCopy(backupName);
}

function simpanLinkFotoMeterDeferred_(idPelanggan, targetRowHint, expectedMeterKini, fotoUrl, saveMeterCacheKey, expectedPeriodeOpt, expectedActionIdOpt) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
  if (!sheetInput) return { ok: false, reason: "NO_SHEET" };

  // PHOTO-001: pastikan periode aktif belum berubah sejak pencatatan meter (mis. akibat rollover saat upload foto).
  if (expectedPeriodeOpt !== undefined && expectedPeriodeOpt !== null && String(expectedPeriodeOpt).trim() !== "") {
    var sheetSetting = ss.getSheetByName("SETTING");
    var curPeriodeRaw = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
    var expectedKey = typeof periodToMonthKeySheet === "function"
      ? periodToMonthKeySheet(formatPeriodeCode(expectedPeriodeOpt))
      : String(expectedPeriodeOpt).trim().toLowerCase();
    var currentKey = typeof periodToMonthKeySheet === "function"
      ? periodToMonthKeySheet(formatPeriodeCode(curPeriodeRaw))
      : String(curPeriodeRaw).trim().toLowerCase();
    if (expectedKey && currentKey && expectedKey !== currentKey) {
      return { ok: false, reason: "PERIOD_CHANGED" };
    }
  }

  // PHOTO-001: bila cache saveMeter mencatat ID aksi berbeda untuk kunci yang sama, tolak penempelan foto.
  var expectedActClean = String(expectedActionIdOpt || "").trim();
  if (saveMeterCacheKey && expectedActClean) {
    try {
      var cacheCheck = CacheService.getScriptCache();
      var rawCheck = cacheCheck.get(saveMeterCacheKey);
      if (rawCheck) {
        var parsedCheck = JSON.parse(rawCheck);
        if (parsedCheck && parsedCheck.actionId && String(parsedCheck.actionId).trim() !== expectedActClean) {
          return { ok: false, reason: "ACTION_CHANGED" };
        }
      }
    } catch (eChkCache) {}
  }

  var targetUpper = String(idPelanggan || "").trim().toUpperCase();
  var matchedRow = -1;
  var lastRow = sheetInput.getLastRow();
  if (targetRowHint >= 2 && targetRowHint <= lastRow) {
    var hintId = String(sheetInput.getRange(targetRowHint, 1).getValue() || "").trim().toUpperCase();
    if (hintId === targetUpper) {
      matchedRow = targetRowHint;
    }
  }
  if (matchedRow === -1 && lastRow >= 2) {
    var idCol = sheetInput.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < idCol.length; i++) {
      if (String(idCol[i][0] || "").trim().toUpperCase() === targetUpper) {
        matchedRow = i + 2;
        break;
      }
    }
  }
  if (matchedRow === -1) return { ok: false, reason: "ROW_MISSING" };

  var curMeterRaw = sheetInput.getRange(matchedRow, 4).getValue();
  if (curMeterRaw === "" || curMeterRaw === null || Number(curMeterRaw) !== Number(expectedMeterKini)) {
    return { ok: false, reason: "METER_CHANGED" };
  }

  if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
    sheetInput.getRange(1, 11).setValue("LINK FOTO")
      .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
  }
  sheetInput.getRange(matchedRow, 11).setValue(fotoUrl);
  SpreadsheetApp.flush();

  if (saveMeterCacheKey) {
    try {
      var cache = CacheService.getScriptCache();
      var rawCached = cache.get(saveMeterCacheKey);
      if (rawCached) {
        var parsed = JSON.parse(rawCached);
        parsed.fotoUrl = fotoUrl;
        cache.put(saveMeterCacheKey, JSON.stringify(parsed), 21600);
      }
    } catch (eUpdCache) {}
  }
  return { ok: true, row: matchedRow };
}

function rapikanFolderDriveBanyu() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var movedBackups = 0;
  var movedPhotos = 0;
  var seenFileIds = {};

  var moveBackupFile = function(file) {
    if (!file || !file.moveTo) return;
    var fid = file.getId ? file.getId() : "";
    if (fid && seenFileIds[fid]) return;
    if (fid) seenFileIds[fid] = true;
    if (ss && ss.getId && fid === ss.getId()) return;

    var fname = String(file.getName() || "");
    var category = "";
    if (/^BACKUP_HARIAN_AMS_/.test(fname)) category = "Harian";
    else if (/^BACKUP_TUTUP_PERIODE_/.test(fname)) category = "Tutup Periode";
    else if (/^BACKUP_MIGRASI_V2_/.test(fname)) category = "Migrasi";
    else if (/^BACKUP_AIR_RESET_/.test(fname)) category = "Reset";
    else if (/^BACKUP_AIR_/.test(fname)) category = "Manual";
    if (!category) return;

    var targetFolder = getBanyuBackupFolder_(category);
    if (!targetFolder) return;
    file.moveTo(targetFolder);
    movedBackups++;
  };

  try {
    if (ss && ss.getId) {
      var parents = DriveApp.getFileById(ss.getId()).getParents();
      while (parents && parents.hasNext && parents.hasNext()) {
        var parentFolder = parents.next();
        var filesIter = parentFolder.getFiles();
        while (filesIter && filesIter.hasNext && filesIter.hasNext()) {
          moveBackupFile(filesIter.next());
        }
      }
    }
  } catch (errMoveBackups) {
    console.error("Peringatan rapikan backup Drive: " + errMoveBackups);
  }

  try {
    var legacyIter = DriveApp.getFoldersByName(LEGACY_FOTO_ROOT_FOLDER_NAME);
    while (legacyIter && legacyIter.hasNext && legacyIter.hasNext()) {
      var legacyRoot = legacyIter.next();
      if (legacyRoot.isTrashed && legacyRoot.isTrashed()) continue;
      var periodIter = legacyRoot.getFolders ? legacyRoot.getFolders() : null;
      while (periodIter && periodIter.hasNext && periodIter.hasNext()) {
        var oldPeriodFolder = periodIter.next();
        var periodName = String(oldPeriodFolder.getName() || "").trim() || "Umum";
        var newPeriodFolder = getBanyuPhotoFolder_(periodName);
        var pFiles = oldPeriodFolder.getFiles ? oldPeriodFolder.getFiles() : null;
        while (pFiles && pFiles.hasNext && pFiles.hasNext()) {
          var pf = pFiles.next();
          if (pf.moveTo) {
            pf.moveTo(newPeriodFolder);
            movedPhotos++;
          }
        }
        try {
          if (oldPeriodFolder.getFiles && !oldPeriodFolder.getFiles().hasNext() && oldPeriodFolder.setTrashed) {
            oldPeriodFolder.setTrashed(true);
          }
        } catch (errTrashOldPeriod) {}
      }
      var looseFiles = legacyRoot.getFiles ? legacyRoot.getFiles() : null;
      if (looseFiles && looseFiles.hasNext && looseFiles.hasNext()) {
        var generalFolder = getBanyuPhotoFolder_("Umum");
        while (looseFiles.hasNext()) {
          var lf = looseFiles.next();
          if (lf.moveTo) {
            lf.moveTo(generalFolder);
            movedPhotos++;
          }
        }
      }
      try {
        var emptyFolders = !legacyRoot.getFolders || !legacyRoot.getFolders().hasNext();
        var emptyFiles = !legacyRoot.getFiles || !legacyRoot.getFiles().hasNext();
        if (emptyFolders && emptyFiles && legacyRoot.setTrashed) {
          legacyRoot.setTrashed(true);
        }
      } catch (errTrashLegacy) {}
    }
  } catch (errMovePhotos) {
    console.error("Peringatan rapikan foto Drive: " + errMovePhotos);
  }

  var summary = "Struktur folder " + DRIVE_ROOT_FOLDER_NAME + " siap. Dipindahkan: " + movedBackups + " file backup, " + movedPhotos + " file foto.";
  try {
    SpreadsheetApp.getUi().alert("📂 Drive Berhasil Dirapikan", summary, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (errUi) {}
  return { success: true, movedBackups: movedBackups, movedPhotos: movedPhotos, message: summary };
}

function simpanFotoMeterKeDrive(idPelanggan, namaPelanggan, periodeText, fotoDataUrl, preValidated) {
  if (!preValidated && (!fotoDataUrl || String(fotoDataUrl).indexOf("data:image/") !== 0)) return "";
  try {
    var checked = preValidated && preValidated.ok ? preValidated : validasiFotoBase64_(String(fotoDataUrl || ""));
    if (!checked.ok) {
      console.error("Validasi foto meter ditolak (" + idPelanggan + "): " + checked.message);
      return "";
    }

    var targetFolder = getBanyuPhotoFolder_(periodeText);

    var safeId = String(idPelanggan || "PLG").trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 30);
    var safeNama = String(namaPelanggan || "Pelanggan").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 30);
    var stamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    var fileName = safeId + "_" + safeNama + "_" + stamp + "." + checked.ext;

    var blob = Utilities.newBlob(checked.bytes, checked.mimeType, fileName);
    var file = targetFolder.createFile(blob);
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (errShare) {
      console.error("Gagal mengamankan izin PRIVATE foto meter (" + idPelanggan + "), file dibatalkan: " + errShare.toString());
      try {
        file.setTrashed(true);
      } catch (errTrashFail) {
        console.error("Gagal membuang foto meter yang gagal diamankan (" + idPelanggan + "): " + errTrashFail.toString());
      }
      return "";
    }
    return "https://drive.google.com/file/d/" + file.getId() + "/view";
  } catch (errDrive) {
    console.error("Gagal upload foto meter ke Drive (" + idPelanggan + "): " + errDrive.toString());
    return "";
  }
}

function hapusFotoMeterDrive_(fotoUrlOrId) {
  if (!fotoUrlOrId) return { ok: false, fileId: "", error: "Referensi foto kosong." };
  var fileId = "";
  try {
    fileId = typeof extractDriveFileIdGas_ === "function"
      ? extractDriveFileIdGas_(fotoUrlOrId)
      : "";
    if (!fileId) {
      return { ok: false, fileId: "", error: "ID file Google Drive tidak valid." };
    }
    DriveApp.getFileById(fileId).setTrashed(true);
    try {
      var photoCache = CacheService.getScriptCache();
      photoCache.remove("AIR_PHOTO_AUTH_" + fileId);
      photoCache.remove("AIR_PHOTO_AUTH_ADMIN_" + fileId);
    } catch (ePhotoCacheDel) {
      console.error("Gagal membersihkan cache otorisasi foto (" + fileId + "): " + ePhotoCacheDel);
    }
    return { ok: true, fileId: fileId, error: "" };
  } catch (e) {
    console.error("Gagal menghapus foto Drive (" + (fileId || String(fotoUrlOrId)) + "): " + e);
    return { ok: false, fileId: fileId, error: String((e && e.message) || e) };
  }
}
