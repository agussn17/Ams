/**
 * AIR Management System — ApiAuditLogs.gs
 * Endpoint pembacaan log audit melalui API.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

function ambilAuditLogsApi_(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("AUDIT_LOG");
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      success: true,
      status: "success",
      logs: [],
      totalCount: 0,
      offset: 0,
      hasMore: false,
      availableActions: []
    };
  }

  var lastRow = sheet.getLastRow();
  var colCount = Math.min(11, sheet.getMaxColumns());

  var cleanCell = function(val) {
    return String(val || "").replace(/^'/, "");
  };

  var filterAksi = String((data && data.aksi) || "").trim().toLowerCase();
  var filterEntityType = String((data && data.entityType) || "").trim().toLowerCase();
  var search = String((data && data.search) || "").trim().toLowerCase();
  var limit = Math.min(500, Math.max(20, Number(data && data.limit) || 250));
  var offset = Math.max(0, Math.floor(Number(data && data.offset) || 0));

  var actionSet = {};
  var matchedCount = 0;
  var pageLogs = [];
  var CHUNK_ROWS = 500;

  // AUDIT-PERF-001: baca secara bertahap dari baris terbaru untuk menekan puncak memori tanpa mengubah kontrak paginasi.
  for (var endRow = lastRow; endRow >= 2; endRow -= CHUNK_ROWS) {
    var startRow = Math.max(2, endRow - CHUNK_ROWS + 1);
    var numRows = endRow - startRow + 1;
    var rows = sheet.getRange(startRow, 1, numRows, colCount).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      var row = rows[i];
      var timestamp = formatTanggalSheet(row[0]);
      var requestId = cleanCell(row[1]);
      var username = cleanCell(row[2]);
      var role = cleanCell(row[3]);
      var aksi = cleanCell(row[4]);
      var entityType = cleanCell(row[5]);
      var entityId = cleanCell(row[6]);
      var sebelum = cleanCell(row[7]);
      var sesudah = cleanCell(row[8]);
      var alasan = cleanCell(row[9]);
      var meta = cleanCell(row[10]);

      if (!timestamp && !requestId && !username && !aksi) continue;

      if (aksi) {
        actionSet[aksi] = true;
      }

      if (filterAksi && filterAksi !== "all" && aksi.toLowerCase() !== filterAksi) {
        continue;
      }
      if (filterEntityType && filterEntityType !== "all" && entityType.toLowerCase() !== filterEntityType) {
        continue;
      }
      if (search) {
        var haystack = (
          timestamp + " " +
          requestId + " " +
          username + " " +
          aksi + " " +
          entityType + " " +
          entityId + " " +
          alasan + " " +
          sebelum + " " +
          sesudah + " " +
          meta
        ).toLowerCase();
        if (haystack.indexOf(search) === -1) {
          continue;
        }
      }

      if (matchedCount >= offset && pageLogs.length < limit) {
        pageLogs.push({
          timestamp: timestamp,
          requestId: requestId,
          username: username,
          role: role,
          aksi: aksi,
          entityType: entityType,
          entityId: entityId,
          sebelum: sebelum,
          sesudah: sesudah,
          alasan: alasan,
          meta: meta
        });
      }
      matchedCount++;
    }
  }

  var availableActions = Object.keys(actionSet).sort();

  return {
    success: true,
    status: "success",
    logs: pageLogs,
    totalCount: matchedCount,
    offset: offset,
    hasMore: offset + pageLogs.length < matchedCount,
    availableActions: availableActions
  };
}
