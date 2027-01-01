/**
 * AIR Management System — ApiAuth.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function parseStrictNumberInput_(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean" || typeof raw === "object") {
    return NaN;
  }
  var str = String(raw).trim();
  if (!str) return NaN;
  var num = Number(str);
  return isFinite(num) ? num : NaN;
}

function cekPeriodeSesuaiServer(periodeKlien) {
  if (!periodeKlien || !String(periodeKlien).trim()) {
    return {
      success: false,
      status: "error",
      periodeMismatch: true,
      message: "Parameter periode wajib diisi. Tarik data terbaru lalu catat ulang."
    };
  }
  var sheetSetting = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("SETTING");
  if (!sheetSetting) return null;
  var aktif = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
  var dariKlien = formatPeriodeSheet(periodeKlien);
  if (aktif === dariKlien) return null;
  return {
    success: false,
    status: "error",
    periodeMismatch: true,
    message: "Periode perangkat (" + dariKlien + ") berbeda dengan server (" + aktif + "). Tarik data lalu catat ulang."
  };
}

function safeCell_(val) {
  if (typeof amanSel_ === "function") return amanSel_(val);
  if (val === null || val === undefined) return "";
  var s = String(val);
  return /^[\t\r\n ]*[=+\-@]/.test(s) ? "'" + s : s;
}

function bekukanTarifBarisTercatat_(ss, fallbackTarif) {
  var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
  if (!sheetInput) return 0;
  var lastRow = sheetInput.getLastRow();
  if (lastRow < 2) return 0;
  var count = lastRow - 1;
  var dVals = sheetInput.getRange(2, 4, count, 1).getValues();
  var fRange = sheetInput.getRange(2, 6, count, 1);
  var fVals = fRange.getValues();
  var fFormulas = fRange.getFormulas();
  var fallback = (isFinite(Number(fallbackTarif)) && Number(fallbackTarif) > 0) ? Number(fallbackTarif) : 19000;
  var frozenCount = 0;
  var nextCells = [];
  for (var i = 0; i < count; i++) {
    var isRecorded = dVals[i][0] !== "" && dVals[i][0] !== null && dVals[i][0] !== undefined;
    if (isRecorded) {
      var rawF = fVals[i][0];
      var curNum = Number(rawF);
      var hasExplicitTarif = rawF !== "" && rawF !== null && rawF !== undefined &&
        typeof rawF !== "boolean" && String(rawF).trim() !== "" &&
        isFinite(curNum) && curNum >= 0;
      var frozenVal = hasExplicitTarif ? curNum : fallback;
      nextCells.push([frozenVal]);
      frozenCount++;
    } else {
      var existingFormula = String(fFormulas[i][0] || "");
      nextCells.push([existingFormula ? existingFormula : fVals[i][0]]);
    }
  }
  if (frozenCount > 0) {
    fRange.setValues(nextCells);
    fRange.setNumberFormat("Rp #,##0");
    SpreadsheetApp.flush();
  }
  return frozenCount;
}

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

function bytesToHexLower_(bytes) {
  var hex = "";
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] < 0 ? bytes[i] + 256 : bytes[i]).toString(16);
    hex += v.length === 1 ? "0" + v : v;
  }
  return hex;
}

function hexToSignedBytes_(hexStr) {
  var clean = String(hexStr || "").trim().toLowerCase();
  var bytes = [];
  for (var i = 0; i < clean.length; i += 2) {
    var val = parseInt(clean.substr(i, 2), 16);
    bytes.push(val > 127 ? val - 256 : val);
  }
  return bytes;
}

function utf8StringToSignedBytes_(str) {
  var raw = String(str || "");
  if (typeof Utilities !== "undefined" && typeof Utilities.newBlob === "function") {
    try {
      return Utilities.newBlob(raw).getBytes();
    } catch (eBlob) {}
  }
  var utf8 = unescape(encodeURIComponent(raw));
  var out = [];
  for (var i = 0; i < utf8.length; i++) {
    var c = utf8.charCodeAt(i);
    out.push(c > 127 ? c - 256 : c);
  }
  return out;
}

function sha256PrefixedGas_(rawValue) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(rawValue || ""),
    Utilities.Charset.UTF_8
  );
  return "sha256:" + bytesToHexLower_(digest);
}

function generateSaltHex_(byteLen) {
  var targetBytes = Number(byteLen) > 0 ? Math.floor(Number(byteLen)) : 16;
  var seed = Utilities.getUuid() + ":" + Utilities.getUuid() + ":" + Utilities.getUuid();
  var hex = bytesToHexLower_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    seed,
    Utilities.Charset.UTF_8
  ));
  while (hex.length < targetBytes * 2) {
    hex += bytesToHexLower_(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      hex + ":" + Utilities.getUuid(),
      Utilities.Charset.UTF_8
    ));
  }
  return hex.slice(0, targetBytes * 2);
}

function hashLegacyPasswordSaltedGas_(rawPassword, saltHex, iterations) {
  var passwordStr = String(rawPassword || "");
  var cleanSalt = String(saltHex || "").trim().toLowerCase() || generateSaltHex_(16);
  var iter = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PASSWORD_HASH_ITERATIONS;
  var state = cleanSalt;
  for (var i = 0; i < iter; i++) {
    var mac = Utilities.computeHmacSha256Signature(state, passwordStr);
    state = bytesToHexLower_(mac);
  }
  return LEGACY_PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + state;
}

function hashPasswordSaltedGas_(rawPassword, saltHex, iterations) {
  var passwordStr = String(rawPassword || "");
  var cleanSalt = String(saltHex || "").trim().toLowerCase() || generateSaltHex_(16);
  var iter = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PASSWORD_HASH_ITERATIONS;
  var passBytes = utf8StringToSignedBytes_(passwordStr);
  var saltBlock = hexToSignedBytes_(cleanSalt);
  saltBlock.push(0, 0, 0, 1); // INT_32_BE(1) untuk dkLen = 32 byte (SHA-256)
  var u = Utilities.computeHmacSha256Signature(saltBlock, passBytes);
  var t = u.slice(0);
  for (var i = 1; i < iter; i++) {
    u = Utilities.computeHmacSha256Signature(u, passBytes);
    for (var j = 0; j < t.length; j++) {
      t[j] = ((t[j] & 255) ^ (u[j] & 255));
      if (t[j] > 127) t[j] -= 256;
    }
  }
  return PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + bytesToHexLower_(t);
}

function hashPasswordGas(rawPassword) {
  return hashPasswordSaltedGas_(rawPassword, generateSaltHex_(16), PASSWORD_HASH_ITERATIONS);
}

function constantTimeEquals_(a, b) {
  var strA = String(a || "");
  var strB = String(b || "");
  var diff = strA.length ^ strB.length;
  var len = Math.max(strA.length, strB.length);
  for (var i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function verifyPasswordGas(inputPassword, storedCellValue) {
  var stored = String(storedCellValue || "").trim();
  var candidate = String(inputPassword || "");
  if (!stored || !candidate) return false;
  if (stored.indexOf(PASSWORD_HASH_PREFIX) === 0) {
    var rfcParts = stored.split("$");
    if (rfcParts.length !== 4) return false;
    var rfcIter = Number(rfcParts[1]);
    var rfcSaltHex = rfcParts[2];
    var rfcExpectedHex = rfcParts[3];
    if (!isFinite(rfcIter) || rfcIter < 1 || rfcIter > PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS || Math.floor(rfcIter) !== rfcIter) {
      return false;
    }
    if (!/^[0-9a-f]{16,}$/i.test(rfcSaltHex) || rfcSaltHex.length % 2 !== 0 || !/^[0-9a-f]{64}$/i.test(rfcExpectedHex)) {
      return false;
    }
    var derivedRfc = hashPasswordSaltedGas_(candidate, rfcSaltHex, rfcIter);
    return constantTimeEquals_(derivedRfc, stored.toLowerCase());
  }
  if (stored.indexOf(LEGACY_PASSWORD_HASH_PREFIX) === 0) {
    var parts = stored.split("$");
    var iter = 1000;
    var saltHex = "";
    var expectedHex = "";
    if (parts.length === 4) {
      iter = Number(parts[1]);
      saltHex = parts[2];
      expectedHex = parts[3];
      if (!isFinite(iter) || iter < 1 || iter > PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS || Math.floor(iter) !== iter) {
        return false;
      }
      if (!/^[0-9a-f]{16,}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
        return false;
      }
      var derivedNew = hashLegacyPasswordSaltedGas_(candidate, saltHex, iter);
      return constantTimeEquals_(derivedNew, stored.toLowerCase());
    }
    if (parts.length === 3) {
      saltHex = parts[1];
      expectedHex = parts[2];
      if (!/^[0-9a-f]{16,}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
        return false;
      }
      var derivedFull = hashLegacyPasswordSaltedGas_(candidate, saltHex, 1000);
      var legacyParts = derivedFull.split("$");
      var derivedLegacy = LEGACY_PASSWORD_HASH_PREFIX + legacyParts[2] + "$" + legacyParts[3];
      return constantTimeEquals_(derivedLegacy, stored.toLowerCase());
    }
    return false;
  }
  if (stored.indexOf("sha256:") === 0) {
    return constantTimeEquals_(sha256PrefixedGas_(candidate), stored.toLowerCase());
  }
  return false;
}

function validasiPasswordBaru_(password, username) {
  var pass = String(password || "");
  var cleanUser = String(username || "").trim().toLowerCase();
  if (pass.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: "Password minimal " + MIN_PASSWORD_LENGTH + " karakter."
    };
  }
  if (cleanUser && pass.trim().toLowerCase() === cleanUser) {
    return {
      ok: false,
      message: "Password tidak boleh sama dengan username."
    };
  }
  return { ok: true };
}

function formatLockoutWait_(waitSeconds) {
  var secs = Math.max(1, Math.ceil(Number(waitSeconds) || 1));
  if (secs < 60) {
    return secs + " detik";
  }
  var mins = Math.ceil(secs / 60);
  return mins + " menit";
}

function isStrictSafeNonNegInt_(val) {
  return typeof val === "number" &&
    isFinite(val) &&
    val >= 0 &&
    Math.floor(val) === val &&
    val <= 9007199254740991;
}

function isPlainObjectGas_(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function parseLoginFailStateJson_(raw, nowMsOpt) {
  // Hanya null/undefined yang dianggap cache miss di Apps Script Cache.get().
  if (raw === null || raw === undefined) {
    return { missing: true, error: false, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (raw === "" || typeof raw !== "string") {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  var parsed = JSON.parse(raw);
  if (!isPlainObjectGas_(parsed)) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  var maxTier = LOGIN_LOCKOUT_STEPS_SECONDS.length - 1;
  if (
    !Object.prototype.hasOwnProperty.call(parsed, "count") ||
    !Object.prototype.hasOwnProperty.call(parsed, "tier") ||
    !Object.prototype.hasOwnProperty.call(parsed, "lockedUntil") ||
    !isStrictSafeNonNegInt_(parsed.count) ||
    !isStrictSafeNonNegInt_(parsed.tier) ||
    parsed.tier > maxTier ||
    !isStrictSafeNonNegInt_(parsed.lockedUntil)
  ) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  // Validasi semantik sesuai state yang sah dari recordReauthFailure_().
  var nowMs = typeof nowMsOpt === "number" && isFinite(nowMsOpt) ? nowMsOpt : Date.now();
  var maxLockoutSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[maxTier];
  var maxLockedUntil = nowMs + (maxLockoutSeconds + LOGIN_LOCKOUT_MAX_FUTURE_SKEW_SECONDS) * 1000;
  if (parsed.count >= LOGIN_MAX_FAILED_ATTEMPTS) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  // Writer normal tidak pernah menyimpan tier=0 dengan count=0 (null/undefined adalah cache miss).
  if (parsed.tier === 0 && parsed.count < 1) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (maxTier > 0 && parsed.tier === 0 && parsed.lockedUntil !== 0) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (parsed.tier > 0 && (parsed.count !== 0 || parsed.lockedUntil === 0)) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (parsed.lockedUntil > maxLockedUntil) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  return {
    missing: false,
    error: false,
    count: parsed.count,
    tier: parsed.tier,
    lockedUntil: parsed.lockedUntil
  };
}

function parseGlobalLoginRateState_(raw, nowMsOpt) {
  if (raw === null || raw === undefined) {
    return { missing: true, error: false, state: null };
  }
  if (raw === "" || typeof raw !== "string") {
    return { missing: false, error: true, state: null };
  }
  var state = JSON.parse(raw);
  if (!isPlainObjectGas_(state)) {
    return { missing: false, error: true, state: null };
  }
  if (
    !Object.prototype.hasOwnProperty.call(state, "count") ||
    !Object.prototype.hasOwnProperty.call(state, "resetAt") ||
    !isStrictSafeNonNegInt_(state.count) ||
    !isStrictSafeNonNegInt_(state.resetAt) ||
    state.resetAt <= 0
  ) {
    return { missing: false, error: true, state: null };
  }
  // Writer global selalu memulai counter dari 1; count=0 tersimpan dianggap korup.
  if (state.count < 1) {
    return { missing: false, error: true, state: null };
  }
  var nowMs = typeof nowMsOpt === "number" && isFinite(nowMsOpt) ? nowMsOpt : Date.now();
  var maxResetAt = nowMs + (GLOBAL_LOGIN_WINDOW_SECONDS + GLOBAL_LOGIN_MAX_FUTURE_SKEW_SECONDS) * 1000;
  if (state.resetAt > maxResetAt) {
    return { missing: false, error: true, state: null };
  }
  return {
    missing: false,
    error: false,
    state: { count: state.count, resetAt: state.resetAt }
  };
}

function getLoginFailState_(cache, failKey) {
  try {
    var raw = cache.get(failKey);
    var parsed = parseLoginFailStateJson_(raw, Date.now());
    if (parsed.error) {
      console.error("Format state rate-limit login tidak valid.");
      return { count: 0, tier: 0, lockedUntil: 0, error: true };
    }
    return {
      count: parsed.count,
      tier: parsed.tier,
      lockedUntil: parsed.lockedUntil,
      error: false
    };
  } catch (e) {
    console.error("Gagal membaca state rate-limit login dari CacheService: " + e);
    return { count: 0, tier: 0, lockedUntil: 0, error: true };
  }
}

function cekRateLimitGlobalLogin_() {
  try {
    var cache = CacheService.getScriptCache();
    var nowMs = Date.now();
    var raw = cache.get(GLOBAL_LOGIN_RATE_KEY);
    var parsed = parseGlobalLoginRateState_(raw, nowMs);
    if (parsed.error) {
      console.error("Format state rate-limit login global tidak valid.");
      return { limited: true, transient: true, waitSeconds: 10 };
    }
    if (parsed.missing) {
      return { limited: false, waitSeconds: 0, transient: false };
    }
    var state = parsed.state;
    if (state.resetAt <= nowMs) {
      return { limited: false, waitSeconds: 0, transient: false };
    }
    if (state.count >= GLOBAL_LOGIN_MAX_PER_WINDOW) {
      var waitSeconds = Math.max(1, Math.ceil((state.resetAt - nowMs) / 1000));
      return { limited: true, waitSeconds: waitSeconds, transient: false };
    }
    return { limited: false, waitSeconds: 0, transient: false };
  } catch (e) {
    console.error("Gagal membaca rate-limit login global dari CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10 };
  }
}

function catatGagalRateLimitGlobalLogin_() {
  var lock = null;
  var hasLock = false;
  try {
    if (typeof LockService !== "undefined" && LockService.getScriptLock) {
      lock = LockService.getScriptLock();
      hasLock = lock.tryLock(1500);
      if (!hasLock) {
        console.error("Gagal memperoleh lock rate-limit login global.");
        return { ok: false, transient: true };
      }
    }
  } catch (eLock) {
    console.error("Error saat memperoleh lock rate-limit login global: " + eLock);
    return { ok: false, transient: true };
  }
  try {
    var cache = CacheService.getScriptCache();
    var nowMs = Date.now();
    var raw = cache.get(GLOBAL_LOGIN_RATE_KEY);
    var parsed = parseGlobalLoginRateState_(raw, nowMs);
    if (parsed.error) {
      console.error("Format state rate-limit login global korup saat penulisan; tidak ditimpa.");
      return { ok: false, transient: true };
    }
    if (parsed.missing || parsed.state.resetAt <= nowMs) {
      var freshState = { count: 1, resetAt: nowMs + GLOBAL_LOGIN_WINDOW_SECONDS * 1000 };
      cache.put(GLOBAL_LOGIN_RATE_KEY, JSON.stringify(freshState), GLOBAL_LOGIN_WINDOW_SECONDS + 5);
      return { ok: true, transient: false };
    }
    if (parsed.state.count >= 9007199254740991) {
      console.error("Counter rate-limit login global mencapai batas safe integer.");
      return { ok: false, transient: true };
    }
    var nextCount = parsed.state.count + 1;
    var waitSeconds = Math.max(1, Math.ceil((parsed.state.resetAt - nowMs) / 1000));
    var nextState = { count: nextCount, resetAt: parsed.state.resetAt };
    cache.put(GLOBAL_LOGIN_RATE_KEY, JSON.stringify(nextState), waitSeconds + 5);
    return { ok: true, transient: false };
  } catch (e) {
    console.error("Gagal mencatat rate-limit login global ke CacheService: " + e);
    return { ok: false, transient: true };
  } finally {
    if (hasLock && lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function isLoginRateLimited_(usernameInput) {
  var username = String(usernameInput || "").trim();
  if (!username) return { limited: false, waitSeconds: 0, waitMinutes: 0, transient: false };
  try {
    var cache = CacheService.getScriptCache();
    var failKey = "AIR_LOGIN_FAIL_" + cacheKeyHash_(username);
    var failState = getLoginFailState_(cache, failKey);
    if (failState.error) {
      return { limited: true, transient: true, waitSeconds: 10, waitMinutes: 1 };
    }
    var nowMs = Date.now();
    if (failState.lockedUntil > nowMs) {
      var waitSeconds = Math.max(1, Math.ceil((failState.lockedUntil - nowMs) / 1000));
      return {
        limited: true,
        transient: false,
        waitSeconds: waitSeconds,
        waitMinutes: Math.max(1, Math.ceil(waitSeconds / 60))
      };
    }
    return { limited: false, waitSeconds: 0, waitMinutes: 0, transient: false };
  } catch (e) {
    console.error("Gagal memeriksa rate-limit login pengguna dari CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10, waitMinutes: 1 };
  }
}

function recordReauthFailure_(cache, failKey) {
  try {
    var nowMs = Date.now();
    var state = getLoginFailState_(cache, failKey);
    if (state.error) {
      return { limited: true, transient: true, waitSeconds: 10, count: 0, tier: 0 };
    }
    var nextCount = state.count + 1;
    var nextTier = state.tier;
    var lockedUntil = state.lockedUntil > nowMs ? state.lockedUntil : 0;
    var waitSeconds = 0;

    if (state.tier > 0 || nextCount >= LOGIN_MAX_FAILED_ATTEMPTS) {
      var stepIdx = Math.min(state.tier, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
      waitSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[stepIdx];
      lockedUntil = nowMs + waitSeconds * 1000;
      nextTier = Math.min(state.tier + 1, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
      nextCount = 0;
    }

    var ttl = Math.min(21600, Math.max(LOGIN_FAIL_WINDOW_SECONDS, waitSeconds + 60));
    cache.put(failKey, JSON.stringify({ count: nextCount, tier: nextTier, lockedUntil: lockedUntil }), ttl);
    return { limited: waitSeconds > 0, waitSeconds: waitSeconds, count: nextCount, tier: nextTier };
  } catch (e) {
    console.error("Gagal mencatat kegagalan autentikasi ke CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10, count: 0, tier: 0 };
  }
}

function recordLoginFailure_(cache, failKey) {
  var globalWriteRes = catatGagalRateLimitGlobalLogin_();
  var userWriteRes = recordReauthFailure_(cache, failKey);
  if (!globalWriteRes || !globalWriteRes.ok) {
    return {
      limited: true,
      transient: true,
      waitSeconds: 10,
      count: userWriteRes && typeof userWriteRes.count === "number" ? userWriteRes.count : 0,
      tier: userWriteRes && typeof userWriteRes.tier === "number" ? userWriteRes.tier : 0
    };
  }
  return userWriteRes;
}

function buildReauthRateLimitUnavailableResponse_(failRes) {
  return {
    success: false,
    status: "error",
    retryable: true,
    code: "RATE_LIMIT_UNAVAILABLE",
    retryAfterSeconds: (failRes && failRes.waitSeconds) || 10,
    message: "Layanan verifikasi sedang terganggu. Silakan coba lagi sesaat."
  };
}

function buildLoginFailedResponse_(failResult) {
  if (failResult && failResult.transient) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RATE_LIMIT_UNAVAILABLE",
      retryAfterSeconds: failResult.waitSeconds || 10,
      message: "Layanan keamanan login sedang terganggu. Silakan coba lagi sesaat."
    };
  }
  if (failResult && failResult.limited) {
    return {
      success: false,
      status: "error",
      rateLimited: true,
      retryAfterSeconds: failResult.waitSeconds,
      message: "Terlalu banyak percobaan login gagal. Coba lagi dalam " + formatLockoutWait_(failResult.waitSeconds) + "."
    };
  }
  return {
    success: false,
    status: "error",
    rateLimited: false,
    message: "Username atau password salah."
  };
}

function commitUserLoginMutation_(username, upgradedPasswordHash) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return "";
  var lastActive = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(5000);
    if (!hasLock) return lastActive;
    var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
    var lastRow = sheetUsers.getLastRow();
    if (lastRow < 2) return lastActive;
    var rows = sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues();
    var currentHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][1] || "").trim().toLowerCase() === cleanUsername) {
        var targetRow = i + 2;
        if (upgradedPasswordHash) {
          var currentStored = String(rows[i][2] || "").trim();
          if (currentStored.indexOf(currentHashPrefix) !== 0) {
            sheetUsers.getRange(targetRow, 3).setNumberFormat("@").setValue(upgradedPasswordHash);
          }
        }
        sheetUsers.getRange(targetRow, 6).setNumberFormat("@").setValue(lastActive);
        try {
          CacheService.getScriptCache().put(
            "AIR_ACT_" + cacheKeyHash_(cleanUsername),
            lastActive,
            USER_ACTIVITY_CACHE_TTL_SECONDS
          );
        } catch (eCachePut) {}
        SpreadsheetApp.flush();
        return lastActive;
      }
    }
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (eRel) {}
    }
  }
  return lastActive;
}

function loginUserApi(usernameInput, passwordInput) {
  var username = String(usernameInput || "").trim();
  var password = String(passwordInput || "");
  if (!username || !password) {
    return {
      success: false,
      status: "error",
      message: "Username dan password wajib diisi."
    };
  }

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_LOGIN_FAIL_" + cacheKeyHash_(username);
  var lockStatus = isLoginRateLimited_(username);
  if (lockStatus.limited) {
    return buildLoginFailedResponse_(lockStatus);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var lastRow = sheetUsers.getLastRow();
  var rows = lastRow >= 2 ? sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues() : [];

  for (var i = 0; i < rows.length; i++) {
    var rowUser = String(rows[i][1] || "").trim();
    if (rowUser && rowUser.toLowerCase() === username.toLowerCase()) {
      var preLoginAuthVer;
      try {
        preLoginAuthVer = getUserAuthVersion_(rowUser);
      } catch (eAuthVerLogin) {
        return {
          success: false,
          status: "error",
          retryable: true,
          code: "AUTH_VERSION_UNAVAILABLE",
          message: "Layanan autentikasi sedang terganggu. Silakan coba login kembali."
        };
      }
      var storedPass = rows[i][2];
      if (!verifyPasswordGas(password, storedPass)) {
        return buildLoginFailedResponse_(recordLoginFailure_(cache, failKey));
      }

      try {
        cache.remove(failKey);
      } catch (eClearFail) {}

      // Otomatis tingkatkan hash lama (sha256: / PBKDF2 lama) ke format iterasi terbaru saat login berhasil
      var storedStr = String(storedPass || "").trim();
      var currentHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
      var upgradedHash = (storedStr && storedStr.indexOf(currentHashPrefix) !== 0)
        ? hashPasswordGas(password)
        : "";

      var role = parseStrictRoleGas_(rows[i][3]);
      if (!role) {
        return {
          success: false,
          status: "error",
          message: "Konfigurasi role akun tidak valid. Hubungi Admin."
        };
      }
      var userObj = {
        id: String(rows[i][0] || ("U" + ("00" + (i + 1)).slice(-3))),
        username: rowUser,
        role: role,
        namaLengkap: String(rows[i][4] || rowUser)
      };
      userObj.lastActive = commitUserLoginMutation_(rowUser, upgradedHash);

      var token = createSessionToken(userObj, false, preLoginAuthVer);
      if (!token) {
        return {
          success: false,
          status: "error",
          retryable: true,
          message: "Gagal menyimpan sesi login di server atau status akun baru berubah. Silakan login ulang."
        };
      }
      return {
        success: true,
        status: "success",
        token: token,
        user: userObj
      };
    }
  }

  // Samakan beban komputasi saat username tidak ditemukan agar tidak membocorkan keberadaan akun
  constantTimeEquals_(
    hashPasswordSaltedGas_(password, "00000000000000000000000000000000", PASSWORD_HASH_ITERATIONS),
    PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000"
  );
  return buildLoginFailedResponse_(recordLoginFailure_(cache, failKey));
}

function isValidSessionTokenFormat_(token) {
  return SESSION_TOKEN_UUID_REGEX.test(String(token || "").trim());
}

function getSessionStorageKey_(token) {
  return SESSION_KEY_PREFIX + cacheKeyHash_(String(token || "").trim());
}

function getUserSessionIndexKey_(username) {
  return USER_SESSIONS_PREFIX + cacheKeyHash_(String(username || "").trim().toLowerCase());
}

function getUserAuthVersionKey_(username) {
  return USER_AUTH_VERSION_PREFIX + cacheKeyHash_(String(username || "").trim().toLowerCase());
}

function getUserAuthVersion_(username) {
  var clean = String(username || "").trim().toLowerCase();
  if (!clean) return 0;
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(getUserAuthVersionKey_(clean));
    // Hanya properti yang benar-benar belum ada (null/undefined) yang berarti versi awal 0.
    // String kosong (""), whitespace, atau nilai di luar safe integer dianggap korup (fail-closed).
    if (raw === null || raw === undefined) return 0;
    var str = String(raw).trim();
    if (!/^\d+$/.test(str)) {
      throw new Error("AUTH_VERSION_VALUE_INVALID");
    }
    var num = Number(str);
    if (!isFinite(num) || num < 0 || Math.floor(num) !== num || num > 9007199254740991) {
      throw new Error("AUTH_VERSION_VALUE_INVALID");
    }
    return num;
  } catch (eVerRead) {
    console.error("Gagal membaca authVersion pengguna: " + eVerRead);
    throw new Error("AUTH_VERSION_UNAVAILABLE");
  }
}

function bumpUserAuthVersion_(username) {
  var clean = String(username || "").trim().toLowerCase();
  if (!clean) return 0;
  try {
    var props = PropertiesService.getScriptProperties();
    var verKey = getUserAuthVersionKey_(clean);
    var currentVer = getUserAuthVersion_(clean);
    if (currentVer >= 9007199254740991) {
      console.error("authVersion pengguna mencapai batas safe integer; bump dibatalkan.");
      return -1;
    }
    var nextVer = currentVer + 1;
    props.setProperty(verKey, String(nextVer));
    return nextVer;
  } catch (eVerBump) {
    console.error("Gagal menaikkan authVersion pengguna: " + eVerBump);
    return -1;
  }
}

function readUserSessionIndex_(props, indexKey) {
  try {
    var raw = props.getProperty(indexKey);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function cleanupExpiredSessions_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var allProps = props.getProperties();
    var keys = Object.keys(allProps);
    var now = Date.now();
    var cache = null;
    try {
      cache = CacheService.getScriptCache();
    } catch (eCache) {}
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.indexOf(USER_SESSIONS_PREFIX) === 0) {
        try {
          var arr = allProps[k] ? JSON.parse(allProps[k]) : [];
          if (Array.isArray(arr)) {
            var activeArr = [];
            var changed = false;
            for (var j = 0; j < arr.length; j++) {
              var entry = arr[j];
              var hasRawToken = Boolean(entry && entry.token);
              var entryTokenHash = entry && entry.tokenHash
                ? String(entry.tokenHash)
                : (hasRawToken ? cacheKeyHash_(String(entry.token)) : "");
              if (hasRawToken) {
                var legacyRawKey = SESSION_KEY_PREFIX + String(entry.token);
                props.deleteProperty(legacyRawKey);
                if (cache) {
                  try { cache.remove(legacyRawKey); } catch (eRmLeg) {}
                }
                changed = true;
              }
              if (entry && !hasRawToken && entryTokenHash && Number(entry.expiresAt) > now) {
                activeArr.push({
                  tokenHash: entryTokenHash,
                  createdAt: Number(entry.createdAt) || 0,
                  expiresAt: Number(entry.expiresAt)
                });
              } else {
                changed = true;
                if (entryTokenHash) {
                  var expiredKey = SESSION_KEY_PREFIX + entryTokenHash;
                  props.deleteProperty(expiredKey);
                  if (cache) {
                    try { cache.remove(expiredKey); } catch (eRmIdx) {}
                  }
                }
              }
            }
            if (activeArr.length === 0) {
              props.deleteProperty(k);
            } else if (changed) {
              props.setProperty(k, JSON.stringify(activeArr));
            }
          } else {
            props.deleteProperty(k);
          }
        } catch (eIdx) {
          props.deleteProperty(k);
        }
        continue;
      }
      if (k.indexOf(SESSION_KEY_PREFIX) !== 0) continue;
      var suffix = k.slice(SESSION_KEY_PREFIX.length);
      var shouldDelete = SESSION_TOKEN_UUID_REGEX.test(suffix);
      if (!shouldDelete) {
        try {
          var ses = allProps[k] ? JSON.parse(allProps[k]) : null;
          if (!ses || !ses.expiresAt || ses.expiresAt <= now) {
            shouldDelete = true;
          }
        } catch (eParse) {
          shouldDelete = true;
        }
      }
      if (shouldDelete) {
        props.deleteProperty(k);
        if (cache) {
          try {
            cache.remove(k);
          } catch (eRm) {}
        }
      }
    }
  } catch (e) {}
}

function createSessionToken(userObj, skipScriptLock, expectedAuthVersion) {
  var token = Utilities.getUuid();
  var tokenHash = cacheKeyHash_(token);
  var key = SESSION_KEY_PREFIX + tokenHash;
  var now = Date.now();
  var expiresAt = now + SESSION_TTL_SECONDS * 1000;
  var targetUsername = String((userObj && userObj.username) || "").trim().toLowerCase();
  var indexKey = getUserSessionIndexKey_(targetUsername);
  var currentAuthVersion;
  try {
    currentAuthVersion = getUserAuthVersion_(targetUsername);
  } catch (eAuthVerCreate) {
    console.error("Pembuatan sesi dibatalkan: authVersion tidak tersedia.");
    return null;
  }
  if (typeof expectedAuthVersion === "number" && expectedAuthVersion !== currentAuthVersion) {
    console.warn("Login dibatalkan karena authVersion akun berubah bersamaan (" + targetUsername + ").");
    return null;
  }
  var sessionPayload = {
    id: userObj.id,
    username: userObj.username,
    role: userObj.role,
    namaLengkap: userObj.namaLengkap,
    authVersion: currentAuthVersion,
    createdAt: now,
    expiresAt: expiresAt
  };
  var serialized = JSON.stringify(sessionPayload);

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (eCache) {}

  var lock = null;
  var hasLock = false;
  if (skipScriptLock !== true) {
    try {
      if (typeof LockService !== "undefined" && LockService.getScriptLock) {
        lock = LockService.getScriptLock();
        hasLock = lock.tryLock(5000);
        if (!hasLock) {
          console.error("Gagal memperoleh lock saat membuat sesi.");
          return null;
        }
      }
    } catch (eLock) {
      console.error("Gangguan lock saat membuat sesi: " + eLock);
      return null;
    }
  }

  try {
    if (typeof expectedAuthVersion === "number") {
      var lockedAuthVersion = getUserAuthVersion_(targetUsername);
      if (lockedAuthVersion !== expectedAuthVersion) {
        console.warn("Login dibatalkan di dalam lock karena authVersion akun berubah (" + targetUsername + ").");
        return null;
      }
      sessionPayload.authVersion = lockedAuthVersion;
      serialized = JSON.stringify(sessionPayload);
    }
    var props = PropertiesService.getScriptProperties();
    var existingEntries = readUserSessionIndex_(props, indexKey);
    var activeForUser = [];
    for (var i = 0; i < existingEntries.length; i++) {
      var entry = existingEntries[i];
      if (entry && entry.token) {
        var legacyKey = SESSION_KEY_PREFIX + String(entry.token);
        var legacyHashedKey = SESSION_KEY_PREFIX + cacheKeyHash_(String(entry.token));
        try { props.deleteProperty(legacyKey); } catch (eLegProp) {}
        try { props.deleteProperty(legacyHashedKey); } catch (eLegHashProp) {}
        if (cache) {
          try { cache.remove(legacyKey); } catch (eLegCache) {}
          try { cache.remove(legacyHashedKey); } catch (eLegHashCache) {}
        }
        continue;
      }
      if (entry && entry.tokenHash && Number(entry.expiresAt) > now) {
        activeForUser.push({
          tokenHash: String(entry.tokenHash),
          createdAt: Number(entry.createdAt) || 0,
          expiresAt: Number(entry.expiresAt)
        });
      } else if (entry && entry.tokenHash) {
        var staleKey = SESSION_KEY_PREFIX + String(entry.tokenHash);
        try { props.deleteProperty(staleKey); } catch (eStaleProp) {}
        if (cache) {
          try { cache.remove(staleKey); } catch (eStaleCache) {}
        }
      }
    }
    if (activeForUser.length >= MAX_SESSIONS_PER_USER) {
      activeForUser.sort(function(a, b) {
        return a.createdAt - b.createdAt;
      });
      var evictionFailures = 0;
      while (activeForUser.length >= MAX_SESSIONS_PER_USER) {
        var oldest = activeForUser[0];
        var oldKey = SESSION_KEY_PREFIX + oldest.tokenHash;
        var deletedFromProps = false;
        try {
          props.deleteProperty(oldKey);
          deletedFromProps = true;
        } catch (eDelProp) {
          console.error("Gagal menghapus sesi tertua saat eviction (" + oldKey + "): " + eDelProp);
        }
        if (deletedFromProps) {
          activeForUser.shift();
          if (cache) {
            try { cache.remove(oldKey); } catch (eDelCache) {}
          }
        } else {
          // AUTH-003: pertahankan entri di indeks dan batalkan penerbitan sesi baru agar batas sesi tidak dilanggar diam-diam.
          evictionFailures++;
          break;
        }
      }
      if (evictionFailures > 0) {
        return "";
      }
    }
    activeForUser.push({ tokenHash: tokenHash, createdAt: now, expiresAt: expiresAt });

    var persisted = false;
    var indexPersisted = false;
    try {
      props.setProperty(key, serialized);
      persisted = true;
      props.setProperty(indexKey, JSON.stringify(activeForUser));
      indexPersisted = true;
    } catch (ePropSet) {
      try {
        if (persisted && !indexPersisted) {
          try { props.deleteProperty(key); } catch (eRbFirst) {}
          persisted = false;
        }
        cleanupExpiredSessions_();
        props.setProperty(key, serialized);
        persisted = true;
        props.setProperty(indexKey, JSON.stringify(activeForUser));
        indexPersisted = true;
      } catch (ePropRetry) {
        if (persisted && !indexPersisted) {
          try { props.deleteProperty(key); } catch (eRbSecond) {}
        }
        console.error("Gagal menyimpan sesi ke ScriptProperties: " + ePropRetry);
        return null;
      }
    }

    if (cache) {
      try {
        cache.put(key, serialized, Math.min(21600, SESSION_TTL_SECONDS));
      } catch (eCachePut) {}
    }
    return token;
  } catch (eOuter) {
    console.error("Gagal mengelola indeks sesi: " + eOuter);
    return null;
  } finally {
    if (hasLock && lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function lookupSessionByToken_(token) {
  var cleanToken = String(token || "").trim();
  if (!isValidSessionTokenFormat_(cleanToken)) {
    return { session: null, transient: false };
  }
  var key = getSessionStorageKey_(cleanToken);
  var legacyKey = SESSION_KEY_PREFIX + cleanToken;

  // ScriptProperties adalah sumber otoritatif: cache yang gagal dihapus saat logout tidak boleh menghidupkan ulang token.
  try {
    var props = PropertiesService.getScriptProperties();
    var rawSes = props.getProperty(key);
    if (rawSes) {
      var ses = JSON.parse(rawSes);
      if (ses && ses.expiresAt > Date.now()) {
        try {
          CacheService.getScriptCache().put(key, rawSes, Math.min(21600, SESSION_TTL_SECONDS));
        } catch (errCache) {}
        return { session: ses, transient: false };
      }
      props.deleteProperty(key);
      try {
        CacheService.getScriptCache().remove(key);
      } catch (errRm) {}
    } else {
      try {
        CacheService.getScriptCache().remove(key);
      } catch (errRmStale) {}
    }
    if (props.getProperty(legacyKey)) {
      props.deleteProperty(legacyKey);
    }
    try {
      CacheService.getScriptCache().remove(legacyKey);
    } catch (errRmLeg) {}
    return { session: null, transient: false };
  } catch (ePropRead) {
    console.error("Gangguan sementara saat membaca sesi: " + ePropRead);
    return { session: null, transient: true };
  }
}

function getSessionByToken(token) {
  return lookupSessionByToken_(token).session;
}

function revokeSessionToken(token) {
  var cleanToken = String(token || "").trim();
  if (!isValidSessionTokenFormat_(cleanToken)) return { ok: true, errors: [] };
  var errors = [];
  var tokenHash = cacheKeyHash_(cleanToken);
  var key = SESSION_KEY_PREFIX + tokenHash;
  var legacyKey = SESSION_KEY_PREFIX + cleanToken;
  var usernameToPrune = "";
  try {
    var cached = CacheService.getScriptCache().get(key);
    if (cached) {
      var parsedCached = JSON.parse(cached);
      if (parsedCached && parsedCached.username) usernameToPrune = parsedCached.username;
    }
  } catch (eReadCache) {
    errors.push("cache-read");
    console.error("Gagal membaca cache saat revoke sesi: " + eReadCache);
  }
  try {
    var cache = CacheService.getScriptCache();
    cache.remove(key);
    cache.remove(legacyKey);
  } catch (e) {
    errors.push("cache-remove");
    console.error("Gagal menghapus cache saat revoke sesi: " + e);
  }
  try {
    var props = PropertiesService.getScriptProperties();
    if (!usernameToPrune) {
      var raw = props.getProperty(key) || props.getProperty(legacyKey);
      if (raw) {
        var parsedRaw = JSON.parse(raw);
        if (parsedRaw && parsedRaw.username) usernameToPrune = parsedRaw.username;
      }
    }
    props.deleteProperty(key);
    props.deleteProperty(legacyKey);
    if (usernameToPrune) {
      var indexKey = getUserSessionIndexKey_(usernameToPrune);
      var entries = readUserSessionIndex_(props, indexKey);
      var remaining = [];
      for (var i = 0; i < entries.length; i++) {
        var eItem = entries[i];
        if (!eItem) continue;
        if (String(eItem.tokenHash || "") === tokenHash) continue;
        if (eItem.token && String(eItem.token) === cleanToken) continue;
        remaining.push(eItem);
      }
      if (remaining.length === 0) {
        props.deleteProperty(indexKey);
      } else {
        props.setProperty(indexKey, JSON.stringify(remaining));
      }
    }
  } catch (e) {
    errors.push("props-delete");
    console.error("Gagal menghapus sesi dari ScriptProperties: " + e);
  }
  return { ok: errors.length === 0, errors: errors };
}

function requireAuth(token, requiredRole, skipActivityWrite, preloadedLookup) {
  var lookup = preloadedLookup || lookupSessionByToken_(token);
  if (lookup.transient) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        message: "Layanan sesi sedang sibuk. Coba lagi sesaat."
      }
    };
  }
  var session = lookup.session;
  if (!session) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        authRequired: true,
        message: "Sesi login tidak valid atau telah berakhir. Silakan login kembali."
      }
    };
  }
  var authState = getCurrentUserAuthState_(session.username);
  if (authState.transient) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        message: "Layanan verifikasi akun sedang sibuk. Coba lagi sesaat."
      }
    };
  }
  var currentAuthVersion;
  try {
    currentAuthVersion = getUserAuthVersion_(session.username);
  } catch (eAuthVerReq) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        code: "AUTH_VERSION_UNAVAILABLE",
        message: "Layanan verifikasi sesi sedang terganggu. Coba lagi sesaat."
      }
    };
  }
  var hasStoredAuthVersion = Object.prototype.hasOwnProperty.call(session, "authVersion");
  var sessionAuthVersion = 0;
  // Hanya field authVersion yang benar-benar tidak ada (sesi lama) yang dianggap versi 0.
  // Nilai eksplisit apa pun (termasuk null) wajib lolos validasi safe integer non-negatif.
  if (hasStoredAuthVersion) {
    var isValidSessionAuthVersion = false;
    var parsedSessionAuthVersion = NaN;
    if (typeof session.authVersion === "number") {
      if (isStrictSafeNonNegInt_(session.authVersion)) {
        parsedSessionAuthVersion = session.authVersion;
        isValidSessionAuthVersion = true;
      }
    } else if (typeof session.authVersion === "string") {
      if (/^\d+$/.test(session.authVersion)) {
        var svNum = Number(session.authVersion);
        if (isStrictSafeNonNegInt_(svNum)) {
          parsedSessionAuthVersion = svNum;
          isValidSessionAuthVersion = true;
        }
      }
    }
    if (!isValidSessionAuthVersion) {
      revokeSessionToken(token);
      return {
        ok: false,
        response: {
          status: "error",
          success: false,
          authRequired: true,
          code: "SESSION_AUTH_VERSION_INVALID",
          message: "Sesi tidak valid. Silakan login kembali."
        }
      };
    }
    sessionAuthVersion = parsedSessionAuthVersion;
  }
  var currentStrictRole = parseStrictRoleGas_(authState.role);
  var sessionStrictRole = parseStrictRoleGas_(session.role);
  if (
    !authState.exists ||
    !currentStrictRole ||
    !sessionStrictRole ||
    currentStrictRole !== sessionStrictRole ||
    currentAuthVersion !== sessionAuthVersion
  ) {
    if (skipActivityWrite !== true) {
      revokeSessionToken(token);
    }
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        authRequired: true,
        message: "Hak akses atau status akun Anda telah berubah. Silakan login kembali."
      }
    };
  }
  if (requiredRole && String(session.role).toLowerCase() !== String(requiredRole).toLowerCase()) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        forbidden: true,
        message: "Akses ditolak. Fitur ini hanya dapat dijalankan oleh Admin."
      }
    };
  }
  if (skipActivityWrite === true) {
    return { ok: true, session: session };
  }
  return { ok: true, session: session, lastActive: touchUserActivity(session.username) };
}

function parseStrictRoleGas_(roleRaw) {
  var r = String(roleRaw === undefined || roleRaw === null ? "" : roleRaw).trim().toLowerCase();
  if (r === "admin" || r === "petugas" || r === "pencatat") return r;
  return null;
}

function normalizeRoleGas_(roleRaw) {
  var r = String(roleRaw || "").trim().toLowerCase();
  if (r === "admin") return "admin";
  if (r === "petugas") return "petugas";
  return "pencatat";
}

function isPencatatSession_(session) {
  return Boolean(session && normalizeRoleGas_(session.role) === "pencatat");
}

function isNonAdminSession_(session) {
  if (!session) return false;
  var r = normalizeRoleGas_(session.role);
  return r === "petugas" || r === "pencatat";
}

function isPetugasSession_(session) {
  return isNonAdminSession_(session);
}
