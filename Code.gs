/**
 * ====================================================================
 * 💧 AIR Management System - File: Code.gs
 * ====================================================================
 * Logika Backend Utama Google Sheets:
 * - Menu kustom di Spreadsheet '💧 AIR System'
 * - Pencatatan Meter Otomatis
 * - Revisi Catatan Meter (Mencegah Salah Input)
 * - Pembatalan Catatan Meter (Reset ke Meter Lalu)
 * - Pemrosesan Pembayaran / Cicilan Real-Time
 * - Revisi & Pembatalan Transaksi Pembayaran (Void Kas)
 * - Rekonsiliasi Kas Otomatis
 * - Tutup Periode Bulanan (Ganti Bulan Otomatis)
 * - Kompatibel penuh dengan Sheet USERS (Login & Hak Akses)
 * ====================================================================
 */

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu("💧 AIR System")
    .addItem("📊 Form Catat Meter Air", "dialogInputMeter")
    .addItem("✏️ Revisi Catatan Meter Pelanggan", "dialogRevisiMeter")
    .addItem("↩️ Batalkan Catatan Meter (Reset)", "dialogBatalCatatMeter")
    .addSeparator()
    .addItem("💳 Proses Pembayaran / Cicilan", "dialogPembayaran")
    .addItem("📝 Revisi / Batalkan Pembayaran", "dialogRevisiPembayaran")
    .addItem("⚖️ Rekonsiliasi Kas Otomatis", "dialogRekonsiliasiKas")
    .addSeparator()
    .addItem("🔄 Tutup Periode Bulanan (Ganti Bulan)", "konfirmasiTutupPeriode")
    .addItem("⚡ Sinkronkan Ulang Semua Data", "sinkronkanSemuaData")
    .addItem("📂 Rapikan Folder Drive (BANYU_DATA)", "rapikanFolderDriveBanyu")
    .addItem("🧹 Bersihkan Foto Arsip (>12 Bulan)", "dialogBersihkanFotoArsipLama")
    .addItem("🗑️ Proses Ulang Foto Gagal Hapus", "dialogProsesAntreanFotoGagalHapus")
    .addItem("♻️ Masukkan Ulang Foto Overflow", "dialogRequeueOverflowFotoGagalHapus")
    .addSeparator()
    .addItem("👥 Cek / Setup Sheet Pengguna (USERS)", "bukaAtauSetupSheetUsers")
    .addItem("🛠️ Setup / Format Ulang Sheet (Aman)", "setupSemuaSheet")
    .addSeparator()
    .addSubMenu(
      ui.createMenu("⚠️ Zona Berbahaya")
        .addItem("🧨 Reset Total Semua Data (Konfirmasi)", "resetTotalDenganKonfirmasi")
    )
    .addToUi();
}

var ALLOWED_PAYMENT_METHODS = ["Tunai", "Transfer"];
var MAX_OFFLINE_BACKDATE_DAYS = 7;
var MAX_METER_READING = 9999999;
var MAX_PHOTO_BYTES = 400 * 1024;
var MAX_PHOTO_BASE64_CHARS = 546140;
var DEFAULT_BATAS_LONJAKAN = 40;
var DRIVE_ROOT_FOLDER_NAME = "BANYU_DATA";
var FOTO_SUBFOLDER_NAME = "FOTO METER";
var BACKUP_SUBFOLDER_NAME = "BACKUP";
var LEGACY_FOTO_ROOT_FOLDER_NAME = "FOTO METER AIR";
var FOTO_ROOT_FOLDER_NAME = DRIVE_ROOT_FOLDER_NAME;
var BACKUP_CATEGORY_FOLDERS = {
  Harian: "Harian",
  "Tutup Periode": "Tutup Periode",
  Migrasi: "Migrasi",
  Manual: "Manual",
  Reset: "Reset"
};
var AUDIT_LOG_HEADERS = [
  "Timestamp", "RequestId", "Username", "Role", "Aksi",
  "EntityType", "EntityId", "Sebelum", "Sesudah", "Alasan", "Meta"
];

function getDefaultPeriodeJakarta_() {
  if (typeof getPeriodeSaatIniJakarta_ === "function") {
    return getPeriodeSaatIniJakarta_();
  }
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  var ym = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM").split("-");
  var idx = parseInt(ym[1], 10) - 1;
  return (bulanId[idx] || ym[1]) + " " + ym[0];
}

function normalisasiMetodeBayar_(metode) {
  var raw = String(metode || "").trim();
  if (!raw) return null;
  var lower = raw.toLowerCase();
  for (var i = 0; i < ALLOWED_PAYMENT_METHODS.length; i++) {
    if (ALLOWED_PAYMENT_METHODS[i].toLowerCase() === lower) {
      return ALLOWED_PAYMENT_METHODS[i];
    }
  }
  return null;
}

function validasiAlasanMin_(alasan, minLen, label) {
  var clean = String(alasan || "").trim();
  var required = Math.max(1, Number(minLen) || 5);
  if (clean.length < required) {
    return {
      ok: false,
      message: (label || "Alasan") + " wajib diisi minimal " + required + " karakter."
    };
  }
  return { ok: true, value: clean };
}

function ensureRiwayatExtendedHeaders_(sheetRiwayat) {
  if (!sheetRiwayat) return;
  if (sheetRiwayat.getMaxColumns() < 12) {
    sheetRiwayat.insertColumnsAfter(sheetRiwayat.getMaxColumns(), 12 - sheetRiwayat.getMaxColumns());
  }
  var extHeaders = ["SERVER_TS", "CLIENT_TS", "CATATAN", "KASIR_USERNAME"];
  var existing = sheetRiwayat.getRange(1, 9, 1, 4).getValues()[0];
  for (var i = 0; i < extHeaders.length; i++) {
    if (String(existing[i] || "").trim() === "") {
      sheetRiwayat.getRange(1, 9 + i)
        .setValue(extHeaders[i])
        .setFontWeight("bold")
        .setBackground("#475569")
        .setFontColor("#ffffff")
        .setHorizontalAlignment("center");
    }
  }
}

function cekPeriodeTransaksiTertutup_(ss, txTanggal, noTransaksi, allowClosedPeriod, alasan) {
  var sheetSetting = ss ? ss.getSheetByName("SETTING") : null;
  var activePeriod = sheetSetting ? formatPeriodeCode(sheetSetting.getRange("B3").getValue()) : "";
  var activeMonthKey = typeof periodToMonthKeySheet === "function" ? periodToMonthKeySheet(activePeriod) : "";
  var txMonthKey = typeof getTxMonthKeySheet === "function" ? getTxMonthKeySheet(txTanggal, noTransaksi) : "";
  if (activeMonthKey && txMonthKey && txMonthKey < activeMonthKey) {
    if (allowClosedPeriod !== true) {
      return {
        ok: false,
        message: "Transaksi berada pada periode tertutup (" + txMonthKey + "). Aktifkan izin perubahan periode tertutup dan sertakan alasan minimal 15 karakter."
      };
    }
    if (String(alasan || "").trim().length < 15) {
      return {
        ok: false,
        message: "Perubahan transaksi pada periode tertutup (" + txMonthKey + ") wajib menyertakan alasan minimal 15 karakter."
      };
    }
    return { ok: true, isClosedPeriod: true, txMonthKey: txMonthKey, activeMonthKey: activeMonthKey };
  }
  return { ok: true, isClosedPeriod: false, txMonthKey: txMonthKey, activeMonthKey: activeMonthKey };
}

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

function amanSel_(val) {
  if (val === null || val === undefined) return "";
  var s = String(val);
  if (/^[\t\r\n ]*[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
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

var AIR_AUDIT_RETRY_QUEUE_KEY = "AIR_AUDIT_RETRY_QUEUE";
var AIR_AUDIT_RETRY_INDEX_KEY = "AIR_AUDIT_RETRY_INDEX";
var AIR_AUDIT_RETRY_CHUNK_PREFIX = "AIR_AUDIT_RETRY_C_";
var AIR_AUDIT_RETRY_OVERFLOW_KEY = "AIR_AUDIT_RETRY_OVERFLOW";
var AIR_AUDIT_RETRY_CHUNK_MAX_BYTES = 7000;
var AIR_AUDIT_RETRY_MAX_CHUNKS = 20;
var AIR_PHOTO_CLEANUP_QUEUE_KEY = "AIR_PHOTO_CLEANUP_QUEUE";
var AIR_PHOTO_CLEANUP_INDEX_KEY = "AIR_PHOTO_CLEANUP_INDEX";
var AIR_PHOTO_CLEANUP_CHUNK_PREFIX = "AIR_PHOTO_CLEANUP_C_";
var AIR_PHOTO_CLEANUP_OVERFLOW_KEY = "AIR_PHOTO_CLEANUP_OVERFLOW";
var AIR_PHOTO_CLEANUP_QUARANTINE_KEY = "AIR_PHOTO_CLEANUP_QUARANTINE";
var AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES = 7000;
var AIR_PHOTO_CLEANUP_MAX_CHUNKS = 10;
var AIR_PHOTO_CLEANUP_QUARANTINE_MAX_BYTES = 7000;
var _lastAuditEnqueueError = "";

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

/**
 * AUDIT-002: Worker terjadwal aman-lock untuk menguras antrean retry AUDIT_LOG
 * walaupun tidak ada transaksi bisnis baru yang memanggil tulisAudit_().
 */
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

function bukaAtauSetupSheetUsers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ss.getSheetByName("USERS");
  if (!sheetUsers) {
    if (typeof setupSheetUsers === "function") {
      setupSheetUsers(ss);
      sheetUsers = ss.getSheetByName("USERS");
    } else {
      sheetUsers = ss.insertSheet("USERS");
      sheetUsers.getRange("A1:F1").setValues([["ID", "Username", "Password", "Role", "Nama Lengkap", "LAST_ACTIVE"]])
        .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
      sheetUsers.getRange("A2:F100").setNumberFormat("@");
    }
    SpreadsheetApp.getUi().alert("✅ Sheet USERS Berhasil Dibuat!", "Tambahkan akun pengguna dan password yang kuat sebelum menggunakan aplikasi.", SpreadsheetApp.getUi().ButtonSet.OK);
  }
  if (sheetUsers) {
    sheetUsers.getRange("F1").setValue("LAST_ACTIVE");
    sheetUsers.getRange("F2:F100").setNumberFormat("@");
    sheetUsers.setColumnWidth(6, 180);
    ss.setActiveSheet(sheetUsers);
  }
}

function setUserOffline(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return false;

  var sheetUsers = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("USERS");
  if (!sheetUsers) return false;

  var rows = sheetUsers.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || "").trim().toLowerCase() === cleanUsername) {
      sheetUsers.getRange(i + 1, 6).setNumberFormat("@").setValue("Offline");
      return true;
    }
  }
  return false;
}

function getTarifDefault() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  if (!sheetSetting) return 19000;
  var rawTarif = sheetSetting.getRange("B1").getValue();
  if (rawTarif === "" || rawTarif === null || rawTarif === undefined) return 19000;
  var numTarif = Number(rawTarif);
  return (isFinite(numTarif) && numTarif >= 0) ? numTarif : 19000;
}

function getBatasLonjakan_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = targetSs ? targetSs.getSheetByName("SETTING") : null;
  if (!sheetSetting) return DEFAULT_BATAS_LONJAKAN;
  var val = Number(sheetSetting.getRange("B8").getValue());
  return (isFinite(val) && val > 0) ? val : DEFAULT_BATAS_LONJAKAN;
}

function getNamaUsaha() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  if (!sheetSetting) return "Distribusi Air";
  return sheetSetting.getRange("B2").getValue() || "Distribusi Air";
}

function sinkronkanStatusPelanggan(ss, idPelanggan, statusTagihan, sisaTagihan, rowHints) {
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var normalizedId = String(idPelanggan || "").trim().toUpperCase();
  var hints = rowHints && typeof rowHints === "object" ? rowHints : {};
  var customerRow = -1;
  var tunggakan = sisaTagihan === undefined ? 0 : Math.max(0, Number(sisaTagihan) || 0);

  if (sheetPelanggan) {
    if (typeof hints.customerRow === "number") {
      if (hints.customerRow > 1) {
        customerRow = hints.customerRow;
        if (sisaTagihan === undefined) {
          tunggakan = Math.max(0, Number(sheetPelanggan.getRange(customerRow, 4).getValue()) || 0);
        } else {
          sheetPelanggan.getRange(customerRow, 4).setValue(tunggakan);
        }
      }
    } else {
      var dataPelanggan = sheetPelanggan.getDataRange().getValues();
      for (var i = 1; i < dataPelanggan.length; i++) {
        if (String(dataPelanggan[i][0]).trim().toUpperCase() === normalizedId) {
          customerRow = i + 1;
          tunggakan = sisaTagihan === undefined
            ? Math.max(0, Number(dataPelanggan[i][3]) || 0)
            : Math.max(0, Number(sisaTagihan) || 0);
          if (sisaTagihan !== undefined) sheetPelanggan.getRange(customerRow, 4).setValue(tunggakan);
          break;
        }
      }
    }
    if (customerRow !== -1) {
      var customerStatus = tunggakan > 0 || statusTagihan === "BELUM LUNAS" ? "BELUM LUNAS" : "LUNAS";
      sheetPelanggan.getRange(customerRow, 5).setValue(customerStatus);
    }
  }

  if (sheetInput) {
    if (typeof hints.inputRow === "number") {
      if (hints.inputRow > 1) {
        var hintedMeterSudahDiinput;
        if (typeof hints.meterSudahDiinput === "boolean") {
          hintedMeterSudahDiinput = hints.meterSudahDiinput;
        } else {
          var hintedMeterVal = sheetInput.getRange(hints.inputRow, 4).getValue();
          hintedMeterSudahDiinput = hintedMeterVal !== "" && hintedMeterVal !== null;
        }
        var hintedInputStatus = hintedMeterSudahDiinput
          ? (statusTagihan === "BELUM LUNAS" || tunggakan > 0 ? "BELUM LUNAS" : "LUNAS")
          : (tunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT");
        sheetInput.getRange(hints.inputRow, 10).setValue(hintedInputStatus);
      }
    } else {
      var dataInput = sheetInput.getDataRange().getValues();
      for (var j = 1; j < dataInput.length; j++) {
        if (String(dataInput[j][0]).trim().toUpperCase() === normalizedId) {
          var meterSudahDiinput = dataInput[j][3] !== "" && dataInput[j][3] !== null;
          var inputStatus = meterSudahDiinput
            ? (statusTagihan === "BELUM LUNAS" || tunggakan > 0 ? "BELUM LUNAS" : "LUNAS")
            : (tunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT");
          sheetInput.getRange(j + 1, 10).setValue(inputStatus);
          break;
        }
      }
    }
  }
}

/**
 * Terima waktu perangkat (clientTs) HANYA jika permintaan berasal dari antrean
 * offline (offlineQueued === true) dan selisihnya wajar: maksimal
 * MAX_OFFLINE_BACKDATE_DAYS (7 hari) ke belakang dan <= 5 menit ke depan.
 * Selain itu selalu gunakan jam server (Asia/Jakarta).
 */
function tanggalDariKlien(clientTs, offlineQueued) {
  var now = new Date();
  if (offlineQueued === true && clientTs) {
    var t = new Date(clientTs);
    if (!isNaN(t.getTime())) {
      var diff = now.getTime() - t.getTime();
      var maxBackMs = MAX_OFFLINE_BACKDATE_DAYS * 24 * 60 * 60 * 1000;
      if (diff >= -5 * 60 * 1000 && diff <= maxBackMs) {
        now = t;
      }
    }
  }
  return Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
}

/** Cari baris & saldo pelanggan di DATA PELANGGAN. Return null jika tidak ada. */
function cariPelangganSaldo(ss, idPelanggan) {
  var sheet = ss.getSheetByName("DATA PELANGGAN");
  if (!sheet) return null;
  var target = String(idPelanggan || "").trim().toUpperCase();
  var rows = sheet.getDataRange().getValues();
  var match = null;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toUpperCase() === target) {
      if (match) {
        throw new Error("Ditemukan ID pelanggan duplikat '" + idPelanggan + "' di DATA PELANGGAN. Perbaiki duplikasi terlebih dahulu.");
      }
      match = {
        row: i + 1,
        nama: rows[i][1],
        saldo: Math.max(0, Number(rows[i][3]) || 0)
      };
    }
  }
  return match;
}

function deteksiMimeFotoBytes_(bytes) {
  if (!bytes || bytes.length < 12) return null;
  var b = function(i) { return bytes[i] & 0xFF; };
  // JPEG: FF D8 FF
  if (b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47 &&
    b(4) === 0x0D && b(5) === 0x0A && b(6) === 0x1A && b(7) === 0x0A
  ) {
    return { mimeType: "image/png", ext: "png" };
  }
  // WEBP: RIFF....WEBP
  if (
    b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 &&
    b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

function validasiFotoBase64_(fotoDataUrl) {
  if (!fotoDataUrl || typeof fotoDataUrl !== "string") {
    return { ok: false, message: "Data foto tidak valid." };
  }
  var trimmed = fotoDataUrl.trim();
  var commaIdx = trimmed.indexOf(",");
  if (commaIdx === -1) {
    return { ok: false, message: "Format data URL foto tidak valid." };
  }
  var meta = trimmed.slice(0, commaIdx);
  if (!/^data:image\/(?:png|jpeg|jpg|webp);base64$/i.test(meta)) {
    return { ok: false, message: "Format foto tidak didukung. Gunakan hanya JPEG, PNG, atau WebP." };
  }
  var rawB64 = trimmed.slice(commaIdx + 1);
  if (!rawB64 || rawB64.length > 546140) {
    return { ok: false, message: "Ukuran foto melebihi batas maksimal 400 KB." };
  }
  var cleanB64 = rawB64.replace(/\s+/g, "");
  if (!cleanB64 || cleanB64.length > MAX_PHOTO_BASE64_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(cleanB64)) {
    return { ok: false, message: "Data base64 foto tidak valid atau terlalu besar (maksimal 400 KB)." };
  }
  var bytes;
  try {
    bytes = Utilities.base64Decode(cleanB64);
  } catch (errDecode) {
    return { ok: false, message: "Gagal membaca data foto." };
  }
  if (!bytes || bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
    return { ok: false, message: "Ukuran foto melebihi batas maksimal 400 KB." };
  }
  var detected = deteksiMimeFotoBytes_(bytes);
  if (!detected) {
    return { ok: false, message: "Isi file bukan gambar JPEG, PNG, atau WebP yang valid." };
  }
  return { ok: true, bytes: bytes, mimeType: detected.mimeType, ext: detected.ext };
}

function sanitizeDriveCacheKey_(raw) {
  return String(raw || "DEFAULT").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 60);
}

function getOrCreateDriveFolderCached_(parentFolder, folderName, propKey) {
  var cache = null;
  var props = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {}

  var cachedId = "";
  if (cache && propKey) {
    try { cachedId = String(cache.get(propKey) || "").trim(); } catch (eCG) {}
  }
  if (!cachedId && props && propKey) {
    try { cachedId = String(props.getProperty(propKey) || "").trim(); } catch (ePG) {}
  }

  if (cachedId) {
    try {
      var byId = DriveApp.getFolderById ? DriveApp.getFolderById(cachedId) : null;
      if (byId && (!byId.isTrashed || !byId.isTrashed())) {
        if (cache && propKey) {
          try { cache.put(propKey, cachedId, 21600); } catch (eCP) {}
        }
        return byId;
      }
    } catch (eById) {}
  }

  var container = parentFolder || DriveApp;
  var iter = container.getFoldersByName(folderName);
  var folder = null;
  while (iter && iter.hasNext && iter.hasNext()) {
    var candidate = iter.next();
    if (!candidate.isTrashed || !candidate.isTrashed()) {
      folder = candidate;
      break;
    }
  }
  if (!folder) {
    folder = container.createFolder(folderName);
  }

  var newId = folder && folder.getId ? String(folder.getId() || "").trim() : "";
  if (newId && propKey) {
    if (cache) {
      try { cache.put(propKey, newId, 21600); } catch (eCP2) {}
    }
    if (props) {
      try { props.setProperty(propKey, newId); } catch (ePP2) {}
    }
  }
  return folder;
}

function getBanyuRootFolder_() {
  return getOrCreateDriveFolderCached_(null, DRIVE_ROOT_FOLDER_NAME, "BANYU_DRV_ROOT");
}

function getBanyuPhotoFolder_(periodeText) {
  var root = getBanyuRootFolder_();
  var fotoRoot = getOrCreateDriveFolderCached_(root, FOTO_SUBFOLDER_NAME, "BANYU_DRV_FOTO_ROOT");
  var periodName = formatPeriodeCode(periodeText) || "Umum";
  var periodKey = "BANYU_DRV_FOTO_" + sanitizeDriveCacheKey_(periodName);
  return getOrCreateDriveFolderCached_(fotoRoot, periodName, periodKey);
}

function getBanyuBackupFolder_(category) {
  var safeCat = BACKUP_CATEGORY_FOLDERS[category] || "Manual";
  var root = getBanyuRootFolder_();
  var backupRoot = getOrCreateDriveFolderCached_(root, BACKUP_SUBFOLDER_NAME, "BANYU_DRV_BACKUP_ROOT");
  var catKey = "BANYU_DRV_BACKUP_" + sanitizeDriveCacheKey_(safeCat);
  return getOrCreateDriveFolderCached_(backupRoot, safeCat, catKey);
}

function buatBackupSpreadsheet_(ss, backupName, category) {
  var sourceFile = DriveApp.getFileById(ss.getId());
  var targetFolder = null;
  try {
    targetFolder = getBanyuBackupFolder_(category);
  } catch (errFolder) {
    console.error("Peringatan folder backup Drive (" + category + "): " + errFolder);
  }
  if (targetFolder) {
    try {
      return sourceFile.makeCopy(backupName, targetFolder);
    } catch (errCopyDest) {
      console.error("Gagal menyalin backup langsung ke folder tujuan (" + category + "), mencoba salin lalu pindah: " + errCopyDest);
      var fallbackCopy = sourceFile.makeCopy(backupName);
      if (fallbackCopy && fallbackCopy.moveTo) {
        try {
          fallbackCopy.moveTo(targetFolder);
        } catch (errMove) {
          console.error("Peringatan: backup '" + backupName + "' berhasil dibuat tetapi gagal dipindahkan ke folder '" + category + "': " + errMove);
        }
        try {
          if (fallbackCopy.getParents && targetFolder.getId) {
            var expectedFolderId = targetFolder.getId();
            var parentsIter = fallbackCopy.getParents();
            var inTarget = false;
            while (parentsIter && parentsIter.hasNext && parentsIter.hasNext()) {
              var parent = parentsIter.next();
              if (parent && parent.getId && parent.getId() === expectedFolderId) {
                inTarget = true;
                break;
              }
            }
            if (!inTarget) {
              console.error("Peringatan: backup '" + backupName + "' tidak berada di folder tujuan '" + category + "'.");
            }
          }
        } catch (errVerifyParent) {}
      }
      return fallbackCopy;
    }
  }
  return sourceFile.makeCopy(backupName);
}

function simpanLinkFotoMeterDeferred_(idPelanggan, targetRowHint, expectedMeterKini, fotoUrl, saveMeterCacheKey, expectedPeriodeOpt, expectedActionIdOpt) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
  if (!sheetInput) return { ok: false, reason: "NO_SHEET" };

  // PHOTO-001: pastikan periode aktif belum berubah sejak pencatatan meter (mis. akibat rollover saat upload foto).
  if (expectedPeriodeOpt !== undefined && expectedPeriodeOpt !== null && String(expectedPeriodeOpt).trim() !== "") {
    var sheetSetting = ss.getSheetByName("SETTING");
    var curPeriodeRaw = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
    var expectedKey = typeof periodToMonthKeySheet === "function"
      ? periodToMonthKeySheet(formatPeriodeCode(expectedPeriodeOpt))
      : String(expectedPeriodeOpt).trim().toLowerCase();
    var currentKey = typeof periodToMonthKeySheet === "function"
      ? periodToMonthKeySheet(formatPeriodeCode(curPeriodeRaw))
      : String(curPeriodeRaw).trim().toLowerCase();
    if (expectedKey && currentKey && expectedKey !== currentKey) {
      return { ok: false, reason: "PERIOD_CHANGED" };
    }
  }

  // PHOTO-001: bila cache saveMeter mencatat ID aksi berbeda untuk kunci yang sama, tolak penempelan foto.
  var expectedActClean = String(expectedActionIdOpt || "").trim();
  if (saveMeterCacheKey && expectedActClean) {
    try {
      var cacheCheck = CacheService.getScriptCache();
      var rawCheck = cacheCheck.get(saveMeterCacheKey);
      if (rawCheck) {
        var parsedCheck = JSON.parse(rawCheck);
        if (parsedCheck && parsedCheck.actionId && String(parsedCheck.actionId).trim() !== expectedActClean) {
          return { ok: false, reason: "ACTION_CHANGED" };
        }
      }
    } catch (eChkCache) {}
  }

  var targetUpper = String(idPelanggan || "").trim().toUpperCase();
  var matchedRow = -1;
  var lastRow = sheetInput.getLastRow();
  if (targetRowHint >= 2 && targetRowHint <= lastRow) {
    var hintId = String(sheetInput.getRange(targetRowHint, 1).getValue() || "").trim().toUpperCase();
    if (hintId === targetUpper) {
      matchedRow = targetRowHint;
    }
  }
  if (matchedRow === -1 && lastRow >= 2) {
    var idCol = sheetInput.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < idCol.length; i++) {
      if (String(idCol[i][0] || "").trim().toUpperCase() === targetUpper) {
        matchedRow = i + 2;
        break;
      }
    }
  }
  if (matchedRow === -1) return { ok: false, reason: "ROW_MISSING" };

  var curMeterRaw = sheetInput.getRange(matchedRow, 4).getValue();
  if (curMeterRaw === "" || curMeterRaw === null || Number(curMeterRaw) !== Number(expectedMeterKini)) {
    return { ok: false, reason: "METER_CHANGED" };
  }

  if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
    sheetInput.getRange(1, 11).setValue("LINK FOTO")
      .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
  }
  sheetInput.getRange(matchedRow, 11).setValue(fotoUrl);
  SpreadsheetApp.flush();

  if (saveMeterCacheKey) {
    try {
      var cache = CacheService.getScriptCache();
      var rawCached = cache.get(saveMeterCacheKey);
      if (rawCached) {
        var parsed = JSON.parse(rawCached);
        parsed.fotoUrl = fotoUrl;
        cache.put(saveMeterCacheKey, JSON.stringify(parsed), 21600);
      }
    } catch (eUpdCache) {}
  }
  return { ok: true, row: matchedRow };
}

