/**
 * AIR Management System — CoreSpreadsheet.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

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

function amanSel_(val) {
  if (val === null || val === undefined) return "";
  var s = String(val);
  if (/^[\t\r\n ]*[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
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
