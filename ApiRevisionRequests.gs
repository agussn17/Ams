/**
 * AIR Management System — ApiRevisionRequests.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function ensureRevisionRequestsSheet_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = targetSs.getSheetByName("PENGAJUAN_REVISI");
  if (!sheet) {
    sheet = targetSs.insertSheet("PENGAJUAN_REVISI");
  }
  if (sheet.getMaxColumns() < 16) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 16 - sheet.getMaxColumns());
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange("A1:P1").setValues([REVISION_REQUEST_HEADERS_]);
    sheet.getRange("A1:P1")
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#38bdf8")
      .setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  } else {
    var existingRevHeaders = sheet.getRange(1, 1, 1, REVISION_REQUEST_HEADERS_.length).getValues()[0];
    for (var rhIdx = 0; rhIdx < REVISION_REQUEST_HEADERS_.length; rhIdx++) {
      if (String(existingRevHeaders[rhIdx] || "").trim() === "") {
        sheet.getRange(1, rhIdx + 1)
          .setValue(REVISION_REQUEST_HEADERS_[rhIdx])
          .setFontWeight("bold")
          .setBackground("#0f172a")
          .setFontColor("#38bdf8")
          .setHorizontalAlignment("center");
      }
    }
  }
  return sheet;
}

function stripDataImages_(val) {
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    return val.indexOf("data:image/") === 0 ? "" : val;
  }
  if (Array.isArray(val)) {
    return val.map(stripDataImages_);
  }
  if (typeof val === "object") {
    var out = {};
    var keys = Object.keys(val);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "fotoMeter" && typeof val[k] === "string" && val[k].indexOf("data:image/") === 0) {
        continue;
      }
      out[k] = stripDataImages_(val[k]);
    }
    return out;
  }
  return val;
}

function safeParseJsonObj_(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    var parsed = JSON.parse(String(raw || "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function formatRevisionRequestRow_(row) {
  var formattedTs = row[1] ? formatTanggalSheet(row[1]) : "";
  var formattedAdminTs = row[14] ? formatTanggalSheet(row[14]) : "";
  return {
    idAjuan: String(row[0] || "").trim(),
    timestamp: formattedTs || String(row[1] || "").trim(),
    tipe: String(row[2] || "").trim().toUpperCase(),
    targetId: String(row[3] || "").trim(),
    namaPelanggan: String(row[4] || "").trim(),
    periode: String(row[5] || "").trim(),
    dataLama: safeParseJsonObj_(row[6]),
    dataBaru: safeParseJsonObj_(row[7]),
    alasan: String(row[8] || "").trim(),
    pemohonUsername: String(row[9] || "").trim(),
    pemohonNama: String(row[10] || "").trim(),
    pemohonRole: normalizeRoleGas_(row[11]),
    status: String(row[12] || "PENDING").trim().toUpperCase(),
    adminNama: String(row[13] || "").trim() || undefined,
    adminTimestamp: formattedAdminTs || String(row[14] || "").trim() || undefined,
    catatanAdmin: String(row[15] || "").trim() || undefined
  };
}

function ambilPengajuanRevisi_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = targetSs.getSheetByName("PENGAJUAN_REVISI");
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][0]) {
      list.push(formatRevisionRequestRow_(rows[i]));
    }
  }
  list.reverse();
  return list;
}

function scopeRevisionRequestsForSession_(list, session) {
  var arr = Array.isArray(list) ? list : [];
  if (isNonAdminSession_(session)) {
    var sesUser = String(session.username || "").trim().toLowerCase();
    return arr.filter(function(item) {
      return String(item.pemohonUsername || "").trim().toLowerCase() === sesUser;
    });
  }
  var pending = [];
  var processed = [];
  for (var i = 0; i < arr.length; i++) {
    if (String(arr[i].status || "").toUpperCase() === "PENDING") {
      pending.push(arr[i]);
    } else if (processed.length < 50) {
      processed.push(arr[i]);
    }
  }
  return pending.concat(processed);
}

function submitRevisionRequestApi_(data, session) {
  var tipe = String((data && data.tipe) || "").trim().toUpperCase();
  if (REVISION_REQUEST_TYPES_.indexOf(tipe) === -1) {
    return { success: false, status: "error", message: "Tipe pengajuan revisi tidak valid: " + tipe };
  }
  var sesRole = normalizeRoleGas_(session && session.role);
  if (sesRole === "pencatat" && tipe !== "REVISI_METER" && tipe !== "RESET_METER") {
    return {
      success: false,
      status: "error",
      forbidden: true,
      message: "Akses ditolak. Akun Pencatat hanya dapat mengajukan revisi atau pembatalan catatan meter."
    };
  }
  var targetId = String((data && data.targetId) || "").trim();
  if (!targetId) {
    return { success: false, status: "error", message: "Target ID pelanggan atau nomor transaksi wajib diisi." };
  }
  var alasan = String((data && (data.alasan || data.reason)) || "").trim();
  if (alasan.length < 5) {
    return { success: false, status: "error", message: "Alasan pengajuan revisi wajib diisi minimal 5 karakter." };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingRes = ambilSettings();
  var serverPeriodeAktif = String((settingRes.settings && settingRes.settings.periodeAktif) || "").trim();
  var activeKey = periodToMonthKeySheet(serverPeriodeAktif);
  if ((tipe === "REVISI_METER" || tipe === "RESET_METER") && data && data.periode !== undefined && data.periode !== null && String(data.periode).trim() !== "") {
    var reqPeriodeKey = periodToMonthKeySheet(formatPeriodeSheet(data.periode));
    if (activeKey && reqPeriodeKey && reqPeriodeKey !== activeKey) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Pengajuan revisi meter berasal dari periode (" + formatPeriodeSheet(data.periode) + ") yang berbeda dengan periode aktif (" + serverPeriodeAktif + ")."
      };
    }
  }
  var periodeAktif = serverPeriodeAktif;

  var serverDataLama = null;
  var serverNamaPelanggan = "";

  if (tipe === "REVISI_METER" || tipe === "RESET_METER") {
    var sheetInput = ss.getSheetByName("INPUT METER");
    var foundMeter = false;
    var hasRecordedMeter = false;
    if (sheetInput && sheetInput.getLastRow() >= 2) {
      var mRows = sheetInput.getDataRange().getValues();
      for (var m = 1; m < mRows.length; m++) {
        if (String(mRows[m][0] || "").trim().toUpperCase() === targetId.toUpperCase()) {
          foundMeter = true;
          var rawKini = mRows[m][3];
          if (rawKini !== "" && rawKini !== null && rawKini !== undefined && String(rawKini).trim() !== "") {
            var numKini = Number(rawKini);
            if (isFinite(numKini)) {
              hasRecordedMeter = true;
              serverNamaPelanggan = String(mRows[m][1] || "").trim();
              serverDataLama = {
                meterLalu: Number(mRows[m][2]) || 0,
                meterKini: numKini,
                pemakaian: Number(mRows[m][4]) || 0,
                tarif: Number(mRows[m][5]) || 0,
                biayaAir: Number(mRows[m][6]) || 0,
                tunggakanLalu: Number(mRows[m][7]) || 0,
                totalTagihan: Number(mRows[m][8]) || 0,
                fotoUrl: String(mRows[m][10] || "").trim()
              };
            }
          }
          break;
        }
      }
    }
    if (!foundMeter) {
      return {
        success: false,
        status: "error",
        message: "Pelanggan '" + targetId + "' tidak ditemukan di sheet INPUT METER."
      };
    }
    if (!hasRecordedMeter || !serverDataLama) {
      return {
        success: false,
        status: "error",
        message: "Meter pelanggan '" + targetId + "' belum dicatat pada periode aktif."
      };
    }
  }

  if (tipe === "REVISI_BAYAR" || tipe === "BATAL_BAYAR") {
    var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var foundTx = null;
    if (sheetRiwayat && sheetRiwayat.getLastRow() >= 2) {
      var rRows = sheetRiwayat.getDataRange().getValues();
      for (var r = 1; r < rRows.length; r++) {
        if (String(rRows[r][0] || "").trim().toUpperCase() === targetId.toUpperCase()) {
          foundTx = {
            noTransaksi: String(rRows[r][0] || "").trim(),
            tanggal: formatTanggalSheet(rRows[r][1]),
            idPelanggan: String(rRows[r][2] || "").trim(),
            namaPelanggan: String(rRows[r][3] || "").trim(),
            jumlahBayar: Number(rRows[r][4]) || 0,
            sisaTunggakan: Number(rRows[r][5]) || 0,
            metode: String(rRows[r][6] || "").trim(),
            kasir: String(rRows[r][7] || "").trim(),
            keterangan: String(rRows[r][10] || "").trim(),
            _kasirUsername: String(rRows[r][11] || "").trim()
          };
          break;
        }
      }
    }
    if (!foundTx) {
      return { success: false, status: "error", message: "Transaksi '" + targetId + "' tidak ditemukan." };
    }
    var foundMethodUpper = String(foundTx.metode || "").trim().toUpperCase();
    if (
      foundMethodUpper === "DIBATALKAN" ||
      foundMethodUpper === "PENYESUAIAN" ||
      foundMethodUpper.indexOf("REVISI") === 0
    ) {
      return {
        success: false,
        status: "error",
        message: "Transaksi dengan metode '" + foundTx.metode + "' tidak dapat diajukan revisi atau pembatalan."
      };
    }
    if (sesRole === "petugas") {
      var txKey = getTxMonthKeySheet(foundTx.tanggal, foundTx.noTransaksi);
      if (activeKey && txKey && txKey !== activeKey) {
        return { success: false, status: "error", forbidden: true, message: "Petugas hanya dapat mengajukan revisi transaksi pada periode aktif." };
      }
    }
    serverNamaPelanggan = foundTx.namaPelanggan;
    serverDataLama = {
      noTransaksi: foundTx.noTransaksi,
      tanggal: foundTx.tanggal,
      idPelanggan: foundTx.idPelanggan,
      namaPelanggan: foundTx.namaPelanggan,
      jumlahBayar: foundTx.jumlahBayar,
      sisaTunggakan: foundTx.sisaTunggakan,
      metode: foundTx.metode,
      kasir: foundTx.kasir,
      keterangan: foundTx.keterangan
    };
  }

  var dataLama = serverDataLama || stripDataImages_(safeParseJsonObj_(data && data.dataLama));
  var rawDataBaru = safeParseJsonObj_(data && data.dataBaru);
  var dataBaru = stripDataImages_(rawDataBaru);
  if (tipe === "REVISI_METER") {
    // F-06: Kontrak eksplisit — bandingkan fotoUrl dan fotoMeter secara independen terhadap foto lama
    var hasRawFotoUrl = rawDataBaru && Object.prototype.hasOwnProperty.call(rawDataBaru, "fotoUrl") && rawDataBaru.fotoUrl !== undefined;
    var hasRawFotoMeter = rawDataBaru && Object.prototype.hasOwnProperty.call(rawDataBaru, "fotoMeter") && rawDataBaru.fotoMeter !== undefined;
    var oldFotoVal = String(dataLama.fotoUrl || dataLama.fotoMeter || "").trim();
    var fotoUrlChanged = false;
    var fotoMeterChanged = false;
    if (hasRawFotoUrl) {
      var rawFotoUrlField = rawDataBaru.fotoUrl;
      fotoUrlChanged = (rawFotoUrlField !== null && typeof rawFotoUrlField !== "string")
        ? true
        : String(rawFotoUrlField === null ? "" : rawFotoUrlField).trim() !== oldFotoVal;
    }
    if (hasRawFotoMeter) {
      var rawFotoMeterField = rawDataBaru.fotoMeter;
      fotoMeterChanged = (rawFotoMeterField !== null && typeof rawFotoMeterField !== "string")
        ? true
        : String(rawFotoMeterField === null ? "" : rawFotoMeterField).trim() !== oldFotoVal;
    }
    if (fotoUrlChanged || fotoMeterChanged) {
      return {
        success: false,
        status: "error",
        code: "PHOTO_REVISION_UNSUPPORTED",
        message: "Perubahan foto meter belum didukung melalui jalur pengajuan revisi; ubah foto langsung melalui Admin."
      };
    }
    var reqMeterLalu = dataBaru.meterLalu !== undefined && dataBaru.meterLalu !== "" && dataBaru.meterLalu !== null
      ? Number(dataBaru.meterLalu)
      : Number(dataLama.meterLalu);
    var reqMeterKini = dataBaru.meterKini !== undefined && dataBaru.meterKini !== "" && dataBaru.meterKini !== null
      ? Number(dataBaru.meterKini)
      : Number(dataLama.meterKini);
    var maxMeterLimit = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
    if (!isFinite(reqMeterLalu) || reqMeterLalu < 0 || reqMeterLalu > maxMeterLimit || !isFinite(reqMeterKini) || reqMeterKini < 0 || reqMeterKini > maxMeterLimit) {
      return { success: false, status: "error", message: "Angka meter lalu dan meter kini harus berupa angka valid (0 - " + maxMeterLimit.toLocaleString("id-ID") + ")." };
    }
    if (reqMeterKini < reqMeterLalu) {
      return { success: false, status: "error", message: "Meter kini tidak boleh lebih kecil dari meter lalu." };
    }
    var oldMeterLalu = dataLama.meterLalu !== undefined && dataLama.meterLalu !== "" ? Number(dataLama.meterLalu) : NaN;
    var oldMeterKini = dataLama.meterKini !== undefined && dataLama.meterKini !== "" ? Number(dataLama.meterKini) : NaN;
    var sameFoto = !fotoUrlChanged && !fotoMeterChanged;
    if (isFinite(oldMeterLalu) && isFinite(oldMeterKini) && reqMeterLalu === oldMeterLalu && reqMeterKini === oldMeterKini && sameFoto) {
      return { success: false, status: "error", message: "Data baru identik dengan data lama. Tidak ada perubahan untuk diajukan." };
    }
  } else if (tipe === "REVISI_BAYAR") {
    var reqBayar = dataBaru.jumlahBayar !== undefined && dataBaru.jumlahBayar !== "" && dataBaru.jumlahBayar !== null
      ? Number(dataBaru.jumlahBayar)
      : Number(dataLama.jumlahBayar);
    if (!isFinite(reqBayar) || reqBayar <= 0 || Math.floor(reqBayar) !== reqBayar) {
      return { success: false, status: "error", message: "Jumlah bayar harus berupa bilangan bulat Rupiah lebih besar dari 0." };
    }
    var rawReqMetode = String(dataBaru.metode !== undefined && dataBaru.metode !== "" ? dataBaru.metode : (dataLama.metode || "Tunai")).trim();
    var reqMetode = typeof normalisasiMetodeBayar_ === "function" ? normalisasiMetodeBayar_(rawReqMetode) : rawReqMetode;
    if (!reqMetode) {
      return { success: false, status: "error", message: "Metode pembayaran '" + rawReqMetode + "' tidak valid. Gunakan Tunai atau Transfer." };
    }
    var oldBayarVal = Number(dataLama.jumlahBayar);
    var oldMetodeVal = String(dataLama.metode || "").trim().toUpperCase();
    var oldKetVal = String(dataLama.keterangan || "").trim();
    var newKetVal = String(dataBaru.keterangan !== undefined ? dataBaru.keterangan : oldKetVal).trim();
    if (isFinite(oldBayarVal) && reqBayar === oldBayarVal && reqMetode.toUpperCase() === oldMetodeVal && newKetVal === oldKetVal) {
      return { success: false, status: "error", message: "Data baru identik dengan data lama. Tidak ada perubahan untuk diajukan." };
    }
  }

  var sheet = ensureRevisionRequestsSheet_(ss);
  var requestedId = String((data && data.idAjuan) || "").trim();
  var targetUpper = targetId.toUpperCase();
  if (sheet.getLastRow() >= 2) {
    var existingRows = sheet.getDataRange().getValues();
    for (var i = 1; i < existingRows.length; i++) {
      var eId = String(existingRows[i][0] || "").trim();
      var eTipe = String(existingRows[i][2] || "").trim().toUpperCase();
      var eTarget = String(existingRows[i][3] || "").trim().toUpperCase();
      var eStatus = String(existingRows[i][12] || "").trim().toUpperCase();
      if (requestedId && eId && eId === requestedId) {
        var existingPemohonUser = String(existingRows[i][9] || "").trim().toLowerCase();
        var reqPemohonUser = String((session && session.username) || "").trim().toLowerCase();
        var sameOwner = Boolean(reqPemohonUser && existingPemohonUser === reqPemohonUser);
        var sameScope = eTipe === tipe && eTarget === targetUpper;
        if (!sameOwner || !sameScope) {
          return {
            success: false,
            status: "error",
            code: "SUBMISSION_ID_CONFLICT",
            message: "ID pengajuan sudah digunakan."
          };
        }
        return {
          success: true,
          status: "success",
          alreadyProcessed: true,
          request: formatRevisionRequestRow_(existingRows[i]),
          message: "Pengajuan revisi sudah tercatat sebelumnya."
        };
      }
      if (eTarget === targetUpper && eStatus === "PENDING") {
        if (eTipe === tipe) {
          return {
            success: false,
            status: "error",
            code: "DUPLICATE_PENDING",
            message: "Masih ada pengajuan " + tipe.replace(/_/g, " ") + " yang menunggu persetujuan Admin untuk " + targetId + "."
          };
        }
        var conflictMeterPair = (tipe === "REVISI_METER" || tipe === "RESET_METER") && (eTipe === "REVISI_METER" || eTipe === "RESET_METER");
        var conflictPayPair = (tipe === "REVISI_BAYAR" || tipe === "BATAL_BAYAR") && (eTipe === "REVISI_BAYAR" || eTipe === "BATAL_BAYAR");
        if (conflictMeterPair || conflictPayPair) {
          return {
            success: false,
            status: "error",
            code: "CONFLICTING_PENDING",
            message: "Masih ada pengajuan " + eTipe.replace(/_/g, " ") + " yang menunggu persetujuan Admin untuk " + targetId + ". Selesaikan terlebih dahulu sebelum membuat pengajuan baru."
          };
        }
      }
    }
  }

  var now = new Date();
  var ts = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var idAjuan = requestedId || ("REV-" + Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8).toUpperCase());
  var namaPelanggan = serverNamaPelanggan || String((data && data.namaPelanggan) || "").trim();
  var pemohonUsername = String((session && session.username) || "").trim();
  var pemohonNama = String((session && session.namaLengkap) || pemohonUsername || "Petugas").trim();

  var newRow = [
    safeCell_(idAjuan),
    ts,
    tipe,
    safeCell_(targetId),
    safeCell_(namaPelanggan),
    safeCell_(periodeAktif),
    JSON.stringify(dataLama),
    JSON.stringify(dataBaru),
    safeCell_(alasan),
    safeCell_(pemohonUsername),
    safeCell_(pemohonNama),
    sesRole,
    "PENDING",
    "",
    "",
    ""
  ];
  var nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, 16).setNumberFormat("@").setValues([newRow]);
  SpreadsheetApp.flush();

  var reqObj = formatRevisionRequestRow_([
    idAjuan, ts, tipe, targetId, namaPelanggan, periodeAktif,
    JSON.stringify(dataLama), JSON.stringify(dataBaru), alasan,
    pemohonUsername, pemohonNama, sesRole, "PENDING", "", "", ""
  ]);

  return {
    success: true,
    status: "success",
    request: reqObj,
    message: "Pengajuan revisi berhasil dikirim ke Admin untuk ditinjau.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: dataLama,
      sesudah: { tipe: tipe, targetId: targetId, dataBaru: dataBaru, status: "PENDING" },
      alasan: alasan
    }
  };
}

function approveRevisionRequestApi_(data, session) {
  var idAjuan = String((data && data.idAjuan) || "").trim();
  if (!idAjuan) {
    return { success: false, status: "error", message: "ID pengajuan revisi wajib diisi." };
  }
  var catatanAdmin = String((data && data.catatanAdmin) || "").trim();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureRevisionRequestsSheet_(ss);
  if (sheet.getLastRow() < 2) {
    return { success: false, status: "error", message: "Pengajuan revisi tidak ditemukan." };
  }

  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;
  var existingObj = null;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === idAjuan) {
      foundRow = i + 1;
      existingObj = formatRevisionRequestRow_(rows[i]);
      break;
    }
  }
  if (foundRow === -1 || !existingObj) {
    return { success: false, status: "error", message: "Pengajuan revisi '" + idAjuan + "' tidak ditemukan." };
  }
  if (existingObj.status !== "PENDING") {
    return {
      success: true,
      status: "success",
      alreadyProcessed: true,
      request: existingObj,
      message: "Pengajuan revisi sudah diproses sebelumnya (" + existingObj.status + ")."
    };
  }

  var adminName = String((session && (session.namaLengkap || session.username)) || "Admin").trim();
  var combinedReason = "[Disetujui Admin " + adminName + " | Ajuan " + existingObj.pemohonNama + "]: " + existingObj.alasan;
  var newData = existingObj.dataBaru || {};
  var execRes = null;

  try {
    if (existingObj.tipe === "REVISI_METER") {
      var rawTargetMeter = (newData.meterKini !== undefined && newData.meterKini !== null && String(newData.meterKini).trim() !== "")
        ? newData.meterKini
        : newData.meterKiniBaru;
      var targetMeter = (rawTargetMeter !== undefined && rawTargetMeter !== null && String(rawTargetMeter).trim() !== "")
        ? Number(rawTargetMeter)
        : NaN;
      var targetMeterLalu = (newData.meterLalu !== undefined && newData.meterLalu !== null && String(newData.meterLalu).trim() !== "")
        ? Number(newData.meterLalu)
        : undefined;
      var oldDataRev = existingObj.dataLama || {};
      var expectedRevKini = oldDataRev.meterKini !== undefined && oldDataRev.meterKini !== "" && oldDataRev.meterKini !== null
        ? Number(oldDataRev.meterKini)
        : NaN;
      if (!isFinite(expectedRevKini)) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot meter lama pada pengajuan revisi tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = revisiMeterPelanggan(
        existingObj.targetId,
        targetMeter,
        combinedReason,
        adminName,
        targetMeterLalu,
        idAjuan,
        undefined,
        newData.konfirmasiLonjakan === true || (data && data.konfirmasiLonjakan === true),
        {
          periode: existingObj.periode || undefined,
          expectedMeterKini: expectedRevKini
        }
      );
    } else if (existingObj.tipe === "RESET_METER") {
      var oldDataReset = existingObj.dataLama || {};
      var expectedResetKini = oldDataReset.meterKini !== undefined && oldDataReset.meterKini !== "" && oldDataReset.meterKini !== null
        ? Number(oldDataReset.meterKini)
        : NaN;
      if (!isFinite(expectedResetKini)) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot meter lama pada pengajuan reset tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = batalCatatMeter(existingObj.targetId, combinedReason, {
        periode: existingObj.periode || undefined,
        expectedMeterKini: expectedResetKini,
        actionId: idAjuan,
        petugas: adminName
      });
    } else if (existingObj.tipe === "REVISI_BAYAR") {
      var oldDataRevPay = existingObj.dataLama || {};
      var expRevPayAmt = oldDataRevPay.jumlahBayar !== undefined && oldDataRevPay.jumlahBayar !== "" && oldDataRevPay.jumlahBayar !== null
        ? Number(oldDataRevPay.jumlahBayar)
        : NaN;
      if (!isFinite(expRevPayAmt) || expRevPayAmt <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot nominal lama pada pengajuan revisi pembayaran tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = revisiPembayaranApi({
        actionId: idAjuan,
        noTransaksi: existingObj.targetId,
        jumlahBayarBaru: Number(newData.jumlahBayar !== undefined ? newData.jumlahBayar : newData.jumlahBayarBaru),
        metode: newData.metode,
        kasir: newData.kasir || undefined,
        keterangan: newData.keterangan,
        alasan: combinedReason,
        allowClosedPeriod: data && data.allowClosedPeriod === true,
        expectedJumlahBayar: expRevPayAmt,
        expectedMetode: oldDataRevPay.metode || undefined
      }, session);
    } else if (existingObj.tipe === "BATAL_BAYAR") {
      var oldDataCancelPay = existingObj.dataLama || {};
      var expCancelPayAmt = oldDataCancelPay.jumlahBayar !== undefined && oldDataCancelPay.jumlahBayar !== "" && oldDataCancelPay.jumlahBayar !== null
        ? Number(oldDataCancelPay.jumlahBayar)
        : NaN;
      if (!isFinite(expCancelPayAmt) || expCancelPayAmt <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot nominal lama pada pengajuan pembatalan pembayaran tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = batalkanPembayaran(
        existingObj.targetId,
        combinedReason,
        session,
        data && data.allowClosedPeriod === true,
        {
          expectedJumlahBayar: expCancelPayAmt,
          expectedMetode: oldDataCancelPay.metode || undefined
        }
      );
    } else {
      return { success: false, status: "error", message: "Tipe pengajuan tidak dikenal: " + existingObj.tipe };
    }
  } catch (errExec) {
    return {
      success: false,
      status: "error",
      message: "Gagal mengeksekusi pengajuan revisi: " + errExec.toString()
    };
  }

  if (execRes && (execRes.success === false || execRes.status === "error")) {
    var errOut = {
      success: false,
      status: "error",
      message: execRes.message || "Gagal mengeksekusi perubahan revisi pada data utama."
    };
    if (execRes.code) errOut.code = execRes.code;
    if (execRes.pemakaian !== undefined) errOut.pemakaian = execRes.pemakaian;
    if (execRes.batasLonjakan !== undefined) errOut.batasLonjakan = execRes.batasLonjakan;
    return errOut;
  }

  var adminTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  sheet.getRange(foundRow, 13, 1, 4).setNumberFormat("@").setValues([[
    "APPROVED",
    safeCell_(adminName),
    adminTs,
    safeCell_(catatanAdmin)
  ]]);
  SpreadsheetApp.flush();

  existingObj.status = "APPROVED";
  existingObj.adminNama = adminName;
  existingObj.adminTimestamp = adminTs;
  existingObj.catatanAdmin = catatanAdmin || undefined;

  return {
    success: true,
    status: "success",
    request: existingObj,
    executionResult: execRes,
    message: "Pengajuan revisi disetujui dan perubahan telah diterapkan ke Google Sheets.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: { status: "PENDING", tipe: existingObj.tipe, targetId: existingObj.targetId },
      sesudah: { status: "APPROVED", dataBaru: newData, catatanAdmin: catatanAdmin },
      alasan: combinedReason
    }
  };
}

function rejectRevisionRequestApi_(data, session) {
  var idAjuan = String((data && data.idAjuan) || "").trim();
  if (!idAjuan) {
    return { success: false, status: "error", message: "ID pengajuan revisi wajib diisi." };
  }
  var catatanAdmin = String((data && (data.catatanAdmin || data.alasan || data.reason)) || "").trim();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureRevisionRequestsSheet_(ss);
  if (sheet.getLastRow() < 2) {
    return { success: false, status: "error", message: "Pengajuan revisi tidak ditemukan." };
  }

  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;
  var existingObj = null;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === idAjuan) {
      foundRow = i + 1;
      existingObj = formatRevisionRequestRow_(rows[i]);
      break;
    }
  }
  if (foundRow === -1 || !existingObj) {
    return { success: false, status: "error", message: "Pengajuan revisi '" + idAjuan + "' tidak ditemukan." };
  }
  if (existingObj.status !== "PENDING") {
    return {
      success: true,
      status: "success",
      alreadyProcessed: true,
      request: existingObj,
      message: "Pengajuan revisi sudah diproses sebelumnya (" + existingObj.status + ")."
    };
  }

  var adminName = String((session && (session.namaLengkap || session.username)) || "Admin").trim();
  var adminTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  sheet.getRange(foundRow, 13, 1, 4).setNumberFormat("@").setValues([[
    "REJECTED",
    safeCell_(adminName),
    adminTs,
    safeCell_(catatanAdmin)
  ]]);
  SpreadsheetApp.flush();

  existingObj.status = "REJECTED";
  existingObj.adminNama = adminName;
  existingObj.adminTimestamp = adminTs;
  existingObj.catatanAdmin = catatanAdmin || undefined;

  return {
    success: true,
    status: "success",
    request: existingObj,
    message: "Pengajuan revisi telah ditolak.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: { status: "PENDING", tipe: existingObj.tipe, targetId: existingObj.targetId },
      sesudah: { status: "REJECTED", catatanAdmin: catatanAdmin },
      alasan: catatanAdmin || "Ditolak oleh Admin " + adminName
    }
  };
}
