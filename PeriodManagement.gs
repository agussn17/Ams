/**
 * AIR Management System — PeriodManagement.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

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
