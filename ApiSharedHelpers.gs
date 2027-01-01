/**
 * AIR Management System — ApiSharedHelpers.gs
 * Helper validasi permintaan dan sanitasi nilai spreadsheet yang digunakan lintas modul.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

function parseStrictNumberInput_(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean" || typeof raw === "object") {
    return NaN;
  }
  var str = String(raw).trim();
  if (!str) return NaN;
  var num = Number(str);
  return isFinite(num) ? num : NaN;
}

function cekPeriodeSesuaiServer(periodeKlien) {
  if (!periodeKlien || !String(periodeKlien).trim()) {
    return {
      success: false,
      status: "error",
      periodeMismatch: true,
      message: "Parameter periode wajib diisi. Tarik data terbaru lalu catat ulang."
    };
  }
  var sheetSetting = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("SETTING");
  if (!sheetSetting) return null;
  var aktif = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
  var dariKlien = formatPeriodeSheet(periodeKlien);
  if (aktif === dariKlien) return null;
  return {
    success: false,
    status: "error",
    periodeMismatch: true,
    message: "Periode perangkat (" + dariKlien + ") berbeda dengan server (" + aktif + "). Tarik data lalu catat ulang."
  };
}

function safeCell_(val) {
  if (typeof amanSel_ === "function") return amanSel_(val);
  if (val === null || val === undefined) return "";
  var s = String(val);
  return /^[\t\r\n ]*[=+\-@]/.test(s) ? "'" + s : s;
}