function rapikanFolderDriveBanyu() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var movedBackups = 0;
  var movedPhotos = 0;
  var seenFileIds = {};

  var moveBackupFile = function(file) {
    if (!file || !file.moveTo) return;
    var fid = file.getId ? file.getId() : "";
    if (fid && seenFileIds[fid]) return;
    if (fid) seenFileIds[fid] = true;
    if (ss && ss.getId && fid === ss.getId()) return;

    var fname = String(file.getName() || "");
    var category = "";
    if (/^BACKUP_HARIAN_AMS_/.test(fname)) category = "Harian";
    else if (/^BACKUP_TUTUP_PERIODE_/.test(fname)) category = "Tutup Periode";
    else if (/^BACKUP_MIGRASI_V2_/.test(fname)) category = "Migrasi";
    else if (/^BACKUP_AIR_RESET_/.test(fname)) category = "Reset";
    else if (/^BACKUP_AIR_/.test(fname)) category = "Manual";
    if (!category) return;

    var targetFolder = getBanyuBackupFolder_(category);
    if (!targetFolder) return;
    file.moveTo(targetFolder);
    movedBackups++;
  };

  try {
    if (ss && ss.getId) {
      var parents = DriveApp.getFileById(ss.getId()).getParents();
      while (parents && parents.hasNext && parents.hasNext()) {
        var parentFolder = parents.next();
        var filesIter = parentFolder.getFiles();
        while (filesIter && filesIter.hasNext && filesIter.hasNext()) {
          moveBackupFile(filesIter.next());
        }
      }
    }
  } catch (errMoveBackups) {
    console.error("Peringatan rapikan backup Drive: " + errMoveBackups);
  }

  try {
    var legacyIter = DriveApp.getFoldersByName(LEGACY_FOTO_ROOT_FOLDER_NAME);
    while (legacyIter && legacyIter.hasNext && legacyIter.hasNext()) {
      var legacyRoot = legacyIter.next();
      if (legacyRoot.isTrashed && legacyRoot.isTrashed()) continue;
      var periodIter = legacyRoot.getFolders ? legacyRoot.getFolders() : null;
      while (periodIter && periodIter.hasNext && periodIter.hasNext()) {
        var oldPeriodFolder = periodIter.next();
        var periodName = String(oldPeriodFolder.getName() || "").trim() || "Umum";
        var newPeriodFolder = getBanyuPhotoFolder_(periodName);
        var pFiles = oldPeriodFolder.getFiles ? oldPeriodFolder.getFiles() : null;
        while (pFiles && pFiles.hasNext && pFiles.hasNext()) {
          var pf = pFiles.next();
          if (pf.moveTo) {
            pf.moveTo(newPeriodFolder);
            movedPhotos++;
          }
        }
        try {
          if (oldPeriodFolder.getFiles && !oldPeriodFolder.getFiles().hasNext() && oldPeriodFolder.setTrashed) {
            oldPeriodFolder.setTrashed(true);
          }
        } catch (errTrashOldPeriod) {}
      }
      var looseFiles = legacyRoot.getFiles ? legacyRoot.getFiles() : null;
      if (looseFiles && looseFiles.hasNext && looseFiles.hasNext()) {
        var generalFolder = getBanyuPhotoFolder_("Umum");
        while (looseFiles.hasNext()) {
          var lf = looseFiles.next();
          if (lf.moveTo) {
            lf.moveTo(generalFolder);
            movedPhotos++;
          }
        }
      }
      try {
        var emptyFolders = !legacyRoot.getFolders || !legacyRoot.getFolders().hasNext();
        var emptyFiles = !legacyRoot.getFiles || !legacyRoot.getFiles().hasNext();
        if (emptyFolders && emptyFiles && legacyRoot.setTrashed) {
          legacyRoot.setTrashed(true);
        }
      } catch (errTrashLegacy) {}
    }
  } catch (errMovePhotos) {
    console.error("Peringatan rapikan foto Drive: " + errMovePhotos);
  }

  var summary = "Struktur folder " + DRIVE_ROOT_FOLDER_NAME + " siap. Dipindahkan: " + movedBackups + " file backup, " + movedPhotos + " file foto.";
  try {
    SpreadsheetApp.getUi().alert("📂 Drive Berhasil Dirapikan", summary, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (errUi) {}
  return { success: true, movedBackups: movedBackups, movedPhotos: movedPhotos, message: summary };
}

function simpanFotoMeterKeDrive(idPelanggan, namaPelanggan, periodeText, fotoDataUrl, preValidated) {
  if (!preValidated && (!fotoDataUrl || String(fotoDataUrl).indexOf("data:image/") !== 0)) return "";
  try {
    var checked = preValidated && preValidated.ok ? preValidated : validasiFotoBase64_(String(fotoDataUrl || ""));
    if (!checked.ok) {
      console.error("Validasi foto meter ditolak (" + idPelanggan + "): " + checked.message);
      return "";
    }

    var targetFolder = getBanyuPhotoFolder_(periodeText);

    var safeId = String(idPelanggan || "PLG").trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 30);
    var safeNama = String(namaPelanggan || "Pelanggan").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 30);
    var stamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    var fileName = safeId + "_" + safeNama + "_" + stamp + "." + checked.ext;

    var blob = Utilities.newBlob(checked.bytes, checked.mimeType, fileName);
    var file = targetFolder.createFile(blob);
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (errShare) {
      console.error("Gagal mengamankan izin PRIVATE foto meter (" + idPelanggan + "), file dibatalkan: " + errShare.toString());
      try {
        file.setTrashed(true);
      } catch (errTrashFail) {
        console.error("Gagal membuang foto meter yang gagal diamankan (" + idPelanggan + "): " + errTrashFail.toString());
      }
      return "";
    }
    return "https://drive.google.com/file/d/" + file.getId() + "/view";
  } catch (errDrive) {
    console.error("Gagal upload foto meter ke Drive (" + idPelanggan + "): " + errDrive.toString());
    return "";
  }
}

function hapusFotoMeterDrive_(fotoUrlOrId) {
  if (!fotoUrlOrId) return { ok: false, fileId: "", error: "Referensi foto kosong." };
  var fileId = "";
  try {
    fileId = typeof extractDriveFileIdGas_ === "function"
      ? extractDriveFileIdGas_(fotoUrlOrId)
      : "";
    if (!fileId) {
      return { ok: false, fileId: "", error: "ID file Google Drive tidak valid." };
    }
    DriveApp.getFileById(fileId).setTrashed(true);
    try {
      var photoCache = CacheService.getScriptCache();
      photoCache.remove("AIR_PHOTO_AUTH_" + fileId);
      photoCache.remove("AIR_PHOTO_AUTH_ADMIN_" + fileId);
    } catch (ePhotoCacheDel) {
      console.error("Gagal membersihkan cache otorisasi foto (" + fileId + "): " + ePhotoCacheDel);
    }
    return { ok: true, fileId: fileId, error: "" };
  } catch (e) {
    console.error("Gagal menghapus foto Drive (" + (fileId || String(fotoUrlOrId)) + "): " + e);
    return { ok: false, fileId: fileId, error: String((e && e.message) || e) };
  }
}

function pastikanKalkulasiBarisMeter_(sheetInput, row, expectedPemakaian, expectedBiayaAir, expectedTotalTagihan) {
  var vals = sheetInput.getRange(row, 5, 1, 5).getValues()[0];
  var checks = [
    { col: 5, val: vals[0], expected: expectedPemakaian },
    { col: 7, val: vals[2], expected: expectedBiayaAir },
    { col: 9, val: vals[4], expected: expectedTotalTagihan }
  ];
  for (var i = 0; i < checks.length; i++) {
    var c = checks[i];
    var raw = c.val;
    var isMissing = raw === "" || raw === null || raw === undefined;
    var num = isMissing ? NaN : Number(raw);
    if (isMissing || !isFinite(num) || Math.abs(num - c.expected) > 1e-6) {
      sheetInput.getRange(row, c.col).setValue(c.expected);
    }
  }
}

function catatMeterPelanggan(idPelanggan, meterKini, petugas, fotoMeter, konfirmasiLonjakan, actionId, opts) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss.getSheetByName("INPUT METER");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");

  if (!sheetInput || !sheetPelanggan) {
    throw new Error("Sheet INPUT METER atau DATA PELANGGAN belum dibuat! Jalankan Setup.gs terlebih dahulu.");
  }

  meterKini = Number(meterKini);
  if (!isFinite(meterKini) || meterKini < 0 || meterKini > MAX_METER_READING) {
    return { success: false, status: "error", message: "Angka meter kini tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
  }

  var target = String(idPelanggan).trim().toUpperCase();
  var requestKey = String(actionId || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  var saveMeterCacheKey = requestKey ? ("AIR_SAVEMETER_" + requestKey) : "";
  var saveMeterCache = null;
  if (saveMeterCacheKey) {
    try {
      saveMeterCache = CacheService.getScriptCache();
      var rawCachedSave = saveMeterCache ? saveMeterCache.get(saveMeterCacheKey) : null;
      if (rawCachedSave) {
        var cachedSave = JSON.parse(rawCachedSave);
        if (cachedSave && cachedSave.id === target && Number(cachedSave.meterKini) === meterKini) {
          return {
            success: true,
            alreadyProcessed: true,
            id: idPelanggan,
            nama: cachedSave.nama || "",
            meterLalu: Number(cachedSave.meterLalu) || 0,
            meterKini: meterKini,
            pemakaian: Number(cachedSave.pemakaian) || 0,
            tarif: cachedSave.tarif,
            biayaAir: cachedSave.biayaAir,
            tunggakanLalu: cachedSave.tunggakanLalu,
            totalTagihan: cachedSave.totalTagihan,
            fotoUrl: cachedSave.fotoUrl || "",
            pesan: "Meter " + (cachedSave.nama || idPelanggan) + " sudah tercatat sebelumnya."
          };
        }
      }
    } catch (eSaveCacheGet) {}
  }

  var dataInput = sheetInput.getDataRange().getValues();
  var targetRow = -1;
  var meterLalu = 0;
  var meterTercatat = "";
  var nama = "";

  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === target) {
      targetRow = i + 1;
      nama = dataInput[i][1];
      meterLalu = Number(dataInput[i][2]) || 0;
      meterTercatat = dataInput[i][3];
      break;
    }
  }

  if (targetRow === -1) {
    return { success: false, status: "error", message: "ID Pelanggan '" + idPelanggan + "' tidak ditemukan di sheet INPUT METER!" };
  }

  // H1: jangan timpa meter yang sudah tercatat
  var sudahInput = meterTercatat !== "" && meterTercatat !== null;
  if (sudahInput) {
    if (Number(meterTercatat) === meterKini) {
      var existingPemakaian = Math.max(0, meterKini - meterLalu);
      var pendingTagihanKey = "AIR_MTR_PEND_" + target;
      var recoveredBilling = false;
      var propsMtr = null;
      var rawPendMtr = null;
      try {
        propsMtr = PropertiesService.getScriptProperties();
        rawPendMtr = propsMtr ? propsMtr.getProperty(pendingTagihanKey) : null;
      } catch (ePropReadMtr) {
        rawPendMtr = null;
      }
      if (rawPendMtr) {
        try {
          var pendObj = null;
          if (String(rawPendMtr).trim().charAt(0) === "{") {
            pendObj = JSON.parse(rawPendMtr);
          }
          if (pendObj && pendObj.meterKini !== undefined && Number(pendObj.meterKini) !== meterKini) {
            // Penanda milik bacaan meter berbeda; jangan timpa.
          } else {
            var rowValsRec = sheetInput.getRange(targetRow, 1, 1, 9).getValues()[0];
            var pelRec = cariPelangganSaldo(ss, idPelanggan);
            if (!pelRec) {
              return {
                success: false,
                status: "error",
                retryable: true,
                message: "Gagal memulihkan tagihan meter " + nama + ": data pelanggan sementara tidak terbaca."
              };
            }
            var hasPendTarif = pendObj && pendObj.tarif !== undefined && pendObj.tarif !== null && typeof pendObj.tarif !== "boolean" && String(pendObj.tarif).trim() !== "";
            var pendTarifNum = hasPendTarif ? Number(pendObj.tarif) : NaN;
            var rawRowTarif = rowValsRec[5];
            var hasRowTarif = rawRowTarif !== undefined && rawRowTarif !== null && typeof rawRowTarif !== "boolean" && String(rawRowTarif).trim() !== "";
            var rowTarifNum = hasRowTarif ? Number(rawRowTarif) : NaN;
            var recTarif = (isFinite(pendTarifNum) && pendTarifNum >= 0)
              ? pendTarifNum
              : ((isFinite(rowTarifNum) && rowTarifNum >= 0) ? rowTarifNum : getTarifDefault());
            var recTunggakanRaw = rowValsRec[7];
            var recTunggakanLalu = (pendObj && isFinite(Number(pendObj.tunggakanLalu)))
              ? Math.max(0, Number(pendObj.tunggakanLalu))
              : ((recTunggakanRaw !== "" && recTunggakanRaw !== null && isFinite(Number(recTunggakanRaw)))
                ? Math.max(0, Number(recTunggakanRaw))
                : Math.max(0, Number(pelRec.saldo) || 0));
            var recBiayaAir = (pendObj && isFinite(Number(pendObj.biayaAir)))
              ? Math.round(Number(pendObj.biayaAir))
              : Math.round(existingPemakaian * recTarif);
            var recTotalTagihan = (pendObj && isFinite(Number(pendObj.totalTagihan)))
              ? Math.round(Number(pendObj.totalTagihan))
              : Math.round(recBiayaAir + recTunggakanLalu);
            sheetInput.getRange(targetRow, 6).setValue(recTarif);
            sheetInput.getRange(targetRow, 8).setValue(recTunggakanLalu);
            SpreadsheetApp.flush();
            pastikanKalkulasiBarisMeter_(sheetInput, targetRow, existingPemakaian, recBiayaAir, recTotalTagihan);
            sinkronkanStatusPelanggan(
              ss,
              idPelanggan,
              recTotalTagihan > 0 ? "BELUM LUNAS" : "LUNAS",
              recTotalTagihan,
              { customerRow: pelRec.row, inputRow: targetRow, meterSudahDiinput: true }
            );
            SpreadsheetApp.flush();
            if (propsMtr) propsMtr.deleteProperty(pendingTagihanKey);
            recoveredBilling = true;
          }
        } catch (eRecMtr) {
          return {
            success: false,
            status: "error",
            retryable: true,
            message: "Gagal memulihkan tagihan meter " + nama + ". Silakan coba ulang sinkronisasi."
          };
        }
      }
      if (saveMeterCache && saveMeterCacheKey) {
        try {
          saveMeterCache.put(
            saveMeterCacheKey,
            JSON.stringify({
              id: target,
              meterKini: meterKini,
              nama: nama,
              meterLalu: meterLalu,
              pemakaian: existingPemakaian
            }),
            21600
          );
        } catch (eSaveCacheSeed) {}
      }
      return {
        success: true,
        alreadyProcessed: true,
        recoveredBilling: recoveredBilling,
        id: idPelanggan,
        nama: nama,
        meterLalu: meterLalu,
        meterKini: meterKini,
        pemakaian: existingPemakaian,
        pesan: recoveredBilling
          ? "Meter " + nama + " sudah tercatat dan tagihan yang sempat tertunda berhasil dipulihkan."
          : "Meter " + nama + " sudah tercatat sebelumnya."
      };
    }
    return {
      success: false,
      status: "error",
      message: "Meter " + nama + " sudah tercatat (" + meterTercatat + "). Minta Admin merevisi."
    };
  }

  if (meterKini < meterLalu) {
    return {
      success: false,
      status: "error",
      message: "Meter Kini (" + meterKini + ") lebih kecil dari Meter Lalu (" + meterLalu + ")! Periksa kembali angka meter."
    };
  }

  // Validasi lonjakan pemakaian SEBELUM menulis ke sheet
  var pemakaian = Math.max(0, meterKini - meterLalu);
  var batasLonjakan = getBatasLonjakan_(ss);
  if (pemakaian > batasLonjakan && konfirmasiLonjakan !== true) {
    return {
      success: false,
      status: "error",
      code: "LONJAKAN",
      pemakaian: pemakaian,
      batasLonjakan: batasLonjakan,
      message: "Pemakaian " + pemakaian + " m³ melebihi batas wajar (" + batasLonjakan + " m³). Konfirmasi ulang sebelum menyimpan."
    };
  }

  // Validasi foto SEBELUM menulis ke sheet
  var validatedPhoto = null;
  if (fotoMeter && String(fotoMeter).indexOf("data:image/") === 0) {
    validatedPhoto = validasiFotoBase64_(String(fotoMeter));
    if (!validatedPhoto.ok) {
      return { success: false, status: "error", message: validatedPhoto.message };
    }
  }

  // H2: tunggakan lalu = saldo saat ini di DATA PELANGGAN (sumber kebenaran)
  var pel = cariPelangganSaldo(ss, idPelanggan);
  if (!pel) {
    return { success: false, status: "error", message: "Pelanggan '" + idPelanggan + "' tidak ditemukan di DATA PELANGGAN!" };
  }
  var tunggakanLalu = pel.saldo;

  // Bekukan nilai angka tarif di kolom F agar perubahan tarif tengah bulan tidak mengubah tagihan ini
  var tarif = getTarifDefault();
  var biayaAir = Math.round(pemakaian * tarif);
  var totalTagihan = Math.round(biayaAir + tunggakanLalu);

  var pendingTagihanWriteKey = "AIR_MTR_PEND_" + target;
  var propsWriteMtr = null;
  try {
    propsWriteMtr = PropertiesService.getScriptProperties();
    if (propsWriteMtr) {
      propsWriteMtr.setProperty(pendingTagihanWriteKey, JSON.stringify({
        meterKini: meterKini,
        tarif: tarif,
        tunggakanLalu: tunggakanLalu,
        biayaAir: biayaAir,
        totalTagihan: totalTagihan
      }));
    }
  } catch (ePropSet) {
    console.error("Gagal menyimpan penanda pemulihan meter (" + pendingTagihanWriteKey + "): " + ePropSet);
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RECOVERY_MARKER_FAILED",
      message: "Server gagal menyiapkan pengaman pemulihan pencatatan meter. Coba lagi sesaat."
    };
  }

  sheetInput.getRange(targetRow, 4).setValue(meterKini);
  sheetInput.getRange(targetRow, 6).setValue(tarif);
  sheetInput.getRange(targetRow, 8).setValue(tunggakanLalu);
  SpreadsheetApp.flush();
  pastikanKalkulasiBarisMeter_(sheetInput, targetRow, pemakaian, biayaAir, totalTagihan);

  sinkronkanStatusPelanggan(
    ss,
    idPelanggan,
    totalTagihan > 0 ? "BELUM LUNAS" : "LUNAS",
    totalTagihan,
    { customerRow: pel.row, inputRow: targetRow, meterSudahDiinput: true }
  );
  if (propsWriteMtr) {
    try {
      propsWriteMtr.deleteProperty(pendingTagihanWriteKey);
    } catch (ePropDel) {
      console.error("Gagal menghapus penanda pemulihan meter (" + pendingTagihanWriteKey + "): " + ePropDel);
    }
  }

  var sheetSetting = ss.getSheetByName("SETTING");
  var periodeAktif = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
  var fotoUrl = "";
  var photoWarning = "";
  var deferPhotoUpload = Boolean(opts && opts.deferPhotoUpload === true);
  var pendingPhotoUpload = null;
  if (validatedPhoto && validatedPhoto.ok) {
    if (deferPhotoUpload) {
      pendingPhotoUpload = {
        validatedPhoto: validatedPhoto,
        idPelanggan: idPelanggan,
        nama: nama,
        periodeAktif: periodeAktif,
        targetRow: targetRow,
        meterKini: meterKini,
        saveMeterCacheKey: saveMeterCacheKey,
        actionId: requestKey
      };
    } else {
      fotoUrl = simpanFotoMeterKeDrive(idPelanggan, nama, periodeAktif, "", validatedPhoto);
      if (fotoUrl) {
        try {
          if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
            sheetInput.getRange(1, 11).setValue("LINK FOTO")
              .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
          }
          sheetInput.getRange(targetRow, 11).setValue(fotoUrl);
        } catch (errPhotoWrite) {
          hapusFotoMeterDrive_(fotoUrl);
          throw errPhotoWrite;
        }
      } else {
        photoWarning = "Data meter tersimpan, tetapi foto gagal diunggah ke Google Drive. Silakan coba unggah ulang lewat menu Revisi Meter.";
      }
    }
  }

  SpreadsheetApp.flush();

  var result = {
    success: true,
    id: idPelanggan,
    nama: nama,
    meterLalu: meterLalu,
    meterKini: meterKini,
    pemakaian: pemakaian,
    tarif: tarif,
    biayaAir: biayaAir,
    tunggakanLalu: tunggakanLalu,
    totalTagihan: totalTagihan,
    fotoUrl: fotoUrl,
    pesan: "Catatan meter " + nama + " (" + idPelanggan + ") berhasil disimpan! Pemakaian: " + pemakaian + " m³.",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterLalu: meterLalu, meterKini: null, tunggakanLalu: tunggakanLalu },
      sesudah: { meterLalu: meterLalu, meterKini: meterKini, pemakaian: pemakaian, tarif: tarif, totalTagihan: totalTagihan },
      alasan: "",
      meta: {
        petugas: petugas || "",
        hasPhoto: Boolean(fotoUrl),
        periode: formatPeriodeCode(periodeAktif),
        konfirmasiLonjakan: konfirmasiLonjakan === true
      }
    }
  };
  if (photoWarning) result.photoWarning = photoWarning;
  if (pendingPhotoUpload) result._pendingPhotoUpload = pendingPhotoUpload;
  if (saveMeterCache && saveMeterCacheKey) {
    try {
      saveMeterCache.put(
        saveMeterCacheKey,
        JSON.stringify({
          id: target,
          meterKini: meterKini,
          nama: nama,
          meterLalu: meterLalu,
          pemakaian: pemakaian,
          tarif: tarif,
          biayaAir: biayaAir,
          tunggakanLalu: tunggakanLalu,
          totalTagihan: totalTagihan,
          fotoUrl: fotoUrl
        }),
        21600
      );
    } catch (eSaveCachePut) {}
  }
  return result;
}

