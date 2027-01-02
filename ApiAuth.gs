/**
 * AIR Management System — ApiAuth.gs
 * Fungsi dasar pengguna dan aktivitas akun.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function ensureUsersSheet(ss) {
  var sheet = ss.getSheetByName("USERS");
  if (!sheet) {
    sheet = ss.insertSheet("USERS");
    sheet.getRange("A1:F1").setValues([["ID", "Username", "Password", "Role", "Nama Lengkap", "LAST_ACTIVE"]])
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#38bdf8")
      .setHorizontalAlignment("center");
    sheet.getRange("A2:F100").setNumberFormat("@");
    sheet.setColumnWidth(1, 90);
    sheet.setColumnWidth(2, 180);
    sheet.setColumnWidth(3, 260);
    sheet.setColumnWidth(4, 120);
    sheet.setColumnWidth(5, 220);
    sheet.setColumnWidth(6, 180);
  } else {
    var lastActiveHeader = String(sheet.getRange("F1").getValue() || "").trim();
    if (lastActiveHeader !== "LAST_ACTIVE") {
      sheet.getRange("F1").setValue("LAST_ACTIVE")
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
      sheet.getRange("F2:F100").setNumberFormat("@");
      sheet.setColumnWidth(6, 180);
    }
  }
  return sheet;
}

function cacheKeyHash_(value) {
  return sha256PrefixedGas_(String(value || "").trim().toLowerCase()).slice(7, 39);
}

function clearUserActivityCache_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return;
  try {
    CacheService.getScriptCache().remove("AIR_ACT_" + cacheKeyHash_(cleanUsername));
  } catch (e) {}
}

function clearUserRoleCache_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return;
  try {
    CacheService.getScriptCache().remove("AIR_ROLE_" + cacheKeyHash_(cleanUsername));
  } catch (e) {
    console.error("Gagal menghapus cache role pengguna (" + cleanUsername + "): " + e);
  }
}

function getCurrentUserAuthState_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return { exists: false };
  var cacheKey = "AIR_ROLE_" + cacheKeyHash_(cleanUsername);
  try {
    var cached = CacheService.getScriptCache().get(cacheKey);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (parsed && typeof parsed.exists === "boolean") {
        return parsed;
      }
    }
  } catch (eCacheRead) {}

  var state = { exists: false };
  try {
    var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
    var lastRow = sheetUsers.getLastRow();
    if (lastRow >= 2) {
      var rows = sheetUsers.getRange(2, 1, lastRow - 1, 4).getValues();
      for (var i = 0; i < rows.length; i++) {
        var rowUser = String(rows[i][1] || "").trim().toLowerCase();
        if (rowUser && rowUser === cleanUsername) {
          state = { exists: true, role: normalizeRoleGas_(rows[i][3]) };
          break;
        }
      }
    }
  } catch (eRead) {
    console.error("Gagal membaca status role akun: " + eRead);
    return { exists: true, transient: true };
  }

  try {
    CacheService.getScriptCache().put(cacheKey, JSON.stringify(state), USER_ROLE_CACHE_TTL_SECONDS);
  } catch (eCachePut) {}
  return state;
}

function touchUserActivity(username, forceWrite) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return "";
  var cacheKey = "AIR_ACT_" + cacheKeyHash_(cleanUsername);
  if (!forceWrite) {
    try {
      var cached = CacheService.getScriptCache().get(cacheKey);
      if (cached) return cached;
    } catch (eCacheGet) {}
  }
  var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
  var lastRow = sheetUsers.getLastRow();
  if (lastRow < 2) return "";
  var rows = sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues();
  var lastActive = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][1] || "").trim().toLowerCase() === cleanUsername) {
      sheetUsers.getRange(i + 2, 6).setNumberFormat("@").setValue(lastActive);
      try {
        CacheService.getScriptCache().put(cacheKey, lastActive, USER_ACTIVITY_CACHE_TTL_SECONDS);
      } catch (eCachePut) {}
      return lastActive;
    }
  }
  return "";
}
