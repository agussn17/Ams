/**
 * AIR Management System — ApiSettings.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function getApiDefaultPeriode_() {
  if (typeof getDefaultPeriodeJakarta_ === "function") return getDefaultPeriodeJakarta_();
  if (typeof getPeriodeSaatIniJakarta_ === "function") return getPeriodeSaatIniJakarta_();
  return Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM");
}

function formatPeriodeSheet(val) {
  if (!val) return getApiDefaultPeriode_();
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    var ym = Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM").split("-");
    var idx = parseInt(ym[1], 10) - 1;
    return (bulanId[idx] || ym[1]) + " " + ym[0];
  }
  var str = String(val).trim();
  var stripped = str.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(stripped) || /\b(GMT|UTC)\b/i.test(stripped) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(stripped)) {
    var parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      var ymIso = Utilities.formatDate(parsed, "Asia/Jakarta", "yyyy-MM").split("-");
      var idxIso = parseInt(ymIso[1], 10) - 1;
      return (bulanId[idxIso] || ymIso[1]) + " " + ymIso[0];
    }
  }
  var ymOnly = str.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (ymOnly) {
    var idxYm = parseInt(ymOnly[2], 10) - 1;
    if (idxYm >= 0 && idxYm < 12) {
      return bulanId[idxYm] + " " + ymOnly[1];
    }
  }
  return str || getApiDefaultPeriode_();
}

function formatTanggalSheet(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd HH:mm:ss");
  }
  var str = String(val).trim();
  if (!str) return "";

  // 1. YYYY-MM-DD[ HH:mm[:ss]]
  var ymdOnly = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (ymdOnly) {
    return (
      ymdOnly[1] + "-" +
      ("0" + ymdOnly[2]).slice(-2) + "-" +
      ("0" + ymdOnly[3]).slice(-2) + " " +
      ("0" + (ymdOnly[4] || "00")).slice(-2) + ":" +
      ("0" + (ymdOnly[5] || "00")).slice(-2) + ":" +
      ("0" + (ymdOnly[6] || "00")).slice(-2)
    );
  }

  // 2. DD/MM/YYYY[ HH:mm[:ss]]
  var dmyOnly = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (dmyOnly) {
    return (
      dmyOnly[3] + "-" +
      ("0" + dmyOnly[2]).slice(-2) + "-" +
      ("0" + dmyOnly[1]).slice(-2) + " " +
      ("0" + (dmyOnly[4] || "00")).slice(-2) + ":" +
      ("0" + (dmyOnly[5] || "00")).slice(-2) + ":" +
      ("0" + (dmyOnly[6] || "00")).slice(-2)
    );
  }

  // 3. ISO timestamp or raw Date.toString() e.g. "Thu Dec 10 2026 21:26:39 GMT+0700 (Waktu Indonesia Barat)"
  var stripped = str.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(stripped) || /\b(GMT|UTC)\b/i.test(stripped) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(stripped)) {
    var parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      return Utilities.formatDate(parsed, "GMT+7", "yyyy-MM-dd HH:mm:ss");
    }
  }

  return str;
}

function periodToMonthKeySheet(periodeStr) {
  var clean = formatPeriodeSheet(periodeStr);
  var aliases = {
    januari: "01", jan: "01", january: "01",
    februari: "02", feb: "02", february: "02",
    maret: "03", mar: "03", march: "03",
    april: "04", apr: "04",
    mei: "05", may: "05",
    juni: "06", jun: "06", june: "06",
    juli: "07", jul: "07", july: "07",
    agustus: "08", agu: "08", ags: "08", aug: "08", august: "08",
    september: "09", sep: "09", sept: "09",
    oktober: "10", okt: "10", oct: "10", october: "10",
    november: "11", nov: "11", nopember: "11",
    desember: "12", des: "12", dec: "12", december: "12"
  };
  var ymMatch = String(clean).match(/^(\d{4})[-/](\d{1,2})$/);
  if (ymMatch) {
    return ymMatch[1] + "-" + ("0" + ymMatch[2]).slice(-2);
  }
  var parts = String(clean).trim().split(/[\s\-/]+/);
  if (parts.length >= 2) {
    var mNum = aliases[parts[0].toLowerCase()];
    var yNum = parts[parts.length - 1];
    if (mNum && /^\d{4}$/.test(yNum)) {
      return yNum + "-" + mNum;
    }
  }
  return "";
}

function parseValidTanggalMonthKey_(formattedDateStr) {
  if (!formattedDateStr) return "";
  var match = String(formattedDateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[\s]+(\d{2}):(\d{2}):(\d{2}))?$/);
  if (!match) return "";
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  var checkDate = new Date(year, month - 1, day);
  if (
    checkDate.getFullYear() !== year ||
    checkDate.getMonth() !== month - 1 ||
    checkDate.getDate() !== day
  ) {
    return "";
  }
  if (match[4] !== undefined) {
    var hour = Number(match[4]);
    var minute = Number(match[5]);
    var second = Number(match[6]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return "";
    }
  }
  return match[1] + "-" + match[2];
}

function getTxMonthKeySheet(txTanggal, noTransaksi) {
  var tStr = formatTanggalSheet(txTanggal);
  var ymd = tStr.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    return ymd[1] + "-" + ("0" + ymd[2]).slice(-2);
  }
  var dmy = tStr.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return dmy[3] + "-" + ("0" + dmy[2]).slice(-2);
  }
  if (noTransaksi) {
    var trx = String(noTransaksi).match(/TRX-(\d{4})(\d{2})/);
    if (trx) return trx[1] + "-" + trx[2];
  }
  return "";
}

function ambilSettings() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  var settings = {
    tarifDefault: 19000,
    namaUsaha: "Distribusi Air",
    periodeAktif: getApiDefaultPeriode_(),
    alamatUsaha: "Wilayah Operasional Distribusi Air",
    kontakHp: "081234567890",
    catatanStruk: "Terima kasih.",
    namaBankRek: "Kasir Tunai / Rekening Operasional",
    batasLonjakan: 40,
    batasSelisihRekonsiliasi: 50000
  };
  if (sheetSetting) {
    if (sheetSetting.getMaxRows() < 9) {
      sheetSetting.insertRowsAfter(sheetSetting.getMaxRows(), 9 - sheetSetting.getMaxRows());
    }
    var sVals = sheetSetting.getRange("B1:B9").getValues();
    settings.tarifDefault = Number(sVals[0][0]) || 19000;
    settings.namaUsaha = String(sVals[1][0] || settings.namaUsaha);
    settings.periodeAktif = formatPeriodeSheet(sVals[2][0]);
    settings.alamatUsaha = String(sVals[3][0] || settings.alamatUsaha);
    settings.kontakHp = String(sVals[4][0] || settings.kontakHp);
    settings.catatanStruk = String(sVals[5][0] || settings.catatanStruk);
    settings.namaBankRek = String(sVals[6][0] || settings.namaBankRek);
    var batasVal = Number(sVals[7][0]);
    settings.batasLonjakan = (isFinite(batasVal) && batasVal > 0) ? batasVal : 40;
    var rawSelisih = sVals[8][0];
    var selisihVal = (rawSelisih === "" || rawSelisih === null || rawSelisih === undefined) ? NaN : Number(rawSelisih);
    settings.batasSelisihRekonsiliasi = (isFinite(selisihVal) && selisihVal >= 0) ? selisihVal : 50000;
  }
  return { status: "success", settings: settings };
}

function updateSettingsApi(settings, alasanParam) {
  var cfg = settings || {};
  var rawAlasan = alasanParam || cfg.alasan || cfg.reason || "";
  var alasanCheck = typeof validasiAlasanMin_ === "function"
    ? validasiAlasanMin_(rawAlasan, 5, "Alasan perubahan pengaturan")
    : (String(rawAlasan).trim().length >= 5
      ? { ok: true, value: String(rawAlasan).trim() }
      : { ok: false, message: "Alasan perubahan pengaturan wajib diisi minimal 5 karakter." });
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  if (!sheetSetting) {
    return { success: false, status: "error", message: "Sheet SETTING tidak ditemukan." };
  }
  if (sheetSetting.getMaxRows() < 9) {
    sheetSetting.insertRowsAfter(sheetSetting.getMaxRows(), 9 - sheetSetting.getMaxRows());
  }
  var beforeVals = sheetSetting.getRange("B1:B9").getValues();
  var beforeBatas = Number(beforeVals[7][0]);
  var rawBeforeSelisih = beforeVals[8][0];
  var beforeSelisih = (rawBeforeSelisih === "" || rawBeforeSelisih === null || rawBeforeSelisih === undefined) ? NaN : Number(rawBeforeSelisih);
  var before = {
    tarifDefault: Number(beforeVals[0][0]) || 0,
    namaUsaha: String(beforeVals[1][0] || ""),
    alamatUsaha: String(beforeVals[3][0] || ""),
    kontakHp: String(beforeVals[4][0] || ""),
    catatanStruk: String(beforeVals[5][0] || ""),
    namaBankRek: String(beforeVals[6][0] || ""),
    batasLonjakan: (isFinite(beforeBatas) && beforeBatas > 0) ? beforeBatas : 40,
    batasSelisihRekonsiliasi: (isFinite(beforeSelisih) && beforeSelisih >= 0) ? beforeSelisih : 50000
  };
  var frozenRows = 0;
  var nextVals = beforeVals.map(function(row) { return [row[0]]; });
  if (cfg.tarifDefault !== undefined && Number(cfg.tarifDefault) > 0) {
    var nextTarif = Number(cfg.tarifDefault);
    if (nextTarif !== before.tarifDefault) {
      // Bekukan tarif seluruh baris INPUT METER yang sudah dicatat SEBELUM mengubah SETTING!B1
      frozenRows = bekukanTarifBarisTercatat_(ss, before.tarifDefault || 19000);
    }
    nextVals[0][0] = nextTarif;
  }
  if (cfg.namaUsaha !== undefined) nextVals[1][0] = safeCell_(String(cfg.namaUsaha));
  // Pertahankan nextVals[2][0] (B3 / periodeAktif) tanpa diubah
  if (cfg.alamatUsaha !== undefined) nextVals[3][0] = safeCell_(String(cfg.alamatUsaha));
  if (cfg.kontakHp !== undefined) nextVals[4][0] = safeCell_(String(cfg.kontakHp));
  if (cfg.catatanStruk !== undefined) nextVals[5][0] = safeCell_(String(cfg.catatanStruk));
  if (cfg.namaBankRek !== undefined) nextVals[6][0] = safeCell_(String(cfg.namaBankRek));
  if (cfg.batasLonjakan !== undefined && isFinite(Number(cfg.batasLonjakan)) && Number(cfg.batasLonjakan) > 0) {
    if (String(sheetSetting.getRange("A8").getValue() || "").trim() === "") {
      sheetSetting.getRange("A8").setValue("Batas Lonjakan Pemakaian (m³)");
    }
    nextVals[7][0] = Math.round(Number(cfg.batasLonjakan));
  }
  if (cfg.batasSelisihRekonsiliasi !== undefined && isFinite(Number(cfg.batasSelisihRekonsiliasi)) && Number(cfg.batasSelisihRekonsiliasi) >= 0) {
    if (String(sheetSetting.getRange("A9").getValue() || "").trim() === "") {
      sheetSetting.getRange("A9").setValue("Batas Selisih Rekonsiliasi");
    }
    nextVals[8][0] = Math.round(Number(cfg.batasSelisihRekonsiliasi));
  }
  sheetSetting.getRange("B1:B9").setValues(nextVals);
  SpreadsheetApp.flush();
  var afterVals = sheetSetting.getRange("B1:B9").getValues();
  var afterBatas = Number(afterVals[7][0]);
  var rawAfterSelisih = afterVals[8][0];
  var afterSelisih = (rawAfterSelisih === "" || rawAfterSelisih === null || rawAfterSelisih === undefined) ? NaN : Number(rawAfterSelisih);
  var after = {
    tarifDefault: Number(afterVals[0][0]) || 0,
    namaUsaha: String(afterVals[1][0] || ""),
    alamatUsaha: String(afterVals[3][0] || ""),
    kontakHp: String(afterVals[4][0] || ""),
    catatanStruk: String(afterVals[5][0] || ""),
    namaBankRek: String(afterVals[6][0] || ""),
    batasLonjakan: (isFinite(afterBatas) && afterBatas > 0) ? afterBatas : 40,
    batasSelisihRekonsiliasi: (isFinite(afterSelisih) && afterSelisih >= 0) ? afterSelisih : 50000
  };
  return {
    success: true,
    status: "success",
    frozenRows: frozenRows,
    message: "Pengaturan berhasil disimpan ke server.",
    _audit: {
      entityType: "SETTINGS",
      entityId: "SETTING",
      sebelum: before,
      sesudah: after,
      alasan: alasanCheck.value,
      meta: frozenRows > 0 ? { frozenTarifRows: frozenRows } : ""
    }
  };
}
