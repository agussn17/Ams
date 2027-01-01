/**
 * AIR Management System — ApiSync.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function syncDatabase(payload) {
  return sinkronkanSemuaDataDariApp(payload);
}

function buildInputMeterSyncRow_(row, rec, defaultTarif, cleanPeriode, meterStatusMap, existingFotoMap) {
  var parseSyncFiniteOrFallback_ = function(rawVal, fallbackVal) {
    if (rawVal === undefined || rawVal === null || typeof rawVal === "boolean") return fallbackVal;
    if (typeof rawVal === "string" && rawVal.trim() === "") return fallbackVal;
    var parsedVal = Number(rawVal);
    return isFinite(parsedVal) ? parsedVal : fallbackVal;
  };
  var meterLalu = parseSyncFiniteOrFallback_(rec.meterLalu, 0);
  var meterKiniNum = parseSyncFiniteOrFallback_(rec.meterKini, meterLalu);
  var parsedPemakaian = parseSyncFiniteOrFallback_(rec.pemakaian, NaN);
  var pemakaian = isFinite(parsedPemakaian) ? Math.max(0, parsedPemakaian) : Math.max(0, meterKiniNum - meterLalu);
  var parsedTarif = parseSyncFiniteOrFallback_(rec.tarif, NaN);
  var tarif = (isFinite(parsedTarif) && parsedTarif >= 0) ? parsedTarif : defaultTarif;
  var biayaAir = parseSyncFiniteOrFallback_(rec.biayaAir, pemakaian * tarif);
  var tunggakanLalu = parseSyncFiniteOrFallback_(rec.tunggakanLalu, 0);
  var parsedTotalTagihan = parseSyncFiniteOrFallback_(rec.totalTagihan, NaN);
  var totalTagihan = isFinite(parsedTotalTagihan) ? Math.max(parsedTotalTagihan, biayaAir + tunggakanLalu) : (biayaAir + tunggakanLalu);
  var terbayar = parseSyncFiniteOrFallback_(rec.terbayar, 0);
  var parsedSisa = parseSyncFiniteOrFallback_(rec.sisaTagihan, NaN);
  var sisaTagihan = isFinite(parsedSisa)
    ? Math.max(0, parsedSisa)
    : (String(rec.status || "").toUpperCase() === "LUNAS" ? 0 : Math.max(0, totalTagihan - terbayar));

  var meterKiniCell = (rec.isRecorded || meterKiniNum !== meterLalu) ? meterKiniNum : "";
  var hasMeterInput = meterKiniCell !== "";
  var recIdKey = String(rec.id || "").trim().toUpperCase();
  var statusFinal = meterStatusMap[recIdKey] ||
    (sisaTagihan > 0 ? "BELUM LUNAS" : (hasMeterInput ? "LUNAS" : "BELUM INPUT"));

  var rawFoto = String(rec.fotoMeter || rec.fotoUrl || "").trim();
  var fotoUrlFinal = (existingFotoMap && existingFotoMap[recIdKey]) || "";
  if (rawFoto.indexOf("data:image/") === 0 && typeof simpanFotoMeterKeDrive === "function") {
    var uploadedUrl = simpanFotoMeterKeDrive(rec.id, rec.nama, cleanPeriode, rawFoto);
    if (uploadedUrl) fotoUrlFinal = uploadedUrl;
  } else if (rawFoto && typeof extractDriveFileIdGas_ === "function" && extractDriveFileIdGas_(rawFoto)) {
    fotoUrlFinal = rawFoto;
  }

  return [
    safeCell_(String(rec.id || "").trim()),
    '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
    '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
    meterKiniCell,
    '=IF(D' + row + '=""; ""; MAX(0; D' + row + '-C' + row + '))',
    hasMeterInput ? tarif : '=SETTING!$B$1',
    '=IF(E' + row + '=""; ""; E' + row + '*F' + row + ')',
    meterKiniCell !== "" ? tunggakanLalu : '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
    '=IF(G' + row + '=""; H' + row + '; G' + row + '+H' + row + ')',
    '=IF(D' + row + '=""; IF(H' + row + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + row + '<=0; IF(H' + row + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))',
    fotoUrlFinal
  ];
}

function sinkronkanSemuaDataDariApp(payload) {
  var req = payload || {};
  var mode = String(req.mode || "append-missing").trim().toLowerCase();
  if (mode !== "append-missing" && mode !== "replace-master") {
    return {
      success: false,
      status: "error",
      message: "Mode sinkronisasi tidak valid ('" + mode + "'). Gunakan 'append-missing' atau 'replace-master'."
    };
  }
  if (mode === "replace-master" && String(req.confirmPhrase || "").trim() !== "GANTI DATA MASTER") {
    return {
      success: false,
      status: "error",
      message: "Mode ganti data master membutuhkan frasa konfirmasi persis: GANTI DATA MASTER."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var customers = Array.isArray(req.customers) ? req.customers : [];
  var meterRecords = Array.isArray(req.meterRecords) ? req.meterRecords : [];
  var transactions = Array.isArray(req.transactions) ? req.transactions : [];
  if (customers.length > MAX_SYNC_CUSTOMERS || meterRecords.length > MAX_SYNC_METERS || transactions.length > MAX_SYNC_TX) {
    return {
      success: false,
      status: "error",
      code: "SYNC_LIMIT_EXCEEDED",
      message: "Jumlah data sinkronisasi melebihi batas aman server (maks " + MAX_SYNC_CUSTOMERS + " pelanggan/meter, " + MAX_SYNC_TX + " transaksi)."
    };
  }
  var settings = req.settings || {};
  var defaultTarif = Number(settings.tarifDefault) || 19000;
  var cleanPeriode = formatPeriodeSheet(settings.periodeAktif);

  if (mode === "replace-master" && customers.length === 0) {
    return {
      success: false,
      status: "error",
      message: "Mode ganti data master ditolak karena daftar pelanggan kosong."
    };
  }

  // AMS-23: wajibkan expectedDataVersion pada replace-master agar data lama tidak menimpa seluruh saldo pelanggan.
  var hasExpectedVersion = req.expectedDataVersion !== undefined && req.expectedDataVersion !== null && req.expectedDataVersion !== "";
  if (mode === "replace-master" && !hasExpectedVersion) {
    return {
      success: false,
      status: "error",
      code: "VERSION_REQUIRED",
      message: "Mode ganti data master wajib menyertakan expectedDataVersion terbaru dari server. Tarik data terbaru terlebih dahulu."
    };
  }
  if (hasExpectedVersion) {
    var currentServerVersion = getDataVersion_();
    if (Number(req.expectedDataVersion) !== Number(currentServerVersion)) {
      return {
        success: false,
        status: "error",
        code: "VERSION_CONFLICT",
        serverDataVersion: currentServerVersion,
        message: "Versi data server telah berubah (server v" + currentServerVersion + "). Tarik data terbaru terlebih dahulu sebelum mengirim ulang."
      };
    }
  }

  // H4: Cegah perangkat dengan periode lama menimpa data server
  var sheetSetting = ss.getSheetByName("SETTING");
  var serverPeriode = "";
  if (sheetSetting) {
    serverPeriode = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
    if (settings.periodeAktif && cleanPeriode !== serverPeriode) {
      return {
        success: false,
        status: "error",
        message: "Periode perangkat (" + cleanPeriode + ") berbeda dengan server (" + serverPeriode + "). Tarik data server terlebih dahulu."
      };
    }
  }

  // T3-02 + NW-17 + NW-19: Validasi ketat seluruh settings.tarifDefault, pelanggan, dan meter SEBELUM backup Drive atau mengubah satu sel pun.
  if (mode === "replace-master") {
    function parseStrictNonNegNum_(raw) {
      if (raw === undefined || raw === null || raw === "") {
        return { ok: true, provided: false, value: 0 };
      }
      if (typeof raw === "boolean" || typeof raw === "object") {
        return { ok: false, provided: true, value: NaN };
      }
      if (typeof raw === "string") {
        var trimmedRaw = raw.trim();
        if (trimmedRaw === "") {
          return { ok: false, provided: true, value: NaN };
        }
        var strNum = Number(trimmedRaw);
        if (!isFinite(strNum) || strNum < 0) {
          return { ok: false, provided: true, value: NaN };
        }
        return { ok: true, provided: true, value: strNum };
      }
      if (typeof raw !== "number" || !isFinite(raw) || raw < 0) {
        return { ok: false, provided: true, value: NaN };
      }
      return { ok: true, provided: true, value: raw };
    }

    if (settings.tarifDefault !== undefined && settings.tarifDefault !== null && settings.tarifDefault !== "") {
      var tarifCheck = parseStrictNonNegNum_(settings.tarifDefault);
      if (!tarifCheck.ok || tarifCheck.value <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SETTINGS_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: tarifDefault tidak valid (" + String(settings.tarifDefault) + "). Harus berupa angka lebih dari 0. Tidak ada data yang diubah."
        };
      }
      defaultTarif = tarifCheck.value;
    }

    var seenCustomerIds = {};
    for (var vc = 0; vc < customers.length; vc++) {
      var vcItem = customers[vc];
      if (!vcItem || typeof vcItem !== "object") {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data pelanggan pada indeks " + vc + " tidak valid. Tidak ada data yang diubah."
        };
      }
      var vcId = String(vcItem.id || "").trim();
      var vcNama = String(vcItem.nama || "").trim();
      if (!vcId || !vcNama) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: pelanggan pada indeks " + vc + " memiliki ID atau Nama kosong. Tidak ada data yang diubah."
        };
      }
      var vcIdKey = vcId.toUpperCase();
      if (seenCustomerIds[vcIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID pelanggan duplikat '" + vcId + "'. Tidak ada data yang diubah."
        };
      }
      seenCustomerIds[vcIdKey] = true;
      var vcMeterAwalCheck = parseStrictNonNegNum_(vcItem.meterAwal);
      if (!vcMeterAwalCheck.ok) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: meterAwal pelanggan '" + vcId + "' tidak valid (" + String(vcItem.meterAwal) + "). Tidak ada data yang diubah."
        };
      }
      var vcTunggakanCheck = parseStrictNonNegNum_(vcItem.tunggakan);
      if (!vcTunggakanCheck.ok) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: tunggakan pelanggan '" + vcId + "' tidak valid (" + String(vcItem.tunggakan) + "). Tidak ada data yang diubah."
        };
      }
    }

    var seenMeterIds = {};
    var meterNumericFields = ["meterLalu", "meterKini", "tarif", "biayaAir", "tunggakanLalu", "totalTagihan", "terbayar", "sisaTagihan"];
    for (var vm = 0; vm < meterRecords.length; vm++) {
      var vmItem = meterRecords[vm];
      if (!vmItem || typeof vmItem !== "object") {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data meter pada indeks " + vm + " tidak valid. Tidak ada data yang diubah."
        };
      }
      var vmId = String(vmItem.id || "").trim();
      if (!vmId) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data meter pada indeks " + vm + " memiliki ID kosong. Tidak ada data yang diubah."
        };
      }
      var vmIdKey = vmId.toUpperCase();
      if (seenMeterIds[vmIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID data meter duplikat '" + vmId + "'. Tidak ada data yang diubah."
        };
      }
      if (!seenCustomerIds[vmIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID data meter '" + vmId + "' tidak ditemukan pada daftar pelanggan (data meter yatim). Tidak ada data yang diubah."
        };
      }
      seenMeterIds[vmIdKey] = true;
      for (var mn = 0; mn < meterNumericFields.length; mn++) {
        var fName = meterNumericFields[mn];
        var numCheck = parseStrictNonNegNum_(vmItem[fName]);
        if (!numCheck.ok) {
          return {
            success: false,
            status: "error",
            code: "INVALID_METER_DATA",
            message: "Sinkronisasi ganti data master dibatalkan: field '" + fName + "' meter '" + vmId + "' tidak valid (" + String(vmItem[fName]) + "). Tidak ada data yang diubah."
          };
        }
      }
    }
  }

  // NW-04: Validasi seluruh tanggal transaksi baru SEBELUM menulis satu sel pun pada mode append-missing.
  // Tolak batch secara keseluruhan bila ada tanggal kosong/tidak dapat diparse (jangan fallback ke waktu server).
  if (mode === "append-missing" && transactions.length > 0) {
    var preSheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var preExistingTxIds = {};
    if (preSheetRiwayat) {
      var preRVals = preSheetRiwayat.getDataRange().getValues();
      for (var pri = 1; pri < preRVals.length; pri++) {
        var prNo = String(preRVals[pri][0] || "").trim();
        if (prNo) preExistingTxIds[prNo] = true;
      }
    }
    var preAllowedSyncMethods = {
      "TUNAI": "Tunai",
      "TRANSFER": "Transfer",
      "PENYESUAIAN": "PENYESUAIAN",
      "DIBATALKAN": "DIBATALKAN",
      "REVISI METER": "REVISI METER",
      "REVISI PEMBAYARAN": "REVISI PEMBAYARAN"
    };
    for (var pti = 0; pti < transactions.length; pti++) {
      var pt = transactions[pti];
      var pNoTrx = String((pt && pt.noTransaksi) || "").trim();
      if (!pNoTrx || preExistingTxIds[pNoTrx]) continue;
      var pRawM = String(pt.isCancelled ? "DIBATALKAN" : (pt.metode || "Tunai")).trim().toUpperCase();
      if (!preAllowedSyncMethods[pRawM]) continue;
      var pRawBayar = Number(pt.jumlahBayar);
      if (!isFinite(pRawBayar) || pRawBayar < 0 || Math.floor(pRawBayar) !== pRawBayar) continue;
      var pRawSisa = (pt.sisaTunggakan !== undefined && pt.sisaTunggakan !== "") ? Number(pt.sisaTunggakan) : 0;
      if (!isFinite(pRawSisa) || pRawSisa < 0) continue;
      preExistingTxIds[pNoTrx] = true;
      var pTglFmt = formatTanggalSheet(pt.tanggal);
      var pMonthKey = parseValidTanggalMonthKey_(pTglFmt);
      if (!pTglFmt || !pMonthKey) {
        return {
          success: false,
          status: "error",
          code: "INVALID_TRANSACTION_DATE",
          message: "Sinkronisasi dibatalkan: tanggal transaksi '" + pNoTrx + "' kosong atau tidak valid (" + String(pt.tanggal || "") + "). Tidak ada data yang diubah."
        };
      }
    }
  }

  // WAJIB untuk replace-master: Buat salinan backup di Drive (password USERS disamarkan) sebelum mengubah sheet; batalkan jika gagal!
  var backupName = "";
  if (mode === "replace-master") {
    var stampBackup = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    backupName = "BACKUP_AIR_" + stampBackup;
    var backupCopy = null;
    try {
      backupCopy = typeof buatBackupSpreadsheet_ === "function"
        ? buatBackupSpreadsheet_(ss, backupName, "Manual")
        : DriveApp.getFileById(ss.getId()).makeCopy(backupName);
      bersihkanSheetUsersPadaBackup_(backupCopy);
    } catch (errBackup) {
      if (backupCopy && backupCopy.setTrashed) {
        try { backupCopy.setTrashed(true); } catch (eTrashCopy) {}
      }
      return {
        success: false,
        status: "error",
        message: "Sinkronisasi dibatalkan karena gagal membuat backup Google Drive yang aman (" + errBackup + "). Tidak ada data yang diubah."
      };
    }
    try {
      bersihkanBackupDriveLama_(MAX_DRIVE_BACKUPS, MAX_DAILY_BACKUP_DAYS);
    } catch (errCleanup) {
      console.error("Gagal membersihkan backup lama: " + errCleanup);
    }
  }

  // Peta pelanggan untuk validasi silang status pelunasan (single source of truth: tunggakan > 0)
  var customerMap = {};
  for (var idx = 0; idx < customers.length; idx++) {
    var custItem = customers[idx];
    if (!custItem || !custItem.id) continue;
    var custTunggakan = Math.max(0, Number(custItem.tunggakan) || 0);
    var custStatus = custTunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
    var custKey = String(custItem.id).trim().toUpperCase();
    customerMap[custKey] = {
      id: custItem.id,
      nama: custItem.nama,
      meterAwal: Number(custItem.meterAwal) || 0,
      tunggakan: custTunggakan,
      status: custStatus
    };
  }

  var meterStatusMap = {};
  for (var recIdx = 0; recIdx < meterRecords.length; recIdx++) {
    var meterRec = meterRecords[recIdx];
    if (!meterRec || !meterRec.id) continue;
    var meterRecKey = String(meterRec.id).trim().toUpperCase();
    var custRefForMeter = customerMap[meterRecKey];
    var meterLaluForStatus = Number(meterRec.meterLalu) || 0;
    var meterKiniForStatus = meterRec.meterKini !== undefined && meterRec.meterKini !== ""
      ? Number(meterRec.meterKini)
      : meterLaluForStatus;
    var meterRecorded = Boolean(meterRec.isRecorded) || meterKiniForStatus !== meterLaluForStatus;
    var totalForStatus = Number(meterRec.totalTagihan) || 0;
    var remainingForStatus = meterRec.sisaTagihan !== undefined
      ? Math.max(0, Number(meterRec.sisaTagihan) || 0)
      : (String(meterRec.status || "").toUpperCase() === "LUNAS"
        ? 0
        : Math.max(totalForStatus, custRefForMeter ? custRefForMeter.tunggakan : 0));
    var meterStatus = remainingForStatus > 0 ||
      (String(meterRec.status || "").toUpperCase() === "BELUM LUNAS" && totalForStatus > 0)
      ? "BELUM LUNAS"
      : (meterRecorded ? "LUNAS" : (custRefForMeter && custRefForMeter.tunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT"));
    meterStatusMap[meterRecKey] = meterStatus;
    if (custRefForMeter && meterRecorded) {
      custRefForMeter.status = meterStatus === "BELUM LUNAS" ? "BELUM LUNAS" : "LUNAS";
    }
  }

  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");

  var counts = {
    customersAdded: 0,
    customersReplaced: 0,
    customersSkipped: 0,
    metersAdded: 0,
    metersReplaced: 0,
    transactionsAdded: 0,
    transactionsSkipped: 0,
    settingsUpdated: 0
  };
  var skippedCustomers = [];
  var skippedTransactions = [];
  var addedCustKeys = {};

  if (mode === "append-missing") {
    if (sheetInput && String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
      sheetInput.getRange(1, 11).setValue("LINK FOTO")
        .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
    }
    // 1. SETTING: hanya isi sel kosong (jangan timpa setting yang sudah ada)
    if (sheetSetting) {
      var settingPairs = [
        ["B1", settings.tarifDefault ? defaultTarif : null, false],
        ["B2", settings.namaUsaha ? safeCell_(settings.namaUsaha) : null, false],
        ["B3", settings.periodeAktif ? cleanPeriode : null, true],
        ["B4", settings.alamatUsaha ? safeCell_(settings.alamatUsaha) : null, false],
        ["B5", settings.kontakHp ? safeCell_(settings.kontakHp) : null, false],
        ["B6", settings.catatanStruk ? safeCell_(settings.catatanStruk) : null, false],
        ["B7", settings.namaBankRek ? safeCell_(settings.namaBankRek) : null, false]
      ];
      for (var sIdx = 0; sIdx < settingPairs.length; sIdx++) {
        var cellRef = settingPairs[sIdx][0];
        var nextVal = settingPairs[sIdx][1];
        var asText = settingPairs[sIdx][2];
        if (nextVal !== null && nextVal !== "") {
          var curVal = sheetSetting.getRange(cellRef).getValue();
          if (curVal === "" || curVal === null || curVal === undefined) {
            if (asText) sheetSetting.getRange(cellRef).setNumberFormat("@");
            sheetSetting.getRange(cellRef).setValue(nextVal);
            counts.settingsUpdated++;
          }
        }
      }
    }

    // 2. DATA PELANGGAN: tambahkan hanya ID baru (simpan daftar pelanggan yang sudah ada sebelumnya)
    var preExistingCustKeys = {};
    if (sheetPelanggan) {
      var cVals = sheetPelanggan.getDataRange().getValues();
      for (var ci = 1; ci < cVals.length; ci++) {
        var cid = String(cVals[ci][0] || "").trim().toUpperCase();
        if (cid) preExistingCustKeys[cid] = true;
      }
    }
    if (sheetPelanggan && customers.length > 0) {
      var existingCustIds = {};
      for (var pk in preExistingCustKeys) {
        if (Object.prototype.hasOwnProperty.call(preExistingCustKeys, pk)) {
          existingCustIds[pk] = true;
        }
      }
      var newCustRows = [];
      var maxMeterSync = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
      for (var cj = 0; cj < customers.length; cj++) {
        var c = customers[cj];
        var cKey = String((c && c.id) || "").trim().toUpperCase();
        if (!cKey || existingCustIds[cKey]) continue;
        var cNamaClean = String((c && c.nama) || "").trim();
        if (!cNamaClean) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "EMPTY_NAME" });
          }
          continue;
        }
        var cMeterRaw = c.meterAwal;
        var cMeterVal = (cMeterRaw === undefined || cMeterRaw === null || String(cMeterRaw).trim() === "")
          ? 0
          : parseStrictNumberInput_(cMeterRaw);
        if (!isFinite(cMeterVal) || cMeterVal < 0 || cMeterVal > maxMeterSync) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "INVALID_METER_AWAL", value: String(cMeterRaw) });
          }
          continue;
        }
        var cTunggakanRaw = c.tunggakan;
        var cTunggakanVal = (cTunggakanRaw === undefined || cTunggakanRaw === null || String(cTunggakanRaw).trim() === "")
          ? 0
          : parseStrictNumberInput_(cTunggakanRaw);
        if (!isFinite(cTunggakanVal) || cTunggakanVal < 0) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "INVALID_TUNGGAKAN", value: String(cTunggakanRaw) });
          }
          continue;
        }
        existingCustIds[cKey] = true;
        addedCustKeys[cKey] = true;
        var cStatusFinal = cTunggakanVal > 0 ? "BELUM LUNAS" : "LUNAS";
        newCustRows.push([safeCell_(String(c.id).trim()), safeCell_(cNamaClean), cMeterVal, cTunggakanVal, cStatusFinal]);
      }
      if (newCustRows.length > 0) {
        var cStart = sheetPelanggan.getLastRow() + 1;
        sheetPelanggan.getRange(cStart, 1, newCustRows.length, 1).setNumberFormat("@");
        sheetPelanggan.getRange(cStart, 1, newCustRows.length, 5).setValues(newCustRows);
        counts.customersAdded = newCustRows.length;
      }
    }

    // 3. INPUT METER: tambahkan hanya ID baru dengan formula resmi
    if (sheetInput && meterRecords.length > 0) {
      var existingMeterIds = {};
      var mVals = sheetInput.getDataRange().getValues();
      for (var mi = 1; mi < mVals.length; mi++) {
        var mid = String(mVals[mi][0] || "").trim().toUpperCase();
        if (mid) existingMeterIds[mid] = true;
      }
      var startMeterRow = sheetInput.getLastRow() + 1;
      var newMeterRows = [];
      for (var mj = 0; mj < meterRecords.length; mj++) {
        var rec = meterRecords[mj];
        var mKey = String((rec && rec.id) || "").trim().toUpperCase();
        if (!mKey || existingMeterIds[mKey]) continue;
        existingMeterIds[mKey] = true;
        var targetRow = startMeterRow + newMeterRows.length;
        newMeterRows.push(buildInputMeterSyncRow_(targetRow, rec, defaultTarif, cleanPeriode, meterStatusMap, null));
      }
      if (newMeterRows.length > 0) {
        sheetInput.getRange(startMeterRow, 1, newMeterRows.length, 1).setNumberFormat("@");
        sheetInput.getRange(startMeterRow, 1, newMeterRows.length, 11).setValues(newMeterRows);
        counts.metersAdded = newMeterRows.length;
        if (typeof ensureLaporanRowCapacity_ === "function") {
          ensureLaporanRowCapacity_(ss, startMeterRow + newMeterRows.length - 1);
        }
      }
    }

    // 4. RIWAYAT PEMBAYARAN & PEMBAYARAN: tambahkan hanya noTransaksi baru (tanpa menghapus data server)
    var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
    if (sheetRiwayat && transactions.length > 0) {
      if (typeof ensureRiwayatExtendedHeaders_ === "function") {
        ensureRiwayatExtendedHeaders_(sheetRiwayat);
      }
      var existingTxIds = {};
      var rVals = sheetRiwayat.getDataRange().getValues();
      for (var ri = 1; ri < rVals.length; ri++) {
        var rNo = String(rVals[ri][0] || "").trim();
        if (rNo) existingTxIds[rNo] = true;
      }
      var existingPembIds = {};
      if (sheetPembayaran) {
        var pVals = sheetPembayaran.getDataRange().getValues();
        for (var pi = 1; pi < pVals.length; pi++) {
          var pNo = String(pVals[pi][0] || "").trim();
          if (pNo) existingPembIds[pNo] = true;
        }
      }
      var syncServerTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var allowedSyncMethods = {
        "TUNAI": "Tunai",
        "TRANSFER": "Transfer",
        "PENYESUAIAN": "PENYESUAIAN",
        "DIBATALKAN": "DIBATALKAN",
        "REVISI METER": "REVISI METER",
        "REVISI PEMBAYARAN": "REVISI PEMBAYARAN"
      };
      var serverMonthKeySync = (typeof periodToMonthKeySheet === "function" && typeof serverPeriode === "string" && serverPeriode)
        ? periodToMonthKeySheet(serverPeriode)
        : "";
      var newRiwayatRows = [];
      var newPembRows = [];
      var activePaymentsByCustKey = {};
      for (var ti = 0; ti < transactions.length; ti++) {
        var t = transactions[ti];
        var noTrx = String((t && t.noTransaksi) || "").trim();
        if (!noTrx || existingTxIds[noTrx]) continue;
        var rawM = String(t.isCancelled ? "DIBATALKAN" : (t.metode || "Tunai")).trim().toUpperCase();
        var cleanM = allowedSyncMethods[rawM];
        if (!cleanM) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_METHOD", value: String(t.metode || "") });
          }
          continue;
        }
        var rawBayar = parseStrictNumberInput_(t.jumlahBayar);
        var isRegularPaymentMethod = cleanM === "Tunai" || cleanM === "Transfer";
        if (!isFinite(rawBayar) || rawBayar < 0 || Math.floor(rawBayar) !== rawBayar || (isRegularPaymentMethod && rawBayar <= 0)) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_AMOUNT", value: String(t.jumlahBayar) });
          }
          continue;
        }
        var bayarVal = rawBayar;
        var rawSisa = (t.sisaTunggakan !== undefined && t.sisaTunggakan !== "") ? Number(t.sisaTunggakan) : 0;
        if (!isFinite(rawSisa) || rawSisa < 0) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_REMAINING", value: String(t.sisaTunggakan) });
          }
          continue;
        }
        var sisaVal = rawSisa;
        var rawTagihan = (t.totalTagihan !== undefined && t.totalTagihan !== "") ? Number(t.totalTagihan) : (bayarVal + sisaVal);
        var tagihanVal = (isFinite(rawTagihan) && rawTagihan >= 0) ? rawTagihan : (bayarVal + sisaVal);
        existingTxIds[noTrx] = true;
        var tglFmt = formatTanggalSheet(t.tanggal);
        var txMonthKeySync = parseValidTanggalMonthKey_(tglFmt);
        if (!tglFmt || !txMonthKeySync) {
          return {
            success: false,
            status: "error",
            code: "INVALID_TRANSACTION_DATE",
            message: "Sinkronisasi dibatalkan: tanggal transaksi '" + noTrx + "' kosong atau tidak valid (" + String(t.tanggal || "") + ")."
          };
        }
        var ketVal = String(t.keterangan || "Pembayaran Air");
        newRiwayatRows.push([
          safeCell_(noTrx),
          tglFmt,
          safeCell_(t.idPelanggan),
          safeCell_(t.namaPelanggan),
          bayarVal,
          sisaVal,
          cleanM,
          safeCell_(t.kasir || "Admin Air"),
          syncServerTs,
          "",
          safeCell_(ketVal),
          safeCell_(String(t.kasirUsername || t.kasir || ""))
        ]);
        // NW-04: fail-closed — hanya kurangi tunggakan bila periode server dan bulan tanggal transaksi valid serta cocok.
        var isSameActivePeriodSync = Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync);
        if (isSameActivePeriodSync && cleanM !== "DIBATALKAN" && cleanM !== "PENYESUAIAN" && cleanM !== "REVISI METER" && cleanM !== "REVISI PEMBAYARAN" && bayarVal > 0) {
          var txCustKeySync = String(t.idPelanggan || "").trim().toUpperCase();
          if (txCustKeySync && (preExistingCustKeys[txCustKeySync] || addedCustKeys[txCustKeySync])) {
            activePaymentsByCustKey[txCustKeySync] = (activePaymentsByCustKey[txCustKeySync] || 0) + bayarVal;
          }
        }
        if (sheetPembayaran && !existingPembIds[noTrx] && cleanM !== "REVISI METER" && cleanM !== "REVISI PEMBAYARAN") {
          existingPembIds[noTrx] = true;
          newPembRows.push([
            safeCell_(noTrx),
            tglFmt,
            safeCell_(t.idPelanggan),
            safeCell_(t.namaPelanggan),
            tagihanVal,
            bayarVal,
            sisaVal,
            t.isCancelled ? "DIBATALKAN" : (cleanM === "PENYESUAIAN" ? "PENYESUAIAN" : (sisaVal <= 0 ? "LUNAS" : (t.statusPembayaran || "CICILAN"))),
            safeCell_(ketVal + " (" + (t.kasir || "Admin Air") + ")")
          ]);
        }
      }
      if (newRiwayatRows.length > 0) {
        var rStart = sheetRiwayat.getLastRow() + 1;
        sheetRiwayat.getRange(rStart, 2, newRiwayatRows.length, 1).setNumberFormat("@");
        sheetRiwayat.getRange(rStart, 9, newRiwayatRows.length, 2).setNumberFormat("@");
        sheetRiwayat.getRange(rStart, 1, newRiwayatRows.length, 12).setValues(newRiwayatRows);
        counts.transactionsAdded = newRiwayatRows.length;
      }
      if (sheetPembayaran && newPembRows.length > 0) {
        var pStart = sheetPembayaran.getLastRow() + 1;
        sheetPembayaran.getRange(pStart, 2, newPembRows.length, 1).setNumberFormat("@");
        sheetPembayaran.getRange(pStart, 1, newPembRows.length, 9).setValues(newPembRows);
      }
      var deductedKeys = Object.keys(activePaymentsByCustKey);
      if (sheetPelanggan && deductedKeys.length > 0) {
        var updatedBalanceByKey = {};
        var custRowsDeduct = sheetPelanggan.getDataRange().getValues();
        for (var dr = 1; dr < custRowsDeduct.length; dr++) {
          var dIdKey = String(custRowsDeduct[dr][0] || "").trim().toUpperCase();
          if (!dIdKey || !activePaymentsByCustKey[dIdKey]) continue;
          var oldTunggakanDeduct = Math.max(0, Number(custRowsDeduct[dr][3]) || 0);
          var nextTunggakanDeduct = Math.max(0, oldTunggakanDeduct - activePaymentsByCustKey[dIdKey]);
          var nextStatusDeduct = nextTunggakanDeduct > 0 ? "BELUM LUNAS" : "LUNAS";
          sheetPelanggan.getRange(dr + 1, 4).setValue(nextTunggakanDeduct);
          sheetPelanggan.getRange(dr + 1, 5).setValue(nextStatusDeduct);
          updatedBalanceByKey[dIdKey] = nextTunggakanDeduct;
        }
        if (sheetInput && sheetInput.getLastRow() >= 2 && Object.keys(updatedBalanceByKey).length > 0) {
          var mValsDeduct = sheetInput.getDataRange().getValues();
          for (var dmi = 1; dmi < mValsDeduct.length; dmi++) {
            var dmKey = String(mValsDeduct[dmi][0] || "").trim().toUpperCase();
            if (!dmKey || updatedBalanceByKey[dmKey] === undefined) continue;
            var dmKiniRaw = mValsDeduct[dmi][3];
            var dmRecorded = dmKiniRaw !== "" && dmKiniRaw !== null && dmKiniRaw !== undefined && isFinite(Number(dmKiniRaw));
            var dmDebt = updatedBalanceByKey[dmKey];
            var dmNextStatus = dmDebt > 0 ? "BELUM LUNAS" : (dmRecorded ? "LUNAS" : "BELUM INPUT");
            sheetInput.getRange(dmi + 1, 10).setValue(dmNextStatus);
          }
        }
      }
    }
  } else {
    // mode === "replace-master" (RIWAYAT PEMBAYARAN & PEMBAYARAN TIDAK PERNAH DITIMPA)
    // Seluruh data pelanggan & meter sudah divalidasi di atas; bangun seluruh baris di memori terlebih dahulu sebelum mutasi.
    var cRows = [];
    var lastCustomerRow = sheetPelanggan ? sheetPelanggan.getLastRow() : 0;
    if (sheetPelanggan) {
      cRows = customers.map(function(c) {
        var tunggakanVal = (c.tunggakan !== undefined && c.tunggakan !== null && c.tunggakan !== "") ? Number(c.tunggakan) : 0;
        var meterAwalVal = (c.meterAwal !== undefined && c.meterAwal !== null && c.meterAwal !== "") ? Number(c.meterAwal) : 0;
        var statusFinal = tunggakanVal > 0 ? "BELUM LUNAS" : "LUNAS";
        return [safeCell_(String(c.id).trim()), safeCell_(String(c.nama).trim()), meterAwalVal, tunggakanVal, statusFinal];
      });
    }

    var existingFotoMap = {};
    var oldFotoRefSet = {};
    var lastInputRow = sheetInput ? sheetInput.getLastRow() : 0;
    var mRows = [];
    var newUploadedFotoRefs = [];
    if (sheetInput) {
      if (lastInputRow > 1) {
        var maxCols = Math.max(11, sheetInput.getLastColumn());
        var oldInputVals = sheetInput.getRange(2, 1, lastInputRow - 1, maxCols).getValues();
        for (var oldIdx = 0; oldIdx < oldInputVals.length; oldIdx++) {
          var oldId = String(oldInputVals[oldIdx][0] || "").trim().toUpperCase();
          var oldFoto = String(oldInputVals[oldIdx][10] || "").trim();
          if (oldId && oldFoto) {
            existingFotoMap[oldId] = oldFoto;
            oldFotoRefSet[oldFoto] = true;
          }
        }
      }
      try {
        for (var mIdx = 0; mIdx < meterRecords.length; mIdx++) {
          var builtRow = buildInputMeterSyncRow_(mIdx + 2, meterRecords[mIdx], defaultTarif, cleanPeriode, meterStatusMap, existingFotoMap);
          var builtFotoRef = String(builtRow[10] || "").trim();
          if (builtFotoRef && !oldFotoRefSet[builtFotoRef]) {
            newUploadedFotoRefs.push(builtFotoRef);
          }
          mRows.push(builtRow);
        }
      } catch (errBuildRows) {
        if (typeof hapusFotoMeterDrive_ === "function") {
          for (var rbIdx = 0; rbIdx < newUploadedFotoRefs.length; rbIdx++) {
            try { hapusFotoMeterDrive_(newUploadedFotoRefs[rbIdx]); } catch (eRbFoto) {}
          }
        }
        return {
          success: false,
          status: "error",
          message: "Sinkronisasi ganti data master dibatalkan sebelum mengubah sheet (gagal memproses data/foto meter: " + errBuildRows + "). Data lama tetap utuh."
        };
      }
    }

    // T3-02: Ambil snapshot in-memory (nilai + rumus) sebelum clearContent()/setValues() untuk rollback jika penulisan gagal di tengah jalan.
    var oldSettingSnapshot = null;
    var oldSettingB3Format = "";
    if (sheetSetting) {
      oldSettingSnapshot = sheetSetting.getRange("B1:B7").getValues();
      try { oldSettingB3Format = sheetSetting.getRange("B3").getNumberFormat(); } catch (eFmtB3) {}
    }
    var oldCustomerSnapshot = null;
    var oldCustomerIdFormat = "";
    if (sheetPelanggan && lastCustomerRow > 1) {
      oldCustomerSnapshot = sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 5).getValues();
      try { oldCustomerIdFormat = sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 1).getNumberFormat(); } catch (eFmtCust) {}
    }
    var oldInputSnapshot = null;
    var oldInputIdFormat = "";
    var oldInputK1Value = "";
    var inputK1NeedsHeader = false;
    if (sheetInput) {
      oldInputK1Value = sheetInput.getRange(1, 11).getValue();
      inputK1NeedsHeader = String(oldInputK1Value || "").trim() === "";
    }
    if (sheetInput && lastInputRow > 1) {
      var inputOldRange = sheetInput.getRange(2, 1, lastInputRow - 1, 11);
      var inputOldValues = inputOldRange.getValues();
      var inputOldFormulas = inputOldRange.getFormulas ? inputOldRange.getFormulas() : null;
      oldInputSnapshot = [];
      for (var isr = 0; isr < inputOldValues.length; isr++) {
        var rowSnap = [];
        for (var isc = 0; isc < inputOldValues[isr].length; isc++) {
          var fVal = inputOldFormulas && inputOldFormulas[isr] ? inputOldFormulas[isr][isc] : "";
          rowSnap.push(fVal ? fVal : inputOldValues[isr][isc]);
        }
        oldInputSnapshot.push(rowSnap);
      }
      try { oldInputIdFormat = sheetInput.getRange(2, 1, lastInputRow - 1, 1).getNumberFormat(); } catch (eFmtInp) {}
    }

    var settingMutated = false;
    var pelangganMutated = false;
    var inputMutated = false;
    var inputK1Mutated = false;
    try {
      if (sheetSetting) {
        settingMutated = true;
        if (settings.tarifDefault) sheetSetting.getRange("B1").setValue(defaultTarif);
        if (settings.namaUsaha) sheetSetting.getRange("B2").setValue(safeCell_(settings.namaUsaha));
        if (settings.periodeAktif) {
          sheetSetting.getRange("B3").setNumberFormat("@").setValue(cleanPeriode);
        }
        if (settings.alamatUsaha) sheetSetting.getRange("B4").setValue(safeCell_(settings.alamatUsaha));
        if (settings.kontakHp) sheetSetting.getRange("B5").setValue(safeCell_(settings.kontakHp));
        if (settings.catatanStruk) sheetSetting.getRange("B6").setValue(safeCell_(settings.catatanStruk));
        if (settings.namaBankRek) sheetSetting.getRange("B7").setValue(safeCell_(settings.namaBankRek));
        counts.settingsUpdated = 1;
      }

      if (sheetPelanggan) {
        pelangganMutated = true;
        if (lastCustomerRow > 1) {
          sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 5).clearContent();
        }
        if (cRows.length > 0) {
          sheetPelanggan.getRange(2, 1, cRows.length, 1).setNumberFormat("@");
          sheetPelanggan.getRange(2, 1, cRows.length, 5).setValues(cRows);
        }
        counts.customersReplaced = cRows.length;
      }

      if (sheetInput) {
        if (inputK1NeedsHeader) {
          inputK1Mutated = true;
          sheetInput.getRange(1, 11).setValue("LINK FOTO")
            .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
        }
        inputMutated = true;
        if (lastInputRow > 1) {
          sheetInput.getRange(2, 1, lastInputRow - 1, 11).clearContent();
        }
        if (mRows.length > 0) {
          sheetInput.getRange(2, 1, mRows.length, 1).setNumberFormat("@");
          sheetInput.getRange(2, 1, mRows.length, 11).setValues(mRows);
          if (typeof ensureLaporanRowCapacity_ === "function") {
            ensureLaporanRowCapacity_(ss, mRows.length + 1);
          }
        }
        counts.metersReplaced = mRows.length;
      }
      SpreadsheetApp.flush();
    } catch (errWriteMaster) {
      var rollbackErrors = [];
      if (inputMutated && sheetInput) {
        try {
          var clearInputRows = Math.max(lastInputRow > 1 ? lastInputRow - 1 : 0, mRows.length);
          if (clearInputRows > 0) {
            sheetInput.getRange(2, 1, clearInputRows, 11).clearContent();
          }
          if (oldInputSnapshot && oldInputSnapshot.length > 0) {
            if (oldInputIdFormat) sheetInput.getRange(2, 1, oldInputSnapshot.length, 1).setNumberFormat(oldInputIdFormat);
            sheetInput.getRange(2, 1, oldInputSnapshot.length, 11).setValues(oldInputSnapshot);
          }
        } catch (eRbInp) {
          rollbackErrors.push("INPUT METER: " + eRbInp);
        }
      }
      if (inputK1Mutated && sheetInput) {
        try {
          sheetInput.getRange(1, 11).setValue(oldInputK1Value);
        } catch (eRbK1) {
          rollbackErrors.push("INPUT METER K1: " + eRbK1);
        }
      }
      if (pelangganMutated && sheetPelanggan) {
        try {
          var clearCustRows = Math.max(lastCustomerRow > 1 ? lastCustomerRow - 1 : 0, cRows.length);
          if (clearCustRows > 0) {
            sheetPelanggan.getRange(2, 1, clearCustRows, 5).clearContent();
          }
          if (oldCustomerSnapshot && oldCustomerSnapshot.length > 0) {
            if (oldCustomerIdFormat) sheetPelanggan.getRange(2, 1, oldCustomerSnapshot.length, 1).setNumberFormat(oldCustomerIdFormat);
            sheetPelanggan.getRange(2, 1, oldCustomerSnapshot.length, 5).setValues(oldCustomerSnapshot);
          }
        } catch (eRbCust) {
          rollbackErrors.push("DATA PELANGGAN: " + eRbCust);
        }
      }
      if (settingMutated && sheetSetting && oldSettingSnapshot) {
        try {
          if (oldSettingB3Format) sheetSetting.getRange("B3").setNumberFormat(oldSettingB3Format);
          sheetSetting.getRange("B1:B7").setValues(oldSettingSnapshot);
        } catch (eRbSet) {
          rollbackErrors.push("SETTING: " + eRbSet);
        }
      }
      try { SpreadsheetApp.flush(); } catch (eFlushRb) {}
      if (typeof hapusFotoMeterDrive_ === "function") {
        for (var rbNewFoto = 0; rbNewFoto < newUploadedFotoRefs.length; rbNewFoto++) {
          try { hapusFotoMeterDrive_(newUploadedFotoRefs[rbNewFoto]); } catch (eRbFoto2) {}
        }
      }
      return {
        success: false,
        status: "error",
        code: "REPLACE_MASTER_WRITE_FAILED",
        backupName: backupName,
        rollbackSucceeded: rollbackErrors.length === 0,
        message: rollbackErrors.length === 0
          ? "Sinkronisasi ganti data master gagal saat menulis sheet (" + errWriteMaster + "). Data lama berhasil dipulihkan (backup: " + backupName + ")."
          : "Sinkronisasi ganti data master gagal (" + errWriteMaster + ") dan pemulihan sebagian gagal (" + rollbackErrors.join("; ") + "). Segera periksa backup: " + backupName + "."
      };
    }

    // Hapus foto lama di Drive HANYA setelah seluruh penulisan sheet dan flush berhasil.
    if (sheetInput && typeof hapusFotoMeterDrive_ === "function") {
      var keptFotoIds = {};
      for (var kf = 0; kf < mRows.length; kf++) {
        var kfRef = String(mRows[kf][10] || "").trim();
        if (!kfRef) continue;
        var kfId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(kfRef) : "";
        if (kfId) keptFotoIds[kfId] = true;
        keptFotoIds[kfRef] = true;
      }
      for (var oldKey in existingFotoMap) {
        if (!Object.prototype.hasOwnProperty.call(existingFotoMap, oldKey)) continue;
        var oldRef = existingFotoMap[oldKey];
        var oldFileId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(oldRef) : "";
        if ((!oldFileId || !keptFotoIds[oldFileId]) && !keptFotoIds[oldRef]) {
          try { hapusFotoMeterDrive_(oldRef); } catch (eDelOldFoto) {}
        }
      }
    }
  }

  SpreadsheetApp.flush();
  var skippedParts = [];
  if (counts.customersSkipped > 0) skippedParts.push(counts.customersSkipped + " pelanggan dilewati");
  if (counts.transactionsSkipped > 0) skippedParts.push(counts.transactionsSkipped + " transaksi dilewati");
  var skippedNotice = skippedParts.length > 0
    ? " (" + skippedParts.join(", ") + " karena tidak valid)"
    : "";
  var msg = mode === "append-missing"
    ? "Sinkronisasi tambah data baru selesai: +" +
      counts.customersAdded + " pelanggan, +" + counts.metersAdded + " meter, +" + counts.transactionsAdded + " transaksi" + skippedNotice + ". Data server yang sudah ada tetap aman."
    : "Sinkronisasi ganti data master selesai (backup: " + backupName + "): " +
      counts.customersReplaced + " pelanggan dan " + counts.metersReplaced + " meter diperbarui. Riwayat pembayaran tidak diubah.";
  var syncAuditMeta = backupName ? { backupName: backupName } : { mode: mode, backupSkipped: true };
  if (counts.customersSkipped > 0) {
    syncAuditMeta.customersSkipped = counts.customersSkipped;
  }
  if (counts.transactionsSkipped > 0) {
    syncAuditMeta.transactionsSkipped = counts.transactionsSkipped;
  }
  return {
    success: true,
    mode: mode,
    backupName: backupName,
    counts: counts,
    skippedCustomers: skippedCustomers,
    skippedTransactions: skippedTransactions,
    periodeAktif: cleanPeriode,
    message: msg,
    _audit: {
      entityType: "SYNC",
      entityId: backupName || mode,
      sebelum: "",
      sesudah: { mode: mode, counts: counts, periodeAktif: cleanPeriode },
      alasan: String(req.alasan || req.reason || (mode === "replace-master" ? "Ganti data master dengan konfirmasi" : "Tambah data baru dari aplikasi")),
      meta: syncAuditMeta
    }
  };
}

    function parseStrictNonNegNum_(raw) {
      if (raw === undefined || raw === null || raw === "") {
        return { ok: true, provided: false, value: 0 };
      }
      if (typeof raw === "boolean" || typeof raw === "object") {
        return { ok: false, provided: true, value: NaN };
      }
      if (typeof raw === "string") {
        var trimmedRaw = raw.trim();
        if (trimmedRaw === "") {
          return { ok: false, provided: true, value: NaN };
        }
        var strNum = Number(trimmedRaw);
        if (!isFinite(strNum) || strNum < 0) {
          return { ok: false, provided: true, value: NaN };
        }
        return { ok: true, provided: true, value: strNum };
      }
      if (typeof raw !== "number" || !isFinite(raw) || raw < 0) {
        return { ok: false, provided: true, value: NaN };
      }
      return { ok: true, provided: true, value: raw };
    }
