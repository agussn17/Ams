/**
 * AIR Management System — ApiAdminMaintenance.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function resetAllDataApi_(data, session) {
  var genericError = "Verifikasi gagal: Password Admin salah atau akses ditolak.";
  if (!session || String(session.role || "").trim().toLowerCase() !== "admin") {
    return {
      success: false,
      status: "error",
      forbidden: true,
      message: genericError
    };
  }

  var adminUsername = String((data && data.adminUsername) || "").trim();
  var adminPassword = String((data && data.adminPassword) || "");
  var sessionUsername = String(session.username || "").trim();
  if (!adminUsername || !adminPassword || !sessionUsername) {
    return { success: false, status: "error", message: genericError };
  }

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_RESET_FAIL_" + cacheKeyHash_(sessionUsername);
  var failState = getLoginFailState_(cache, failKey);
  if (failState.error) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RATE_LIMIT_UNAVAILABLE",
      message: "Layanan verifikasi sedang terganggu. Silakan coba lagi sesaat."
    };
  }
  var nowMs = Date.now();
  if (failState.lockedUntil > nowMs) {
    var waitSec = Math.max(1, Math.ceil((failState.lockedUntil - nowMs) / 1000));
    return {
      success: false,
      status: "error",
      rateLimited: true,
      retryAfterSeconds: waitSec,
      message: genericError + " Coba lagi dalam " + formatLockoutWait_(waitSec) + "."
    };
  }

  if (adminUsername.toLowerCase() !== sessionUsername.toLowerCase()) {
    var failResUserMismatch = recordReauthFailure_(cache, failKey);
    if (failResUserMismatch && failResUserMismatch.transient) {
      return buildReauthRateLimitUnavailableResponse_(failResUserMismatch);
    }
    if (failResUserMismatch && failResUserMismatch.limited && failResUserMismatch.waitSeconds > 0) {
      return {
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: failResUserMismatch.waitSeconds,
        message: genericError + " Coba lagi dalam " + formatLockoutWait_(failResUserMismatch.waitSeconds) + "."
      };
    }
    return { success: false, status: "error", message: genericError };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var verifiedRow = null;

  for (var i = 1; i < rows.length; i++) {
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = String(rows[i][3] || "").trim().toLowerCase();
    if (rowUser && rowUser.toLowerCase() === adminUsername.toLowerCase()) {
      if (rowRole === "admin" && verifyPasswordGas(adminPassword, rows[i][2])) {
        verifiedRow = {
          username: rowUser,
          rowNumber: i + 1,
          storedRaw: String(rows[i][2] || "").trim()
        };
      }
      break;
    }
  }

  if (!verifiedRow) {
    constantTimeEquals_(
      hashPasswordSaltedGas_(adminPassword, "00000000000000000000000000000000", PASSWORD_HASH_ITERATIONS),
      PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000"
    );
    var failRes = recordReauthFailure_(cache, failKey);
    if (failRes && failRes.transient) {
      return buildReauthRateLimitUnavailableResponse_(failRes);
    }
    if (failRes && failRes.limited && failRes.waitSeconds > 0) {
      return {
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: failRes.waitSeconds,
        message: genericError + " Coba lagi dalam " + formatLockoutWait_(failRes.waitSeconds) + "."
      };
    }
    return { success: false, status: "error", message: genericError };
  }

  try {
    cache.remove(failKey);
  } catch (eClearFail) {}

  if (data && data.verifyOnly === true) {
    return {
      success: true,
      status: "success",
      verified: true,
      message: "Password Admin terverifikasi."
    };
  }

  // Tingkatkan format hash lama (sha256: / PBKDF2 lama) di sheet USERS setelah verifikasi berhasil
  var resetHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
  if (verifiedRow.storedRaw && verifiedRow.storedRaw.indexOf(resetHashPrefix) !== 0) {
    sheetUsers.getRange(verifiedRow.rowNumber, 3).setNumberFormat("@").setValue(hashPasswordGas(adminPassword));
  }

  // WAJIB: Buat backup Google Drive (dengan kolom password USERS disamarkan) sebelum mengosongkan data
  var stampResetBackup = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
  var resetBackupName = "BACKUP_AIR_" + stampResetBackup;
  var resetBackupFile = null;
  try {
    resetBackupFile = typeof buatBackupSpreadsheet_ === "function"
      ? buatBackupSpreadsheet_(ss, resetBackupName, "Reset")
      : DriveApp.getFileById(ss.getId()).makeCopy(resetBackupName);
    bersihkanSheetUsersPadaBackup_(resetBackupFile);
  } catch (errResetBackup) {
    if (resetBackupFile && resetBackupFile.setTrashed) {
      try { resetBackupFile.setTrashed(true); } catch (eTrashBackup) {}
    }
    return {
      success: false,
      status: "error",
      message: "Reset data dibatalkan karena gagal membuat backup Google Drive yang aman (" + errResetBackup + ")."
    };
  }
  try {
    bersihkanBackupDriveLama_(MAX_DRIVE_BACKUPS, MAX_DAILY_BACKUP_DAYS);
  } catch (errResetCleanup) {
    console.error("Gagal membersihkan backup lama: " + errResetCleanup);
  }

  var resetSummary = resetSemuaDataOperasional_(ss);
  return {
    success: true,
    status: "success",
    message: "Seluruh data operasional berhasil direset total.",
    backupName: resetBackupName,
    clearedSheets: resetSummary.clearedSheets,
    _audit: {
      entityType: "SYSTEM",
      entityId: ss.getId(),
      sebelum: resetSummary.beforeCounts,
      sesudah: "RESET_ALL_DATA",
      alasan: "Reset data operasional via aplikasi web",
      meta: {
        adminUsername: verifiedRow.username,
        backupName: resetBackupName,
        clearedSheets: resetSummary.clearedSheets
      }
    }
  };
}

function onEdit(e) {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(3000);
  } catch (errLock) {}
  // SYNC-002: jangan menjalankan invalidasi cache & increment dataVersion non-atomik bila lock gagal diperoleh.
  if (!hasLock) {
    console.warn("onEdit melewati invalidasi cache/dataVersion karena ScriptLock sedang sibuk.");
    return;
  }
  try {
    clearAllDataCache_();
    try {
      naikkanDataVersion_();
    } catch (errVer) {
      console.error("Gagal menaikkan dataVersion saat onEdit: " + errVer);
    }
  } finally {
    try { lock.releaseLock(); } catch (errRel) {}
  }
}

function resetPasswordAdminDarurat(usernameInput, passwordBaruInput) {
  var username = String(usernameInput || "").trim();
  var passwordBaru = String(passwordBaruInput || "");
  if (!username || !passwordBaru) {
    return { success: false, message: "Username dan password baru wajib diisi." };
  }
  var pwCheck = validasiPasswordBaru_(passwordBaru, username);
  if (!pwCheck.ok) {
    return { success: false, message: pwCheck.message };
  }

  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, message: "Server sedang sibuk. Coba lagi sesaat." };
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetUsers = ensureUsersSheet(ss);
    var rows = sheetUsers.getDataRange().getValues();
    var foundRow = -1;
    var foundId = "";
    var foundUser = "";
    var foundRole = "";

    for (var i = 1; i < rows.length; i++) {
      var rowUser = String(rows[i][1] || "").trim();
      if (rowUser && rowUser.toLowerCase() === username.toLowerCase()) {
        foundRow = i + 1;
        foundId = String(rows[i][0] || "").trim();
        foundUser = rowUser;
        foundRole = normalizeRoleGas_(rows[i][3]);
        break;
      }
    }

    if (foundRow === -1) {
      return { success: false, message: "Akun '" + username + "' tidak ditemukan di sheet USERS." };
    }
    if (foundRole !== "admin") {
      return { success: false, message: "Reset darurat hanya diizinkan untuk akun dengan role admin." };
    }

    var hashedPass = hashPasswordGas(passwordBaru);
    sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashedPass);
    SpreadsheetApp.flush();

    var emergencyRevokeRes = revokeSessionsForUsername(foundUser);
    clearUserActivityCache_(foundUser);
    clearUserRoleCache_(foundUser);

    var userKeyHash = cacheKeyHash_(foundUser);
    try {
      var cache = CacheService.getScriptCache();
      cache.remove("AIR_ROLE_" + userKeyHash);
      cache.remove("AIR_LOGIN_FAIL_" + userKeyHash);
      cache.remove("AIR_RESET_FAIL_" + userKeyHash);
    } catch (eCache) {}

    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "updateUser",
      entityType: "USER",
      entityId: foundId || foundUser,
      sebelum: { username: foundUser, role: "admin" },
      sesudah: { username: foundUser, role: "admin", passwordChanged: true, emergencyReset: true },
      alasan: "Reset password Admin darurat dari editor Apps Script",
      meta: { source: "apps-script-editor" }
    });

    var emergencyResp = {
      success: true,
      message: (emergencyRevokeRes && !emergencyRevokeRes.ok)
        ? "Password Admin '" + foundUser + "' berhasil direset, tetapi pencabutan sebagian sesi lama belum tuntas."
        : "Password Admin '" + foundUser + "' berhasil direset. Seluruh sesi lama telah dicabut."
    };
    if (emergencyRevokeRes && !emergencyRevokeRes.ok) {
      emergencyResp.sessionRevocationFailed = true;
      emergencyResp.revocationErrors = emergencyRevokeRes.errors;
      emergencyResp.sessionRevocationWarning = emergencyRevokeRes.authVersion < 0
        ? "authVersion dan pembersihan sesi lama gagal dipastikan."
        : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
    }
    return emergencyResp;
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function jalankanResetAdminDarurat() {
  return resetPasswordAdminDarurat("", "");
}
