/**
 * AIR Management System — ApiUserManagement.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function ambilDaftarUsers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var users = [];
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][0] || rows[i][1]) {
      users.push({
        id: String(rows[i][0] || (i < 1000 ? ("U" + ("00" + i).slice(-3)) : ("U" + String(i)))),
        username: String(rows[i][1] || ""),
        role: normalizeRoleGas_(rows[i][3]),
        namaLengkap: String(rows[i][4] || rows[i][1] || ""),
        lastActive: rows[i][5] instanceof Date
          ? Utilities.formatDate(rows[i][5], "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'")
          : String(rows[i][5] || "")
      });
    }
  }
  return {
    success: true,
    status: "success",
    users: users
  };
}

function tambahUserBaru(data) {
  var username = String(data.username || "").trim();
  var password = String(data.password || "");
  var namaLengkap = String(data.namaLengkap || "").trim();
  var role = parseStrictRoleGas_(data.role);

  if (!username || !password || !namaLengkap) {
    return {
      success: false,
      status: "error",
      message: "Username, password, dan nama lengkap wajib diisi."
    };
  }
  if (!role) {
    return {
      success: false,
      status: "error",
      message: "Role pengguna tidak valid. Gunakan: admin, petugas, atau pencatat."
    };
  }
  var pwCheck = validasiPasswordBaru_(password, username);
  if (!pwCheck.ok) {
    return {
      success: false,
      status: "error",
      message: pwCheck.message
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var maxNum = 0;
  var existingIdSet = {};

  for (var i = 1; i < rows.length; i++) {
    var existingId = String(rows[i][0] || "").trim();
    if (existingId) existingIdSet[existingId.toUpperCase()] = true;
    var matchNum = existingId.match(/\d+/);
    if (matchNum) {
      var n = parseInt(matchNum[0], 10);
      if (n > maxNum) maxNum = n;
    }
    var existingUsername = String(rows[i][1] || "").trim().toLowerCase();
    if (existingUsername && existingUsername === username.toLowerCase()) {
      return {
        success: false,
        status: "error",
        message: "Username '" + username + "' sudah digunakan."
      };
    }
  }

  // USER-001: jangan memotong digit setelah U999 dan pastikan ID belum terpakai.
  var nextUserNum = maxNum + 1;
  var newId = "U" + (nextUserNum < 1000 ? ("000" + nextUserNum).slice(-3) : String(nextUserNum));
  while (existingIdSet[newId.toUpperCase()]) {
    nextUserNum++;
    newId = "U" + (nextUserNum < 1000 ? ("000" + nextUserNum).slice(-3) : String(nextUserNum));
  }
  var hashedPass = hashPasswordGas(password);
  var nextRow = sheetUsers.getLastRow() + 1;
  sheetUsers.getRange(nextRow, 1, 1, 6).setNumberFormat("@").setValues([[
    newId,
    safeCell_(username),
    hashedPass,
    role,
    safeCell_(namaLengkap),
    ""
  ]]);
  SpreadsheetApp.flush();

  return {
    success: true,
    status: "success",
    message: "Pengguna '" + username + "' berhasil ditambahkan.",
    user: {
      id: newId,
      username: username,
      role: role,
      namaLengkap: namaLengkap,
      lastActive: ""
    },
    _audit: {
      entityType: "USER",
      entityId: newId,
      sebelum: "",
      sesudah: { id: newId, username: username, role: role, namaLengkap: namaLengkap },
      alasan: String(data.alasan || data.reason || "")
    }
  };
}

function revokeSessionsForUsername(username) {
  var targetUsername = String(username || "").trim().toLowerCase();
  if (!targetUsername) return { ok: true, authVersion: 0, errors: [] };
  var errors = [];
  // Naikkan authVersion lebih dulu agar sesi lama langsung ditolak di requireAuth walau penghapusan properti gagal.
  var nextVer = bumpUserAuthVersion_(targetUsername);
  if (nextVer < 0) {
    errors.push("auth-version-bump");
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var indexKey = getUserSessionIndexKey_(targetUsername);
    var entries = readUserSessionIndex_(props, indexKey);
    var cache = null;
    try {
      cache = CacheService.getScriptCache();
    } catch (eCache) {
      errors.push("cache-init");
      console.error("Gagal mengakses cache saat revoke semua sesi: " + eCache);
    }
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry) continue;
      if (entry.tokenHash) {
        var hashedKey = SESSION_KEY_PREFIX + String(entry.tokenHash);
        try { props.deleteProperty(hashedKey); } catch (eDelHashProp) {
          errors.push("props-del-hash");
          console.error("Gagal menghapus sesi hash dari ScriptProperties: " + eDelHashProp);
        }
        if (cache) {
          try { cache.remove(hashedKey); } catch (errHashCache) {
            errors.push("cache-del-hash");
            console.error("Gagal menghapus sesi hash dari cache: " + errHashCache);
          }
        }
      }
      if (entry.token) {
        var legacyKey = SESSION_KEY_PREFIX + String(entry.token);
        var legacyHashedKey = SESSION_KEY_PREFIX + cacheKeyHash_(String(entry.token));
        try { props.deleteProperty(legacyKey); } catch (eDelProp) {
          errors.push("props-del-legacy");
          console.error("Gagal menghapus sesi legacy: " + eDelProp);
        }
        try { props.deleteProperty(legacyHashedKey); } catch (eDelLegHashProp) {
          errors.push("props-del-legacy-hash");
          console.error("Gagal menghapus sesi legacy hash: " + eDelLegHashProp);
        }
        if (cache) {
          try { cache.remove(legacyKey); } catch (errCache) {
            errors.push("cache-del-legacy");
            console.error("Gagal menghapus sesi legacy dari cache: " + errCache);
          }
          try { cache.remove(legacyHashedKey); } catch (errLegHashCache) {
            errors.push("cache-del-legacy-hash");
            console.error("Gagal menghapus sesi legacy hash dari cache: " + errLegHashCache);
          }
        }
      }
    }
    props.deleteProperty(indexKey);
  } catch (e) {
    errors.push("revoke-all-failed");
    console.error("Gagal mencabut semua sesi pengguna: " + e);
  }
  return { ok: errors.length === 0, authVersion: nextVer, errors: errors };
}

function updateUserApi(data, session) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsernameInput = String(data.username || "").trim();
  var newPassword = data.newPassword !== undefined ? String(data.newPassword) : "";
  var roleRaw = String(data.role || data.newRole || "").trim().toLowerCase();

  if (!targetId && !targetUsernameInput) {
    return {
      success: false,
      status: "error",
      message: "ID atau Username pengguna wajib disertakan."
    };
  }

  if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      success: false,
      status: "error",
      message: "Password baru minimal " + MIN_PASSWORD_LENGTH + " karakter."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var adminCount = 0;

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = normalizeRoleGas_(rows[i][3]);
    if ((rowId || rowUser) && rowRole === "admin") {
      adminCount++;
    }
    var matchById = targetId && rowId && rowId.toLowerCase() === targetId.toLowerCase();
    var matchByUser = targetUsernameInput && rowUser && rowUser.toLowerCase() === targetUsernameInput.toLowerCase();
    if (foundRow === -1 && (matchById || matchByUser)) {
      foundRow = i + 1;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Pengguna tidak ditemukan di sheet USERS."
    };
  }

  var currentRowData = rows[foundRow - 1];
  var existingId = String(currentRowData[0] || "");
  var existingUsername = String(currentRowData[1] || "").trim();
  var existingRole = normalizeRoleGas_(currentRowData[3]);
  var existingNama = String(currentRowData[4] || existingUsername);

  if (session && (
    (existingId && String(session.id) === existingId) ||
    (existingUsername && String(session.username || "").toLowerCase() === existingUsername.toLowerCase())
  )) {
    return {
      success: false,
      status: "error",
      message: "Tidak dapat mengubah akun yang sedang digunakan login saat ini."
    };
  }

  var nextRole = existingRole;
  if (roleRaw) {
    var parsedNextRole = parseStrictRoleGas_(roleRaw);
    if (!parsedNextRole) {
      return {
        success: false,
        status: "error",
        message: "Role pengguna tidak valid. Gunakan: admin, petugas, atau pencatat."
      };
    }
    nextRole = parsedNextRole;
  }
  if (existingRole === "admin" && nextRole !== "admin" && adminCount <= 1) {
    return {
      success: false,
      status: "error",
      message: "Gagal mengubah role. Sistem harus memiliki minimal satu akun Admin."
    };
  }

  if (newPassword) {
    var updatePwCheck = validasiPasswordBaru_(newPassword, existingUsername);
    if (!updatePwCheck.ok) {
      return {
        success: false,
        status: "error",
        message: updatePwCheck.message
      };
    }
    var hashedPass = hashPasswordGas(newPassword);
    sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashedPass);
  }
  sheetUsers.getRange(foundRow, 4).setNumberFormat("@").setValue(nextRole);
  SpreadsheetApp.flush();
  clearUserRoleCache_(existingUsername);

  var updateRevokeRes = null;
  if (Boolean(newPassword) || nextRole !== existingRole) {
    updateRevokeRes = revokeSessionsForUsername(existingUsername);
  }

  var updateResp = {
    success: true,
    status: "success",
    message: (updateRevokeRes && !updateRevokeRes.ok)
      ? "Data pengguna '" + existingUsername + "' diperbarui, tetapi pencabutan sesi lama belum tuntas."
      : "Data pengguna '" + existingUsername + "' berhasil diperbarui.",
    user: {
      id: existingId,
      username: existingUsername,
      role: nextRole,
      namaLengkap: existingNama
    },
    _audit: {
      entityType: "USER",
      entityId: existingId || existingUsername,
      sebelum: { username: existingUsername, role: existingRole },
      sesudah: { username: existingUsername, role: nextRole, passwordChanged: Boolean(newPassword) },
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (updateRevokeRes && !updateRevokeRes.ok) {
    updateResp.sessionRevocationFailed = true;
    updateResp.revocationErrors = updateRevokeRes.errors;
    updateResp.sessionRevocationWarning = updateRevokeRes.authVersion < 0
      ? "authVersion dan pembersihan sesi lama gagal dipastikan. Segera coba Logout Paksa ulang."
      : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return updateResp;
}

function deleteUserApi(data, session) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsernameInput = String(data.username || "").trim();

  if (!targetId && !targetUsernameInput) {
    return {
      success: false,
      status: "error",
      message: "ID atau Username pengguna wajib disertakan."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var adminCount = 0;

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = normalizeRoleGas_(rows[i][3]);
    if ((rowId || rowUser) && rowRole === "admin") {
      adminCount++;
    }
    var matchById = targetId && rowId && rowId.toLowerCase() === targetId.toLowerCase();
    var matchByUser = targetUsernameInput && rowUser && rowUser.toLowerCase() === targetUsernameInput.toLowerCase();
    if (foundRow === -1 && (matchById || matchByUser)) {
      foundRow = i + 1;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Pengguna tidak ditemukan di sheet USERS."
    };
  }

  var targetRowData = rows[foundRow - 1];
  var targetUserId = String(targetRowData[0] || "");
  var targetUsername = String(targetRowData[1] || "").trim();
  var targetRole = normalizeRoleGas_(targetRowData[3]);

  if (session && (
    (targetUserId && String(session.id) === targetUserId) ||
    (targetUsername && String(session.username || "").toLowerCase() === targetUsername.toLowerCase())
  )) {
    return {
      success: false,
      status: "error",
      message: "Tidak dapat menghapus akun yang sedang aktif login."
    };
  }

  if (targetRole === "admin" && adminCount <= 1) {
    return {
      success: false,
      status: "error",
      message: "Penghapusan ditolak. Tidak boleh menghapus satu-satunya Admin di sistem."
    };
  }

  sheetUsers.deleteRow(foundRow);
  SpreadsheetApp.flush();
  clearUserRoleCache_(targetUsername);

  var deleteRevokeRes = revokeSessionsForUsername(targetUsername);

  var deleteResp = {
    success: true,
    status: "success",
    message: (deleteRevokeRes && !deleteRevokeRes.ok)
      ? "Pengguna '" + targetUsername + "' berhasil dihapus, tetapi pencabutan sesi lama belum tuntas."
      : "Pengguna '" + targetUsername + "' berhasil dihapus.",
    _audit: {
      entityType: "USER",
      entityId: targetUserId || targetUsername,
      sebelum: { id: targetUserId, username: targetUsername, role: targetRole },
      sesudah: "",
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (deleteRevokeRes && !deleteRevokeRes.ok) {
    deleteResp.sessionRevocationFailed = true;
    deleteResp.revocationErrors = deleteRevokeRes.errors;
    deleteResp.sessionRevocationWarning = deleteRevokeRes.authVersion < 0
      ? "authVersion dan pembersihan sesi lama gagal dipastikan."
      : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return deleteResp;
}

function forceLogoutUserApi_(data, actor) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsername = String(data.username || "").trim();

  var sheet = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
  var values = sheet.getDataRange().getValues();
  var rowIndex = -1;
  var foundUsername = "";
  var foundName = "";

  for (var i = 1; i < values.length; i++) {
    var rowId = String(values[i][0] || "").trim();
    var rowUser = String(values[i][1] || "").trim();
    if ((targetId && rowId === targetId) || (targetUsername && rowUser.toLowerCase() === targetUsername.toLowerCase())) {
      rowIndex = i + 1;
      foundUsername = rowUser;
      foundName = String(values[i][4] || values[i][3] || rowUser).trim();
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, status: "error", message: "Pengguna tidak ditemukan di sheet USERS." };
  }

  if (actor && foundUsername.toLowerCase() === String(actor.username || "").toLowerCase()) {
    return { success: false, status: "error", message: "Gunakan tombol Keluar di header untuk logout akun Anda sendiri." };
  }

  var forceRevokeRes = revokeSessionsForUsername(foundUsername);
  if (forceRevokeRes && !forceRevokeRes.ok && forceRevokeRes.authVersion < 0) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "SESSION_REVOCATION_FAILED",
      revocationErrors: forceRevokeRes.errors,
      message: "Gagal memutus sesi login \"" + foundName + "\" secara tuntas. Coba lagi sesaat."
    };
  }
  sheet.getRange(rowIndex, 6).setNumberFormat("@").setValue("Offline");
  clearUserActivityCache_(foundUsername);
  clearUserRoleCache_(foundUsername);
  SpreadsheetApp.flush();

  var forceResp = {
    success: true,
    status: "success",
    message: (forceRevokeRes && !forceRevokeRes.ok)
      ? "Sesi login \"" + foundName + "\" diputus melalui authVersion, tetapi pembersihan cache/properti sesi belum tuntas."
      : "Sesi login \"" + foundName + "\" berhasil diputus (Logout Paksa).",
    _audit: {
      entityType: "USER",
      entityId: targetId || foundUsername,
      sebelum: { username: foundUsername, status: "active" },
      sesudah: { username: foundUsername, status: "Offline" },
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (forceRevokeRes && !forceRevokeRes.ok) {
    forceResp.sessionRevocationFailed = true;
    forceResp.revocationErrors = forceRevokeRes.errors;
    forceResp.sessionRevocationWarning = "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return forceResp;
}

function changeOwnPasswordApi_(data, session, currentToken) {
  if (!session || !session.username) {
    return {
      success: false,
      status: "error",
      authRequired: true,
      message: "Sesi login tidak valid. Silakan login kembali."
    };
  }

  var currentPassword = String(
    data && data.currentPassword !== undefined
      ? data.currentPassword
      : (data && data.oldPassword !== undefined ? data.oldPassword : "")
  );
  var newPassword = String(
    data && data.newPassword !== undefined
      ? data.newPassword
      : (data && data.password !== undefined ? data.password : "")
  );

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_CHGPW_FAIL_" + cacheKeyHash_(session.username);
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
      message: "Terlalu banyak percobaan gagal mengganti password. Coba lagi dalam " + formatLockoutWait_(waitSec) + "."
    };
  }

  if (!currentPassword || !newPassword) {
    return {
      success: false,
      status: "error",
      message: "Password saat ini dan password baru wajib diisi."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var sessionUsernameLower = String(session.username || "").trim().toLowerCase();
  var sessionId = String(session.id || "").trim();

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    if (
      (rowUser && rowUser.toLowerCase() === sessionUsernameLower) ||
      (sessionId && rowId && rowId === sessionId)
    ) {
      foundRow = i + 1;
      break;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Akun pengguna tidak ditemukan."
    };
  }

  var rowData = rows[foundRow - 1];
  var existingId = String(rowData[0] || sessionId || "");
  var existingUsername = String(rowData[1] || session.username || "").trim();
  var storedPass = rowData[2];
  var existingRole = normalizeRoleGas_(rowData[3]);
  var existingNama = String(rowData[4] || session.namaLengkap || existingUsername);

  if (!verifyPasswordGas(currentPassword, storedPass)) {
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
        message: "Terlalu banyak percobaan gagal mengganti password. Coba lagi dalam " + formatLockoutWait_(failRes.waitSeconds) + "."
      };
    }
    return {
      success: false,
      status: "error",
      message: "Password saat ini salah."
    };
  }

  var pwCheck = validasiPasswordBaru_(newPassword, existingUsername);
  if (!pwCheck.ok) {
    return {
      success: false,
      status: "error",
      message: pwCheck.message
    };
  }

  if (newPassword === currentPassword) {
    return {
      success: false,
      status: "error",
      message: "Password baru harus berbeda dari password saat ini."
    };
  }

  sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashPasswordGas(newPassword));
  SpreadsheetApp.flush();

  try {
    cache.remove(failKey);
    cache.remove("AIR_LOGIN_FAIL_" + cacheKeyHash_(existingUsername));
  } catch (eClearFail) {}

  // Putus seluruh sesi lama (termasuk perangkat lain) lalu terbitkan token sesi baru untuk perangkat ini
  var pwRevokeAllRes = revokeSessionsForUsername(existingUsername);
  var pwRevokeCurRes = currentToken ? revokeSessionToken(currentToken) : { ok: true, errors: [] };
  var pwRevokeErrors = []
    .concat(pwRevokeAllRes && Array.isArray(pwRevokeAllRes.errors) ? pwRevokeAllRes.errors : [])
    .concat(pwRevokeCurRes && Array.isArray(pwRevokeCurRes.errors) ? pwRevokeCurRes.errors : []);
  var pwRevokeFailed = pwRevokeErrors.length > 0;
  var nextToken = createSessionToken({
    id: existingId,
    username: existingUsername,
    role: existingRole,
    namaLengkap: existingNama
  }, true);

  var changePwResp = {
    success: true,
    status: "success",
    token: nextToken || "",
    reloginRequired: !nextToken,
    message: pwRevokeFailed
      ? (nextToken
        ? "Password berhasil diperbarui, tetapi pencabutan sebagian sesi lama belum tuntas."
        : "Password berhasil diperbarui, tetapi pencabutan sebagian sesi lama belum tuntas. Silakan login kembali.")
      : (nextToken
        ? "Password berhasil diperbarui."
        : "Password berhasil diperbarui. Silakan login kembali."),
    _audit: {
      entityType: "USER",
      entityId: existingId || existingUsername,
      sebelum: { username: existingUsername },
      sesudah: { username: existingUsername, passwordChanged: true, selfService: true },
      alasan: "Ganti password mandiri"
    }
  };
  if (pwRevokeFailed) {
    changePwResp.sessionRevocationFailed = true;
    changePwResp.revocationErrors = pwRevokeErrors;
    changePwResp.sessionRevocationWarning = (pwRevokeAllRes && pwRevokeAllRes.authVersion < 0)
      ? "authVersion dan pembersihan sesi lama gagal dipastikan."
      : "Sebagian pembersihan cache/properti sesi lama gagal.";
  }
  return changePwResp;
}
