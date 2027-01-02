/**
 * AIR Management System — PaymentAdjustments.gs
 * Revisi dan pembatalan pembayaran beserta utilitas snapshot/rollback arsip transaksi.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
