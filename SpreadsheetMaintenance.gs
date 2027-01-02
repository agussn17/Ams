/**
 * AIR Management System — SpreadsheetMaintenance.gs
 * Pemisahan modul struktural; isi fungsi dipindahkan tanpa perubahan logika.
 * File Apps Script berbagi global namespace, sehingga tidak memerlukan import.
 */

function pulihkanFormulaTunggakanLalu(sheetInput) {
  var last = sheetInput.getLastRow();
  if (last < 2) return;
  var formulas = [];
  for (var r = 2; r <= last; r++) {
    formulas.push([
      "=IFERROR(VLOOKUP(A" + r + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)"
    ]);
  }
  sheetInput.getRange(2, 8, formulas.length, 1).setFormulas(formulas);
}

function pulihkanFormulaTarif_(sheetInput) {
  var last = sheetInput.getLastRow();
  if (last < 2) return;
  var formulas = [];
  for (var r = 2; r <= last; r++) {
    formulas.push(["=SETTING!$B$1"]);
  }
  sheetInput.getRange(2, 6, formulas.length, 1).setFormulas(formulas);
}

function columnIndexToLetter_(col) {
  var letter = "";
  var n = col;
  while (n > 0) {
    var rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function clearStaticCellsKeepFormulas_(sheet, startRow, numRows, numCols) {
  if (!sheet || numRows <= 0 || numCols <= 0) return 0;
  var range = sheet.getRange(startRow, 1, numRows, numCols);
  var formulas = range.getFormulas();
  var values = range.getValues();
  var clearedCount = 0;
  var a1Batch = [];

  for (var r = 0; r < numRows; r++) {
    for (var c = 0; c < numCols; c++) {
      var hasFormula = formulas[r][c] !== "" && formulas[r][c] !== null;
      var hasValue = values[r][c] !== "" && values[r][c] !== null;
      if (!hasFormula && hasValue) {
        a1Batch.push(columnIndexToLetter_(c + 1) + (startRow + r));
        clearedCount++;
        if (a1Batch.length >= 200) {
          sheet.getRangeList(a1Batch).clearContent();
          a1Batch = [];
        }
      }
    }
  }
  if (a1Batch.length > 0) {
    sheet.getRangeList(a1Batch).clearContent();
  }
  return clearedCount;
}

function resetSemuaDataOperasional_(ss, options) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var includeArchives = Boolean(options && options.includeArchives === true);
  var tabularSheets = [
    "DATA PELANGGAN",
    "INPUT METER",
    "PEMBAYARAN",
    "RIWAYAT PEMBAYARAN",
    "PENGAJUAN_REVISI"
  ];
  var beforeCounts = {};
  var clearedSheets = [];

  for (var i = 0; i < tabularSheets.length; i++) {
    var name = tabularSheets[i];
    var sheet = targetSs.getSheetByName(name);
    if (!sheet) continue;
    var lastRow = sheet.getLastRow();
    var lastCol = Math.max(1, sheet.getLastColumn());
    beforeCounts[name] = lastRow >= 2 ? lastRow - 1 : 0;
    if (lastRow >= 2) {
      if (name === "INPUT METER" && options && options.deletePhotos === true && sheet.getMaxColumns() >= 11 && lastCol >= 11) {
        var photoColVals = sheet.getRange(2, 11, lastRow - 1, 1).getValues();
        for (var pIdx = 0; pIdx < photoColVals.length; pIdx++) {
          if (photoColVals[pIdx][0]) {
            hapusFotoMeterDrive_(photoColVals[pIdx][0]);
          }
        }
      }
      // clearContent() menjaga header baris 1, formatting angka/warna, dan struktur sheet.
      sheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    }
    clearedSheets.push(name);
  }

  // Sheet LAPORAN: lindungi judul (A1), formula periode (A2), header (A4:G4),
  // serta formula utama (A5:G504) yang mereferensikan INPUT METER.
  var sheetLaporan = targetSs.getSheetByName("LAPORAN");
  if (sheetLaporan) {
    var lapLastRow = sheetLaporan.getLastRow();
    var lapLastCol = Math.max(1, sheetLaporan.getLastColumn());
    var isStandardLaporan =
      lapLastRow >= 4 &&
      String(sheetLaporan.getRange("A4").getValue() || "").trim().toUpperCase() === "ID";
    var lapStartRow = isStandardLaporan ? 5 : 2;
    var clearedStaticCells = 0;
    if (lapLastRow >= lapStartRow) {
      clearedStaticCells = clearStaticCellsKeepFormulas_(
        sheetLaporan,
        lapStartRow,
        lapLastRow - lapStartRow + 1,
        lapLastCol
      );
    }
    beforeCounts["LAPORAN_STATIC_CELLS"] = clearedStaticCells;
    clearedSheets.push("LAPORAN");
  }

  var deletedArchiveCount = 0;
  if (includeArchives) {
    var archivePrefixes = ["ARSIP METER ", "ARSIP PELANGGAN ", "ARSIP TRANSAKSI "];
    var allSheetsReset = targetSs.getSheets();
    for (var sIdx = allSheetsReset.length - 1; sIdx >= 0; sIdx--) {
      var sh = allSheetsReset[sIdx];
      var shName = sh.getName();
      var isArchiveSheet = false;
      for (var ap = 0; ap < archivePrefixes.length; ap++) {
        if (shName.indexOf(archivePrefixes[ap]) === 0) {
          isArchiveSheet = true;
          break;
        }
      }
      if (!isArchiveSheet) continue;
      if (shName.indexOf("ARSIP METER ") === 0 && sh.getLastRow() >= 2 && sh.getMaxColumns() >= 11 && sh.getLastColumn() >= 11) {
        var arsipPhotoVals = sh.getRange(2, 11, sh.getLastRow() - 1, 1).getValues();
        for (var apIdx = 0; apIdx < arsipPhotoVals.length; apIdx++) {
          if (arsipPhotoVals[apIdx][0] && typeof hapusFotoMeterDrive_ === "function") {
            hapusFotoMeterDrive_(arsipPhotoVals[apIdx][0]);
          }
        }
      }
      if (targetSs.getSheets().length > 1) {
        targetSs.deleteSheet(sh);
        clearedSheets.push(shName);
        deletedArchiveCount++;
      }
    }
    try {
      var propsReset = PropertiesService.getScriptProperties();
      var allPropsReset = propsReset ? propsReset.getProperties() : {};
      var propKeysReset = Object.keys(allPropsReset);
      for (var pk = 0; pk < propKeysReset.length; pk++) {
        if (propKeysReset[pk].indexOf("AIR_ARCHIVE_OK_") === 0) {
          propsReset.deleteProperty(propKeysReset[pk]);
        }
      }
    } catch (errResetArchiveProps) {}
  }
  beforeCounts["ARSIP_SHEETS"] = deletedArchiveCount;

  SpreadsheetApp.flush();
  return {
    clearedSheets: clearedSheets,
    beforeCounts: beforeCounts
  };
}
