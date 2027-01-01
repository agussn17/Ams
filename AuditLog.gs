/**
 * AIR Management System — AuditLog.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function ensureAuditLogSheet_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = targetSs.getSheetByName("AUDIT_LOG");
  if (!sheet) {
    if (typeof setupSheetAuditLog === "function") {
      setupSheetAuditLog(targetSs, false);
      return targetSs.getSheetByName("AUDIT_LOG");
    }
    sheet = targetSs.insertSheet("AUDIT_LOG");
    sheet.getRange(1, 1, 1, AUDIT_LOG_HEADERS.length).setValues([AUDIT_LOG_HEADERS])
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#38bdf8")
      .setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getMaxColumns() < AUDIT_LOG_HEADERS.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), AUDIT_LOG_HEADERS.length - sheet.getMaxColumns());
  }
  var existingH = sheet.getRange(1, 1, 1, AUDIT_LOG_HEADERS.length).getValues()[0];
  for (var i = 0; i < AUDIT_LOG_HEADERS.length; i++) {
    if (String(existingH[i] || "").trim() === "") {
      sheet.getRange(1, i + 1)
        .setValue(AUDIT_LOG_HEADERS[i])
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
    }
  }
  return sheet;
}

function escapeFormulaCell_(str) {
  return amanSel_(str);
}

function sanitizeAuditPayload_(val, depth) {
  var level = depth || 0;
  if (level > 6) return "[MAX_DEPTH]";
  if (val === null || val === undefined) return "";
  if (typeof val === "string") {
    if (val.indexOf("data:image/") === 0 || /data:image\/[a-z0-9+.-]+;base64,/i.test(val)) {
      return "[IMAGE_OMITTED]";
    }
    var scrubbed = val
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [REDACTED]")
      .replace(/\bpbkdf2_(?:rfc2898_)?sha256\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+/gi, "[HASH_REDACTED]")
      .replace(/\bsha256:[0-9a-f]{64}\b/gi, "[HASH_REDACTED]");
    if (scrubbed.length > 1000) return scrubbed.slice(0, 1000) + "...[TRUNCATED]";
    return scrubbed;
  }
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return !isNaN(val.getTime()) ? Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss") : "";
  }
  if (Array.isArray(val)) {
    var arrOut = [];
    var limit = Math.min(val.length, 50);
    for (var i = 0; i < limit; i++) {
      arrOut.push(sanitizeAuditPayload_(val[i], level + 1));
    }
    if (val.length > 50) arrOut.push("[+" + (val.length - 50) + " items]");
    return arrOut;
  }
  if (typeof val === "object") {
    var objOut = {};
    var keys = Object.keys(val);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (/password|passwd|pwd|token|secret|apikey|api_key|authorization|privatekey/i.test(key)) {
        continue;
      }
      var item = val[key];
      if ((key === "fotoMeter" || key === "foto" || key === "image" || key === "imageBase64") &&
          typeof item === "string" && item.indexOf("data:image/") === 0) {
        objOut[key] = "[IMAGE_OMITTED]";
      } else {
        objOut[key] = sanitizeAuditPayload_(item, level + 1);
      }
    }
    return objOut;
  }
  return String(val);
}

function safeAuditValue_(val) {
  if (val === null || val === undefined || val === "") return "";
  var out = "";
  if (typeof val === "string") {
    out = sanitizeAuditPayload_(val, 0);
  } else {
    try {
      out = JSON.stringify(sanitizeAuditPayload_(val, 0));
    } catch (errJson) {
      out = String(val);
    }
  }
  if (out.length > 4000) {
    out = out.slice(0, 3985) + "...[TRUNCATED]";
  }
  return escapeFormulaCell_(out);
}

function utf8ByteLen_(str) {
  try {
    return unescape(encodeURIComponent(String(str || ""))).length;
  } catch (eLen) {
    return String(str || "").length * 3;
  }
}

function truncateUtf8_(str, maxBytes) {
  var s = String(str || "");
  var limit = Math.max(0, Number(maxBytes) || 0);
  if (utf8ByteLen_(s) <= limit) return s;
  var out = s.slice(0, limit);
  while (out.length > 0 && utf8ByteLen_(out) > limit) {
    out = out.slice(0, out.length - 1);
  }
  return out;
}

function isArraySafe_(val) {
  return Object.prototype.toString.call(val) === "[object Array]";
}

function getScriptPropKeysSafe_(props) {
  try {
    if (props && typeof props.getKeys === "function") {
      return props.getKeys() || [];
    }
    if (props && typeof props.getProperties === "function") {
      var allObj = props.getProperties() || {};
      return Object.keys(allObj);
    }
  } catch (eGetPropKeys) {}
  return [];
}

function getLastAuditEnqueueError_() {
  return _lastAuditEnqueueError || "";
}

function readChunkKeysWithStatus_(props, indexKey) {
  var rawIdx = props.getProperty(indexKey);
  if (rawIdx === null || rawIdx === undefined || rawIdx === "") {
    return { ok: true, keys: [], corruptEntries: [], hasRawIndex: false };
  }
  var parsed = null;
  try {
    parsed = JSON.parse(rawIdx);
  } catch (eIdxParse) {
    return {
      ok: false,
      keys: [],
      corruptEntries: [{
        sourceKey: String(indexKey),
        reason: "CORRUPT_INDEX_JSON",
        rawPreview: truncateUtf8_(rawIdx, 300)
      }],
      hasRawIndex: true
    };
  }
  if (!isArraySafe_(parsed)) {
    return {
      ok: false,
      keys: [],
      corruptEntries: [{
        sourceKey: String(indexKey),
        reason: "INVALID_INDEX_SHAPE",
        rawPreview: truncateUtf8_(rawIdx, 300)
      }],
      hasRawIndex: true
    };
  }
  var validKeys = [];
  var invalidEntries = [];
  var seen = {};
  for (var i = 0; i < parsed.length; i++) {
    var k = parsed[i];
    if (typeof k !== "string" || !k.trim()) {
      invalidEntries.push({
        sourceKey: String(indexKey) + "_ELEMENT",
        reason: "INVALID_INDEX_KEY",
        rawPreview: truncateUtf8_(String(k), 120)
      });
      continue;
    }
    var trimmed = k.trim();
    if (!seen[trimmed]) {
      seen[trimmed] = true;
      validKeys.push(trimmed);
    }
  }
  return {
    ok: invalidEntries.length === 0,
    keys: validKeys,
    corruptEntries: invalidEntries,
    hasRawIndex: true
  };
}

function readPhotoCleanupChunkKeys_(props) {
  return readChunkKeysWithStatus_(props, AIR_PHOTO_CLEANUP_INDEX_KEY).keys;
}

function readPhotoCleanupQueueWithErrors_(props) {
  var targetProps = props || PropertiesService.getScriptProperties();
  var items = [];
  var corruptEntries = [];
  var indexStatus = readChunkKeysWithStatus_(targetProps, AIR_PHOTO_CLEANUP_INDEX_KEY);
  var chunkKeys = indexStatus.keys.slice();
  var orphanRecoveredKeys = [];
  var seenKeys = {};
  for (var sk = 0; sk < chunkKeys.length; sk++) seenKeys[chunkKeys[sk]] = true;

  if (indexStatus.corruptEntries && indexStatus.corruptEntries.length) {
    for (var ic = 0; ic < indexStatus.corruptEntries.length; ic++) {
      corruptEntries.push(indexStatus.corruptEntries[ic]);
    }
  }

  // PHOTO-QUEUE-03: Jika index rusak, pulihkan chunk yatim yang masih ada di ScriptProperties agar tidak hilang
  if (!indexStatus.ok) {
    var allKeys = getScriptPropKeysSafe_(targetProps);
    for (var ak = 0; ak < allKeys.length; ak++) {
      var candKey = String(allKeys[ak] || "");
      if (candKey.indexOf(AIR_PHOTO_CLEANUP_CHUNK_PREFIX) === 0 && !seenKeys[candKey]) {
        seenKeys[candKey] = true;
        chunkKeys.push(candKey);
        orphanRecoveredKeys.push(candKey);
      }
    }
  }

  for (var ck = 0; ck < chunkKeys.length; ck++) {
    var key = chunkKeys[ck];
    var rawChunk = targetProps.getProperty(key);
    // PHOTO-QUEUE-04: key yang terdaftar di index tetapi tidak ditemukan wajib dicatat sebagai error/corrupt
    if (rawChunk === null || rawChunk === undefined || rawChunk === "") {
      corruptEntries.push({
        sourceKey: String(key),
        reason: "MISSING_CHUNK_KEY",
        rawPreview: "Key terdaftar di index tetapi tidak ditemukan di ScriptProperties."
      });
      continue;
    }
    try {
      var parsedChunk = JSON.parse(rawChunk);
      if (isArraySafe_(parsedChunk)) {
        for (var ci = 0; ci < parsedChunk.length; ci++) {
          items.push(parsedChunk[ci]);
        }
      } else {
        corruptEntries.push({
          sourceKey: String(key),
          reason: "INVALID_CHUNK_SHAPE",
          rawPreview: truncateUtf8_(rawChunk, 300)
        });
      }
    } catch (eParsePC) {
      corruptEntries.push({
        sourceKey: String(key),
        reason: "CORRUPT_CHUNK_JSON",
        rawPreview: truncateUtf8_(rawChunk, 300)
      });
    }
  }

  // Kompatibilitas mundur dengan kunci tunggal legacy jika masih ada
  var legacyRaw = targetProps.getProperty(AIR_PHOTO_CLEANUP_QUEUE_KEY);
  var legacyPresent = legacyRaw !== null && legacyRaw !== undefined && legacyRaw !== "";
  if (legacyPresent) {
    try {
      var legacyArr = JSON.parse(legacyRaw);
      if (isArraySafe_(legacyArr)) {
        for (var li = 0; li < legacyArr.length; li++) {
          items.push(legacyArr[li]);
        }
      } else {
        corruptEntries.push({
          sourceKey: AIR_PHOTO_CLEANUP_QUEUE_KEY,
          reason: "INVALID_LEGACY_SHAPE",
          rawPreview: truncateUtf8_(legacyRaw, 300)
        });
      }
    } catch (eParseLegP) {
      corruptEntries.push({
        sourceKey: AIR_PHOTO_CLEANUP_QUEUE_KEY,
        reason: "CORRUPT_LEGACY_JSON",
        rawPreview: truncateUtf8_(legacyRaw, 300)
      });
    }
  }

  return {
    items: items,
    corruptEntries: corruptEntries,
    indexOk: indexStatus.ok,
    hasRawIndex: indexStatus.hasRawIndex,
    legacyPresent: legacyPresent,
    chunkKeys: chunkKeys,
    orphanRecoveredKeys: orphanRecoveredKeys
  };
}

function readPhotoCleanupQueue_(props) {
  return readPhotoCleanupQueueWithErrors_(props).items;
}

function readPhotoCleanupOverflow_(props) {
  var targetProps = props || PropertiesService.getScriptProperties();
  var raw = targetProps.getProperty(AIR_PHOTO_CLEANUP_OVERFLOW_KEY);
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object") ? parsed : { count: 1, reason: "INVALID_OVERFLOW_SHAPE", rawPreview: truncateUtf8_(raw, 200), refs: [] };
  } catch (eParsePhotoOv) {
    return { count: 1, reason: "CORRUPT_OVERFLOW_JSON", rawPreview: truncateUtf8_(raw, 200), refs: [] };
  }
}

function readPhotoCleanupQuarantine_(props) {
  var targetProps = props || PropertiesService.getScriptProperties();
  var raw = targetProps.getProperty(AIR_PHOTO_CLEANUP_QUARANTINE_KEY);
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    if (isArraySafe_(parsed)) return parsed;
    return [{ rawItem: truncateUtf8_(raw, 300), reason: "INVALID_QUARANTINE_SHAPE" }];
  } catch (eParsePhotoQuar) {
    return [{ rawItem: truncateUtf8_(raw, 300), reason: "CORRUPT_QUARANTINE_JSON" }];
  }
}

function recordPhotoCleanupOverflow_(props, reason, entry, errMsg) {
  try {
    var prev = readPhotoCleanupOverflow_(props);
    var prevCount = Number(prev && prev.count) || 0;
    var prevTruncated = Number(prev && prev.truncatedCount) || 0;
    var prevRefs = (prev && isArraySafe_(prev.refs)) ? prev.refs.slice() : [];
    var nowTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    if (prev && (prev.reason === "CORRUPT_OVERFLOW_JSON" || prev.reason === "INVALID_OVERFLOW_SHAPE") && prev.rawPreview) {
      prevRefs.push({
        fotoRef: "",
        customerId: "",
        source: "overflow",
        sourceKey: AIR_PHOTO_CLEANUP_OVERFLOW_KEY,
        rawPreview: truncateUtf8_(prev.rawPreview, 240),
        error: prev.reason,
        ts: nowTs
      });
    }
    var refEntry = {
      fotoRef: truncateUtf8_((entry && entry.fotoRef) || "", 220),
      customerId: truncateUtf8_((entry && entry.customerId) || "", 60),
      source: truncateUtf8_((entry && entry.source) || "", 40),
      error: truncateUtf8_(errMsg || (entry && entry.error) || "", 120),
      ts: String((entry && entry.ts) || nowTs)
    };
    // PHOTO-QUEUE-05: pertahankan sourceKey & rawPreview bila entri berasal dari chunk/index rusak
    if (entry && entry.sourceKey) {
      refEntry.sourceKey = truncateUtf8_(entry.sourceKey, 100);
    }
    if (entry && entry.rawPreview !== undefined && entry.rawPreview !== null && entry.rawPreview !== "") {
      refEntry.rawPreview = truncateUtf8_(entry.rawPreview, 300);
    }
    var payload = {
      count: prevCount + 1,
      truncatedCount: prevTruncated,
      reason: String(reason || "QUEUE_FULL"),
      lastFotoRef: refEntry.fotoRef,
      lastCustomerId: refEntry.customerId,
      lastSource: refEntry.source,
      lastError: refEntry.error,
      lastTs: nowTs,
      refs: prevRefs.concat([refEntry])
    };
    // Jaga agar ukuran JSON overflow tetap <= 7000 byte sambil mempertahankan referensi terbaru sebanyak mungkin
    while (payload.refs.length > 0 && utf8ByteLen_(JSON.stringify(payload)) > AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES) {
      payload.refs.shift();
      payload.truncatedCount++;
    }
    props.setProperty(AIR_PHOTO_CLEANUP_OVERFLOW_KEY, JSON.stringify(payload));
    return true;
  } catch (eSavePhotoOv) {
    console.error("Gagal mencatat overflow antrean foto Drive: " + eSavePhotoOv);
    return false;
  }
}

function appendPhotoCleanupQuarantine_(props, rawItem, reason, ts) {
  var qList = readPhotoCleanupQuarantine_(props);
  var rawPreview = rawItem;
  var serializedPreview = "";
  try {
    var serializedRaw = JSON.stringify(rawItem);
    serializedPreview = truncateUtf8_(serializedRaw, 300);
    if (utf8ByteLen_(serializedRaw) > 300) {
      rawPreview = serializedPreview + "...[TRUNCATED]";
    }
  } catch (eSerQuar) {
    serializedPreview = truncateUtf8_(String(rawItem), 300);
    rawPreview = serializedPreview;
  }
  var qEntry = {
    rawItem: rawPreview,
    reason: String(reason || "INVALID_ITEM").slice(0, 60),
    quarantinedAt: ts || Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss")
  };
  var nextQ = qList.concat([qEntry]);
  if (utf8ByteLen_(JSON.stringify(nextQ)) > AIR_PHOTO_CLEANUP_QUARANTINE_MAX_BYTES) {
    // PHOTO-QUEUE-05: jika karantina penuh, simpan sourceKey & rawPreview agar isi chunk rusak tidak hilang
    var ovPayload = {
      fotoRef: (rawItem && typeof rawItem === "object") ? String(rawItem.fotoRef || "") : "",
      customerId: (rawItem && typeof rawItem === "object") ? String(rawItem.customerId || "") : "",
      source: (rawItem && typeof rawItem === "object") ? String(rawItem.source || "quarantine") : "quarantine",
      sourceKey: (rawItem && typeof rawItem === "object" && rawItem.sourceKey) ? String(rawItem.sourceKey) : "",
      rawPreview: (rawItem && typeof rawItem === "object" && rawItem.rawPreview !== undefined) ? String(rawItem.rawPreview) : serializedPreview,
      error: "Karantina item foto penuh (" + qEntry.reason + ")",
      ts: qEntry.quarantinedAt
    };
    var ovOk = recordPhotoCleanupOverflow_(props, "QUARANTINE_FULL", ovPayload, ovPayload.error);
    return { ok: false, overflowed: ovOk, total: qList.length };
  }
  try {
    props.setProperty(AIR_PHOTO_CLEANUP_QUARANTINE_KEY, JSON.stringify(nextQ));
    return { ok: true, overflowed: false, total: nextQ.length };
  } catch (eSavePhotoQuar) {
    console.error("Gagal menyimpan karantina item antrean foto: " + eSavePhotoQuar);
    return { ok: false, overflowed: false, total: qList.length };
  }
}

function writePhotoCleanupChunks_(props, items, options) {
  var opts = options || {};
  var preserveKeys = isArraySafe_(opts.preserveKeys) ? opts.preserveKeys : [];
  var preserveSet = {};
  var cleanPreserveKeys = [];
  for (var pk = 0; pk < preserveKeys.length; pk++) {
    var pKeyStr = String(preserveKeys[pk] || "").trim();
    if (pKeyStr && !preserveSet[pKeyStr]) {
      preserveSet[pKeyStr] = true;
      cleanPreserveKeys.push(pKeyStr);
    }
  }
  var preserveIndex = opts.preserveIndex === true;
  var preserveLegacy = opts.preserveLegacy === true;
  var oldKeys = readPhotoCleanupChunkKeys_(props);
  if (isArraySafe_(opts.extraOldKeys)) {
    for (var ek = 0; ek < opts.extraOldKeys.length; ek++) {
      var extraKey = String(opts.extraOldKeys[ek] || "").trim();
      if (extraKey && oldKeys.indexOf(extraKey) === -1) oldKeys.push(extraKey);
    }
  }

  // PHOTO-QUEUE-05: Jika index rusak gagal diamankan ke karantina/overflow, JANGAN timpa atau hapus index & chunk lama
  if (preserveIndex) {
    return {
      ok: false,
      reason: "INDEX_PRESERVED",
      error: "Index antrean foto rusak belum berhasil diamankan; penulisan ulang dibatalkan agar sumber tidak hilang."
    };
  }

  if (!items || !items.length) {
    for (var okIdx = 0; okIdx < oldKeys.length; okIdx++) {
      if (preserveSet[oldKeys[okIdx]]) continue;
      try { props.deleteProperty(oldKeys[okIdx]); } catch (eDelOkP) {}
    }
    if (cleanPreserveKeys.length > 0) {
      var preservedIdxJson = JSON.stringify(cleanPreserveKeys);
      if (utf8ByteLen_(preservedIdxJson) > AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES) {
        return { ok: false, reason: "STORAGE_ERROR", error: "Daftar preserved index foto melebihi batas aman ScriptProperties." };
      }
      props.setProperty(AIR_PHOTO_CLEANUP_INDEX_KEY, preservedIdxJson);
    } else {
      try { props.deleteProperty(AIR_PHOTO_CLEANUP_INDEX_KEY); } catch (eDelIdxP) {}
    }
    if (!preserveLegacy) {
      try { props.deleteProperty(AIR_PHOTO_CLEANUP_QUEUE_KEY); } catch (eDelLegP) {}
    }
    return { ok: true, chunkCount: 0, preservedCount: cleanPreserveKeys.length };
  }

  var chunks = [];
  var current = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var candidate = current.concat([item]);
    if (current.length > 0 && utf8ByteLen_(JSON.stringify(candidate)) > AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES) {
      chunks.push(current);
      if (chunks.length >= AIR_PHOTO_CLEANUP_MAX_CHUNKS) {
        return { ok: false, reason: "QUEUE_FULL", error: "Antrean pembersihan foto penuh (" + AIR_PHOTO_CLEANUP_MAX_CHUNKS + " chunk)." };
      }
      current = [item];
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    if (chunks.length >= AIR_PHOTO_CLEANUP_MAX_CHUNKS) {
      return { ok: false, reason: "QUEUE_FULL", error: "Antrean pembersihan foto penuh (" + AIR_PHOTO_CLEANUP_MAX_CHUNKS + " chunk)." };
    }
    chunks.push(current);
  }

  var genTag = Date.now().toString(36) + "_" + Math.floor(Math.random() * 10000);
  var newKeys = [];
  var finalIndexKeys = [];
  try {
    for (var c = 0; c < chunks.length; c++) {
      var key = AIR_PHOTO_CLEANUP_CHUNK_PREFIX + genTag + "_" + (c + 1);
      var serialized = JSON.stringify(chunks[c]);
      if (utf8ByteLen_(serialized) > AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES) {
        throw new Error("Ukuran chunk antrean foto melebihi batas aman ScriptProperties.");
      }
      props.setProperty(key, serialized);
      newKeys.push(key);
    }
    finalIndexKeys = newKeys.concat(cleanPreserveKeys);
    var finalIdxStr = JSON.stringify(finalIndexKeys);
    if (utf8ByteLen_(finalIdxStr) > AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES) {
      throw new Error("Ukuran index antrean foto melebihi batas aman ScriptProperties.");
    }
    props.setProperty(AIR_PHOTO_CLEANUP_INDEX_KEY, finalIdxStr);
  } catch (eWritePhotoGen) {
    // Copy-on-write rollback: hapus chunk baru agar index dan antrean lama tetap utuh
    for (var rIdx = 0; rIdx < newKeys.length; rIdx++) {
      try { props.deleteProperty(newKeys[rIdx]); } catch (eDelNewP) {}
    }
    return {
      ok: false,
      reason: "STORAGE_ERROR",
      error: String((eWritePhotoGen && eWritePhotoGen.message) || eWritePhotoGen)
    };
  }

  for (var d = 0; d < oldKeys.length; d++) {
    if (newKeys.indexOf(oldKeys[d]) === -1 && !preserveSet[oldKeys[d]]) {
      try { props.deleteProperty(oldKeys[d]); } catch (eDelStaleP) {}
    }
  }
  if (!preserveLegacy) {
    try { props.deleteProperty(AIR_PHOTO_CLEANUP_QUEUE_KEY); } catch (eDelOldLegP) {}
  }
  return { ok: true, chunkCount: newKeys.length, preservedCount: cleanPreserveKeys.length };
}

function enqueueFailedPhotoCleanup_(fotoRef, customerId, source, errMsg) {
  var cleanRef = truncateUtf8_(String(fotoRef || "").trim(), 220);
  var ts = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var entry = {
    fotoRef: cleanRef,
    customerId: truncateUtf8_(customerId || "", 60),
    source: truncateUtf8_(source || "", 40),
    error: truncateUtf8_(errMsg || "Gagal menghapus foto Drive.", 160),
    attempts: 0,
    ts: ts
  };
  try {
    var props = PropertiesService.getScriptProperties();
    if (!cleanRef) {
      appendPhotoCleanupQuarantine_(props, entry, "MISSING_FOTO_REF", ts);
      console.error("Item pembersihan foto tanpa fotoRef dikarantina.");
      return false;
    }
    var loaded = readPhotoCleanupQueueWithErrors_(props);
    // PHOTO-QUEUE-03: jangan pernah menimpa index antrean foto yang rusak saat enqueue baru
    if (!loaded.indexOk) {
      recordPhotoCleanupOverflow_(props, "INDEX_CORRUPT", entry, "Index antrean foto rusak; item baru disimpan ke overflow.");
      console.error("Index antrean foto rusak; item dialihkan ke overflow: " + cleanRef);
      return false;
    }
    var queue = loaded.items;
    for (var di = 0; di < queue.length; di++) {
      if (queue[di] && String(queue[di].fotoRef || "").trim() === cleanRef) {
        return true;
      }
    }
    // Pertahankan key chunk rusak/hilang agar enqueue baru tidak menghapus jejak korup
    var preserveKeys = [];
    var preserveLegacy = false;
    if (loaded.corruptEntries && loaded.corruptEntries.length) {
      for (var ce = 0; ce < loaded.corruptEntries.length; ce++) {
        var cKey = String(loaded.corruptEntries[ce].sourceKey || "");
        if (cKey === AIR_PHOTO_CLEANUP_QUEUE_KEY) {
          preserveLegacy = true;
        } else if (cKey && cKey !== AIR_PHOTO_CLEANUP_INDEX_KEY && cKey !== AIR_PHOTO_CLEANUP_INDEX_KEY + "_ELEMENT") {
          preserveKeys.push(cKey);
        }
      }
    }
    var saveRes = writePhotoCleanupChunks_(props, queue.concat([entry]), {
      preserveKeys: preserveKeys,
      preserveLegacy: preserveLegacy
    });
    if (!saveRes.ok) {
      recordPhotoCleanupOverflow_(props, saveRes.reason, entry, saveRes.error);
      console.error("Gagal menyimpan antrean pembersihan foto (" + saveRes.reason + "): " + saveRes.error + " [" + cleanRef + "]");
      return false;
    }
    return true;
  } catch (eSavePhotoQ) {
    var saveErrMsg = String((eSavePhotoQ && eSavePhotoQ.message) || eSavePhotoQ);
    try {
      recordPhotoCleanupOverflow_(PropertiesService.getScriptProperties(), "STORAGE_ERROR", entry, saveErrMsg);
    } catch (eRecOvFail) {}
    console.error("Gagal menyimpan antrean pembersihan foto Drive: " + saveErrMsg);
    return false;
  }
}

function processFailedPhotoCleanupQueue_(maxBatch) {
  var batchLimit = Math.max(1, Math.min(50, Math.floor(Number(maxBatch) || 20)));
  var result = {
    processed: 0,
    deletedCount: 0,
    remainingCount: 0,
    corruptChunkCount: 0,
    unsecuredCorruptCount: 0,
    quarantinedCount: 0,
    overflowCount: 0,
    overflowInfo: null,
    errors: []
  };
  try {
    var props = PropertiesService.getScriptProperties();
    var nowTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    var loaded = readPhotoCleanupQueueWithErrors_(props);
    var queue = loaded.items;
    var corruptChunks = loaded.corruptEntries || [];
    var preserveKeys = [];
    var preserveIndex = false;
    var preserveLegacy = false;

    if (corruptChunks.length > 0) {
      result.corruptChunkCount = corruptChunks.length;
      for (var ceIdx = 0; ceIdx < corruptChunks.length; ceIdx++) {
        var cErr = corruptChunks[ceIdx];
        var qChunkRes = appendPhotoCleanupQuarantine_(props, cErr, cErr.reason || "CORRUPT_CHUNK_JSON", nowTs);
        if (qChunkRes.ok || qChunkRes.overflowed) {
          result.errors.push(
            "Chunk/index antrean foto bermasalah diamankan (" + cErr.sourceKey + ": " + cErr.reason + ")" +
            (qChunkRes.ok ? " ke karantina." : " ke overflow.")
          );
        } else {
          // PHOTO-QUEUE-05: JANGAN hapus sumber rusak jika karantina & overflow sama-sama gagal!
          result.unsecuredCorruptCount++;
          result.errors.push(
            "Chunk/index antrean foto bermasalah gagal diamankan (" + cErr.sourceKey + ": " + cErr.reason + ") dan DIPERTAHANKAN."
          );
          if (cErr.sourceKey === AIR_PHOTO_CLEANUP_INDEX_KEY || cErr.sourceKey === AIR_PHOTO_CLEANUP_INDEX_KEY + "_ELEMENT") {
            preserveIndex = true;
          } else if (cErr.sourceKey === AIR_PHOTO_CLEANUP_QUEUE_KEY) {
            preserveLegacy = true;
          } else if (cErr.sourceKey) {
            preserveKeys.push(cErr.sourceKey);
          }
        }
      }
    }

    // Jika index rusak belum berhasil diamankan, hentikan sebelum menghapus foto/chunk apa pun
    if (preserveIndex) {
      var curQuarHold = readPhotoCleanupQuarantine_(props);
      var curOvHold = readPhotoCleanupOverflow_(props);
      result.remainingCount = queue.length;
      result.quarantinedCount = curQuarHold.length;
      result.overflowInfo = curOvHold;
      result.overflowCount = curOvHold ? (Number(curOvHold.count) || 0) : 0;
      return result;
    }

    var remaining = [];
    for (var i = 0; i < queue.length; i++) {
      var item = queue[i];
      var itemRef = (item && typeof item === "object") ? String(item.fotoRef || "").trim() : "";
      if (!item || typeof item !== "object" || !itemRef) {
        var qRes = appendPhotoCleanupQuarantine_(props, item, "MISSING_FOTO_REF", nowTs);
        if (qRes.ok || qRes.overflowed) {
          result.errors.push("Item antrean foto tidak valid tanpa fotoRef dikarantina" + (qRes.ok ? "." : " ke overflow."));
        } else {
          // Jangan buang item diam-diam jika karantina dan overflow sama-sama gagal ditulis
          remaining.push(item);
          result.unsecuredCorruptCount++;
          result.errors.push("Item antrean foto tidak valid gagal dikarantina dan dipertahankan di antrean.");
        }
        continue;
      }
      if (result.processed >= batchLimit) {
        remaining.push(item);
        continue;
      }
      result.processed++;
      var delRes = null;
      var delErr = "";
      try {
        delRes = hapusFotoMeterDrive_(itemRef);
        if (!delRes || delRes.ok === false) {
          delErr = (delRes && delRes.error) || "Gagal menghapus foto Drive.";
        }
      } catch (eRetryDel) {
        delErr = String((eRetryDel && eRetryDel.message) || eRetryDel);
      }
      if (!delErr) {
        result.deletedCount++;
      } else {
        item.attempts = (Number(item.attempts) || 0) + 1;
        item.lastTriedAt = nowTs;
        item.error = truncateUtf8_(delErr, 160);
        remaining.push(item);
        result.errors.push(String(item.customerId || "tanpa-id") + ": " + item.error);
      }
    }

    var finalRemainingCount = remaining.length;
    if (queue.length > 0 || corruptChunks.length > 0 || loaded.hasRawIndex || loaded.legacyPresent) {
      var writeRes = writePhotoCleanupChunks_(props, remaining, {
        preserveKeys: preserveKeys,
        preserveIndex: preserveIndex,
        preserveLegacy: preserveLegacy,
        extraOldKeys: loaded.orphanRecoveredKeys
      });
      if (!writeRes.ok) {
        result.errors.push("Gagal memperbarui antrean foto (" + writeRes.reason + "): " + writeRes.error);
        finalRemainingCount = queue.length;
      }
    }

    // Overflow & karantina TIDAK pernah dihapus otomatis saat antrean normal kosong
    var currentQuarantine = readPhotoCleanupQuarantine_(props);
    var currentOverflow = readPhotoCleanupOverflow_(props);
    result.remainingCount = finalRemainingCount;
    result.quarantinedCount = currentQuarantine.length;
    result.overflowInfo = currentOverflow;
    result.overflowCount = currentOverflow ? (Number(currentOverflow.count) || 0) : 0;
    return result;
  } catch (eProcPhotoQ) {
    result.errors.push(String((eProcPhotoQ && eProcPhotoQ.message) || eProcPhotoQ));
    console.error("Gagal memproses antrean pembersihan foto Drive: " + eProcPhotoQ);
    return result;
  }
}

function requeuePhotoCleanupOverflow_(maxItems) {
  var limit = Math.max(1, Math.min(50, Math.floor(Number(maxItems) || 20)));
  var out = {
    requeuedCount: 0,
    skippedNonRetryable: 0,
    failedCount: 0,
    remainingOverflowCount: 0,
    truncatedCount: 0,
    errors: []
  };
  try {
    var props = PropertiesService.getScriptProperties();
    var ov = readPhotoCleanupOverflow_(props);
    if (!ov) return out;
    if (ov.reason === "CORRUPT_OVERFLOW_JSON" || ov.reason === "INVALID_OVERFLOW_SHAPE") {
      out.remainingOverflowCount = Number(ov.count) || 1;
      out.errors.push("Data overflow rusak (" + ov.reason + "); tidak dapat di-requeue otomatis.");
      return out;
    }
    var refs = isArraySafe_(ov.refs) ? ov.refs : [];
    var truncated = Number(ov.truncatedCount) || 0;
    var keptRefs = [];
    for (var i = 0; i < refs.length; i++) {
      var refObj = refs[i];
      var refStr = (refObj && typeof refObj === "object") ? String(refObj.fotoRef || "").trim() : "";
      var isCorruptDeadLetter = refObj && (refObj.sourceKey || refObj.rawPreview);
      if (!refStr || isCorruptDeadLetter) {
        keptRefs.push(refObj);
        out.skippedNonRetryable++;
        continue;
      }
      if (out.requeuedCount >= limit) {
        keptRefs.push(refObj);
        continue;
      }
      var enqLoaded = readPhotoCleanupQueueWithErrors_(props);
      var enqOk = false;
      var enqErrMsg = "";
      if (!enqLoaded.indexOk) {
        enqErrMsg = "Index antrean foto rusak.";
      } else {
        var dupFound = false;
        for (var diq = 0; diq < enqLoaded.items.length; diq++) {
          if (enqLoaded.items[diq] && String(enqLoaded.items[diq].fotoRef || "").trim() === refStr) {
            dupFound = true;
            break;
          }
        }
        if (dupFound) {
          enqOk = true;
        } else {
          var pKeys = [];
          var pLeg = false;
          if (enqLoaded.corruptEntries && enqLoaded.corruptEntries.length) {
            for (var pce = 0; pce < enqLoaded.corruptEntries.length; pce++) {
              var pcKey = String(enqLoaded.corruptEntries[pce].sourceKey || "");
              if (pcKey === AIR_PHOTO_CLEANUP_QUEUE_KEY) pLeg = true;
              else if (pcKey && pcKey !== AIR_PHOTO_CLEANUP_INDEX_KEY && pcKey !== AIR_PHOTO_CLEANUP_INDEX_KEY + "_ELEMENT") pKeys.push(pcKey);
            }
          }
          var rqEntry = {
            fotoRef: truncateUtf8_(refStr, 220),
            customerId: truncateUtf8_(refObj.customerId || "", 60),
            source: truncateUtf8_(refObj.source || "overflowRequeue", 40),
            error: truncateUtf8_(refObj.error || "Requeue dari overflow", 160),
            attempts: 0,
            ts: String(refObj.ts || Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss"))
          };
          var rqWrite = writePhotoCleanupChunks_(props, enqLoaded.items.concat([rqEntry]), {
            preserveKeys: pKeys,
            preserveLegacy: pLeg
          });
          if (rqWrite.ok) {
            enqOk = true;
          } else {
            enqErrMsg = rqWrite.error || rqWrite.reason;
          }
        }
      }
      if (enqOk) {
        out.requeuedCount++;
      } else {
        keptRefs.push(refObj);
        out.failedCount++;
        out.errors.push("Gagal requeue: " + refStr + (enqErrMsg ? " (" + enqErrMsg + ")" : ""));
      }
    }
    var prevCount = Number(ov.count) || (refs.length + truncated);
    var nextCount = Math.max(keptRefs.length + truncated, prevCount - out.requeuedCount);
    if (nextCount <= 0 && keptRefs.length === 0 && truncated === 0) {
      props.deleteProperty(AIR_PHOTO_CLEANUP_OVERFLOW_KEY);
      out.remainingOverflowCount = 0;
    } else if (out.requeuedCount > 0) {
      var lastKept = keptRefs.length > 0 ? keptRefs[keptRefs.length - 1] : null;
      var updatedOv = {
        count: nextCount,
        truncatedCount: truncated,
        reason: ov.reason || "OVERFLOW",
        lastFotoRef: lastKept ? String(lastKept.fotoRef || "") : "",
        lastCustomerId: lastKept ? String(lastKept.customerId || "") : "",
        lastSource: lastKept ? String(lastKept.source || "") : "",
        lastError: lastKept ? String(lastKept.error || "") : "",
        lastTs: ov.lastTs || Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss"),
        refs: keptRefs
      };
      props.setProperty(AIR_PHOTO_CLEANUP_OVERFLOW_KEY, JSON.stringify(updatedOv));
      out.remainingOverflowCount = nextCount;
    } else {
      out.remainingOverflowCount = prevCount;
    }
    out.truncatedCount = truncated;
    return out;
  } catch (eRequeueOv) {
    out.errors.push(String((eRequeueOv && eRequeueOv.message) || eRequeueOv));
    return out;
  }
}

function requeueOverflowFotoGagalHapus() {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, retryable: true, message: "Server sedang sibuk. Coba lagi sesaat." };
    }
    var res = requeuePhotoCleanupOverflow_(30);
    var parts = [
      "Di-requeue: " + res.requeuedCount,
      "gagal: " + res.failedCount,
      "dilewati (non-retryable): " + res.skippedNonRetryable,
      "sisa overflow: " + res.remainingOverflowCount
    ];
    if (res.truncatedCount > 0) {
      parts.push("terpangkas sebelumnya: " + res.truncatedCount);
    }
    return {
      success: res.errors.length === 0 && res.failedCount === 0,
      requeuedCount: res.requeuedCount,
      failedCount: res.failedCount,
      skippedNonRetryable: res.skippedNonRetryable,
      remainingOverflowCount: res.remainingOverflowCount,
      truncatedCount: res.truncatedCount,
      errors: res.errors,
      message: parts.join(", ") + "."
    };
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRelReqOv) {}
    }
  }
}

function dialogRequeueOverflowFotoGagalHapus() {
  var ui = SpreadsheetApp.getUi();
  var res = requeueOverflowFotoGagalHapus();
  ui.alert(
    res.remainingOverflowCount === 0 ? "✅ Overflow Foto Kosong" : "ℹ️ Hasil Requeue Overflow Foto",
    res.message + (res.errors && res.errors.length ? "\n\nCatatan error:\n- " + res.errors.slice(0, 5).join("\n- ") : ""),
    ui.ButtonSet.OK
  );
}

function prosesAntreanFotoGagalHapus() {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, retryable: true, message: "Server sedang sibuk. Coba lagi sesaat." };
    }
    var summary = processFailedPhotoCleanupQueue_(30);
    var msgParts = [
      "Diproses: " + summary.processed,
      "berhasil dihapus: " + summary.deletedCount,
      "tersisa: " + summary.remainingCount
    ];
    if (summary.corruptChunkCount > 0) {
      msgParts.push("chunk/index bermasalah: " + summary.corruptChunkCount);
    }
    if (summary.unsecuredCorruptCount > 0) {
      msgParts.push("gagal diamankan (dipertahankan): " + summary.unsecuredCorruptCount);
    }
    if (summary.quarantinedCount > 0) {
      msgParts.push("dikarantina: " + summary.quarantinedCount);
    }
    if (summary.overflowCount > 0) {
      msgParts.push("overflow perlu ditinjau: " + summary.overflowCount);
    }
    var allClean = summary.errors.length === 0 &&
      summary.corruptChunkCount === 0 &&
      summary.unsecuredCorruptCount === 0 &&
      summary.quarantinedCount === 0 &&
      summary.overflowCount === 0;
    return {
      success: allClean,
      partialSuccess: !allClean && summary.deletedCount > 0,
      processed: summary.processed,
      deletedCount: summary.deletedCount,
      remainingCount: summary.remainingCount,
      corruptChunkCount: summary.corruptChunkCount,
      unsecuredCorruptCount: summary.unsecuredCorruptCount,
      quarantinedCount: summary.quarantinedCount,
      overflowCount: summary.overflowCount,
      overflowInfo: summary.overflowInfo,
      errors: summary.errors,
      message: msgParts.join(", ") + "."
    };
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRelPQ) {}
    }
  }
}

function dialogProsesAntreanFotoGagalHapus() {
  var ui = SpreadsheetApp.getUi();
  var res = prosesAntreanFotoGagalHapus();
  var extraLines = [];
  if (res.errors && res.errors.length) {
    extraLines.push("Catatan error:\n- " + res.errors.slice(0, 5).join("\n- "));
  }
  if (res.overflowCount > 0 && res.overflowInfo) {
    var ovLines = [
      "Ringkasan overflow: total " + res.overflowCount +
      (Number(res.overflowInfo.truncatedCount) > 0 ? ", terpangkas " + res.overflowInfo.truncatedCount : "") +
      " (" + String(res.overflowInfo.reason || "OVERFLOW") + ")"
    ];
    if (isArraySafe_(res.overflowInfo.refs) && res.overflowInfo.refs.length > 0) {
      var sampleRefs = res.overflowInfo.refs.slice(-5);
      for (var sr = 0; sr < sampleRefs.length; sr++) {
        var rItem = sampleRefs[sr] || {};
        var label = rItem.fotoRef || rItem.sourceKey || "(tanpa ref)";
        ovLines.push("- " + label + (rItem.error ? " [" + rItem.error + "]" : ""));
      }
    } else if (res.overflowInfo.lastFotoRef) {
      ovLines.push("- Terakhir: " + String(res.overflowInfo.lastFotoRef));
    }
    extraLines.push(ovLines.join("\n"));
  }
  var isClean = res.remainingCount === 0 &&
    !(res.corruptChunkCount > 0) &&
    !(res.unsecuredCorruptCount > 0) &&
    !(res.quarantinedCount > 0) &&
    !(res.overflowCount > 0) &&
    (!res.errors || res.errors.length === 0);
  ui.alert(
    isClean ? "✅ Antrean Foto Bersih" : "ℹ️ Hasil Retry Foto Drive",
    res.message + (extraLines.length ? "\n\n" + extraLines.join("\n\n") : ""),
    ui.ButtonSet.OK
  );
}

function appendAuditRow_(sheet, entry, tsOverride) {
  var e = entry || {};
  var ts = tsOverride || Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var row = [
    ts,
    safeAuditValue_(e.requestId || ""),
    safeAuditValue_(e.username || "system"),
    safeAuditValue_(e.role || ""),
    safeAuditValue_(e.aksi || ""),
    safeAuditValue_(e.entityType || ""),
    safeAuditValue_(e.entityId || ""),
    safeAuditValue_(e.sebelum),
    safeAuditValue_(e.sesudah),
    safeAuditValue_(e.alasan || ""),
    safeAuditValue_(e.meta)
  ];
  sheet.appendRow(row);
  // AUDIT-RETRY-03: kegagalan pemformatan pasca-append tidak boleh memicu throw / retry duplikat
  try {
    sheet.getRange(sheet.getLastRow(), 1).setNumberFormat("@").setValue(ts);
  } catch (eFmtAuditTs) {
    console.warn("Format teks timestamp AUDIT_LOG gagal (baris sudah tersimpan): " + eFmtAuditTs);
  }
}

function readPendingAuditChunkKeys_(props) {
  return readChunkKeysWithStatus_(props, AIR_AUDIT_RETRY_INDEX_KEY).keys;
}

function readPendingAuditLogsWithErrors_(props) {
  var targetProps = props || PropertiesService.getScriptProperties();
  var items = [];
  var corruptEntries = [];
  var indexStatus = readChunkKeysWithStatus_(targetProps, AIR_AUDIT_RETRY_INDEX_KEY);
  var chunkKeys = indexStatus.keys.slice();
  var orphanRecoveredKeys = [];
  var seenKeys = {};
  for (var sk = 0; sk < chunkKeys.length; sk++) seenKeys[chunkKeys[sk]] = true;

  if (indexStatus.corruptEntries && indexStatus.corruptEntries.length) {
    for (var ic = 0; ic < indexStatus.corruptEntries.length; ic++) {
      corruptEntries.push(indexStatus.corruptEntries[ic]);
    }
  }

  if (!indexStatus.ok) {
    var allKeys = getScriptPropKeysSafe_(targetProps);
    for (var ak = 0; ak < allKeys.length; ak++) {
      var candKey = String(allKeys[ak] || "");
      if (candKey.indexOf(AIR_AUDIT_RETRY_CHUNK_PREFIX) === 0 && !seenKeys[candKey]) {
        seenKeys[candKey] = true;
        chunkKeys.push(candKey);
        orphanRecoveredKeys.push(candKey);
      }
    }
  }

  for (var ck = 0; ck < chunkKeys.length; ck++) {
    var key = chunkKeys[ck];
    var rawChunk = targetProps.getProperty(key);
    if (rawChunk === null || rawChunk === undefined || rawChunk === "") {
      corruptEntries.push({
        sourceKey: String(key),
        reason: "MISSING_CHUNK_KEY",
        rawPreview: "Key terdaftar di index audit tetapi tidak ditemukan di ScriptProperties."
      });
      continue;
    }
    try {
      var parsedChunk = JSON.parse(rawChunk);
      if (isArraySafe_(parsedChunk)) {
        for (var ci = 0; ci < parsedChunk.length; ci++) {
          if (parsedChunk[ci]) items.push(parsedChunk[ci]);
        }
      } else {
        corruptEntries.push({
          sourceKey: String(key),
          reason: "INVALID_CHUNK_SHAPE",
          rawPreview: truncateUtf8_(rawChunk, 300)
        });
      }
    } catch (eParseC) {
      corruptEntries.push({
        sourceKey: String(key),
        reason: "CORRUPT_CHUNK_JSON",
        rawPreview: truncateUtf8_(rawChunk, 300)
      });
    }
  }

  // Kompatibilitas mundur dengan kunci tunggal legacy jika masih ada
  var legacyRaw = targetProps.getProperty(AIR_AUDIT_RETRY_QUEUE_KEY);
  var legacyPresent = legacyRaw !== null && legacyRaw !== undefined && legacyRaw !== "";
  if (legacyPresent) {
    try {
      var legacyArr = JSON.parse(legacyRaw);
      if (isArraySafe_(legacyArr)) {
        for (var li = 0; li < legacyArr.length; li++) {
          if (legacyArr[li]) items.push(legacyArr[li]);
        }
      } else {
        corruptEntries.push({
          sourceKey: AIR_AUDIT_RETRY_QUEUE_KEY,
          reason: "INVALID_LEGACY_SHAPE",
          rawPreview: truncateUtf8_(legacyRaw, 300)
        });
      }
    } catch (eParseLeg) {
      corruptEntries.push({
        sourceKey: AIR_AUDIT_RETRY_QUEUE_KEY,
        reason: "CORRUPT_LEGACY_JSON",
        rawPreview: truncateUtf8_(legacyRaw, 300)
      });
    }
  }

  return {
    items: items,
    corruptEntries: corruptEntries,
    indexOk: indexStatus.ok,
    hasRawIndex: indexStatus.hasRawIndex,
    legacyPresent: legacyPresent,
    orphanRecoveredKeys: orphanRecoveredKeys
  };
}

function readPendingAuditLogs_(props) {
  return readPendingAuditLogsWithErrors_(props).items;
}

function recordAuditQueueOverflow_(props, reason, entry, errMsg) {
  try {
    var prevCount = 0;
    var prevTruncated = 0;
    var prevCorruptRefs = [];
    var rawOv = props.getProperty(AIR_AUDIT_RETRY_OVERFLOW_KEY);
    if (rawOv) {
      try {
        var parsedOv = JSON.parse(rawOv);
        prevCount = Number(parsedOv && parsedOv.count) || 0;
        prevTruncated = Number(parsedOv && parsedOv.truncatedCount) || 0;
        if (parsedOv && isArraySafe_(parsedOv.corruptRefs)) {
          prevCorruptRefs = parsedOv.corruptRefs.slice();
        }
      } catch (eOv) {
        prevCount = 1;
        prevCorruptRefs.push({ sourceKey: AIR_AUDIT_RETRY_OVERFLOW_KEY, reason: "CORRUPT_OVERFLOW_JSON", rawPreview: truncateUtf8_(rawOv, 220) });
      }
    }
    var payload = {
      count: prevCount + 1,
      truncatedCount: prevTruncated,
      reason: String(reason || "UNKNOWN"),
      lastRequestId: truncateUtf8_((entry && entry.requestId) || "", 80),
      lastAksi: truncateUtf8_((entry && entry.aksi) || "", 60),
      lastError: truncateUtf8_(errMsg || "", 160),
      lastTs: Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss"),
      corruptRefs: prevCorruptRefs
    };
    if (entry && (entry.sourceKey || entry.rawPreview)) {
      payload.corruptRefs.push({
        sourceKey: truncateUtf8_(entry.sourceKey || "", 100),
        reason: String(reason || "CORRUPT"),
        rawPreview: truncateUtf8_(entry.rawPreview || "", 300)
      });
    }
    while (payload.corruptRefs.length > 0 && utf8ByteLen_(JSON.stringify(payload)) > AIR_AUDIT_RETRY_CHUNK_MAX_BYTES) {
      payload.corruptRefs.shift();
      payload.truncatedCount++;
    }
    props.setProperty(AIR_AUDIT_RETRY_OVERFLOW_KEY, JSON.stringify(payload));
    return true;
  } catch (eSaveOv) {
    console.error("Gagal mencatat overflow AUDIT_LOG: " + eSaveOv);
    return false;
  }
}

function compactAuditEntryForQueue_(entry, ts) {
  var e = entry || {};
  return {
    ts: ts || Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss"),
    requestId: String(e.requestId || "").slice(0, 120),
    username: String(e.username || "system").slice(0, 80),
    role: String(e.role || "").slice(0, 40),
    aksi: String(e.aksi || "").slice(0, 80),
    entityType: String(e.entityType || "").slice(0, 60),
    entityId: String(e.entityId || "").slice(0, 120),
    sebelum: safeAuditValue_(e.sebelum).slice(0, 350),
    sesudah: safeAuditValue_(e.sesudah).slice(0, 350),
    alasan: String(e.alasan || "").slice(0, 250),
    meta: safeAuditValue_(e.meta).slice(0, 350)
  };
}

function writePendingAuditChunks_(props, items, options) {
  var opts = options || {};
  var preserveKeys = isArraySafe_(opts.preserveKeys) ? opts.preserveKeys : [];
  var preserveSet = {};
  var cleanPreserveKeys = [];
  for (var pk = 0; pk < preserveKeys.length; pk++) {
    var pkStr = String(preserveKeys[pk] || "").trim();
    if (pkStr && !preserveSet[pkStr]) {
      preserveSet[pkStr] = true;
      cleanPreserveKeys.push(pkStr);
    }
  }
  var preserveIndex = opts.preserveIndex === true;
  var preserveLegacy = opts.preserveLegacy === true;
  var oldKeys = readPendingAuditChunkKeys_(props);
  if (isArraySafe_(opts.extraOldKeys)) {
    for (var ek = 0; ek < opts.extraOldKeys.length; ek++) {
      var extraK = String(opts.extraOldKeys[ek] || "").trim();
      if (extraK && oldKeys.indexOf(extraK) === -1) oldKeys.push(extraK);
    }
  }
  if (preserveIndex) {
    return { ok: false, reason: "INDEX_PRESERVED", error: "Index antrean audit rusak belum diamankan; penulisan ulang dibatalkan." };
  }
  if (!items || !items.length) {
    for (var okIdx = 0; okIdx < oldKeys.length; okIdx++) {
      if (preserveSet[oldKeys[okIdx]]) continue;
      try { props.deleteProperty(oldKeys[okIdx]); } catch (eDelOk) {}
    }
    if (cleanPreserveKeys.length > 0) {
      props.setProperty(AIR_AUDIT_RETRY_INDEX_KEY, JSON.stringify(cleanPreserveKeys));
    } else {
      try { props.deleteProperty(AIR_AUDIT_RETRY_INDEX_KEY); } catch (eDelIdx) {}
    }
    if (!preserveLegacy) {
      try { props.deleteProperty(AIR_AUDIT_RETRY_QUEUE_KEY); } catch (eDelLeg) {}
    }
    return { ok: true, chunkCount: 0, preservedCount: cleanPreserveKeys.length };
  }

  var chunks = [];
  var current = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item) continue;
    var candidate = current.concat([item]);
    if (current.length > 0 && utf8ByteLen_(JSON.stringify(candidate)) > AIR_AUDIT_RETRY_CHUNK_MAX_BYTES) {
      chunks.push(current);
      if (chunks.length >= AIR_AUDIT_RETRY_MAX_CHUNKS) {
        return { ok: false, reason: "QUEUE_FULL", error: "Antrean retry AUDIT_LOG penuh (" + AIR_AUDIT_RETRY_MAX_CHUNKS + " chunk)." };
      }
      current = [item];
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    if (chunks.length >= AIR_AUDIT_RETRY_MAX_CHUNKS) {
      return { ok: false, reason: "QUEUE_FULL", error: "Antrean retry AUDIT_LOG penuh (" + AIR_AUDIT_RETRY_MAX_CHUNKS + " chunk)." };
    }
    chunks.push(current);
  }

  var genTag = Date.now().toString(36) + "_" + Math.floor(Math.random() * 10000);
  var newKeys = [];
  try {
    for (var c = 0; c < chunks.length; c++) {
      var key = AIR_AUDIT_RETRY_CHUNK_PREFIX + genTag + "_" + (c + 1);
      var serialized = JSON.stringify(chunks[c]);
      if (utf8ByteLen_(serialized) > AIR_AUDIT_RETRY_CHUNK_MAX_BYTES) {
        throw new Error("Ukuran chunk audit melebihi batas aman ScriptProperties.");
      }
      props.setProperty(key, serialized);
      newKeys.push(key);
    }
    var finalIdxStr = JSON.stringify(newKeys.concat(cleanPreserveKeys));
    if (utf8ByteLen_(finalIdxStr) > AIR_AUDIT_RETRY_CHUNK_MAX_BYTES) {
      throw new Error("Ukuran index antrean audit melebihi batas aman ScriptProperties.");
    }
    props.setProperty(AIR_AUDIT_RETRY_INDEX_KEY, finalIdxStr);
  } catch (eWriteGen) {
    // Copy-on-write rollback: hapus chunk baru yang sempat tertulis agar index lama tetap utuh
    for (var rIdx = 0; rIdx < newKeys.length; rIdx++) {
      try { props.deleteProperty(newKeys[rIdx]); } catch (eDelNew) {}
    }
    return {
      ok: false,
      reason: "STORAGE_ERROR",
      error: String((eWriteGen && eWriteGen.message) || eWriteGen)
    };
  }

  for (var d = 0; d < oldKeys.length; d++) {
    if (newKeys.indexOf(oldKeys[d]) === -1 && !preserveSet[oldKeys[d]]) {
      try { props.deleteProperty(oldKeys[d]); } catch (eDelStaleC) {}
    }
  }
  if (!preserveLegacy) {
    try { props.deleteProperty(AIR_AUDIT_RETRY_QUEUE_KEY); } catch (eDelOldLeg) {}
  }
  return { ok: true, chunkCount: newKeys.length, preservedCount: cleanPreserveKeys.length };
}

function enqueueFailedAuditLog_(entry, ts) {
  var compact = compactAuditEntryForQueue_(entry, ts);
  try {
    var props = PropertiesService.getScriptProperties();
    var loaded = readPendingAuditLogsWithErrors_(props);
    if (!loaded.indexOk) {
      _lastAuditEnqueueError = "Index antrean retry AUDIT_LOG rusak; entri dialihkan ke overflow.";
      recordAuditQueueOverflow_(props, "INDEX_CORRUPT", compact, _lastAuditEnqueueError);
      console.error(_lastAuditEnqueueError);
      return false;
    }
    var existing = loaded.items;
    // Deduplikasi item yang memiliki requestId sama di antrean
    if (compact.requestId) {
      for (var di = 0; di < existing.length; di++) {
        if (existing[di] && String(existing[di].requestId || "").trim() === compact.requestId) {
          _lastAuditEnqueueError = "";
          return true;
        }
      }
    }
    var preserveKeys = [];
    var preserveLegacy = false;
    if (loaded.corruptEntries && loaded.corruptEntries.length) {
      for (var ce = 0; ce < loaded.corruptEntries.length; ce++) {
        var cKey = String(loaded.corruptEntries[ce].sourceKey || "");
        if (cKey === AIR_AUDIT_RETRY_QUEUE_KEY) {
          preserveLegacy = true;
        } else if (cKey && cKey !== AIR_AUDIT_RETRY_INDEX_KEY && cKey !== AIR_AUDIT_RETRY_INDEX_KEY + "_ELEMENT") {
          preserveKeys.push(cKey);
        }
      }
    }
    var saveRes = writePendingAuditChunks_(props, existing.concat([compact]), {
      preserveKeys: preserveKeys,
      preserveLegacy: preserveLegacy
    });
    if (!saveRes.ok) {
      _lastAuditEnqueueError = saveRes.error || saveRes.reason;
      recordAuditQueueOverflow_(props, saveRes.reason, compact, saveRes.error);
      console.error("Gagal menyimpan antrean retry AUDIT_LOG (" + saveRes.reason + "): " + saveRes.error);
      return false;
    }
    _lastAuditEnqueueError = "";
    return true;
  } catch (eSaveAuditQ) {
    var errMsg = String((eSaveAuditQ && eSaveAuditQ.message) || eSaveAuditQ);
    _lastAuditEnqueueError = "Gagal menyimpan antrean retry AUDIT_LOG: " + errMsg;
    try {
      recordAuditQueueOverflow_(PropertiesService.getScriptProperties(), "STORAGE_ERROR", compact, errMsg);
    } catch (eOvCatch) {}
    console.error("Gagal menyimpan antrean retry AUDIT_LOG: " + eSaveAuditQ);
    return false;
  }
}

function flushPendingAuditLogs_(sheet) {
  try {
    var props = PropertiesService.getScriptProperties();
    var loaded = readPendingAuditLogsWithErrors_(props);
    var queue = loaded.items;
    var corruptChunks = loaded.corruptEntries || [];
    var preserveKeys = [];
    var preserveIndex = false;
    var preserveLegacy = false;

    for (var ceIdx = 0; ceIdx < corruptChunks.length; ceIdx++) {
      var cErr = corruptChunks[ceIdx];
      var ovOk = recordAuditQueueOverflow_(props, cErr.reason || "CORRUPT_CHUNK_JSON", cErr, "Chunk/index audit bermasalah: " + cErr.sourceKey);
      if (!ovOk) {
        if (cErr.sourceKey === AIR_AUDIT_RETRY_INDEX_KEY || cErr.sourceKey === AIR_AUDIT_RETRY_INDEX_KEY + "_ELEMENT") {
          preserveIndex = true;
        } else if (cErr.sourceKey === AIR_AUDIT_RETRY_QUEUE_KEY) {
          preserveLegacy = true;
        } else if (cErr.sourceKey) {
          preserveKeys.push(cErr.sourceKey);
        }
      }
    }

    if (preserveIndex) {
      return 0;
    }

    if (!queue.length) {
      if (loaded.hasRawIndex || loaded.legacyPresent || corruptChunks.length > 0) {
        writePendingAuditChunks_(props, [], {
          preserveKeys: preserveKeys,
          preserveIndex: preserveIndex,
          preserveLegacy: preserveLegacy,
          extraOldKeys: loaded.orphanRecoveredKeys
        });
      }
      return 0;
    }

    // AUDIT-RETRY-03: deduplikasi berdasarkan requestId yang sudah ada di kolom B AUDIT_LOG
    var existingReqIds = {};
    try {
      var lastRow = sheet.getLastRow();
      if (lastRow >= 2) {
        var reqColVals = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
        for (var r = 0; r < reqColVals.length; r++) {
          var reqIdVal = String(reqColVals[r][0] || "").replace(/^'/, "").trim();
          if (reqIdVal) existingReqIds[reqIdVal] = true;
        }
      }
    } catch (eReadReqIds) {
      // Tetap lanjut dengan kewaspadaan; tidak menggagalkan flush
    }

    var flushed = 0;
    var remaining = [];
    for (var qi = 0; qi < queue.length; qi++) {
      var item = queue[qi];
      if (!item) continue;
      var itemReqId = String(item.requestId || "").replace(/^'/, "").trim();
      if (itemReqId && existingReqIds[itemReqId]) {
        // Sudah tercatat di sheet -> hapus dari antrean tanpa duplikasi
        continue;
      }
      if (remaining.length > 0) {
        remaining.push(item);
        continue;
      }
      try {
        appendAuditRow_(sheet, item, item.ts);
        if (itemReqId) existingReqIds[itemReqId] = true;
        flushed++;
      } catch (eFlushRow) {
        remaining.push(item);
      }
    }
    writePendingAuditChunks_(props, remaining, {
      preserveKeys: preserveKeys,
      preserveIndex: preserveIndex,
      preserveLegacy: preserveLegacy,
      extraOldKeys: loaded.orphanRecoveredKeys
    });
    return flushed;
  } catch (eFlushAuditQ) {
    console.error("Gagal memproses antrean retry AUDIT_LOG: " + eFlushAuditQ);
    return 0;
  }
}

function tulisAudit_(entry) {
  _lastAuditEnqueueError = "";
  var e = entry || {};
  var ts = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureAuditLogSheet_(ss);
    if (!sheet) {
      enqueueFailedAuditLog_(e, ts);
      return false;
    }
    flushPendingAuditLogs_(sheet);
    appendAuditRow_(sheet, e, ts);
    return true;
  } catch (errAudit) {
    console.error("Gagal menulis AUDIT_LOG: " + errAudit);
    enqueueFailedAuditLog_(e, ts);
    return false;
  }
}

function flushPendingAuditLogsScheduled() {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, retryable: true, flushed: 0, message: "Server sibuk; flush antrean audit ditunda." };
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureAuditLogSheet_(ss);
    if (!sheet) {
      return { success: false, retryable: true, flushed: 0, message: "Sheet AUDIT_LOG tidak tersedia." };
    }
    var flushed = flushPendingAuditLogs_(sheet);
    var props = PropertiesService.getScriptProperties();
    var remaining = 0;
    try {
      remaining = readPendingAuditLogsWithErrors_(props).items.length;
    } catch (eRem) {}
    return { success: true, flushed: flushed, remaining: remaining };
  } catch (eSchedAudit) {
    console.error("Gagal menjalankan flushPendingAuditLogsScheduled: " + eSchedAudit);
    return { success: false, retryable: true, flushed: 0, message: String(eSchedAudit) };
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRelAudit) {}
    }
  }
}