function revisiMeterPelanggan(idPelanggan, meterKiniBaru, alasan, petugas, meterLaluBaru, actionId, fotoMeter, konfirmasiLonjakan, opts) {
  var alasanCheck = validasiAlasanMin_(alasan, 5, "Alasan revisi meter");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss.getSheetByName("INPUT METER");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetInput) throw new Error("Sheet INPUT METER tidak ditemukan!");
  if (opts && opts.periode) {
    var sheetSettingRev = ss.getSheetByName("SETTING");
    var activeRevPeriode = sheetSettingRev ? formatPeriodeCode(sheetSettingRev.getRange("B3").getValue()) : "";
    if (activeRevPeriode && formatPeriodeCode(opts.periode) !== activeRevPeriode) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Revisi meter berasal dari periode (" + formatPeriodeCode(opts.periode) + ") yang berbeda dengan periode aktif (" + activeRevPeriode + ")."
      };
    }
  }
  var requestKey = String(actionId || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  var revisionLogId = requestKey
    ? "REV-MTR-" + requestKey
    : "REV-MTR-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
  if (requestKey && sheetRiwayat) {
    var existingRevisionRows = sheetRiwayat.getDataRange().getValues();
    var targetCustCheckUpper = String(idPelanggan || "").trim().toUpperCase();
    for (var existingRevision = 1; existingRevision < existingRevisionRows.length; existingRevision++) {
      if (String(existingRevisionRows[existingRevision][0]).trim() === revisionLogId) {
        var existingRevCust = String(existingRevisionRows[existingRevision][2] || "").trim().toUpperCase();
        if (existingRevCust && targetCustCheckUpper && existingRevCust !== targetCustCheckUpper) {
          return {
            success: false,
            status: "error",
            code: "IDEMPOTENCY_CONFLICT",
            message: "actionId revisi meter sudah digunakan untuk pelanggan berbeda."
          };
        }
        return { success: true, alreadyProcessed: true, message: "Revisi meter sudah disimpan sebelumnya." };
      }
    }
  }

  meterKiniBaru = Number(meterKiniBaru);
  if (!isFinite(meterKiniBaru) || meterKiniBaru < 0 || meterKiniBaru > MAX_METER_READING) {
    return { success: false, status: "error", message: "Angka meter revisi tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
  }

  var targetUpper = String(idPelanggan || "").trim().toUpperCase();
  var dataInput = sheetInput.getDataRange().getValues();
  var row = -1;
  var meterLaluLama = 0;
  var meterLama = 0;
  var tarifSheetRaw = 0;
  var hasValidTarifSheet = false;
  var tunggakanLalu = 0;
  var totalLama = 0;
  var nama = "";

  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === targetUpper) {
      row = i + 1;
      nama = dataInput[i][1];
      meterLaluLama = Number(dataInput[i][2]) || 0;
      meterLama = (dataInput[i][3] !== "" && dataInput[i][3] !== null) ? (Number(dataInput[i][3]) || meterLaluLama) : meterLaluLama;
      var tarifRawCell = dataInput[i][5];
      if (tarifRawCell !== "" && tarifRawCell !== null && tarifRawCell !== undefined && isFinite(Number(tarifRawCell)) && Number(tarifRawCell) >= 0) {
        tarifSheetRaw = Number(tarifRawCell);
        hasValidTarifSheet = true;
      }
      tunggakanLalu = Math.max(0, Number(dataInput[i][7]) || 0);
      totalLama = Math.max(0, Number(dataInput[i][8]) || 0);
      break;
    }
  }

  if (row === -1) {
    return { success: false, status: "error", message: "Pelanggan " + idPelanggan + " tidak ditemukan!" };
  }

  // Validasi semua input & aturan bisnis SEBELUM mengubah sel mana pun
  var meterLalu = meterLaluLama;
  var hasNewMeterLalu = meterLaluBaru !== undefined && meterLaluBaru !== null && meterLaluBaru !== "";
  if (hasNewMeterLalu) {
    var parsedMeterLalu = Number(meterLaluBaru);
    if (!isFinite(parsedMeterLalu) || parsedMeterLalu < 0 || parsedMeterLalu > MAX_METER_READING) {
      return { success: false, status: "error", message: "Angka meter lalu revisi tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
    }
    if (!sheetPelanggan) throw new Error("Sheet DATA PELANGGAN tidak ditemukan!");
    meterLalu = parsedMeterLalu;
  }

  if (meterKiniBaru < meterLalu) {
    return {
      success: false,
      status: "error",
      message: "Meter Kini baru (" + meterKiniBaru + ") tidak boleh lebih kecil dari Meter Lalu (" + meterLalu + ")."
    };
  }

  var pemakaianBaru = Math.max(0, meterKiniBaru - meterLalu);
  var tarifAktif = hasValidTarifSheet ? tarifSheetRaw : getTarifDefault();
  if (opts && opts.expectedMeterKini !== undefined && opts.expectedMeterKini !== null && opts.expectedMeterKini !== "") {
    if (Number(meterLama) !== Number(opts.expectedMeterKini)) {
      return {
        success: false,
        status: "error",
        code: "STALE_METER",
        message: "Bacaan meter " + nama + " sudah berubah di server (saat ini " + meterLama + ", diharapkan " + opts.expectedMeterKini + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  var biayaAirBaru = Math.round(pemakaianBaru * tarifAktif);
  var totalTagihan = Math.round(biayaAirBaru + tunggakanLalu);

  // Cek pembayaran yang sudah masuk agar revisi tidak menghilangkan kredit bayar
  var customerRow = -1;
  var sisaLama = 0;
  if (sheetPelanggan) {
    var customerRows = sheetPelanggan.getDataRange().getValues();
    for (var cIdx = 1; cIdx < customerRows.length; cIdx++) {
      if (String(customerRows[cIdx][0]).trim().toUpperCase() === targetUpper) {
        customerRow = cIdx + 1;
        sisaLama = Math.max(0, Number(customerRows[cIdx][3]) || 0);
        break;
      }
    }
  }
  var expectedTotalLama = Math.round(Math.max(0, meterLama - meterLaluLama) * tarifAktif + tunggakanLalu);
  var totalLamaDrift = isFinite(expectedTotalLama) && expectedTotalLama > 0 && Math.abs(totalLama - expectedTotalLama) > 1;
  var effectiveTotalLama = (totalLama <= 0 && expectedTotalLama > 0) || totalLamaDrift ? expectedTotalLama : totalLama;
  var sudahDibayar = Math.max(0, effectiveTotalLama - sisaLama);
  if (sudahDibayar > totalTagihan) {
    return {
      success: false,
      status: "error",
      code: "OVERPAYMENT",
      message: "Revisi ditolak: pelanggan " + nama + " sudah membayar Rp " + sudahDibayar +
        ", melebihi total tagihan baru Rp " + totalTagihan + ". Batalkan atau revisi pembayaran terkait terlebih dahulu."
    };
  }

  var batasLonjakan = getBatasLonjakan_(ss);
  if (pemakaianBaru > batasLonjakan && konfirmasiLonjakan !== true) {
    return {
      success: false,
      status: "error",
      code: "LONJAKAN",
      pemakaian: pemakaianBaru,
      batasLonjakan: batasLonjakan,
      message: "Pemakaian baru " + pemakaianBaru + " m³ melebihi batas wajar (" + batasLonjakan + " m³). Konfirmasi ulang sebelum menyimpan revisi."
    };
  }

  var validatedPhoto = null;
  var isUploadingNewPhoto = Boolean(fotoMeter) && String(fotoMeter).indexOf("data:image/") === 0;
  if (isUploadingNewPhoto) {
    validatedPhoto = validasiFotoBase64_(String(fotoMeter));
    if (!validatedPhoto.ok) {
      return { success: false, status: "error", message: validatedPhoto.message };
    }
  }

  // F-01: Ambil snapshot value+formula seluruh sheet terdampak SEBELUM mutasi & tunda hapus foto lama
  var maxInputCols = sheetInput.getMaxColumns();
  var snapInputCols = maxInputCols >= 11 ? 11 : 10;
  var inputSnapshot = captureRangeValuesAndFormulasSafe_(sheetInput.getRange(row, 3, 1, snapInputCols - 2));
  var header11Snapshot = maxInputCols >= 11 ? captureCellValueAndFormulaSafe_(sheetInput.getRange(1, 11)) : null;
  var custSnapshot = (customerRow !== -1 && sheetPelanggan)
    ? captureRangeValuesAndFormulasSafe_(sheetPelanggan.getRange(customerRow, 3, 1, 3))
    : null;

  var sisaBaru = Math.max(0, totalTagihan - sudahDibayar);
  var fotoUrl = "";
  var photoWarning = "";
  var oldFotoToTrash = "";
  var custMutated = false;
  var inputMutated = false;
  var header11Mutated = false;
  var riwayatAppendedRow = -1;

  try {
    if (hasNewMeterLalu && customerRow !== -1) {
      custMutated = true;
      sheetPelanggan.getRange(customerRow, 3).setValue(meterLalu);
      var meterLaluCell = sheetInput.getRange(row, 3);
      var meterLaluFormula = meterLaluCell.getFormula ? meterLaluCell.getFormula() : "";
      if (!meterLaluFormula) {
        inputMutated = true;
        meterLaluCell.setValue(meterLalu);
      }
    }
    inputMutated = true;
    sheetInput.getRange(row, 4).setValue(meterKiniBaru);
    // Bekukan nilai angka tarif di kolom F agar tetap konsisten
    sheetInput.getRange(row, 6).setValue(tarifAktif);
    sheetInput.getRange(row, 8).setValue(tunggakanLalu);
    SpreadsheetApp.flush();
    pastikanKalkulasiBarisMeter_(sheetInput, row, pemakaianBaru, biayaAirBaru, totalTagihan);

    if (customerRow !== -1) custMutated = true;
    sinkronkanStatusPelanggan(
      ss,
      idPelanggan,
      sisaBaru > 0 ? "BELUM LUNAS" : "LUNAS",
      sisaBaru,
      { customerRow: customerRow, inputRow: row, meterSudahDiinput: true }
    );

    if (fotoMeter === "") {
      if (maxInputCols >= 11) {
        oldFotoToTrash = String(sheetInput.getRange(row, 11).getValue() || "");
        sheetInput.getRange(row, 11).setValue("");
      }
    } else if (isUploadingNewPhoto && validatedPhoto && validatedPhoto.ok) {
      var sheetSetting = ss.getSheetByName("SETTING");
      var periodeAktif = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
      fotoUrl = simpanFotoMeterKeDrive(idPelanggan, nama, periodeAktif, "", validatedPhoto);
      if (fotoUrl) {
        oldFotoToTrash = maxInputCols >= 11 ? String(sheetInput.getRange(row, 11).getValue() || "") : "";
        if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
          header11Mutated = true;
          sheetInput.getRange(1, 11).setValue("LINK FOTO")
            .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
        }
        sheetInput.getRange(row, 11).setValue(fotoUrl);
      } else {
        photoWarning = "Revisi meter tersimpan, tetapi foto gagal diunggah ke Google Drive. Silakan coba unggah ulang lewat menu Revisi Meter.";
      }
    }

    SpreadsheetApp.flush();

    if (sheetRiwayat) {
      ensureRiwayatExtendedHeaders_(sheetRiwayat);
      var revTanggal = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var revCatatan = "Revisi: " + meterLama + " -> " + meterKiniBaru + ". Alasan: " + cleanAlasan;
      sheetRiwayat.appendRow([
        amanSel_(revisionLogId),
        revTanggal,
        amanSel_(idPelanggan),
        amanSel_(nama),
        0,
        0,
        "REVISI METER",
        amanSel_(petugas || "Admin"),
        revTanggal,
        "",
        amanSel_(revCatatan),
        ""
      ]);
      riwayatAppendedRow = sheetRiwayat.getLastRow();
      sheetRiwayat.getRange(riwayatAppendedRow, 2).setNumberFormat("@").setValue(revTanggal);
      sheetRiwayat.getRange(riwayatAppendedRow, 9, 1, 2).setNumberFormat("@").setValues([[revTanggal, ""]]);
    }
    SpreadsheetApp.flush();
  } catch (errRevMeter) {
    var revMtrRbErrors = [];
    if (riwayatAppendedRow > 1 && sheetRiwayat) {
      try {
        sheetRiwayat.deleteRow(riwayatAppendedRow);
      } catch (eRbRevLog) {
        revMtrRbErrors.push("RIWAYAT PEMBAYARAN: " + eRbRevLog);
      }
    }
    if (fotoUrl) {
      try {
        hapusFotoMeterDrive_(fotoUrl);
      } catch (eRbNewFoto) {
        revMtrRbErrors.push("FOTO BARU DRIVE: " + eRbNewFoto);
      }
    }
    if (inputMutated) {
      try {
        sheetInput.getRange(row, 3, 1, snapInputCols - 2).setValues(inputSnapshot);
        if (header11Mutated && maxInputCols >= 11) {
          sheetInput.getRange(1, 11).setValue(header11Snapshot);
        }
      } catch (eRbInpMtr) {
        revMtrRbErrors.push("INPUT METER: " + eRbInpMtr);
      }
    }
    if (custMutated && custSnapshot && customerRow !== -1 && sheetPelanggan) {
      try {
        sheetPelanggan.getRange(customerRow, 3, 1, 3).setValues(custSnapshot);
      } catch (eRbCustMtr) {
        revMtrRbErrors.push("DATA PELANGGAN: " + eRbCustMtr);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushRbMtr) {}
    return {
      success: false,
      status: "error",
      code: "REVISE_METER_FAILED",
      rollbackSucceeded: revMtrRbErrors.length === 0,
      message: revMtrRbErrors.length === 0
        ? "Revisi meter gagal disimpan (" + errRevMeter + "). Seluruh perubahan dan foto lama telah dipulihkan."
        : "Revisi meter gagal (" + errRevMeter + ") dan pemulihan sebagian gagal (" + revMtrRbErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }

  // Hapus foto lama HANYA setelah seluruh perubahan sheet & RIWAYAT PEMBAYARAN berhasil tersimpan
  var revPhotoDeleteWarning = "";
  var revPhotoDeleteError = "";
  var revPhotoQueueFailed = false;
  if (oldFotoToTrash && oldFotoToTrash !== fotoUrl) {
    try {
      var revPhotoDelRes = hapusFotoMeterDrive_(oldFotoToTrash);
      if (!revPhotoDelRes || revPhotoDelRes.ok === false) {
        revPhotoDeleteError = (revPhotoDelRes && revPhotoDelRes.error) || "Gagal menghapus foto lama dari Drive.";
        var revQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          revQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoToTrash, String(idPelanggan).trim(), "reviseMeter", revPhotoDeleteError);
        }
        revPhotoQueueFailed = !revQueuedOk;
        revPhotoDeleteWarning = revQueuedOk
          ? "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eTrashOldRevFoto) {
      revPhotoDeleteError = String((eTrashOldRevFoto && eTrashOldRevFoto.message) || eTrashOldRevFoto);
      var revQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        revQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoToTrash, String(idPelanggan).trim(), "reviseMeter", revPhotoDeleteError);
      }
      revPhotoQueueFailed = !revQueuedOkCatch;
      revPhotoDeleteWarning = revQueuedOkCatch
        ? "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  var revAuditMeta = {
    petugas: petugas || "Admin",
    revisionLogId: revisionLogId,
    photoUpdated: Boolean(fotoUrl),
    photoRemoved: fotoMeter === "",
    konfirmasiLonjakan: konfirmasiLonjakan === true,
    totalLamaDrift: totalLamaDrift
  };
  if (revPhotoDeleteError) {
    revAuditMeta.photoDeleteFailed = true;
    revAuditMeta.photoDeleteError = revPhotoDeleteError;
    if (revPhotoQueueFailed) {
      revAuditMeta.photoQueueFailed = true;
    }
  }

  var revResult = {
    success: true,
    tarif: tarifAktif,
    fotoUrl: fotoUrl,
    message: "Meter " + nama + " berhasil direvisi dari " + meterLama + " ke " + meterKiniBaru + "!",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterLalu: meterLaluLama, meterKini: meterLama, totalTagihan: totalLama, sisaTagihan: sisaLama },
      sesudah: { meterLalu: meterLalu, meterKini: meterKiniBaru, tarif: tarifAktif, totalTagihan: totalTagihan, sisaTagihan: sisaBaru },
      alasan: cleanAlasan,
      meta: revAuditMeta
    }
  };
  if (photoWarning) revResult.photoWarning = photoWarning;
  if (revPhotoDeleteWarning) {
    revResult.photoDeleteWarning = revPhotoDeleteWarning;
    if (revPhotoQueueFailed) {
      revResult.photoQueueError = true;
    }
  }
  return revResult;
}

function batalCatatMeter(idPelanggan, alasan, opts) {
  var alasanCheck = validasiAlasanMin_(alasan, 5, "Alasan pembatalan catatan meter");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (opts && opts.periode) {
    var sheetSettingBatal = ss.getSheetByName("SETTING");
    var activeBatalPeriode = sheetSettingBatal ? formatPeriodeCode(sheetSettingBatal.getRange("B3").getValue()) : "";
    if (activeBatalPeriode && formatPeriodeCode(opts.periode) !== activeBatalPeriode) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Reset meter berasal dari periode (" + formatPeriodeCode(opts.periode) + ") yang berbeda dengan periode aktif (" + activeBatalPeriode + ")."
      };
    }
  }
  var resetRequestKey = (opts && opts.actionId)
    ? String(opts.actionId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 80)
    : "";
  var resetCacheKey = resetRequestKey ? ("AIR_RESET_" + resetRequestKey) : "";
  var resetLogId = resetRequestKey ? ("RST-MTR-" + resetRequestKey) : "";
  var resetCache = null;
  var resetTargetUpper = String(idPelanggan || "").trim().toUpperCase();
  var sheetRiwayatReset = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetRiwayatReset) {
    return {
      success: false,
      status: "error",
      code: "MISSING_RIWAYAT_SHEET",
      message: "Sheet RIWAYAT PEMBAYARAN tidak ditemukan! Pembatalan catatan meter dihentikan demi konsistensi idempotensi."
    };
  }

  // F-03: Idempotensi permanen via penanda RST-MTR-<actionId> di RIWAYAT PEMBAYARAN (tahan kedaluwarsa cache 6 jam)
  if (resetLogId && sheetRiwayatReset && sheetRiwayatReset.getLastRow() >= 2) {
    var existingResetRows = sheetRiwayatReset.getDataRange().getValues();
    for (var er = 1; er < existingResetRows.length; er++) {
      if (String(existingResetRows[er][0]).trim() === resetLogId) {
        var existingResetCust = String(existingResetRows[er][2] || "").trim().toUpperCase();
        if (existingResetCust && resetTargetUpper && existingResetCust !== resetTargetUpper) {
          return {
            success: false,
            status: "error",
            code: "IDEMPOTENCY_CONFLICT",
            message: "actionId pembatalan meter sudah digunakan untuk pelanggan berbeda."
          };
        }
        return { success: true, alreadyProcessed: true, message: "Pembatalan catatan meter sudah diproses sebelumnya." };
      }
    }
  }

  if (resetCacheKey) {
    try {
      resetCache = CacheService.getScriptCache();
      var cachedResetVal = resetCache ? resetCache.get(resetCacheKey) : null;
      if (cachedResetVal) {
        if (cachedResetVal !== "1") {
          try {
            var parsedReset = JSON.parse(cachedResetVal);
            if (parsedReset && parsedReset.id && String(parsedReset.id).toUpperCase() !== resetTargetUpper) {
              return {
                success: false,
                status: "error",
                code: "IDEMPOTENCY_CONFLICT",
                message: "actionId pembatalan meter sudah digunakan untuk pelanggan berbeda."
              };
            }
          } catch (eParseResetCache) {}
        }
        return { success: true, alreadyProcessed: true, message: "Pembatalan catatan meter sudah diproses sebelumnya." };
      }
    } catch (eResetCacheGet) {}
  }

  var sheetInput = ss.getSheetByName("INPUT METER");
  if (!sheetInput) throw new Error("Sheet INPUT METER tidak ditemukan!");
  
  var dataInput = sheetInput.getDataRange().getValues();
  var row = -1;
  var nama = "";
  var meterLama = "";
  var tunggakanLalu = 0;
  var totalTagihan = 0;
  var sisaTagihanSaatIni = 0;
  
  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === resetTargetUpper) {
      row = i + 1;
      nama = dataInput[i][1];
      meterLama = dataInput[i][3];
      tunggakanLalu = Math.max(0, Number(dataInput[i][7]) || 0);
      totalTagihan = Math.max(0, Number(dataInput[i][8]) || 0);
      break;
    }
  }
  
  if (row === -1) {
    return { success: false, status: "error", message: "Pelanggan " + idPelanggan + " tidak ditemukan!" };
  }
  if (opts && opts.expectedMeterKini !== undefined && opts.expectedMeterKini !== null && opts.expectedMeterKini !== "") {
    if (meterLama === "" || meterLama === null || Number(meterLama) !== Number(opts.expectedMeterKini)) {
      return {
        success: false,
        status: "error",
        code: "STALE_METER",
        message: "Bacaan meter " + nama + " sudah berubah di server (saat ini " + (meterLama === "" || meterLama === null ? "belum input" : meterLama) + ", diharapkan " + opts.expectedMeterKini + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  
  var customerRow = -1;
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  if (sheetPelanggan) {
    var customerRows = sheetPelanggan.getDataRange().getValues();
    for (var cIdx = 1; cIdx < customerRows.length; cIdx++) {
      if (String(customerRows[cIdx][0]).trim().toUpperCase() === resetTargetUpper) {
        customerRow = cIdx + 1;
        sisaTagihanSaatIni = Math.max(0, Number(customerRows[cIdx][3]) || 0);
        break;
      }
    }
  }
  var meterLaluReset = 0;
  var hasTarifReset = false;
  var tarifReset = 0;
  if (dataInput[row - 1]) {
    meterLaluReset = Number(dataInput[row - 1][2]) || 0;
    var rawTarifReset = dataInput[row - 1][5];
    if (rawTarifReset !== undefined && rawTarifReset !== null && typeof rawTarifReset !== "boolean" && String(rawTarifReset).trim() !== "") {
      var parsedTarifReset = Number(rawTarifReset);
      if (isFinite(parsedTarifReset) && parsedTarifReset >= 0) {
        hasTarifReset = true;
        tarifReset = parsedTarifReset;
      }
    }
  }
  var hasMeterLamaNum = meterLama !== "" && meterLama !== null && isFinite(Number(meterLama));
  var effectiveTarifReset = hasTarifReset ? tarifReset : getTarifDefault();
  var expectedResetTotal = hasMeterLamaNum
    ? Math.round(Math.max(0, Number(meterLama) - meterLaluReset) * effectiveTarifReset + tunggakanLalu)
    : tunggakanLalu;
  var effectiveTotalReset = (totalTagihan <= 0 && expectedResetTotal > 0) ? expectedResetTotal : totalTagihan;
  var sudahDibayar = Math.max(0, effectiveTotalReset - sisaTagihanSaatIni);
  if (sudahDibayar > tunggakanLalu) {
    return {
      success: false,
      status: "error",
      code: "OVERPAYMENT",
      message: "Tidak dapat membatalkan catatan meter " + nama + " karena sudah ada pembayaran Rp " + sudahDibayar +
        " yang melebihi tunggakan awal Rp " + tunggakanLalu + ". Batalkan atau revisi pembayaran terkait terlebih dahulu."
    };
  }
  var tunggakanSetelahBatal = Math.max(0, tunggakanLalu - sudahDibayar);

  // F-03: Snapshot value+formula sebelum mutasi, tunda hapus foto Drive lama, & catat RST-MTR permanen
  var maxResetCols = sheetInput.getMaxColumns();
  var snapResetCols = maxResetCols >= 11 ? 11 : 10;
  var resetInputSnapshot = captureRangeValuesAndFormulasSafe_(sheetInput.getRange(row, 3, 1, snapResetCols - 2));
  var resetCustSnapshot = (customerRow !== -1 && sheetPelanggan)
    ? captureRangeValuesAndFormulasSafe_(sheetPelanggan.getRange(customerRow, 4, 1, 2))
    : null;
  var oldFotoBatal = maxResetCols >= 11 ? String(sheetInput.getRange(row, 11).getValue() || "") : "";
  var resetInputMutated = false;
  var resetCustMutated = false;
  var resetLogAppendedRow = -1;

  try {
    resetInputMutated = true;
    sheetInput.getRange(row, 4).setValue("");
    sheetInput.getRange(row, 6).setFormula("=SETTING!$B$1");
    sheetInput.getRange(row, 8).setFormula("=IFERROR(VLOOKUP(A" + row + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)");
    // Pulihkan formula standar kolom E, G, I bila sebelumnya pernah tertimpa angka statis
    var resetFormulaSpecs = [
      { col: 5, formula: '=IF(D' + row + '=""; ""; MAX(0; D' + row + '-C' + row + '))' },
      { col: 7, formula: '=IF(E' + row + '=""; ""; E' + row + '*F' + row + ')' },
      { col: 9, formula: '=IF(G' + row + '=""; H' + row + '; G' + row + '+H' + row + ')' }
    ];
    for (var rf = 0; rf < resetFormulaSpecs.length; rf++) {
      var rfCell = sheetInput.getRange(row, resetFormulaSpecs[rf].col);
      var rfExisting = rfCell.getFormula ? rfCell.getFormula() : "";
      if (!rfExisting) {
        rfCell.setFormula(resetFormulaSpecs[rf].formula);
      }
    }
    if (maxResetCols >= 11) {
      sheetInput.getRange(row, 11).setValue("");
    }
    if (customerRow !== -1) resetCustMutated = true;
    sinkronkanStatusPelanggan(
      ss,
      idPelanggan,
      tunggakanSetelahBatal > 0 ? "BELUM LUNAS" : "LUNAS",
      tunggakanSetelahBatal,
      { customerRow: customerRow, inputRow: row, meterSudahDiinput: false }
    );
    if (resetLogId && sheetRiwayatReset) {
      ensureRiwayatExtendedHeaders_(sheetRiwayatReset);
      var rstTanggal = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var rstCatatan = "Reset meter: " + (meterLama === "" || meterLama === null ? "kosong" : meterLama) + " -> belum input. Alasan: " + cleanAlasan;
      sheetRiwayatReset.appendRow([
        amanSel_(resetLogId),
        rstTanggal,
        amanSel_(idPelanggan),
        amanSel_(nama),
        0,
        0,
        "REVISI METER",
        amanSel_((opts && opts.petugas) || "Admin"),
        rstTanggal,
        "",
        amanSel_(rstCatatan),
        ""
      ]);
      resetLogAppendedRow = sheetRiwayatReset.getLastRow();
      sheetRiwayatReset.getRange(resetLogAppendedRow, 2).setNumberFormat("@").setValue(rstTanggal);
      sheetRiwayatReset.getRange(resetLogAppendedRow, 9, 1, 2).setNumberFormat("@").setValues([[rstTanggal, ""]]);
    }
    SpreadsheetApp.flush();
  } catch (errResetMeter) {
    var rstRbErrors = [];
    if (resetLogAppendedRow > 1 && sheetRiwayatReset) {
      try {
        sheetRiwayatReset.deleteRow(resetLogAppendedRow);
      } catch (eRbRstLog) {
        rstRbErrors.push("RIWAYAT PEMBAYARAN: " + eRbRstLog);
      }
    }
    if (resetInputMutated) {
      try {
        sheetInput.getRange(row, 3, 1, snapResetCols - 2).setValues(resetInputSnapshot);
      } catch (eRbRstInp) {
        rstRbErrors.push("INPUT METER: " + eRbRstInp);
      }
    }
    if (resetCustMutated && resetCustSnapshot && customerRow !== -1 && sheetPelanggan) {
      try {
        sheetPelanggan.getRange(customerRow, 4, 1, 2).setValues(resetCustSnapshot);
      } catch (eRbRstCust) {
        rstRbErrors.push("DATA PELANGGAN: " + eRbRstCust);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushRbRst) {}
    return {
      success: false,
      status: "error",
      code: "RESET_METER_FAILED",
      rollbackSucceeded: rstRbErrors.length === 0,
      message: rstRbErrors.length === 0
        ? "Pembatalan catatan meter gagal disimpan (" + errResetMeter + "). Seluruh perubahan dan foto lama telah dipulihkan."
        : "Pembatalan catatan meter gagal (" + errResetMeter + ") dan pemulihan sebagian gagal (" + rstRbErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }

  // Hapus foto lama HANYA setelah seluruh perubahan sheet & penanda permanen berhasil
  var resetPhotoDeleteWarning = "";
  var resetPhotoDeleteError = "";
  var resetPhotoQueueFailed = false;
  if (oldFotoBatal) {
    try {
      var resetPhotoDelRes = hapusFotoMeterDrive_(oldFotoBatal);
      if (!resetPhotoDelRes || resetPhotoDelRes.ok === false) {
        resetPhotoDeleteError = (resetPhotoDelRes && resetPhotoDelRes.error) || "Gagal menghapus foto lama dari Drive.";
        var resetQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          resetQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoBatal, String(idPelanggan).trim(), "resetMeter", resetPhotoDeleteError);
        }
        resetPhotoQueueFailed = !resetQueuedOk;
        resetPhotoDeleteWarning = resetQueuedOk
          ? "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eTrashOldResetFoto) {
      resetPhotoDeleteError = String((eTrashOldResetFoto && eTrashOldResetFoto.message) || eTrashOldResetFoto);
      var resetQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        resetQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoBatal, String(idPelanggan).trim(), "resetMeter", resetPhotoDeleteError);
      }
      resetPhotoQueueFailed = !resetQueuedOkCatch;
      resetPhotoDeleteWarning = resetQueuedOkCatch
        ? "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  if (resetCache && resetCacheKey) {
    try {
      resetCache.put(resetCacheKey, JSON.stringify({ id: resetTargetUpper }), 21600);
    } catch (eResetCachePut) {}
  }
  
  var resetAuditMeta = { nama: nama, resetLogId: resetLogId || undefined };
  if (resetPhotoDeleteError) {
    resetAuditMeta.photoDeleteFailed = true;
    resetAuditMeta.photoDeleteError = resetPhotoDeleteError;
    if (resetPhotoQueueFailed) {
      resetAuditMeta.photoQueueFailed = true;
    }
  }
  var resetResponse = {
    success: true,
    message: "Catatan meter " + nama + " berhasil dibatalkan dan direset ke belum input.",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterKini: meterLama, totalTagihan: totalTagihan, sisaTagihan: sisaTagihanSaatIni },
      sesudah: { meterKini: null, tunggakan: tunggakanSetelahBatal },
      alasan: cleanAlasan,
      meta: resetAuditMeta
    }
  };
  if (resetPhotoDeleteWarning) {
    resetResponse.photoDeleteWarning = resetPhotoDeleteWarning;
    if (resetPhotoQueueFailed) {
      resetResponse.photoQueueError = true;
    }
  }
  return resetResponse;
}

