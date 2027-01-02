/**
 * AIR Management System — ApiTransactions.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function mapRiwayatRowsToTransactions_(rData) {
  var list = [];
  if (!rData || rData.length < 2) return list;
  for (var k = 1; k < rData.length; k++) {
    if (!rData[k][0]) continue;
    var rSisa = Math.max(0, Number(rData[k][5]) || 0);
    var rMetode = String(rData[k][6]) || "Tunai";
    var rMetodeUpper = rMetode.toUpperCase();
    var isVoid = rMetodeUpper === "DIBATALKAN";
    var rCatatan = String(rData[k][10] || "").trim();
    list.push({
      noTransaksi: String(rData[k][0]),
      tanggal: formatTanggalSheet(rData[k][1]),
      idPelanggan: String(rData[k][2]),
      namaPelanggan: String(rData[k][3]),
      totalTagihan: rMetodeUpper === "PENYESUAIAN"
        ? 0
        : (Number(rData[k][4]) || 0) + rSisa,
      jumlahBayar: Number(rData[k][4]) || 0,
      sisaTunggakan: rSisa,
      statusPembayaran: isVoid ? "DIBATALKAN" : (rSisa <= 0 ? "LUNAS" : "CICILAN"),
      keterangan: rCatatan || "Pembayaran Air",
      metode: rMetode,
      kasir: String(rData[k][7]) || "Admin Kasir",
      isCancelled: isVoid,
      cancelReason: isVoid && rCatatan ? rCatatan : undefined,
      _kasirUsername: String(rData[k][11] || "").trim()
    });
  }
  return list;
}

function stripInternalTxFields_(list) {
  return (list || []).map(function(tx) {
    var copy = {};
    var keys = Object.keys(tx || {});
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== "_kasirUsername") {
        copy[keys[i]] = tx[keys[i]];
      }
    }
    return copy;
  });
}

function ambilTransaksiPerBulan(periodeFilter, session) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingRes = ambilSettings();
  var isNonAdmin = isPetugasSession_(session) || isPencatatSession_(session);
  var targetPeriode = isNonAdmin
    ? settingRes.settings.periodeAktif
    : (periodeFilter ? formatPeriodeSheet(periodeFilter) : settingRes.settings.periodeAktif);
  var targetKey = periodToMonthKeySheet(targetPeriode);

  if (isPencatatSession_(session)) {
    return {
      status: "success",
      periode: targetPeriode,
      monthKey: targetKey,
      count: 0,
      transactions: []
    };
  }

  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var allTransactions = sheetRiwayat
    ? mapRiwayatRowsToTransactions_(sheetRiwayat.getDataRange().getValues())
    : [];

  var filtered = targetKey
    ? allTransactions.filter(function(t) { return getTxMonthKeySheet(t.tanggal, t.noTransaksi) === targetKey; })
    : allTransactions;

  if (isNonAdmin) {
    return {
      status: "success",
      periode: targetPeriode,
      monthKey: targetKey,
      count: filtered.length,
      transactions: stripInternalTxFields_(filtered)
    };
  }

  var totalKasMasuk = filtered.reduce(function(sum, t) {
    var method = String(t.metode || "").toUpperCase();
    return sum + (t.isCancelled || method === "REVISI METER" || method === "REVISI PEMBAYARAN"
      ? 0
      : (Number(t.jumlahBayar) || 0));
  }, 0);

  return {
    status: "success",
    periode: targetPeriode,
    monthKey: targetKey,
    count: filtered.length,
    totalKasMasuk: totalKasMasuk,
    transactions: stripInternalTxFields_(filtered)
  };
}
