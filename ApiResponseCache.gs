/**
 * AIR Management System — ApiResponseCache.gs
 * Penyimpanan cache respons data, pemecahan payload, dan invalidasi cache.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

function getAllDataCacheKey_(periodeFilter, includeAllHistory, versionOverride) {
  var cleanKey = String(periodeFilter || "ALL").trim().toUpperCase().replace(/[^A-Z0-9]/g, "_");
  var scopeSuffix = cleanKey === "ALL" ? (includeAllHistory === true ? "_FULL" : "_RECENT") : "";
  var ver = typeof versionOverride === "number" && isFinite(versionOverride) ? versionOverride : getDataVersion_();
  return ALL_DATA_CACHE_PREFIX + ver + "_" + cleanKey + scopeSuffix;
}

function utf8ByteLength_(str) {
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function splitUtf8SafeChunks_(str, maxBytes) {
  var chunks = [];
  var start = 0;
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    var charLen = 1;
    var charBytes = 1;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        charBytes = 4;
        charLen = 2;
      } else {
        charBytes = 3;
      }
    } else {
      charBytes = 3;
    }
    if (bytes + charBytes > maxBytes && i > start) {
      chunks.push(str.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += charBytes;
    if (charLen === 2) {
      i++;
    }
  }
  if (start < str.length) {
    chunks.push(str.slice(start));
  }
  return chunks;
}

function removeChunkedAllDataCache_(cache, baseKey) {
  if (!cache || !baseKey) return;
  try { cache.remove(baseKey); } catch (e0) {}
  try { cache.remove(baseKey + "_META"); } catch (eMeta) {}
  for (var ci = 0; ci < ALL_DATA_CACHE_MAX_CHUNKS; ci++) {
    try { cache.remove(baseKey + "_P" + ci); } catch (eChunk) {}
  }
}

function readChunkedAllDataCache_(cache, baseKey) {
  if (!cache || !baseKey) return null;
  var single = cache.get(baseKey);
  if (single) return single;
  var metaRaw = cache.get(baseKey + "_META");
  if (!metaRaw) return null;
  var meta = null;
  try {
    meta = JSON.parse(metaRaw);
  } catch (eMetaParse) {
    return null;
  }
  if (!meta || !meta.chunks || meta.chunks < 1 || meta.chunks > ALL_DATA_CACHE_MAX_CHUNKS) {
    return null;
  }
  var keys = [];
  for (var i = 0; i < meta.chunks; i++) {
    keys.push(baseKey + "_P" + i);
  }
  var parts = cache.getAll ? cache.getAll(keys) : null;
  var combined = "";
  for (var j = 0; j < keys.length; j++) {
    var val = parts ? parts[keys[j]] : cache.get(keys[j]);
    if (typeof val !== "string") return null;
    combined += val;
  }
  return combined || null;
}

function writeChunkedAllDataCache_(cache, baseKey, serialized, ttl) {
  if (!cache || !baseKey || typeof serialized !== "string") return;
  if (utf8ByteLength_(serialized) <= ALL_DATA_CACHE_CHUNK_BYTES) {
    try {
      cache.put(baseKey, serialized, ttl);
      try { cache.remove(baseKey + "_META"); } catch (eMetaOld) {}
      for (var oldCi = 0; oldCi < ALL_DATA_CACHE_MAX_CHUNKS; oldCi++) {
        try { cache.remove(baseKey + "_P" + oldCi); } catch (eChunkOld) {}
      }
    } catch (eSingle) {
      removeChunkedAllDataCache_(cache, baseKey);
    }
    return;
  }
  var chunks = splitUtf8SafeChunks_(serialized, ALL_DATA_CACHE_CHUNK_BYTES);
  if (chunks.length < 1 || chunks.length > ALL_DATA_CACHE_MAX_CHUNKS) {
    removeChunkedAllDataCache_(cache, baseKey);
    return;
  }
  var batch = {};
  for (var i = 0; i < chunks.length; i++) {
    batch[baseKey + "_P" + i] = chunks[i];
  }
  try {
    try { cache.remove(baseKey); } catch (eSingleOld) {}
    if (cache.putAll) {
      cache.putAll(batch, ttl);
    } else {
      var bKeys = Object.keys(batch);
      for (var k = 0; k < bKeys.length; k++) {
        cache.put(bKeys[k], batch[bKeys[k]], ttl);
      }
    }
    for (var extraCi = chunks.length; extraCi < ALL_DATA_CACHE_MAX_CHUNKS; extraCi++) {
      try { cache.remove(baseKey + "_P" + extraCi); } catch (eExtraChunk) {}
    }
    cache.put(baseKey + "_META", JSON.stringify({ chunks: chunks.length }), ttl);
  } catch (eChunkWrite) {
    removeChunkedAllDataCache_(cache, baseKey);
  }
}

function clearAllDataCache_() {
  try {
    var cache = CacheService.getScriptCache();
    removeChunkedAllDataCache_(cache, getAllDataCacheKey_("", false));
    removeChunkedAllDataCache_(cache, getAllDataCacheKey_("", true));
    cache.remove(ARCHIVED_REPORTS_CACHE_PREFIX + getDataVersion_());
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetSetting = ss.getSheetByName("SETTING");
    if (sheetSetting) {
      var aktif = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
      removeChunkedAllDataCache_(cache, getAllDataCacheKey_(aktif, false));
    }
  } catch (e) {}
}