function prosesPembayaran(idPelanggan, jumlahBayar, metode, kasir, keterangan, requestedNoTransaksi, clientTs, offlineQueued, kasirUsername, periodeKlien) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");

  if (!sheetPelanggan || !sheetRiwayat) {
    throw new Error("Sheet DATA PELANGGAN atau RIWAYAT PEMBAYARAN belum dibuat! Jalankan Setup.gs terlebih dahulu.");
  }
  if (!sheetPembayaran) {
    return {
      success: false,
      status: "error",
      retryable: false,
      code: "MISSING_PAYMENT_SHEET",
      message: "Sheet PEMBAYARAN tidak ditemukan! Pembayaran dihentikan untuk mencegah ketidaksinkronan."
    };
  }

  var requestedId = String(requestedNoTransaksi || "").trim();
  if (requestedId && !/^TRX-[A-Za-z0-9-]{6,80}$/.test(requestedId)) {
    return { success: false, status: "error", message: "ID transaksi tidak valid." };
  }
  var existingRows = sheetRiwayat.getLastRow() >= 2 ? sheetRiwayat.getDataRange().getValues() : [];
  if (requestedId) {
    for (var existingIdx = 1; existingIdx < existingRows.length; existingIdx++) {
      if (String(existingRows[existingIdx][0]).trim() === requestedId) {
        var existingAmt = Number(existingRows[existingIdx][4]) || 0;
        var existingRem = Math.max(0, Number(existingRows[existingIdx][5]) || 0);
        var existingMethod = String(existingRows[existingIdx][6] || "").toUpperCase();
        var existingCustId = String(existingRows[existingIdx][2] || "").trim();
        var existingNote = String(existingRows[existingIdx][10] || "");
        // T3-02: pastikan retry dengan noTransaksi sama memiliki payload pelanggan/metode/nominal yang konsisten.
        var reqCustNorm = String(idPelanggan || "").trim().toUpperCase();
        var existingCustNorm = existingCustId.toUpperCase();
        var reqMetodeCheck = normalisasiMetodeBayar_(
          (metode === undefined || metode === null || String(metode).trim() === "") ? "Tunai" : String(metode).trim()
        );
        var reqAmtCheck = Number(jumlahBayar);
        var isCustMismatch = Boolean(reqCustNorm && existingCustNorm && reqCustNorm !== existingCustNorm);
        var isMethodMismatch = Boolean(existingMethod && existingMethod !== "DIBATALKAN" && reqMetodeCheck && existingMethod !== reqMetodeCheck.toUpperCase());
        var isAmtValid = isFinite(reqAmtCheck) && reqAmtCheck > 0 && Math.floor(reqAmtCheck) === reqAmtCheck;
        var isAmtMismatch = Boolean(
          existingMethod !== "DIBATALKAN" &&
          isAmtValid &&
          reqAmtCheck !== existingAmt &&
          !(existingRem === 0 && reqAmtCheck >= existingAmt)
        );
        if (isCustMismatch || isMethodMismatch || isAmtMismatch) {
          return {
            success: false,
            status: "error",
            code: "IDEMPOTENCY_CONFLICT",
            message: "ID transaksi '" + requestedId + "' sudah tercatat dengan rincian berbeda (pelanggan/metode/nominal tidak cocok)."
          };
        }
        // AMS-01 + GAP-05/GAP-06: hanya terapkan ulang sisa saldo jika ada penanda eksplisit [pending-saldo],
        // lalu sinkronkan INPUT METER col 10 dan lengkapi baris PEMBAYARAN bila belum tertulis.
        if (existingMethod !== "DIBATALKAN" && existingCustId && existingNote.indexOf("[pending-saldo]") !== -1) {
          var existingCustUpper = existingCustId.toUpperCase();
          var hasNewerActiveTx = false;
          for (var nxt = existingIdx + 1; nxt < existingRows.length; nxt++) {
            var nxtCust = String(existingRows[nxt][2] || "").trim().toUpperCase();
            var nxtMethod = String(existingRows[nxt][6] || "").trim().toUpperCase();
            if (nxtCust === existingCustUpper && nxtMethod !== "DIBATALKAN" && nxtMethod !== "REVISI METER" && nxtMethod !== "REVISI PEMBAYARAN") {
              hasNewerActiveTx = true;
              break;
            }
          }
          if (hasNewerActiveTx) {
            return {
              success: false,
              status: "error",
              code: "PENDING_SALDO_SUPERSEDED",
              message: "Transaksi '" + requestedId + "' memiliki penanda [pending-saldo], tetapi sudah ada transaksi lebih baru untuk pelanggan " + existingCustId + ". Pemulihan otomatis dihentikan agar saldo terbaru tidak tertimpa; jalankan deteksiDivergensiPembayaran()."
            };
          }
          var pelRetry = cariPelangganSaldo(ss, existingCustId);
          if (pelRetry) {
            var retryStatusPay = existingRem > 0 ? "CICILAN" : "LUNAS";
            var retryCustStatus = existingRem > 0 ? "BELUM LUNAS" : "LUNAS";
            sheetPelanggan.getRange(pelRetry.row, 4, 1, 2).setValues([[existingRem, retryCustStatus]]);
            var sheetInputRetry = ss.getSheetByName("INPUT METER");
            if (sheetInputRetry && sheetInputRetry.getLastRow() >= 2) {
              var retryNormId = existingCustId.toUpperCase();
              var retryInputData = sheetInputRetry.getDataRange().getValues();
              for (var rpi = 1; rpi < retryInputData.length; rpi++) {
                if (String(retryInputData[rpi][0]).trim().toUpperCase() === retryNormId) {
                  var retryMeterRecorded = retryInputData[rpi][3] !== "" && retryInputData[rpi][3] !== null;
                  var retryInputStatus = retryMeterRecorded
                    ? retryCustStatus
                    : (existingRem > 0 ? "BELUM LUNAS" : "BELUM INPUT");
                  sheetInputRetry.getRange(rpi + 1, 10).setValue(retryInputStatus);
                  break;
                }
              }
            }
            var hasPayRow = false;
            if (sheetPembayaran.getLastRow() >= 2) {
              var payIds = sheetPembayaran.getRange(2, 1, sheetPembayaran.getLastRow() - 1, 1).getValues();
              for (var pCheck = 0; pCheck < payIds.length; pCheck++) {
                if (String(payIds[pCheck][0]).trim() === requestedId) {
                  hasPayRow = true;
                  break;
                }
              }
            }
            if (!hasPayRow) {
              var retryTgl = formatTanggalSheet(existingRows[existingIdx][1]);
              var retryNama = String(existingRows[existingIdx][3] || pelRetry.nama || "");
              var retryKasir = String(existingRows[existingIdx][7] || "Admin Kasir");
              var retryKetClean = existingNote.replace(/\[(pending-saldo|saldo-applied)\]/gi, "").trim();
              sheetPembayaran.appendRow([
                amanSel_(requestedId),
                retryTgl,
                amanSel_(existingCustId),
                amanSel_(retryNama),
                existingAmt + existingRem,
                existingAmt,
                existingRem,
                retryStatusPay,
                amanSel_((retryKetClean || "Pembayaran Air") + " (" + retryKasir + ")")
              ]);
              sheetPembayaran.getRange(sheetPembayaran.getLastRow(), 2).setNumberFormat("@").setValue(retryTgl);
            }
            var clearedRetryNote = existingNote.replace(/\[pending-saldo\]/gi, "").replace(/\[saldo-applied\]/gi, "").trim();
            sheetRiwayat.getRange(existingIdx + 1, 11).setValue(amanSel_((clearedRetryNote ? clearedRetryNote + " " : "") + "[saldo-applied]"));
            SpreadsheetApp.flush();
          }
        }
        return {
          success: true,
          alreadyProcessed: true,
          noTransaksi: requestedId,
          nama: String(existingRows[existingIdx][3] || ""),
          jumlahBayar: existingAmt,
          sisaTunggakan: existingRem,
          statusPembayaran: existingMethod === "DIBATALKAN"
            ? "DIBATALKAN"
            : (existingRem > 0 ? "CICILAN" : "LUNAS")
        };
      }
    }
  }

  // F-02: Blokir pembayaran baru untuk pelanggan yang masih memiliki transaksi [pending-saldo] aktif
  var targetCustPayUpper = String(idPelanggan || "").trim().toUpperCase();
  if (targetCustPayUpper && existingRows.length > 1) {
    for (var psIdx = 1; psIdx < existingRows.length; psIdx++) {
      var psCust = String(existingRows[psIdx][2] || "").trim().toUpperCase();
      var psMethod = String(existingRows[psIdx][6] || "").trim().toUpperCase();
      var psNote = String(existingRows[psIdx][10] || "");
      if (psCust === targetCustPayUpper && psMethod !== "DIBATALKAN" && psNote.indexOf("[pending-saldo]") !== -1) {
        var pendingTxNo = String(existingRows[psIdx][0] || "").trim();
        return {
          success: false,
          status: "error",
          code: "PENDING_SALDO_EXISTS",
          pendingNoTransaksi: pendingTxNo,
          message: "Terdapat pembayaran sebelumnya (" + pendingTxNo + ") yang masih berstatus [pending-saldo] untuk pelanggan ini. Selesaikan pemulihan atau rekonsiliasi transaksi tersebut terlebih dahulu."
        };
      }
    }
  }

  var metodeInput = (metode === undefined || metode === null || String(metode).trim() === "")
    ? "Tunai"
    : String(metode).trim();
  var metodeValid = normalisasiMetodeBayar_(metodeInput);
  if (!metodeValid) {
    return {
      success: false,
      status: "error",
      message: "Metode pembayaran '" + metodeInput + "' tidak diizinkan. Gunakan hanya: " + ALLOWED_PAYMENT_METHODS.join(" atau ") + "."
    };
  }

  var diterima = Number(jumlahBayar);
  if (!isFinite(diterima) || diterima <= 0 || Math.floor(diterima) !== diterima) {
    return {
      success: false,
      status: "error",
      message: "Jumlah pembayaran harus berupa bilangan bulat Rupiah lebih besar dari 0."
    };
  }

  var tanggalFormat = tanggalDariKlien(clientTs, offlineQueued === true);
  var sheetSettingPay = ss.getSheetByName("SETTING");
  if (sheetSettingPay && typeof periodToMonthKeySheet === "function" && typeof getTxMonthKeySheet === "function") {
    var activePeriodePay = formatPeriodeCode(sheetSettingPay.getRange("B3").getValue());
    var activeMonthKeyPay = periodToMonthKeySheet(activePeriodePay);
    var sourceMonthKey = "";
    if (periodeKlien !== undefined && periodeKlien !== null && String(periodeKlien).trim() !== "") {
      sourceMonthKey = periodToMonthKeySheet(formatPeriodeCode(periodeKlien));
    }
    if (!sourceMonthKey && offlineQueued === true) {
      sourceMonthKey = getTxMonthKeySheet(clientTs, requestedId) || getTxMonthKeySheet(tanggalFormat, requestedId);
    }
    if (activeMonthKeyPay && sourceMonthKey && sourceMonthKey !== activeMonthKeyPay) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        periodeMismatch: true,
        message: "Pembayaran berasal dari periode (" + sourceMonthKey + ") yang berbeda dengan periode aktif (" + activeMonthKeyPay + ")."
      };
    }
    if (offlineQueued === true) {
      var txFinalMonthKey = getTxMonthKeySheet(tanggalFormat, requestedId);
      if (activeMonthKeyPay && txFinalMonthKey && txFinalMonthKey !== activeMonthKeyPay) {
        return {
          success: false,
          status: "error",
          code: "PERIOD_CLOSED",
          periodeMismatch: true,
          message: "Tanggal transaksi offline (" + txFinalMonthKey + ") tidak sesuai dengan periode aktif (" + activeMonthKeyPay + ")."
        };
      }
    }
  }

  var pel = cariPelangganSaldo(ss, idPelanggan);
  if (!pel) {
    return { success: false, status: "error", message: "Pelanggan " + idPelanggan + " tidak ditemukan!" };
  }
  var nama = pel.nama;
  var pRow = pel.row;
  var tunggakanAwal = pel.saldo;

  // H6: tidak ada tagihan -> tolak (bukan catat kas fiktif)
  if (tunggakanAwal <= 0) {
    return { success: false, status: "error", message: "Pelanggan " + nama + " tidak memiliki tagihan." };
  }

  // H6: hanya nominal yang diterapkan ke tagihan yang dicatat sebagai kas
  var diterapkan = Math.min(diterima, tunggakanAwal);
  var kembalian = diterima - diterapkan;
  var sisaTunggakan = tunggakanAwal - diterapkan;
  var statusPembayaran = sisaTunggakan === 0 ? "LUNAS" : "CICILAN";

  var nowDate = new Date();
  var serverTs = Utilities.formatDate(nowDate, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var noTransaksi = requestedId || ("TRX-" + Utilities.formatDate(nowDate, "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8));
  var clientTsStr = (clientTs && typeof formatTanggalSheet === "function")
    ? formatTanggalSheet(clientTs)
    : String(clientTs || "");
  var catatanKembalian = kembalian > 0
    ? " [diterima Rp " + diterima + ", kembalian Rp " + kembalian + "]"
    : "";
  // GAP-07: bersihkan token penanda internal dari teks keterangan pengguna agar tidak dapat memicu recovery palsu.
  var cleanKet = String(keterangan || "").replace(/\[(pending-saldo|saldo-applied)\]/gi, "").trim();
  var catatanColBase = (cleanKet || "Pembayaran Air") + catatanKembalian;
  // AMS-01: tulis penanda eksplisit [pending-saldo] sebelum saldo diperbarui; diubah menjadi [saldo-applied] sesudah flush.
  var catatanColPending = catatanColBase + " [pending-saldo]";
  var catatanCol = catatanColBase + " [saldo-applied]";
  var kasirNama = kasir || "Admin Kasir";

  ensureRiwayatExtendedHeaders_(sheetRiwayat);
  sheetRiwayat.appendRow([
    amanSel_(noTransaksi),
    tanggalFormat,
    amanSel_(idPelanggan),
    amanSel_(nama),
    diterapkan,
    sisaTunggakan,
    metodeValid,
    amanSel_(kasirNama),
    serverTs,
    clientTsStr,
    amanSel_(catatanColPending),
    amanSel_(String(kasirUsername || ""))
  ]);
  var lastRiwayatRow = sheetRiwayat.getLastRow();
  sheetRiwayat.getRange(lastRiwayatRow, 2).setNumberFormat("@").setValue(tanggalFormat);
  sheetRiwayat.getRange(lastRiwayatRow, 9, 1, 2).setNumberFormat("@").setValues([[serverTs, clientTsStr]]);

  sheetPembayaran.appendRow([
    amanSel_(noTransaksi),
    tanggalFormat,
    amanSel_(idPelanggan),
    amanSel_(nama),
    tunggakanAwal,
    diterapkan,
    sisaTunggakan,
    statusPembayaran,
    amanSel_((cleanKet || "Pembayaran Air") + " (" + kasirNama + ")" + catatanKembalian)
  ]);
  sheetPembayaran.getRange(sheetPembayaran.getLastRow(), 2).setNumberFormat("@").setValue(tanggalFormat);

  var nextCustStatus = sisaTunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
  sheetPelanggan.getRange(pRow, 4, 1, 2).setValues([[sisaTunggakan, nextCustStatus]]);
  var sheetInputPay = ss.getSheetByName("INPUT METER");
  if (sheetInputPay && sheetInputPay.getLastRow() >= 2) {
    var payNormalizedId = String(idPelanggan).trim().toUpperCase();
    var payInputData = sheetInputPay.getDataRange().getValues();
    for (var pi = 1; pi < payInputData.length; pi++) {
      if (String(payInputData[pi][0]).trim().toUpperCase() === payNormalizedId) {
        var payMeterRecorded = payInputData[pi][3] !== "" && payInputData[pi][3] !== null;
        var payInputStatus = payMeterRecorded
          ? (sisaTunggakan > 0 ? "BELUM LUNAS" : "LUNAS")
          : (sisaTunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT");
        sheetInputPay.getRange(pi + 1, 10).setValue(payInputStatus);
        break;
      }
    }
  }
  sheetRiwayat.getRange(lastRiwayatRow, 11).setValue(amanSel_(catatanCol));
  SpreadsheetApp.flush();

  return {
    success: true,
    noTransaksi: noTransaksi,
    nama: nama,
    jumlahBayar: diterapkan,
    diterima: diterima,
    kembalian: kembalian,
    sisaTunggakan: sisaTunggakan,
    statusPembayaran: statusPembayaran,
    _audit: {
      entityType: "PAYMENT",
      entityId: noTransaksi,
      sebelum: { idPelanggan: String(idPelanggan).trim(), tunggakan: tunggakanAwal },
      sesudah: {
        idPelanggan: String(idPelanggan).trim(),
        jumlahBayar: diterapkan,
        metode: metodeValid,
        sisaTunggakan: sisaTunggakan,
        statusPembayaran: statusPembayaran
      },
      alasan: cleanKet,
      meta: {
        offlineQueued: offlineQueued === true,
        tanggalFormat: tanggalFormat,
        serverTs: serverTs,
        clientTs: clientTsStr,
        kembalian: kembalian
      }
    }
  };
}


function sinkronkanBarisArsipTransaksi_(ss, txMonthKey, noTransaksi, updates) {
  if (!ss || !txMonthKey || !noTransaksi || !updates) return false;
  if (typeof periodToMonthKeySheet !== "function") return false;
  var prefix = "ARSIP TRANSAKSI ";
  var targetTx = String(noTransaksi).trim();
  var allSheets = ss.getSheets();
  var updated = false;
  for (var i = 0; i < allSheets.length; i++) {
    var sh = allSheets[i];
    var sName = sh.getName();
    if (sName.indexOf(prefix) !== 0) continue;
    var rawPeriode = sName.slice(prefix.length).trim();
    if (periodToMonthKeySheet(rawPeriode) !== txMonthKey) continue;
    if (sh.getLastRow() < 2) continue;
    var rows = sh.getDataRange().getValues();
    var maxCols = sh.getMaxColumns();
    for (var r = 1; r < rows.length; r++) {
      if (String(rows[r][0]).trim() !== targetTx) continue;
      var targetRow = r + 1;
      if (updates.jumlahBayar !== undefined) {
        sh.getRange(targetRow, 5).setValue(updates.jumlahBayar);
      }
      if (updates.sisaTunggakan !== undefined) {
        sh.getRange(targetRow, 6).setValue(updates.sisaTunggakan);
      }
      if (updates.metode !== undefined) {
        sh.getRange(targetRow, 7).setValue(updates.metode);
      }
      if (updates.catatan !== undefined && maxCols >= 11) {
        sh.getRange(targetRow, 11).setValue(amanSel_(updates.catatan));
      }
      updated = true;
      break;
    }
  }
  return updated;
}

function revisiPembayaranApi(data, session) {
  var alasanCheck = validasiAlasanMin_(data && (data.alasan || data.reason), 5, "Alasan revisi pembayaran");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var noTransaksi = String(data.noTransaksi || "").trim();
  var jumlahBaru = Number(data.jumlahBayarBaru);
  if (!noTransaksi || !isFinite(jumlahBaru) || jumlahBaru <= 0 || Math.floor(jumlahBaru) !== jumlahBaru) {
    return { success: false, status: "error", message: "ID transaksi dan nominal revisi bilangan bulat Rupiah lebih dari 0 wajib diisi." };
  }
  if (!sheetRiwayat || !sheetPelanggan) throw new Error("Sheet pembayaran tidak lengkap.");

  var requestKey = String((data && data.actionId) || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  var revPayCacheKey = requestKey ? ("AIR_REVPAY_" + requestKey) : "";
  var revPayCache = null;
  if (revPayCacheKey) {
    try {
      revPayCache = CacheService.getScriptCache();
      var cachedRevPay = revPayCache ? revPayCache.get(revPayCacheKey) : null;
      if (cachedRevPay) {
        if (cachedRevPay !== "1") {
          try {
            var parsedRevPay = JSON.parse(cachedRevPay);
            if (parsedRevPay && (
              String(parsedRevPay.noTransaksi || "") !== noTransaksi ||
              Number(parsedRevPay.jumlahBaru) !== jumlahBaru
            )) {
              return {
                success: false,
                status: "error",
                code: "IDEMPOTENCY_CONFLICT",
                message: "actionId revisi pembayaran sudah digunakan untuk transaksi atau nominal berbeda."
              };
            }
          } catch (eParseRevPayCache) {}
        }
        return { success: true, alreadyProcessed: true, message: "Revisi pembayaran sudah disimpan sebelumnya." };
      }
    } catch (eRevCacheGet) {}
  }

  var riwayat = sheetRiwayat.getDataRange().getValues();
  var rowRiwayat = -1;
  for (var i = 1; i < riwayat.length; i++) {
    if (String(riwayat[i][0]).trim() === noTransaksi) {
      rowRiwayat = i + 1;
      break;
    }
  }
  if (rowRiwayat === -1) return { success: false, status: "error", message: "Transaksi tidak ditemukan." };
  if (requestKey) {
    var existingNoteCheck = String(riwayat[rowRiwayat - 1][10] || "");
    if (existingNoteCheck.indexOf("[id:" + requestKey + "]") !== -1) {
      if (revPayCache) {
        try {
          revPayCache.put(revPayCacheKey, "1", 21600);
        } catch (eRevCacheSeed) {}
      }
      return { success: true, alreadyProcessed: true, message: "Revisi pembayaran sudah disimpan sebelumnya." };
    }
  }
  var oldMethodRaw = String(riwayat[rowRiwayat - 1][6] || "").trim();
  var oldMethod = oldMethodRaw.toUpperCase();
  if (oldMethod === "DIBATALKAN" || oldMethod === "PENYESUAIAN" || oldMethod.indexOf("REVISI") === 0) {
    return { success: false, status: "error", message: "Transaksi ini tidak dapat direvisi sebagai pembayaran." };
  }

  var closedCheck = cekPeriodeTransaksiTertutup_(
    ss,
    riwayat[rowRiwayat - 1][1],
    noTransaksi,
    data.allowClosedPeriod === true,
    cleanAlasan
  );
  if (!closedCheck.ok) {
    return { success: false, status: "error", message: closedCheck.message };
  }

  var paymentRow = -1;
  var paymentInvoiceTotal = 0;
  if (sheetPembayaran) {
    var payments = sheetPembayaran.getDataRange().getValues();
    for (var p = 1; p < payments.length; p++) {
      if (String(payments[p][0]).trim() === noTransaksi) {
        if (String(payments[p][7] || "").trim().toUpperCase() === "DIBATALKAN") {
          return {
            success: false,
            status: "error",
            code: "POSSIBLE_PARTIAL_CANCEL",
            message: "Sheet PEMBAYARAN untuk " + noTransaksi + " sudah berstatus DIBATALKAN sementara RIWAYAT PEMBAYARAN belum tersinkron. Revisi dihentikan untuk mencegah pengaktifan ulang transaksi yang dibatalkan; jalankan deteksiDivergensiPembayaran() terlebih dahulu."
          };
        }
        paymentRow = p + 1;
        paymentInvoiceTotal = Math.max(0, Number(payments[p][4]) || 0);
        break;
      }
    }
    if (paymentRow === -1) {
      return {
        success: false,
        status: "error",
        code: "MISSING_PAYMENT_ROW",
        message: "Baris transaksi " + noTransaksi + " tidak ditemukan di sheet PEMBAYARAN. Revisi dihentikan untuk mencegah ketidaksinkronan; jalankan deteksiDivergensiPembayaran() terlebih dahulu."
      };
    }
  }

  var oldAmount = Number(riwayat[rowRiwayat - 1][4]) || 0;
  var oldRemaining = Math.max(0, Number(riwayat[rowRiwayat - 1][5]) || 0);
  if (data && data.expectedJumlahBayar !== undefined && data.expectedJumlahBayar !== null && data.expectedJumlahBayar !== "") {
    var expPayAmt = Number(data.expectedJumlahBayar);
    if (!isFinite(expPayAmt) || Math.round(oldAmount) !== Math.round(expPayAmt)) {
      return {
        success: false,
        status: "error",
        code: "STALE_PAYMENT",
        message: "Nominal transaksi " + noTransaksi + " sudah berubah di server (saat ini Rp " + oldAmount + ", diharapkan Rp " + data.expectedJumlahBayar + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  if (data && data.expectedMetode !== undefined && data.expectedMetode !== null && String(data.expectedMetode).trim() !== "") {
    if (oldMethodRaw.toUpperCase() !== String(data.expectedMetode).trim().toUpperCase()) {
      return {
        success: false,
        status: "error",
        code: "STALE_PAYMENT",
        message: "Metode transaksi " + noTransaksi + " sudah berubah di server (saat ini " + oldMethodRaw + ", diharapkan " + data.expectedMetode + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  var invoiceTotal = paymentInvoiceTotal > 0 ? paymentInvoiceTotal : (oldAmount + oldRemaining);
  if (invoiceTotal > 0 && jumlahBaru > invoiceTotal) {
    return {
      success: false,
      status: "error",
      message: "Nominal revisi (Rp " + jumlahBaru + ") tidak boleh melebihi total tagihan transaksi (Rp " + invoiceTotal + ")."
    };
  }

  var idPelanggan = String(riwayat[rowRiwayat - 1][2] || "");
  var targetId = idPelanggan.trim().toUpperCase();
  var customerRows = sheetPelanggan.getDataRange().getValues();
  var customerRow = -1;
  var customerBalance = 0;
  for (var c = 1; c < customerRows.length; c++) {
    if (String(customerRows[c][0]).trim().toUpperCase() === targetId) {
      customerRow = c + 1;
      customerBalance = Math.max(0, Number(customerRows[c][3]) || 0);
      break;
    }
  }
  var customerFound = customerRow !== -1;
  var isAdminActor = Boolean(session && String(session.role || "").trim().toLowerCase() === "admin");
  if (!customerFound && !isAdminActor) {
    return { success: false, status: "error", message: "Pelanggan transaksi tidak ditemukan." };
  }

  var diff = jumlahBaru - oldAmount;
  if (customerFound && diff > customerBalance) {
    return {
      success: false,
      status: "error",
      code: "OVERPAYMENT",
      message: "Nominal revisi melebihi sisa tagihan pelanggan saat ini. Batalkan atau revisi transaksi terkait terlebih dahulu."
    };
  }
  var newBalance = customerFound ? Math.max(0, customerBalance - diff) : null;
  var newRemaining = Math.max(0, oldRemaining - diff);
  var newPaymentStatus = newRemaining <= 0 ? "LUNAS" : "CICILAN";
  var newCustomerStatus = customerFound ? (newBalance > 0 ? "BELUM LUNAS" : "LUNAS") : "";
  var rawMethod = (data.metode === undefined || data.metode === null || String(data.metode).trim() === "")
    ? (oldMethodRaw || "Tunai")
    : String(data.metode).trim();
  var newMethod = normalisasiMetodeBayar_(rawMethod);
  if (!newMethod) {
    return {
      success: false,
      status: "error",
      message: "Metode pembayaran '" + rawMethod + "' tidak diizinkan. Gunakan hanya: " + ALLOWED_PAYMENT_METHODS.join(" atau ") + "."
    };
  }
  var oldCashier = String(riwayat[rowRiwayat - 1][7] || "");
  var newCashier = String(data.kasir || (session && session.namaLengkap) || oldCashier || "Admin");
  var actorName = (session && (session.namaLengkap || session.username)) || newCashier || "Admin";
  var revServerTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

  ensureRiwayatExtendedHeaders_(sheetRiwayat);
  var existingCatatan = String(riwayat[rowRiwayat - 1][10] || "").trim();
  var revNote = "Direvisi oleh " + actorName + " (" + revServerTs + "): " + cleanAlasan + (requestKey ? " [id:" + requestKey + "]" : "");
  var nextCatatan = existingCatatan ? (existingCatatan + " | " + revNote) : revNote;

  // T4-01: Persiapkan target & snapshot in-memory seluruh sheet SEBELUM menulis satu sel pun.
  var sheetInput = customerFound ? ss.getSheetByName("INPUT METER") : null;
  var inputRowNum = -1;
  var meterSisaTagihan = customerFound ? newBalance : newRemaining;
  var meterTerbayar = 0;
  var meterStatus = newCustomerStatus;
  if (customerFound && sheetInput) {
    var inputRows = sheetInput.getDataRange().getValues();
    for (var m = 1; m < inputRows.length; m++) {
      if (String(inputRows[m][0]).trim().toUpperCase() === targetId) {
        inputRowNum = m + 1;
        var meterRecorded = inputRows[m][3] !== "" && inputRows[m][3] !== null;
        var meterTotal = Math.max(0, Number(inputRows[m][8]) || 0);
        meterSisaTagihan = Math.max(0, newBalance);
        meterTerbayar = Math.max(0, meterTotal - meterSisaTagihan);
        meterStatus = meterSisaTagihan > 0 ? "BELUM LUNAS" : (meterRecorded ? "LUNAS" : "BELUM INPUT");
        break;
      }
    }
  }

  var pembSnapshot = (sheetPembayaran && paymentRow !== -1)
    ? captureRangeValuesAndFormulasSafe_(sheetPembayaran.getRange(paymentRow, 6, 1, 4))
    : null;
  var custSnapshot = customerFound
    ? sheetPelanggan.getRange(customerRow, 4, 1, 2).getValues()
    : null;
  var inputSnapshotCell = null;
  if (sheetInput && inputRowNum !== -1) {
    var inpRange = sheetInput.getRange(inputRowNum, 10);
    var inpFormula = inpRange.getFormulas ? inpRange.getFormulas()[0][0] : "";
    inputSnapshotCell = inpFormula ? inpFormula : inpRange.getValue();
  }
  var riwayatEFGSnapshot = captureRangeValuesAndFormulasSafe_(sheetRiwayat.getRange(rowRiwayat, 5, 1, 3));
  var riwayatCatatanSnapshot = captureCellValueAndFormulaSafe_(sheetRiwayat.getRange(rowRiwayat, 11));
  var archiveSnapshots = [];
  if (closedCheck.isClosedPeriod && closedCheck.txMonthKey) {
    archiveSnapshots = snapshotArsipTransaksiRows_(ss, closedCheck.txMonthKey, noTransaksi);
  }

  var pembMutated = false;
  var custMutated = false;
  var inputMutated = false;
  var archiveMutated = false;
  var riwayatMutated = false;
  try {
    if (sheetPembayaran && paymentRow !== -1) {
      pembMutated = true;
      sheetPembayaran.getRange(paymentRow, 6, 1, 4).setValues([[
        jumlahBaru,
        newRemaining,
        newPaymentStatus,
        amanSel_(String(data.keterangan || "Pembayaran Air") + " (" + actorName + ") - Revisi: " + cleanAlasan)
      ]]);
    }

    if (customerFound) {
      custMutated = true;
      sheetPelanggan.getRange(customerRow, 4, 1, 2).setValues([[newBalance, newCustomerStatus]]);
      if (sheetInput && inputRowNum !== -1) {
        inputMutated = true;
        sheetInput.getRange(inputRowNum, 10).setValue(meterStatus);
      }
    }

    if (closedCheck.isClosedPeriod && closedCheck.txMonthKey) {
      archiveMutated = true;
      sinkronkanBarisArsipTransaksi_(ss, closedCheck.txMonthKey, noTransaksi, {
        jumlahBayar: jumlahBaru,
        sisaTunggakan: newRemaining,
        metode: newMethod,
        catatan: nextCatatan
      });
    }

    // JANGAN menimpa kolom H (nama kasir asli); simpan aktor & detail revisi di kolom K (CATATAN).
    // Tulis penanda idempotensi di RIWAYAT dan cache setelah pembaruan saldo/status berhasil.
    riwayatMutated = true;
    sheetRiwayat.getRange(rowRiwayat, 5, 1, 3).setValues([[jumlahBaru, newRemaining, newMethod]]);
    sheetRiwayat.getRange(rowRiwayat, 11).setValue(amanSel_(nextCatatan));
    SpreadsheetApp.flush();
  } catch (errRevWrite) {
    var revRollbackErrors = [];
    if (riwayatMutated) {
      try {
        sheetRiwayat.getRange(rowRiwayat, 5, 1, 3).setValues(riwayatEFGSnapshot);
        sheetRiwayat.getRange(rowRiwayat, 11).setValue(riwayatCatatanSnapshot);
      } catch (eRbRevRiw) {
        revRollbackErrors.push("RIWAYAT PEMBAYARAN: " + eRbRevRiw);
      }
    }
    if (archiveMutated && archiveSnapshots.length > 0) {
      var revArchErrs = restoreArsipTransaksiRows_(archiveSnapshots);
      for (var rae = 0; rae < revArchErrs.length; rae++) revRollbackErrors.push(revArchErrs[rae]);
    }
    if (inputMutated && sheetInput && inputRowNum !== -1) {
      try { sheetInput.getRange(inputRowNum, 10).setValue(inputSnapshotCell); } catch (eRbRevInp) {
        revRollbackErrors.push("INPUT METER: " + eRbRevInp);
      }
    }
    if (custMutated && custSnapshot) {
      try { sheetPelanggan.getRange(customerRow, 4, 1, 2).setValues(custSnapshot); } catch (eRbRevCust) {
        revRollbackErrors.push("DATA PELANGGAN: " + eRbRevCust);
      }
    }
    if (pembMutated && pembSnapshot && sheetPembayaran && paymentRow !== -1) {
      try { sheetPembayaran.getRange(paymentRow, 6, 1, 4).setValues(pembSnapshot); } catch (eRbRevPemb) {
        revRollbackErrors.push("PEMBAYARAN: " + eRbRevPemb);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eRevFlushRb) {}
    return {
      success: false,
      status: "error",
      code: "REVISE_PAYMENT_FAILED",
      rollbackSucceeded: revRollbackErrors.length === 0,
      message: revRollbackErrors.length === 0
        ? "Revisi pembayaran " + noTransaksi + " gagal saat menulis sheet (" + errRevWrite + "). Seluruh perubahan telah dipulihkan."
        : "Revisi pembayaran " + noTransaksi + " gagal (" + errRevWrite + ") dan pemulihan sebagian gagal (" + revRollbackErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }
  if (revPayCache && revPayCacheKey) {
    try {
      revPayCache.put(revPayCacheKey, JSON.stringify({ noTransaksi: noTransaksi, jumlahBaru: jumlahBaru }), 21600);
    } catch (eRevCachePut) {}
  }
  var reviseMessage = customerFound
    ? "Transaksi " + noTransaksi + " berhasil direvisi."
    : "Transaksi " + noTransaksi + " berhasil direvisi. Peringatan: data master pelanggan (" + idPelanggan.trim() + ") sudah dihapus sehingga saldo tunggakan tidak dapat diperbarui.";
  return {
    success: true,
    noTransaksi: noTransaksi,
    jumlahBayar: jumlahBaru,
    sisaTunggakan: newRemaining,
    tunggakan: customerFound ? newBalance : undefined,
    terbayar: customerFound ? meterTerbayar : undefined,
    sisaTagihan: meterSisaTagihan,
    statusPelanggan: customerFound ? newCustomerStatus : undefined,
    statusMeter: customerFound ? meterStatus : undefined,
    statusPembayaran: newPaymentStatus,
    missingCustomerWarning: !customerFound,
    message: reviseMessage,
    _audit: {
      entityType: "PAYMENT",
      entityId: noTransaksi,
      sebelum: {
        jumlahBayar: oldAmount,
        sisaTunggakan: oldRemaining,
        metode: oldMethodRaw,
        kasir: oldCashier,
        tunggakanPelanggan: customerFound ? customerBalance : null
      },
      sesudah: {
        jumlahBayar: jumlahBaru,
        sisaTunggakan: newRemaining,
        metode: newMethod,
        kasir: oldCashier,
        direvisiOleh: actorName,
        tunggakanPelanggan: customerFound ? newBalance : null
      },
      alasan: cleanAlasan,
      meta: {
        idPelanggan: idPelanggan,
        customerFound: customerFound,
        customerMissing: !customerFound,
        isClosedPeriod: closedCheck.isClosedPeriod,
        allowClosedPeriod: data.allowClosedPeriod === true,
        txMonthKey: closedCheck.txMonthKey
      }
    }
  };
}

function batalkanPembayaran(noTransaksi, alasan, sessionOrName, allowClosedPeriod, opts) {
  var alasanCheck = validasiAlasanMin_(alasan, 5, "Alasan pembatalan transaksi");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
  
  if (!sheetRiwayat || !sheetPelanggan) {
    throw new Error("Sheet tidak lengkap!");
  }
  if (!sheetPembayaran) {
    return {
      success: false,
      status: "error",
      code: "MISSING_PAYMENT_SHEET",
      message: "Sheet PEMBAYARAN tidak ditemukan! Pembatalan pembayaran dihentikan untuk mencegah ketidaksinkronan."
    };
  }
  
  var dataRiwayat = sheetRiwayat.getDataRange().getValues();
  var rRow = -1;
  var idPelanggan = "";
  var jumlahBayar = 0;
  var oldMethod = "";
  var oldKasir = "";
  var txTanggal = "";
  var existingCatatan = "";
  var alreadyCancelled = false;
  
  for (var i = 1; i < dataRiwayat.length; i++) {
    if (String(dataRiwayat[i][0]).trim() === String(noTransaksi).trim()) {
      rRow = i + 1;
      txTanggal = dataRiwayat[i][1];
      idPelanggan = dataRiwayat[i][2];
      jumlahBayar = Number(dataRiwayat[i][4]) || 0;
      oldMethod = String(dataRiwayat[i][6] || "").trim();
      oldKasir = String(dataRiwayat[i][7] || "");
      existingCatatan = String(dataRiwayat[i][10] || "").trim();
      alreadyCancelled = oldMethod.toUpperCase() === "DIBATALKAN";
      break;
    }
  }
  
  if (rRow === -1) {
    return { success: false, status: "error", message: "Transaksi " + noTransaksi + " tidak ditemukan!" };
  }
  var cleanNoTrx = String(noTransaksi).trim();
  if (alreadyCancelled) {
    var retryPembRows = sheetPembayaran.getDataRange().getValues();
    var retryPembFound = false;
    var retryPembStatus = "";
    for (var rp = 1; rp < retryPembRows.length; rp++) {
      if (String(retryPembRows[rp][0]).trim() === cleanNoTrx) {
        retryPembFound = true;
        retryPembStatus = String(retryPembRows[rp][7] || "").trim().toUpperCase();
        break;
      }
    }
    var oldMethodUpperRetry = oldMethod.toUpperCase();
    var isInternalEntryRetry = (
      oldMethodUpperRetry === "PENYESUAIAN" ||
      oldMethodUpperRetry === "REVISI METER" ||
      oldMethodUpperRetry === "REVISI PEMBAYARAN"
    );
    if (!retryPembFound && !isInternalEntryRetry) {
      return {
        success: false,
        status: "error",
        code: "MISSING_PAYMENT_ROW",
        message: "Transaksi " + cleanNoTrx + " berstatus DIBATALKAN di RIWAYAT PEMBAYARAN tetapi tidak ditemukan di sheet PEMBAYARAN. Periksa konsistensi dengan deteksiDivergensiPembayaran()."
      };
    }
    if (retryPembFound && retryPembStatus !== "DIBATALKAN") {
      return {
        success: false,
        status: "error",
        code: "LEDGER_MISMATCH",
        message: "Transaksi " + cleanNoTrx + " berstatus DIBATALKAN di RIWAYAT PEMBAYARAN tetapi masih berstatus '" + (retryPembStatus || "-") + "' di sheet PEMBAYARAN. Periksa konsistensi dengan deteksiDivergensiPembayaran()."
      };
    }
    return { success: true, alreadyProcessed: true, message: "Transaksi " + noTransaksi + " sudah dibatalkan." };
  }
  if (opts && opts.expectedJumlahBayar !== undefined && opts.expectedJumlahBayar !== null && opts.expectedJumlahBayar !== "") {
    var expCancelAmt = Number(opts.expectedJumlahBayar);
    if (!isFinite(expCancelAmt) || Math.round(jumlahBayar) !== Math.round(expCancelAmt)) {
      return {
        success: false,
        status: "error",
        code: "STALE_PAYMENT",
        message: "Nominal transaksi " + noTransaksi + " sudah berubah di server (saat ini Rp " + jumlahBayar + ", diharapkan Rp " + opts.expectedJumlahBayar + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  if (opts && opts.expectedMetode !== undefined && opts.expectedMetode !== null && String(opts.expectedMetode).trim() !== "") {
    if (oldMethod.toUpperCase() !== String(opts.expectedMetode).trim().toUpperCase()) {
      return {
        success: false,
        status: "error",
        code: "STALE_PAYMENT",
        message: "Metode transaksi " + noTransaksi + " sudah berubah di server (saat ini " + oldMethod + ", diharapkan " + opts.expectedMetode + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  var oldMethodUpper = oldMethod.toUpperCase();
  if (
    oldMethodUpper === "REVISI METER" ||
    oldMethodUpper === "REVISI PEMBAYARAN" ||
    oldMethodUpper === "PENYESUAIAN"
  ) {
    return {
      success: false,
      status: "error",
      message: "Entri internal dengan metode '" + oldMethod + "' tidak dapat dibatalkan melalui pembatalan pembayaran."
    };
  }

  var closedCheck = cekPeriodeTransaksiTertutup_(
    ss,
    txTanggal,
    noTransaksi,
    allowClosedPeriod === true,
    cleanAlasan
  );
  if (!closedCheck.ok) {
    return { success: false, status: "error", message: closedCheck.message };
  }

  var cancellerName = "Admin";
  if (sessionOrName && typeof sessionOrName === "object") {
    cancellerName = String(sessionOrName.namaLengkap || sessionOrName.username || "Admin").trim() || "Admin";
  } else if (sessionOrName) {
    cancellerName = String(sessionOrName).trim() || "Admin";
  }
  var cancelTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var cancelNote = "Dibatalkan oleh " + cancellerName + " (" + cancelTs + "): " + cleanAlasan;

  // T4-01: Identifikasi seluruh baris target & ambil snapshot in-memory SEBELUM mutasi multi-sheet.
  var paymentRowNum = -1;
  var dataPemb = sheetPembayaran.getDataRange().getValues();
  for (var pIdx = 1; pIdx < dataPemb.length; pIdx++) {
    if (String(dataPemb[pIdx][0]).trim() === cleanNoTrx) {
      paymentRowNum = pIdx + 1;
      if (String(dataPemb[pIdx][7] || "").trim().toUpperCase() === "DIBATALKAN") {
        return {
          success: false,
          status: "error",
          code: "POSSIBLE_PARTIAL_CANCEL",
          message: "Sheet PEMBAYARAN untuk " + cleanNoTrx + " sudah berstatus DIBATALKAN sementara RIWAYAT PEMBAYARAN belum tersinkron. Pembatalan dihentikan untuk mencegah pengembalian tunggakan ganda; jalankan deteksiDivergensiPembayaran() terlebih dahulu."
        };
      }
      break;
    }
  }
  if (paymentRowNum === -1 && oldMethod !== "PENYESUAIAN" && oldMethod !== "REVISI METER" && oldMethod !== "REVISI PEMBAYARAN") {
    return {
      success: false,
      status: "error",
      code: "MISSING_PAYMENT_ROW",
      message: "Baris transaksi " + cleanNoTrx + " tidak ditemukan di sheet PEMBAYARAN. Pembatalan dihentikan untuk mencegah ketidaksinkronan; jalankan deteksiDivergensiPembayaran() terlebih dahulu."
    };
  }

  var oldTunggakan = null;
  var updatedTunggakan = null;
  var newStatus = "";
  var customerFound = false;
  var custRowNum = -1;
  var targetIdUpper = String(idPelanggan).trim().toUpperCase();
  var dataPelanggan = sheetPelanggan.getDataRange().getValues();
  for (var j = 1; j < dataPelanggan.length; j++) {
    if (String(dataPelanggan[j][0]).trim().toUpperCase() === targetIdUpper) {
      customerFound = true;
      custRowNum = j + 1;
      var currentTunggakan = Number(dataPelanggan[j][3]) || 0;
      updatedTunggakan = currentTunggakan + jumlahBayar;
      newStatus = updatedTunggakan <= 0 ? "LUNAS" : "BELUM LUNAS";
      oldTunggakan = currentTunggakan;
      break;
    }
  }
  var isAdminCancelActor = Boolean(
    (sessionOrName && typeof sessionOrName === "object" &&
      String(sessionOrName.role || "").trim().toLowerCase() === "admin") ||
    (typeof sessionOrName === "string" &&
      (String(sessionOrName).trim().toLowerCase() === "admin sheet" || String(sessionOrName).trim().toLowerCase() === "admin"))
  );
  if (!customerFound && !isAdminCancelActor) {
    return { success: false, status: "error", message: "Pelanggan transaksi tidak ditemukan." };
  }

  var sheetInput = customerFound ? ss.getSheetByName("INPUT METER") : null;
  var inputRowNum = -1;
  var nextMeterStatus = "";
  if (customerFound && sheetInput && sheetInput.getLastRow() > 1) {
    var inputRows = sheetInput.getDataRange().getValues();
    for (var m = 1; m < inputRows.length; m++) {
      if (String(inputRows[m][0]).trim().toUpperCase() === targetIdUpper) {
        inputRowNum = m + 1;
        var meterRecorded = inputRows[m][3] !== "" && inputRows[m][3] !== null;
        nextMeterStatus = updatedTunggakan > 0 ? "BELUM LUNAS" : (meterRecorded ? "LUNAS" : "BELUM INPUT");
        break;
      }
    }
  }

  ensureRiwayatExtendedHeaders_(sheetRiwayat);
  var nextCatatan = existingCatatan ? (existingCatatan + " | " + cancelNote) : cancelNote;

  var cancelPembSnapshot = (sheetPembayaran && paymentRowNum !== -1)
    ? captureRangeValuesAndFormulasSafe_(sheetPembayaran.getRange(paymentRowNum, 8, 1, 2))
    : null;
  var cancelCustSnapshot = (customerFound && custRowNum !== -1)
    ? sheetPelanggan.getRange(custRowNum, 4, 1, 2).getValues()
    : null;
  var cancelInputSnapshot = null;
  if (sheetInput && inputRowNum !== -1) {
    var cInpRange = sheetInput.getRange(inputRowNum, 10);
    var cInpFormula = cInpRange.getFormulas ? cInpRange.getFormulas()[0][0] : "";
    cancelInputSnapshot = cInpFormula ? cInpFormula : cInpRange.getValue();
  }
  var cancelRiwayatGSnapshot = captureCellValueAndFormulaSafe_(sheetRiwayat.getRange(rRow, 7));
  var cancelRiwayatKSpan = captureCellValueAndFormulaSafe_(sheetRiwayat.getRange(rRow, 11));
  var cancelArchiveSnapshots = [];
  if (closedCheck.isClosedPeriod && closedCheck.txMonthKey) {
    cancelArchiveSnapshots = snapshotArsipTransaksiRows_(ss, closedCheck.txMonthKey, cleanNoTrx);
  }

  var cPembMutated = false;
  var cCustMutated = false;
  var cInputMutated = false;
  var cArchiveMutated = false;
  var cRiwayatMutated = false;
  try {
    if (sheetPembayaran && paymentRowNum !== -1) {
      cPembMutated = true;
      sheetPembayaran.getRange(paymentRowNum, 8, 1, 2).setValues([["DIBATALKAN", amanSel_(cancelNote)]]);
    }
    if (customerFound && custRowNum !== -1) {
      cCustMutated = true;
      sheetPelanggan.getRange(custRowNum, 4, 1, 2).setValues([[updatedTunggakan, newStatus]]);
      if (sheetInput && inputRowNum !== -1) {
        cInputMutated = true;
        sheetInput.getRange(inputRowNum, 10).setValue(nextMeterStatus);
      }
    }
    if (closedCheck.isClosedPeriod && closedCheck.txMonthKey) {
      cArchiveMutated = true;
      sinkronkanBarisArsipTransaksi_(ss, closedCheck.txMonthKey, cleanNoTrx, {
        metode: "DIBATALKAN",
        catatan: nextCatatan
      });
    }
    // JANGAN menimpa kolom H (nama kasir asli); simpan detail pembatalan di kolom K (CATATAN).
    // Tandai DIBATALKAN di RIWAYAT terakhir setelah pengembalian saldo/status selesai.
    cRiwayatMutated = true;
    sheetRiwayat.getRange(rRow, 7).setValue("DIBATALKAN");
    sheetRiwayat.getRange(rRow, 11).setValue(amanSel_(nextCatatan));
    SpreadsheetApp.flush();
  } catch (errCancelWrite) {
    var cancelRollbackErrors = [];
    if (cRiwayatMutated) {
      try {
        sheetRiwayat.getRange(rRow, 7).setValue(cancelRiwayatGSnapshot);
        sheetRiwayat.getRange(rRow, 11).setValue(cancelRiwayatKSpan);
      } catch (eRbCanRiw) {
        cancelRollbackErrors.push("RIWAYAT PEMBAYARAN: " + eRbCanRiw);
      }
    }
    if (cArchiveMutated && cancelArchiveSnapshots.length > 0) {
      var canArchErrs = restoreArsipTransaksiRows_(cancelArchiveSnapshots);
      for (var cae = 0; cae < canArchErrs.length; cae++) cancelRollbackErrors.push(canArchErrs[cae]);
    }
    if (cInputMutated && sheetInput && inputRowNum !== -1) {
      try { sheetInput.getRange(inputRowNum, 10).setValue(cancelInputSnapshot); } catch (eRbCanInp) {
        cancelRollbackErrors.push("INPUT METER: " + eRbCanInp);
      }
    }
    if (cCustMutated && cancelCustSnapshot && custRowNum !== -1) {
      try { sheetPelanggan.getRange(custRowNum, 4, 1, 2).setValues(cancelCustSnapshot); } catch (eRbCanCust) {
        cancelRollbackErrors.push("DATA PELANGGAN: " + eRbCanCust);
      }
    }
    if (cPembMutated && cancelPembSnapshot && sheetPembayaran && paymentRowNum !== -1) {
      try { sheetPembayaran.getRange(paymentRowNum, 8, 1, 2).setValues(cancelPembSnapshot); } catch (eRbCanPemb) {
        cancelRollbackErrors.push("PEMBAYARAN: " + eRbCanPemb);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eCanFlushRb) {}
    return {
      success: false,
      status: "error",
      code: "CANCEL_PAYMENT_FAILED",
      rollbackSucceeded: cancelRollbackErrors.length === 0,
      message: cancelRollbackErrors.length === 0
        ? "Pembatalan transaksi " + cleanNoTrx + " gagal saat menulis sheet (" + errCancelWrite + "). Seluruh perubahan telah dipulihkan."
        : "Pembatalan transaksi " + cleanNoTrx + " gagal (" + errCancelWrite + ") dan pemulihan sebagian gagal (" + cancelRollbackErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }

  var cancelMessage = customerFound
    ? "Transaksi " + noTransaksi + " (Rp " + jumlahBayar + ") berhasil dibatalkan dan tunggakan dikembalikan!"
    : "Transaksi " + noTransaksi + " (Rp " + jumlahBayar + ") berhasil dibatalkan. Peringatan: data master pelanggan (" + String(idPelanggan).trim() + ") sudah dihapus sehingga saldo tunggakan tidak dapat diperbarui.";
  
  return {
    success: true,
    missingCustomerWarning: !customerFound,
    message: cancelMessage,
    _audit: {
      entityType: "PAYMENT",
      entityId: String(noTransaksi).trim(),
      sebelum: {
        metode: oldMethod,
        kasir: oldKasir,
        jumlahBayar: jumlahBayar,
        tunggakanPelanggan: oldTunggakan
      },
      sesudah: {
        metode: "DIBATALKAN",
        kasir: oldKasir,
        tunggakanPelanggan: updatedTunggakan
      },
      alasan: cleanAlasan,
      meta: {
        idPelanggan: String(idPelanggan),
        customerFound: customerFound,
        customerMissing: !customerFound,
        cancelledBy: cancellerName,
        isClosedPeriod: closedCheck.isClosedPeriod,
        allowClosedPeriod: allowClosedPeriod === true,
        txMonthKey: closedCheck.txMonthKey
      }
    }
  };
}

/**
 * NW-20: Simpan nilai sel/rumus dengan aman agar teks catatan berawalan =, +, -, atau @
 * tidak dievaluasi menjadi rumus saat rollback.
 */
function sanitizeRollbackCell_(val, formula) {
  if (formula) return formula;
  if (typeof val === "string" && /^[=+\-@]/.test(val)) {
    return typeof amanSel_ === "function" ? amanSel_(val) : ("'" + val);
  }
  return val;
}

function captureCellValueAndFormulaSafe_(range) {
  var val = range.getValue();
  var formula = range.getFormulas ? range.getFormulas()[0][0] : "";
  return sanitizeRollbackCell_(val, formula);
}

function captureRangeValuesAndFormulasSafe_(range) {
  var vals = range.getValues();
  var formulas = range.getFormulas ? range.getFormulas() : null;
  var out = [];
  for (var r = 0; r < vals.length; r++) {
    var rowOut = [];
    for (var c = 0; c < vals[r].length; c++) {
      var f = formulas && formulas[r] ? formulas[r][c] : "";
      rowOut.push(sanitizeRollbackCell_(vals[r][c], f));
    }
    out.push(rowOut);
  }
  return out;
}

function snapshotArsipTransaksiRows_(ss, txMonthKey, noTransaksi) {
  var snapshots = [];
  if (!ss || !txMonthKey || !noTransaksi) return snapshots;
  if (typeof periodToMonthKeySheet !== "function") return snapshots;
  var prefix = "ARSIP TRANSAKSI ";
  var targetTx = String(noTransaksi).trim();
  var allSheets = ss.getSheets();
  for (var i = 0; i < allSheets.length; i++) {
    var sh = allSheets[i];
    var sName = sh.getName();
    if (sName.indexOf(prefix) !== 0) continue;
    var rawPeriode = sName.slice(prefix.length).trim();
    if (periodToMonthKeySheet(rawPeriode) !== txMonthKey) continue;
    if (sh.getLastRow() < 2) continue;
    var rows = sh.getDataRange().getValues();
    var maxCols = sh.getMaxColumns();
    for (var r = 1; r < rows.length; r++) {
      if (String(rows[r][0]).trim() !== targetTx) continue;
      var targetRow = r + 1;
      snapshots.push({
        sheet: sh,
        sheetName: sName,
        row: targetRow,
        efg: captureRangeValuesAndFormulasSafe_(sh.getRange(targetRow, 5, 1, 3)),
        hasColK: maxCols >= 11,
        colK: maxCols >= 11 ? captureCellValueAndFormulaSafe_(sh.getRange(targetRow, 11)) : null
      });
      break;
    }
  }
  return snapshots;
}

function restoreArsipTransaksiRows_(snapshots) {
  var errors = [];
  for (var i = 0; i < snapshots.length; i++) {
    var snap = snapshots[i];
    try {
      snap.sheet.getRange(snap.row, 5, 1, 3).setValues(snap.efg);
      if (snap.hasColK) {
        snap.sheet.getRange(snap.row, 11).setValue(snap.colK);
      }
    } catch (eRbArch) {
      errors.push(snap.sheetName + ": " + eRbArch);
    }
  }
  return errors;
}

/**
 * T7-01 + NW-18: Helper deteksi divergensi READ-ONLY antara sheet PEMBAYARAN dan RIWAYAT PEMBAYARAN.
 * Tidak menulis/memperbaiki data apa pun secara otomatis.
 */
function deteksiDivergensiPembayaran() {
  function parseStrictAmount_(raw) {
    if (raw === undefined || raw === null || raw === "") {
      return { ok: true, value: 0 };
    }
    if (typeof raw === "number") {
      return isFinite(raw) ? { ok: true, value: raw } : { ok: false, value: NaN };
    }
    if (typeof raw === "string") {
      var trimmed = raw.trim();
      if (trimmed === "") return { ok: true, value: 0 };
      if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return { ok: false, value: NaN };
      var parsed = Number(trimmed);
      return isFinite(parsed) ? { ok: true, value: parsed } : { ok: false, value: NaN };
    }
    return { ok: false, value: NaN };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
  var checkedAt = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  if (!sheetRiwayat || !sheetPembayaran) {
    return {
      success: false,
      readOnly: true,
      ok: false,
      checkedAt: checkedAt,
      message: "Sheet PEMBAYARAN atau RIWAYAT PEMBAYARAN tidak ditemukan."
    };
  }

  var riwayatRows = sheetRiwayat.getDataRange().getValues();
  var pembayaranRows = sheetPembayaran.getDataRange().getValues();
  var riwayatMap = {};
  var pembayaranMap = {};
  var duplicatesInRiwayat = [];
  var duplicatesInPembayaran = [];
  var invalidAmounts = [];
  var balanceMismatches = [];

  for (var r = 1; r < riwayatRows.length; r++) {
    var rNo = String(riwayatRows[r][0] || "").trim();
    if (!rNo) continue;
    var rBayarCheck = parseStrictAmount_(riwayatRows[r][4]);
    var rSisaCheck = parseStrictAmount_(riwayatRows[r][5]);
    if (!rBayarCheck.ok) {
      invalidAmounts.push({ sheet: "RIWAYAT PEMBAYARAN", row: r + 1, noTransaksi: rNo, field: "jumlahBayar", rawValue: riwayatRows[r][4] });
    }
    if (!rSisaCheck.ok) {
      invalidAmounts.push({ sheet: "RIWAYAT PEMBAYARAN", row: r + 1, noTransaksi: rNo, field: "sisaTunggakan", rawValue: riwayatRows[r][5] });
    }
    var rEntry = {
      row: r + 1,
      noTransaksi: rNo,
      tanggal: String(riwayatRows[r][1] || ""),
      idPelanggan: String(riwayatRows[r][2] || "").trim(),
      idPelangganUpper: String(riwayatRows[r][2] || "").trim().toUpperCase(),
      jumlahBayarValid: rBayarCheck.ok,
      jumlahBayar: rBayarCheck.ok ? rBayarCheck.value : 0,
      sisaTunggakanValid: rSisaCheck.ok,
      sisaTunggakan: rSisaCheck.ok ? rSisaCheck.value : 0,
      metode: String(riwayatRows[r][6] || "").trim(),
      metodeUpper: String(riwayatRows[r][6] || "").trim().toUpperCase()
    };
    var rMetodeUpperTmp = String(riwayatRows[r][6] || "").trim().toUpperCase();
    if (rBayarCheck.ok && (rMetodeUpperTmp === "TUNAI" || rMetodeUpperTmp === "TRANSFER") && rBayarCheck.value < 0) {
      invalidAmounts.push({ sheet: "RIWAYAT PEMBAYARAN", row: r + 1, noTransaksi: rNo, field: "jumlahBayar", reason: "NEGATIVE_PAYMENT", rawValue: riwayatRows[r][4] });
    }
    if (riwayatMap[rNo]) {
      duplicatesInRiwayat.push({ noTransaksi: rNo, firstRow: riwayatMap[rNo].row, duplicateRow: rEntry.row });
    } else {
      riwayatMap[rNo] = rEntry;
    }
  }

  for (var p = 1; p < pembayaranRows.length; p++) {
    var pNo = String(pembayaranRows[p][0] || "").trim();
    if (!pNo) continue;
    var pTotalCheck = parseStrictAmount_(pembayaranRows[p][4]);
    var pBayarCheck = parseStrictAmount_(pembayaranRows[p][5]);
    var pSisaCheck = parseStrictAmount_(pembayaranRows[p][6]);
    if (!pTotalCheck.ok) {
      invalidAmounts.push({ sheet: "PEMBAYARAN", row: p + 1, noTransaksi: pNo, field: "totalTagihan", rawValue: pembayaranRows[p][4] });
    }
    if (!pBayarCheck.ok) {
      invalidAmounts.push({ sheet: "PEMBAYARAN", row: p + 1, noTransaksi: pNo, field: "jumlahBayar", rawValue: pembayaranRows[p][5] });
    }
    if (!pSisaCheck.ok) {
      invalidAmounts.push({ sheet: "PEMBAYARAN", row: p + 1, noTransaksi: pNo, field: "sisaTunggakan", rawValue: pembayaranRows[p][6] });
    }
    var pEntry = {
      row: p + 1,
      noTransaksi: pNo,
      tanggal: String(pembayaranRows[p][1] || ""),
      idPelanggan: String(pembayaranRows[p][2] || "").trim(),
      idPelangganUpper: String(pembayaranRows[p][2] || "").trim().toUpperCase(),
      totalTagihanValid: pTotalCheck.ok,
      totalTagihan: pTotalCheck.ok ? pTotalCheck.value : 0,
      jumlahBayarValid: pBayarCheck.ok,
      jumlahBayar: pBayarCheck.ok ? pBayarCheck.value : 0,
      sisaTunggakanValid: pSisaCheck.ok,
      sisaTunggakan: pSisaCheck.ok ? pSisaCheck.value : 0,
      statusPembayaran: String(pembayaranRows[p][7] || "").trim(),
      statusUpper: String(pembayaranRows[p][7] || "").trim().toUpperCase()
    };
    if (
      pEntry.statusUpper !== "DIBATALKAN" &&
      pEntry.statusUpper !== "PENYESUAIAN" &&
      pEntry.totalTagihanValid &&
      pEntry.jumlahBayarValid &&
      pEntry.sisaTunggakanValid
    ) {
      if (pEntry.jumlahBayar < 0) {
        invalidAmounts.push({ sheet: "PEMBAYARAN", row: p + 1, noTransaksi: pNo, field: "jumlahBayar", reason: "NEGATIVE_PAYMENT", rawValue: pembayaranRows[p][5] });
      }
      if (Math.abs(Math.round(pEntry.totalTagihan) - Math.round(pEntry.jumlahBayar + pEntry.sisaTunggakan)) > 1) {
        balanceMismatches.push({
          sheet: "PEMBAYARAN",
          row: p + 1,
          noTransaksi: pNo,
          issue: "TOTAL_VS_PAID_PLUS_REMAINING",
          totalTagihan: pEntry.totalTagihan,
          jumlahBayar: pEntry.jumlahBayar,
          sisaTunggakan: pEntry.sisaTunggakan
        });
      }
    }
    if (pembayaranMap[pNo]) {
      duplicatesInPembayaran.push({ noTransaksi: pNo, firstRow: pembayaranMap[pNo].row, duplicateRow: pEntry.row });
    } else {
      pembayaranMap[pNo] = pEntry;
    }
  }

  var missingInPembayaran = [];
  var missingInRiwayat = [];
  var idPelangganMismatches = [];
  var amountMismatches = [];
  var remainingMismatches = [];
  var statusMismatches = [];

  for (var rKey in riwayatMap) {
    if (!Object.prototype.hasOwnProperty.call(riwayatMap, rKey)) continue;
    var rItem = riwayatMap[rKey];
    var isInternalAuditOnly = rItem.metodeUpper === "REVISI METER" || rItem.metodeUpper === "REVISI PEMBAYARAN";
    var pItem = pembayaranMap[rKey];
    if (!pItem) {
      if (!isInternalAuditOnly) {
        missingInPembayaran.push({
          noTransaksi: rItem.noTransaksi,
          riwayatRow: rItem.row,
          metode: rItem.metode,
          jumlahBayar: rItem.jumlahBayar
        });
      }
      continue;
    }
    if (rItem.idPelangganUpper !== pItem.idPelangganUpper) {
      idPelangganMismatches.push({
        noTransaksi: rItem.noTransaksi,
        riwayatRow: rItem.row,
        pembayaranRow: pItem.row,
        riwayatIdPelanggan: rItem.idPelanggan,
        pembayaranIdPelanggan: pItem.idPelanggan
      });
    }
    if (rItem.jumlahBayarValid && pItem.jumlahBayarValid && Math.round(rItem.jumlahBayar) !== Math.round(pItem.jumlahBayar)) {
      amountMismatches.push({
        noTransaksi: rItem.noTransaksi,
        riwayatRow: rItem.row,
        pembayaranRow: pItem.row,
        riwayatJumlahBayar: rItem.jumlahBayar,
        pembayaranJumlahBayar: pItem.jumlahBayar
      });
    }
    if (rItem.sisaTunggakanValid && pItem.sisaTunggakanValid && Math.round(rItem.sisaTunggakan) !== Math.round(pItem.sisaTunggakan)) {
      remainingMismatches.push({
        noTransaksi: rItem.noTransaksi,
        riwayatRow: rItem.row,
        pembayaranRow: pItem.row,
        riwayatSisaTunggakan: rItem.sisaTunggakan,
        pembayaranSisaTunggakan: pItem.sisaTunggakan
      });
    }
    var rCancelled = rItem.metodeUpper === "DIBATALKAN";
    var pCancelled = pItem.statusUpper === "DIBATALKAN";
    var rAdj = rItem.metodeUpper === "PENYESUAIAN";
    var pAdj = pItem.statusUpper === "PENYESUAIAN";
    var statusInconsistentWithRemaining = (
      !pCancelled &&
      !pAdj &&
      pItem.sisaTunggakanValid &&
      (
        (pItem.statusUpper === "LUNAS" && pItem.sisaTunggakan > 0) ||
        (pItem.statusUpper === "CICILAN" && pItem.sisaTunggakan <= 0)
      )
    );
    if (rCancelled !== pCancelled || rAdj !== pAdj || statusInconsistentWithRemaining) {
      statusMismatches.push({
        noTransaksi: rItem.noTransaksi,
        riwayatRow: rItem.row,
        pembayaranRow: pItem.row,
        riwayatMetode: rItem.metode,
        pembayaranStatus: pItem.statusPembayaran,
        pembayaranSisaTunggakan: pItem.sisaTunggakan
      });
    }
  }

  for (var pKey in pembayaranMap) {
    if (!Object.prototype.hasOwnProperty.call(pembayaranMap, pKey)) continue;
    if (!riwayatMap[pKey]) {
      var orphanP = pembayaranMap[pKey];
      missingInRiwayat.push({
        noTransaksi: orphanP.noTransaksi,
        pembayaranRow: orphanP.row,
        statusPembayaran: orphanP.statusPembayaran,
        jumlahBayar: orphanP.jumlahBayar
      });
    }
  }

  var formulaErrorPattern_ = /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|ERROR!)$/i;
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var duplicateCustomerIds = [];
  var duplicateMeterIds = [];
  var missingInInputMeter = [];
  var orphanInputMeterRows = [];
  var formulaErrors = [];

  var pelangganMap = {};
  var meterMap = {};
  if (sheetPelanggan) {
    var custRowsDiv = sheetPelanggan.getDataRange().getValues();
    for (var cd = 1; cd < custRowsDiv.length; cd++) {
      var cRawId = String(custRowsDiv[cd][0] || "").trim();
      if (!cRawId) continue;
      for (var cCol = 0; cCol < Math.min(5, custRowsDiv[cd].length); cCol++) {
        var cCellStr = String(custRowsDiv[cd][cCol] === null || custRowsDiv[cd][cCol] === undefined ? "" : custRowsDiv[cd][cCol]).trim();
        if (formulaErrorPattern_.test(cCellStr)) {
          formulaErrors.push({ sheet: "DATA PELANGGAN", row: cd + 1, col: cCol + 1, idPelanggan: cRawId, rawValue: cCellStr });
        }
      }
      var cKeyDiv = cRawId.toUpperCase();
      if (pelangganMap[cKeyDiv]) {
        duplicateCustomerIds.push({ idPelanggan: cRawId, firstRow: pelangganMap[cKeyDiv].row, duplicateRow: cd + 1 });
      } else {
        var cTunggakanCheck = parseStrictAmount_(custRowsDiv[cd][3]);
        var cStatusDiv = String(custRowsDiv[cd][4] || "").trim().toUpperCase();
        pelangganMap[cKeyDiv] = {
          row: cd + 1,
          idPelanggan: cRawId,
          tunggakan: cTunggakanCheck.ok ? cTunggakanCheck.value : 0,
          tunggakanValid: cTunggakanCheck.ok,
          status: cStatusDiv
        };
        if (!cTunggakanCheck.ok) {
          invalidAmounts.push({ sheet: "DATA PELANGGAN", row: cd + 1, idPelanggan: cRawId, field: "tunggakan", rawValue: custRowsDiv[cd][3] });
        } else if (
          (cTunggakanCheck.value > 0 && cStatusDiv === "LUNAS") ||
          (cTunggakanCheck.value <= 0 && cStatusDiv === "BELUM LUNAS")
        ) {
          balanceMismatches.push({
            sheet: "DATA PELANGGAN",
            row: cd + 1,
            idPelanggan: cRawId,
            issue: "STATUS_VS_TUNGGAKAN",
            tunggakan: cTunggakanCheck.value,
            status: cStatusDiv
          });
        }
      }
    }
  }

  if (sheetInput) {
    var inputRowsDiv = sheetInput.getDataRange().getValues();
    for (var id = 1; id < inputRowsDiv.length; id++) {
      var mRawId = String(inputRowsDiv[id][0] || "").trim();
      if (!mRawId) continue;
      for (var mCol = 0; mCol < Math.min(10, inputRowsDiv[id].length); mCol++) {
        var mCellStr = String(inputRowsDiv[id][mCol] === null || inputRowsDiv[id][mCol] === undefined ? "" : inputRowsDiv[id][mCol]).trim();
        if (formulaErrorPattern_.test(mCellStr)) {
          formulaErrors.push({ sheet: "INPUT METER", row: id + 1, col: mCol + 1, idPelanggan: mRawId, rawValue: mCellStr });
        }
      }
      var mKeyDiv = mRawId.toUpperCase();
      if (meterMap[mKeyDiv]) {
        duplicateMeterIds.push({ idPelanggan: mRawId, firstRow: meterMap[mKeyDiv].row, duplicateRow: id + 1 });
        continue;
      }
      meterMap[mKeyDiv] = { row: id + 1, idPelanggan: mRawId };
      if (sheetPelanggan && !pelangganMap[mKeyDiv]) {
        orphanInputMeterRows.push({ idPelanggan: mRawId, inputRow: id + 1 });
      }
      var mLaluChk = parseStrictAmount_(inputRowsDiv[id][2]);
      var mKiniRawDiv = inputRowsDiv[id][3];
      var hasKiniDiv = mKiniRawDiv !== "" && mKiniRawDiv !== null && mKiniRawDiv !== undefined;
      var mKiniChk = hasKiniDiv ? parseStrictAmount_(mKiniRawDiv) : { ok: true, value: NaN };
      var mPakaiChk = parseStrictAmount_(inputRowsDiv[id][4]);
      var mTarifChk = parseStrictAmount_(inputRowsDiv[id][5]);
      var mBiayaChk = parseStrictAmount_(inputRowsDiv[id][6]);
      var mTunggakanLaluChk = parseStrictAmount_(inputRowsDiv[id][7]);
      var mTotalChk = parseStrictAmount_(inputRowsDiv[id][8]);
      if (hasKiniDiv && mLaluChk.ok && mKiniChk.ok) {
        var expectedPakai = Math.max(0, mKiniChk.value - mLaluChk.value);
        if (mPakaiChk.ok && Math.abs(mPakaiChk.value - expectedPakai) > 1) {
          balanceMismatches.push({
            sheet: "INPUT METER",
            row: id + 1,
            idPelanggan: mRawId,
            issue: "PEMAKAIAN_MISMATCH",
            recorded: mPakaiChk.value,
            expected: expectedPakai
          });
        }
        if (mTarifChk.ok && mBiayaChk.ok) {
          var expectedBiaya = Math.round(expectedPakai * mTarifChk.value);
          if (Math.abs(mBiayaChk.value - expectedBiaya) > 1) {
            balanceMismatches.push({
              sheet: "INPUT METER",
              row: id + 1,
              idPelanggan: mRawId,
              issue: "BIAYA_AIR_MISMATCH",
              recorded: mBiayaChk.value,
              expected: expectedBiaya
            });
          }
          if (mTunggakanLaluChk.ok && mTotalChk.ok) {
            var expectedTotal = Math.round(expectedBiaya + mTunggakanLaluChk.value);
            if (Math.abs(mTotalChk.value - expectedTotal) > 1) {
              balanceMismatches.push({
                sheet: "INPUT METER",
                row: id + 1,
                idPelanggan: mRawId,
                issue: "TOTAL_TAGIHAN_MISMATCH",
                recorded: mTotalChk.value,
                expected: expectedTotal
              });
            }
          }
        }
      }
      var mStatusRawDiv = inputRowsDiv[id][9];
      var mStatusDiv = String(mStatusRawDiv === null || mStatusRawDiv === undefined ? "" : mStatusRawDiv).trim().toUpperCase();
      if (
        pelangganMap[mKeyDiv] &&
        pelangganMap[mKeyDiv].tunggakanValid &&
        !formulaErrorPattern_.test(mStatusDiv)
      ) {
        var expectedMeterStatus = hasKiniDiv
          ? (pelangganMap[mKeyDiv].tunggakan > 0 ? "BELUM LUNAS" : "LUNAS")
          : (pelangganMap[mKeyDiv].tunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT");
        if (mStatusDiv !== expectedMeterStatus) {
          balanceMismatches.push({
            sheet: "INPUT METER",
            row: id + 1,
            idPelanggan: mRawId,
            issue: "INPUT_METER_STATUS_MISMATCH",
            recorded: mStatusDiv,
            expected: expectedMeterStatus,
            tunggakan: pelangganMap[mKeyDiv].tunggakan,
            hasMeterKini: hasKiniDiv
          });
        }
      }
    }
    if (sheetPelanggan) {
      for (var pCustKey in pelangganMap) {
        if (!Object.prototype.hasOwnProperty.call(pelangganMap, pCustKey)) continue;
        if (!meterMap[pCustKey]) {
          missingInInputMeter.push({
            idPelanggan: pelangganMap[pCustKey].idPelanggan,
            customerRow: pelangganMap[pCustKey].row
          });
        }
      }
    }
  }

  var totalIssues =
    missingInPembayaran.length +
    missingInRiwayat.length +
    idPelangganMismatches.length +
    invalidAmounts.length +
    amountMismatches.length +
    remainingMismatches.length +
    statusMismatches.length +
    duplicatesInRiwayat.length +
    duplicatesInPembayaran.length +
    duplicateCustomerIds.length +
    duplicateMeterIds.length +
    missingInInputMeter.length +
    orphanInputMeterRows.length +
    formulaErrors.length +
    balanceMismatches.length;

  return {
    success: true,
    readOnly: true,
    ok: totalIssues === 0,
    checkedAt: checkedAt,
    summary: {
      riwayatCount: Object.keys(riwayatMap).length,
      pembayaranCount: Object.keys(pembayaranMap).length,
      customerCount: Object.keys(pelangganMap).length,
      inputMeterCount: Object.keys(meterMap).length,
      missingInPembayaran: missingInPembayaran.length,
      missingInRiwayat: missingInRiwayat.length,
      idPelangganMismatches: idPelangganMismatches.length,
      invalidAmounts: invalidAmounts.length,
      amountMismatches: amountMismatches.length,
      remainingMismatches: remainingMismatches.length,
      statusMismatches: statusMismatches.length,
      duplicatesInRiwayat: duplicatesInRiwayat.length,
      duplicatesInPembayaran: duplicatesInPembayaran.length,
      duplicateCustomerIds: duplicateCustomerIds.length,
      duplicateMeterIds: duplicateMeterIds.length,
      missingInInputMeter: missingInInputMeter.length,
      orphanInputMeterRows: orphanInputMeterRows.length,
      formulaErrors: formulaErrors.length,
      balanceMismatches: balanceMismatches.length,
      totalIssues: totalIssues
    },
    missingInPembayaran: missingInPembayaran,
    missingInRiwayat: missingInRiwayat,
    idPelangganMismatches: idPelangganMismatches,
    invalidAmounts: invalidAmounts,
    amountMismatches: amountMismatches,
    remainingMismatches: remainingMismatches,
    statusMismatches: statusMismatches,
    duplicatesInRiwayat: duplicatesInRiwayat,
    duplicatesInPembayaran: duplicatesInPembayaran,
    duplicateCustomerIds: duplicateCustomerIds,
    duplicateMeterIds: duplicateMeterIds,
    missingInInputMeter: missingInInputMeter,
    orphanInputMeterRows: orphanInputMeterRows,
    formulaErrors: formulaErrors,
    balanceMismatches: balanceMismatches
  };
}

function rekonsiliasiKas(targetKas, keterangan, petugas, requestedNoTransaksi, kategori, kasirUsername, konfirmasiSelisihBesar, expectedTotalKasTercatat) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetRiwayat) throw new Error("Sheet RIWAYAT PEMBAYARAN tidak ditemukan!");
  var sheetPembayaranRek = ss.getSheetByName("PEMBAYARAN");
  if (!sheetPembayaranRek) {
    return {
      success: false,
      status: "error",
      code: "MISSING_PAYMENT_SHEET",
      message: "Sheet PEMBAYARAN tidak ditemukan! Rekonsiliasi kas dihentikan untuk mencegah ketidaksinkronan."
    };
  }

  var data = sheetRiwayat.getDataRange().getValues();
  var noTransaksi = String(requestedNoTransaksi || "").trim();
  if (noTransaksi && !/^REKONSILIASI-[A-Za-z0-9-]{8,80}$/.test(noTransaksi)) {
    return { success: false, status: "error", message: "ID rekonsiliasi tidak valid." };
  }
  if (noTransaksi) {
    for (var known = 1; known < data.length; known++) {
      if (String(data[known][0]).trim() === noTransaksi) {
        ensureReconciliationPaymentRow(
          ss,
          noTransaksi,
          formatTanggalSheet(data[known][1]),
          Number(data[known][4]) || 0,
          String(data[known][10] || data[known][7] || "Rekonsiliasi kas"),
          String(data[known][6] || "").toUpperCase() === "DIBATALKAN"
        );
        return { success: true, alreadyProcessed: true, noTransaksi: noTransaksi, message: "Rekonsiliasi sudah dicatat sebelumnya." };
      }
    }
  }

  targetKas = Number(targetKas);
  if (!isFinite(targetKas) || targetKas < 0 || Math.floor(targetKas) !== targetKas) {
    return { success: false, status: "error", message: "Jumlah kas fisik harus berupa bilangan bulat Rupiah >= 0." };
  }
  var cleanKategori = String(kategori || "").trim();
  if (cleanKategori.length < 2) {
    return { success: false, status: "error", message: "Kategori rekonsiliasi wajib dipilih atau diisi minimal 2 karakter." };
  }
  var alasanCheck = validasiAlasanMin_(keterangan, 10, "Alasan rekonsiliasi kas");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var sheetSetting = ss.getSheetByName("SETTING");
  var activePeriod = sheetSetting ? formatPeriodeCode(sheetSetting.getRange("B3").getValue()) : "";
  var activeMonthKey = periodToMonthKeySheet(activePeriod);

  // Gunakan waktu server (Asia/Jakarta); jika bulan server berbeda dari SETTING!B3, gunakan tanggal akhir periode aktif
  var nowDate = new Date();
  var serverNowTs = Utilities.formatDate(nowDate, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var serverMonthKey = serverNowTs.slice(0, 7);
  var sumMonthKey = activeMonthKey || serverMonthKey;
  var rekTanggal = serverNowTs;
  if (activeMonthKey && /^\d{4}-\d{2}$/.test(activeMonthKey) && serverMonthKey !== activeMonthKey) {
    var apParts = activeMonthKey.split("-");
    var apYear = parseInt(apParts[0], 10);
    var apMonth = parseInt(apParts[1], 10);
    var lastDayOfActive = new Date(apYear, apMonth, 0).getDate();
    rekTanggal = activeMonthKey + "-" + ("0" + lastDayOfActive).slice(-2) + " 23:59:59";
  }

  var totalKasTercatat = 0;
  for (var i = 1; i < data.length; i++) {
    var method = String(data[i][6] || "").trim().toUpperCase();
    var txMonthKey = getTxMonthKeySheet(data[i][1], data[i][0]);
    if (method !== "DIBATALKAN" && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN" &&
        (!sumMonthKey || txMonthKey === sumMonthKey)) {
      totalKasTercatat += Number(data[i][4]) || 0;
    }
  }
  
  // AMS-05: tolak rekonsiliasi jika total kas tercatat di server berubah sejak dihitung di perangkat.
  if (expectedTotalKasTercatat !== undefined && expectedTotalKasTercatat !== null && expectedTotalKasTercatat !== "") {
    var expectedKasNum = Number(expectedTotalKasTercatat);
    if (!isFinite(expectedKasNum) || expectedKasNum !== totalKasTercatat) {
      return {
        success: false,
        status: "error",
        code: "CASH_CHANGED",
        serverTotalKas: totalKasTercatat,
        message: "Total kas tercatat telah berubah di server (sekarang Rp " + totalKasTercatat + ", sebelumnya Rp " + expectedTotalKasTercatat + "). Muat ulang data lalu hitung ulang rekonsiliasi."
      };
    }
  }

  var selisih = targetKas - totalKasTercatat;
  if (selisih === 0) {
    return { success: true, alreadyProcessed: true, message: "Kas sudah seimbang sempurna pada Rp " + targetKas };
  }

  var rawBatasSelisih = sheetSetting ? sheetSetting.getRange("B9").getValue() : "";
  var parsedBatasSelisih = (rawBatasSelisih === "" || rawBatasSelisih === null || rawBatasSelisih === undefined)
    ? NaN
    : Number(rawBatasSelisih);
  var batasSelisih = (isFinite(parsedBatasSelisih) && parsedBatasSelisih >= 0)
    ? Math.round(parsedBatasSelisih)
    : 50000;
  if (Math.abs(selisih) > batasSelisih && (konfirmasiSelisihBesar !== true || cleanAlasan.length < 15)) {
    return {
      success: false,
      status: "error",
      code: "RECON_LIMIT",
      message: "Selisih rekonsiliasi melebihi batas toleransi (Rp " + batasSelisih + "). Diperlukan konfirmasi khusus dan alasan minimal 15 karakter."
    };
  }
  
  var rekStamp = Utilities.formatDate(nowDate, "Asia/Jakarta", "yyyyMMdd-HHmmss");
  noTransaksi = noTransaksi || "REKONSILIASI-" + rekStamp + "-" + Utilities.getUuid().slice(0, 8);
  var cleanPetugas = String(petugas || "Admin").trim() || "Admin";
  var catatanGabung = "[" + cleanKategori + "] " + cleanAlasan;

  ensureRiwayatExtendedHeaders_(sheetRiwayat);
  var lastRekRow = -1;
  var rekPembExistedBefore = false;
  var existingPembRows = sheetPembayaranRek.getDataRange().getValues();
  for (var ep = 1; ep < existingPembRows.length; ep++) {
    if (String(existingPembRows[ep][0]).trim() === noTransaksi) {
      rekPembExistedBefore = true;
      break;
    }
  }
  try {
    sheetRiwayat.appendRow([
      amanSel_(noTransaksi),
      rekTanggal,
      "SYS",
      "Sistem Rekonsiliasi Kas",
      selisih,
      0,
      "PENYESUAIAN",
      amanSel_(cleanPetugas),
      serverNowTs,
      "",
      amanSel_(catatanGabung),
      amanSel_(String(kasirUsername || ""))
    ]);
    lastRekRow = sheetRiwayat.getLastRow();
    sheetRiwayat.getRange(lastRekRow, 2).setNumberFormat("@").setValue(rekTanggal);
    sheetRiwayat.getRange(lastRekRow, 9).setNumberFormat("@").setValue(serverNowTs);
    sheetRiwayat.getRange(lastRekRow, 10).setNumberFormat("@").setValue("");
    ensureReconciliationPaymentRow(ss, noTransaksi, rekTanggal, selisih, catatanGabung, false);
    SpreadsheetApp.flush();
  } catch (errRecon) {
    var reconRbErrors = [];
    if (lastRekRow > 1) {
      try {
        var addedRekId = String(sheetRiwayat.getRange(lastRekRow, 1).getValue() || "").trim();
        if (addedRekId === noTransaksi) {
          sheetRiwayat.deleteRow(lastRekRow);
        }
      } catch (eRbRek) {
        reconRbErrors.push("RIWAYAT PEMBAYARAN: " + eRbRek);
      }
    }
    if (!rekPembExistedBefore) {
      try {
        var pembLastAfter = sheetPembayaranRek.getLastRow();
        if (pembLastAfter >= 2) {
          var pembIdsAfter = sheetPembayaranRek.getRange(2, 1, pembLastAfter - 1, 1).getValues();
          for (var rpDel = pembIdsAfter.length - 1; rpDel >= 0; rpDel--) {
            if (String(pembIdsAfter[rpDel][0] || "").trim() === noTransaksi) {
              sheetPembayaranRek.deleteRow(rpDel + 2);
            }
          }
        }
      } catch (eRbPemb) {
        reconRbErrors.push("PEMBAYARAN: " + eRbPemb);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushRbRek) {}
    var reconRbOk = reconRbErrors.length === 0;
    return {
      success: false,
      status: "error",
      code: "RECON_FAILED",
      rollbackSucceeded: reconRbOk,
      message: reconRbOk
        ? "Rekonsiliasi kas gagal disimpan (" + errRecon + "). Perubahan pada RIWAYAT PEMBAYARAN dan PEMBAYARAN telah dipulihkan."
        : "Rekonsiliasi kas gagal (" + errRecon + ") dan pemulihan sebagian gagal (" + reconRbErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }
  
  return {
    success: true,
    noTransaksi: noTransaksi,
    jumlahBayar: selisih,
    message: "Rekonsiliasi berhasil dicatat! Kas disesuaikan sebesar Rp " + selisih + " menuju Rp " + targetKas,
    _audit: {
      entityType: "RECONCILIATION",
      entityId: noTransaksi,
      sebelum: { totalKasTercatat: totalKasTercatat },
      sesudah: { targetKas: targetKas, selisih: selisih, kategori: cleanKategori },
      alasan: cleanAlasan,
      meta: {
        kategori: cleanKategori,
        catatan: catatanGabung,
        serverTs: rekTanggal,
        period: sumMonthKey,
        batasSelisih: batasSelisih,
        konfirmasiSelisihBesar: konfirmasiSelisihBesar === true
      }
    }
  };
}

function ensureReconciliationPaymentRow(ss, noTransaksi, tanggal, jumlah, keterangan, isCancelled) {
  var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
  if (!sheetPembayaran) {
    throw new Error("Sheet PEMBAYARAN tidak ditemukan!");
  }
  var rows = sheetPembayaran.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(noTransaksi).trim()) return;
  }
  sheetPembayaran.appendRow([
    amanSel_(noTransaksi),
    tanggal,
    "SYS",
    "Sistem Rekonsiliasi Kas",
    0,
    jumlah,
    0,
    isCancelled ? "DIBATALKAN" : "PENYESUAIAN",
    amanSel_(isCancelled ? "Dibatalkan: " + keterangan : keterangan)
  ]);
  sheetPembayaran.getRange(sheetPembayaran.getLastRow(), 2).setNumberFormat("@").setValue(tanggal);
}

function konfirmasiTutupPeriode() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.alert(
    "⚠️ PERINGATAN TUTUP PERIODE BULANAN",
    "Apakah Anda yakin ingin melakukan pergantian periode bulanan?\n\n" +
    "- Meter Kini saat ini akan dijadikan Meter Awal bulan depan.\n" +
    "- Sisa tagihan belum lunas akan diakumulasikan menjadi Tunggakan.\n" +
    "- Sheet Input Meter akan direset untuk pencatatan periode baru.\n\n" +
    "PENTING (Pemeriksaan Perangkat):\n" +
    "- Menu Spreadsheet ini TIDAK dapat memeriksa antrean offline di HP/browser petugas lain.\n" +
    "- Pastikan seluruh perangkat sudah online dengan 0 antrean offline, 0 aksi ditolak, dan tidak ada pengajuan revisi pending.\n" +
    "- Disarankan menutup periode melalui aplikasi web agar pemeriksaan perangkat berjalan otomatis.",
    ui.ButtonSet.YES_NO
  );
  
  if (res === ui.Button.YES) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) {
      ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
      return;
    }
    try {
      eksekusiTutupPeriode();
      ui.alert("✅ Sukses Tutup Periode!", "Pergantian periode bulanan berhasil diselesaikan.", ui.ButtonSet.OK);
    } catch (errTutup) {
      ui.alert("❌ Gagal", errTutup.message || String(errTutup), ui.ButtonSet.OK);
    } finally {
      lock.releaseLock();
    }
  }
}

function arsipkanPeriode(ss, periodeText) {
  // H3 + AMS-08: bekukan INPUT METER, DATA PELANGGAN, dan RIWAYAT PEMBAYARAN periode yang ditutup.
  // Hanya anggap arsip selesai jika penanda AIR_ARCHIVE_OK_<periode> sudah ditulis; jika belum, buat ulang dari data terkini.
  var cleanPeriode = formatPeriodeCode(periodeText);
  var archiveDoneKey = "AIR_ARCHIVE_OK_" + cleanPeriode.replace(/\s+/g, "_").toUpperCase();
  var propsArchive = null;
  var alreadyComplete = false;
  try {
    propsArchive = PropertiesService.getScriptProperties();
    alreadyComplete = Boolean(propsArchive && propsArchive.getProperty(archiveDoneKey));
  } catch (eArchPropGet) {}

  var pairs = [
    ["INPUT METER", "ARSIP METER " + cleanPeriode],
    ["DATA PELANGGAN", "ARSIP PELANGGAN " + cleanPeriode]
  ];
  for (var p = 0; p < pairs.length; p++) {
    var src = ss.getSheetByName(pairs[p][0]);
    var arsipName = pairs[p][1].slice(0, 99);
    if (!src) continue;
    var existingArch = ss.getSheetByName(arsipName);
    if (existingArch) {
      if (alreadyComplete) continue;
      ss.deleteSheet(existingArch);
    }
    var copy = src.copyTo(ss);
    copy.setName(arsipName);
    var rng = copy.getDataRange();
    rng.setValues(rng.getValues());   // formula -> nilai
    copy.setTabColor("#64748b");
  }

  // Bekukan juga baris RIWAYAT PEMBAYARAN khusus periode yang ditutup
  var arsipTxName = ("ARSIP TRANSAKSI " + cleanPeriode).slice(0, 99);
  var srcRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var existingArchTx = ss.getSheetByName(arsipTxName);
  if (srcRiwayat && srcRiwayat.getLastRow() >= 1) {
    if (existingArchTx && !alreadyComplete) {
      ss.deleteSheet(existingArchTx);
      existingArchTx = null;
    }
    if (!existingArchTx) {
      var targetMonthKey = typeof periodToMonthKeySheet === "function"
        ? periodToMonthKeySheet(cleanPeriode)
        : "";
      var allTxVals = srcRiwayat.getDataRange().getValues();
      var filteredTxRows = [allTxVals[0]];
      if (targetMonthKey) {
        for (var ti = 1; ti < allTxVals.length; ti++) {
          if (!allTxVals[ti][0]) continue;
          var rowKey = typeof getTxMonthKeySheet === "function"
            ? getTxMonthKeySheet(allTxVals[ti][1], allTxVals[ti][0])
            : "";
          if (rowKey === targetMonthKey) {
            filteredTxRows.push(allTxVals[ti]);
          }
        }
      }
      var txArchiveSheet = ss.insertSheet(arsipTxName);
      var colCount = filteredTxRows[0].length || 1;
      txArchiveSheet.getRange(1, 1, filteredTxRows.length, colCount).setValues(filteredTxRows);
      if (filteredTxRows.length > 1) {
        if (colCount >= 2) txArchiveSheet.getRange(2, 2, filteredTxRows.length - 1, 1).setNumberFormat("@");
        if (colCount >= 10) txArchiveSheet.getRange(2, 9, filteredTxRows.length - 1, 2).setNumberFormat("@");
      }
      txArchiveSheet.setTabColor("#64748b");
    }
  }
  SpreadsheetApp.flush();
  if (propsArchive) {
    try { propsArchive.setProperty(archiveDoneKey, new Date().toISOString()); } catch (eArchPropSet) {}
  }
}

function eksekusiTutupPeriode(expectedPeriod, requestedPeriod, fromApi) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var sheetSetting = ss.getSheetByName("SETTING");

  if (!sheetPelanggan || !sheetInput || !sheetSetting) {
    throw new Error("Sheet SETTING, DATA PELANGGAN, atau INPUT METER tidak ditemukan!");
  }
  var currentPeriod = formatPeriodeCode(sheetSetting.getRange("B3").getValue());
  if (expectedPeriod && currentPeriod !== formatPeriodeCode(expectedPeriod)) {
    if (requestedPeriod && currentPeriod === formatPeriodeCode(requestedPeriod)) return currentPeriod;
    throw new Error("Periode aktif berubah. Muat ulang data sebelum menutup periode.");
  }
  var nextPeriodeText = requestedPeriod
    ? formatPeriodeCode(requestedPeriod)
    : majukanSatuBulanCode(currentPeriod);
  if (nextPeriodeText !== majukanSatuBulanCode(currentPeriod)) {
    throw new Error("Periode baru harus merupakan bulan berikutnya.");
  }

  // Tolak tutup periode jika masih ada pengajuan revisi berstatus PENDING
  var sheetPengajuan = ss.getSheetByName("PENGAJUAN_REVISI");
  if (sheetPengajuan && sheetPengajuan.getLastRow() >= 2 && sheetPengajuan.getMaxColumns() >= 13) {
    var reqRows = sheetPengajuan.getRange(2, 13, sheetPengajuan.getLastRow() - 1, 1).getValues();
    var pendingCount = 0;
    for (var pr = 0; pr < reqRows.length; pr++) {
      if (String(reqRows[pr][0] || "").trim().toUpperCase() === "PENDING") {
        pendingCount++;
      }
    }
    if (pendingCount > 0) {
      throw new Error("Tidak dapat menutup periode karena masih ada " + pendingCount + " pengajuan revisi berstatus PENDING. Selesaikan terlebih dahulu.");
    }
  }

  // AMS-09: buat cadangan spreadsheet ke Drive sebelum arsip & reset periode (jika DriveApp tersedia).
  if (typeof DriveApp !== "undefined" && ss.getId) {
    var rolloverStamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    var rolloverBackupName = "BACKUP_TUTUP_PERIODE_" + currentPeriod.replace(/\s+/g, "_") + "_" + rolloverStamp;
    var rolloverBackupFile = null;
    try {
      rolloverBackupFile = typeof buatBackupSpreadsheet_ === "function"
        ? buatBackupSpreadsheet_(ss, rolloverBackupName, "Tutup Periode")
        : DriveApp.getFileById(ss.getId()).makeCopy(rolloverBackupName);
      if (typeof bersihkanSheetUsersPadaBackup_ === "function") {
        bersihkanSheetUsersPadaBackup_(rolloverBackupFile);
      }
      if (typeof bersihkanBackupDriveLama_ === "function") {
        try { bersihkanBackupDriveLama_(); } catch (errRolloverCleanup) {}
      }
    } catch (errRolloverBackup) {
      // DR-005: jangan tinggalkan salinan backup yang redaksinya gagal/belum terverifikasi.
      if (rolloverBackupFile && typeof rolloverBackupFile.setTrashed === "function") {
        try { rolloverBackupFile.setTrashed(true); } catch (eTrashRollover) {}
      }
      throw new Error("Tutup periode dibatalkan karena gagal membuat backup otomatis sebelum reset periode: " + errRolloverBackup);
    }
  }

  // H3: arsip SEBELUM data apa pun diubah
  arsipkanPeriode(ss, currentPeriod);

  var dataInput = sheetInput.getDataRange().getValues();
  var dataPelanggan = sheetPelanggan.getDataRange().getValues();

  var meterKiniMap = {};
  var sisaTagihanMap = {};
  var customerBalanceMap = {};
  for (var c = 1; c < dataPelanggan.length; c++) {
    var customerId = String(dataPelanggan[c][0] || "").trim().toUpperCase();
    if (customerId) {
      customerBalanceMap[customerId] = {
        balance: Math.max(0, Number(dataPelanggan[c][3]) || 0),
        status: String(dataPelanggan[c][4] || "").trim().toUpperCase()
      };
    }
  }

  for (var i = 1; i < dataInput.length; i++) {
    var id = String(dataInput[i][0] || "").trim().toUpperCase();
    var mKiniRaw = dataInput[i][3];
    var mKini = (mKiniRaw !== "" && mKiniRaw !== null && mKiniRaw !== undefined) ? Number(mKiniRaw) : NaN;
    if (id) {
      if (!isNaN(mKini) && isFinite(mKini) && mKini >= 0) meterKiniMap[id] = mKini;
      var cb = customerBalanceMap[id];
      if (cb) {
        sisaTagihanMap[id] = cb.balance > 0 ? cb.balance : 0;
      }
    }
  }

  // M5: tulis DATA PELANGGAN sekali (batch), bukan per sel.
  // Urutan sengaja: pelanggan dulu -> kosongkan Meter Kini -> periode terakhir,
  // sehingga bila terhenti di tengah, percobaan ulang tetap aman (hasilnya sama).
  var n = dataPelanggan.length - 1;
  var debtById = {};
  if (n > 0) {
    var colMeterAwal = [];
    var colTunggakanStatus = [];
    for (var j = 1; j < dataPelanggan.length; j++) {
      var cId = String(dataPelanggan[j][0] || "").trim().toUpperCase();
      var meterAwal = dataPelanggan[j][2];
      var tunggakan = dataPelanggan[j][3];
      if (cId) {
        if (meterKiniMap[cId] !== undefined) meterAwal = meterKiniMap[cId];
        if (sisaTagihanMap[cId] !== undefined) tunggakan = sisaTagihanMap[cId];
        var debt = Math.max(0, Number(tunggakan) || 0);
        debtById[cId] = debt;
        colMeterAwal.push([meterAwal]);
        colTunggakanStatus.push([tunggakan, debt > 0 ? "BELUM LUNAS" : "LUNAS"]);
      } else {
        colMeterAwal.push([meterAwal]);
        colTunggakanStatus.push([tunggakan, dataPelanggan[j][4]]);
      }
    }
    sheetPelanggan.getRange(2, 3, n, 1).setValues(colMeterAwal);
    sheetPelanggan.getRange(2, 4, n, 2).setValues(colTunggakanStatus);
  }

  // Kosongkan Meter Kini + perbarui Status (kolom J) dalam satu batch
  var m = dataInput.length - 1;
  if (m > 0) {
    var clearedPhotoIds = [];
    if (sheetInput.getMaxColumns() >= 11 && typeof extractDriveFileIdGas_ === "function") {
      var oldRolloverFotos = sheetInput.getRange(2, 11, m, 1).getValues();
      for (var rf = 0; rf < oldRolloverFotos.length; rf++) {
        var rFid = extractDriveFileIdGas_(oldRolloverFotos[rf][0]);
        if (rFid) clearedPhotoIds.push(rFid);
      }
    }
    sheetInput.getRange(2, 4, m, 1).clearContent();
    sheetInput.getRange(2, 11, m, 1).clearContent();
    if (clearedPhotoIds.length > 0) {
      try {
        var rollPhotoCache = CacheService.getScriptCache();
        for (var rci = 0; rci < clearedPhotoIds.length; rci++) {
          rollPhotoCache.remove("AIR_PHOTO_AUTH_" + clearedPhotoIds[rci]);
        }
      } catch (eRollPhotoCache) {}
    }
    var statusCol = [];
    for (var k = 1; k < dataInput.length; k++) {
      var sid = String(dataInput[k][0] || "").trim().toUpperCase();
      statusCol.push([sid ? ((debtById[sid] || 0) > 0 ? "BELUM LUNAS" : "BELUM INPUT") : dataInput[k][9]]);
    }
    sheetInput.getRange(2, 10, m, 1).setValues(statusCol);
  }

  // Pulihkan formula kolom F (=SETTING!$B$1) & kolom H untuk periode baru
  try { pulihkanFormulaTarif_(sheetInput); } catch (errTarifFormula) {}
  try { pulihkanFormulaTunggakanLalu(sheetInput); } catch (errFormula) {}

  // Majukan SETTING!B3 TERAKHIR (penanda rollover selesai)
  sheetSetting.getRange("B3").setNumberFormat("@").setValue(nextPeriodeText);

  SpreadsheetApp.flush();
  if (typeof clearAllDataCache_ === "function") {
    try { clearAllDataCache_(); } catch (errCache) {}
  }
  if (typeof naikkanDataVersion_ === "function") {
    try { naikkanDataVersion_(); } catch (errVer) {}
  }
  if (fromApi !== true && typeof tulisAudit_ === "function") {
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "rolloverPeriod",
      entityType: "PERIOD",
      entityId: currentPeriod + " -> " + nextPeriodeText,
      sebelum: { periodeAktif: currentPeriod, jumlahPelanggan: n },
      sesudah: { periodeAktif: nextPeriodeText },
      alasan: "Tutup periode bulanan via menu sheet",
      meta: { source: "sheet-menu" }
    });
  }
  if (typeof cleanupExpiredSessions_ === "function") {
    try { cleanupExpiredSessions_(); } catch (e) {}
  }
  return nextPeriodeText;
}

function formatPeriodeCode(val) {
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  if (!val) return getDefaultPeriodeJakarta_();
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    var ym = Utilities.formatDate(val, "GMT+7", "yyyy-MM").split("-");
    return (bulanId[parseInt(ym[1], 10) - 1] || ym[1]) + " " + ym[0];
  }
  var str = String(val).trim();
  var stripped = str.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(stripped) || /\b(GMT|UTC)\b/i.test(stripped) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(stripped)) {
    var parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      var ymIso = Utilities.formatDate(parsed, "GMT+7", "yyyy-MM").split("-");
      return (bulanId[parseInt(ymIso[1], 10) - 1] || ymIso[1]) + " " + ymIso[0];
    }
  }
  return str;
}

function majukanSatuBulanCode(periodeText) {
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  var parts = String(periodeText || "").trim().split(/\s+/);
  if (parts.length >= 2) {
    var mName = parts[0].toLowerCase();
    var yearNum = parseInt(parts[parts.length - 1], 10);
    var mIdx = -1;
    for (var i = 0; i < bulanId.length; i++) {
      if (bulanId[i].toLowerCase() === mName) {
        mIdx = i;
        break;
      }
    }
    if (mIdx >= 0 && !isNaN(yearNum)) {
      var nextIdx = (mIdx + 1) % 12;
      var nextYear = mIdx === 11 ? yearNum + 1 : yearNum;
      return bulanId[nextIdx] + " " + nextYear;
    }
  }
  return periodeText;
}

function sinkronkanSemuaData() {
  var ui = SpreadsheetApp.getUi();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    SpreadsheetApp.flush();
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    var nextVer = null;
    if (typeof naikkanDataVersion_ === "function") {
      try { nextVer = naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert(
      "✅ Sinkronisasi Berhasil",
      "Cache API dibersihkan" + (nextVer !== null ? " dan versi data dinaikkan ke v" + nextVer : "") + ". Perangkat akan menarik data terbaru otomatis.",
      ui.ButtonSet.OK
    );
  } catch (e) {
    ui.alert("❌ Gagal", (e && e.message) ? e.message : "Gagal menyegarkan cache dan versi data.", ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogInputMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("📟 Input Meter Air", "Masukkan ID Pelanggan (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resMeter = ui.prompt("📟 Input Meter Air", "Masukkan Angka Meter Kini untuk " + id + ":", ui.ButtonSet.OK_CANCEL);
  if (resMeter.getSelectedButton() !== ui.Button.OK) return;
  var mKini = Number(resMeter.getResponseText().trim());

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = catatMeterPelanggan(id, mKini, "Admin Sheet", "", false);
    if (r && r.code === "LONJAKAN") {
      var confirmSpike = ui.alert("⚠️ Konfirmasi Lonjakan Pemakaian", r.message + "\n\nTetap simpan angka meter ini?", ui.ButtonSet.YES_NO);
      if (confirmSpike !== ui.Button.YES) return;
      r = catatMeterPelanggan(id, mKini, "Admin Sheet", "", true);
    }
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message || "Gagal menyimpan catatan meter.", ui.ButtonSet.OK);
      return;
    }
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "saveMeter",
        entityType: r._audit ? r._audit.entityType : "METER",
        entityId: id,
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: "",
        meta: { source: "sheet-menu" }
      });
    }
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Sukses!", r.pesan, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRevisiMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("✏️ Revisi Catatan Meter", "Masukkan ID Pelanggan yang ingin direvisi (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resMeter = ui.prompt("✏️ Revisi Catatan Meter", "Masukkan Angka Meter Baru yang benar untuk " + id + ":", ui.ButtonSet.OK_CANCEL);
  if (resMeter.getSelectedButton() !== ui.Button.OK) return;
  var mBaru = Number(resMeter.getResponseText().trim());
  
  var resAlasan = ui.prompt("✏️ Alasan Revisi", "Masukkan alasan perubahan (minimal 5 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    // CONC-002: gunakan actionId stabil untuk retry revisi meter identik melalui menu Spreadsheet.
    var userPropsRev = PropertiesService.getUserProperties();
    var revPendingKey = "AIR_MENU_PENDING_REV_V1";
    var revActionId = "";
    try {
      var rawPendingRev = userPropsRev ? userPropsRev.getProperty(revPendingKey) : "";
      if (rawPendingRev) {
        var parsedRev = JSON.parse(rawPendingRev);
        if (parsedRev && parsedRev.id === id && Number(parsedRev.mBaru) === mBaru && parsedRev.alasan === alasan && parsedRev.actionId) {
          revActionId = String(parsedRev.actionId);
        }
      }
    } catch (eReadPendRev) {}
    if (!revActionId) {
      revActionId = "MENU-REV-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
      try {
        if (userPropsRev) userPropsRev.setProperty(revPendingKey, JSON.stringify({ id: id, mBaru: mBaru, alasan: alasan, actionId: revActionId }));
      } catch (eWritePendRev) {}
    }

    var r = revisiMeterPelanggan(id, mBaru, alasan, "Admin Sheet", undefined, revActionId, undefined, false);
    if (r && r.code === "LONJAKAN") {
      var confirmRevSpike = ui.alert("⚠️ Konfirmasi Lonjakan Pemakaian", r.message + "\n\nTetap simpan revisi meter ini?", ui.ButtonSet.YES_NO);
      if (confirmRevSpike !== ui.Button.YES) {
        try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevCancel) {}
        return;
      }
      r = revisiMeterPelanggan(id, mBaru, alasan, "Admin Sheet", undefined, revActionId, undefined, true);
    }
    if (r && r.success === false) {
      if (r.retryable !== true) {
        try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevErr) {}
      }
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevOk) {}
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "reviseMeter",
      entityType: r._audit ? r._audit.entityType : "METER",
      entityId: id,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Berhasil!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogBatalCatatMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("↩️ Batalkan Catatan Meter", "Masukkan ID Pelanggan yang catatannya ingin dibatalkan:", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();

  var resAlasan = ui.prompt("↩️ Alasan Pembatalan", "Masukkan alasan pembatalan catatan meter (minimal 5 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = batalCatatMeter(id, alasan);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "resetMeter",
      entityType: "METER",
      entityId: id,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Berhasil!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogPembayaran() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("💳 Pembayaran Kas Air", "Masukkan ID Pelanggan (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resBayar = ui.prompt("💳 Pembayaran Kas Air", "Masukkan Jumlah Pembayaran (Rp):", ui.ButtonSet.OK_CANCEL);
  if (resBayar.getSelectedButton() !== ui.Button.OK) return;
  var bayar = Number(resBayar.getResponseText().trim().replace(/[^0-9]/g, ""));

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    // CONC-001: gunakan noTransaksi stabil agar retry menu pembayaran identik dikenali idempoten oleh server.
    var userPropsPay = PropertiesService.getUserProperties();
    var payPendingKey = "AIR_MENU_PENDING_PAY_V1";
    var menuNoTransaksi = "";
    try {
      var rawPendingPay = userPropsPay ? userPropsPay.getProperty(payPendingKey) : "";
      if (rawPendingPay) {
        var parsedPay = JSON.parse(rawPendingPay);
        if (parsedPay && parsedPay.id === id && Number(parsedPay.bayar) === bayar && parsedPay.noTransaksi) {
          menuNoTransaksi = String(parsedPay.noTransaksi);
        }
      }
    } catch (eReadPendPay) {}
    if (!menuNoTransaksi) {
      menuNoTransaksi = "TRX-MENU-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
      try {
        if (userPropsPay) userPropsPay.setProperty(payPendingKey, JSON.stringify({ id: id, bayar: bayar, noTransaksi: menuNoTransaksi }));
      } catch (eWritePendPay) {}
    }

    var r = prosesPembayaran(id, bayar, "Tunai", "Admin Kasir", "Pembayaran via menu", menuNoTransaksi, "", false, "sheet-owner");
    if (r && r.success === false) {
      if (r.retryable !== true) {
        try { if (userPropsPay) userPropsPay.deleteProperty(payPendingKey); } catch (eClrPayErr) {}
      }
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    try { if (userPropsPay) userPropsPay.deleteProperty(payPendingKey); } catch (eClrPayOk) {}
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "processPayment",
        entityType: r._audit ? r._audit.entityType : "PAYMENT",
        entityId: r.noTransaksi || id,
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: "",
        meta: { source: "sheet-menu" }
      });
    }
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Pembayaran Berhasil!", "Pelanggan: " + r.nama + "\nJumlah: Rp " + Number(r.jumlahBayar || 0).toLocaleString("id-ID") + "\nSisa Tunggakan: Rp " + Number(r.sisaTunggakan || 0).toLocaleString("id-ID") + "\nStatus: " + r.statusPembayaran, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRevisiPembayaran() {
  var ui = SpreadsheetApp.getUi();
  var resTx = ui.prompt("📝 Batalkan Transaksi Pembayaran", "Masukkan No Transaksi yang akan dibatalkan (contoh: TRX-20260101-000001):", ui.ButtonSet.OK_CANCEL);
  if (resTx.getSelectedButton() !== ui.Button.OK) return;
  var noTx = resTx.getResponseText().trim();
  
  var resAlasan = ui.prompt("📝 Alasan Pembatalan", "Masukkan alasan pembatalan (minimal 5 karakter; minimal 15 karakter untuk periode tertutup):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = batalkanPembayaran(noTx, alasan, "Admin Sheet", false);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "cancelPayment",
      entityType: "PAYMENT",
      entityId: noTx,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Sukses!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRekonsiliasiKas() {
  var ui = SpreadsheetApp.getUi();
  var resKas = ui.prompt("⚖️ Rekonsiliasi Kas Aktual", "Masukkan total kas aktual (Tunai + Transfer, contoh: 1754000):", ui.ButtonSet.OK_CANCEL);
  if (resKas.getSelectedButton() !== ui.Button.OK) return;
  var rawKas = String(resKas.getResponseText() || "").trim();
  if (!/^\d+$/.test(rawKas)) {
    ui.alert("❌ Nominal Tidak Valid", "Masukkan bilangan bulat nol atau lebih tanpa desimal atau tanda minus.", ui.ButtonSet.OK);
    return;
  }
  var target = Number(rawKas);

  var resKat = ui.prompt("⚖️ Kategori Rekonsiliasi", "Masukkan kategori (contoh: Selisih Kembalian / Biaya Operasional / Salah Hitung / Lainnya):", ui.ButtonSet.OK_CANCEL);
  if (resKat.getSelectedButton() !== ui.Button.OK) return;
  var kategori = resKat.getResponseText().trim();

  var resAlasan = ui.prompt("⚖️ Alasan Rekonsiliasi", "Jelaskan alasan penyesuaian kas (minimal 10 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var ssRek = SpreadsheetApp.getActiveSpreadsheet();
    var sheetRiwayatRek = ssRek.getSheetByName("RIWAYAT PEMBAYARAN");
    var sheetSettingRek = ssRek.getSheetByName("SETTING");
    var activePeriodRek = sheetSettingRek ? formatPeriodeCode(sheetSettingRek.getRange("B3").getValue()) : "";
    var activeMonthKeyRek = periodToMonthKeySheet(activePeriodRek);
    var serverMonthKeyRek = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss").slice(0, 7);
    var sumMonthKeyRek = activeMonthKeyRek || serverMonthKeyRek;
    var snapshotTotalKas = 0;
    if (sheetRiwayatRek && sheetRiwayatRek.getLastRow() >= 2) {
      var rekRows = sheetRiwayatRek.getDataRange().getValues();
      for (var rk = 1; rk < rekRows.length; rk++) {
        var rkMethod = String(rekRows[rk][6] || "").trim().toUpperCase();
        var rkMonthKey = getTxMonthKeySheet(rekRows[rk][1], rekRows[rk][0]);
        if (rkMethod !== "DIBATALKAN" && rkMethod !== "REVISI METER" && rkMethod !== "REVISI PEMBAYARAN" &&
            (!sumMonthKeyRek || rkMonthKey === sumMonthKeyRek)) {
          snapshotTotalKas += Number(rekRows[rk][4]) || 0;
        }
      }
    }
    var rawBatasRek = sheetSettingRek ? sheetSettingRek.getRange("B9").getValue() : "";
    var parsedBatasRek = (rawBatasRek === "" || rawBatasRek === null || rawBatasRek === undefined) ? NaN : Number(rawBatasRek);
    var batasSelisihRek = (isFinite(parsedBatasRek) && parsedBatasRek >= 0) ? Math.round(parsedBatasRek) : 50000;
    var selisihPreview = target - snapshotTotalKas;
    var konfirmasiSelisihBesar = false;
    if (Math.abs(selisihPreview) > batasSelisihRek) {
      if (alasan.length < 15) {
        ui.alert(
          "⚠️ Selisih Melebihi Batas",
          "Selisih kas (Rp " + selisihPreview + ") melebihi batas toleransi Rp " + batasSelisihRek +
          ". Ulangi dengan alasan minimal 15 karakter.",
          ui.ButtonSet.OK
        );
        return;
      }
      var confirmLarge = ui.alert(
        "⚠️ Konfirmasi Selisih Besar",
        "Total kas tercatat: Rp " + snapshotTotalKas +
        "\nKas aktual: Rp " + target +
        "\nSelisih: Rp " + selisihPreview + " (melebihi batas Rp " + batasSelisihRek + ")" +
        "\n\nLanjutkan pencatatan rekonsiliasi?",
        ui.ButtonSet.YES_NO
      );
      if (confirmLarge !== ui.Button.YES) return;
      konfirmasiSelisihBesar = true;
    }
    var rekIdDialog = "REKONSILIASI-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
    var r = rekonsiliasiKas(target, alasan, "Admin Kasir", rekIdDialog, kategori, "sheet-owner", konfirmasiSelisihBesar, snapshotTotalKas);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "reconcileCash",
        entityType: "RECONCILIATION",
        entityId: r.noTransaksi || "",
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: alasan,
        meta: { source: "sheet-menu", kategori: kategori }
      });
      if (typeof clearAllDataCache_ === "function") {
        try { clearAllDataCache_(); } catch (errCache) {}
      }
      if (typeof naikkanDataVersion_ === "function") {
        try { naikkanDataVersion_(); } catch (errVer) {}
      }
    }
    ui.alert("✅ Rekonsiliasi Selesai", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

/**
 * OPSIONAL (disarankan): panggil di akhir eksekusiTutupPeriode(), sebelum
 * SpreadsheetApp.flush(), agar kolom H kembali menjadi formula setiap awal periode.
 * Pemisah ';' mengikuti locale Indonesia, sama seperti Setup.gs.
 */
function pulihkanFormulaTunggakanLalu(sheetInput) {
  var last = sheetInput.getLastRow();
  if (last < 2) return;
  var formulas = [];
  for (var r = 2; r <= last; r++) {
    formulas.push([
      "=IFERROR(VLOOKUP(A" + r + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)"
    ]);
  }
  sheetInput.getRange(2, 8, formulas.length, 1).setFormulas(formulas);
}

/**
 * Pulihkan formula kolom F (=SETTING!$B$1) pada INPUT METER saat memulai periode baru.
 */
function pulihkanFormulaTarif_(sheetInput) {
  var last = sheetInput.getLastRow();
  if (last < 2) return;
  var formulas = [];
  for (var r = 2; r <= last; r++) {
    formulas.push(["=SETTING!$B$1"]);
  }
  sheetInput.getRange(2, 6, formulas.length, 1).setFormulas(formulas);
}

function columnIndexToLetter_(col) {
  var letter = "";
  var n = col;
  while (n > 0) {
    var rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/**
 * Menghapus hanya sel berisi nilai statis (bukan rumus) pada rentang tertentu
 * agar formatting, header, dan formula utama tetap utuh.
 */
function clearStaticCellsKeepFormulas_(sheet, startRow, numRows, numCols) {
  if (!sheet || numRows <= 0 || numCols <= 0) return 0;
  var range = sheet.getRange(startRow, 1, numRows, numCols);
  var formulas = range.getFormulas();
  var values = range.getValues();
  var clearedCount = 0;
  var a1Batch = [];

  for (var r = 0; r < numRows; r++) {
    for (var c = 0; c < numCols; c++) {
      var hasFormula = formulas[r][c] !== "" && formulas[r][c] !== null;
      var hasValue = values[r][c] !== "" && values[r][c] !== null;
      if (!hasFormula && hasValue) {
        a1Batch.push(columnIndexToLetter_(c + 1) + (startRow + r));
        clearedCount++;
        if (a1Batch.length >= 200) {
          sheet.getRangeList(a1Batch).clearContent();
          a1Batch = [];
        }
      }
    }
  }
  if (a1Batch.length > 0) {
    sheet.getRangeList(a1Batch).clearContent();
  }
  return clearedCount;
}

/**
 * Mengosongkan seluruh baris data operasional mulai baris ke-2 ke bawah
 * tanpa merusak header, formatting, dan rumus utama.
 * Sheet USERS, SETTING, dan AUDIT_LOG tetap dipertahankan.
 */
function resetSemuaDataOperasional_(ss, options) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var includeArchives = Boolean(options && options.includeArchives === true);
  var tabularSheets = [
    "DATA PELANGGAN",
    "INPUT METER",
    "PEMBAYARAN",
    "RIWAYAT PEMBAYARAN",
    "PENGAJUAN_REVISI"
  ];
  var beforeCounts = {};
  var clearedSheets = [];

  for (var i = 0; i < tabularSheets.length; i++) {
    var name = tabularSheets[i];
    var sheet = targetSs.getSheetByName(name);
    if (!sheet) continue;
    var lastRow = sheet.getLastRow();
    var lastCol = Math.max(1, sheet.getLastColumn());
    beforeCounts[name] = lastRow >= 2 ? lastRow - 1 : 0;
    if (lastRow >= 2) {
      if (name === "INPUT METER" && options && options.deletePhotos === true && sheet.getMaxColumns() >= 11 && lastCol >= 11) {
        var photoColVals = sheet.getRange(2, 11, lastRow - 1, 1).getValues();
        for (var pIdx = 0; pIdx < photoColVals.length; pIdx++) {
          if (photoColVals[pIdx][0]) {
            hapusFotoMeterDrive_(photoColVals[pIdx][0]);
          }
        }
      }
      // clearContent() menjaga header baris 1, formatting angka/warna, dan struktur sheet.
      sheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    }
    clearedSheets.push(name);
  }

  // Sheet LAPORAN: lindungi judul (A1), formula periode (A2), header (A4:G4),
  // serta formula utama (A5:G504) yang mereferensikan INPUT METER.
  var sheetLaporan = targetSs.getSheetByName("LAPORAN");
  if (sheetLaporan) {
    var lapLastRow = sheetLaporan.getLastRow();
    var lapLastCol = Math.max(1, sheetLaporan.getLastColumn());
    var isStandardLaporan =
      lapLastRow >= 4 &&
      String(sheetLaporan.getRange("A4").getValue() || "").trim().toUpperCase() === "ID";
    var lapStartRow = isStandardLaporan ? 5 : 2;
    var clearedStaticCells = 0;
    if (lapLastRow >= lapStartRow) {
      clearedStaticCells = clearStaticCellsKeepFormulas_(
        sheetLaporan,
        lapStartRow,
        lapLastRow - lapStartRow + 1,
        lapLastCol
      );
    }
    beforeCounts["LAPORAN_STATIC_CELLS"] = clearedStaticCells;
    clearedSheets.push("LAPORAN");
  }

  var deletedArchiveCount = 0;
  if (includeArchives) {
    var archivePrefixes = ["ARSIP METER ", "ARSIP PELANGGAN ", "ARSIP TRANSAKSI "];
    var allSheetsReset = targetSs.getSheets();
    for (var sIdx = allSheetsReset.length - 1; sIdx >= 0; sIdx--) {
      var sh = allSheetsReset[sIdx];
      var shName = sh.getName();
      var isArchiveSheet = false;
      for (var ap = 0; ap < archivePrefixes.length; ap++) {
        if (shName.indexOf(archivePrefixes[ap]) === 0) {
          isArchiveSheet = true;
          break;
        }
      }
      if (!isArchiveSheet) continue;
      if (shName.indexOf("ARSIP METER ") === 0 && sh.getLastRow() >= 2 && sh.getMaxColumns() >= 11 && sh.getLastColumn() >= 11) {
        var arsipPhotoVals = sh.getRange(2, 11, sh.getLastRow() - 1, 1).getValues();
        for (var apIdx = 0; apIdx < arsipPhotoVals.length; apIdx++) {
          if (arsipPhotoVals[apIdx][0] && typeof hapusFotoMeterDrive_ === "function") {
            hapusFotoMeterDrive_(arsipPhotoVals[apIdx][0]);
          }
        }
      }
      if (targetSs.getSheets().length > 1) {
        targetSs.deleteSheet(sh);
        clearedSheets.push(shName);
        deletedArchiveCount++;
      }
    }
    try {
      var propsReset = PropertiesService.getScriptProperties();
      var allPropsReset = propsReset ? propsReset.getProperties() : {};
      var propKeysReset = Object.keys(allPropsReset);
      for (var pk = 0; pk < propKeysReset.length; pk++) {
        if (propKeysReset[pk].indexOf("AIR_ARCHIVE_OK_") === 0) {
          propsReset.deleteProperty(propKeysReset[pk]);
        }
      }
    } catch (errResetArchiveProps) {}
  }
  beforeCounts["ARSIP_SHEETS"] = deletedArchiveCount;

  SpreadsheetApp.flush();
  return {
    clearedSheets: clearedSheets,
    beforeCounts: beforeCounts
  };
}

/**
 * AMS-09: Backup harian otomatis ke Google Drive (tanpa password pengguna).
 * Jalankan pasangTriggerBackupHarian() sekali dari editor Apps Script untuk mengaktifkan jadwal harian.
 */
var DAILY_BACKUP_STATUS_PROP_KEY = "AIR_DAILY_BACKUP_STATUS_V1";
var DAILY_BACKUP_MAX_RETRIES_PER_DAY = 3;

function readDailyBackupStatus_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props ? props.getProperty(DAILY_BACKUP_STATUS_PROP_KEY) : "";
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (eReadBkSt) {
    return {};
  }
}

function writeDailyBackupStatus_(statusObj) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props) props.setProperty(DAILY_BACKUP_STATUS_PROP_KEY, JSON.stringify(statusObj || {}));
  } catch (eWriteBkSt) {}
}

function clearDailyBackupRetryTriggers_() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === "retryBackupHarianOtomatis") {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }
  } catch (eClrTrig) {}
}

function scheduleDailyBackupRetry_(todayKey, currentRetryCount) {
  if (currentRetryCount >= DAILY_BACKUP_MAX_RETRIES_PER_DAY) return false;
  try {
    clearDailyBackupRetryTriggers_();
    ScriptApp.newTrigger("retryBackupHarianOtomatis")
      .timeBased()
      .after(5 * 60 * 1000)
      .create();
    return true;
  } catch (eSchedRetry) {
    console.error("Gagal menjadwalkan retry backup harian: " + eSchedRetry);
    return false;
  }
}

function retryBackupHarianOtomatis() {
  return buatBackupHarianOtomatis({ isRetry: true });
}

function buatBackupHarianOtomatis(opts) {
  var isRetry = Boolean(opts && opts.isRetry === true);
  var now = new Date();
  var nowIso = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var todayKey = nowIso.slice(0, 10);
  var prevStatus = readDailyBackupStatus_();

  if (isRetry && prevStatus.lastSuccessDate === todayKey) {
    clearDailyBackupRetryTriggers_();
    return {
      success: true,
      alreadyCompletedToday: true,
      backupId: prevStatus.lastBackupId || "",
      backupName: prevStatus.lastBackupName || ""
    };
  }

  var lock = LockService.getScriptLock();
  var hasLock = false;
  var backupFile = null;
  var retryCount = prevStatus.retryDate === todayKey ? (Number(prevStatus.retryCount) || 0) : 0;

  try {
    hasLock = lock.tryLock(15000);
    if (!hasLock) {
      var scheduled = scheduleDailyBackupRetry_(todayKey, retryCount);
      var nextRetryCount = scheduled ? retryCount + 1 : retryCount;
      writeDailyBackupStatus_({
        lastAttemptAt: nowIso,
        lastStatus: "SKIPPED_LOCK_BUSY",
        lastSuccessAt: prevStatus.lastSuccessAt || "",
        lastSuccessDate: prevStatus.lastSuccessDate || "",
        lastBackupId: prevStatus.lastBackupId || "",
        lastBackupName: prevStatus.lastBackupName || "",
        lastFailureAt: nowIso,
        lastError: "Lock sibuk saat backup harian.",
        retryDate: todayKey,
        retryCount: nextRetryCount,
        retryScheduled: scheduled
      });
      console.warn("Backup harian dilewati karena server sedang sibuk memproses transaksi.");
      return {
        success: false,
        retryable: true,
        retryScheduled: scheduled,
        message: scheduled
          ? "Backup harian ditunda karena server sedang sibuk dan dijadwalkan ulang 5 menit lagi."
          : "Backup harian ditunda karena server sedang sibuk."
      };
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error("Spreadsheet aktif tidak ditemukan.");
    var stamp = Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd-HHmmss");
    var backupName = "BACKUP_HARIAN_AMS_" + stamp;
    backupFile = typeof buatBackupSpreadsheet_ === "function"
      ? buatBackupSpreadsheet_(ss, backupName, "Harian")
      : DriveApp.getFileById(ss.getId()).makeCopy(backupName);
    if (typeof bersihkanSheetUsersPadaBackup_ === "function") {
      bersihkanSheetUsersPadaBackup_(backupFile);
    }
    if (typeof bersihkanBackupDriveLama_ === "function") {
      try { bersihkanBackupDriveLama_(); } catch (errHarianCleanup) {}
    }
    var photoCleanupSummary = null;
    if (typeof processFailedPhotoCleanupQueue_ === "function") {
      try {
        photoCleanupSummary = processFailedPhotoCleanupQueue_(20);
      } catch (errPhotoRetry) {
        console.error("Worker retry foto gagal hapus error: " + errPhotoRetry);
      }
    }
    var auditFlushed = 0;
    try {
      var auditSheet = ensureAuditLogSheet_(ss);
      if (auditSheet && typeof flushPendingAuditLogs_ === "function") {
        auditFlushed = flushPendingAuditLogs_(auditSheet);
      }
    } catch (errAuditFlushDaily) {
      console.error("Worker flush audit harian error: " + errAuditFlushDaily);
    }
    clearDailyBackupRetryTriggers_();
    writeDailyBackupStatus_({
      lastAttemptAt: nowIso,
      lastStatus: "VERIFIED",
      lastSuccessAt: nowIso,
      lastSuccessDate: todayKey,
      lastBackupId: backupFile.getId(),
      lastBackupName: backupName,
      lastFailureAt: prevStatus.lastFailureAt || "",
      lastError: "",
      retryDate: todayKey,
      retryCount: 0,
      retryScheduled: false
    });
    return {
      success: true,
      backupId: backupFile.getId(),
      backupName: backupName,
      photoCleanup: photoCleanupSummary,
      auditFlushed: auditFlushed
    };
  } catch (errDailyBackup) {
    // DR-005: hapus salinan jika redaksi atau verifikasi gagal.
    if (backupFile && typeof backupFile.setTrashed === "function") {
      try { backupFile.setTrashed(true); } catch (eTrashDaily) {}
    }
    writeDailyBackupStatus_({
      lastAttemptAt: nowIso,
      lastStatus: "FAILED",
      lastSuccessAt: prevStatus.lastSuccessAt || "",
      lastSuccessDate: prevStatus.lastSuccessDate || "",
      lastBackupId: prevStatus.lastBackupId || "",
      lastBackupName: prevStatus.lastBackupName || "",
      lastFailureAt: nowIso,
      lastError: String(errDailyBackup),
      retryDate: todayKey,
      retryCount: retryCount,
      retryScheduled: false
    });
    throw errDailyBackup;
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRelDaily) {}
    }
  }
}

function pasangTriggerBackupHarian() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "buatBackupHarianOtomatis") {
      return { success: true, message: "Trigger backup harian sudah terpasang." };
    }
  }
  ScriptApp.newTrigger("buatBackupHarianOtomatis")
    .timeBased()
    .everyDays(1)
    .atHour(2)
    .create();
  return { success: true, message: "Trigger backup harian berhasil dipasang (sekitar pukul 02:00)." };
}

function bersihkanFotoArsipLama_(retentionMonths) {
  var months = Math.max(1, Math.floor(Number(retentionMonths) || 12));
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, message: "Server sedang sibuk. Coba lagi sesaat." };
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var allSheets = ss.getSheets();
    var nowYm = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM").split("-");
    var nowTotalMonths = parseInt(nowYm[0], 10) * 12 + parseInt(nowYm[1], 10);

    var monthAliases = {
      januari: 1, jan: 1, january: 1,
      februari: 2, feb: 2, february: 2,
      maret: 3, mar: 3, march: 3,
      april: 4, apr: 4,
      mei: 5, may: 5,
      juni: 6, jun: 6, june: 6,
      juli: 7, jul: 7, july: 7,
      agustus: 8, agu: 8, ags: 8, aug: 8, august: 8,
      september: 9, sep: 9, sept: 9,
      oktober: 10, okt: 10, oct: 10, october: 10,
      november: 11, nov: 11, nopember: 11,
      desember: 12, des: 12, dec: 12, december: 12
    };

    var scannedSheets = 0;
    var cleanedSheets = [];
    var deletedPhotos = 0;
    var skippedSharedPhotos = 0;
    var failedPhotos = 0;

    var expiredSheetNames = {};
    for (var ei = 0; ei < allSheets.length; ei++) {
      var esh = allSheets[ei];
      var eName = esh.getName();
      if (eName.indexOf("ARSIP METER ") !== 0) continue;
      var ePeriodText = eName.slice("ARSIP METER ".length).trim();
      var eMatchYm = ePeriodText.match(/^(\d{4})[-/\s](\d{1,2})$/);
      var eMatchName = ePeriodText.match(/^([A-Za-z]+)\s+(\d{4})$/);
      var eSheetYear = 0;
      var eSheetMonth = 0;
      if (eMatchYm) {
        eSheetYear = parseInt(eMatchYm[1], 10);
        eSheetMonth = parseInt(eMatchYm[2], 10);
      } else if (eMatchName) {
        eSheetYear = parseInt(eMatchName[2], 10);
        eSheetMonth = monthAliases[eMatchName[1].toLowerCase()] || 0;
      }
      if (!eSheetYear || !eSheetMonth || eSheetMonth < 1 || eSheetMonth > 12) continue;
      var eAgeMonths = nowTotalMonths - (eSheetYear * 12 + eSheetMonth);
      if (eAgeMonths > months) {
        expiredSheetNames[eName] = true;
      }
    }

    var activeReferencedFileIds = {};
    var registerRefsFromSheet_ = function(shRef) {
      if (!shRef || shRef.getLastRow() < 2 || shRef.getMaxColumns() < 11) return;
      var refVals = shRef.getRange(2, 11, shRef.getLastRow() - 1, 1).getValues();
      for (var rv = 0; rv < refVals.length; rv++) {
        var rId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(refVals[rv][0]) : "";
        if (rId) activeReferencedFileIds[rId] = true;
      }
    };
    for (var ai = 0; ai < allSheets.length; ai++) {
      var ash = allSheets[ai];
      var aName = ash.getName();
      if (aName === "INPUT METER" || (aName.indexOf("ARSIP METER ") === 0 && !expiredSheetNames[aName])) {
        registerRefsFromSheet_(ash);
      }
    }

    for (var i = 0; i < allSheets.length; i++) {
      var sh = allSheets[i];
      var name = sh.getName();
      if (!expiredSheetNames[name]) continue;

      scannedSheets++;
      var lastRow = sh.getLastRow();
      if (lastRow < 2 || sh.getMaxColumns() < 11) continue;

      var photoRange = sh.getRange(2, 11, lastRow - 1, 1);
      var photoVals = photoRange.getValues();
      var sheetDeleted = 0;
      for (var r = 0; r < photoVals.length; r++) {
        var ref = photoVals[r][0];
        if (!ref) continue;
        var targetFileId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(ref) : "";
        if (targetFileId && activeReferencedFileIds[targetFileId]) {
          skippedSharedPhotos++;
          continue;
        }
        var trashRes = hapusFotoMeterDrive_(ref);
        if (trashRes && trashRes.ok) {
          photoVals[r][0] = "";
          deletedPhotos++;
          sheetDeleted++;
        } else {
          failedPhotos++;
        }
      }
      if (sheetDeleted > 0) {
        photoRange.setValues(photoVals);
        cleanedSheets.push(name);
      }
    }

    if (deletedPhotos > 0) {
      SpreadsheetApp.flush();
    }

    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "updateSettings",
      entityType: "SYSTEM",
      entityId: "ARSIP_FOTO",
      sebelum: "",
      sesudah: {
        retentionMonths: months,
        scannedSheets: scannedSheets,
        cleanedSheets: cleanedSheets,
        deletedPhotos: deletedPhotos,
        skippedSharedPhotos: skippedSharedPhotos,
        failedPhotos: failedPhotos
      },
      alasan: "Pembersihan foto arsip meter lebih dari " + months + " bulan",
      meta: { source: "sheet-menu" }
    });

    return {
      success: failedPhotos === 0,
      retentionMonths: months,
      scannedSheets: scannedSheets,
      cleanedSheets: cleanedSheets,
      deletedPhotos: deletedPhotos,
      skippedSharedPhotos: skippedSharedPhotos,
      failedPhotos: failedPhotos,
      message: deletedPhotos > 0
        ? ("Berhasil membersihkan " + deletedPhotos + " foto arsip dari " + cleanedSheets.length + " sheet arsip (>" + months + " bulan)." +
          (skippedSharedPhotos > 0 ? " " + skippedSharedPhotos + " foto dilewati karena masih direferensikan sheet lain." : "") +
          (failedPhotos > 0 ? " " + failedPhotos + " foto gagal dihapus (tautan tetap disimpan)." : "") +
          " Angka meter tetap utuh.")
        : (failedPhotos > 0
          ? ("Gagal menghapus " + failedPhotos + " foto arsip; tautan tetap dipertahankan.")
          : ("Tidak ada foto arsip (> " + months + " bulan) yang perlu dibersihkan. Sheet arsip lama diperiksa: " + scannedSheets + "."))
    };
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function dialogBersihkanFotoArsipLama() {
  var ui = SpreadsheetApp.getUi();
  var confirm = ui.alert(
    "🧹 Bersihkan Foto Arsip (>12 Bulan)",
    "Tindakan ini akan memindahkan file foto Google Drive yang tertaut pada kolom K di sheet ARSIP METER berusia lebih dari 12 bulan ke Trash dan mengosongkan tautan fotonya.\n\nSheet arsip dan angka meter (kolom A:J) TIDAK akan dihapus. Lanjutkan?",
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  var result = bersihkanFotoArsipLama_(12);
  if (result && result.success) {
    ui.alert("✅ Selesai", result.message, ui.ButtonSet.OK);
  } else {
    ui.alert("❌ Gagal", (result && result.message) || "Gagal membersihkan foto arsip.", ui.ButtonSet.OK);
  }
}

