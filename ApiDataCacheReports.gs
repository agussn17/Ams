/**
 * AIR Management System — ApiDataCacheReports.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function getDataWriteSeqState_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var rawSeq = props.getProperty(DATA_WRITE_SEQ_PROP_KEY);
    var rawTs = props.getProperty(DATA_WRITE_TS_PROP_KEY);
    var parsedSeq = parseInt(rawSeq, 10);
    var seq = (isFinite(parsedSeq) && parsedSeq >= 0) ? parsedSeq : 0;
    var startedAt = parseInt(rawTs, 10);
    if (!isFinite(startedAt) || startedAt < 0) startedAt = 0;
    var isOdd = (seq % 2) === 1;
    var isStale = isOdd && startedAt > 0 && (Date.now() - startedAt > DATA_WRITE_STALE_MS);
    return {
      seq: seq,
      startedAt: startedAt,
      inProgress: isOdd && !isStale,
      stale: isStale,
      error: false
    };
  } catch (e) {
    console.error("Gagal membaca status seqlock ScriptProperties: " + e);
    // Fail-closed: anggap snapshot tidak stabil bila ScriptProperties gagal dibaca
    return { seq: -1, startedAt: 0, inProgress: true, stale: false, error: true };
  }
}

function beginDataMutation_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var state = getDataWriteSeqState_();
    if (state.error) {
      console.error("Gagal menandai awal mutasi seqlock: status sebelumnya tidak dapat dibaca.");
      return -1;
    }
    var prevWasOdd = (state.seq % 2) === 1;
    var prevStartedAt = state.startedAt;
    var baseEven = prevWasOdd ? state.seq + 1 : state.seq;
    var oddSeq = baseEven + 1;
    // Tulis timestamp terlebih dulu agar pembaca yang melihat seq ganjil selalu memiliki ts yang valid
    props.setProperty(DATA_WRITE_TS_PROP_KEY, String(Date.now()));
    try {
      props.setProperty(DATA_WRITE_SEQ_PROP_KEY, String(oddSeq));
    } catch (eSeq) {
      try {
        if (prevWasOdd && prevStartedAt > 0) {
          // F-02-R1: pulihkan timestamp lama bila sequence sebelumnya masih ganjil/stale
          // agar status tidak berubah menjadi startedAt=0 (inProgress permanen).
          props.setProperty(DATA_WRITE_TS_PROP_KEY, String(prevStartedAt));
        } else if (!prevWasOdd) {
          props.deleteProperty(DATA_WRITE_TS_PROP_KEY);
        }
      } catch (eCleanTs) {}
      throw eSeq;
    }
    return oddSeq;
  } catch (e) {
    console.error("Gagal menandai awal mutasi seqlock: " + e);
    return -1;
  }
}

function endDataMutation_(oddSeq) {
  try {
    var props = PropertiesService.getScriptProperties();
    var targetEven;
    if (typeof oddSeq === "number" && oddSeq >= 1 && oddSeq % 2 === 1) {
      targetEven = oddSeq + 1;
    } else {
      var st = getDataWriteSeqState_();
      if (st.error) {
        console.error("Gagal menutup penanda mutasi seqlock: status tidak dapat dibaca.");
        return -1;
      }
      targetEven = (st.seq % 2 === 1) ? st.seq + 1 : st.seq;
    }
    props.setProperty(DATA_WRITE_SEQ_PROP_KEY, String(targetEven));
    props.deleteProperty(DATA_WRITE_TS_PROP_KEY);
    return targetEven;
  } catch (e) {
    console.error("Gagal menutup penanda mutasi seqlock: " + e);
    return -1;
  }
}

function getDataVersion_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(DATA_VERSION_PROP_KEY);
    var parsed = parseInt(raw, 10);
    return isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch (e) {
    return 0;
  }
}

function naikkanDataVersion_() {
  var props = PropertiesService.getScriptProperties();
  var next = getDataVersion_() + 1;
  props.setProperty(DATA_VERSION_PROP_KEY, String(next));
  return next;
}

function shiftMonthKeySheet_(monthKey, deltaMonths) {
  var m = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return "";
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10) - 1 + Number(deltaMonths || 0);
  var d = new Date(Date.UTC(year, month, 1));
  var yOut = d.getUTCFullYear();
  var mOut = ("0" + (d.getUTCMonth() + 1)).slice(-2);
  return yOut + "-" + mOut;
}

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

function ambilArchivedReports_(ss, settings, allTransactions) {
  var reports = [];
  if (!ss) return reports;
  var sheets = ss.getSheets();
  var fallbackTarif = Number(settings && settings.tarifDefault) || 0;
  var prefix = "ARSIP METER ";
  var archiveTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    var name = String(sheet.getName() || "");
    if (name.indexOf(prefix) !== 0) continue;

    var rawPeriode = name.slice(prefix.length).trim();
    if (!rawPeriode) continue;
    var periodeName = formatPeriodeSheet(rawPeriode) || rawPeriode;
    var monthKey = periodToMonthKeySheet(periodeName) || rawPeriode.toLowerCase().replace(/[^a-z0-9]+/g, "-");

    var archCustomers = [];
    var archCustMap = {};
    var pelSheet = ss.getSheetByName(("ARSIP PELANGGAN " + rawPeriode).slice(0, 99))
      || ss.getSheetByName(("ARSIP PELANGGAN " + periodeName).slice(0, 99));
    if (pelSheet && pelSheet.getLastRow() >= 2) {
      var pRows = pelSheet.getDataRange().getValues();
      for (var p = 1; p < pRows.length; p++) {
        var pId = String(pRows[p][0] || "").trim();
        if (!pId) continue;
        var pTunggakan = Math.max(0, Number(pRows[p][3]) || 0);
        var pStatus = pTunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
        var custObj = {
          id: pId,
          nama: String(pRows[p][1] || ""),
          meterAwal: Number(pRows[p][2]) || 0,
          tunggakan: pTunggakan,
          status: pStatus
        };
        archCustomers.push(custObj);
        archCustMap[pId.toUpperCase()] = custObj;
      }
    }

    var archMeters = [];
    var detectedTarif = 0;
    if (sheet.getLastRow() >= 2) {
      var mRows = sheet.getDataRange().getValues();
      for (var m = 1; m < mRows.length; m++) {
        var mId = String(mRows[m][0] || "").trim();
        if (!mId) continue;
        var mIdUpper = mId.toUpperCase();
        var mLalu = Number(mRows[m][2]) || 0;
        var mKiniRaw = mRows[m][3];
        var hasValidMKini = mKiniRaw !== "" && mKiniRaw !== null && mKiniRaw !== undefined && isFinite(Number(mKiniRaw));
        var isRecorded = hasValidMKini && Number(mKiniRaw) >= mLalu;
        var mKini = hasValidMKini ? Number(mKiniRaw) : mLalu;
        var parseArchiveNumOrFallback_ = function(rawVal, fallbackVal) {
          if (rawVal === "" || rawVal === null || rawVal === undefined || typeof rawVal === "boolean") {
            return fallbackVal;
          }
          if (typeof rawVal === "string" && rawVal.trim() === "") {
            return fallbackVal;
          }
          var parsedVal = Number(rawVal);
          return isFinite(parsedVal) ? parsedVal : fallbackVal;
        };
        var mPemakaian = parseArchiveNumOrFallback_(mRows[m][4], Math.max(0, mKini - mLalu));
        var mTarif = parseArchiveNumOrFallback_(mRows[m][5], fallbackTarif);
        if (!detectedTarif && mTarif > 0) detectedTarif = mTarif;
        var mBiayaAir = parseArchiveNumOrFallback_(mRows[m][6], mPemakaian * mTarif);
        var mTunggakanLalu = parseArchiveNumOrFallback_(mRows[m][7], 0);
        var mTotalTagihan = parseArchiveNumOrFallback_(mRows[m][8], mBiayaAir + mTunggakanLalu);
        var mStatusRaw = String(mRows[m][9] || "").trim().toUpperCase();
        var mFotoUrl = String(mRows[m][10] || "").trim();
        var matchedCust = archCustMap[mIdUpper];
        var sisaTagihan = matchedCust
          ? Math.max(0, matchedCust.tunggakan)
          : (mStatusRaw === "LUNAS" ? 0 : mTotalTagihan);
        var terbayar = Math.max(0, mTotalTagihan - sisaTagihan);
        var finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");

        archMeters.push({
          id: mId,
          nama: String(mRows[m][1] || ""),
          meterLalu: mLalu,
          meterKini: mKini,
          pemakaian: mPemakaian,
          tarif: mTarif,
          biayaAir: mBiayaAir,
          tunggakanLalu: mTunggakanLalu,
          totalTagihan: mTotalTagihan,
          terbayar: terbayar,
          sisaTagihan: sisaTagihan,
          status: finalStatus,
          isRecorded: isRecorded,
          fotoUrl: mFotoUrl || undefined
        });

        if (!matchedCust && !pelSheet) {
          var derivedCust = {
            id: mId,
            nama: String(mRows[m][1] || ""),
            meterAwal: mLalu,
            tunggakan: sisaTagihan,
            status: sisaTagihan > 0 ? "BELUM LUNAS" : "LUNAS"
          };
          archCustomers.push(derivedCust);
          archCustMap[mIdUpper] = derivedCust;
        }
      }
    }

    var txSheet = ss.getSheetByName(("ARSIP TRANSAKSI " + rawPeriode).slice(0, 99))
      || ss.getSheetByName(("ARSIP TRANSAKSI " + periodeName).slice(0, 99));
    var archTxs = [];
    if (txSheet && txSheet.getLastRow() >= 2) {
      var tRows = txSheet.getDataRange().getValues();
      for (var tk = 1; tk < tRows.length; tk++) {
        if (!tRows[tk][0]) continue;
        var tSisa = Math.max(0, Number(tRows[tk][5]) || 0);
        var tMetode = String(tRows[tk][6]) || "Tunai";
        var tIsVoid = tMetode.toUpperCase() === "DIBATALKAN";
        var tCatatan = String(tRows[tk][10] || "").trim();
        archTxs.push({
          noTransaksi: String(tRows[tk][0]),
          tanggal: formatTanggalSheet(tRows[tk][1]),
          idPelanggan: String(tRows[tk][2]),
          namaPelanggan: String(tRows[tk][3]),
          totalTagihan: tMetode.toUpperCase() === "PENYESUAIAN"
            ? 0
            : (Number(tRows[tk][4]) || 0) + tSisa,
          jumlahBayar: Number(tRows[tk][4]) || 0,
          sisaTunggakan: tSisa,
          statusPembayaran: tIsVoid ? "DIBATALKAN" : (tSisa <= 0 ? "LUNAS" : "CICILAN"),
          keterangan: tCatatan || "Pembayaran Air",
          metode: tMetode,
          kasir: String(tRows[tk][7]) || "Admin Kasir",
          isCancelled: tIsVoid,
          cancelReason: tIsVoid && tCatatan ? tCatatan : undefined
        });
      }
    } else if (Array.isArray(allTransactions)) {
      archTxs = stripInternalTxFields_(allTransactions.filter(function(t) {
        return getTxMonthKeySheet(t.tanggal, t.noTransaksi) === monthKey;
      }));
    }

    reports.push({
      id: monthKey,
      periode: periodeName,
      archivedAt: archiveTs,
      source: "rollover",
      tarifDefault: detectedTarif || fallbackTarif,
      namaUsaha: (settings && settings.namaUsaha) || "",
      alamatUsaha: (settings && settings.alamatUsaha) || "",
      kontakHp: (settings && settings.kontakHp) || "",
      customers: archCustomers,
      meterRecords: archMeters,
      transactions: archTxs
    });
  }

  reports.sort(function(a, b) {
    return String(b.id || "").localeCompare(String(a.id || ""));
  });
  return reports;
}

function ambilArchivedReportsApi_() {
  var cacheKey = ARCHIVED_REPORTS_CACHE_PREFIX + getDataVersion_();
  try {
    var cached = CacheService.getScriptCache().get(cacheKey);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        return { success: true, status: "success", archivedReports: parsed };
      }
    }
  } catch (eCacheRead) {}

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settings = ambilSettings().settings;
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var allTransactions = sheetRiwayat
    ? mapRiwayatRowsToTransactions_(sheetRiwayat.getDataRange().getValues())
    : [];

  var reports = ambilArchivedReports_(ss, settings, allTransactions);
  try {
    var serialized = JSON.stringify(reports);
    if (utf8ByteLength_(serialized) <= ALL_DATA_CACHE_CHUNK_BYTES) {
      CacheService.getScriptCache().put(cacheKey, serialized, ALL_DATA_CACHE_TTL);
    }
  } catch (eCacheWrite) {}

  return { success: true, status: "success", archivedReports: reports };
}

function finalizeAllDataForSession_(payloadResult, session) {
  if (!payloadResult) return payloadResult;
  var isNonAdmin = isNonAdminSession_(session);
  var isPencatat = isPencatatSession_(session);
  var rawTx = Array.isArray(payloadResult.transactions) ? payloadResult.transactions : [];
  var scopedRequests = scopeRevisionRequestsForSession_(payloadResult.revisionRequests, session);
  if (isNonAdmin) {
    var activeKey = (payloadResult.activePeriodSummary && payloadResult.activePeriodSummary.monthKey) ||
      periodToMonthKeySheet((payloadResult.settings && payloadResult.settings.periodeAktif) || "");
    var scopedTx = isPencatat ? [] : rawTx.filter(function(t) {
      return !activeKey || getTxMonthKeySheet(t.tanggal, t.noTransaksi) === activeKey;
    });
    var scopedActiveCount = isPencatat ? 0 : scopedTx.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN";
    }).length;
    var nonAdminOut = {
      status: payloadResult.status,
      apiVersion: payloadResult.apiVersion,
      dataVersion: payloadResult.dataVersion,
      settings: payloadResult.settings,
      customers: payloadResult.customers,
      meterRecords: payloadResult.meterRecords,
      transactions: isPencatat ? [] : stripInternalTxFields_(scopedTx),
      revisionRequests: scopedRequests,
      activePeriodSummary: {
        periode: (payloadResult.activePeriodSummary && payloadResult.activePeriodSummary.periode) ||
          (payloadResult.settings && payloadResult.settings.periodeAktif) || "",
        monthKey: activeKey,
        transactionCount: scopedActiveCount
      },
      hasOlderHistory: false,
      includeAllHistory: false
    };
    if (payloadResult.snapshotUnstable) {
      nonAdminOut.snapshotUnstable = true;
    }
    return nonAdminOut;
  }
  var adminOut = {
    status: payloadResult.status,
    apiVersion: payloadResult.apiVersion,
    dataVersion: payloadResult.dataVersion,
    settings: payloadResult.settings,
    customers: payloadResult.customers,
    meterRecords: payloadResult.meterRecords,
    transactions: stripInternalTxFields_(rawTx),
    revisionRequests: scopedRequests,
    activePeriodSummary: payloadResult.activePeriodSummary,
    hasOlderHistory: payloadResult.hasOlderHistory === true,
    includeAllHistory: payloadResult.includeAllHistory === true
  };
  if (payloadResult.snapshotUnstable) {
    adminOut.snapshotUnstable = true;
  }
  return adminOut;
}

function ambilSemuaData(periodeFilter, session, includeAllHistory, _retryAttempt) {
  var retryAttempt = _retryAttempt || 0;
  var isNonAdmin = isPetugasSession_(session) || isPencatatSession_(session);
  var effectiveFilter = isNonAdmin ? "" : periodeFilter;
  var effectiveIncludeAll = !isNonAdmin && includeAllHistory === true;
  var startWriteState = getDataWriteSeqState_();
  var startVersion = getDataVersion_();
  var cacheKey = getAllDataCacheKey_(effectiveFilter, effectiveIncludeAll, startVersion);
  if (!startWriteState.inProgress && !startWriteState.error) {
    try {
      var cachedJson = readChunkedAllDataCache_(CacheService.getScriptCache(), cacheKey);
      if (cachedJson) {
        var checkWriteAfterCache = getDataWriteSeqState_();
        if (!checkWriteAfterCache.error && !checkWriteAfterCache.inProgress && checkWriteAfterCache.seq === startWriteState.seq) {
          return finalizeAllDataForSession_(JSON.parse(cachedJson), session);
        }
      }
    } catch (e) {}
  } else if (retryAttempt < 2) {
    if (typeof Utilities !== "undefined" && typeof Utilities.sleep === "function") {
      try { Utilities.sleep(150); } catch (eSleep) {}
    }
    return ambilSemuaData(periodeFilter, session, includeAllHistory, retryAttempt + 1);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settings = ambilSettings().settings;
  var tarif = settings.tarifDefault;
  var periode = settings.periodeAktif;
  
  var customers = ambilDataPelanggan().customers;
  var customerMap = {};
  for (var idxC = 0; idxC < customers.length; idxC++) {
    customerMap[String(customers[idxC].id || "").trim().toUpperCase()] = customers[idxC];
  }

  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var allTransactions = sheetRiwayat
    ? mapRiwayatRowsToTransactions_(sheetRiwayat.getDataRange().getValues())
    : [];

  var activePeriodKey = periodToMonthKeySheet(periode);
  var filterPeriodName = effectiveFilter ? formatPeriodeSheet(effectiveFilter) : "";
  var filterKey = filterPeriodName ? periodToMonthKeySheet(filterPeriodName) : "";
  var returnedTransactions;
  var hasOlderHistory = false;
  if (filterKey) {
    returnedTransactions = allTransactions.filter(function(t) { return getTxMonthKeySheet(t.tanggal, t.noTransaksi) === filterKey; });
  } else if (effectiveIncludeAll || !activePeriodKey) {
    returnedTransactions = allTransactions;
  } else {
    var cutoffMonthKey = shiftMonthKeySheet_(activePeriodKey, -2);
    returnedTransactions = allTransactions.filter(function(t) {
      var mk = getTxMonthKeySheet(t.tanggal, t.noTransaksi);
      return !mk || mk >= cutoffMonthKey;
    });
    hasOlderHistory = returnedTransactions.length < allTransactions.length;
  }

  var activePeriodTx = activePeriodKey
    ? allTransactions.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN" &&
        getTxMonthKeySheet(t.tanggal, t.noTransaksi) === activePeriodKey;
    })
    : allTransactions.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN";
    });

  var sheetInput = ss.getSheetByName("INPUT METER");
  var meterRecords = [];
  if (sheetInput) {
    var mRange = sheetInput.getDataRange();
    var mData = mRange.getValues();
    for (var j = 1; j < mData.length; j++) {
      if (mData[j][0]) {
        var mId = String(mData[j][0]);
        var mIdUpper = mId.trim().toUpperCase();
        var custMatch = customerMap[mIdUpper];
        var mLalu = Number(mData[j][2]) || 0;
        var mKiniRaw = mData[j][3];
        var hasValidMKini = mKiniRaw !== "" && mKiniRaw !== null && mKiniRaw !== undefined && isFinite(Number(mKiniRaw));
        var isRecorded = hasValidMKini && Number(mKiniRaw) >= mLalu;
        var mKini = hasValidMKini ? Number(mKiniRaw) : mLalu;

        var mPemakaianRaw = mData[j][4];
        var hasValidMPemakaian = mPemakaianRaw !== "" && mPemakaianRaw !== null && mPemakaianRaw !== undefined && isFinite(Number(mPemakaianRaw));
        var mPemakaian = hasValidMPemakaian ? Number(mPemakaianRaw) : Math.max(0, mKini - mLalu);

        var mTarifRaw = mData[j][5];
        var hasValidMTarif = mTarifRaw !== "" && mTarifRaw !== null && mTarifRaw !== undefined && isFinite(Number(mTarifRaw));
        var mTarif = hasValidMTarif ? Number(mTarifRaw) : tarif;

        var mBiayaAirRaw = mData[j][6];
        var hasValidMBiayaAir = mBiayaAirRaw !== "" && mBiayaAirRaw !== null && mBiayaAirRaw !== undefined && isFinite(Number(mBiayaAirRaw));
        var mBiayaAir = hasValidMBiayaAir ? Number(mBiayaAirRaw) : (mPemakaian * mTarif);

        var mTunggakanLaluRaw = mData[j][7];
        var hasValidMTunggakanLalu = mTunggakanLaluRaw !== "" && mTunggakanLaluRaw !== null && mTunggakanLaluRaw !== undefined && isFinite(Number(mTunggakanLaluRaw));
        var mTunggakanLalu = hasValidMTunggakanLalu ? Number(mTunggakanLaluRaw) : 0;

        var mTotalTagihanRaw = mData[j][8];
        var hasValidMTotalTagihan = mTotalTagihanRaw !== "" && mTotalTagihanRaw !== null && mTotalTagihanRaw !== undefined && isFinite(Number(mTotalTagihanRaw));
        var mTotalTagihan = hasValidMTotalTagihan ? Number(mTotalTagihanRaw) : (mBiayaAir + mTunggakanLalu);
        var mFotoUrl = String(mData[j][10] || "").trim();

        var sisaTagihan = 0;
        var finalStatus = "LUNAS";
        if (custMatch) {
          sisaTagihan = Math.max(0, custMatch.tunggakan);
          finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");
        } else {
          sisaTagihan = mTotalTagihan;
          finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");
        }
        var terbayar = Math.max(0, mTotalTagihan - sisaTagihan);

        meterRecords.push({
          id: mId,
          nama: String(mData[j][1]),
          meterLalu: mLalu,
          meterKini: mKini,
          pemakaian: mPemakaian,
          tarif: mTarif,
          biayaAir: mBiayaAir,
          tunggakanLalu: mTunggakanLalu,
          totalTagihan: mTotalTagihan,
          terbayar: terbayar,
          sisaTagihan: sisaTagihan,
          status: finalStatus,
          isRecorded: isRecorded,
          fotoUrl: mFotoUrl || undefined
        });
      }
    }
  }

  var totalKasPeriodeAktif = activePeriodTx.reduce(function(sum, t) {
    return sum + (Number(t.jumlahBayar) || 0);
  }, 0);
  
  var revisionRequests = ambilPengajuanRevisi_(ss);

  var endWriteState = getDataWriteSeqState_();
  var endVersion = getDataVersion_();
  var snapshotUnstable = (
    startWriteState.error ||
    endWriteState.error ||
    startWriteState.inProgress ||
    endWriteState.inProgress ||
    endWriteState.seq !== startWriteState.seq ||
    endVersion !== startVersion
  );
  if (snapshotUnstable && retryAttempt < 2) {
    if ((endWriteState.inProgress || endWriteState.error) && typeof Utilities !== "undefined" && typeof Utilities.sleep === "function") {
      try { Utilities.sleep(150); } catch (eSleepEnd) {}
    }
    return ambilSemuaData(periodeFilter, session, includeAllHistory, retryAttempt + 1);
  }

  if (snapshotUnstable) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "SNAPSHOT_UNSTABLE",
      message: "Data server sedang berubah dan belum dapat dibaca secara konsisten. Silakan coba lagi."
    };
  }

  var payloadResult = {
    status: "success",
    apiVersion: API_VERSION,
    dataVersion: endVersion,
    settings: settings,
    customers: customers,
    meterRecords: meterRecords,
    transactions: returnedTransactions,
    revisionRequests: revisionRequests,
    activePeriodSummary: {
      periode: periode,
      monthKey: activePeriodKey,
      transactionCount: activePeriodTx.length,
      totalKasMasuk: totalKasPeriodeAktif
    },
    hasOlderHistory: hasOlderHistory,
    includeAllHistory: effectiveIncludeAll
  };

  try {
    var serialized = JSON.stringify(payloadResult);
    writeChunkedAllDataCache_(CacheService.getScriptCache(), cacheKey, serialized, ALL_DATA_CACHE_TTL);
  } catch (e) {}

  return finalizeAllDataForSession_(payloadResult, session);
}

function ambilAuditLogsApi_(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("AUDIT_LOG");
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      success: true,
      status: "success",
      logs: [],
      totalCount: 0,
      offset: 0,
      hasMore: false,
      availableActions: []
    };
  }

  var lastRow = sheet.getLastRow();
  var colCount = Math.min(11, sheet.getMaxColumns());

  var cleanCell = function(val) {
    return String(val || "").replace(/^'/, "");
  };

  var filterAksi = String((data && data.aksi) || "").trim().toLowerCase();
  var filterEntityType = String((data && data.entityType) || "").trim().toLowerCase();
  var search = String((data && data.search) || "").trim().toLowerCase();
  var limit = Math.min(500, Math.max(20, Number(data && data.limit) || 250));
  var offset = Math.max(0, Math.floor(Number(data && data.offset) || 0));

  var actionSet = {};
  var matchedCount = 0;
  var pageLogs = [];
  var CHUNK_ROWS = 500;

  // AUDIT-PERF-001: baca secara bertahap dari baris terbaru untuk menekan puncak memori tanpa mengubah kontrak paginasi.
  for (var endRow = lastRow; endRow >= 2; endRow -= CHUNK_ROWS) {
    var startRow = Math.max(2, endRow - CHUNK_ROWS + 1);
    var numRows = endRow - startRow + 1;
    var rows = sheet.getRange(startRow, 1, numRows, colCount).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      var row = rows[i];
      var timestamp = formatTanggalSheet(row[0]);
      var requestId = cleanCell(row[1]);
      var username = cleanCell(row[2]);
      var role = cleanCell(row[3]);
      var aksi = cleanCell(row[4]);
      var entityType = cleanCell(row[5]);
      var entityId = cleanCell(row[6]);
      var sebelum = cleanCell(row[7]);
      var sesudah = cleanCell(row[8]);
      var alasan = cleanCell(row[9]);
      var meta = cleanCell(row[10]);

      if (!timestamp && !requestId && !username && !aksi) continue;

      if (aksi) {
        actionSet[aksi] = true;
      }

      if (filterAksi && filterAksi !== "all" && aksi.toLowerCase() !== filterAksi) {
        continue;
      }
      if (filterEntityType && filterEntityType !== "all" && entityType.toLowerCase() !== filterEntityType) {
        continue;
      }
      if (search) {
        var haystack = (
          timestamp + " " +
          requestId + " " +
          username + " " +
          aksi + " " +
          entityType + " " +
          entityId + " " +
          alasan + " " +
          sebelum + " " +
          sesudah + " " +
          meta
        ).toLowerCase();
        if (haystack.indexOf(search) === -1) {
          continue;
        }
      }

      if (matchedCount >= offset && pageLogs.length < limit) {
        pageLogs.push({
          timestamp: timestamp,
          requestId: requestId,
          username: username,
          role: role,
          aksi: aksi,
          entityType: entityType,
          entityId: entityId,
          sebelum: sebelum,
          sesudah: sesudah,
          alasan: alasan,
          meta: meta
        });
      }
      matchedCount++;
    }
  }

  var availableActions = Object.keys(actionSet).sort();

  return {
    success: true,
    status: "success",
    logs: pageLogs,
    totalCount: matchedCount,
    offset: offset,
    hasMore: offset + pageLogs.length < matchedCount,
    availableActions: availableActions
  };
}
