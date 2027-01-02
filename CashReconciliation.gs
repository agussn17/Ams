/**
 * AIR Management System — CashReconciliation.gs
 * Rekonsiliasi kas dan pencatatan baris penyesuaian; implementasi dipindahkan utuh.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
