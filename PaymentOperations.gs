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
