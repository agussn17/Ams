/**
 * AIR Management System — MeterOperations.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function bekukanTarifBarisTercatat_(ss, fallbackTarif) {
  var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
  if (!sheetInput) return 0;
  var lastRow = sheetInput.getLastRow();
  if (lastRow < 2) return 0;
  var count = lastRow - 1;
  var dVals = sheetInput.getRange(2, 4, count, 1).getValues();
  var fRange = sheetInput.getRange(2, 6, count, 1);
  var fVals = fRange.getValues();
  var fFormulas = fRange.getFormulas();
  var fallback = (isFinite(Number(fallbackTarif)) && Number(fallbackTarif) > 0) ? Number(fallbackTarif) : 19000;
  var frozenCount = 0;
  var nextCells = [];
  for (var i = 0; i < count; i++) {
    var isRecorded = dVals[i][0] !== "" && dVals[i][0] !== null && dVals[i][0] !== undefined;
    if (isRecorded) {
      var rawF = fVals[i][0];
      var curNum = Number(rawF);
      var hasExplicitTarif = rawF !== "" && rawF !== null && rawF !== undefined &&
        typeof rawF !== "boolean" && String(rawF).trim() !== "" &&
        isFinite(curNum) && curNum >= 0;
      var frozenVal = hasExplicitTarif ? curNum : fallback;
      nextCells.push([frozenVal]);
      frozenCount++;
    } else {
      var existingFormula = String(fFormulas[i][0] || "");
      nextCells.push([existingFormula ? existingFormula : fVals[i][0]]);
    }
  }
  if (frozenCount > 0) {
    fRange.setValues(nextCells);
    fRange.setNumberFormat("Rp #,##0");
    SpreadsheetApp.flush();
  }
  return frozenCount;
}

function pastikanKalkulasiBarisMeter_(sheetInput, row, expectedPemakaian, expectedBiayaAir, expectedTotalTagihan) {
  var vals = sheetInput.getRange(row, 5, 1, 5).getValues()[0];
  var checks = [
    { col: 5, val: vals[0], expected: expectedPemakaian },
    { col: 7, val: vals[2], expected: expectedBiayaAir },
    { col: 9, val: vals[4], expected: expectedTotalTagihan }
  ];
  for (var i = 0; i < checks.length; i++) {
    var c = checks[i];
    var raw = c.val;
    var isMissing = raw === "" || raw === null || raw === undefined;
    var num = isMissing ? NaN : Number(raw);
    if (isMissing || !isFinite(num) || Math.abs(num - c.expected) > 1e-6) {
      sheetInput.getRange(row, c.col).setValue(c.expected);
    }
  }
}

function catatMeterPelanggan(idPelanggan, meterKini, petugas, fotoMeter, konfirmasiLonjakan, actionId, opts) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss.getSheetByName("INPUT METER");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");

  if (!sheetInput || !sheetPelanggan) {
    throw new Error("Sheet INPUT METER atau DATA PELANGGAN belum dibuat! Jalankan Setup.gs terlebih dahulu.");
  }

  meterKini = Number(meterKini);
  if (!isFinite(meterKini) || meterKini < 0 || meterKini > MAX_METER_READING) {
    return { success: false, status: "error", message: "Angka meter kini tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
  }

  var target = String(idPelanggan).trim().toUpperCase();
  var requestKey = String(actionId || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  var saveMeterCacheKey = requestKey ? ("AIR_SAVEMETER_" + requestKey) : "";
  var saveMeterCache = null;
  if (saveMeterCacheKey) {
    try {
      saveMeterCache = CacheService.getScriptCache();
      var rawCachedSave = saveMeterCache ? saveMeterCache.get(saveMeterCacheKey) : null;
      if (rawCachedSave) {
        var cachedSave = JSON.parse(rawCachedSave);
        if (cachedSave && cachedSave.id === target && Number(cachedSave.meterKini) === meterKini) {
          return {
            success: true,
            alreadyProcessed: true,
            id: idPelanggan,
            nama: cachedSave.nama || "",
            meterLalu: Number(cachedSave.meterLalu) || 0,
            meterKini: meterKini,
            pemakaian: Number(cachedSave.pemakaian) || 0,
            tarif: cachedSave.tarif,
            biayaAir: cachedSave.biayaAir,
            tunggakanLalu: cachedSave.tunggakanLalu,
            totalTagihan: cachedSave.totalTagihan,
            fotoUrl: cachedSave.fotoUrl || "",
            pesan: "Meter " + (cachedSave.nama || idPelanggan) + " sudah tercatat sebelumnya."
          };
        }
      }
    } catch (eSaveCacheGet) {}
  }

  var dataInput = sheetInput.getDataRange().getValues();
  var targetRow = -1;
  var meterLalu = 0;
  var meterTercatat = "";
  var nama = "";

  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === target) {
      targetRow = i + 1;
      nama = dataInput[i][1];
      meterLalu = Number(dataInput[i][2]) || 0;
      meterTercatat = dataInput[i][3];
      break;
    }
  }

  if (targetRow === -1) {
    return { success: false, status: "error", message: "ID Pelanggan '" + idPelanggan + "' tidak ditemukan di sheet INPUT METER!" };
  }

  // H1: jangan timpa meter yang sudah tercatat
  var sudahInput = meterTercatat !== "" && meterTercatat !== null;
  if (sudahInput) {
    if (Number(meterTercatat) === meterKini) {
      var existingPemakaian = Math.max(0, meterKini - meterLalu);
      var pendingTagihanKey = "AIR_MTR_PEND_" + target;
      var recoveredBilling = false;
      var propsMtr = null;
      var rawPendMtr = null;
      try {
        propsMtr = PropertiesService.getScriptProperties();
        rawPendMtr = propsMtr ? propsMtr.getProperty(pendingTagihanKey) : null;
      } catch (ePropReadMtr) {
        rawPendMtr = null;
      }
      if (rawPendMtr) {
        try {
          var pendObj = null;
          if (String(rawPendMtr).trim().charAt(0) === "{") {
            pendObj = JSON.parse(rawPendMtr);
          }
          if (pendObj && pendObj.meterKini !== undefined && Number(pendObj.meterKini) !== meterKini) {
            // Penanda milik bacaan meter berbeda; jangan timpa.
          } else {
            var rowValsRec = sheetInput.getRange(targetRow, 1, 1, 9).getValues()[0];
            var pelRec = cariPelangganSaldo(ss, idPelanggan);
            if (!pelRec) {
              return {
                success: false,
                status: "error",
                retryable: true,
                message: "Gagal memulihkan tagihan meter " + nama + ": data pelanggan sementara tidak terbaca."
              };
            }
            var hasPendTarif = pendObj && pendObj.tarif !== undefined && pendObj.tarif !== null && typeof pendObj.tarif !== "boolean" && String(pendObj.tarif).trim() !== "";
            var pendTarifNum = hasPendTarif ? Number(pendObj.tarif) : NaN;
            var rawRowTarif = rowValsRec[5];
            var hasRowTarif = rawRowTarif !== undefined && rawRowTarif !== null && typeof rawRowTarif !== "boolean" && String(rawRowTarif).trim() !== "";
            var rowTarifNum = hasRowTarif ? Number(rawRowTarif) : NaN;
            var recTarif = (isFinite(pendTarifNum) && pendTarifNum >= 0)
              ? pendTarifNum
              : ((isFinite(rowTarifNum) && rowTarifNum >= 0) ? rowTarifNum : getTarifDefault());
            var recTunggakanRaw = rowValsRec[7];
            var recTunggakanLalu = (pendObj && isFinite(Number(pendObj.tunggakanLalu)))
              ? Math.max(0, Number(pendObj.tunggakanLalu))
              : ((recTunggakanRaw !== "" && recTunggakanRaw !== null && isFinite(Number(recTunggakanRaw)))
                ? Math.max(0, Number(recTunggakanRaw))
                : Math.max(0, Number(pelRec.saldo) || 0));
            var recBiayaAir = (pendObj && isFinite(Number(pendObj.biayaAir)))
              ? Math.round(Number(pendObj.biayaAir))
              : Math.round(existingPemakaian * recTarif);
            var recTotalTagihan = (pendObj && isFinite(Number(pendObj.totalTagihan)))
              ? Math.round(Number(pendObj.totalTagihan))
              : Math.round(recBiayaAir + recTunggakanLalu);
            sheetInput.getRange(targetRow, 6).setValue(recTarif);
            sheetInput.getRange(targetRow, 8).setValue(recTunggakanLalu);
            SpreadsheetApp.flush();
            pastikanKalkulasiBarisMeter_(sheetInput, targetRow, existingPemakaian, recBiayaAir, recTotalTagihan);
            sinkronkanStatusPelanggan(
              ss,
              idPelanggan,
              recTotalTagihan > 0 ? "BELUM LUNAS" : "LUNAS",
              recTotalTagihan,
              { customerRow: pelRec.row, inputRow: targetRow, meterSudahDiinput: true }
            );
            SpreadsheetApp.flush();
            if (propsMtr) propsMtr.deleteProperty(pendingTagihanKey);
            recoveredBilling = true;
          }
        } catch (eRecMtr) {
          return {
            success: false,
            status: "error",
            retryable: true,
            message: "Gagal memulihkan tagihan meter " + nama + ". Silakan coba ulang sinkronisasi."
          };
        }
      }
      if (saveMeterCache && saveMeterCacheKey) {
        try {
          saveMeterCache.put(
            saveMeterCacheKey,
            JSON.stringify({
              id: target,
              meterKini: meterKini,
              nama: nama,
              meterLalu: meterLalu,
              pemakaian: existingPemakaian
            }),
            21600
          );
        } catch (eSaveCacheSeed) {}
      }
      return {
        success: true,
        alreadyProcessed: true,
        recoveredBilling: recoveredBilling,
        id: idPelanggan,
        nama: nama,
        meterLalu: meterLalu,
        meterKini: meterKini,
        pemakaian: existingPemakaian,
        pesan: recoveredBilling
          ? "Meter " + nama + " sudah tercatat dan tagihan yang sempat tertunda berhasil dipulihkan."
          : "Meter " + nama + " sudah tercatat sebelumnya."
      };
    }
    return {
      success: false,
      status: "error",
      message: "Meter " + nama + " sudah tercatat (" + meterTercatat + "). Minta Admin merevisi."
    };
  }

  if (meterKini < meterLalu) {
    return {
      success: false,
      status: "error",
      message: "Meter Kini (" + meterKini + ") lebih kecil dari Meter Lalu (" + meterLalu + ")! Periksa kembali angka meter."
    };
  }

  // Validasi lonjakan pemakaian SEBELUM menulis ke sheet
  var pemakaian = Math.max(0, meterKini - meterLalu);
  var batasLonjakan = getBatasLonjakan_(ss);
  if (pemakaian > batasLonjakan && konfirmasiLonjakan !== true) {
    return {
      success: false,
      status: "error",
      code: "LONJAKAN",
      pemakaian: pemakaian,
      batasLonjakan: batasLonjakan,
      message: "Pemakaian " + pemakaian + " m³ melebihi batas wajar (" + batasLonjakan + " m³). Konfirmasi ulang sebelum menyimpan."
    };
  }

  // Validasi foto SEBELUM menulis ke sheet
  var validatedPhoto = null;
  if (fotoMeter && String(fotoMeter).indexOf("data:image/") === 0) {
    validatedPhoto = validasiFotoBase64_(String(fotoMeter));
    if (!validatedPhoto.ok) {
      return { success: false, status: "error", message: validatedPhoto.message };
    }
  }

  // H2: tunggakan lalu = saldo saat ini di DATA PELANGGAN (sumber kebenaran)
  var pel = cariPelangganSaldo(ss, idPelanggan);
  if (!pel) {
    return { success: false, status: "error", message: "Pelanggan '" + idPelanggan + "' tidak ditemukan di DATA PELANGGAN!" };
  }
  var tunggakanLalu = pel.saldo;

  // Bekukan nilai angka tarif di kolom F agar perubahan tarif tengah bulan tidak mengubah tagihan ini
  var tarif = getTarifDefault();
  var biayaAir = Math.round(pemakaian * tarif);
  var totalTagihan = Math.round(biayaAir + tunggakanLalu);

  var pendingTagihanWriteKey = "AIR_MTR_PEND_" + target;
  var propsWriteMtr = null;
  try {
    propsWriteMtr = PropertiesService.getScriptProperties();
    if (propsWriteMtr) {
      propsWriteMtr.setProperty(pendingTagihanWriteKey, JSON.stringify({
        meterKini: meterKini,
        tarif: tarif,
        tunggakanLalu: tunggakanLalu,
        biayaAir: biayaAir,
        totalTagihan: totalTagihan
      }));
    }
  } catch (ePropSet) {
    console.error("Gagal menyimpan penanda pemulihan meter (" + pendingTagihanWriteKey + "): " + ePropSet);
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RECOVERY_MARKER_FAILED",
      message: "Server gagal menyiapkan pengaman pemulihan pencatatan meter. Coba lagi sesaat."
    };
  }

  sheetInput.getRange(targetRow, 4).setValue(meterKini);
  sheetInput.getRange(targetRow, 6).setValue(tarif);
  sheetInput.getRange(targetRow, 8).setValue(tunggakanLalu);
  SpreadsheetApp.flush();
  pastikanKalkulasiBarisMeter_(sheetInput, targetRow, pemakaian, biayaAir, totalTagihan);

  sinkronkanStatusPelanggan(
    ss,
    idPelanggan,
    totalTagihan > 0 ? "BELUM LUNAS" : "LUNAS",
    totalTagihan,
    { customerRow: pel.row, inputRow: targetRow, meterSudahDiinput: true }
  );
  if (propsWriteMtr) {
    try {
      propsWriteMtr.deleteProperty(pendingTagihanWriteKey);
    } catch (ePropDel) {
      console.error("Gagal menghapus penanda pemulihan meter (" + pendingTagihanWriteKey + "): " + ePropDel);
    }
  }

  var sheetSetting = ss.getSheetByName("SETTING");
  var periodeAktif = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
  var fotoUrl = "";
  var photoWarning = "";
  var deferPhotoUpload = Boolean(opts && opts.deferPhotoUpload === true);
  var pendingPhotoUpload = null;
  if (validatedPhoto && validatedPhoto.ok) {
    if (deferPhotoUpload) {
      pendingPhotoUpload = {
        validatedPhoto: validatedPhoto,
        idPelanggan: idPelanggan,
        nama: nama,
        periodeAktif: periodeAktif,
        targetRow: targetRow,
        meterKini: meterKini,
        saveMeterCacheKey: saveMeterCacheKey,
        actionId: requestKey
      };
    } else {
      fotoUrl = simpanFotoMeterKeDrive(idPelanggan, nama, periodeAktif, "", validatedPhoto);
      if (fotoUrl) {
        try {
          if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
            sheetInput.getRange(1, 11).setValue("LINK FOTO")
              .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
          }
          sheetInput.getRange(targetRow, 11).setValue(fotoUrl);
        } catch (errPhotoWrite) {
          hapusFotoMeterDrive_(fotoUrl);
          throw errPhotoWrite;
        }
      } else {
        photoWarning = "Data meter tersimpan, tetapi foto gagal diunggah ke Google Drive. Silakan coba unggah ulang lewat menu Revisi Meter.";
      }
    }
  }

  SpreadsheetApp.flush();

  var result = {
    success: true,
    id: idPelanggan,
    nama: nama,
    meterLalu: meterLalu,
    meterKini: meterKini,
    pemakaian: pemakaian,
    tarif: tarif,
    biayaAir: biayaAir,
    tunggakanLalu: tunggakanLalu,
    totalTagihan: totalTagihan,
    fotoUrl: fotoUrl,
    pesan: "Catatan meter " + nama + " (" + idPelanggan + ") berhasil disimpan! Pemakaian: " + pemakaian + " m³.",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterLalu: meterLalu, meterKini: null, tunggakanLalu: tunggakanLalu },
      sesudah: { meterLalu: meterLalu, meterKini: meterKini, pemakaian: pemakaian, tarif: tarif, totalTagihan: totalTagihan },
      alasan: "",
      meta: {
        petugas: petugas || "",
        hasPhoto: Boolean(fotoUrl),
        periode: formatPeriodeCode(periodeAktif),
        konfirmasiLonjakan: konfirmasiLonjakan === true
      }
    }
  };
  if (photoWarning) result.photoWarning = photoWarning;
  if (pendingPhotoUpload) result._pendingPhotoUpload = pendingPhotoUpload;
  if (saveMeterCache && saveMeterCacheKey) {
    try {
      saveMeterCache.put(
        saveMeterCacheKey,
        JSON.stringify({
          id: target,
          meterKini: meterKini,
          nama: nama,
          meterLalu: meterLalu,
          pemakaian: pemakaian,
          tarif: tarif,
          biayaAir: biayaAir,
          tunggakanLalu: tunggakanLalu,
          totalTagihan: totalTagihan,
          fotoUrl: fotoUrl
        }),
        21600
      );
    } catch (eSaveCachePut) {}
  }
  return result;
}

function revisiMeterPelanggan(idPelanggan, meterKiniBaru, alasan, petugas, meterLaluBaru, actionId, fotoMeter, konfirmasiLonjakan, opts) {
  var alasanCheck = validasiAlasanMin_(alasan, 5, "Alasan revisi meter");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetInput = ss.getSheetByName("INPUT METER");
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetInput) throw new Error("Sheet INPUT METER tidak ditemukan!");
  if (opts && opts.periode) {
    var sheetSettingRev = ss.getSheetByName("SETTING");
    var activeRevPeriode = sheetSettingRev ? formatPeriodeCode(sheetSettingRev.getRange("B3").getValue()) : "";
    if (activeRevPeriode && formatPeriodeCode(opts.periode) !== activeRevPeriode) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Revisi meter berasal dari periode (" + formatPeriodeCode(opts.periode) + ") yang berbeda dengan periode aktif (" + activeRevPeriode + ")."
      };
    }
  }
  var requestKey = String(actionId || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 80);
  var revisionLogId = requestKey
    ? "REV-MTR-" + requestKey
    : "REV-MTR-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
  if (requestKey && sheetRiwayat) {
    var existingRevisionRows = sheetRiwayat.getDataRange().getValues();
    var targetCustCheckUpper = String(idPelanggan || "").trim().toUpperCase();
    for (var existingRevision = 1; existingRevision < existingRevisionRows.length; existingRevision++) {
      if (String(existingRevisionRows[existingRevision][0]).trim() === revisionLogId) {
        var existingRevCust = String(existingRevisionRows[existingRevision][2] || "").trim().toUpperCase();
        if (existingRevCust && targetCustCheckUpper && existingRevCust !== targetCustCheckUpper) {
          return {
            success: false,
            status: "error",
            code: "IDEMPOTENCY_CONFLICT",
            message: "actionId revisi meter sudah digunakan untuk pelanggan berbeda."
          };
        }
        return { success: true, alreadyProcessed: true, message: "Revisi meter sudah disimpan sebelumnya." };
      }
    }
  }

  meterKiniBaru = Number(meterKiniBaru);
  if (!isFinite(meterKiniBaru) || meterKiniBaru < 0 || meterKiniBaru > MAX_METER_READING) {
    return { success: false, status: "error", message: "Angka meter revisi tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
  }

  var targetUpper = String(idPelanggan || "").trim().toUpperCase();
  var dataInput = sheetInput.getDataRange().getValues();
  var row = -1;
  var meterLaluLama = 0;
  var meterLama = 0;
  var tarifSheetRaw = 0;
  var hasValidTarifSheet = false;
  var tunggakanLalu = 0;
  var totalLama = 0;
  var nama = "";

  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === targetUpper) {
      row = i + 1;
      nama = dataInput[i][1];
      meterLaluLama = Number(dataInput[i][2]) || 0;
      meterLama = (dataInput[i][3] !== "" && dataInput[i][3] !== null) ? (Number(dataInput[i][3]) || meterLaluLama) : meterLaluLama;
      var tarifRawCell = dataInput[i][5];
      if (tarifRawCell !== "" && tarifRawCell !== null && tarifRawCell !== undefined && isFinite(Number(tarifRawCell)) && Number(tarifRawCell) >= 0) {
        tarifSheetRaw = Number(tarifRawCell);
        hasValidTarifSheet = true;
      }
      tunggakanLalu = Math.max(0, Number(dataInput[i][7]) || 0);
      totalLama = Math.max(0, Number(dataInput[i][8]) || 0);
      break;
    }
  }

  if (row === -1) {
    return { success: false, status: "error", message: "Pelanggan " + idPelanggan + " tidak ditemukan!" };
  }

  // Validasi semua input & aturan bisnis SEBELUM mengubah sel mana pun
  var meterLalu = meterLaluLama;
  var hasNewMeterLalu = meterLaluBaru !== undefined && meterLaluBaru !== null && meterLaluBaru !== "";
  if (hasNewMeterLalu) {
    var parsedMeterLalu = Number(meterLaluBaru);
    if (!isFinite(parsedMeterLalu) || parsedMeterLalu < 0 || parsedMeterLalu > MAX_METER_READING) {
      return { success: false, status: "error", message: "Angka meter lalu revisi tidak valid (harus 0 - " + MAX_METER_READING.toLocaleString("id-ID") + ")." };
    }
    if (!sheetPelanggan) throw new Error("Sheet DATA PELANGGAN tidak ditemukan!");
    meterLalu = parsedMeterLalu;
  }

  if (meterKiniBaru < meterLalu) {
    return {
      success: false,
      status: "error",
      message: "Meter Kini baru (" + meterKiniBaru + ") tidak boleh lebih kecil dari Meter Lalu (" + meterLalu + ")."
    };
  }

  var pemakaianBaru = Math.max(0, meterKiniBaru - meterLalu);
  var tarifAktif = hasValidTarifSheet ? tarifSheetRaw : getTarifDefault();
  if (opts && opts.expectedMeterKini !== undefined && opts.expectedMeterKini !== null && opts.expectedMeterKini !== "") {
    if (Number(meterLama) !== Number(opts.expectedMeterKini)) {
      return {
        success: false,
        status: "error",
        code: "STALE_METER",
        message: "Bacaan meter " + nama + " sudah berubah di server (saat ini " + meterLama + ", diharapkan " + opts.expectedMeterKini + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  var biayaAirBaru = Math.round(pemakaianBaru * tarifAktif);
  var totalTagihan = Math.round(biayaAirBaru + tunggakanLalu);

  // Cek pembayaran yang sudah masuk agar revisi tidak menghilangkan kredit bayar
  var customerRow = -1;
  var sisaLama = 0;
  if (sheetPelanggan) {
    var customerRows = sheetPelanggan.getDataRange().getValues();
    for (var cIdx = 1; cIdx < customerRows.length; cIdx++) {
      if (String(customerRows[cIdx][0]).trim().toUpperCase() === targetUpper) {
        customerRow = cIdx + 1;
        sisaLama = Math.max(0, Number(customerRows[cIdx][3]) || 0);
        break;
      }
    }
  }
  var expectedTotalLama = Math.round(Math.max(0, meterLama - meterLaluLama) * tarifAktif + tunggakanLalu);
  var totalLamaDrift = isFinite(expectedTotalLama) && expectedTotalLama > 0 && Math.abs(totalLama - expectedTotalLama) > 1;
  var effectiveTotalLama = (totalLama <= 0 && expectedTotalLama > 0) || totalLamaDrift ? expectedTotalLama : totalLama;
  var sudahDibayar = Math.max(0, effectiveTotalLama - sisaLama);
  if (sudahDibayar > totalTagihan) {
    return {
      success: false,
      status: "error",
      code: "OVERPAYMENT",
      message: "Revisi ditolak: pelanggan " + nama + " sudah membayar Rp " + sudahDibayar +
        ", melebihi total tagihan baru Rp " + totalTagihan + ". Batalkan atau revisi pembayaran terkait terlebih dahulu."
    };
  }

  var batasLonjakan = getBatasLonjakan_(ss);
  if (pemakaianBaru > batasLonjakan && konfirmasiLonjakan !== true) {
    return {
      success: false,
      status: "error",
      code: "LONJAKAN",
      pemakaian: pemakaianBaru,
      batasLonjakan: batasLonjakan,
      message: "Pemakaian baru " + pemakaianBaru + " m³ melebihi batas wajar (" + batasLonjakan + " m³). Konfirmasi ulang sebelum menyimpan revisi."
    };
  }

  var validatedPhoto = null;
  var isUploadingNewPhoto = Boolean(fotoMeter) && String(fotoMeter).indexOf("data:image/") === 0;
  if (isUploadingNewPhoto) {
    validatedPhoto = validasiFotoBase64_(String(fotoMeter));
    if (!validatedPhoto.ok) {
      return { success: false, status: "error", message: validatedPhoto.message };
    }
  }

  // F-01: Ambil snapshot value+formula seluruh sheet terdampak SEBELUM mutasi & tunda hapus foto lama
  var maxInputCols = sheetInput.getMaxColumns();
  var snapInputCols = maxInputCols >= 11 ? 11 : 10;
  var inputSnapshot = captureRangeValuesAndFormulasSafe_(sheetInput.getRange(row, 3, 1, snapInputCols - 2));
  var header11Snapshot = maxInputCols >= 11 ? captureCellValueAndFormulaSafe_(sheetInput.getRange(1, 11)) : null;
  var custSnapshot = (customerRow !== -1 && sheetPelanggan)
    ? captureRangeValuesAndFormulasSafe_(sheetPelanggan.getRange(customerRow, 3, 1, 3))
    : null;

  var sisaBaru = Math.max(0, totalTagihan - sudahDibayar);
  var fotoUrl = "";
  var photoWarning = "";
  var oldFotoToTrash = "";
  var custMutated = false;
  var inputMutated = false;
  var header11Mutated = false;
  var riwayatAppendedRow = -1;

  try {
    if (hasNewMeterLalu && customerRow !== -1) {
      custMutated = true;
      sheetPelanggan.getRange(customerRow, 3).setValue(meterLalu);
      var meterLaluCell = sheetInput.getRange(row, 3);
      var meterLaluFormula = meterLaluCell.getFormula ? meterLaluCell.getFormula() : "";
      if (!meterLaluFormula) {
        inputMutated = true;
        meterLaluCell.setValue(meterLalu);
      }
    }
    inputMutated = true;
    sheetInput.getRange(row, 4).setValue(meterKiniBaru);
    // Bekukan nilai angka tarif di kolom F agar tetap konsisten
    sheetInput.getRange(row, 6).setValue(tarifAktif);
    sheetInput.getRange(row, 8).setValue(tunggakanLalu);
    SpreadsheetApp.flush();
    pastikanKalkulasiBarisMeter_(sheetInput, row, pemakaianBaru, biayaAirBaru, totalTagihan);

    if (customerRow !== -1) custMutated = true;
    sinkronkanStatusPelanggan(
      ss,
      idPelanggan,
      sisaBaru > 0 ? "BELUM LUNAS" : "LUNAS",
      sisaBaru,
      { customerRow: customerRow, inputRow: row, meterSudahDiinput: true }
    );

    if (fotoMeter === "") {
      if (maxInputCols >= 11) {
        oldFotoToTrash = String(sheetInput.getRange(row, 11).getValue() || "");
        sheetInput.getRange(row, 11).setValue("");
      }
    } else if (isUploadingNewPhoto && validatedPhoto && validatedPhoto.ok) {
      var sheetSetting = ss.getSheetByName("SETTING");
      var periodeAktif = sheetSetting ? sheetSetting.getRange("B3").getValue() : "";
      fotoUrl = simpanFotoMeterKeDrive(idPelanggan, nama, periodeAktif, "", validatedPhoto);
      if (fotoUrl) {
        oldFotoToTrash = maxInputCols >= 11 ? String(sheetInput.getRange(row, 11).getValue() || "") : "";
        if (String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
          header11Mutated = true;
          sheetInput.getRange(1, 11).setValue("LINK FOTO")
            .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
        }
        sheetInput.getRange(row, 11).setValue(fotoUrl);
      } else {
        photoWarning = "Revisi meter tersimpan, tetapi foto gagal diunggah ke Google Drive. Silakan coba unggah ulang lewat menu Revisi Meter.";
      }
    }

    SpreadsheetApp.flush();

    if (sheetRiwayat) {
      ensureRiwayatExtendedHeaders_(sheetRiwayat);
      var revTanggal = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var revCatatan = "Revisi: " + meterLama + " -> " + meterKiniBaru + ". Alasan: " + cleanAlasan;
      sheetRiwayat.appendRow([
        amanSel_(revisionLogId),
        revTanggal,
        amanSel_(idPelanggan),
        amanSel_(nama),
        0,
        0,
        "REVISI METER",
        amanSel_(petugas || "Admin"),
        revTanggal,
        "",
        amanSel_(revCatatan),
        ""
      ]);
      riwayatAppendedRow = sheetRiwayat.getLastRow();
      sheetRiwayat.getRange(riwayatAppendedRow, 2).setNumberFormat("@").setValue(revTanggal);
      sheetRiwayat.getRange(riwayatAppendedRow, 9, 1, 2).setNumberFormat("@").setValues([[revTanggal, ""]]);
    }
    SpreadsheetApp.flush();
  } catch (errRevMeter) {
    var revMtrRbErrors = [];
    if (riwayatAppendedRow > 1 && sheetRiwayat) {
      try {
        sheetRiwayat.deleteRow(riwayatAppendedRow);
      } catch (eRbRevLog) {
        revMtrRbErrors.push("RIWAYAT PEMBAYARAN: " + eRbRevLog);
      }
    }
    if (fotoUrl) {
      try {
        hapusFotoMeterDrive_(fotoUrl);
      } catch (eRbNewFoto) {
        revMtrRbErrors.push("FOTO BARU DRIVE: " + eRbNewFoto);
      }
    }
    if (inputMutated) {
      try {
        sheetInput.getRange(row, 3, 1, snapInputCols - 2).setValues(inputSnapshot);
        if (header11Mutated && maxInputCols >= 11) {
          sheetInput.getRange(1, 11).setValue(header11Snapshot);
        }
      } catch (eRbInpMtr) {
        revMtrRbErrors.push("INPUT METER: " + eRbInpMtr);
      }
    }
    if (custMutated && custSnapshot && customerRow !== -1 && sheetPelanggan) {
      try {
        sheetPelanggan.getRange(customerRow, 3, 1, 3).setValues(custSnapshot);
      } catch (eRbCustMtr) {
        revMtrRbErrors.push("DATA PELANGGAN: " + eRbCustMtr);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushRbMtr) {}
    return {
      success: false,
      status: "error",
      code: "REVISE_METER_FAILED",
      rollbackSucceeded: revMtrRbErrors.length === 0,
      message: revMtrRbErrors.length === 0
        ? "Revisi meter gagal disimpan (" + errRevMeter + "). Seluruh perubahan dan foto lama telah dipulihkan."
        : "Revisi meter gagal (" + errRevMeter + ") dan pemulihan sebagian gagal (" + revMtrRbErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }

  // Hapus foto lama HANYA setelah seluruh perubahan sheet & RIWAYAT PEMBAYARAN berhasil tersimpan
  var revPhotoDeleteWarning = "";
  var revPhotoDeleteError = "";
  var revPhotoQueueFailed = false;
  if (oldFotoToTrash && oldFotoToTrash !== fotoUrl) {
    try {
      var revPhotoDelRes = hapusFotoMeterDrive_(oldFotoToTrash);
      if (!revPhotoDelRes || revPhotoDelRes.ok === false) {
        revPhotoDeleteError = (revPhotoDelRes && revPhotoDelRes.error) || "Gagal menghapus foto lama dari Drive.";
        var revQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          revQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoToTrash, String(idPelanggan).trim(), "reviseMeter", revPhotoDeleteError);
        }
        revPhotoQueueFailed = !revQueuedOk;
        revPhotoDeleteWarning = revQueuedOk
          ? "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eTrashOldRevFoto) {
      revPhotoDeleteError = String((eTrashOldRevFoto && eTrashOldRevFoto.message) || eTrashOldRevFoto);
      var revQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        revQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoToTrash, String(idPelanggan).trim(), "reviseMeter", revPhotoDeleteError);
      }
      revPhotoQueueFailed = !revQueuedOkCatch;
      revPhotoDeleteWarning = revQueuedOkCatch
        ? "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Revisi meter tersimpan, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  var revAuditMeta = {
    petugas: petugas || "Admin",
    revisionLogId: revisionLogId,
    photoUpdated: Boolean(fotoUrl),
    photoRemoved: fotoMeter === "",
    konfirmasiLonjakan: konfirmasiLonjakan === true,
    totalLamaDrift: totalLamaDrift
  };
  if (revPhotoDeleteError) {
    revAuditMeta.photoDeleteFailed = true;
    revAuditMeta.photoDeleteError = revPhotoDeleteError;
    if (revPhotoQueueFailed) {
      revAuditMeta.photoQueueFailed = true;
    }
  }

  var revResult = {
    success: true,
    tarif: tarifAktif,
    fotoUrl: fotoUrl,
    message: "Meter " + nama + " berhasil direvisi dari " + meterLama + " ke " + meterKiniBaru + "!",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterLalu: meterLaluLama, meterKini: meterLama, totalTagihan: totalLama, sisaTagihan: sisaLama },
      sesudah: { meterLalu: meterLalu, meterKini: meterKiniBaru, tarif: tarifAktif, totalTagihan: totalTagihan, sisaTagihan: sisaBaru },
      alasan: cleanAlasan,
      meta: revAuditMeta
    }
  };
  if (photoWarning) revResult.photoWarning = photoWarning;
  if (revPhotoDeleteWarning) {
    revResult.photoDeleteWarning = revPhotoDeleteWarning;
    if (revPhotoQueueFailed) {
      revResult.photoQueueError = true;
    }
  }
  return revResult;
}

function batalCatatMeter(idPelanggan, alasan, opts) {
  var alasanCheck = validasiAlasanMin_(alasan, 5, "Alasan pembatalan catatan meter");
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }
  var cleanAlasan = alasanCheck.value;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (opts && opts.periode) {
    var sheetSettingBatal = ss.getSheetByName("SETTING");
    var activeBatalPeriode = sheetSettingBatal ? formatPeriodeCode(sheetSettingBatal.getRange("B3").getValue()) : "";
    if (activeBatalPeriode && formatPeriodeCode(opts.periode) !== activeBatalPeriode) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Reset meter berasal dari periode (" + formatPeriodeCode(opts.periode) + ") yang berbeda dengan periode aktif (" + activeBatalPeriode + ")."
      };
    }
  }
  var resetRequestKey = (opts && opts.actionId)
    ? String(opts.actionId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 80)
    : "";
  var resetCacheKey = resetRequestKey ? ("AIR_RESET_" + resetRequestKey) : "";
  var resetLogId = resetRequestKey ? ("RST-MTR-" + resetRequestKey) : "";
  var resetCache = null;
  var resetTargetUpper = String(idPelanggan || "").trim().toUpperCase();
  var sheetRiwayatReset = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  if (!sheetRiwayatReset) {
    return {
      success: false,
      status: "error",
      code: "MISSING_RIWAYAT_SHEET",
      message: "Sheet RIWAYAT PEMBAYARAN tidak ditemukan! Pembatalan catatan meter dihentikan demi konsistensi idempotensi."
    };
  }

  // F-03: Idempotensi permanen via penanda RST-MTR-<actionId> di RIWAYAT PEMBAYARAN (tahan kedaluwarsa cache 6 jam)
  if (resetLogId && sheetRiwayatReset && sheetRiwayatReset.getLastRow() >= 2) {
    var existingResetRows = sheetRiwayatReset.getDataRange().getValues();
    for (var er = 1; er < existingResetRows.length; er++) {
      if (String(existingResetRows[er][0]).trim() === resetLogId) {
        var existingResetCust = String(existingResetRows[er][2] || "").trim().toUpperCase();
        if (existingResetCust && resetTargetUpper && existingResetCust !== resetTargetUpper) {
          return {
            success: false,
            status: "error",
            code: "IDEMPOTENCY_CONFLICT",
            message: "actionId pembatalan meter sudah digunakan untuk pelanggan berbeda."
          };
        }
        return { success: true, alreadyProcessed: true, message: "Pembatalan catatan meter sudah diproses sebelumnya." };
      }
    }
  }

  if (resetCacheKey) {
    try {
      resetCache = CacheService.getScriptCache();
      var cachedResetVal = resetCache ? resetCache.get(resetCacheKey) : null;
      if (cachedResetVal) {
        if (cachedResetVal !== "1") {
          try {
            var parsedReset = JSON.parse(cachedResetVal);
            if (parsedReset && parsedReset.id && String(parsedReset.id).toUpperCase() !== resetTargetUpper) {
              return {
                success: false,
                status: "error",
                code: "IDEMPOTENCY_CONFLICT",
                message: "actionId pembatalan meter sudah digunakan untuk pelanggan berbeda."
              };
            }
          } catch (eParseResetCache) {}
        }
        return { success: true, alreadyProcessed: true, message: "Pembatalan catatan meter sudah diproses sebelumnya." };
      }
    } catch (eResetCacheGet) {}
  }

  var sheetInput = ss.getSheetByName("INPUT METER");
  if (!sheetInput) throw new Error("Sheet INPUT METER tidak ditemukan!");
  
  var dataInput = sheetInput.getDataRange().getValues();
  var row = -1;
  var nama = "";
  var meterLama = "";
  var tunggakanLalu = 0;
  var totalTagihan = 0;
  var sisaTagihanSaatIni = 0;
  
  for (var i = 1; i < dataInput.length; i++) {
    if (String(dataInput[i][0]).trim().toUpperCase() === resetTargetUpper) {
      row = i + 1;
      nama = dataInput[i][1];
      meterLama = dataInput[i][3];
      tunggakanLalu = Math.max(0, Number(dataInput[i][7]) || 0);
      totalTagihan = Math.max(0, Number(dataInput[i][8]) || 0);
      break;
    }
  }
  
  if (row === -1) {
    return { success: false, status: "error", message: "Pelanggan " + idPelanggan + " tidak ditemukan!" };
  }
  if (opts && opts.expectedMeterKini !== undefined && opts.expectedMeterKini !== null && opts.expectedMeterKini !== "") {
    if (meterLama === "" || meterLama === null || Number(meterLama) !== Number(opts.expectedMeterKini)) {
      return {
        success: false,
        status: "error",
        code: "STALE_METER",
        message: "Bacaan meter " + nama + " sudah berubah di server (saat ini " + (meterLama === "" || meterLama === null ? "belum input" : meterLama) + ", diharapkan " + opts.expectedMeterKini + "). Muat ulang data terlebih dahulu."
      };
    }
  }
  
  var customerRow = -1;
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  if (sheetPelanggan) {
    var customerRows = sheetPelanggan.getDataRange().getValues();
    for (var cIdx = 1; cIdx < customerRows.length; cIdx++) {
      if (String(customerRows[cIdx][0]).trim().toUpperCase() === resetTargetUpper) {
        customerRow = cIdx + 1;
        sisaTagihanSaatIni = Math.max(0, Number(customerRows[cIdx][3]) || 0);
        break;
      }
    }
  }
  var meterLaluReset = 0;
  var hasTarifReset = false;
  var tarifReset = 0;
  if (dataInput[row - 1]) {
    meterLaluReset = Number(dataInput[row - 1][2]) || 0;
    var rawTarifReset = dataInput[row - 1][5];
    if (rawTarifReset !== undefined && rawTarifReset !== null && typeof rawTarifReset !== "boolean" && String(rawTarifReset).trim() !== "") {
      var parsedTarifReset = Number(rawTarifReset);
      if (isFinite(parsedTarifReset) && parsedTarifReset >= 0) {
        hasTarifReset = true;
        tarifReset = parsedTarifReset;
      }
    }
  }
  var hasMeterLamaNum = meterLama !== "" && meterLama !== null && isFinite(Number(meterLama));
  var effectiveTarifReset = hasTarifReset ? tarifReset : getTarifDefault();
  var expectedResetTotal = hasMeterLamaNum
    ? Math.round(Math.max(0, Number(meterLama) - meterLaluReset) * effectiveTarifReset + tunggakanLalu)
    : tunggakanLalu;
  var effectiveTotalReset = (totalTagihan <= 0 && expectedResetTotal > 0) ? expectedResetTotal : totalTagihan;
  var sudahDibayar = Math.max(0, effectiveTotalReset - sisaTagihanSaatIni);
  if (sudahDibayar > tunggakanLalu) {
    return {
      success: false,
      status: "error",
      code: "OVERPAYMENT",
      message: "Tidak dapat membatalkan catatan meter " + nama + " karena sudah ada pembayaran Rp " + sudahDibayar +
        " yang melebihi tunggakan awal Rp " + tunggakanLalu + ". Batalkan atau revisi pembayaran terkait terlebih dahulu."
    };
  }
  var tunggakanSetelahBatal = Math.max(0, tunggakanLalu - sudahDibayar);

  // F-03: Snapshot value+formula sebelum mutasi, tunda hapus foto Drive lama, & catat RST-MTR permanen
  var maxResetCols = sheetInput.getMaxColumns();
  var snapResetCols = maxResetCols >= 11 ? 11 : 10;
  var resetInputSnapshot = captureRangeValuesAndFormulasSafe_(sheetInput.getRange(row, 3, 1, snapResetCols - 2));
  var resetCustSnapshot = (customerRow !== -1 && sheetPelanggan)
    ? captureRangeValuesAndFormulasSafe_(sheetPelanggan.getRange(customerRow, 4, 1, 2))
    : null;
  var oldFotoBatal = maxResetCols >= 11 ? String(sheetInput.getRange(row, 11).getValue() || "") : "";
  var resetInputMutated = false;
  var resetCustMutated = false;
  var resetLogAppendedRow = -1;

  try {
    resetInputMutated = true;
    sheetInput.getRange(row, 4).setValue("");
    sheetInput.getRange(row, 6).setFormula("=SETTING!$B$1");
    sheetInput.getRange(row, 8).setFormula("=IFERROR(VLOOKUP(A" + row + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)");
    // Pulihkan formula standar kolom E, G, I bila sebelumnya pernah tertimpa angka statis
    var resetFormulaSpecs = [
      { col: 5, formula: '=IF(D' + row + '=""; ""; MAX(0; D' + row + '-C' + row + '))' },
      { col: 7, formula: '=IF(E' + row + '=""; ""; E' + row + '*F' + row + ')' },
      { col: 9, formula: '=IF(G' + row + '=""; H' + row + '; G' + row + '+H' + row + ')' }
    ];
    for (var rf = 0; rf < resetFormulaSpecs.length; rf++) {
      var rfCell = sheetInput.getRange(row, resetFormulaSpecs[rf].col);
      var rfExisting = rfCell.getFormula ? rfCell.getFormula() : "";
      if (!rfExisting) {
        rfCell.setFormula(resetFormulaSpecs[rf].formula);
      }
    }
    if (maxResetCols >= 11) {
      sheetInput.getRange(row, 11).setValue("");
    }
    if (customerRow !== -1) resetCustMutated = true;
    sinkronkanStatusPelanggan(
      ss,
      idPelanggan,
      tunggakanSetelahBatal > 0 ? "BELUM LUNAS" : "LUNAS",
      tunggakanSetelahBatal,
      { customerRow: customerRow, inputRow: row, meterSudahDiinput: false }
    );
    if (resetLogId && sheetRiwayatReset) {
      ensureRiwayatExtendedHeaders_(sheetRiwayatReset);
      var rstTanggal = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var rstCatatan = "Reset meter: " + (meterLama === "" || meterLama === null ? "kosong" : meterLama) + " -> belum input. Alasan: " + cleanAlasan;
      sheetRiwayatReset.appendRow([
        amanSel_(resetLogId),
        rstTanggal,
        amanSel_(idPelanggan),
        amanSel_(nama),
        0,
        0,
        "REVISI METER",
        amanSel_((opts && opts.petugas) || "Admin"),
        rstTanggal,
        "",
        amanSel_(rstCatatan),
        ""
      ]);
      resetLogAppendedRow = sheetRiwayatReset.getLastRow();
      sheetRiwayatReset.getRange(resetLogAppendedRow, 2).setNumberFormat("@").setValue(rstTanggal);
      sheetRiwayatReset.getRange(resetLogAppendedRow, 9, 1, 2).setNumberFormat("@").setValues([[rstTanggal, ""]]);
    }
    SpreadsheetApp.flush();
  } catch (errResetMeter) {
    var rstRbErrors = [];
    if (resetLogAppendedRow > 1 && sheetRiwayatReset) {
      try {
        sheetRiwayatReset.deleteRow(resetLogAppendedRow);
      } catch (eRbRstLog) {
        rstRbErrors.push("RIWAYAT PEMBAYARAN: " + eRbRstLog);
      }
    }
    if (resetInputMutated) {
      try {
        sheetInput.getRange(row, 3, 1, snapResetCols - 2).setValues(resetInputSnapshot);
      } catch (eRbRstInp) {
        rstRbErrors.push("INPUT METER: " + eRbRstInp);
      }
    }
    if (resetCustMutated && resetCustSnapshot && customerRow !== -1 && sheetPelanggan) {
      try {
        sheetPelanggan.getRange(customerRow, 4, 1, 2).setValues(resetCustSnapshot);
      } catch (eRbRstCust) {
        rstRbErrors.push("DATA PELANGGAN: " + eRbRstCust);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushRbRst) {}
    return {
      success: false,
      status: "error",
      code: "RESET_METER_FAILED",
      rollbackSucceeded: rstRbErrors.length === 0,
      message: rstRbErrors.length === 0
        ? "Pembatalan catatan meter gagal disimpan (" + errResetMeter + "). Seluruh perubahan dan foto lama telah dipulihkan."
        : "Pembatalan catatan meter gagal (" + errResetMeter + ") dan pemulihan sebagian gagal (" + rstRbErrors.join("; ") + "). Segera periksa dengan deteksiDivergensiPembayaran()."
    };
  }

  // Hapus foto lama HANYA setelah seluruh perubahan sheet & penanda permanen berhasil
  var resetPhotoDeleteWarning = "";
  var resetPhotoDeleteError = "";
  var resetPhotoQueueFailed = false;
  if (oldFotoBatal) {
    try {
      var resetPhotoDelRes = hapusFotoMeterDrive_(oldFotoBatal);
      if (!resetPhotoDelRes || resetPhotoDelRes.ok === false) {
        resetPhotoDeleteError = (resetPhotoDelRes && resetPhotoDelRes.error) || "Gagal menghapus foto lama dari Drive.";
        var resetQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          resetQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoBatal, String(idPelanggan).trim(), "resetMeter", resetPhotoDeleteError);
        }
        resetPhotoQueueFailed = !resetQueuedOk;
        resetPhotoDeleteWarning = resetQueuedOk
          ? "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eTrashOldResetFoto) {
      resetPhotoDeleteError = String((eTrashOldResetFoto && eTrashOldResetFoto.message) || eTrashOldResetFoto);
      var resetQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        resetQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoBatal, String(idPelanggan).trim(), "resetMeter", resetPhotoDeleteError);
      }
      resetPhotoQueueFailed = !resetQueuedOkCatch;
      resetPhotoDeleteWarning = resetQueuedOkCatch
        ? "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Catatan meter berhasil direset, tetapi foto lama gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  if (resetCache && resetCacheKey) {
    try {
      resetCache.put(resetCacheKey, JSON.stringify({ id: resetTargetUpper }), 21600);
    } catch (eResetCachePut) {}
  }
  
  var resetAuditMeta = { nama: nama, resetLogId: resetLogId || undefined };
  if (resetPhotoDeleteError) {
    resetAuditMeta.photoDeleteFailed = true;
    resetAuditMeta.photoDeleteError = resetPhotoDeleteError;
    if (resetPhotoQueueFailed) {
      resetAuditMeta.photoQueueFailed = true;
    }
  }
  var resetResponse = {
    success: true,
    message: "Catatan meter " + nama + " berhasil dibatalkan dan direset ke belum input.",
    _audit: {
      entityType: "METER",
      entityId: String(idPelanggan).trim(),
      sebelum: { meterKini: meterLama, totalTagihan: totalTagihan, sisaTagihan: sisaTagihanSaatIni },
      sesudah: { meterKini: null, tunggakan: tunggakanSetelahBatal },
      alasan: cleanAlasan,
      meta: resetAuditMeta
    }
  };
  if (resetPhotoDeleteWarning) {
    resetResponse.photoDeleteWarning = resetPhotoDeleteWarning;
    if (resetPhotoQueueFailed) {
      resetResponse.photoQueueError = true;
    }
  }
  return resetResponse;
}
