/**
 * AIR Management System — ApiSessionManagement.gs
 * Pembuatan, validasi, pembaruan, dan pencabutan sesi pengguna.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
