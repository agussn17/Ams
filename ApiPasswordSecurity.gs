/**
 * AIR Management System — ApiPasswordSecurity.gs
 * Hash password, verifikasi, dan validasi kebijakan password.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
