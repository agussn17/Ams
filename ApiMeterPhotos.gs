/**
 * AIR Management System — ApiMeterPhotos.gs
 * Endpoint API pengambilan foto meter yang telah diotorisasi.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

function ambilFotoMeterApi_(fileIdOrRef, session) {
  try {
    var fileId = extractDriveFileIdGas_(fileIdOrRef);
    if (!fileId) {
      return { success: false, status: "error", message: "Referensi foto tidak valid." };
    }

    var isAdminUser = Boolean(session && !isNonAdminSession_(session));
    var isAuthorizedFile = false;
    var photoAuthCache = null;
    var photoAuthCacheKey = "AIR_PHOTO_AUTH_" + fileId;
    var photoAdminCacheKey = "AIR_PHOTO_AUTH_ADMIN_" + fileId;
    try {
      photoAuthCache = CacheService.getScriptCache();
      if (photoAuthCache) {
        if (photoAuthCache.get(photoAuthCacheKey) === "1") {
          isAuthorizedFile = true;
        } else if (isAdminUser && photoAuthCache.get(photoAdminCacheKey) === "1") {
          isAuthorizedFile = true;
        }
      }
    } catch (ePhotoCacheGet) {}

    if (!isAuthorizedFile) {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
      if (sheetInput && sheetInput.getLastRow() > 1 && sheetInput.getMaxColumns() >= 11) {
        var kVals = sheetInput.getRange(2, 11, sheetInput.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < kVals.length; i++) {
          if (extractDriveFileIdGas_(kVals[i][0]) === fileId) {
            isAuthorizedFile = true;
            break;
          }
        }
      }
      if (isAuthorizedFile && photoAuthCache) {
        try {
          photoAuthCache.put(photoAuthCacheKey, "1", 300);
        } catch (ePhotoCachePut) {}
      }
      if (!isAuthorizedFile && isAdminUser && ss) {
        var allSheets = ss.getSheets();
        for (var sIdx = 0; sIdx < allSheets.length; sIdx++) {
          var s = allSheets[sIdx];
          var sName = String(s.getName() || "");
          if (sName.indexOf("ARSIP METER ") !== 0) continue;
          if (s.getLastRow() > 1 && s.getMaxColumns() >= 11) {
            var akVals = s.getRange(2, 11, s.getLastRow() - 1, 1).getValues();
            for (var ai = 0; ai < akVals.length; ai++) {
              if (extractDriveFileIdGas_(akVals[ai][0]) === fileId) {
                isAuthorizedFile = true;
                break;
              }
            }
          }
          if (isAuthorizedFile) break;
        }
        if (isAuthorizedFile && photoAuthCache) {
          try {
            photoAuthCache.put(photoAdminCacheKey, "1", 300);
          } catch (ePhotoAdminCachePut) {}
        }
      }
    }

    if (!isAuthorizedFile) {
      return { success: false, status: "error", message: "Akses foto ditolak." };
    }

    var file;
    try {
      file = DriveApp.getFileById(fileId);
    } catch (errNotFound) {
      return { success: false, status: "error", message: "Foto meter tidak ditemukan." };
    }
    if (!file || file.isTrashed()) {
      return { success: false, status: "error", message: "Foto meter tidak ditemukan." };
    }

    var blob = file.getBlob();
    var bytes = blob.getBytes();
    if (!bytes || bytes.length === 0) {
      return { success: false, status: "error", message: "File foto kosong." };
    }
    if (bytes.length > 512 * 1024) {
      return { success: false, status: "error", message: "Ukuran file foto melebihi batas yang diizinkan." };
    }

    var detected = typeof deteksiMimeFotoBytes_ === "function" ? deteksiMimeFotoBytes_(bytes) : null;
    if (!detected) {
      return { success: false, status: "error", message: "Format file foto tidak didukung." };
    }

    return {
      success: true,
      status: "success",
      fileId: fileId,
      mimeType: detected.mimeType,
      dataUrl: "data:" + detected.mimeType + ";base64," + Utilities.base64Encode(bytes)
    };
  } catch (errPhoto) {
    console.error("Gagal mengambil foto meter: " + errPhoto);
    return { success: false, status: "error", message: "Gagal memuat foto meter." };
  }
}
