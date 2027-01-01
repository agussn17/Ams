/**
 * AIR Management System — PaymentOperations.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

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
