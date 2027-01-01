/**
 * AIR Management System — SpreadsheetDialogs.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function dialogInputMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("📟 Input Meter Air", "Masukkan ID Pelanggan (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resMeter = ui.prompt("📟 Input Meter Air", "Masukkan Angka Meter Kini untuk " + id + ":", ui.ButtonSet.OK_CANCEL);
  if (resMeter.getSelectedButton() !== ui.Button.OK) return;
  var mKini = Number(resMeter.getResponseText().trim());

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = catatMeterPelanggan(id, mKini, "Admin Sheet", "", false);
    if (r && r.code === "LONJAKAN") {
      var confirmSpike = ui.alert("⚠️ Konfirmasi Lonjakan Pemakaian", r.message + "\n\nTetap simpan angka meter ini?", ui.ButtonSet.YES_NO);
      if (confirmSpike !== ui.Button.YES) return;
      r = catatMeterPelanggan(id, mKini, "Admin Sheet", "", true);
    }
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message || "Gagal menyimpan catatan meter.", ui.ButtonSet.OK);
      return;
    }
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "saveMeter",
        entityType: r._audit ? r._audit.entityType : "METER",
        entityId: id,
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: "",
        meta: { source: "sheet-menu" }
      });
    }
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Sukses!", r.pesan, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRevisiMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("✏️ Revisi Catatan Meter", "Masukkan ID Pelanggan yang ingin direvisi (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resMeter = ui.prompt("✏️ Revisi Catatan Meter", "Masukkan Angka Meter Baru yang benar untuk " + id + ":", ui.ButtonSet.OK_CANCEL);
  if (resMeter.getSelectedButton() !== ui.Button.OK) return;
  var mBaru = Number(resMeter.getResponseText().trim());
  
  var resAlasan = ui.prompt("✏️ Alasan Revisi", "Masukkan alasan perubahan (minimal 5 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    // CONC-002: gunakan actionId stabil untuk retry revisi meter identik melalui menu Spreadsheet.
    var userPropsRev = PropertiesService.getUserProperties();
    var revPendingKey = "AIR_MENU_PENDING_REV_V1";
    var revActionId = "";
    try {
      var rawPendingRev = userPropsRev ? userPropsRev.getProperty(revPendingKey) : "";
      if (rawPendingRev) {
        var parsedRev = JSON.parse(rawPendingRev);
        if (parsedRev && parsedRev.id === id && Number(parsedRev.mBaru) === mBaru && parsedRev.alasan === alasan && parsedRev.actionId) {
          revActionId = String(parsedRev.actionId);
        }
      }
    } catch (eReadPendRev) {}
    if (!revActionId) {
      revActionId = "MENU-REV-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
      try {
        if (userPropsRev) userPropsRev.setProperty(revPendingKey, JSON.stringify({ id: id, mBaru: mBaru, alasan: alasan, actionId: revActionId }));
      } catch (eWritePendRev) {}
    }

    var r = revisiMeterPelanggan(id, mBaru, alasan, "Admin Sheet", undefined, revActionId, undefined, false);
    if (r && r.code === "LONJAKAN") {
      var confirmRevSpike = ui.alert("⚠️ Konfirmasi Lonjakan Pemakaian", r.message + "\n\nTetap simpan revisi meter ini?", ui.ButtonSet.YES_NO);
      if (confirmRevSpike !== ui.Button.YES) {
        try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevCancel) {}
        return;
      }
      r = revisiMeterPelanggan(id, mBaru, alasan, "Admin Sheet", undefined, revActionId, undefined, true);
    }
    if (r && r.success === false) {
      if (r.retryable !== true) {
        try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevErr) {}
      }
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    try { if (userPropsRev) userPropsRev.deleteProperty(revPendingKey); } catch (eClrRevOk) {}
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "reviseMeter",
      entityType: r._audit ? r._audit.entityType : "METER",
      entityId: id,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Berhasil!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogBatalCatatMeter() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("↩️ Batalkan Catatan Meter", "Masukkan ID Pelanggan yang catatannya ingin dibatalkan:", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();

  var resAlasan = ui.prompt("↩️ Alasan Pembatalan", "Masukkan alasan pembatalan catatan meter (minimal 5 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = batalCatatMeter(id, alasan);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "resetMeter",
      entityType: "METER",
      entityId: id,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Berhasil!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogPembayaran() {
  var ui = SpreadsheetApp.getUi();
  var resId = ui.prompt("💳 Pembayaran Kas Air", "Masukkan ID Pelanggan (contoh: A001):", ui.ButtonSet.OK_CANCEL);
  if (resId.getSelectedButton() !== ui.Button.OK) return;
  var id = resId.getResponseText().trim().toUpperCase();
  
  var resBayar = ui.prompt("💳 Pembayaran Kas Air", "Masukkan Jumlah Pembayaran (Rp):", ui.ButtonSet.OK_CANCEL);
  if (resBayar.getSelectedButton() !== ui.Button.OK) return;
  var bayar = Number(resBayar.getResponseText().trim().replace(/[^0-9]/g, ""));

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    // CONC-001: gunakan noTransaksi stabil agar retry menu pembayaran identik dikenali idempoten oleh server.
    var userPropsPay = PropertiesService.getUserProperties();
    var payPendingKey = "AIR_MENU_PENDING_PAY_V1";
    var menuNoTransaksi = "";
    try {
      var rawPendingPay = userPropsPay ? userPropsPay.getProperty(payPendingKey) : "";
      if (rawPendingPay) {
        var parsedPay = JSON.parse(rawPendingPay);
        if (parsedPay && parsedPay.id === id && Number(parsedPay.bayar) === bayar && parsedPay.noTransaksi) {
          menuNoTransaksi = String(parsedPay.noTransaksi);
        }
      }
    } catch (eReadPendPay) {}
    if (!menuNoTransaksi) {
      menuNoTransaksi = "TRX-MENU-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
      try {
        if (userPropsPay) userPropsPay.setProperty(payPendingKey, JSON.stringify({ id: id, bayar: bayar, noTransaksi: menuNoTransaksi }));
      } catch (eWritePendPay) {}
    }

    var r = prosesPembayaran(id, bayar, "Tunai", "Admin Kasir", "Pembayaran via menu", menuNoTransaksi, "", false, "sheet-owner");
    if (r && r.success === false) {
      if (r.retryable !== true) {
        try { if (userPropsPay) userPropsPay.deleteProperty(payPendingKey); } catch (eClrPayErr) {}
      }
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    try { if (userPropsPay) userPropsPay.deleteProperty(payPendingKey); } catch (eClrPayOk) {}
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "processPayment",
        entityType: r._audit ? r._audit.entityType : "PAYMENT",
        entityId: r.noTransaksi || id,
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: "",
        meta: { source: "sheet-menu" }
      });
    }
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Pembayaran Berhasil!", "Pelanggan: " + r.nama + "\nJumlah: Rp " + Number(r.jumlahBayar || 0).toLocaleString("id-ID") + "\nSisa Tunggakan: Rp " + Number(r.sisaTunggakan || 0).toLocaleString("id-ID") + "\nStatus: " + r.statusPembayaran, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRevisiPembayaran() {
  var ui = SpreadsheetApp.getUi();
  var resTx = ui.prompt("📝 Batalkan Transaksi Pembayaran", "Masukkan No Transaksi yang akan dibatalkan (contoh: TRX-20260101-000001):", ui.ButtonSet.OK_CANCEL);
  if (resTx.getSelectedButton() !== ui.Button.OK) return;
  var noTx = resTx.getResponseText().trim();
  
  var resAlasan = ui.prompt("📝 Alasan Pembatalan", "Masukkan alasan pembatalan (minimal 5 karakter; minimal 15 karakter untuk periode tertutup):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var r = batalkanPembayaran(noTx, alasan, "Admin Sheet", false);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "cancelPayment",
      entityType: "PAYMENT",
      entityId: noTx,
      sebelum: r._audit ? r._audit.sebelum : "",
      sesudah: r._audit ? r._audit.sesudah : "",
      alasan: alasan,
      meta: { source: "sheet-menu" }
    });
    if (typeof clearAllDataCache_ === "function") {
      try { clearAllDataCache_(); } catch (errCache) {}
    }
    if (typeof naikkanDataVersion_ === "function") {
      try { naikkanDataVersion_(); } catch (errVer) {}
    }
    ui.alert("✅ Sukses!", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function dialogRekonsiliasiKas() {
  var ui = SpreadsheetApp.getUi();
  var resKas = ui.prompt("⚖️ Rekonsiliasi Kas Aktual", "Masukkan total kas aktual (Tunai + Transfer, contoh: 1754000):", ui.ButtonSet.OK_CANCEL);
  if (resKas.getSelectedButton() !== ui.Button.OK) return;
  var rawKas = String(resKas.getResponseText() || "").trim();
  if (!/^\d+$/.test(rawKas)) {
    ui.alert("❌ Nominal Tidak Valid", "Masukkan bilangan bulat nol atau lebih tanpa desimal atau tanda minus.", ui.ButtonSet.OK);
    return;
  }
  var target = Number(rawKas);

  var resKat = ui.prompt("⚖️ Kategori Rekonsiliasi", "Masukkan kategori (contoh: Selisih Kembalian / Biaya Operasional / Salah Hitung / Lainnya):", ui.ButtonSet.OK_CANCEL);
  if (resKat.getSelectedButton() !== ui.Button.OK) return;
  var kategori = resKat.getResponseText().trim();

  var resAlasan = ui.prompt("⚖️ Alasan Rekonsiliasi", "Jelaskan alasan penyesuaian kas (minimal 10 karakter):", ui.ButtonSet.OK_CANCEL);
  if (resAlasan.getSelectedButton() !== ui.Button.OK) return;
  var alasan = resAlasan.getResponseText().trim();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("⏳ Server Sibuk", "Proses lain sedang berlangsung. Coba lagi sesaat.", ui.ButtonSet.OK);
    return;
  }
  try {
    var ssRek = SpreadsheetApp.getActiveSpreadsheet();
    var sheetRiwayatRek = ssRek.getSheetByName("RIWAYAT PEMBAYARAN");
    var sheetSettingRek = ssRek.getSheetByName("SETTING");
    var activePeriodRek = sheetSettingRek ? formatPeriodeCode(sheetSettingRek.getRange("B3").getValue()) : "";
    var activeMonthKeyRek = periodToMonthKeySheet(activePeriodRek);
    var serverMonthKeyRek = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss").slice(0, 7);
    var sumMonthKeyRek = activeMonthKeyRek || serverMonthKeyRek;
    var snapshotTotalKas = 0;
    if (sheetRiwayatRek && sheetRiwayatRek.getLastRow() >= 2) {
      var rekRows = sheetRiwayatRek.getDataRange().getValues();
      for (var rk = 1; rk < rekRows.length; rk++) {
        var rkMethod = String(rekRows[rk][6] || "").trim().toUpperCase();
        var rkMonthKey = getTxMonthKeySheet(rekRows[rk][1], rekRows[rk][0]);
        if (rkMethod !== "DIBATALKAN" && rkMethod !== "REVISI METER" && rkMethod !== "REVISI PEMBAYARAN" &&
            (!sumMonthKeyRek || rkMonthKey === sumMonthKeyRek)) {
          snapshotTotalKas += Number(rekRows[rk][4]) || 0;
        }
      }
    }
    var rawBatasRek = sheetSettingRek ? sheetSettingRek.getRange("B9").getValue() : "";
    var parsedBatasRek = (rawBatasRek === "" || rawBatasRek === null || rawBatasRek === undefined) ? NaN : Number(rawBatasRek);
    var batasSelisihRek = (isFinite(parsedBatasRek) && parsedBatasRek >= 0) ? Math.round(parsedBatasRek) : 50000;
    var selisihPreview = target - snapshotTotalKas;
    var konfirmasiSelisihBesar = false;
    if (Math.abs(selisihPreview) > batasSelisihRek) {
      if (alasan.length < 15) {
        ui.alert(
          "⚠️ Selisih Melebihi Batas",
          "Selisih kas (Rp " + selisihPreview + ") melebihi batas toleransi Rp " + batasSelisihRek +
          ". Ulangi dengan alasan minimal 15 karakter.",
          ui.ButtonSet.OK
        );
        return;
      }
      var confirmLarge = ui.alert(
        "⚠️ Konfirmasi Selisih Besar",
        "Total kas tercatat: Rp " + snapshotTotalKas +
        "\nKas aktual: Rp " + target +
        "\nSelisih: Rp " + selisihPreview + " (melebihi batas Rp " + batasSelisihRek + ")" +
        "\n\nLanjutkan pencatatan rekonsiliasi?",
        ui.ButtonSet.YES_NO
      );
      if (confirmLarge !== ui.Button.YES) return;
      konfirmasiSelisihBesar = true;
    }
    var rekIdDialog = "REKONSILIASI-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8);
    var r = rekonsiliasiKas(target, alasan, "Admin Kasir", rekIdDialog, kategori, "sheet-owner", konfirmasiSelisihBesar, snapshotTotalKas);
    if (r && r.success === false) {
      ui.alert("❌ Gagal", r.message, ui.ButtonSet.OK);
      return;
    }
    if (!r.alreadyProcessed) {
      tulisAudit_({
        username: "sheet-owner",
        role: "admin",
        aksi: "reconcileCash",
        entityType: "RECONCILIATION",
        entityId: r.noTransaksi || "",
        sebelum: r._audit ? r._audit.sebelum : "",
        sesudah: r._audit ? r._audit.sesudah : "",
        alasan: alasan,
        meta: { source: "sheet-menu", kategori: kategori }
      });
      if (typeof clearAllDataCache_ === "function") {
        try { clearAllDataCache_(); } catch (errCache) {}
      }
      if (typeof naikkanDataVersion_ === "function") {
        try { naikkanDataVersion_(); } catch (errVer) {}
      }
    }
    ui.alert("✅ Rekonsiliasi Selesai", r.message, ui.ButtonSet.OK);
  } catch(e) {
    ui.alert("❌ Gagal", e.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}
