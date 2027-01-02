/**
 * AIR Management System — AuditLog.gs
 * Pencatatan audit dan utilitas antrean bersama; perilaku fungsi dipertahankan.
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
