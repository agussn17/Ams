/**
 * AIR Management System — ApiLoginProtection.gs
 * Rate limit login, pencatatan kegagalan autentikasi, dan proses login.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
