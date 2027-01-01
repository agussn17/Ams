/**
 * AIR Management System - File: ApiRouting.gs
 * Entry points REST Web App (doGet/doPost).
 *
 * File .gs dalam project Apps Script berbagi global namespace;
 * fungsi layanan dan konstanta tetap tersedia dari file backend lain.
 */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "";

  try {
    var result = {};
    if (action === "ping") {
      result = { status: "success", apiVersion: API_VERSION, message: "AIR Management System API aktif." };
    } else if (
      action === "getUsers" ||
      action === "getAllData" ||
      action === "getArchivedReports" ||
      action === "getTransactions" ||
      action === "getCustomers" ||
      action === "getSettings" ||
      action === "getPhoto" ||
      action === "getAuditLogs" ||
      action === "getVersion"
    ) {
      result = {
        status: "error",
        message: "Akses GET dengan token URL tidak diizinkan. Gunakan metode POST."
      };
    } else {
      result = {
        status: "error",
        message: action ? ("Action tidak dikenal: " + action) : "Gunakan action=ping untuk cek status atau POST untuk autentikasi."
      };
    }

    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    console.error(err);
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Terjadi kesalahan internal pada server."
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

var MAX_POST_BODY_BYTES = 8 * 1024 * 1024;
var MAX_SYNC_CUSTOMERS = 5000;
var MAX_SYNC_METERS = 5000;
var MAX_SYNC_TX = 10000;

function doPost(e) {
  var contents = (e && e.postData && typeof e.postData.contents === "string") ? e.postData.contents : "{}";
  var bodyByteLen = typeof utf8ByteLength_ === "function" ? utf8ByteLength_(contents) : contents.length;
  if (bodyByteLen > MAX_POST_BODY_BYTES) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      code: "PAYLOAD_TOO_LARGE",
      retryable: false,
      message: "Ukuran permintaan melebihi batas maksimal server (" + MAX_POST_BODY_BYTES + " byte UTF-8)."
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var data;
  try {
    data = JSON.parse(contents);
  } catch (parseErr) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      code: "INVALID_JSON",
      retryable: false,
      message: "Format JSON tidak valid."
    })).setMimeType(ContentService.MimeType.JSON);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      code: "INVALID_REQUEST_BODY",
      retryable: false,
      message: "Isi permintaan harus berupa objek JSON."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var action = data.action;
  var hasRawToken = typeof data.token === "string" && data.token.trim() !== "";
  var hasRawSessionToken = typeof data.sessionToken === "string" && data.sessionToken.trim() !== "";
  if (hasRawToken && hasRawSessionToken && data.token.trim() !== data.sessionToken.trim()) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      code: "TOKEN_MISMATCH",
      retryable: false,
      message: "Field token dan sessionToken tidak cocok."
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var token = hasRawToken ? data.token.trim() : (hasRawSessionToken ? data.sessionToken.trim() : "");

  // Layani login DI LUAR LockService utama dengan rate-limit global & per-user
  if (action === "login") {
    var globalLoginStatus = cekRateLimitGlobalLogin_();
    if (globalLoginStatus.transient) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        retryable: true,
        code: "RATE_LIMIT_UNAVAILABLE",
        retryAfterSeconds: globalLoginStatus.waitSeconds || 10,
        message: "Layanan keamanan login sedang terganggu. Silakan coba lagi sesaat."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    if (globalLoginStatus.limited) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        rateLimited: true,
        retryable: true,
        retryAfterSeconds: globalLoginStatus.waitSeconds,
        message: "Server sedang menerima terlalu banyak percobaan login. Coba lagi dalam " + formatLockoutWait_(globalLoginStatus.waitSeconds) + "."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    var preLockStatus = isLoginRateLimited_(data && data.username);
    if (preLockStatus.transient) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        retryable: true,
        code: "RATE_LIMIT_UNAVAILABLE",
        retryAfterSeconds: preLockStatus.waitSeconds || 10,
        message: "Layanan keamanan login sedang terganggu. Silakan coba lagi sesaat."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    if (preLockStatus.limited) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: preLockStatus.waitSeconds,
        message: "Terlalu banyak percobaan login gagal. Coba lagi dalam " + formatLockoutWait_(preLockStatus.waitSeconds) + "."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    var loginRes = loginUserApi(data.username, data.password);
    return ContentService.createTextOutput(JSON.stringify(loginRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Logout dengan format token tidak valid langsung sukses tanpa antre LockService
  if (action === "logout" && !isValidSessionTokenFormat_(token)) {
    return ContentService.createTextOutput(JSON.stringify({
      success: true,
      status: "success",
      message: "Logout berhasil."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  // Tolak request tanpa token UUID / sesi valid SEBELUM antre LockService
  if (action !== "logout") {
    var preSessionLookup = lookupSessionByToken_(token);
    if (preSessionLookup.transient) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        retryable: true,
        message: "Layanan sesi sedang sibuk. Coba lagi sesaat."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    if (!preSessionLookup.session) {
      return ContentService.createTextOutput(JSON.stringify({
        success: false,
        status: "error",
        authRequired: true,
        message: "Sesi login tidak valid atau telah berakhir. Silakan login kembali."
      })).setMimeType(ContentService.MimeType.JSON);
    }
  }

  // Layani getVersion terautentikasi SEBELUM LockService agar polling ringan tidak menghambat aksi tulis
  if (action === "getVersion") {
    var authVerFast = requireAuth(token, null, true, preSessionLookup);
    var verRes = authVerFast.ok
      ? { success: true, status: "success", dataVersion: getDataVersion_(), apiVersion: API_VERSION }
      : authVerFast.response;
    return ContentService.createTextOutput(JSON.stringify(verRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Layani getPhoto terautentikasi SEBELUM LockService agar pembacaan foto tidak menghambat aksi tulis
  if (action === "getPhoto") {
    var authPhoto = requireAuth(token, null, true, preSessionLookup);
    var photoRes = authPhoto.ok
      ? ambilFotoMeterApi_(data.fileId || data.ref || data.id, authPhoto.session)
      : authPhoto.response;
    return ContentService.createTextOutput(JSON.stringify(photoRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Layani getAuditLogs khusus Admin terautentikasi SEBELUM LockService agar pembacaan audit tidak menghambat aksi tulis
  if (action === "getAuditLogs") {
    var authAudit = requireAuth(token, "admin", true, preSessionLookup);
    var auditRes = authAudit.ok
      ? ambilAuditLogsApi_(data)
      : authAudit.response;
    return ContentService.createTextOutput(JSON.stringify(auditRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Layani getAllData terautentikasi SEBELUM LockService agar pembacaan data tidak menahan aksi tulis
  if (action === "getAllData") {
    var authAllFast = requireAuth(token, null, true, preSessionLookup);
    var allDataRes = authAllFast.ok
      ? ambilSemuaData(data.periode || "", authAllFast.session, data.includeAllHistory === true)
      : authAllFast.response;
    return ContentService.createTextOutput(JSON.stringify(allDataRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Layani endpoint baca-saja terautentikasi (getUsers, getArchivedReports, getTransactions) SEBELUM LockService
  if (action === "getUsers") {
    var authUsersFast = requireAuth(token, "admin", true, preSessionLookup);
    var usersRes = authUsersFast.ok ? ambilDaftarUsers() : authUsersFast.response;
    return ContentService.createTextOutput(JSON.stringify(usersRes))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "getArchivedReports") {
    var authArchFast = requireAuth(token, "admin", true, preSessionLookup);
    var archRes = authArchFast.ok ? ambilArchivedReportsApi_() : authArchFast.response;
    return ContentService.createTextOutput(JSON.stringify(archRes))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "getTransactions") {
    var authTxFast = requireAuth(token, null, true, preSessionLookup);
    var txRes = authTxFast.ok
      ? ambilTransaksiPerBulan(data.periode || "", authTxFast.session)
      : authTxFast.response;
    return ContentService.createTextOutput(JSON.stringify(txRes))
      .setMimeType(ContentService.MimeType.JSON);
  }

  var lock = LockService.getScriptLock();
  var lockHeld = false;
  try {
    lock.waitLock(25000);
    lockHeld = true;
  } catch (lockErr) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      retryable: true,
      message: "Server sedang sibuk. Coba lagi sesaat."
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    var res = {};
    var activeSession = null;
    var requestId = Utilities.getUuid();
    var mutationStarted = false;

    var writeActions = [
      "addCustomer",
      "updateCustomer",
      "deleteCustomer",
      "saveMeter",
      "reviseMeter",
      "resetMeter",
      "processPayment",
      "revisePayment",
      "cancelPayment",
      "reconcileCash",
      "updateSettings",
      "rolloverPeriod",
      "syncAllData",
      "syncDatabase",
      "resetAllData",
      "submitRevisionRequest",
      "approveRevisionRequest",
      "rejectRevisionRequest"
    ];
    var mutationSeqToken = -1;
    if (writeActions.indexOf(action) !== -1) {
      mutationSeqToken = beginDataMutation_();
      if (mutationSeqToken < 0) {
        return ContentService.createTextOutput(JSON.stringify({
          success: false,
          status: "error",
          retryable: true,
          code: "SNAPSHOT_LOCK_UNAVAILABLE",
          message: "Gagal menandai awal mutasi data di server. Operasi dibatalkan demi konsistensi snapshot. Silakan coba lagi."
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (action === "logout") {
      var logoutSession = getSessionByToken(token);
      activeSession = logoutSession;
      var logoutRevokeRes = { ok: true, errors: [] };
      try {
        if (logoutSession && logoutSession.username) {
          setUserOffline(logoutSession.username);
          clearUserActivityCache_(logoutSession.username);
        }
      } finally {
        logoutRevokeRes = revokeSessionToken(token);
      }
      var hasPropsRevokeErr = logoutRevokeRes && Array.isArray(logoutRevokeRes.errors) &&
        logoutRevokeRes.errors.indexOf("props-delete") !== -1;
      if (hasPropsRevokeErr) {
        res = {
          success: false,
          status: "error",
          retryable: true,
          code: "LOGOUT_REVOCATION_FAILED",
          revocationErrors: logoutRevokeRes.errors,
          message: "Logout gagal memastikan pencabutan sesi di server. Silakan coba lagi."
        };
      } else if (logoutRevokeRes && !logoutRevokeRes.ok) {
        res = {
          success: true,
          status: "success",
          cacheWarning: true,
          revocationErrors: logoutRevokeRes.errors,
          message: "Logout berhasil; pembersihan cache sesi tertunda."
        };
      } else {
        res = { success: true, status: "success", message: "Logout berhasil." };
      }
    } else if (action === "changeOwnPassword") {
      var authChangePw = requireAuth(token);
      activeSession = authChangePw.ok ? authChangePw.session : null;
      if (authChangePw.ok) mutationStarted = true;
      res = authChangePw.ok ? changeOwnPasswordApi_(data, authChangePw.session, token) : authChangePw.response;
    } else if (action === "addUser") {
      var authAddUser = requireAuth(token, "admin");
      activeSession = authAddUser.ok ? authAddUser.session : null;
      if (authAddUser.ok) mutationStarted = true;
      res = authAddUser.ok ? tambahUserBaru(data) : authAddUser.response;
    } else if (action === "updateUser") {
      var authUpdateUser = requireAuth(token, "admin");
      activeSession = authUpdateUser.ok ? authUpdateUser.session : null;
      if (authUpdateUser.ok) mutationStarted = true;
      res = authUpdateUser.ok ? updateUserApi(data, authUpdateUser.session) : authUpdateUser.response;
    } else if (action === "deleteUser") {
      var authDeleteUser = requireAuth(token, "admin");
      activeSession = authDeleteUser.ok ? authDeleteUser.session : null;
      if (authDeleteUser.ok) mutationStarted = true;
      res = authDeleteUser.ok ? deleteUserApi(data, authDeleteUser.session) : authDeleteUser.response;
    } else if (action === "forceLogoutUser") {
      var authForceLogout = requireAuth(token, "admin");
      activeSession = authForceLogout.ok ? authForceLogout.session : null;
      if (authForceLogout.ok) mutationStarted = true;
      res = authForceLogout.ok ? forceLogoutUserApi_(data, authForceLogout.session) : authForceLogout.response;
    } else if (action === "addCustomer") {
      var authAddCustomer = requireAuth(token, "admin");
      activeSession = authAddCustomer.ok ? authAddCustomer.session : null;
      if (authAddCustomer.ok) mutationStarted = true;
      res = authAddCustomer.ok ? addCustomerApi(data) : authAddCustomer.response;
    } else if (action === "deleteCustomer") {
      var authDeleteCustomer = requireAuth(token, "admin");
      activeSession = authDeleteCustomer.ok ? authDeleteCustomer.session : null;
      if (authDeleteCustomer.ok) mutationStarted = true;
      res = authDeleteCustomer.ok ? deleteCustomerApi(data) : authDeleteCustomer.response;
    } else if (action === "updateCustomer") {
      var authUpdateCustomer = requireAuth(token, "admin");
      activeSession = authUpdateCustomer.ok ? authUpdateCustomer.session : null;
      if (authUpdateCustomer.ok) mutationStarted = true;
      res = authUpdateCustomer.ok ? updateCustomerApi(data) : authUpdateCustomer.response;
    } else if (action === "saveMeter") {
      var authMeter = requireAuth(token);
      if (!authMeter.ok) {
        res = authMeter.response;
      } else {
        activeSession = authMeter.session;
        var periodeMismatch = cekPeriodeSesuaiServer(data.periode);
        if (periodeMismatch) {
          res = periodeMismatch;
        } else {
          // M1: identitas dari sesi, bukan dari klien
          mutationStarted = true;
          res = catatMeterPelanggan(
            data.id,
            parseStrictNumberInput_(data.meterKini),
            authMeter.session.namaLengkap || "Petugas Web",
            data.fotoMeter,
            data.konfirmasiLonjakan === true,
            data.actionId,
            { deferPhotoUpload: true }
          );
        }
      }
    } else if (action === "processPayment") {
      var authPay = requireAuth(token);
      if (!authPay.ok) {
        res = authPay.response;
      } else {
        var payRole = normalizeRoleGas_(authPay.session.role);
        if (payRole !== "admin" && payRole !== "petugas") {
          activeSession = authPay.session;
          res = {
            success: false,
            status: "error",
            forbidden: true,
            message: payRole === "pencatat"
              ? "Akses ditolak. Akun Pencatat hanya dapat mencatat meter air."
              : "Akses ditolak. Role akun tidak diizinkan memproses pembayaran."
          };
        } else {
          activeSession = authPay.session;
          mutationStarted = true;
          res = prosesPembayaran(
            data.idPelanggan,
            parseStrictNumberInput_(data.jumlahBayar),
            data.metode || "Tunai",
            authPay.session.namaLengkap || "Kasir Web",   // M1: identitas dari sesi
            data.keterangan || "",
            data.noTransaksi,
            data.clientTs,                                // H5: hanya dipercaya jika offlineQueued === true (maks 7 hari)
            data.offlineQueued === true,
            authPay.session.username || "",
            data.periode || ""
          );
        }
      }
    } else if (action === "revisePayment") {
      var authRevPay = requireAuth(token, "admin");
      activeSession = authRevPay.ok ? authRevPay.session : null;
      if (authRevPay.ok) mutationStarted = true;
      res = authRevPay.ok
        ? revisiPembayaranApi(data, authRevPay.session)
        : authRevPay.response;
    } else if (action === "reviseMeter") {
      var authRev = requireAuth(token, "admin");
      if (!authRev.ok) {
        res = authRev.response;
      } else {
        activeSession = authRev.session;
        var targetMeterBaru = data.meterKiniBaru !== undefined ? data.meterKiniBaru : data.meterKini;
        mutationStarted = true;
        res = revisiMeterPelanggan(
          data.id,
          parseStrictNumberInput_(targetMeterBaru),
          data.alasan || data.reason || "",
          authRev.session.namaLengkap || data.petugas || "Admin Web",
          data.meterLalu,
          data.actionId,
          data.fotoMeter,
          data.konfirmasiLonjakan === true,
          {
            periode: data.periode,
            expectedMeterKini: data.expectedMeterKini
          }
        );
      }
    } else if (action === "resetMeter") {
      var authReset = requireAuth(token, "admin");
      activeSession = authReset.ok ? authReset.session : null;
      if (!authReset.ok) {
        res = authReset.response;
      } else {
        var rawResetActionId = typeof data.actionId === "string" ? data.actionId.trim() : "";
        if (!/^[A-Za-z0-9-]{6,80}$/.test(rawResetActionId)) {
          res = {
            success: false,
            status: "error",
            code: "MISSING_ACTION_ID",
            message: "actionId wajib diisi (6-80 karakter huruf, angka, atau tanda hubung) untuk keamanan idempotensi reset meter."
          };
        } else {
          mutationStarted = true;
          res = batalCatatMeter(data.id, data.alasan || data.reason || "", {
            periode: data.periode,
            expectedMeterKini: data.expectedMeterKini,
            actionId: rawResetActionId,
            petugas: (authReset.session && (authReset.session.namaLengkap || authReset.session.username)) || "Admin"
          });
        }
      }
    } else if (action === "cancelPayment") {
      var authCancel = requireAuth(token, "admin");
      activeSession = authCancel.ok ? authCancel.session : null;
      if (authCancel.ok) mutationStarted = true;
      res = authCancel.ok
        ? batalkanPembayaran(
            data.noTransaksi,
            data.alasan || data.reason || "",
            authCancel.session,
            data.allowClosedPeriod === true,
            {
              expectedJumlahBayar: data.expectedJumlahBayar,
              expectedMetode: data.expectedMetode
            }
          )
        : authCancel.response;
    } else if (action === "reconcileCash") {
      var authRekon = requireAuth(token, "admin");
      activeSession = authRekon.ok ? authRekon.session : null;
      if (authRekon.ok) mutationStarted = true;
      res = authRekon.ok
        ? rekonsiliasiKas(
            parseStrictNumberInput_(data.targetKas),
            data.alasan || data.reason || data.keterangan || "",
            authRekon.session.namaLengkap || data.petugas || "Admin",
            data.noTransaksi,
            data.kategori || "",
            authRekon.session.username || "",
            data.konfirmasiSelisihBesar === true,
            data.expectedTotalKasTercatat
          )
        : authRekon.response;
    } else if (action === "updateSettings") {
      var authSet = requireAuth(token, "admin");
      activeSession = authSet.ok ? authSet.session : null;
      if (authSet.ok) mutationStarted = true;
      res = authSet.ok
        ? updateSettingsApi(
            data.settings || data,
            data.alasan || data.reason || (data.settings && (data.settings.alasan || data.settings.reason)) || ""
          )
        : authSet.response;
    } else if (action === "rolloverPeriod") {
      var authRoll = requireAuth(token, "admin");
      if (!authRoll.ok) {
        res = authRoll.response;
      } else {
        activeSession = authRoll.session;
        var settingSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("SETTING");
        if (!settingSheet || !data.periodeSebelum || !data.periodeBaru) {
          res = { success: false, status: "error", message: "Periode sumber dan tujuan wajib disertakan." };
        } else {
          var currentPeriod = formatPeriodeSheet(settingSheet.getRange("B3").getValue());
          var expectedPeriod = formatPeriodeSheet(data.periodeSebelum);
          var newPeriod = formatPeriodeSheet(data.periodeBaru);
          if (currentPeriod === newPeriod) {
            res = { success: true, alreadyProcessed: true, periodeAktif: currentPeriod, message: "Periode sudah ditutup sebelumnya." };
          } else if (currentPeriod !== expectedPeriod) {
            res = { success: false, status: "error", message: "Periode aktif berubah. Muat ulang data sebelum menutup periode." };
          } else if (newPeriod !== majukanSatuBulanCode(currentPeriod)) {
            res = { success: false, status: "error", message: "Periode baru harus merupakan bulan berikutnya." };
          } else {
            mutationStarted = true;
            try {
              eksekusiTutupPeriode(expectedPeriod, newPeriod, true);
              res = {
                success: true,
                periodeAktif: newPeriod,
                message: "Periode berhasil ditutup!",
                _audit: {
                  entityType: "PERIOD",
                  entityId: expectedPeriod + " -> " + newPeriod,
                  sebelum: { periodeAktif: expectedPeriod },
                  sesudah: { periodeAktif: newPeriod },
                  alasan: String(data.alasan || data.reason || "Tutup periode bulanan"),
                  meta: { source: "api" }
                }
              };
            } catch (rollErr) {
              var rollMsg = String((rollErr && rollErr.message) || rollErr || "");
              if (rollMsg.indexOf("PENDING") !== -1) {
                res = {
                  success: false,
                  status: "error",
                  retryable: false,
                  code: "PENDING_REVISION_EXISTS",
                  message: rollMsg
                };
              } else {
                throw rollErr;
              }
            }
          }
        }
      }
    } else if (action === "syncAllData" || action === "syncDatabase") {
      var authSync = requireAuth(token, "admin");
      activeSession = authSync.ok ? authSync.session : null;
      if (authSync.ok) mutationStarted = true;
      res = authSync.ok ? sinkronkanSemuaDataDariApp(data) : authSync.response;
    } else if (action === "resetAllData") {
      var authResetAll = requireAuth(token, "admin");
      if (!authResetAll.ok) {
        if (authResetAll.response && authResetAll.response.forbidden) {
          res = {
            success: false,
            status: "error",
            forbidden: true,
            message: "Verifikasi gagal: Password Admin salah atau akses ditolak."
          };
        } else {
          res = authResetAll.response;
        }
      } else {
        activeSession = authResetAll.session;
        mutationStarted = true;
        res = resetAllDataApi_(data, authResetAll.session);
      }
    } else if (action === "submitRevisionRequest") {
      var authSubRev = requireAuth(token);
      activeSession = authSubRev.ok ? authSubRev.session : null;
      if (authSubRev.ok) mutationStarted = true;
      res = authSubRev.ok ? submitRevisionRequestApi_(data, authSubRev.session) : authSubRev.response;
    } else if (action === "approveRevisionRequest") {
      var authAppRev = requireAuth(token, "admin");
      activeSession = authAppRev.ok ? authAppRev.session : null;
      if (authAppRev.ok) mutationStarted = true;
      res = authAppRev.ok ? approveRevisionRequestApi_(data, authAppRev.session) : authAppRev.response;
    } else if (action === "rejectRevisionRequest") {
      var authRejRev = requireAuth(token, "admin");
      activeSession = authRejRev.ok ? authRejRev.session : null;
      if (authRejRev.ok) mutationStarted = true;
      res = authRejRev.ok ? rejectRevisionRequestApi_(data, authRejRev.session) : authRejRev.response;
    } else {
      res = { success: false, status: "error", message: "Action POST tidak valid: " + action };
    }

    var auditActions = writeActions.concat([
      "addUser",
      "updateUser",
      "deleteUser",
      "forceLogoutUser",
      "changeOwnPassword"
    ]);
    if (writeActions.indexOf(action) !== -1 && res && res.success !== false && !res.verified) {
      try {
        clearAllDataCache_();
        if (!res.alreadyProcessed && !res.alreadyExists) {
          res.dataVersion = action === "rolloverPeriod" ? getDataVersion_() : naikkanDataVersion_();
        }
      } catch (ePostCommitRefresh) {
        console.error("Gagal menyegarkan cache/dataVersion pasca-commit (" + action + "): " + ePostCommitRefresh);
        res.versionRefreshPending = true;
      }
    }
    var pendingPhotoUpload = (res && res._pendingPhotoUpload) ? res._pendingPhotoUpload : null;
    var auditInfo = (res && res._audit) ? res._audit : {};
    var shouldWriteAudit = (
      auditActions.indexOf(action) !== -1 &&
      res &&
      res.success !== false &&
      !res.verified &&
      !res.alreadyProcessed &&
      !res.alreadyExists &&
      typeof tulisAudit_ === "function"
    );
    var baseAuditEntry = shouldWriteAudit ? {
      requestId: requestId,
      username: (activeSession && activeSession.username) || "unknown",
      role: (activeSession && activeSession.role) || "",
      aksi: action,
      entityType: auditInfo.entityType || "",
      entityId: auditInfo.entityId || String(data.noTransaksi || data.id || data.idPelanggan || data.userId || data.username || ""),
      sebelum: auditInfo.sebelum !== undefined ? auditInfo.sebelum : "",
      sesudah: auditInfo.sesudah !== undefined ? auditInfo.sesudah : "",
      alasan: auditInfo.alasan !== undefined ? auditInfo.alasan : String(data.alasan || data.reason || ""),
      meta: auditInfo.meta !== undefined ? auditInfo.meta : ""
    } : null;

    if (shouldWriteAudit && !pendingPhotoUpload) {
      if (tulisAudit_(baseAuditEntry) === false) {
        var queueErrMsg = typeof getLastAuditEnqueueError_ === "function" ? getLastAuditEnqueueError_() : "";
        res.auditWarning = queueErrMsg
          ? "Perubahan tersimpan, tetapi jejak audit gagal ditulis dan gagal masuk antrean retry (" + queueErrMsg + ")."
          : "Perubahan tersimpan, tetapi jejak audit gagal ditulis (masuk antrean retry).";
        if (queueErrMsg) {
          res.auditQueueError = true;
        }
      }
    }
    if (res && res._pendingPhotoUpload !== undefined) {
      delete res._pendingPhotoUpload;
    }
    if (res && res._audit !== undefined) {
      delete res._audit;
    }

    // Lepaskan LockService sebelum mengunggah foto ke Google Drive agar tidak menahan transaksi petugas lain.
    if (pendingPhotoUpload) {
      if (mutationSeqToken >= 0) {
        endDataMutation_(mutationSeqToken);
        mutationSeqToken = -1;
      }
      if (lockHeld) {
        lock.releaseLock();
        lockHeld = false;
      }
      var uploadedFotoUrl = simpanFotoMeterKeDrive(
        pendingPhotoUpload.idPelanggan,
        pendingPhotoUpload.nama,
        pendingPhotoUpload.periodeAktif,
        "",
        pendingPhotoUpload.validatedPhoto
      );
      var deferredAuditWritten = false;
      var writeDeferredAuditOnce_ = function() {
        if (!baseAuditEntry || deferredAuditWritten) return;
        deferredAuditWritten = true;
        var nextMeta = {};
        if (baseAuditEntry.meta && typeof baseAuditEntry.meta === "object") {
          for (var mk in baseAuditEntry.meta) {
            if (Object.prototype.hasOwnProperty.call(baseAuditEntry.meta, mk)) {
              nextMeta[mk] = baseAuditEntry.meta[mk];
            }
          }
        }
        nextMeta.hasPhoto = Boolean(res.fotoUrl);
        if (res.photoWarning) {
          nextMeta.photoWarning = res.photoWarning;
        }
        baseAuditEntry.meta = nextMeta;
        if (tulisAudit_(baseAuditEntry) === false) {
          res.auditWarning = "Perubahan tersimpan, tetapi jejak audit gagal ditulis.";
        }
      };
      if (uploadedFotoUrl) {
        var photoLockAcquired = false;
        var deferredSeqToken = -1;
        try {
          photoLockAcquired = lock.tryLock(10000);
          if (photoLockAcquired) {
            deferredSeqToken = beginDataMutation_();
            if (deferredSeqToken < 0) {
              hapusFotoMeterDrive_(uploadedFotoUrl);
              res.photoWarning = "Data meter tersimpan, tetapi gagal menandai kunci konsistensi saat menempelkan link foto. Silakan unggah ulang lewat Revisi Meter.";
            } else {
              var attachRes = simpanLinkFotoMeterDeferred_(
                pendingPhotoUpload.idPelanggan,
                pendingPhotoUpload.targetRow,
                pendingPhotoUpload.meterKini,
                uploadedFotoUrl,
                pendingPhotoUpload.saveMeterCacheKey,
                pendingPhotoUpload.periodeAktif,
                pendingPhotoUpload.actionId
              );
              if (attachRes && attachRes.ok) {
                res.fotoUrl = uploadedFotoUrl;
                try {
                  clearAllDataCache_();
                  res.dataVersion = naikkanDataVersion_();
                } catch (eDeferredRefresh) {
                  console.error("Gagal menyegarkan cache/dataVersion pasca-foto: " + eDeferredRefresh);
                  res.versionRefreshPending = true;
                }
              } else {
                hapusFotoMeterDrive_(uploadedFotoUrl);
                res.photoWarning = "Data meter tersimpan, tetapi baris meter berubah saat foto diunggah sehingga foto tidak ditempel.";
              }
            }
            writeDeferredAuditOnce_();
          } else {
            hapusFotoMeterDrive_(uploadedFotoUrl);
            res.photoWarning = "Data meter tersimpan, tetapi server sibuk saat menyimpan link foto. Silakan unggah ulang lewat Revisi Meter.";
          }
        } catch (errDeferredAttach) {
          hapusFotoMeterDrive_(uploadedFotoUrl);
          res.photoWarning = "Data meter tersimpan, tetapi gagal menempelkan link foto ke sheet.";
        } finally {
          if (deferredSeqToken >= 0) endDataMutation_(deferredSeqToken);
          if (photoLockAcquired) lock.releaseLock();
        }
      } else {
        res.photoWarning = "Data meter tersimpan, tetapi foto gagal diunggah ke Google Drive. Silakan coba unggah ulang lewat menu Revisi Meter.";
      }
      writeDeferredAuditOnce_();
    }
    
    return ContentService.createTextOutput(JSON.stringify(res))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    console.error(err);
    // AMS-11: bila mutasi gagal di tengah jalan, bersihkan cache & naikkan dataVersion agar perangkat lain menarik ulang state terkini.
    try {
      if (typeof clearAllDataCache_ === "function") clearAllDataCache_();
      if (typeof naikkanDataVersion_ === "function") naikkanDataVersion_();
    } catch (eErrBump) {}
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: "error",
      retryable: !mutationStarted,
      message: "Terjadi kesalahan internal pada server."
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    if (mutationSeqToken >= 0) {
      endDataMutation_(mutationSeqToken);
      mutationSeqToken = -1;
    }
    if (lockHeld) lock.releaseLock();
  }
}
