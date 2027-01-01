/**
 * ====================================================================
 * 💧 AIR Management System - File: Api.gs
 * ====================================================================
 * Google Apps Script Web App REST API:
 * Menghubungkan Google Spreadsheet secara langsung dengan Aplikasi Web
 * dan HP Android secara aman melalui permintaan HTTP GET & POST,
 * dilengkapi autentikasi Username/Password (Sheet USERS), Token Sesi,
 * dan Hak Akses (Role: admin, petugas, pencatat).
 *
 * Cara Deploy sebagai Web App:
 * 1. Di editor Apps Script, klik tombol biru 'Terapkan' (Deploy) > 'Penerapan baru'.
 * 2. Pilih jenis 'Aplikasi Web' (Web app).
 * 3. Jalankan sebagai: 'Saya' (Me).
 * 4. Siapa yang memiliki akses: 'Siapa saja' (Anyone).
 * 5. Klik 'Terapkan' dan salin URL Web App yang didapat ke menu Pengaturan Sistem!
 * ====================================================================
 */

var API_VERSION = 3;
var DATA_VERSION_PROP_KEY = "AIR_DATA_VERSION";
var SESSION_TTL_SECONDS = 86400; // Sesi berlaku 24 jam
var USER_ACTIVITY_CACHE_TTL_SECONDS = 180; // Tulis LAST_ACTIVE ke sheet maksimal 1x per 3 menit
var MIN_PASSWORD_LENGTH = 8;
var LOGIN_MAX_FAILED_ATTEMPTS = 5;
var LOGIN_LOCKOUT_STEPS_SECONDS = [30, 120, 600]; // 30 detik -> 2 menit -> 10 menit
var LOGIN_FAIL_WINDOW_SECONDS = 1800; // Reset eskalasi setelah 30 menit tanpa percobaan gagal
var MAX_DRIVE_BACKUPS = 5;
var MAX_DAILY_BACKUP_DAYS = 14;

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

function parseStrictNumberInput_(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean" || typeof raw === "object") {
    return NaN;
  }
  var str = String(raw).trim();
  if (!str) return NaN;
  var num = Number(str);
  return isFinite(num) ? num : NaN;
}

// H5: meter yang diantrekan di periode lama atau tanpa periode tidak boleh masuk ke periode aktif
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

function extractDriveFileIdGas_(fileIdOrRef) {
  var raw = String(fileIdOrRef || "").trim();
  if (!raw) return "";
  if (raw.indexOf("drive:") === 0) {
    var legacyId = raw.slice(6).trim();
    return /^[A-Za-z0-9_-]{10,120}$/.test(legacyId) ? legacyId : "";
  }
  if (/^[A-Za-z0-9_-]{10,120}$/.test(raw)) {
    return raw;
  }
  if (!/^https?:\/\//i.test(raw)) {
    return "";
  }
  var hostMatch = raw.match(/^https?:\/\/([^/?#]+)/i);
  var host = hostMatch ? hostMatch[1].toLowerCase() : "";
  if (host === "drive.google.com" || host === "docs.google.com") {
    var pathMatch = raw.match(/\/file\/d\/([A-Za-z0-9_-]{10,120})(?:[/?#]|$)/i);
    if (pathMatch) return pathMatch[1];
    var idParamMatch = raw.match(/[?&]id=([A-Za-z0-9_-]{10,120})(?:[&#]|$)/i);
    if (idParamMatch) return idParamMatch[1];
  } else if (host === "lh3.googleusercontent.com") {
    var lhMatch = raw.match(/\/d\/([A-Za-z0-9_-]{10,120})(?:[=/?#]|$)/i);
    if (lhMatch) return lhMatch[1];
  }
  return "";
}

function ambilFotoMeterApi_(fileIdOrRef, session) {
  try {
    var fileId = extractDriveFileIdGas_(fileIdOrRef);
    if (!fileId) {
      return { success: false, status: "error", message: "Referensi foto tidak valid." };
    }

    var isAdminUser = Boolean(session && !isNonAdminSession_(session));
    var isAuthorizedFile = false;
    var photoAuthCache = null;
    var photoAuthCacheKey = "AIR_PHOTO_AUTH_" + fileId;
    var photoAdminCacheKey = "AIR_PHOTO_AUTH_ADMIN_" + fileId;
    try {
      photoAuthCache = CacheService.getScriptCache();
      if (photoAuthCache) {
        if (photoAuthCache.get(photoAuthCacheKey) === "1") {
          isAuthorizedFile = true;
        } else if (isAdminUser && photoAuthCache.get(photoAdminCacheKey) === "1") {
          isAuthorizedFile = true;
        }
      }
    } catch (ePhotoCacheGet) {}

    if (!isAuthorizedFile) {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var sheetInput = ss ? ss.getSheetByName("INPUT METER") : null;
      if (sheetInput && sheetInput.getLastRow() > 1 && sheetInput.getMaxColumns() >= 11) {
        var kVals = sheetInput.getRange(2, 11, sheetInput.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < kVals.length; i++) {
          if (extractDriveFileIdGas_(kVals[i][0]) === fileId) {
            isAuthorizedFile = true;
            break;
          }
        }
      }
      if (isAuthorizedFile && photoAuthCache) {
        try {
          photoAuthCache.put(photoAuthCacheKey, "1", 300);
        } catch (ePhotoCachePut) {}
      }
      if (!isAuthorizedFile && isAdminUser && ss) {
        var allSheets = ss.getSheets();
        for (var sIdx = 0; sIdx < allSheets.length; sIdx++) {
          var s = allSheets[sIdx];
          var sName = String(s.getName() || "");
          if (sName.indexOf("ARSIP METER ") !== 0) continue;
          if (s.getLastRow() > 1 && s.getMaxColumns() >= 11) {
            var akVals = s.getRange(2, 11, s.getLastRow() - 1, 1).getValues();
            for (var ai = 0; ai < akVals.length; ai++) {
              if (extractDriveFileIdGas_(akVals[ai][0]) === fileId) {
                isAuthorizedFile = true;
                break;
              }
            }
          }
          if (isAuthorizedFile) break;
        }
        if (isAuthorizedFile && photoAuthCache) {
          try {
            photoAuthCache.put(photoAdminCacheKey, "1", 300);
          } catch (ePhotoAdminCachePut) {}
        }
      }
    }

    if (!isAuthorizedFile) {
      return { success: false, status: "error", message: "Akses foto ditolak." };
    }

    var file;
    try {
      file = DriveApp.getFileById(fileId);
    } catch (errNotFound) {
      return { success: false, status: "error", message: "Foto meter tidak ditemukan." };
    }
    if (!file || file.isTrashed()) {
      return { success: false, status: "error", message: "Foto meter tidak ditemukan." };
    }

    var blob = file.getBlob();
    var bytes = blob.getBytes();
    if (!bytes || bytes.length === 0) {
      return { success: false, status: "error", message: "File foto kosong." };
    }
    if (bytes.length > 512 * 1024) {
      return { success: false, status: "error", message: "Ukuran file foto melebihi batas yang diizinkan." };
    }

    var detected = typeof deteksiMimeFotoBytes_ === "function" ? deteksiMimeFotoBytes_(bytes) : null;
    if (!detected) {
      return { success: false, status: "error", message: "Format file foto tidak didukung." };
    }

    return {
      success: true,
      status: "success",
      fileId: fileId,
      mimeType: detected.mimeType,
      dataUrl: "data:" + detected.mimeType + ";base64," + Utilities.base64Encode(bytes)
    };
  } catch (errPhoto) {
    console.error("Gagal mengambil foto meter: " + errPhoto);
    return { success: false, status: "error", message: "Gagal memuat foto meter." };
  }
}

// -------------------------------------------------------------
// AUTENTIKASI, TOKEN SESI, & MANAJEMEN PENGGUNA (SHEET USERS)
// -------------------------------------------------------------

function ensureUsersSheet(ss) {
  var sheet = ss.getSheetByName("USERS");
  if (!sheet) {
    sheet = ss.insertSheet("USERS");
    sheet.getRange("A1:F1").setValues([["ID", "Username", "Password", "Role", "Nama Lengkap", "LAST_ACTIVE"]])
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#38bdf8")
      .setHorizontalAlignment("center");
    sheet.getRange("A2:F100").setNumberFormat("@");
    sheet.setColumnWidth(1, 90);
    sheet.setColumnWidth(2, 180);
    sheet.setColumnWidth(3, 260);
    sheet.setColumnWidth(4, 120);
    sheet.setColumnWidth(5, 220);
    sheet.setColumnWidth(6, 180);
  } else {
    var lastActiveHeader = String(sheet.getRange("F1").getValue() || "").trim();
    if (lastActiveHeader !== "LAST_ACTIVE") {
      sheet.getRange("F1").setValue("LAST_ACTIVE")
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#38bdf8")
        .setHorizontalAlignment("center");
      sheet.getRange("F2:F100").setNumberFormat("@");
      sheet.setColumnWidth(6, 180);
    }
  }
  return sheet;
}

function cacheKeyHash_(value) {
  return sha256PrefixedGas_(String(value || "").trim().toLowerCase()).slice(7, 39);
}

function clearUserActivityCache_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return;
  try {
    CacheService.getScriptCache().remove("AIR_ACT_" + cacheKeyHash_(cleanUsername));
  } catch (e) {}
}

var USER_ROLE_CACHE_TTL_SECONDS = 45;

function clearUserRoleCache_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return;
  try {
    CacheService.getScriptCache().remove("AIR_ROLE_" + cacheKeyHash_(cleanUsername));
  } catch (e) {
    console.error("Gagal menghapus cache role pengguna (" + cleanUsername + "): " + e);
  }
}

function getCurrentUserAuthState_(username) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return { exists: false };
  var cacheKey = "AIR_ROLE_" + cacheKeyHash_(cleanUsername);
  try {
    var cached = CacheService.getScriptCache().get(cacheKey);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (parsed && typeof parsed.exists === "boolean") {
        return parsed;
      }
    }
  } catch (eCacheRead) {}

  var state = { exists: false };
  try {
    var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
    var lastRow = sheetUsers.getLastRow();
    if (lastRow >= 2) {
      var rows = sheetUsers.getRange(2, 1, lastRow - 1, 4).getValues();
      for (var i = 0; i < rows.length; i++) {
        var rowUser = String(rows[i][1] || "").trim().toLowerCase();
        if (rowUser && rowUser === cleanUsername) {
          state = { exists: true, role: normalizeRoleGas_(rows[i][3]) };
          break;
        }
      }
    }
  } catch (eRead) {
    console.error("Gagal membaca status role akun: " + eRead);
    return { exists: true, transient: true };
  }

  try {
    CacheService.getScriptCache().put(cacheKey, JSON.stringify(state), USER_ROLE_CACHE_TTL_SECONDS);
  } catch (eCachePut) {}
  return state;
}

function touchUserActivity(username, forceWrite) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return "";
  var cacheKey = "AIR_ACT_" + cacheKeyHash_(cleanUsername);
  if (!forceWrite) {
    try {
      var cached = CacheService.getScriptCache().get(cacheKey);
      if (cached) return cached;
    } catch (eCacheGet) {}
  }
  var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
  var lastRow = sheetUsers.getLastRow();
  if (lastRow < 2) return "";
  var rows = sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues();
  var lastActive = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][1] || "").trim().toLowerCase() === cleanUsername) {
      sheetUsers.getRange(i + 2, 6).setNumberFormat("@").setValue(lastActive);
      try {
        CacheService.getScriptCache().put(cacheKey, lastActive, USER_ACTIVITY_CACHE_TTL_SECONDS);
      } catch (eCachePut) {}
      return lastActive;
    }
  }
  return "";
}

var LEGACY_PASSWORD_HASH_PREFIX = "pbkdf2_sha256$";
var PASSWORD_HASH_PREFIX = "pbkdf2_rfc2898_sha256$";
// Tetap 3000 iterasi sampai waktu eksekusi PBKDF2 dibenchmark di Google Apps Script produksi;
// parser verifyPasswordGas menerima hingga 600000 agar siap untuk migrasi hash lebih kuat.
var PASSWORD_HASH_ITERATIONS = 3000;
var PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS = 600000;
var SESSION_KEY_PREFIX = "AIR_SES_";

function bytesToHexLower_(bytes) {
  var hex = "";
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] < 0 ? bytes[i] + 256 : bytes[i]).toString(16);
    hex += v.length === 1 ? "0" + v : v;
  }
  return hex;
}

function hexToSignedBytes_(hexStr) {
  var clean = String(hexStr || "").trim().toLowerCase();
  var bytes = [];
  for (var i = 0; i < clean.length; i += 2) {
    var val = parseInt(clean.substr(i, 2), 16);
    bytes.push(val > 127 ? val - 256 : val);
  }
  return bytes;
}

function utf8StringToSignedBytes_(str) {
  var raw = String(str || "");
  if (typeof Utilities !== "undefined" && typeof Utilities.newBlob === "function") {
    try {
      return Utilities.newBlob(raw).getBytes();
    } catch (eBlob) {}
  }
  var utf8 = unescape(encodeURIComponent(raw));
  var out = [];
  for (var i = 0; i < utf8.length; i++) {
    var c = utf8.charCodeAt(i);
    out.push(c > 127 ? c - 256 : c);
  }
  return out;
}

function sha256PrefixedGas_(rawValue) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(rawValue || ""),
    Utilities.Charset.UTF_8
  );
  return "sha256:" + bytesToHexLower_(digest);
}

function generateSaltHex_(byteLen) {
  var targetBytes = Number(byteLen) > 0 ? Math.floor(Number(byteLen)) : 16;
  var seed = Utilities.getUuid() + ":" + Utilities.getUuid() + ":" + Utilities.getUuid();
  var hex = bytesToHexLower_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    seed,
    Utilities.Charset.UTF_8
  ));
  while (hex.length < targetBytes * 2) {
    hex += bytesToHexLower_(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      hex + ":" + Utilities.getUuid(),
      Utilities.Charset.UTF_8
    ));
  }
  return hex.slice(0, targetBytes * 2);
}

function hashLegacyPasswordSaltedGas_(rawPassword, saltHex, iterations) {
  var passwordStr = String(rawPassword || "");
  var cleanSalt = String(saltHex || "").trim().toLowerCase() || generateSaltHex_(16);
  var iter = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PASSWORD_HASH_ITERATIONS;
  var state = cleanSalt;
  for (var i = 0; i < iter; i++) {
    var mac = Utilities.computeHmacSha256Signature(state, passwordStr);
    state = bytesToHexLower_(mac);
  }
  return LEGACY_PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + state;
}

function hashPasswordSaltedGas_(rawPassword, saltHex, iterations) {
  var passwordStr = String(rawPassword || "");
  var cleanSalt = String(saltHex || "").trim().toLowerCase() || generateSaltHex_(16);
  var iter = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PASSWORD_HASH_ITERATIONS;
  var passBytes = utf8StringToSignedBytes_(passwordStr);
  var saltBlock = hexToSignedBytes_(cleanSalt);
  saltBlock.push(0, 0, 0, 1); // INT_32_BE(1) untuk dkLen = 32 byte (SHA-256)
  var u = Utilities.computeHmacSha256Signature(saltBlock, passBytes);
  var t = u.slice(0);
  for (var i = 1; i < iter; i++) {
    u = Utilities.computeHmacSha256Signature(u, passBytes);
    for (var j = 0; j < t.length; j++) {
      t[j] = ((t[j] & 255) ^ (u[j] & 255));
      if (t[j] > 127) t[j] -= 256;
    }
  }
  return PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + bytesToHexLower_(t);
}

function hashPasswordGas(rawPassword) {
  return hashPasswordSaltedGas_(rawPassword, generateSaltHex_(16), PASSWORD_HASH_ITERATIONS);
}

function constantTimeEquals_(a, b) {
  var strA = String(a || "");
  var strB = String(b || "");
  var diff = strA.length ^ strB.length;
  var len = Math.max(strA.length, strB.length);
  for (var i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function verifyPasswordGas(inputPassword, storedCellValue) {
  var stored = String(storedCellValue || "").trim();
  var candidate = String(inputPassword || "");
  if (!stored || !candidate) return false;
  if (stored.indexOf(PASSWORD_HASH_PREFIX) === 0) {
    var rfcParts = stored.split("$");
    if (rfcParts.length !== 4) return false;
    var rfcIter = Number(rfcParts[1]);
    var rfcSaltHex = rfcParts[2];
    var rfcExpectedHex = rfcParts[3];
    if (!isFinite(rfcIter) || rfcIter < 1 || rfcIter > PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS || Math.floor(rfcIter) !== rfcIter) {
      return false;
    }
    if (!/^[0-9a-f]{16,}$/i.test(rfcSaltHex) || rfcSaltHex.length % 2 !== 0 || !/^[0-9a-f]{64}$/i.test(rfcExpectedHex)) {
      return false;
    }
    var derivedRfc = hashPasswordSaltedGas_(candidate, rfcSaltHex, rfcIter);
    return constantTimeEquals_(derivedRfc, stored.toLowerCase());
  }
  if (stored.indexOf(LEGACY_PASSWORD_HASH_PREFIX) === 0) {
    var parts = stored.split("$");
    var iter = 1000;
    var saltHex = "";
    var expectedHex = "";
    if (parts.length === 4) {
      iter = Number(parts[1]);
      saltHex = parts[2];
      expectedHex = parts[3];
      if (!isFinite(iter) || iter < 1 || iter > PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS || Math.floor(iter) !== iter) {
        return false;
      }
      if (!/^[0-9a-f]{16,}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
        return false;
      }
      var derivedNew = hashLegacyPasswordSaltedGas_(candidate, saltHex, iter);
      return constantTimeEquals_(derivedNew, stored.toLowerCase());
    }
    if (parts.length === 3) {
      saltHex = parts[1];
      expectedHex = parts[2];
      if (!/^[0-9a-f]{16,}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
        return false;
      }
      var derivedFull = hashLegacyPasswordSaltedGas_(candidate, saltHex, 1000);
      var legacyParts = derivedFull.split("$");
      var derivedLegacy = LEGACY_PASSWORD_HASH_PREFIX + legacyParts[2] + "$" + legacyParts[3];
      return constantTimeEquals_(derivedLegacy, stored.toLowerCase());
    }
    return false;
  }
  if (stored.indexOf("sha256:") === 0) {
    return constantTimeEquals_(sha256PrefixedGas_(candidate), stored.toLowerCase());
  }
  return false;
}

function validasiPasswordBaru_(password, username) {
  var pass = String(password || "");
  var cleanUser = String(username || "").trim().toLowerCase();
  if (pass.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: "Password minimal " + MIN_PASSWORD_LENGTH + " karakter."
    };
  }
  if (cleanUser && pass.trim().toLowerCase() === cleanUser) {
    return {
      ok: false,
      message: "Password tidak boleh sama dengan username."
    };
  }
  return { ok: true };
}

function formatLockoutWait_(waitSeconds) {
  var secs = Math.max(1, Math.ceil(Number(waitSeconds) || 1));
  if (secs < 60) {
    return secs + " detik";
  }
  var mins = Math.ceil(secs / 60);
  return mins + " menit";
}

function isStrictSafeNonNegInt_(val) {
  return typeof val === "number" &&
    isFinite(val) &&
    val >= 0 &&
    Math.floor(val) === val &&
    val <= 9007199254740991;
}

function isPlainObjectGas_(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

var LOGIN_LOCKOUT_MAX_FUTURE_SKEW_SECONDS = 300;
var GLOBAL_LOGIN_MAX_FUTURE_SKEW_SECONDS = 30;

function parseLoginFailStateJson_(raw, nowMsOpt) {
  // Hanya null/undefined yang dianggap cache miss di Apps Script Cache.get().
  if (raw === null || raw === undefined) {
    return { missing: true, error: false, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (raw === "" || typeof raw !== "string") {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  var parsed = JSON.parse(raw);
  if (!isPlainObjectGas_(parsed)) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  var maxTier = LOGIN_LOCKOUT_STEPS_SECONDS.length - 1;
  if (
    !Object.prototype.hasOwnProperty.call(parsed, "count") ||
    !Object.prototype.hasOwnProperty.call(parsed, "tier") ||
    !Object.prototype.hasOwnProperty.call(parsed, "lockedUntil") ||
    !isStrictSafeNonNegInt_(parsed.count) ||
    !isStrictSafeNonNegInt_(parsed.tier) ||
    parsed.tier > maxTier ||
    !isStrictSafeNonNegInt_(parsed.lockedUntil)
  ) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  // Validasi semantik sesuai state yang sah dari recordReauthFailure_().
  var nowMs = typeof nowMsOpt === "number" && isFinite(nowMsOpt) ? nowMsOpt : Date.now();
  var maxLockoutSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[maxTier];
  var maxLockedUntil = nowMs + (maxLockoutSeconds + LOGIN_LOCKOUT_MAX_FUTURE_SKEW_SECONDS) * 1000;
  if (parsed.count >= LOGIN_MAX_FAILED_ATTEMPTS) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  // Writer normal tidak pernah menyimpan tier=0 dengan count=0 (null/undefined adalah cache miss).
  if (parsed.tier === 0 && parsed.count < 1) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (maxTier > 0 && parsed.tier === 0 && parsed.lockedUntil !== 0) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (parsed.tier > 0 && (parsed.count !== 0 || parsed.lockedUntil === 0)) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  if (parsed.lockedUntil > maxLockedUntil) {
    return { missing: false, error: true, count: 0, tier: 0, lockedUntil: 0 };
  }
  return {
    missing: false,
    error: false,
    count: parsed.count,
    tier: parsed.tier,
    lockedUntil: parsed.lockedUntil
  };
}

function parseGlobalLoginRateState_(raw, nowMsOpt) {
  if (raw === null || raw === undefined) {
    return { missing: true, error: false, state: null };
  }
  if (raw === "" || typeof raw !== "string") {
    return { missing: false, error: true, state: null };
  }
  var state = JSON.parse(raw);
  if (!isPlainObjectGas_(state)) {
    return { missing: false, error: true, state: null };
  }
  if (
    !Object.prototype.hasOwnProperty.call(state, "count") ||
    !Object.prototype.hasOwnProperty.call(state, "resetAt") ||
    !isStrictSafeNonNegInt_(state.count) ||
    !isStrictSafeNonNegInt_(state.resetAt) ||
    state.resetAt <= 0
  ) {
    return { missing: false, error: true, state: null };
  }
  // Writer global selalu memulai counter dari 1; count=0 tersimpan dianggap korup.
  if (state.count < 1) {
    return { missing: false, error: true, state: null };
  }
  var nowMs = typeof nowMsOpt === "number" && isFinite(nowMsOpt) ? nowMsOpt : Date.now();
  var maxResetAt = nowMs + (GLOBAL_LOGIN_WINDOW_SECONDS + GLOBAL_LOGIN_MAX_FUTURE_SKEW_SECONDS) * 1000;
  if (state.resetAt > maxResetAt) {
    return { missing: false, error: true, state: null };
  }
  return {
    missing: false,
    error: false,
    state: { count: state.count, resetAt: state.resetAt }
  };
}

function getLoginFailState_(cache, failKey) {
  try {
    var raw = cache.get(failKey);
    var parsed = parseLoginFailStateJson_(raw, Date.now());
    if (parsed.error) {
      console.error("Format state rate-limit login tidak valid.");
      return { count: 0, tier: 0, lockedUntil: 0, error: true };
    }
    return {
      count: parsed.count,
      tier: parsed.tier,
      lockedUntil: parsed.lockedUntil,
      error: false
    };
  } catch (e) {
    console.error("Gagal membaca state rate-limit login dari CacheService: " + e);
    return { count: 0, tier: 0, lockedUntil: 0, error: true };
  }
}

var GLOBAL_LOGIN_RATE_KEY = "AIR_LOGIN_GLOBAL_RATE";
var GLOBAL_LOGIN_MAX_PER_WINDOW = 30;
var GLOBAL_LOGIN_WINDOW_SECONDS = 60;

function cekRateLimitGlobalLogin_() {
  try {
    var cache = CacheService.getScriptCache();
    var nowMs = Date.now();
    var raw = cache.get(GLOBAL_LOGIN_RATE_KEY);
    var parsed = parseGlobalLoginRateState_(raw, nowMs);
    if (parsed.error) {
      console.error("Format state rate-limit login global tidak valid.");
      return { limited: true, transient: true, waitSeconds: 10 };
    }
    if (parsed.missing) {
      return { limited: false, waitSeconds: 0, transient: false };
    }
    var state = parsed.state;
    if (state.resetAt <= nowMs) {
      return { limited: false, waitSeconds: 0, transient: false };
    }
    if (state.count >= GLOBAL_LOGIN_MAX_PER_WINDOW) {
      var waitSeconds = Math.max(1, Math.ceil((state.resetAt - nowMs) / 1000));
      return { limited: true, waitSeconds: waitSeconds, transient: false };
    }
    return { limited: false, waitSeconds: 0, transient: false };
  } catch (e) {
    console.error("Gagal membaca rate-limit login global dari CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10 };
  }
}

function catatGagalRateLimitGlobalLogin_() {
  var lock = null;
  var hasLock = false;
  try {
    if (typeof LockService !== "undefined" && LockService.getScriptLock) {
      lock = LockService.getScriptLock();
      hasLock = lock.tryLock(1500);
      if (!hasLock) {
        console.error("Gagal memperoleh lock rate-limit login global.");
        return { ok: false, transient: true };
      }
    }
  } catch (eLock) {
    console.error("Error saat memperoleh lock rate-limit login global: " + eLock);
    return { ok: false, transient: true };
  }
  try {
    var cache = CacheService.getScriptCache();
    var nowMs = Date.now();
    var raw = cache.get(GLOBAL_LOGIN_RATE_KEY);
    var parsed = parseGlobalLoginRateState_(raw, nowMs);
    if (parsed.error) {
      console.error("Format state rate-limit login global korup saat penulisan; tidak ditimpa.");
      return { ok: false, transient: true };
    }
    if (parsed.missing || parsed.state.resetAt <= nowMs) {
      var freshState = { count: 1, resetAt: nowMs + GLOBAL_LOGIN_WINDOW_SECONDS * 1000 };
      cache.put(GLOBAL_LOGIN_RATE_KEY, JSON.stringify(freshState), GLOBAL_LOGIN_WINDOW_SECONDS + 5);
      return { ok: true, transient: false };
    }
    if (parsed.state.count >= 9007199254740991) {
      console.error("Counter rate-limit login global mencapai batas safe integer.");
      return { ok: false, transient: true };
    }
    var nextCount = parsed.state.count + 1;
    var waitSeconds = Math.max(1, Math.ceil((parsed.state.resetAt - nowMs) / 1000));
    var nextState = { count: nextCount, resetAt: parsed.state.resetAt };
    cache.put(GLOBAL_LOGIN_RATE_KEY, JSON.stringify(nextState), waitSeconds + 5);
    return { ok: true, transient: false };
  } catch (e) {
    console.error("Gagal mencatat rate-limit login global ke CacheService: " + e);
    return { ok: false, transient: true };
  } finally {
    if (hasLock && lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function isLoginRateLimited_(usernameInput) {
  var username = String(usernameInput || "").trim();
  if (!username) return { limited: false, waitSeconds: 0, waitMinutes: 0, transient: false };
  try {
    var cache = CacheService.getScriptCache();
    var failKey = "AIR_LOGIN_FAIL_" + cacheKeyHash_(username);
    var failState = getLoginFailState_(cache, failKey);
    if (failState.error) {
      return { limited: true, transient: true, waitSeconds: 10, waitMinutes: 1 };
    }
    var nowMs = Date.now();
    if (failState.lockedUntil > nowMs) {
      var waitSeconds = Math.max(1, Math.ceil((failState.lockedUntil - nowMs) / 1000));
      return {
        limited: true,
        transient: false,
        waitSeconds: waitSeconds,
        waitMinutes: Math.max(1, Math.ceil(waitSeconds / 60))
      };
    }
    return { limited: false, waitSeconds: 0, waitMinutes: 0, transient: false };
  } catch (e) {
    console.error("Gagal memeriksa rate-limit login pengguna dari CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10, waitMinutes: 1 };
  }
}

function recordReauthFailure_(cache, failKey) {
  try {
    var nowMs = Date.now();
    var state = getLoginFailState_(cache, failKey);
    if (state.error) {
      return { limited: true, transient: true, waitSeconds: 10, count: 0, tier: 0 };
    }
    var nextCount = state.count + 1;
    var nextTier = state.tier;
    var lockedUntil = state.lockedUntil > nowMs ? state.lockedUntil : 0;
    var waitSeconds = 0;

    if (state.tier > 0 || nextCount >= LOGIN_MAX_FAILED_ATTEMPTS) {
      var stepIdx = Math.min(state.tier, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
      waitSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[stepIdx];
      lockedUntil = nowMs + waitSeconds * 1000;
      nextTier = Math.min(state.tier + 1, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
      nextCount = 0;
    }

    var ttl = Math.min(21600, Math.max(LOGIN_FAIL_WINDOW_SECONDS, waitSeconds + 60));
    cache.put(failKey, JSON.stringify({ count: nextCount, tier: nextTier, lockedUntil: lockedUntil }), ttl);
    return { limited: waitSeconds > 0, waitSeconds: waitSeconds, count: nextCount, tier: nextTier };
  } catch (e) {
    console.error("Gagal mencatat kegagalan autentikasi ke CacheService: " + e);
    return { limited: true, transient: true, waitSeconds: 10, count: 0, tier: 0 };
  }
}

function recordLoginFailure_(cache, failKey) {
  var globalWriteRes = catatGagalRateLimitGlobalLogin_();
  var userWriteRes = recordReauthFailure_(cache, failKey);
  if (!globalWriteRes || !globalWriteRes.ok) {
    return {
      limited: true,
      transient: true,
      waitSeconds: 10,
      count: userWriteRes && typeof userWriteRes.count === "number" ? userWriteRes.count : 0,
      tier: userWriteRes && typeof userWriteRes.tier === "number" ? userWriteRes.tier : 0
    };
  }
  return userWriteRes;
}

function buildReauthRateLimitUnavailableResponse_(failRes) {
  return {
    success: false,
    status: "error",
    retryable: true,
    code: "RATE_LIMIT_UNAVAILABLE",
    retryAfterSeconds: (failRes && failRes.waitSeconds) || 10,
    message: "Layanan verifikasi sedang terganggu. Silakan coba lagi sesaat."
  };
}

function buildLoginFailedResponse_(failResult) {
  if (failResult && failResult.transient) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RATE_LIMIT_UNAVAILABLE",
      retryAfterSeconds: failResult.waitSeconds || 10,
      message: "Layanan keamanan login sedang terganggu. Silakan coba lagi sesaat."
    };
  }
  if (failResult && failResult.limited) {
    return {
      success: false,
      status: "error",
      rateLimited: true,
      retryAfterSeconds: failResult.waitSeconds,
      message: "Terlalu banyak percobaan login gagal. Coba lagi dalam " + formatLockoutWait_(failResult.waitSeconds) + "."
    };
  }
  return {
    success: false,
    status: "error",
    rateLimited: false,
    message: "Username atau password salah."
  };
}

function commitUserLoginMutation_(username, upgradedPasswordHash) {
  var cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername) return "";
  var lastActive = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(5000);
    if (!hasLock) return lastActive;
    var sheetUsers = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
    var lastRow = sheetUsers.getLastRow();
    if (lastRow < 2) return lastActive;
    var rows = sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues();
    var currentHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][1] || "").trim().toLowerCase() === cleanUsername) {
        var targetRow = i + 2;
        if (upgradedPasswordHash) {
          var currentStored = String(rows[i][2] || "").trim();
          if (currentStored.indexOf(currentHashPrefix) !== 0) {
            sheetUsers.getRange(targetRow, 3).setNumberFormat("@").setValue(upgradedPasswordHash);
          }
        }
        sheetUsers.getRange(targetRow, 6).setNumberFormat("@").setValue(lastActive);
        try {
          CacheService.getScriptCache().put(
            "AIR_ACT_" + cacheKeyHash_(cleanUsername),
            lastActive,
            USER_ACTIVITY_CACHE_TTL_SECONDS
          );
        } catch (eCachePut) {}
        SpreadsheetApp.flush();
        return lastActive;
      }
    }
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (eRel) {}
    }
  }
  return lastActive;
}

function loginUserApi(usernameInput, passwordInput) {
  var username = String(usernameInput || "").trim();
  var password = String(passwordInput || "");
  if (!username || !password) {
    return {
      success: false,
      status: "error",
      message: "Username dan password wajib diisi."
    };
  }

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_LOGIN_FAIL_" + cacheKeyHash_(username);
  var lockStatus = isLoginRateLimited_(username);
  if (lockStatus.limited) {
    return buildLoginFailedResponse_(lockStatus);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var lastRow = sheetUsers.getLastRow();
  var rows = lastRow >= 2 ? sheetUsers.getRange(2, 1, lastRow - 1, 6).getValues() : [];

  for (var i = 0; i < rows.length; i++) {
    var rowUser = String(rows[i][1] || "").trim();
    if (rowUser && rowUser.toLowerCase() === username.toLowerCase()) {
      var preLoginAuthVer;
      try {
        preLoginAuthVer = getUserAuthVersion_(rowUser);
      } catch (eAuthVerLogin) {
        return {
          success: false,
          status: "error",
          retryable: true,
          code: "AUTH_VERSION_UNAVAILABLE",
          message: "Layanan autentikasi sedang terganggu. Silakan coba login kembali."
        };
      }
      var storedPass = rows[i][2];
      if (!verifyPasswordGas(password, storedPass)) {
        return buildLoginFailedResponse_(recordLoginFailure_(cache, failKey));
      }

      try {
        cache.remove(failKey);
      } catch (eClearFail) {}

      // Otomatis tingkatkan hash lama (sha256: / PBKDF2 lama) ke format iterasi terbaru saat login berhasil
      var storedStr = String(storedPass || "").trim();
      var currentHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
      var upgradedHash = (storedStr && storedStr.indexOf(currentHashPrefix) !== 0)
        ? hashPasswordGas(password)
        : "";

      var role = parseStrictRoleGas_(rows[i][3]);
      if (!role) {
        return {
          success: false,
          status: "error",
          message: "Konfigurasi role akun tidak valid. Hubungi Admin."
        };
      }
      var userObj = {
        id: String(rows[i][0] || ("U" + ("00" + (i + 1)).slice(-3))),
        username: rowUser,
        role: role,
        namaLengkap: String(rows[i][4] || rowUser)
      };
      userObj.lastActive = commitUserLoginMutation_(rowUser, upgradedHash);

      var token = createSessionToken(userObj, false, preLoginAuthVer);
      if (!token) {
        return {
          success: false,
          status: "error",
          retryable: true,
          message: "Gagal menyimpan sesi login di server atau status akun baru berubah. Silakan login ulang."
        };
      }
      return {
        success: true,
        status: "success",
        token: token,
        user: userObj
      };
    }
  }

  // Samakan beban komputasi saat username tidak ditemukan agar tidak membocorkan keberadaan akun
  constantTimeEquals_(
    hashPasswordSaltedGas_(password, "00000000000000000000000000000000", PASSWORD_HASH_ITERATIONS),
    PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000"
  );
  return buildLoginFailedResponse_(recordLoginFailure_(cache, failKey));
}

var USER_SESSIONS_PREFIX = "AIR_USER_SES_";
var MAX_SESSIONS_PER_USER = 5;
var SESSION_TOKEN_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidSessionTokenFormat_(token) {
  return SESSION_TOKEN_UUID_REGEX.test(String(token || "").trim());
}

function getSessionStorageKey_(token) {
  return SESSION_KEY_PREFIX + cacheKeyHash_(String(token || "").trim());
}

function getUserSessionIndexKey_(username) {
  return USER_SESSIONS_PREFIX + cacheKeyHash_(String(username || "").trim().toLowerCase());
}

var USER_AUTH_VERSION_PREFIX = "AIR_AUTH_VER_";

function getUserAuthVersionKey_(username) {
  return USER_AUTH_VERSION_PREFIX + cacheKeyHash_(String(username || "").trim().toLowerCase());
}

function getUserAuthVersion_(username) {
  var clean = String(username || "").trim().toLowerCase();
  if (!clean) return 0;
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(getUserAuthVersionKey_(clean));
    // Hanya properti yang benar-benar belum ada (null/undefined) yang berarti versi awal 0.
    // String kosong (""), whitespace, atau nilai di luar safe integer dianggap korup (fail-closed).
    if (raw === null || raw === undefined) return 0;
    var str = String(raw).trim();
    if (!/^\d+$/.test(str)) {
      throw new Error("AUTH_VERSION_VALUE_INVALID");
    }
    var num = Number(str);
    if (!isFinite(num) || num < 0 || Math.floor(num) !== num || num > 9007199254740991) {
      throw new Error("AUTH_VERSION_VALUE_INVALID");
    }
    return num;
  } catch (eVerRead) {
    console.error("Gagal membaca authVersion pengguna: " + eVerRead);
    throw new Error("AUTH_VERSION_UNAVAILABLE");
  }
}

function bumpUserAuthVersion_(username) {
  var clean = String(username || "").trim().toLowerCase();
  if (!clean) return 0;
  try {
    var props = PropertiesService.getScriptProperties();
    var verKey = getUserAuthVersionKey_(clean);
    var currentVer = getUserAuthVersion_(clean);
    if (currentVer >= 9007199254740991) {
      console.error("authVersion pengguna mencapai batas safe integer; bump dibatalkan.");
      return -1;
    }
    var nextVer = currentVer + 1;
    props.setProperty(verKey, String(nextVer));
    return nextVer;
  } catch (eVerBump) {
    console.error("Gagal menaikkan authVersion pengguna: " + eVerBump);
    return -1;
  }
}

function readUserSessionIndex_(props, indexKey) {
  try {
    var raw = props.getProperty(indexKey);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function cleanupExpiredSessions_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var allProps = props.getProperties();
    var keys = Object.keys(allProps);
    var now = Date.now();
    var cache = null;
    try {
      cache = CacheService.getScriptCache();
    } catch (eCache) {}
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.indexOf(USER_SESSIONS_PREFIX) === 0) {
        try {
          var arr = allProps[k] ? JSON.parse(allProps[k]) : [];
          if (Array.isArray(arr)) {
            var activeArr = [];
            var changed = false;
            for (var j = 0; j < arr.length; j++) {
              var entry = arr[j];
              var hasRawToken = Boolean(entry && entry.token);
              var entryTokenHash = entry && entry.tokenHash
                ? String(entry.tokenHash)
                : (hasRawToken ? cacheKeyHash_(String(entry.token)) : "");
              if (hasRawToken) {
                var legacyRawKey = SESSION_KEY_PREFIX + String(entry.token);
                props.deleteProperty(legacyRawKey);
                if (cache) {
                  try { cache.remove(legacyRawKey); } catch (eRmLeg) {}
                }
                changed = true;
              }
              if (entry && !hasRawToken && entryTokenHash && Number(entry.expiresAt) > now) {
                activeArr.push({
                  tokenHash: entryTokenHash,
                  createdAt: Number(entry.createdAt) || 0,
                  expiresAt: Number(entry.expiresAt)
                });
              } else {
                changed = true;
                if (entryTokenHash) {
                  var expiredKey = SESSION_KEY_PREFIX + entryTokenHash;
                  props.deleteProperty(expiredKey);
                  if (cache) {
                    try { cache.remove(expiredKey); } catch (eRmIdx) {}
                  }
                }
              }
            }
            if (activeArr.length === 0) {
              props.deleteProperty(k);
            } else if (changed) {
              props.setProperty(k, JSON.stringify(activeArr));
            }
          } else {
            props.deleteProperty(k);
          }
        } catch (eIdx) {
          props.deleteProperty(k);
        }
        continue;
      }
      if (k.indexOf(SESSION_KEY_PREFIX) !== 0) continue;
      var suffix = k.slice(SESSION_KEY_PREFIX.length);
      var shouldDelete = SESSION_TOKEN_UUID_REGEX.test(suffix);
      if (!shouldDelete) {
        try {
          var ses = allProps[k] ? JSON.parse(allProps[k]) : null;
          if (!ses || !ses.expiresAt || ses.expiresAt <= now) {
            shouldDelete = true;
          }
        } catch (eParse) {
          shouldDelete = true;
        }
      }
      if (shouldDelete) {
        props.deleteProperty(k);
        if (cache) {
          try {
            cache.remove(k);
          } catch (eRm) {}
        }
      }
    }
  } catch (e) {}
}

function createSessionToken(userObj, skipScriptLock, expectedAuthVersion) {
  var token = Utilities.getUuid();
  var tokenHash = cacheKeyHash_(token);
  var key = SESSION_KEY_PREFIX + tokenHash;
  var now = Date.now();
  var expiresAt = now + SESSION_TTL_SECONDS * 1000;
  var targetUsername = String((userObj && userObj.username) || "").trim().toLowerCase();
  var indexKey = getUserSessionIndexKey_(targetUsername);
  var currentAuthVersion;
  try {
    currentAuthVersion = getUserAuthVersion_(targetUsername);
  } catch (eAuthVerCreate) {
    console.error("Pembuatan sesi dibatalkan: authVersion tidak tersedia.");
    return null;
  }
  if (typeof expectedAuthVersion === "number" && expectedAuthVersion !== currentAuthVersion) {
    console.warn("Login dibatalkan karena authVersion akun berubah bersamaan (" + targetUsername + ").");
    return null;
  }
  var sessionPayload = {
    id: userObj.id,
    username: userObj.username,
    role: userObj.role,
    namaLengkap: userObj.namaLengkap,
    authVersion: currentAuthVersion,
    createdAt: now,
    expiresAt: expiresAt
  };
  var serialized = JSON.stringify(sessionPayload);

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (eCache) {}

  var lock = null;
  var hasLock = false;
  if (skipScriptLock !== true) {
    try {
      if (typeof LockService !== "undefined" && LockService.getScriptLock) {
        lock = LockService.getScriptLock();
        hasLock = lock.tryLock(5000);
        if (!hasLock) {
          console.error("Gagal memperoleh lock saat membuat sesi.");
          return null;
        }
      }
    } catch (eLock) {
      console.error("Gangguan lock saat membuat sesi: " + eLock);
      return null;
    }
  }

  try {
    if (typeof expectedAuthVersion === "number") {
      var lockedAuthVersion = getUserAuthVersion_(targetUsername);
      if (lockedAuthVersion !== expectedAuthVersion) {
        console.warn("Login dibatalkan di dalam lock karena authVersion akun berubah (" + targetUsername + ").");
        return null;
      }
      sessionPayload.authVersion = lockedAuthVersion;
      serialized = JSON.stringify(sessionPayload);
    }
    var props = PropertiesService.getScriptProperties();
    var existingEntries = readUserSessionIndex_(props, indexKey);
    var activeForUser = [];
    for (var i = 0; i < existingEntries.length; i++) {
      var entry = existingEntries[i];
      if (entry && entry.token) {
        var legacyKey = SESSION_KEY_PREFIX + String(entry.token);
        var legacyHashedKey = SESSION_KEY_PREFIX + cacheKeyHash_(String(entry.token));
        try { props.deleteProperty(legacyKey); } catch (eLegProp) {}
        try { props.deleteProperty(legacyHashedKey); } catch (eLegHashProp) {}
        if (cache) {
          try { cache.remove(legacyKey); } catch (eLegCache) {}
          try { cache.remove(legacyHashedKey); } catch (eLegHashCache) {}
        }
        continue;
      }
      if (entry && entry.tokenHash && Number(entry.expiresAt) > now) {
        activeForUser.push({
          tokenHash: String(entry.tokenHash),
          createdAt: Number(entry.createdAt) || 0,
          expiresAt: Number(entry.expiresAt)
        });
      } else if (entry && entry.tokenHash) {
        var staleKey = SESSION_KEY_PREFIX + String(entry.tokenHash);
        try { props.deleteProperty(staleKey); } catch (eStaleProp) {}
        if (cache) {
          try { cache.remove(staleKey); } catch (eStaleCache) {}
        }
      }
    }
    if (activeForUser.length >= MAX_SESSIONS_PER_USER) {
      activeForUser.sort(function(a, b) {
        return a.createdAt - b.createdAt;
      });
      var evictionFailures = 0;
      while (activeForUser.length >= MAX_SESSIONS_PER_USER) {
        var oldest = activeForUser[0];
        var oldKey = SESSION_KEY_PREFIX + oldest.tokenHash;
        var deletedFromProps = false;
        try {
          props.deleteProperty(oldKey);
          deletedFromProps = true;
        } catch (eDelProp) {
          console.error("Gagal menghapus sesi tertua saat eviction (" + oldKey + "): " + eDelProp);
        }
        if (deletedFromProps) {
          activeForUser.shift();
          if (cache) {
            try { cache.remove(oldKey); } catch (eDelCache) {}
          }
        } else {
          // AUTH-003: pertahankan entri di indeks dan batalkan penerbitan sesi baru agar batas sesi tidak dilanggar diam-diam.
          evictionFailures++;
          break;
        }
      }
      if (evictionFailures > 0) {
        return "";
      }
    }
    activeForUser.push({ tokenHash: tokenHash, createdAt: now, expiresAt: expiresAt });

    var persisted = false;
    var indexPersisted = false;
    try {
      props.setProperty(key, serialized);
      persisted = true;
      props.setProperty(indexKey, JSON.stringify(activeForUser));
      indexPersisted = true;
    } catch (ePropSet) {
      try {
        if (persisted && !indexPersisted) {
          try { props.deleteProperty(key); } catch (eRbFirst) {}
          persisted = false;
        }
        cleanupExpiredSessions_();
        props.setProperty(key, serialized);
        persisted = true;
        props.setProperty(indexKey, JSON.stringify(activeForUser));
        indexPersisted = true;
      } catch (ePropRetry) {
        if (persisted && !indexPersisted) {
          try { props.deleteProperty(key); } catch (eRbSecond) {}
        }
        console.error("Gagal menyimpan sesi ke ScriptProperties: " + ePropRetry);
        return null;
      }
    }

    if (cache) {
      try {
        cache.put(key, serialized, Math.min(21600, SESSION_TTL_SECONDS));
      } catch (eCachePut) {}
    }
    return token;
  } catch (eOuter) {
    console.error("Gagal mengelola indeks sesi: " + eOuter);
    return null;
  } finally {
    if (hasLock && lock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function lookupSessionByToken_(token) {
  var cleanToken = String(token || "").trim();
  if (!isValidSessionTokenFormat_(cleanToken)) {
    return { session: null, transient: false };
  }
  var key = getSessionStorageKey_(cleanToken);
  var legacyKey = SESSION_KEY_PREFIX + cleanToken;

  // ScriptProperties adalah sumber otoritatif: cache yang gagal dihapus saat logout tidak boleh menghidupkan ulang token.
  try {
    var props = PropertiesService.getScriptProperties();
    var rawSes = props.getProperty(key);
    if (rawSes) {
      var ses = JSON.parse(rawSes);
      if (ses && ses.expiresAt > Date.now()) {
        try {
          CacheService.getScriptCache().put(key, rawSes, Math.min(21600, SESSION_TTL_SECONDS));
        } catch (errCache) {}
        return { session: ses, transient: false };
      }
      props.deleteProperty(key);
      try {
        CacheService.getScriptCache().remove(key);
      } catch (errRm) {}
    } else {
      try {
        CacheService.getScriptCache().remove(key);
      } catch (errRmStale) {}
    }
    if (props.getProperty(legacyKey)) {
      props.deleteProperty(legacyKey);
    }
    try {
      CacheService.getScriptCache().remove(legacyKey);
    } catch (errRmLeg) {}
    return { session: null, transient: false };
  } catch (ePropRead) {
    console.error("Gangguan sementara saat membaca sesi: " + ePropRead);
    return { session: null, transient: true };
  }
}

function getSessionByToken(token) {
  return lookupSessionByToken_(token).session;
}

function revokeSessionToken(token) {
  var cleanToken = String(token || "").trim();
  if (!isValidSessionTokenFormat_(cleanToken)) return { ok: true, errors: [] };
  var errors = [];
  var tokenHash = cacheKeyHash_(cleanToken);
  var key = SESSION_KEY_PREFIX + tokenHash;
  var legacyKey = SESSION_KEY_PREFIX + cleanToken;
  var usernameToPrune = "";
  try {
    var cached = CacheService.getScriptCache().get(key);
    if (cached) {
      var parsedCached = JSON.parse(cached);
      if (parsedCached && parsedCached.username) usernameToPrune = parsedCached.username;
    }
  } catch (eReadCache) {
    errors.push("cache-read");
    console.error("Gagal membaca cache saat revoke sesi: " + eReadCache);
  }
  try {
    var cache = CacheService.getScriptCache();
    cache.remove(key);
    cache.remove(legacyKey);
  } catch (e) {
    errors.push("cache-remove");
    console.error("Gagal menghapus cache saat revoke sesi: " + e);
  }
  try {
    var props = PropertiesService.getScriptProperties();
    if (!usernameToPrune) {
      var raw = props.getProperty(key) || props.getProperty(legacyKey);
      if (raw) {
        var parsedRaw = JSON.parse(raw);
        if (parsedRaw && parsedRaw.username) usernameToPrune = parsedRaw.username;
      }
    }
    props.deleteProperty(key);
    props.deleteProperty(legacyKey);
    if (usernameToPrune) {
      var indexKey = getUserSessionIndexKey_(usernameToPrune);
      var entries = readUserSessionIndex_(props, indexKey);
      var remaining = [];
      for (var i = 0; i < entries.length; i++) {
        var eItem = entries[i];
        if (!eItem) continue;
        if (String(eItem.tokenHash || "") === tokenHash) continue;
        if (eItem.token && String(eItem.token) === cleanToken) continue;
        remaining.push(eItem);
      }
      if (remaining.length === 0) {
        props.deleteProperty(indexKey);
      } else {
        props.setProperty(indexKey, JSON.stringify(remaining));
      }
    }
  } catch (e) {
    errors.push("props-delete");
    console.error("Gagal menghapus sesi dari ScriptProperties: " + e);
  }
  return { ok: errors.length === 0, errors: errors };
}

function requireAuth(token, requiredRole, skipActivityWrite, preloadedLookup) {
  var lookup = preloadedLookup || lookupSessionByToken_(token);
  if (lookup.transient) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        message: "Layanan sesi sedang sibuk. Coba lagi sesaat."
      }
    };
  }
  var session = lookup.session;
  if (!session) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        authRequired: true,
        message: "Sesi login tidak valid atau telah berakhir. Silakan login kembali."
      }
    };
  }
  var authState = getCurrentUserAuthState_(session.username);
  if (authState.transient) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        message: "Layanan verifikasi akun sedang sibuk. Coba lagi sesaat."
      }
    };
  }
  var currentAuthVersion;
  try {
    currentAuthVersion = getUserAuthVersion_(session.username);
  } catch (eAuthVerReq) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        retryable: true,
        code: "AUTH_VERSION_UNAVAILABLE",
        message: "Layanan verifikasi sesi sedang terganggu. Coba lagi sesaat."
      }
    };
  }
  var hasStoredAuthVersion = Object.prototype.hasOwnProperty.call(session, "authVersion");
  var sessionAuthVersion = 0;
  // Hanya field authVersion yang benar-benar tidak ada (sesi lama) yang dianggap versi 0.
  // Nilai eksplisit apa pun (termasuk null) wajib lolos validasi safe integer non-negatif.
  if (hasStoredAuthVersion) {
    var isValidSessionAuthVersion = false;
    var parsedSessionAuthVersion = NaN;
    if (typeof session.authVersion === "number") {
      if (isStrictSafeNonNegInt_(session.authVersion)) {
        parsedSessionAuthVersion = session.authVersion;
        isValidSessionAuthVersion = true;
      }
    } else if (typeof session.authVersion === "string") {
      if (/^\d+$/.test(session.authVersion)) {
        var svNum = Number(session.authVersion);
        if (isStrictSafeNonNegInt_(svNum)) {
          parsedSessionAuthVersion = svNum;
          isValidSessionAuthVersion = true;
        }
      }
    }
    if (!isValidSessionAuthVersion) {
      revokeSessionToken(token);
      return {
        ok: false,
        response: {
          status: "error",
          success: false,
          authRequired: true,
          code: "SESSION_AUTH_VERSION_INVALID",
          message: "Sesi tidak valid. Silakan login kembali."
        }
      };
    }
    sessionAuthVersion = parsedSessionAuthVersion;
  }
  var currentStrictRole = parseStrictRoleGas_(authState.role);
  var sessionStrictRole = parseStrictRoleGas_(session.role);
  if (
    !authState.exists ||
    !currentStrictRole ||
    !sessionStrictRole ||
    currentStrictRole !== sessionStrictRole ||
    currentAuthVersion !== sessionAuthVersion
  ) {
    if (skipActivityWrite !== true) {
      revokeSessionToken(token);
    }
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        authRequired: true,
        message: "Hak akses atau status akun Anda telah berubah. Silakan login kembali."
      }
    };
  }
  if (requiredRole && String(session.role).toLowerCase() !== String(requiredRole).toLowerCase()) {
    return {
      ok: false,
      response: {
        status: "error",
        success: false,
        forbidden: true,
        message: "Akses ditolak. Fitur ini hanya dapat dijalankan oleh Admin."
      }
    };
  }
  if (skipActivityWrite === true) {
    return { ok: true, session: session };
  }
  return { ok: true, session: session, lastActive: touchUserActivity(session.username) };
}

function ambilDaftarUsers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var users = [];
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][0] || rows[i][1]) {
      users.push({
        id: String(rows[i][0] || (i < 1000 ? ("U" + ("00" + i).slice(-3)) : ("U" + String(i)))),
        username: String(rows[i][1] || ""),
        role: normalizeRoleGas_(rows[i][3]),
        namaLengkap: String(rows[i][4] || rows[i][1] || ""),
        lastActive: rows[i][5] instanceof Date
          ? Utilities.formatDate(rows[i][5], "Asia/Jakarta", "yyyy-MM-dd'T'HH:mm:ss'+07:00'")
          : String(rows[i][5] || "")
      });
    }
  }
  return {
    success: true,
    status: "success",
    users: users
  };
}

function tambahUserBaru(data) {
  var username = String(data.username || "").trim();
  var password = String(data.password || "");
  var namaLengkap = String(data.namaLengkap || "").trim();
  var role = parseStrictRoleGas_(data.role);

  if (!username || !password || !namaLengkap) {
    return {
      success: false,
      status: "error",
      message: "Username, password, dan nama lengkap wajib diisi."
    };
  }
  if (!role) {
    return {
      success: false,
      status: "error",
      message: "Role pengguna tidak valid. Gunakan: admin, petugas, atau pencatat."
    };
  }
  var pwCheck = validasiPasswordBaru_(password, username);
  if (!pwCheck.ok) {
    return {
      success: false,
      status: "error",
      message: pwCheck.message
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var maxNum = 0;
  var existingIdSet = {};

  for (var i = 1; i < rows.length; i++) {
    var existingId = String(rows[i][0] || "").trim();
    if (existingId) existingIdSet[existingId.toUpperCase()] = true;
    var matchNum = existingId.match(/\d+/);
    if (matchNum) {
      var n = parseInt(matchNum[0], 10);
      if (n > maxNum) maxNum = n;
    }
    var existingUsername = String(rows[i][1] || "").trim().toLowerCase();
    if (existingUsername && existingUsername === username.toLowerCase()) {
      return {
        success: false,
        status: "error",
        message: "Username '" + username + "' sudah digunakan."
      };
    }
  }

  // USER-001: jangan memotong digit setelah U999 dan pastikan ID belum terpakai.
  var nextUserNum = maxNum + 1;
  var newId = "U" + (nextUserNum < 1000 ? ("000" + nextUserNum).slice(-3) : String(nextUserNum));
  while (existingIdSet[newId.toUpperCase()]) {
    nextUserNum++;
    newId = "U" + (nextUserNum < 1000 ? ("000" + nextUserNum).slice(-3) : String(nextUserNum));
  }
  var hashedPass = hashPasswordGas(password);
  var nextRow = sheetUsers.getLastRow() + 1;
  sheetUsers.getRange(nextRow, 1, 1, 6).setNumberFormat("@").setValues([[
    newId,
    safeCell_(username),
    hashedPass,
    role,
    safeCell_(namaLengkap),
    ""
  ]]);
  SpreadsheetApp.flush();

  return {
    success: true,
    status: "success",
    message: "Pengguna '" + username + "' berhasil ditambahkan.",
    user: {
      id: newId,
      username: username,
      role: role,
      namaLengkap: namaLengkap,
      lastActive: ""
    },
    _audit: {
      entityType: "USER",
      entityId: newId,
      sebelum: "",
      sesudah: { id: newId, username: username, role: role, namaLengkap: namaLengkap },
      alasan: String(data.alasan || data.reason || "")
    }
  };
}

function revokeSessionsForUsername(username) {
  var targetUsername = String(username || "").trim().toLowerCase();
  if (!targetUsername) return { ok: true, authVersion: 0, errors: [] };
  var errors = [];
  // Naikkan authVersion lebih dulu agar sesi lama langsung ditolak di requireAuth walau penghapusan properti gagal.
  var nextVer = bumpUserAuthVersion_(targetUsername);
  if (nextVer < 0) {
    errors.push("auth-version-bump");
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var indexKey = getUserSessionIndexKey_(targetUsername);
    var entries = readUserSessionIndex_(props, indexKey);
    var cache = null;
    try {
      cache = CacheService.getScriptCache();
    } catch (eCache) {
      errors.push("cache-init");
      console.error("Gagal mengakses cache saat revoke semua sesi: " + eCache);
    }
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry) continue;
      if (entry.tokenHash) {
        var hashedKey = SESSION_KEY_PREFIX + String(entry.tokenHash);
        try { props.deleteProperty(hashedKey); } catch (eDelHashProp) {
          errors.push("props-del-hash");
          console.error("Gagal menghapus sesi hash dari ScriptProperties: " + eDelHashProp);
        }
        if (cache) {
          try { cache.remove(hashedKey); } catch (errHashCache) {
            errors.push("cache-del-hash");
            console.error("Gagal menghapus sesi hash dari cache: " + errHashCache);
          }
        }
      }
      if (entry.token) {
        var legacyKey = SESSION_KEY_PREFIX + String(entry.token);
        var legacyHashedKey = SESSION_KEY_PREFIX + cacheKeyHash_(String(entry.token));
        try { props.deleteProperty(legacyKey); } catch (eDelProp) {
          errors.push("props-del-legacy");
          console.error("Gagal menghapus sesi legacy: " + eDelProp);
        }
        try { props.deleteProperty(legacyHashedKey); } catch (eDelLegHashProp) {
          errors.push("props-del-legacy-hash");
          console.error("Gagal menghapus sesi legacy hash: " + eDelLegHashProp);
        }
        if (cache) {
          try { cache.remove(legacyKey); } catch (errCache) {
            errors.push("cache-del-legacy");
            console.error("Gagal menghapus sesi legacy dari cache: " + errCache);
          }
          try { cache.remove(legacyHashedKey); } catch (errLegHashCache) {
            errors.push("cache-del-legacy-hash");
            console.error("Gagal menghapus sesi legacy hash dari cache: " + errLegHashCache);
          }
        }
      }
    }
    props.deleteProperty(indexKey);
  } catch (e) {
    errors.push("revoke-all-failed");
    console.error("Gagal mencabut semua sesi pengguna: " + e);
  }
  return { ok: errors.length === 0, authVersion: nextVer, errors: errors };
}

function updateUserApi(data, session) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsernameInput = String(data.username || "").trim();
  var newPassword = data.newPassword !== undefined ? String(data.newPassword) : "";
  var roleRaw = String(data.role || data.newRole || "").trim().toLowerCase();

  if (!targetId && !targetUsernameInput) {
    return {
      success: false,
      status: "error",
      message: "ID atau Username pengguna wajib disertakan."
    };
  }

  if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      success: false,
      status: "error",
      message: "Password baru minimal " + MIN_PASSWORD_LENGTH + " karakter."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var adminCount = 0;

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = normalizeRoleGas_(rows[i][3]);
    if ((rowId || rowUser) && rowRole === "admin") {
      adminCount++;
    }
    var matchById = targetId && rowId && rowId.toLowerCase() === targetId.toLowerCase();
    var matchByUser = targetUsernameInput && rowUser && rowUser.toLowerCase() === targetUsernameInput.toLowerCase();
    if (foundRow === -1 && (matchById || matchByUser)) {
      foundRow = i + 1;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Pengguna tidak ditemukan di sheet USERS."
    };
  }

  var currentRowData = rows[foundRow - 1];
  var existingId = String(currentRowData[0] || "");
  var existingUsername = String(currentRowData[1] || "").trim();
  var existingRole = normalizeRoleGas_(currentRowData[3]);
  var existingNama = String(currentRowData[4] || existingUsername);

  if (session && (
    (existingId && String(session.id) === existingId) ||
    (existingUsername && String(session.username || "").toLowerCase() === existingUsername.toLowerCase())
  )) {
    return {
      success: false,
      status: "error",
      message: "Tidak dapat mengubah akun yang sedang digunakan login saat ini."
    };
  }

  var nextRole = existingRole;
  if (roleRaw) {
    var parsedNextRole = parseStrictRoleGas_(roleRaw);
    if (!parsedNextRole) {
      return {
        success: false,
        status: "error",
        message: "Role pengguna tidak valid. Gunakan: admin, petugas, atau pencatat."
      };
    }
    nextRole = parsedNextRole;
  }
  if (existingRole === "admin" && nextRole !== "admin" && adminCount <= 1) {
    return {
      success: false,
      status: "error",
      message: "Gagal mengubah role. Sistem harus memiliki minimal satu akun Admin."
    };
  }

  if (newPassword) {
    var updatePwCheck = validasiPasswordBaru_(newPassword, existingUsername);
    if (!updatePwCheck.ok) {
      return {
        success: false,
        status: "error",
        message: updatePwCheck.message
      };
    }
    var hashedPass = hashPasswordGas(newPassword);
    sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashedPass);
  }
  sheetUsers.getRange(foundRow, 4).setNumberFormat("@").setValue(nextRole);
  SpreadsheetApp.flush();
  clearUserRoleCache_(existingUsername);

  var updateRevokeRes = null;
  if (Boolean(newPassword) || nextRole !== existingRole) {
    updateRevokeRes = revokeSessionsForUsername(existingUsername);
  }

  var updateResp = {
    success: true,
    status: "success",
    message: (updateRevokeRes && !updateRevokeRes.ok)
      ? "Data pengguna '" + existingUsername + "' diperbarui, tetapi pencabutan sesi lama belum tuntas."
      : "Data pengguna '" + existingUsername + "' berhasil diperbarui.",
    user: {
      id: existingId,
      username: existingUsername,
      role: nextRole,
      namaLengkap: existingNama
    },
    _audit: {
      entityType: "USER",
      entityId: existingId || existingUsername,
      sebelum: { username: existingUsername, role: existingRole },
      sesudah: { username: existingUsername, role: nextRole, passwordChanged: Boolean(newPassword) },
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (updateRevokeRes && !updateRevokeRes.ok) {
    updateResp.sessionRevocationFailed = true;
    updateResp.revocationErrors = updateRevokeRes.errors;
    updateResp.sessionRevocationWarning = updateRevokeRes.authVersion < 0
      ? "authVersion dan pembersihan sesi lama gagal dipastikan. Segera coba Logout Paksa ulang."
      : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return updateResp;
}

function deleteUserApi(data, session) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsernameInput = String(data.username || "").trim();

  if (!targetId && !targetUsernameInput) {
    return {
      success: false,
      status: "error",
      message: "ID atau Username pengguna wajib disertakan."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var adminCount = 0;

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = normalizeRoleGas_(rows[i][3]);
    if ((rowId || rowUser) && rowRole === "admin") {
      adminCount++;
    }
    var matchById = targetId && rowId && rowId.toLowerCase() === targetId.toLowerCase();
    var matchByUser = targetUsernameInput && rowUser && rowUser.toLowerCase() === targetUsernameInput.toLowerCase();
    if (foundRow === -1 && (matchById || matchByUser)) {
      foundRow = i + 1;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Pengguna tidak ditemukan di sheet USERS."
    };
  }

  var targetRowData = rows[foundRow - 1];
  var targetUserId = String(targetRowData[0] || "");
  var targetUsername = String(targetRowData[1] || "").trim();
  var targetRole = normalizeRoleGas_(targetRowData[3]);

  if (session && (
    (targetUserId && String(session.id) === targetUserId) ||
    (targetUsername && String(session.username || "").toLowerCase() === targetUsername.toLowerCase())
  )) {
    return {
      success: false,
      status: "error",
      message: "Tidak dapat menghapus akun yang sedang aktif login."
    };
  }

  if (targetRole === "admin" && adminCount <= 1) {
    return {
      success: false,
      status: "error",
      message: "Penghapusan ditolak. Tidak boleh menghapus satu-satunya Admin di sistem."
    };
  }

  sheetUsers.deleteRow(foundRow);
  SpreadsheetApp.flush();
  clearUserRoleCache_(targetUsername);

  var deleteRevokeRes = revokeSessionsForUsername(targetUsername);

  var deleteResp = {
    success: true,
    status: "success",
    message: (deleteRevokeRes && !deleteRevokeRes.ok)
      ? "Pengguna '" + targetUsername + "' berhasil dihapus, tetapi pencabutan sesi lama belum tuntas."
      : "Pengguna '" + targetUsername + "' berhasil dihapus.",
    _audit: {
      entityType: "USER",
      entityId: targetUserId || targetUsername,
      sebelum: { id: targetUserId, username: targetUsername, role: targetRole },
      sesudah: "",
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (deleteRevokeRes && !deleteRevokeRes.ok) {
    deleteResp.sessionRevocationFailed = true;
    deleteResp.revocationErrors = deleteRevokeRes.errors;
    deleteResp.sessionRevocationWarning = deleteRevokeRes.authVersion < 0
      ? "authVersion dan pembersihan sesi lama gagal dipastikan."
      : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return deleteResp;
}

function forceLogoutUserApi_(data, actor) {
  var targetId = String(data.userId || data.id || "").trim();
  var targetUsername = String(data.username || "").trim();

  var sheet = ensureUsersSheet(SpreadsheetApp.getActiveSpreadsheet());
  var values = sheet.getDataRange().getValues();
  var rowIndex = -1;
  var foundUsername = "";
  var foundName = "";

  for (var i = 1; i < values.length; i++) {
    var rowId = String(values[i][0] || "").trim();
    var rowUser = String(values[i][1] || "").trim();
    if ((targetId && rowId === targetId) || (targetUsername && rowUser.toLowerCase() === targetUsername.toLowerCase())) {
      rowIndex = i + 1;
      foundUsername = rowUser;
      foundName = String(values[i][4] || values[i][3] || rowUser).trim();
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, status: "error", message: "Pengguna tidak ditemukan di sheet USERS." };
  }

  if (actor && foundUsername.toLowerCase() === String(actor.username || "").toLowerCase()) {
    return { success: false, status: "error", message: "Gunakan tombol Keluar di header untuk logout akun Anda sendiri." };
  }

  var forceRevokeRes = revokeSessionsForUsername(foundUsername);
  if (forceRevokeRes && !forceRevokeRes.ok && forceRevokeRes.authVersion < 0) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "SESSION_REVOCATION_FAILED",
      revocationErrors: forceRevokeRes.errors,
      message: "Gagal memutus sesi login \"" + foundName + "\" secara tuntas. Coba lagi sesaat."
    };
  }
  sheet.getRange(rowIndex, 6).setNumberFormat("@").setValue("Offline");
  clearUserActivityCache_(foundUsername);
  clearUserRoleCache_(foundUsername);
  SpreadsheetApp.flush();

  var forceResp = {
    success: true,
    status: "success",
    message: (forceRevokeRes && !forceRevokeRes.ok)
      ? "Sesi login \"" + foundName + "\" diputus melalui authVersion, tetapi pembersihan cache/properti sesi belum tuntas."
      : "Sesi login \"" + foundName + "\" berhasil diputus (Logout Paksa).",
    _audit: {
      entityType: "USER",
      entityId: targetId || foundUsername,
      sebelum: { username: foundUsername, status: "active" },
      sesudah: { username: foundUsername, status: "Offline" },
      alasan: String(data.alasan || data.reason || "")
    }
  };
  if (forceRevokeRes && !forceRevokeRes.ok) {
    forceResp.sessionRevocationFailed = true;
    forceResp.revocationErrors = forceRevokeRes.errors;
    forceResp.sessionRevocationWarning = "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
  }
  return forceResp;
}

function resetAllDataApi_(data, session) {
  var genericError = "Verifikasi gagal: Password Admin salah atau akses ditolak.";
  if (!session || String(session.role || "").trim().toLowerCase() !== "admin") {
    return {
      success: false,
      status: "error",
      forbidden: true,
      message: genericError
    };
  }

  var adminUsername = String((data && data.adminUsername) || "").trim();
  var adminPassword = String((data && data.adminPassword) || "");
  var sessionUsername = String(session.username || "").trim();
  if (!adminUsername || !adminPassword || !sessionUsername) {
    return { success: false, status: "error", message: genericError };
  }

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_RESET_FAIL_" + cacheKeyHash_(sessionUsername);
  var failState = getLoginFailState_(cache, failKey);
  if (failState.error) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RATE_LIMIT_UNAVAILABLE",
      message: "Layanan verifikasi sedang terganggu. Silakan coba lagi sesaat."
    };
  }
  var nowMs = Date.now();
  if (failState.lockedUntil > nowMs) {
    var waitSec = Math.max(1, Math.ceil((failState.lockedUntil - nowMs) / 1000));
    return {
      success: false,
      status: "error",
      rateLimited: true,
      retryAfterSeconds: waitSec,
      message: genericError + " Coba lagi dalam " + formatLockoutWait_(waitSec) + "."
    };
  }

  if (adminUsername.toLowerCase() !== sessionUsername.toLowerCase()) {
    var failResUserMismatch = recordReauthFailure_(cache, failKey);
    if (failResUserMismatch && failResUserMismatch.transient) {
      return buildReauthRateLimitUnavailableResponse_(failResUserMismatch);
    }
    if (failResUserMismatch && failResUserMismatch.limited && failResUserMismatch.waitSeconds > 0) {
      return {
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: failResUserMismatch.waitSeconds,
        message: genericError + " Coba lagi dalam " + formatLockoutWait_(failResUserMismatch.waitSeconds) + "."
      };
    }
    return { success: false, status: "error", message: genericError };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var verifiedRow = null;

  for (var i = 1; i < rows.length; i++) {
    var rowUser = String(rows[i][1] || "").trim();
    var rowRole = String(rows[i][3] || "").trim().toLowerCase();
    if (rowUser && rowUser.toLowerCase() === adminUsername.toLowerCase()) {
      if (rowRole === "admin" && verifyPasswordGas(adminPassword, rows[i][2])) {
        verifiedRow = {
          username: rowUser,
          rowNumber: i + 1,
          storedRaw: String(rows[i][2] || "").trim()
        };
      }
      break;
    }
  }

  if (!verifiedRow) {
    constantTimeEquals_(
      hashPasswordSaltedGas_(adminPassword, "00000000000000000000000000000000", PASSWORD_HASH_ITERATIONS),
      PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000"
    );
    var failRes = recordReauthFailure_(cache, failKey);
    if (failRes && failRes.transient) {
      return buildReauthRateLimitUnavailableResponse_(failRes);
    }
    if (failRes && failRes.limited && failRes.waitSeconds > 0) {
      return {
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: failRes.waitSeconds,
        message: genericError + " Coba lagi dalam " + formatLockoutWait_(failRes.waitSeconds) + "."
      };
    }
    return { success: false, status: "error", message: genericError };
  }

  try {
    cache.remove(failKey);
  } catch (eClearFail) {}

  if (data && data.verifyOnly === true) {
    return {
      success: true,
      status: "success",
      verified: true,
      message: "Password Admin terverifikasi."
    };
  }

  // Tingkatkan format hash lama (sha256: / PBKDF2 lama) di sheet USERS setelah verifikasi berhasil
  var resetHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
  if (verifiedRow.storedRaw && verifiedRow.storedRaw.indexOf(resetHashPrefix) !== 0) {
    sheetUsers.getRange(verifiedRow.rowNumber, 3).setNumberFormat("@").setValue(hashPasswordGas(adminPassword));
  }

  // WAJIB: Buat backup Google Drive (dengan kolom password USERS disamarkan) sebelum mengosongkan data
  var stampResetBackup = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
  var resetBackupName = "BACKUP_AIR_" + stampResetBackup;
  var resetBackupFile = null;
  try {
    resetBackupFile = typeof buatBackupSpreadsheet_ === "function"
      ? buatBackupSpreadsheet_(ss, resetBackupName, "Reset")
      : DriveApp.getFileById(ss.getId()).makeCopy(resetBackupName);
    bersihkanSheetUsersPadaBackup_(resetBackupFile);
  } catch (errResetBackup) {
    if (resetBackupFile && resetBackupFile.setTrashed) {
      try { resetBackupFile.setTrashed(true); } catch (eTrashBackup) {}
    }
    return {
      success: false,
      status: "error",
      message: "Reset data dibatalkan karena gagal membuat backup Google Drive yang aman (" + errResetBackup + ")."
    };
  }
  try {
    bersihkanBackupDriveLama_(MAX_DRIVE_BACKUPS, MAX_DAILY_BACKUP_DAYS);
  } catch (errResetCleanup) {
    console.error("Gagal membersihkan backup lama: " + errResetCleanup);
  }

  var resetSummary = resetSemuaDataOperasional_(ss);
  return {
    success: true,
    status: "success",
    message: "Seluruh data operasional berhasil direset total.",
    backupName: resetBackupName,
    clearedSheets: resetSummary.clearedSheets,
    _audit: {
      entityType: "SYSTEM",
      entityId: ss.getId(),
      sebelum: resetSummary.beforeCounts,
      sesudah: "RESET_ALL_DATA",
      alasan: "Reset data operasional via aplikasi web",
      meta: {
        adminUsername: verifiedRow.username,
        backupName: resetBackupName,
        clearedSheets: resetSummary.clearedSheets
      }
    }
  };
}

function changeOwnPasswordApi_(data, session, currentToken) {
  if (!session || !session.username) {
    return {
      success: false,
      status: "error",
      authRequired: true,
      message: "Sesi login tidak valid. Silakan login kembali."
    };
  }

  var currentPassword = String(
    data && data.currentPassword !== undefined
      ? data.currentPassword
      : (data && data.oldPassword !== undefined ? data.oldPassword : "")
  );
  var newPassword = String(
    data && data.newPassword !== undefined
      ? data.newPassword
      : (data && data.password !== undefined ? data.password : "")
  );

  var cache = CacheService.getScriptCache();
  var failKey = "AIR_CHGPW_FAIL_" + cacheKeyHash_(session.username);
  var failState = getLoginFailState_(cache, failKey);
  if (failState.error) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "RATE_LIMIT_UNAVAILABLE",
      message: "Layanan verifikasi sedang terganggu. Silakan coba lagi sesaat."
    };
  }
  var nowMs = Date.now();
  if (failState.lockedUntil > nowMs) {
    var waitSec = Math.max(1, Math.ceil((failState.lockedUntil - nowMs) / 1000));
    return {
      success: false,
      status: "error",
      rateLimited: true,
      retryAfterSeconds: waitSec,
      message: "Terlalu banyak percobaan gagal mengganti password. Coba lagi dalam " + formatLockoutWait_(waitSec) + "."
    };
  }

  if (!currentPassword || !newPassword) {
    return {
      success: false,
      status: "error",
      message: "Password saat ini dan password baru wajib diisi."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetUsers = ensureUsersSheet(ss);
  var rows = sheetUsers.getDataRange().getValues();
  var foundRow = -1;
  var sessionUsernameLower = String(session.username || "").trim().toLowerCase();
  var sessionId = String(session.id || "").trim();

  for (var i = 1; i < rows.length; i++) {
    var rowId = String(rows[i][0] || "").trim();
    var rowUser = String(rows[i][1] || "").trim();
    if (
      (rowUser && rowUser.toLowerCase() === sessionUsernameLower) ||
      (sessionId && rowId && rowId === sessionId)
    ) {
      foundRow = i + 1;
      break;
    }
  }

  if (foundRow === -1) {
    return {
      success: false,
      status: "error",
      message: "Akun pengguna tidak ditemukan."
    };
  }

  var rowData = rows[foundRow - 1];
  var existingId = String(rowData[0] || sessionId || "");
  var existingUsername = String(rowData[1] || session.username || "").trim();
  var storedPass = rowData[2];
  var existingRole = normalizeRoleGas_(rowData[3]);
  var existingNama = String(rowData[4] || session.namaLengkap || existingUsername);

  if (!verifyPasswordGas(currentPassword, storedPass)) {
    var failRes = recordReauthFailure_(cache, failKey);
    if (failRes && failRes.transient) {
      return buildReauthRateLimitUnavailableResponse_(failRes);
    }
    if (failRes && failRes.limited && failRes.waitSeconds > 0) {
      return {
        success: false,
        status: "error",
        rateLimited: true,
        retryAfterSeconds: failRes.waitSeconds,
        message: "Terlalu banyak percobaan gagal mengganti password. Coba lagi dalam " + formatLockoutWait_(failRes.waitSeconds) + "."
      };
    }
    return {
      success: false,
      status: "error",
      message: "Password saat ini salah."
    };
  }

  var pwCheck = validasiPasswordBaru_(newPassword, existingUsername);
  if (!pwCheck.ok) {
    return {
      success: false,
      status: "error",
      message: pwCheck.message
    };
  }

  if (newPassword === currentPassword) {
    return {
      success: false,
      status: "error",
      message: "Password baru harus berbeda dari password saat ini."
    };
  }

  sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashPasswordGas(newPassword));
  SpreadsheetApp.flush();

  try {
    cache.remove(failKey);
    cache.remove("AIR_LOGIN_FAIL_" + cacheKeyHash_(existingUsername));
  } catch (eClearFail) {}

  // Putus seluruh sesi lama (termasuk perangkat lain) lalu terbitkan token sesi baru untuk perangkat ini
  var pwRevokeAllRes = revokeSessionsForUsername(existingUsername);
  var pwRevokeCurRes = currentToken ? revokeSessionToken(currentToken) : { ok: true, errors: [] };
  var pwRevokeErrors = []
    .concat(pwRevokeAllRes && Array.isArray(pwRevokeAllRes.errors) ? pwRevokeAllRes.errors : [])
    .concat(pwRevokeCurRes && Array.isArray(pwRevokeCurRes.errors) ? pwRevokeCurRes.errors : []);
  var pwRevokeFailed = pwRevokeErrors.length > 0;
  var nextToken = createSessionToken({
    id: existingId,
    username: existingUsername,
    role: existingRole,
    namaLengkap: existingNama
  }, true);

  var changePwResp = {
    success: true,
    status: "success",
    token: nextToken || "",
    reloginRequired: !nextToken,
    message: pwRevokeFailed
      ? (nextToken
        ? "Password berhasil diperbarui, tetapi pencabutan sebagian sesi lama belum tuntas."
        : "Password berhasil diperbarui, tetapi pencabutan sebagian sesi lama belum tuntas. Silakan login kembali.")
      : (nextToken
        ? "Password berhasil diperbarui."
        : "Password berhasil diperbarui. Silakan login kembali."),
    _audit: {
      entityType: "USER",
      entityId: existingId || existingUsername,
      sebelum: { username: existingUsername },
      sesudah: { username: existingUsername, passwordChanged: true, selfService: true },
      alasan: "Ganti password mandiri"
    }
  };
  if (pwRevokeFailed) {
    changePwResp.sessionRevocationFailed = true;
    changePwResp.revocationErrors = pwRevokeErrors;
    changePwResp.sessionRevocationWarning = (pwRevokeAllRes && pwRevokeAllRes.authVersion < 0)
      ? "authVersion dan pembersihan sesi lama gagal dipastikan."
      : "Sebagian pembersihan cache/properti sesi lama gagal.";
  }
  return changePwResp;
}

// -------------------------------------------------------------
// MANAJEMEN PELANGGAN
// -------------------------------------------------------------

function addCustomerApi(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var id = String(data.id || "").trim();
  var nama = String(data.nama || "").trim();
  var maxMeterAdd = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
  var hasMeterAwalInput = data.meterAwal !== undefined && data.meterAwal !== null && String(data.meterAwal).trim() !== "";
  if (hasMeterAwalInput) {
    var parsedMeterAwalAdd = Number(data.meterAwal);
    if (typeof data.meterAwal === "boolean" || typeof data.meterAwal === "object" || !isFinite(parsedMeterAwalAdd) || parsedMeterAwalAdd < 0 || parsedMeterAwalAdd > maxMeterAdd) {
      return { success: false, status: "error", message: "Meter awal harus berupa angka valid (0 - " + maxMeterAdd.toLocaleString("id-ID") + ")." };
    }
  }
  var hasTunggakanInput = data.tunggakan !== undefined && data.tunggakan !== null && String(data.tunggakan).trim() !== "";
  if (hasTunggakanInput) {
    var parsedTunggakanAdd = Number(data.tunggakan);
    if (typeof data.tunggakan === "boolean" || typeof data.tunggakan === "object" || !isFinite(parsedTunggakanAdd) || parsedTunggakanAdd < 0) {
      return { success: false, status: "error", message: "Tunggakan awal harus berupa angka valid >= 0." };
    }
  }
  var meterAwal = hasMeterAwalInput ? Number(data.meterAwal) : 0;
  var tunggakan = hasTunggakanInput ? Number(data.tunggakan) : 0;

  if (!id || !nama) return { success: false, status: "error", message: "ID dan Nama wajib diisi." };
  if (!sheetPelanggan || !sheetInput) throw new Error("Sheet DATA PELANGGAN atau INPUT METER belum dibuat.");

  var customers = sheetPelanggan.getDataRange().getValues();
  for (var i = 1; i < customers.length; i++) {
    if (String(customers[i][0]).trim().toUpperCase() === id.toUpperCase()) {
      if (String(customers[i][1]).trim() === nama &&
          (Number(customers[i][2]) || 0) === meterAwal &&
          (Number(customers[i][3]) || 0) === tunggakan) {
        var existingInputRows = sheetInput.getDataRange().getValues();
        var hasMeterRow = false;
        for (var mr = 1; mr < existingInputRows.length; mr++) {
          if (String(existingInputRows[mr][0]).trim().toUpperCase() === id.toUpperCase()) {
            hasMeterRow = true;
            break;
          }
        }
        if (!hasMeterRow) {
          var repairRow = -1;
          var repairAppended = false;
          try {
            repairRow = sheetInput.getLastRow() + 1;
            sheetInput.getRange(repairRow, 1).setNumberFormat("@");
            sheetInput.getRange(repairRow, 1, 1, 10).setValues([[
              safeCell_(id),
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
              "",
              '=IF(D' + repairRow + '=""; ""; MAX(0; D' + repairRow + '-C' + repairRow + '))',
              '=SETTING!$B$1',
              '=IF(E' + repairRow + '=""; ""; E' + repairRow + '*F' + repairRow + ')',
              '=IFERROR(VLOOKUP(A' + repairRow + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
              '=IF(G' + repairRow + '=""; H' + repairRow + '; G' + repairRow + '+H' + repairRow + ')',
              '=IF(D' + repairRow + '=""; IF(H' + repairRow + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + repairRow + '<=0; IF(H' + repairRow + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))'
            ]]);
            repairAppended = true;
            if (typeof ensureLaporanRowCapacity_ === "function") {
              ensureLaporanRowCapacity_(ss, repairRow);
            }
            SpreadsheetApp.flush();
          } catch (errRepairCust) {
            var repairRbErrors = [];
            if (repairAppended && repairRow > 1) {
              try { sheetInput.deleteRow(repairRow); } catch (eRbRepInp) { repairRbErrors.push("INPUT METER: " + eRbRepInp); }
            }
            try { SpreadsheetApp.flush(); } catch (eRbRepFlush) {}
            return {
              success: false,
              status: "error",
              code: "ADD_CUSTOMER_REPAIR_FAILED",
              rollbackSucceeded: repairRbErrors.length === 0,
              message: repairRbErrors.length === 0
                ? "Gagal memulihkan baris INPUT METER pelanggan (" + errRepairCust + "). Baris parsial telah dibatalkan; silakan coba lagi."
                : "Gagal memulihkan baris INPUT METER pelanggan (" + errRepairCust + ") dan pemulihan sebagian gagal (" + repairRbErrors.join("; ") + ")."
            };
          }
        }
        return { success: true, alreadyProcessed: true, status: "success", message: "Pelanggan sudah tersimpan." };
      }
      return { success: false, status: "error", message: "ID Pelanggan sudah ada." };
    }
  }

  var status = tunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
  var custNewRow = -1;
  var inputNewRow = -1;
  var custAppended = false;
  var inputAppended = false;
  try {
    custNewRow = sheetPelanggan.getLastRow() + 1;
    sheetPelanggan.getRange(custNewRow, 1).setNumberFormat("@");
    sheetPelanggan.getRange(custNewRow, 1, 1, 5).setValues([[safeCell_(id), safeCell_(nama), meterAwal, tunggakan, status]]);
    custAppended = true;

    inputNewRow = sheetInput.getLastRow() + 1;
    sheetInput.getRange(inputNewRow, 1).setNumberFormat("@");
    sheetInput.getRange(inputNewRow, 1, 1, 10).setValues([[
      safeCell_(id),
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
      "",
      '=IF(D' + inputNewRow + '=""; ""; MAX(0; D' + inputNewRow + '-C' + inputNewRow + '))',
      '=SETTING!$B$1',
      '=IF(E' + inputNewRow + '=""; ""; E' + inputNewRow + '*F' + inputNewRow + ')',
      '=IFERROR(VLOOKUP(A' + inputNewRow + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
      '=IF(G' + inputNewRow + '=""; H' + inputNewRow + '; G' + inputNewRow + '+H' + inputNewRow + ')',
      '=IF(D' + inputNewRow + '=""; IF(H' + inputNewRow + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + inputNewRow + '<=0; IF(H' + inputNewRow + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))'
    ]]);
    inputAppended = true;
    if (typeof ensureLaporanRowCapacity_ === "function") {
      ensureLaporanRowCapacity_(ss, inputNewRow);
    }
    SpreadsheetApp.flush();
  } catch (errAddCust) {
    var addRbErrors = [];
    if (inputAppended && inputNewRow > 1) {
      try { sheetInput.deleteRow(inputNewRow); } catch (eRbAddInp) { addRbErrors.push("INPUT METER: " + eRbAddInp); }
    }
    if (custAppended && custNewRow > 1) {
      try { sheetPelanggan.deleteRow(custNewRow); } catch (eRbAddCust) { addRbErrors.push("DATA PELANGGAN: " + eRbAddCust); }
    }
    try { SpreadsheetApp.flush(); } catch (eRbAddFlush) {}
    return {
      success: false,
      status: "error",
      code: "ADD_CUSTOMER_FAILED",
      rollbackSucceeded: addRbErrors.length === 0,
      message: addRbErrors.length === 0
        ? "Gagal menambahkan pelanggan ke sheet (" + errAddCust + "). Seluruh baris parsial telah dipulihkan."
        : "Gagal menambahkan pelanggan (" + errAddCust + ") dan pemulihan sebagian gagal (" + addRbErrors.join("; ") + ")."
    };
  }
  return {
    success: true,
    status: "success",
    message: "Pelanggan ditambahkan ke server.",
    _audit: {
      entityType: "CUSTOMER",
      entityId: id,
      sebelum: "",
      sesudah: { id: id, nama: nama, meterAwal: meterAwal, tunggakan: tunggakan, status: status },
      alasan: String(data.alasan || data.reason || "")
    }
  };
}

function deleteCustomerApi(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");
  var id = String((data && (data.id || data.idPelanggan)) || "").trim();
  if (!id) return { success: false, status: "error", message: "ID kosong." };
  if (!sheetPelanggan || !sheetInput) throw new Error("Sheet DATA PELANGGAN atau INPUT METER belum dibuat.");

  var targetId = id.toUpperCase();
  var customers = sheetPelanggan.getDataRange().getValues();
  var custRow = -1;
  var deletedSnapshot = "";
  var tunggakan = 0;
  for (var i = customers.length - 1; i >= 1; i--) {
    if (String(customers[i][0]).trim().toUpperCase() === targetId) {
      custRow = i + 1;
      tunggakan = Math.max(0, Number(customers[i][3]) || 0);
      deletedSnapshot = {
        id: String(customers[i][0]),
        nama: String(customers[i][1]),
        meterAwal: Number(customers[i][2]) || 0,
        tunggakan: tunggakan,
        status: String(customers[i][4] || "")
      };
      break;
    }
  }

  var meterRows = sheetInput.getDataRange().getValues();
  var meterRow = -1;
  var hasRecordedMeter = false;
  for (var j = meterRows.length - 1; j >= 1; j--) {
    if (String(meterRows[j][0]).trim().toUpperCase() === targetId) {
      meterRow = j + 1;
      hasRecordedMeter = meterRows[j][3] !== "" && meterRows[j][3] !== null && meterRows[j][3] !== undefined;
      break;
    }
  }

  if (custRow === -1 && meterRow === -1) {
    var sheetRevAlready = ss.getSheetByName("PENGAJUAN_REVISI");
    if (sheetRevAlready && sheetRevAlready.getLastRow() >= 2 && sheetRevAlready.getMaxColumns() >= 16) {
      var revAlreadyRows = sheetRevAlready.getRange(2, 1, sheetRevAlready.getLastRow() - 1, 16).getValues();
      var rejectAlreadyTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var revAlreadyChanged = false;
      for (var raIdx = 0; raIdx < revAlreadyRows.length; raIdx++) {
        var raTarget = String(revAlreadyRows[raIdx][3] || "").trim().toUpperCase();
        var raStatus = String(revAlreadyRows[raIdx][12] || "").trim().toUpperCase();
        if (raTarget === targetId && raStatus === "PENDING") {
          var raRowNum = raIdx + 2;
          sheetRevAlready.getRange(raRowNum, 13, 1, 4).setValues([[
            "REJECTED",
            "Sistem",
            rejectAlreadyTs,
            "Ditolak otomatis karena data pelanggan telah dihapus"
          ]]);
          sheetRevAlready.getRange(raRowNum, 15).setNumberFormat("@").setValue(rejectAlreadyTs);
          revAlreadyChanged = true;
        }
      }
      if (revAlreadyChanged) SpreadsheetApp.flush();
    }
    return {
      success: true,
      alreadyProcessed: true,
      status: "success",
      message: "Pelanggan sudah tidak ada."
    };
  }

  var sheetSetting = ss.getSheetByName("SETTING");
  var activePeriod = sheetSetting ? formatPeriodeSheet(sheetSetting.getRange("B3").getValue()) : "";
  var activeMonthKey = activePeriod ? periodToMonthKeySheet(activePeriod) : "";
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var hasActiveTxThisMonth = false;
  if (sheetRiwayat && activeMonthKey) {
    var txRows = sheetRiwayat.getDataRange().getValues();
    for (var t = 1; t < txRows.length; t++) {
      if (String(txRows[t][2] || "").trim().toUpperCase() !== targetId) continue;
      var mth = String(txRows[t][6] || "").trim().toUpperCase();
      if (mth === "DIBATALKAN" || mth.indexOf("REVISI") === 0) continue;
      if (getTxMonthKeySheet(txRows[t][1], txRows[t][0]) === activeMonthKey) {
        hasActiveTxThisMonth = true;
        break;
      }
    }
  }

  var reasons = [];
  if (tunggakan > 0) reasons.push("tunggakan aktif (Rp " + tunggakan + ")");
  if (hasRecordedMeter) reasons.push("catatan meter bulan berjalan sudah terisi");
  if (hasActiveTxThisMonth) reasons.push("transaksi aktif pada periode " + activePeriod);

  var isForce = Boolean(data && data.force === true);
  var cleanAlasan = String((data && (data.alasan || data.reason)) || "").trim();
  if (reasons.length > 0 && (!isForce || cleanAlasan.length < 15)) {
    return {
      success: false,
      status: "error",
      code: "DELETE_PROTECTED",
      reasons: reasons,
      message: "Pelanggan tidak dapat dihapus karena masih memiliki " + reasons.join(", ") +
        ". Aktifkan hapus paksa dan isi alasan minimal 15 karakter."
    };
  }

  var custRowSnapshot = null;
  var custFormatsSnapshot = null;
  var meterRowSnapshot = null;
  var meterFormulasSnapshot = null;
  var meterFormatsSnapshot = null;
  var oldFotoRef = "";
  if (custRow !== -1) {
    var custCols = Math.max(1, sheetPelanggan.getLastColumn());
    var custRangeSnap = sheetPelanggan.getRange(custRow, 1, 1, custCols);
    custRowSnapshot = custRangeSnap.getValues()[0];
    try {
      custFormatsSnapshot = custRangeSnap.getNumberFormats()[0];
    } catch (eCapCustFmt) {
      custFormatsSnapshot = null;
    }
  }
  if (meterRow !== -1) {
    var meterCols = Math.max(1, sheetInput.getLastColumn());
    var meterRangeSnap = sheetInput.getRange(meterRow, 1, 1, meterCols);
    meterRowSnapshot = meterRangeSnap.getValues()[0];
    try {
      meterFormulasSnapshot = meterRangeSnap.getFormulas()[0];
    } catch (eCapMeterF) {
      meterFormulasSnapshot = null;
    }
    try {
      meterFormatsSnapshot = meterRangeSnap.getNumberFormats()[0];
    } catch (eCapMeterFmt) {
      meterFormatsSnapshot = null;
    }
    if (sheetInput.getMaxColumns() >= 11 && meterCols >= 11) {
      oldFotoRef = sheetInput.getRange(meterRow, 11).getValue();
    }
  }

  var deleted = false;
  var custDeleted = false;
  var meterDeleted = false;
  var modifiedRevRows = [];
  try {
    if (custRow !== -1) {
      sheetPelanggan.deleteRow(custRow);
      custDeleted = true;
      deleted = true;
    }
    if (meterRow !== -1) {
      sheetInput.deleteRow(meterRow);
      meterDeleted = true;
      deleted = true;
    }
    if (deleted) {
      var sheetRev = ss.getSheetByName("PENGAJUAN_REVISI");
      if (sheetRev && sheetRev.getLastRow() >= 2 && sheetRev.getMaxColumns() >= 16) {
        var revLastRow = sheetRev.getLastRow();
        var revRows = sheetRev.getRange(2, 1, revLastRow - 1, 16).getValues();
        var rejectTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
        for (var rIdx = 0; rIdx < revRows.length; rIdx++) {
          var rTarget = String(revRows[rIdx][3] || "").trim().toUpperCase();
          var rStatus = String(revRows[rIdx][12] || "").trim().toUpperCase();
          if (rTarget === targetId && rStatus === "PENDING") {
            var sheetRowNum = rIdx + 2;
            var prevCol15Fmt = "";
            try {
              prevCol15Fmt = sheetRev.getRange(sheetRowNum, 15).getNumberFormat();
            } catch (eCapRevFmt) {}
            modifiedRevRows.push({
              rowNum: sheetRowNum,
              vals: [
                revRows[rIdx][12],
                revRows[rIdx][13],
                revRows[rIdx][14],
                revRows[rIdx][15]
              ],
              col15Format: prevCol15Fmt
            });
            sheetRev.getRange(sheetRowNum, 13, 1, 4).setValues([[
              "REJECTED",
              "Sistem",
              rejectTs,
              "Ditolak otomatis karena data pelanggan telah dihapus"
            ]]);
            sheetRev.getRange(sheetRowNum, 15).setNumberFormat("@").setValue(rejectTs);
          }
        }
      }
    }
    SpreadsheetApp.flush();
  } catch (errDelCust) {
    var delRbErrors = [];
    // Kembalikan perubahan status PENGAJUAN_REVISI ke kondisi semula
    if (modifiedRevRows.length > 0) {
      var sheetRevRb = ss.getSheetByName("PENGAJUAN_REVISI");
      if (sheetRevRb) {
        for (var rv = modifiedRevRows.length - 1; rv >= 0; rv--) {
          var revSnap = modifiedRevRows[rv];
          try {
            sheetRevRb.getRange(revSnap.rowNum, 13, 1, 4).setValues([revSnap.vals]);
            if (revSnap.col15Format) {
              try {
                sheetRevRb.getRange(revSnap.rowNum, 15).setNumberFormat(revSnap.col15Format);
              } catch (eRbRevFmt) {}
            }
          } catch (eRbRev) {
            delRbErrors.push("PENGAJUAN_REVISI baris " + revSnap.rowNum + ": " + eRbRev);
          }
        }
      } else {
        delRbErrors.push("PENGAJUAN_REVISI tidak ditemukan saat rollback");
      }
    }
    var restoreRowAtPosition_ = function(sheet, origRowNum, valuesArr, formulasArr, formatsArr) {
      var colsCount = valuesArr.length;
      var payload = [];
      for (var rc = 0; rc < colsCount; rc++) {
        var fm = formulasArr && formulasArr[rc];
        payload.push(fm ? fm : valuesArr[rc]);
      }
      var targetRowNum;
      if (typeof sheet.insertRowBefore === "function" && origRowNum <= sheet.getLastRow()) {
        sheet.insertRowBefore(origRowNum);
        targetRowNum = origRowNum;
      } else {
        sheet.appendRow(payload);
        targetRowNum = sheet.getLastRow();
      }
      var targetRange = sheet.getRange(targetRowNum, 1, 1, colsCount);
      targetRange.setValues([payload]);
      if (formatsArr && formatsArr.length === colsCount) {
        try {
          if (typeof targetRange.setNumberFormats === "function") {
            targetRange.setNumberFormats([formatsArr]);
          }
        } catch (eRbFmts) {}
      }
      try {
        sheet.getRange(targetRowNum, 1).setNumberFormat("@").setValue(valuesArr[0]);
      } catch (eRbIdFmt) {}
    };
    if (custDeleted && custRowSnapshot) {
      try {
        restoreRowAtPosition_(sheetPelanggan, custRow, custRowSnapshot, null, custFormatsSnapshot);
      } catch (eRbDelCust) {
        delRbErrors.push("DATA PELANGGAN: " + eRbDelCust);
      }
    }
    if (meterDeleted && meterRowSnapshot) {
      try {
        restoreRowAtPosition_(sheetInput, meterRow, meterRowSnapshot, meterFormulasSnapshot, meterFormatsSnapshot);
      } catch (eRbDelMeter) {
        delRbErrors.push("INPUT METER: " + eRbDelMeter);
      }
    }
    try { SpreadsheetApp.flush(); } catch (eFlushDelRb) {}
    return {
      success: false,
      status: "error",
      code: "DELETE_CUSTOMER_FAILED",
      rollbackSucceeded: delRbErrors.length === 0,
      message: delRbErrors.length === 0
        ? "Penghapusan pelanggan gagal (" + errDelCust + "). Seluruh data pelanggan, meter, dan status pengajuan revisi telah dipulihkan ke posisi semula."
        : "Penghapusan pelanggan gagal (" + errDelCust + ") dan pemulihan sebagian gagal (" + delRbErrors.join("; ") + "). Segera periksa integritas sheet."
    };
  }

  // Hapus foto Drive HANYA setelah seluruh penghapusan sheet & flush berhasil
  var photoDeleteWarning = "";
  var photoDeleteError = "";
  var photoQueueFailed = false;
  if (deleted && oldFotoRef && typeof hapusFotoMeterDrive_ === "function") {
    try {
      var delPhotoRes = hapusFotoMeterDrive_(oldFotoRef);
      if (!delPhotoRes || delPhotoRes.ok === false) {
        photoDeleteError = (delPhotoRes && delPhotoRes.error) || "Gagal menghapus foto lama dari Drive.";
        var delQueuedOk = false;
        if (typeof enqueueFailedPhotoCleanup_ === "function") {
          delQueuedOk = !!enqueueFailedPhotoCleanup_(oldFotoRef, id, "deleteCustomer", photoDeleteError);
        }
        photoQueueFailed = !delQueuedOk;
        photoDeleteWarning = delQueuedOk
          ? "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan telah masuk antrean pembersihan."
          : "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
      }
    } catch (eDelFoto) {
      photoDeleteError = String((eDelFoto && eDelFoto.message) || eDelFoto);
      var delQueuedOkCatch = false;
      if (typeof enqueueFailedPhotoCleanup_ === "function") {
        delQueuedOkCatch = !!enqueueFailedPhotoCleanup_(oldFotoRef, id, "deleteCustomer", photoDeleteError);
      }
      photoQueueFailed = !delQueuedOkCatch;
      photoDeleteWarning = delQueuedOkCatch
        ? "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan telah masuk antrean pembersihan."
        : "Pelanggan berhasil dihapus, tetapi foto meter gagal dihapus dari Drive dan gagal masuk antrean pembersihan. Hapus manual dari Drive atau periksa ScriptProperties.";
    }
  }

  var delAuditMeta = { force: isForce, reasons: reasons };
  if (photoDeleteError) {
    delAuditMeta.photoDeleteFailed = true;
    delAuditMeta.photoDeleteError = photoDeleteError;
    if (photoQueueFailed) {
      delAuditMeta.photoQueueFailed = true;
    }
  }
  var delResponse = {
    success: true,
    alreadyProcessed: !deleted,
    status: "success",
    message: deleted ? "Pelanggan dihapus." : "Pelanggan sudah tidak ada.",
    _audit: deleted ? {
      entityType: "CUSTOMER",
      entityId: id,
      sebelum: deletedSnapshot,
      sesudah: "",
      alasan: cleanAlasan,
      meta: delAuditMeta
    } : undefined
  };
  if (photoDeleteWarning) {
    delResponse.photoDeleteWarning = photoDeleteWarning;
    if (photoQueueFailed) {
      delResponse.photoQueueError = true;
    }
  }
  return delResponse;
}

function updateCustomerApi(data) {
  var alasanCheck = typeof validasiAlasanMin_ === "function"
    ? validasiAlasanMin_(data && (data.alasan || data.reason), 5, "Alasan perubahan data pelanggan")
    : (String((data && (data.alasan || data.reason)) || "").trim().length >= 5
      ? { ok: true, value: String(data.alasan || data.reason).trim() }
      : { ok: false, message: "Alasan perubahan data pelanggan wajib diisi minimal 5 karakter." });
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var id = String(data.id || "").trim();
  if (!id) return { success: false, status: "error", message: "ID kosong." };
  if (!sheetPelanggan) throw new Error("Sheet DATA PELANGGAN belum dibuat.");

  var customers = sheetPelanggan.getDataRange().getValues();
  var targetUpperCust = id.toUpperCase();
  var matchCountCust = 0;
  var matchedIdxCust = -1;
  for (var dupChk = 1; dupChk < customers.length; dupChk++) {
    if (String(customers[dupChk][0]).trim().toUpperCase() === targetUpperCust) {
      matchCountCust++;
      matchedIdxCust = dupChk;
    }
  }
  if (matchCountCust > 1) {
    return {
      success: false,
      status: "error",
      code: "DUPLICATE_CUSTOMER_ID",
      message: "Ditemukan ID pelanggan duplikat '" + id + "' di DATA PELANGGAN. Perbaiki duplikasi terlebih dahulu sebelum mengubah data."
    };
  }
  for (var i = (matchedIdxCust >= 1 ? matchedIdxCust : customers.length); i <= matchedIdxCust; i++) {
    if (i >= 1 && String(customers[i][0]).trim().toUpperCase() === targetUpperCust) {
      var row = i + 1;
      var before = {
        id: String(customers[i][0]),
        nama: String(customers[i][1]),
        meterAwal: Number(customers[i][2]) || 0,
        tunggakan: Number(customers[i][3]) || 0,
        status: String(customers[i][4] || "")
      };
      var nextNama = before.nama;
      if (data.nama !== undefined) {
        nextNama = String(data.nama).trim();
        if (!nextNama) {
          return { success: false, status: "error", message: "Nama pelanggan tidak boleh kosong." };
        }
      }
      var maxMeterEdit = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
      if (data.meterAwal !== undefined) {
        if (data.meterAwal === null || String(data.meterAwal).trim() === "" || typeof data.meterAwal === "boolean" || typeof data.meterAwal === "object" || !isFinite(Number(data.meterAwal)) || Number(data.meterAwal) < 0 || Number(data.meterAwal) > maxMeterEdit) {
          return { success: false, status: "error", message: "Meter awal harus berupa angka valid (0 - " + maxMeterEdit.toLocaleString("id-ID") + ")." };
        }
      }
      if (data.tunggakan !== undefined) {
        if (data.tunggakan === null || String(data.tunggakan).trim() === "" || typeof data.tunggakan === "boolean" || typeof data.tunggakan === "object" || !isFinite(Number(data.tunggakan)) || Number(data.tunggakan) < 0) {
          return { success: false, status: "error", message: "Saldo tunggakan harus berupa angka valid >= 0." };
        }
      }
      // AMS-02: cegah edit pelanggan dari layar lama menimpa pembayaran/perubahan terbaru di server.
      if (data.expectedDataVersion !== undefined && data.expectedDataVersion !== null && data.expectedDataVersion !== "") {
        var curCustVer = getDataVersion_();
        if (Number(data.expectedDataVersion) !== Number(curCustVer)) {
          return {
            success: false,
            status: "error",
            code: "VERSION_CONFLICT",
            serverDataVersion: curCustVer,
            message: "Data server telah berubah (v" + curCustVer + "). Muat ulang data sebelum mengubah data pelanggan."
          };
        }
      }

      var hasMeterAwalChangeReq = data.meterAwal !== undefined;
      var hasTunggakanChangeReq = data.tunggakan !== undefined;
      var effectiveUpdateMeterAwal = hasMeterAwalChangeReq;
      var effectiveUpdateTunggakan = hasTunggakanChangeReq;

      if (hasMeterAwalChangeReq && data.prevMeterAwal !== undefined && Number(data.meterAwal) === Number(data.prevMeterAwal)) {
        effectiveUpdateMeterAwal = false;
      } else if (hasMeterAwalChangeReq && data.prevMeterAwal !== undefined && Number(data.prevMeterAwal) !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          code: "STALE_CUSTOMER",
          message: "Meter awal pelanggan sudah berubah di server. Muat ulang data sebelum mengubah meter awal."
        };
      } else if (hasMeterAwalChangeReq && data.prevMeterAwal === undefined && data.expectedDataVersion === undefined && Number(data.meterAwal) !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          code: "VERSION_REQUIRED",
          message: "Perubahan meter awal memerlukan expectedDataVersion terbaru dari server."
        };
      }

      if (hasTunggakanChangeReq && data.prevTunggakan !== undefined && Number(data.tunggakan) === Number(data.prevTunggakan)) {
        effectiveUpdateTunggakan = false;
      } else if (hasTunggakanChangeReq && data.prevTunggakan !== undefined && Number(data.prevTunggakan) !== before.tunggakan) {
        return {
          success: false,
          status: "error",
          code: "STALE_CUSTOMER",
          message: "Saldo tunggakan pelanggan sudah berubah di server (kemungkinan baru ada pembayaran). Muat ulang data terlebih dahulu."
        };
      } else if (hasTunggakanChangeReq && data.prevTunggakan === undefined && data.expectedDataVersion === undefined && Number(data.tunggakan) !== before.tunggakan) {
        return {
          success: false,
          status: "error",
          code: "VERSION_REQUIRED",
          message: "Perubahan saldo tunggakan memerlukan expectedDataVersion terbaru dari server."
        };
      }

      var nextMeterAwal = effectiveUpdateMeterAwal ? Math.max(0, Number(data.meterAwal) || 0) : before.meterAwal;
      var nextTunggakan = effectiveUpdateTunggakan ? Math.max(0, Number(data.tunggakan) || 0) : before.tunggakan;
      var deltaTunggakan = nextTunggakan - before.tunggakan;

      // Validasi INPUT METER sebelum menulis perubahan apa pun ke DATA PELANGGAN
      var sheetInputUpd = ss.getSheetByName("INPUT METER");
      var inputTargetRow = -1;
      var hasMeterKini = false;
      var oldTunggakanLalu = 0;
      if (sheetInputUpd) {
        var inputLastRow = sheetInputUpd.getLastRow();
        if (inputLastRow >= 2) {
          var inputRowsUpd = sheetInputUpd.getRange(2, 1, inputLastRow - 1, 8).getValues();
          for (var mr = 0; mr < inputRowsUpd.length; mr++) {
            if (String(inputRowsUpd[mr][0]).trim().toUpperCase() === id.toUpperCase()) {
              var mKiniVal = inputRowsUpd[mr][3];
              hasMeterKini = mKiniVal !== "" && mKiniVal !== null && !isNaN(Number(mKiniVal));
              inputTargetRow = mr + 2;
              oldTunggakanLalu = Number(inputRowsUpd[mr][7]) || 0;
              break;
            }
          }
        }
      }

      if (hasMeterKini && effectiveUpdateMeterAwal && nextMeterAwal !== before.meterAwal) {
        return {
          success: false,
          status: "error",
          message: "Meter periode aktif sudah dicatat. Gunakan Revisi Meter -> Koreksi Meter Lalu untuk mengubah meter awal."
        };
      }
      if (hasMeterKini && effectiveUpdateTunggakan && deltaTunggakan !== 0 && (oldTunggakanLalu + deltaTunggakan < 0)) {
        return {
          success: false,
          status: "error",
          message: "Perubahan tunggakan tidak valid karena menghasilkan tunggakan lalu negatif (potensi pembayaran fiktif). Gunakan pembatalan/revisi pembayaran atau revisi meter."
        };
      }

      if (data.nama !== undefined) {
        sheetPelanggan.getRange(row, 2).setValue(safeCell_(nextNama));
        if (sheetInputUpd && inputTargetRow !== -1) {
          var nameCell = sheetInputUpd.getRange(inputTargetRow, 2);
          var nameFormula = nameCell.getFormula ? nameCell.getFormula() : "";
          if (!nameFormula) {
            nameCell.setValue(safeCell_(nextNama));
          }
        }
      }
      if (effectiveUpdateMeterAwal) sheetPelanggan.getRange(row, 3).setValue(nextMeterAwal);
      if (effectiveUpdateTunggakan) {
        sheetPelanggan.getRange(row, 4).setValue(nextTunggakan);
        if (sheetInputUpd && hasMeterKini && inputTargetRow !== -1 && deltaTunggakan !== 0) {
          var updatedTunggakanLalu = oldTunggakanLalu + deltaTunggakan;
          sheetInputUpd.getRange(inputTargetRow, 8).setValue(updatedTunggakanLalu);
          if (typeof pastikanKalkulasiBarisMeter_ === "function") {
            SpreadsheetApp.flush();
            var mCalcVals = sheetInputUpd.getRange(inputTargetRow, 3, 1, 5).getValues()[0];
            var mLaluVal = Number(mCalcVals[0]) || 0;
            var mKiniValCalc = Number(mCalcVals[1]) || 0;
            var mPakaiVal = Math.max(0, mKiniValCalc - mLaluVal);
            var rawTarifCell = mCalcVals[3];
            var hasValidFrozenTarif = rawTarifCell !== "" && rawTarifCell !== null && rawTarifCell !== undefined &&
              typeof rawTarifCell !== "boolean" && isFinite(Number(rawTarifCell)) && Number(rawTarifCell) >= 0;
            var mTarifVal = hasValidFrozenTarif
              ? Number(rawTarifCell)
              : (Number(ambilSettings().settings.tarifDefault) || 0);
            var mBiayaVal = Math.round(mPakaiVal * mTarifVal);
            pastikanKalkulasiBarisMeter_(sheetInputUpd, inputTargetRow, mPakaiVal, mBiayaVal, Math.round(mBiayaVal + updatedTunggakanLalu));
          }
        }
      }
      var outstanding = Math.max(0, nextTunggakan);
      var status = outstanding > 0 ? "BELUM LUNAS" : "LUNAS";
      sinkronkanStatusPelanggan(ss, id, status);
      SpreadsheetApp.flush();
      return {
        success: true,
        status: "success",
        message: "Pelanggan diperbarui.",
        _audit: {
          entityType: "CUSTOMER",
          entityId: id,
          sebelum: before,
          sesudah: { id: id, nama: nextNama, meterAwal: nextMeterAwal, tunggakan: nextTunggakan, status: status },
          alasan: alasanCheck.value
        }
      };
    }
  }
  return { success: false, status: "error", message: "ID tidak ditemukan." };
}

// -------------------------------------------------------------
// SINKRONISASI & PEMBACAAN DATA SPREADSHEET
// -------------------------------------------------------------

function syncDatabase(payload) {
  return sinkronkanSemuaDataDariApp(payload);
}

function buildInputMeterSyncRow_(row, rec, defaultTarif, cleanPeriode, meterStatusMap, existingFotoMap) {
  var parseSyncFiniteOrFallback_ = function(rawVal, fallbackVal) {
    if (rawVal === undefined || rawVal === null || typeof rawVal === "boolean") return fallbackVal;
    if (typeof rawVal === "string" && rawVal.trim() === "") return fallbackVal;
    var parsedVal = Number(rawVal);
    return isFinite(parsedVal) ? parsedVal : fallbackVal;
  };
  var meterLalu = parseSyncFiniteOrFallback_(rec.meterLalu, 0);
  var meterKiniNum = parseSyncFiniteOrFallback_(rec.meterKini, meterLalu);
  var parsedPemakaian = parseSyncFiniteOrFallback_(rec.pemakaian, NaN);
  var pemakaian = isFinite(parsedPemakaian) ? Math.max(0, parsedPemakaian) : Math.max(0, meterKiniNum - meterLalu);
  var parsedTarif = parseSyncFiniteOrFallback_(rec.tarif, NaN);
  var tarif = (isFinite(parsedTarif) && parsedTarif >= 0) ? parsedTarif : defaultTarif;
  var biayaAir = parseSyncFiniteOrFallback_(rec.biayaAir, pemakaian * tarif);
  var tunggakanLalu = parseSyncFiniteOrFallback_(rec.tunggakanLalu, 0);
  var parsedTotalTagihan = parseSyncFiniteOrFallback_(rec.totalTagihan, NaN);
  var totalTagihan = isFinite(parsedTotalTagihan) ? Math.max(parsedTotalTagihan, biayaAir + tunggakanLalu) : (biayaAir + tunggakanLalu);
  var terbayar = parseSyncFiniteOrFallback_(rec.terbayar, 0);
  var parsedSisa = parseSyncFiniteOrFallback_(rec.sisaTagihan, NaN);
  var sisaTagihan = isFinite(parsedSisa)
    ? Math.max(0, parsedSisa)
    : (String(rec.status || "").toUpperCase() === "LUNAS" ? 0 : Math.max(0, totalTagihan - terbayar));

  var meterKiniCell = (rec.isRecorded || meterKiniNum !== meterLalu) ? meterKiniNum : "";
  var hasMeterInput = meterKiniCell !== "";
  var recIdKey = String(rec.id || "").trim().toUpperCase();
  var statusFinal = meterStatusMap[recIdKey] ||
    (sisaTagihan > 0 ? "BELUM LUNAS" : (hasMeterInput ? "LUNAS" : "BELUM INPUT"));

  var rawFoto = String(rec.fotoMeter || rec.fotoUrl || "").trim();
  var fotoUrlFinal = (existingFotoMap && existingFotoMap[recIdKey]) || "";
  if (rawFoto.indexOf("data:image/") === 0 && typeof simpanFotoMeterKeDrive === "function") {
    var uploadedUrl = simpanFotoMeterKeDrive(rec.id, rec.nama, cleanPeriode, rawFoto);
    if (uploadedUrl) fotoUrlFinal = uploadedUrl;
  } else if (rawFoto && typeof extractDriveFileIdGas_ === "function" && extractDriveFileIdGas_(rawFoto)) {
    fotoUrlFinal = rawFoto;
  }

  return [
    safeCell_(String(rec.id || "").trim()),
    '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;2;FALSE); "")',
    '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;3;FALSE); 0)',
    meterKiniCell,
    '=IF(D' + row + '=""; ""; MAX(0; D' + row + '-C' + row + '))',
    hasMeterInput ? tarif : '=SETTING!$B$1',
    '=IF(E' + row + '=""; ""; E' + row + '*F' + row + ')',
    meterKiniCell !== "" ? tunggakanLalu : '=IFERROR(VLOOKUP(A' + row + ';\'DATA PELANGGAN\'!$A$2:$E;4;FALSE); 0)',
    '=IF(G' + row + '=""; H' + row + '; G' + row + '+H' + row + ')',
    '=IF(D' + row + '=""; IF(H' + row + '>0; "BELUM LUNAS"; "BELUM INPUT"); IF(I' + row + '<=0; IF(H' + row + '>0; "BELUM LUNAS"; "LUNAS"); "BELUM LUNAS"))',
    fotoUrlFinal
  ];
}

function sinkronkanSemuaDataDariApp(payload) {
  var req = payload || {};
  var mode = String(req.mode || "append-missing").trim().toLowerCase();
  if (mode !== "append-missing" && mode !== "replace-master") {
    return {
      success: false,
      status: "error",
      message: "Mode sinkronisasi tidak valid ('" + mode + "'). Gunakan 'append-missing' atau 'replace-master'."
    };
  }
  if (mode === "replace-master" && String(req.confirmPhrase || "").trim() !== "GANTI DATA MASTER") {
    return {
      success: false,
      status: "error",
      message: "Mode ganti data master membutuhkan frasa konfirmasi persis: GANTI DATA MASTER."
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var customers = Array.isArray(req.customers) ? req.customers : [];
  var meterRecords = Array.isArray(req.meterRecords) ? req.meterRecords : [];
  var transactions = Array.isArray(req.transactions) ? req.transactions : [];
  if (customers.length > MAX_SYNC_CUSTOMERS || meterRecords.length > MAX_SYNC_METERS || transactions.length > MAX_SYNC_TX) {
    return {
      success: false,
      status: "error",
      code: "SYNC_LIMIT_EXCEEDED",
      message: "Jumlah data sinkronisasi melebihi batas aman server (maks " + MAX_SYNC_CUSTOMERS + " pelanggan/meter, " + MAX_SYNC_TX + " transaksi)."
    };
  }
  var settings = req.settings || {};
  var defaultTarif = Number(settings.tarifDefault) || 19000;
  var cleanPeriode = formatPeriodeSheet(settings.periodeAktif);

  if (mode === "replace-master" && customers.length === 0) {
    return {
      success: false,
      status: "error",
      message: "Mode ganti data master ditolak karena daftar pelanggan kosong."
    };
  }

  // AMS-23: wajibkan expectedDataVersion pada replace-master agar data lama tidak menimpa seluruh saldo pelanggan.
  var hasExpectedVersion = req.expectedDataVersion !== undefined && req.expectedDataVersion !== null && req.expectedDataVersion !== "";
  if (mode === "replace-master" && !hasExpectedVersion) {
    return {
      success: false,
      status: "error",
      code: "VERSION_REQUIRED",
      message: "Mode ganti data master wajib menyertakan expectedDataVersion terbaru dari server. Tarik data terbaru terlebih dahulu."
    };
  }
  if (hasExpectedVersion) {
    var currentServerVersion = getDataVersion_();
    if (Number(req.expectedDataVersion) !== Number(currentServerVersion)) {
      return {
        success: false,
        status: "error",
        code: "VERSION_CONFLICT",
        serverDataVersion: currentServerVersion,
        message: "Versi data server telah berubah (server v" + currentServerVersion + "). Tarik data terbaru terlebih dahulu sebelum mengirim ulang."
      };
    }
  }

  // H4: Cegah perangkat dengan periode lama menimpa data server
  var sheetSetting = ss.getSheetByName("SETTING");
  var serverPeriode = "";
  if (sheetSetting) {
    serverPeriode = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
    if (settings.periodeAktif && cleanPeriode !== serverPeriode) {
      return {
        success: false,
        status: "error",
        message: "Periode perangkat (" + cleanPeriode + ") berbeda dengan server (" + serverPeriode + "). Tarik data server terlebih dahulu."
      };
    }
  }

  // T3-02 + NW-17 + NW-19: Validasi ketat seluruh settings.tarifDefault, pelanggan, dan meter SEBELUM backup Drive atau mengubah satu sel pun.
  if (mode === "replace-master") {
    function parseStrictNonNegNum_(raw) {
      if (raw === undefined || raw === null || raw === "") {
        return { ok: true, provided: false, value: 0 };
      }
      if (typeof raw === "boolean" || typeof raw === "object") {
        return { ok: false, provided: true, value: NaN };
      }
      if (typeof raw === "string") {
        var trimmedRaw = raw.trim();
        if (trimmedRaw === "") {
          return { ok: false, provided: true, value: NaN };
        }
        var strNum = Number(trimmedRaw);
        if (!isFinite(strNum) || strNum < 0) {
          return { ok: false, provided: true, value: NaN };
        }
        return { ok: true, provided: true, value: strNum };
      }
      if (typeof raw !== "number" || !isFinite(raw) || raw < 0) {
        return { ok: false, provided: true, value: NaN };
      }
      return { ok: true, provided: true, value: raw };
    }

    if (settings.tarifDefault !== undefined && settings.tarifDefault !== null && settings.tarifDefault !== "") {
      var tarifCheck = parseStrictNonNegNum_(settings.tarifDefault);
      if (!tarifCheck.ok || tarifCheck.value <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SETTINGS_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: tarifDefault tidak valid (" + String(settings.tarifDefault) + "). Harus berupa angka lebih dari 0. Tidak ada data yang diubah."
        };
      }
      defaultTarif = tarifCheck.value;
    }

    var seenCustomerIds = {};
    for (var vc = 0; vc < customers.length; vc++) {
      var vcItem = customers[vc];
      if (!vcItem || typeof vcItem !== "object") {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data pelanggan pada indeks " + vc + " tidak valid. Tidak ada data yang diubah."
        };
      }
      var vcId = String(vcItem.id || "").trim();
      var vcNama = String(vcItem.nama || "").trim();
      if (!vcId || !vcNama) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: pelanggan pada indeks " + vc + " memiliki ID atau Nama kosong. Tidak ada data yang diubah."
        };
      }
      var vcIdKey = vcId.toUpperCase();
      if (seenCustomerIds[vcIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID pelanggan duplikat '" + vcId + "'. Tidak ada data yang diubah."
        };
      }
      seenCustomerIds[vcIdKey] = true;
      var vcMeterAwalCheck = parseStrictNonNegNum_(vcItem.meterAwal);
      if (!vcMeterAwalCheck.ok) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: meterAwal pelanggan '" + vcId + "' tidak valid (" + String(vcItem.meterAwal) + "). Tidak ada data yang diubah."
        };
      }
      var vcTunggakanCheck = parseStrictNonNegNum_(vcItem.tunggakan);
      if (!vcTunggakanCheck.ok) {
        return {
          success: false,
          status: "error",
          code: "INVALID_CUSTOMER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: tunggakan pelanggan '" + vcId + "' tidak valid (" + String(vcItem.tunggakan) + "). Tidak ada data yang diubah."
        };
      }
    }

    var seenMeterIds = {};
    var meterNumericFields = ["meterLalu", "meterKini", "tarif", "biayaAir", "tunggakanLalu", "totalTagihan", "terbayar", "sisaTagihan"];
    for (var vm = 0; vm < meterRecords.length; vm++) {
      var vmItem = meterRecords[vm];
      if (!vmItem || typeof vmItem !== "object") {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data meter pada indeks " + vm + " tidak valid. Tidak ada data yang diubah."
        };
      }
      var vmId = String(vmItem.id || "").trim();
      if (!vmId) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: data meter pada indeks " + vm + " memiliki ID kosong. Tidak ada data yang diubah."
        };
      }
      var vmIdKey = vmId.toUpperCase();
      if (seenMeterIds[vmIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID data meter duplikat '" + vmId + "'. Tidak ada data yang diubah."
        };
      }
      if (!seenCustomerIds[vmIdKey]) {
        return {
          success: false,
          status: "error",
          code: "INVALID_METER_DATA",
          message: "Sinkronisasi ganti data master dibatalkan: ID data meter '" + vmId + "' tidak ditemukan pada daftar pelanggan (data meter yatim). Tidak ada data yang diubah."
        };
      }
      seenMeterIds[vmIdKey] = true;
      for (var mn = 0; mn < meterNumericFields.length; mn++) {
        var fName = meterNumericFields[mn];
        var numCheck = parseStrictNonNegNum_(vmItem[fName]);
        if (!numCheck.ok) {
          return {
            success: false,
            status: "error",
            code: "INVALID_METER_DATA",
            message: "Sinkronisasi ganti data master dibatalkan: field '" + fName + "' meter '" + vmId + "' tidak valid (" + String(vmItem[fName]) + "). Tidak ada data yang diubah."
          };
        }
      }
    }
  }

  // NW-04: Validasi seluruh tanggal transaksi baru SEBELUM menulis satu sel pun pada mode append-missing.
  // Tolak batch secara keseluruhan bila ada tanggal kosong/tidak dapat diparse (jangan fallback ke waktu server).
  if (mode === "append-missing" && transactions.length > 0) {
    var preSheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var preExistingTxIds = {};
    if (preSheetRiwayat) {
      var preRVals = preSheetRiwayat.getDataRange().getValues();
      for (var pri = 1; pri < preRVals.length; pri++) {
        var prNo = String(preRVals[pri][0] || "").trim();
        if (prNo) preExistingTxIds[prNo] = true;
      }
    }
    var preAllowedSyncMethods = {
      "TUNAI": "Tunai",
      "TRANSFER": "Transfer",
      "PENYESUAIAN": "PENYESUAIAN",
      "DIBATALKAN": "DIBATALKAN",
      "REVISI METER": "REVISI METER",
      "REVISI PEMBAYARAN": "REVISI PEMBAYARAN"
    };
    for (var pti = 0; pti < transactions.length; pti++) {
      var pt = transactions[pti];
      var pNoTrx = String((pt && pt.noTransaksi) || "").trim();
      if (!pNoTrx || preExistingTxIds[pNoTrx]) continue;
      var pRawM = String(pt.isCancelled ? "DIBATALKAN" : (pt.metode || "Tunai")).trim().toUpperCase();
      if (!preAllowedSyncMethods[pRawM]) continue;
      var pRawBayar = Number(pt.jumlahBayar);
      if (!isFinite(pRawBayar) || pRawBayar < 0 || Math.floor(pRawBayar) !== pRawBayar) continue;
      var pRawSisa = (pt.sisaTunggakan !== undefined && pt.sisaTunggakan !== "") ? Number(pt.sisaTunggakan) : 0;
      if (!isFinite(pRawSisa) || pRawSisa < 0) continue;
      preExistingTxIds[pNoTrx] = true;
      var pTglFmt = formatTanggalSheet(pt.tanggal);
      var pMonthKey = parseValidTanggalMonthKey_(pTglFmt);
      if (!pTglFmt || !pMonthKey) {
        return {
          success: false,
          status: "error",
          code: "INVALID_TRANSACTION_DATE",
          message: "Sinkronisasi dibatalkan: tanggal transaksi '" + pNoTrx + "' kosong atau tidak valid (" + String(pt.tanggal || "") + "). Tidak ada data yang diubah."
        };
      }
    }
  }

  // WAJIB untuk replace-master: Buat salinan backup di Drive (password USERS disamarkan) sebelum mengubah sheet; batalkan jika gagal!
  var backupName = "";
  if (mode === "replace-master") {
    var stampBackup = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss");
    backupName = "BACKUP_AIR_" + stampBackup;
    var backupCopy = null;
    try {
      backupCopy = typeof buatBackupSpreadsheet_ === "function"
        ? buatBackupSpreadsheet_(ss, backupName, "Manual")
        : DriveApp.getFileById(ss.getId()).makeCopy(backupName);
      bersihkanSheetUsersPadaBackup_(backupCopy);
    } catch (errBackup) {
      if (backupCopy && backupCopy.setTrashed) {
        try { backupCopy.setTrashed(true); } catch (eTrashCopy) {}
      }
      return {
        success: false,
        status: "error",
        message: "Sinkronisasi dibatalkan karena gagal membuat backup Google Drive yang aman (" + errBackup + "). Tidak ada data yang diubah."
      };
    }
    try {
      bersihkanBackupDriveLama_(MAX_DRIVE_BACKUPS, MAX_DAILY_BACKUP_DAYS);
    } catch (errCleanup) {
      console.error("Gagal membersihkan backup lama: " + errCleanup);
    }
  }

  // Peta pelanggan untuk validasi silang status pelunasan (single source of truth: tunggakan > 0)
  var customerMap = {};
  for (var idx = 0; idx < customers.length; idx++) {
    var custItem = customers[idx];
    if (!custItem || !custItem.id) continue;
    var custTunggakan = Math.max(0, Number(custItem.tunggakan) || 0);
    var custStatus = custTunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
    var custKey = String(custItem.id).trim().toUpperCase();
    customerMap[custKey] = {
      id: custItem.id,
      nama: custItem.nama,
      meterAwal: Number(custItem.meterAwal) || 0,
      tunggakan: custTunggakan,
      status: custStatus
    };
  }

  var meterStatusMap = {};
  for (var recIdx = 0; recIdx < meterRecords.length; recIdx++) {
    var meterRec = meterRecords[recIdx];
    if (!meterRec || !meterRec.id) continue;
    var meterRecKey = String(meterRec.id).trim().toUpperCase();
    var custRefForMeter = customerMap[meterRecKey];
    var meterLaluForStatus = Number(meterRec.meterLalu) || 0;
    var meterKiniForStatus = meterRec.meterKini !== undefined && meterRec.meterKini !== ""
      ? Number(meterRec.meterKini)
      : meterLaluForStatus;
    var meterRecorded = Boolean(meterRec.isRecorded) || meterKiniForStatus !== meterLaluForStatus;
    var totalForStatus = Number(meterRec.totalTagihan) || 0;
    var remainingForStatus = meterRec.sisaTagihan !== undefined
      ? Math.max(0, Number(meterRec.sisaTagihan) || 0)
      : (String(meterRec.status || "").toUpperCase() === "LUNAS"
        ? 0
        : Math.max(totalForStatus, custRefForMeter ? custRefForMeter.tunggakan : 0));
    var meterStatus = remainingForStatus > 0 ||
      (String(meterRec.status || "").toUpperCase() === "BELUM LUNAS" && totalForStatus > 0)
      ? "BELUM LUNAS"
      : (meterRecorded ? "LUNAS" : (custRefForMeter && custRefForMeter.tunggakan > 0 ? "BELUM LUNAS" : "BELUM INPUT"));
    meterStatusMap[meterRecKey] = meterStatus;
    if (custRefForMeter && meterRecorded) {
      custRefForMeter.status = meterStatus === "BELUM LUNAS" ? "BELUM LUNAS" : "LUNAS";
    }
  }

  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var sheetInput = ss.getSheetByName("INPUT METER");

  var counts = {
    customersAdded: 0,
    customersReplaced: 0,
    customersSkipped: 0,
    metersAdded: 0,
    metersReplaced: 0,
    transactionsAdded: 0,
    transactionsSkipped: 0,
    settingsUpdated: 0
  };
  var skippedCustomers = [];
  var skippedTransactions = [];
  var addedCustKeys = {};

  if (mode === "append-missing") {
    if (sheetInput && String(sheetInput.getRange(1, 11).getValue() || "").trim() === "") {
      sheetInput.getRange(1, 11).setValue("LINK FOTO")
        .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
    }
    // 1. SETTING: hanya isi sel kosong (jangan timpa setting yang sudah ada)
    if (sheetSetting) {
      var settingPairs = [
        ["B1", settings.tarifDefault ? defaultTarif : null, false],
        ["B2", settings.namaUsaha ? safeCell_(settings.namaUsaha) : null, false],
        ["B3", settings.periodeAktif ? cleanPeriode : null, true],
        ["B4", settings.alamatUsaha ? safeCell_(settings.alamatUsaha) : null, false],
        ["B5", settings.kontakHp ? safeCell_(settings.kontakHp) : null, false],
        ["B6", settings.catatanStruk ? safeCell_(settings.catatanStruk) : null, false],
        ["B7", settings.namaBankRek ? safeCell_(settings.namaBankRek) : null, false]
      ];
      for (var sIdx = 0; sIdx < settingPairs.length; sIdx++) {
        var cellRef = settingPairs[sIdx][0];
        var nextVal = settingPairs[sIdx][1];
        var asText = settingPairs[sIdx][2];
        if (nextVal !== null && nextVal !== "") {
          var curVal = sheetSetting.getRange(cellRef).getValue();
          if (curVal === "" || curVal === null || curVal === undefined) {
            if (asText) sheetSetting.getRange(cellRef).setNumberFormat("@");
            sheetSetting.getRange(cellRef).setValue(nextVal);
            counts.settingsUpdated++;
          }
        }
      }
    }

    // 2. DATA PELANGGAN: tambahkan hanya ID baru (simpan daftar pelanggan yang sudah ada sebelumnya)
    var preExistingCustKeys = {};
    if (sheetPelanggan) {
      var cVals = sheetPelanggan.getDataRange().getValues();
      for (var ci = 1; ci < cVals.length; ci++) {
        var cid = String(cVals[ci][0] || "").trim().toUpperCase();
        if (cid) preExistingCustKeys[cid] = true;
      }
    }
    if (sheetPelanggan && customers.length > 0) {
      var existingCustIds = {};
      for (var pk in preExistingCustKeys) {
        if (Object.prototype.hasOwnProperty.call(preExistingCustKeys, pk)) {
          existingCustIds[pk] = true;
        }
      }
      var newCustRows = [];
      var maxMeterSync = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
      for (var cj = 0; cj < customers.length; cj++) {
        var c = customers[cj];
        var cKey = String((c && c.id) || "").trim().toUpperCase();
        if (!cKey || existingCustIds[cKey]) continue;
        var cNamaClean = String((c && c.nama) || "").trim();
        if (!cNamaClean) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "EMPTY_NAME" });
          }
          continue;
        }
        var cMeterRaw = c.meterAwal;
        var cMeterVal = (cMeterRaw === undefined || cMeterRaw === null || String(cMeterRaw).trim() === "")
          ? 0
          : parseStrictNumberInput_(cMeterRaw);
        if (!isFinite(cMeterVal) || cMeterVal < 0 || cMeterVal > maxMeterSync) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "INVALID_METER_AWAL", value: String(cMeterRaw) });
          }
          continue;
        }
        var cTunggakanRaw = c.tunggakan;
        var cTunggakanVal = (cTunggakanRaw === undefined || cTunggakanRaw === null || String(cTunggakanRaw).trim() === "")
          ? 0
          : parseStrictNumberInput_(cTunggakanRaw);
        if (!isFinite(cTunggakanVal) || cTunggakanVal < 0) {
          counts.customersSkipped++;
          if (skippedCustomers.length < 50) {
            skippedCustomers.push({ id: String(c.id).trim(), reason: "INVALID_TUNGGAKAN", value: String(cTunggakanRaw) });
          }
          continue;
        }
        existingCustIds[cKey] = true;
        addedCustKeys[cKey] = true;
        var cStatusFinal = cTunggakanVal > 0 ? "BELUM LUNAS" : "LUNAS";
        newCustRows.push([safeCell_(String(c.id).trim()), safeCell_(cNamaClean), cMeterVal, cTunggakanVal, cStatusFinal]);
      }
      if (newCustRows.length > 0) {
        var cStart = sheetPelanggan.getLastRow() + 1;
        sheetPelanggan.getRange(cStart, 1, newCustRows.length, 1).setNumberFormat("@");
        sheetPelanggan.getRange(cStart, 1, newCustRows.length, 5).setValues(newCustRows);
        counts.customersAdded = newCustRows.length;
      }
    }

    // 3. INPUT METER: tambahkan hanya ID baru dengan formula resmi
    if (sheetInput && meterRecords.length > 0) {
      var existingMeterIds = {};
      var mVals = sheetInput.getDataRange().getValues();
      for (var mi = 1; mi < mVals.length; mi++) {
        var mid = String(mVals[mi][0] || "").trim().toUpperCase();
        if (mid) existingMeterIds[mid] = true;
      }
      var startMeterRow = sheetInput.getLastRow() + 1;
      var newMeterRows = [];
      for (var mj = 0; mj < meterRecords.length; mj++) {
        var rec = meterRecords[mj];
        var mKey = String((rec && rec.id) || "").trim().toUpperCase();
        if (!mKey || existingMeterIds[mKey]) continue;
        existingMeterIds[mKey] = true;
        var targetRow = startMeterRow + newMeterRows.length;
        newMeterRows.push(buildInputMeterSyncRow_(targetRow, rec, defaultTarif, cleanPeriode, meterStatusMap, null));
      }
      if (newMeterRows.length > 0) {
        sheetInput.getRange(startMeterRow, 1, newMeterRows.length, 1).setNumberFormat("@");
        sheetInput.getRange(startMeterRow, 1, newMeterRows.length, 11).setValues(newMeterRows);
        counts.metersAdded = newMeterRows.length;
        if (typeof ensureLaporanRowCapacity_ === "function") {
          ensureLaporanRowCapacity_(ss, startMeterRow + newMeterRows.length - 1);
        }
      }
    }

    // 4. RIWAYAT PEMBAYARAN & PEMBAYARAN: tambahkan hanya noTransaksi baru (tanpa menghapus data server)
    var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var sheetPembayaran = ss.getSheetByName("PEMBAYARAN");
    if (sheetRiwayat && transactions.length > 0) {
      if (typeof ensureRiwayatExtendedHeaders_ === "function") {
        ensureRiwayatExtendedHeaders_(sheetRiwayat);
      }
      var existingTxIds = {};
      var rVals = sheetRiwayat.getDataRange().getValues();
      for (var ri = 1; ri < rVals.length; ri++) {
        var rNo = String(rVals[ri][0] || "").trim();
        if (rNo) existingTxIds[rNo] = true;
      }
      var existingPembIds = {};
      if (sheetPembayaran) {
        var pVals = sheetPembayaran.getDataRange().getValues();
        for (var pi = 1; pi < pVals.length; pi++) {
          var pNo = String(pVals[pi][0] || "").trim();
          if (pNo) existingPembIds[pNo] = true;
        }
      }
      var syncServerTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var allowedSyncMethods = {
        "TUNAI": "Tunai",
        "TRANSFER": "Transfer",
        "PENYESUAIAN": "PENYESUAIAN",
        "DIBATALKAN": "DIBATALKAN",
        "REVISI METER": "REVISI METER",
        "REVISI PEMBAYARAN": "REVISI PEMBAYARAN"
      };
      var serverMonthKeySync = (typeof periodToMonthKeySheet === "function" && typeof serverPeriode === "string" && serverPeriode)
        ? periodToMonthKeySheet(serverPeriode)
        : "";
      var newRiwayatRows = [];
      var newPembRows = [];
      var activePaymentsByCustKey = {};
      for (var ti = 0; ti < transactions.length; ti++) {
        var t = transactions[ti];
        var noTrx = String((t && t.noTransaksi) || "").trim();
        if (!noTrx || existingTxIds[noTrx]) continue;
        var rawM = String(t.isCancelled ? "DIBATALKAN" : (t.metode || "Tunai")).trim().toUpperCase();
        var cleanM = allowedSyncMethods[rawM];
        if (!cleanM) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_METHOD", value: String(t.metode || "") });
          }
          continue;
        }
        var rawBayar = parseStrictNumberInput_(t.jumlahBayar);
        var isRegularPaymentMethod = cleanM === "Tunai" || cleanM === "Transfer";
        if (!isFinite(rawBayar) || rawBayar < 0 || Math.floor(rawBayar) !== rawBayar || (isRegularPaymentMethod && rawBayar <= 0)) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_AMOUNT", value: String(t.jumlahBayar) });
          }
          continue;
        }
        var bayarVal = rawBayar;
        var rawSisa = (t.sisaTunggakan !== undefined && t.sisaTunggakan !== "") ? Number(t.sisaTunggakan) : 0;
        if (!isFinite(rawSisa) || rawSisa < 0) {
          counts.transactionsSkipped++;
          if (skippedTransactions.length < 50) {
            skippedTransactions.push({ noTransaksi: noTrx, reason: "INVALID_REMAINING", value: String(t.sisaTunggakan) });
          }
          continue;
        }
        var sisaVal = rawSisa;
        var rawTagihan = (t.totalTagihan !== undefined && t.totalTagihan !== "") ? Number(t.totalTagihan) : (bayarVal + sisaVal);
        var tagihanVal = (isFinite(rawTagihan) && rawTagihan >= 0) ? rawTagihan : (bayarVal + sisaVal);
        existingTxIds[noTrx] = true;
        var tglFmt = formatTanggalSheet(t.tanggal);
        var txMonthKeySync = parseValidTanggalMonthKey_(tglFmt);
        if (!tglFmt || !txMonthKeySync) {
          return {
            success: false,
            status: "error",
            code: "INVALID_TRANSACTION_DATE",
            message: "Sinkronisasi dibatalkan: tanggal transaksi '" + noTrx + "' kosong atau tidak valid (" + String(t.tanggal || "") + ")."
          };
        }
        var ketVal = String(t.keterangan || "Pembayaran Air");
        newRiwayatRows.push([
          safeCell_(noTrx),
          tglFmt,
          safeCell_(t.idPelanggan),
          safeCell_(t.namaPelanggan),
          bayarVal,
          sisaVal,
          cleanM,
          safeCell_(t.kasir || "Admin Air"),
          syncServerTs,
          "",
          safeCell_(ketVal),
          safeCell_(String(t.kasirUsername || t.kasir || ""))
        ]);
        // NW-04: fail-closed — hanya kurangi tunggakan bila periode server dan bulan tanggal transaksi valid serta cocok.
        var isSameActivePeriodSync = Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync);
        if (isSameActivePeriodSync && cleanM !== "DIBATALKAN" && cleanM !== "PENYESUAIAN" && cleanM !== "REVISI METER" && cleanM !== "REVISI PEMBAYARAN" && bayarVal > 0) {
          var txCustKeySync = String(t.idPelanggan || "").trim().toUpperCase();
          if (txCustKeySync && (preExistingCustKeys[txCustKeySync] || addedCustKeys[txCustKeySync])) {
            activePaymentsByCustKey[txCustKeySync] = (activePaymentsByCustKey[txCustKeySync] || 0) + bayarVal;
          }
        }
        if (sheetPembayaran && !existingPembIds[noTrx] && cleanM !== "REVISI METER" && cleanM !== "REVISI PEMBAYARAN") {
          existingPembIds[noTrx] = true;
          newPembRows.push([
            safeCell_(noTrx),
            tglFmt,
            safeCell_(t.idPelanggan),
            safeCell_(t.namaPelanggan),
            tagihanVal,
            bayarVal,
            sisaVal,
            t.isCancelled ? "DIBATALKAN" : (cleanM === "PENYESUAIAN" ? "PENYESUAIAN" : (sisaVal <= 0 ? "LUNAS" : (t.statusPembayaran || "CICILAN"))),
            safeCell_(ketVal + " (" + (t.kasir || "Admin Air") + ")")
          ]);
        }
      }
      if (newRiwayatRows.length > 0) {
        var rStart = sheetRiwayat.getLastRow() + 1;
        sheetRiwayat.getRange(rStart, 2, newRiwayatRows.length, 1).setNumberFormat("@");
        sheetRiwayat.getRange(rStart, 9, newRiwayatRows.length, 2).setNumberFormat("@");
        sheetRiwayat.getRange(rStart, 1, newRiwayatRows.length, 12).setValues(newRiwayatRows);
        counts.transactionsAdded = newRiwayatRows.length;
      }
      if (sheetPembayaran && newPembRows.length > 0) {
        var pStart = sheetPembayaran.getLastRow() + 1;
        sheetPembayaran.getRange(pStart, 2, newPembRows.length, 1).setNumberFormat("@");
        sheetPembayaran.getRange(pStart, 1, newPembRows.length, 9).setValues(newPembRows);
      }
      var deductedKeys = Object.keys(activePaymentsByCustKey);
      if (sheetPelanggan && deductedKeys.length > 0) {
        var updatedBalanceByKey = {};
        var custRowsDeduct = sheetPelanggan.getDataRange().getValues();
        for (var dr = 1; dr < custRowsDeduct.length; dr++) {
          var dIdKey = String(custRowsDeduct[dr][0] || "").trim().toUpperCase();
          if (!dIdKey || !activePaymentsByCustKey[dIdKey]) continue;
          var oldTunggakanDeduct = Math.max(0, Number(custRowsDeduct[dr][3]) || 0);
          var nextTunggakanDeduct = Math.max(0, oldTunggakanDeduct - activePaymentsByCustKey[dIdKey]);
          var nextStatusDeduct = nextTunggakanDeduct > 0 ? "BELUM LUNAS" : "LUNAS";
          sheetPelanggan.getRange(dr + 1, 4).setValue(nextTunggakanDeduct);
          sheetPelanggan.getRange(dr + 1, 5).setValue(nextStatusDeduct);
          updatedBalanceByKey[dIdKey] = nextTunggakanDeduct;
        }
        if (sheetInput && sheetInput.getLastRow() >= 2 && Object.keys(updatedBalanceByKey).length > 0) {
          var mValsDeduct = sheetInput.getDataRange().getValues();
          for (var dmi = 1; dmi < mValsDeduct.length; dmi++) {
            var dmKey = String(mValsDeduct[dmi][0] || "").trim().toUpperCase();
            if (!dmKey || updatedBalanceByKey[dmKey] === undefined) continue;
            var dmKiniRaw = mValsDeduct[dmi][3];
            var dmRecorded = dmKiniRaw !== "" && dmKiniRaw !== null && dmKiniRaw !== undefined && isFinite(Number(dmKiniRaw));
            var dmDebt = updatedBalanceByKey[dmKey];
            var dmNextStatus = dmDebt > 0 ? "BELUM LUNAS" : (dmRecorded ? "LUNAS" : "BELUM INPUT");
            sheetInput.getRange(dmi + 1, 10).setValue(dmNextStatus);
          }
        }
      }
    }
  } else {
    // mode === "replace-master" (RIWAYAT PEMBAYARAN & PEMBAYARAN TIDAK PERNAH DITIMPA)
    // Seluruh data pelanggan & meter sudah divalidasi di atas; bangun seluruh baris di memori terlebih dahulu sebelum mutasi.
    var cRows = [];
    var lastCustomerRow = sheetPelanggan ? sheetPelanggan.getLastRow() : 0;
    if (sheetPelanggan) {
      cRows = customers.map(function(c) {
        var tunggakanVal = (c.tunggakan !== undefined && c.tunggakan !== null && c.tunggakan !== "") ? Number(c.tunggakan) : 0;
        var meterAwalVal = (c.meterAwal !== undefined && c.meterAwal !== null && c.meterAwal !== "") ? Number(c.meterAwal) : 0;
        var statusFinal = tunggakanVal > 0 ? "BELUM LUNAS" : "LUNAS";
        return [safeCell_(String(c.id).trim()), safeCell_(String(c.nama).trim()), meterAwalVal, tunggakanVal, statusFinal];
      });
    }

    var existingFotoMap = {};
    var oldFotoRefSet = {};
    var lastInputRow = sheetInput ? sheetInput.getLastRow() : 0;
    var mRows = [];
    var newUploadedFotoRefs = [];
    if (sheetInput) {
      if (lastInputRow > 1) {
        var maxCols = Math.max(11, sheetInput.getLastColumn());
        var oldInputVals = sheetInput.getRange(2, 1, lastInputRow - 1, maxCols).getValues();
        for (var oldIdx = 0; oldIdx < oldInputVals.length; oldIdx++) {
          var oldId = String(oldInputVals[oldIdx][0] || "").trim().toUpperCase();
          var oldFoto = String(oldInputVals[oldIdx][10] || "").trim();
          if (oldId && oldFoto) {
            existingFotoMap[oldId] = oldFoto;
            oldFotoRefSet[oldFoto] = true;
          }
        }
      }
      try {
        for (var mIdx = 0; mIdx < meterRecords.length; mIdx++) {
          var builtRow = buildInputMeterSyncRow_(mIdx + 2, meterRecords[mIdx], defaultTarif, cleanPeriode, meterStatusMap, existingFotoMap);
          var builtFotoRef = String(builtRow[10] || "").trim();
          if (builtFotoRef && !oldFotoRefSet[builtFotoRef]) {
            newUploadedFotoRefs.push(builtFotoRef);
          }
          mRows.push(builtRow);
        }
      } catch (errBuildRows) {
        if (typeof hapusFotoMeterDrive_ === "function") {
          for (var rbIdx = 0; rbIdx < newUploadedFotoRefs.length; rbIdx++) {
            try { hapusFotoMeterDrive_(newUploadedFotoRefs[rbIdx]); } catch (eRbFoto) {}
          }
        }
        return {
          success: false,
          status: "error",
          message: "Sinkronisasi ganti data master dibatalkan sebelum mengubah sheet (gagal memproses data/foto meter: " + errBuildRows + "). Data lama tetap utuh."
        };
      }
    }

    // T3-02: Ambil snapshot in-memory (nilai + rumus) sebelum clearContent()/setValues() untuk rollback jika penulisan gagal di tengah jalan.
    var oldSettingSnapshot = null;
    var oldSettingB3Format = "";
    if (sheetSetting) {
      oldSettingSnapshot = sheetSetting.getRange("B1:B7").getValues();
      try { oldSettingB3Format = sheetSetting.getRange("B3").getNumberFormat(); } catch (eFmtB3) {}
    }
    var oldCustomerSnapshot = null;
    var oldCustomerIdFormat = "";
    if (sheetPelanggan && lastCustomerRow > 1) {
      oldCustomerSnapshot = sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 5).getValues();
      try { oldCustomerIdFormat = sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 1).getNumberFormat(); } catch (eFmtCust) {}
    }
    var oldInputSnapshot = null;
    var oldInputIdFormat = "";
    var oldInputK1Value = "";
    var inputK1NeedsHeader = false;
    if (sheetInput) {
      oldInputK1Value = sheetInput.getRange(1, 11).getValue();
      inputK1NeedsHeader = String(oldInputK1Value || "").trim() === "";
    }
    if (sheetInput && lastInputRow > 1) {
      var inputOldRange = sheetInput.getRange(2, 1, lastInputRow - 1, 11);
      var inputOldValues = inputOldRange.getValues();
      var inputOldFormulas = inputOldRange.getFormulas ? inputOldRange.getFormulas() : null;
      oldInputSnapshot = [];
      for (var isr = 0; isr < inputOldValues.length; isr++) {
        var rowSnap = [];
        for (var isc = 0; isc < inputOldValues[isr].length; isc++) {
          var fVal = inputOldFormulas && inputOldFormulas[isr] ? inputOldFormulas[isr][isc] : "";
          rowSnap.push(fVal ? fVal : inputOldValues[isr][isc]);
        }
        oldInputSnapshot.push(rowSnap);
      }
      try { oldInputIdFormat = sheetInput.getRange(2, 1, lastInputRow - 1, 1).getNumberFormat(); } catch (eFmtInp) {}
    }

    var settingMutated = false;
    var pelangganMutated = false;
    var inputMutated = false;
    var inputK1Mutated = false;
    try {
      if (sheetSetting) {
        settingMutated = true;
        if (settings.tarifDefault) sheetSetting.getRange("B1").setValue(defaultTarif);
        if (settings.namaUsaha) sheetSetting.getRange("B2").setValue(safeCell_(settings.namaUsaha));
        if (settings.periodeAktif) {
          sheetSetting.getRange("B3").setNumberFormat("@").setValue(cleanPeriode);
        }
        if (settings.alamatUsaha) sheetSetting.getRange("B4").setValue(safeCell_(settings.alamatUsaha));
        if (settings.kontakHp) sheetSetting.getRange("B5").setValue(safeCell_(settings.kontakHp));
        if (settings.catatanStruk) sheetSetting.getRange("B6").setValue(safeCell_(settings.catatanStruk));
        if (settings.namaBankRek) sheetSetting.getRange("B7").setValue(safeCell_(settings.namaBankRek));
        counts.settingsUpdated = 1;
      }

      if (sheetPelanggan) {
        pelangganMutated = true;
        if (lastCustomerRow > 1) {
          sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 5).clearContent();
        }
        if (cRows.length > 0) {
          sheetPelanggan.getRange(2, 1, cRows.length, 1).setNumberFormat("@");
          sheetPelanggan.getRange(2, 1, cRows.length, 5).setValues(cRows);
        }
        counts.customersReplaced = cRows.length;
      }

      if (sheetInput) {
        if (inputK1NeedsHeader) {
          inputK1Mutated = true;
          sheetInput.getRange(1, 11).setValue("LINK FOTO")
            .setFontWeight("bold").setBackground("#0f172a").setFontColor("#38bdf8").setHorizontalAlignment("center");
        }
        inputMutated = true;
        if (lastInputRow > 1) {
          sheetInput.getRange(2, 1, lastInputRow - 1, 11).clearContent();
        }
        if (mRows.length > 0) {
          sheetInput.getRange(2, 1, mRows.length, 1).setNumberFormat("@");
          sheetInput.getRange(2, 1, mRows.length, 11).setValues(mRows);
          if (typeof ensureLaporanRowCapacity_ === "function") {
            ensureLaporanRowCapacity_(ss, mRows.length + 1);
          }
        }
        counts.metersReplaced = mRows.length;
      }
      SpreadsheetApp.flush();
    } catch (errWriteMaster) {
      var rollbackErrors = [];
      if (inputMutated && sheetInput) {
        try {
          var clearInputRows = Math.max(lastInputRow > 1 ? lastInputRow - 1 : 0, mRows.length);
          if (clearInputRows > 0) {
            sheetInput.getRange(2, 1, clearInputRows, 11).clearContent();
          }
          if (oldInputSnapshot && oldInputSnapshot.length > 0) {
            if (oldInputIdFormat) sheetInput.getRange(2, 1, oldInputSnapshot.length, 1).setNumberFormat(oldInputIdFormat);
            sheetInput.getRange(2, 1, oldInputSnapshot.length, 11).setValues(oldInputSnapshot);
          }
        } catch (eRbInp) {
          rollbackErrors.push("INPUT METER: " + eRbInp);
        }
      }
      if (inputK1Mutated && sheetInput) {
        try {
          sheetInput.getRange(1, 11).setValue(oldInputK1Value);
        } catch (eRbK1) {
          rollbackErrors.push("INPUT METER K1: " + eRbK1);
        }
      }
      if (pelangganMutated && sheetPelanggan) {
        try {
          var clearCustRows = Math.max(lastCustomerRow > 1 ? lastCustomerRow - 1 : 0, cRows.length);
          if (clearCustRows > 0) {
            sheetPelanggan.getRange(2, 1, clearCustRows, 5).clearContent();
          }
          if (oldCustomerSnapshot && oldCustomerSnapshot.length > 0) {
            if (oldCustomerIdFormat) sheetPelanggan.getRange(2, 1, oldCustomerSnapshot.length, 1).setNumberFormat(oldCustomerIdFormat);
            sheetPelanggan.getRange(2, 1, oldCustomerSnapshot.length, 5).setValues(oldCustomerSnapshot);
          }
        } catch (eRbCust) {
          rollbackErrors.push("DATA PELANGGAN: " + eRbCust);
        }
      }
      if (settingMutated && sheetSetting && oldSettingSnapshot) {
        try {
          if (oldSettingB3Format) sheetSetting.getRange("B3").setNumberFormat(oldSettingB3Format);
          sheetSetting.getRange("B1:B7").setValues(oldSettingSnapshot);
        } catch (eRbSet) {
          rollbackErrors.push("SETTING: " + eRbSet);
        }
      }
      try { SpreadsheetApp.flush(); } catch (eFlushRb) {}
      if (typeof hapusFotoMeterDrive_ === "function") {
        for (var rbNewFoto = 0; rbNewFoto < newUploadedFotoRefs.length; rbNewFoto++) {
          try { hapusFotoMeterDrive_(newUploadedFotoRefs[rbNewFoto]); } catch (eRbFoto2) {}
        }
      }
      return {
        success: false,
        status: "error",
        code: "REPLACE_MASTER_WRITE_FAILED",
        backupName: backupName,
        rollbackSucceeded: rollbackErrors.length === 0,
        message: rollbackErrors.length === 0
          ? "Sinkronisasi ganti data master gagal saat menulis sheet (" + errWriteMaster + "). Data lama berhasil dipulihkan (backup: " + backupName + ")."
          : "Sinkronisasi ganti data master gagal (" + errWriteMaster + ") dan pemulihan sebagian gagal (" + rollbackErrors.join("; ") + "). Segera periksa backup: " + backupName + "."
      };
    }

    // Hapus foto lama di Drive HANYA setelah seluruh penulisan sheet dan flush berhasil.
    if (sheetInput && typeof hapusFotoMeterDrive_ === "function") {
      var keptFotoIds = {};
      for (var kf = 0; kf < mRows.length; kf++) {
        var kfRef = String(mRows[kf][10] || "").trim();
        if (!kfRef) continue;
        var kfId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(kfRef) : "";
        if (kfId) keptFotoIds[kfId] = true;
        keptFotoIds[kfRef] = true;
      }
      for (var oldKey in existingFotoMap) {
        if (!Object.prototype.hasOwnProperty.call(existingFotoMap, oldKey)) continue;
        var oldRef = existingFotoMap[oldKey];
        var oldFileId = typeof extractDriveFileIdGas_ === "function" ? extractDriveFileIdGas_(oldRef) : "";
        if ((!oldFileId || !keptFotoIds[oldFileId]) && !keptFotoIds[oldRef]) {
          try { hapusFotoMeterDrive_(oldRef); } catch (eDelOldFoto) {}
        }
      }
    }
  }

  SpreadsheetApp.flush();
  var skippedParts = [];
  if (counts.customersSkipped > 0) skippedParts.push(counts.customersSkipped + " pelanggan dilewati");
  if (counts.transactionsSkipped > 0) skippedParts.push(counts.transactionsSkipped + " transaksi dilewati");
  var skippedNotice = skippedParts.length > 0
    ? " (" + skippedParts.join(", ") + " karena tidak valid)"
    : "";
  var msg = mode === "append-missing"
    ? "Sinkronisasi tambah data baru selesai: +" +
      counts.customersAdded + " pelanggan, +" + counts.metersAdded + " meter, +" + counts.transactionsAdded + " transaksi" + skippedNotice + ". Data server yang sudah ada tetap aman."
    : "Sinkronisasi ganti data master selesai (backup: " + backupName + "): " +
      counts.customersReplaced + " pelanggan dan " + counts.metersReplaced + " meter diperbarui. Riwayat pembayaran tidak diubah.";
  var syncAuditMeta = backupName ? { backupName: backupName } : { mode: mode, backupSkipped: true };
  if (counts.customersSkipped > 0) {
    syncAuditMeta.customersSkipped = counts.customersSkipped;
  }
  if (counts.transactionsSkipped > 0) {
    syncAuditMeta.transactionsSkipped = counts.transactionsSkipped;
  }
  return {
    success: true,
    mode: mode,
    backupName: backupName,
    counts: counts,
    skippedCustomers: skippedCustomers,
    skippedTransactions: skippedTransactions,
    periodeAktif: cleanPeriode,
    message: msg,
    _audit: {
      entityType: "SYNC",
      entityId: backupName || mode,
      sebelum: "",
      sesudah: { mode: mode, counts: counts, periodeAktif: cleanPeriode },
      alasan: String(req.alasan || req.reason || (mode === "replace-master" ? "Ganti data master dengan konfirmasi" : "Tambah data baru dari aplikasi")),
      meta: syncAuditMeta
    }
  };
}

function bersihkanBackupDriveLama_(maxKeepRecent, dailyRetentionDays) {
  var keepRecent = Math.max(1, Number(maxKeepRecent) || MAX_DRIVE_BACKUPS);
  var keepDays = Math.max(1, Number(dailyRetentionDays) || MAX_DAILY_BACKUP_DAYS);
  var keepHarian = 14;
  var keepTutupPeriode = 12;
  var keepOps = 10;
  var groups = {
    manual: [],
    harian: [],
    tutup: [],
    ops: []
  };
  var seenIds = {};
  var collectFromIter = function(iter) {
    while (iter.hasNext()) {
      var file = iter.next();
      var fid = file.getId ? file.getId() : "";
      if (fid && seenIds[fid]) continue;
      if (fid) seenIds[fid] = true;
      var fname = String(file.getName() || "");
      var createdMs = file.getDateCreated ? file.getDateCreated().getTime() : 0;
      var mManual = fname.match(/^BACKUP_AIR_(\d{8})-(\d{6})$/);
      if (mManual) {
        groups.manual.push({ file: file, createdMs: createdMs, name: fname, dateKey: mManual[1] });
        continue;
      }
      var mHarian = fname.match(/^BACKUP_HARIAN_AMS_(\d{8})-(\d{6})$/);
      if (mHarian) {
        groups.harian.push({ file: file, createdMs: createdMs, name: fname, dateKey: mHarian[1] });
        continue;
      }
      var mTutup = fname.match(/^BACKUP_TUTUP_PERIODE_.+_(\d{8})-(\d{6})$/);
      if (mTutup) {
        groups.tutup.push({ file: file, createdMs: createdMs, name: fname, dateKey: mTutup[1] });
        continue;
      }
      var mOps = fname.match(/^BACKUP_(?:AIR_RESET|MIGRASI_V2)_.*(\d{8})-(\d{6})$/);
      if (mOps) {
        groups.ops.push({ file: file, createdMs: createdMs, name: fname, dateKey: mOps[1] });
      }
    }
  };

  var usedAnyFolder = false;
  var searchQuery = "(title contains 'BACKUP_AIR_' or title contains 'BACKUP_HARIAN_AMS_' or title contains 'BACKUP_TUTUP_PERIODE_' or title contains 'BACKUP_MIGRASI_V2_') and trashed = false";
  var collectFolderFiles = function(folder) {
    if (!folder) return;
    usedAnyFolder = true;
    if (folder.searchFiles) {
      collectFromIter(folder.searchFiles(searchQuery));
    } else if (folder.getFiles) {
      collectFromIter(folder.getFiles());
    }
  };
  try {
    if (typeof getBanyuBackupFolder_ === "function") {
      var cats = ["Harian", "Tutup Periode", "Migrasi", "Manual", "Reset"];
      for (var cIdx = 0; cIdx < cats.length; cIdx++) {
        try {
          collectFolderFiles(getBanyuBackupFolder_(cats[cIdx]));
        } catch (errCatScan) {}
      }
    }
  } catch (errBanyuScan) {}
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss && ss.getId) {
      var parents = DriveApp.getFileById(ss.getId()).getParents();
      while (parents.hasNext()) {
        collectFolderFiles(parents.next());
      }
    }
  } catch (errParent) {}

  if (!usedAnyFolder && DriveApp.searchFiles) {
    collectFromIter(DriveApp.searchFiles(searchQuery));
  }

  var sortNewestFirst = function(a, b) {
    if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
    return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0);
  };

  var trashFailures = 0;
  var pruneSimple = function(list, maxKeep) {
    if (list.length <= maxKeep) return;
    list.sort(sortNewestFirst);
    for (var idx = maxKeep; idx < list.length; idx++) {
      try {
        list[idx].file.setTrashed(true);
      } catch (errTrashSimple) {
        trashFailures++;
        console.error("Gagal membuang backup lama '" + list[idx].name + "': " + errTrashSimple);
      }
    }
  };

  var backups = groups.manual;
  if (backups.length > keepRecent) {
    backups.sort(sortNewestFirst);
    var cutoffDate = new Date(Date.now() - (keepDays - 1) * 24 * 60 * 60 * 1000);
    var cutoffKey = Utilities.formatDate(cutoffDate, "Asia/Jakarta", "yyyyMMdd");
    var keptByDay = {};
    for (var i = 0; i < backups.length; i++) {
      var b = backups[i];
      if (i < keepRecent) {
        keptByDay[b.dateKey] = true;
        continue;
      }
      if (b.dateKey >= cutoffKey && !keptByDay[b.dateKey]) {
        keptByDay[b.dateKey] = true;
        continue;
      }
      try {
        b.file.setTrashed(true);
      } catch (errTrash) {
        trashFailures++;
        console.error("Gagal membuang backup manual lama '" + b.name + "': " + errTrash);
      }
    }
  }

  pruneSimple(groups.harian, keepHarian);
  pruneSimple(groups.tutup, keepTutupPeriode);
  pruneSimple(groups.ops, keepOps);
  if (trashFailures > 0) {
    console.error("Peringatan pembersihan backup Drive: " + trashFailures + " file gagal dibuang.");
  }
}

function bersihkanSheetUsersPadaBackup_(backupFile) {
  if (!backupFile || !backupFile.getId) return;
  var backupSs = SpreadsheetApp.openById(backupFile.getId());
  var sheetUsers = backupSs.getSheetByName("USERS");
  if (!sheetUsers) return;
  var lastRow = sheetUsers.getLastRow();
  if (lastRow >= 2) {
    var count = lastRow - 1;
    var redactedValues = [];
    for (var r = 0; r < count; r++) {
      redactedValues.push(["[REDACTED]"]);
    }
    sheetUsers.getRange(2, 3, count, 1).setValues(redactedValues);
    SpreadsheetApp.flush();
    // DR-005: verifikasi ulang seluruh kolom password benar-benar ter-redaksi.
    var verifiedValues = sheetUsers.getRange(2, 3, count, 1).getValues();
    for (var vr = 0; vr < verifiedValues.length; vr++) {
      if (String(verifiedValues[vr][0] || "") !== "[REDACTED]") {
        throw new Error("Verifikasi redaksi password backup gagal pada baris USERS " + (vr + 2) + ".");
      }
    }
  }
}

function getApiDefaultPeriode_() {
  if (typeof getDefaultPeriodeJakarta_ === "function") return getDefaultPeriodeJakarta_();
  if (typeof getPeriodeSaatIniJakarta_ === "function") return getPeriodeSaatIniJakarta_();
  return Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM");
}

function formatPeriodeSheet(val) {
  if (!val) return getApiDefaultPeriode_();
  var bulanId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    var ym = Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM").split("-");
    var idx = parseInt(ym[1], 10) - 1;
    return (bulanId[idx] || ym[1]) + " " + ym[0];
  }
  var str = String(val).trim();
  var stripped = str.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(stripped) || /\b(GMT|UTC)\b/i.test(stripped) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(stripped)) {
    var parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      var ymIso = Utilities.formatDate(parsed, "Asia/Jakarta", "yyyy-MM").split("-");
      var idxIso = parseInt(ymIso[1], 10) - 1;
      return (bulanId[idxIso] || ymIso[1]) + " " + ymIso[0];
    }
  }
  var ymOnly = str.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (ymOnly) {
    var idxYm = parseInt(ymOnly[2], 10) - 1;
    if (idxYm >= 0 && idxYm < 12) {
      return bulanId[idxYm] + " " + ymOnly[1];
    }
  }
  return str || getApiDefaultPeriode_();
}

function formatTanggalSheet(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd HH:mm:ss");
  }
  var str = String(val).trim();
  if (!str) return "";

  // 1. YYYY-MM-DD[ HH:mm[:ss]]
  var ymdOnly = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (ymdOnly) {
    return (
      ymdOnly[1] + "-" +
      ("0" + ymdOnly[2]).slice(-2) + "-" +
      ("0" + ymdOnly[3]).slice(-2) + " " +
      ("0" + (ymdOnly[4] || "00")).slice(-2) + ":" +
      ("0" + (ymdOnly[5] || "00")).slice(-2) + ":" +
      ("0" + (ymdOnly[6] || "00")).slice(-2)
    );
  }

  // 2. DD/MM/YYYY[ HH:mm[:ss]]
  var dmyOnly = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (dmyOnly) {
    return (
      dmyOnly[3] + "-" +
      ("0" + dmyOnly[2]).slice(-2) + "-" +
      ("0" + dmyOnly[1]).slice(-2) + " " +
      ("0" + (dmyOnly[4] || "00")).slice(-2) + ":" +
      ("0" + (dmyOnly[5] || "00")).slice(-2) + ":" +
      ("0" + (dmyOnly[6] || "00")).slice(-2)
    );
  }

  // 3. ISO timestamp or raw Date.toString() e.g. "Thu Dec 10 2026 21:26:39 GMT+0700 (Waktu Indonesia Barat)"
  var stripped = str.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(stripped) || /\b(GMT|UTC)\b/i.test(stripped) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(stripped)) {
    var parsed = new Date(stripped);
    if (!isNaN(parsed.getTime())) {
      return Utilities.formatDate(parsed, "GMT+7", "yyyy-MM-dd HH:mm:ss");
    }
  }

  return str;
}

function periodToMonthKeySheet(periodeStr) {
  var clean = formatPeriodeSheet(periodeStr);
  var aliases = {
    januari: "01", jan: "01", january: "01",
    februari: "02", feb: "02", february: "02",
    maret: "03", mar: "03", march: "03",
    april: "04", apr: "04",
    mei: "05", may: "05",
    juni: "06", jun: "06", june: "06",
    juli: "07", jul: "07", july: "07",
    agustus: "08", agu: "08", ags: "08", aug: "08", august: "08",
    september: "09", sep: "09", sept: "09",
    oktober: "10", okt: "10", oct: "10", october: "10",
    november: "11", nov: "11", nopember: "11",
    desember: "12", des: "12", dec: "12", december: "12"
  };
  var ymMatch = String(clean).match(/^(\d{4})[-/](\d{1,2})$/);
  if (ymMatch) {
    return ymMatch[1] + "-" + ("0" + ymMatch[2]).slice(-2);
  }
  var parts = String(clean).trim().split(/[\s\-/]+/);
  if (parts.length >= 2) {
    var mNum = aliases[parts[0].toLowerCase()];
    var yNum = parts[parts.length - 1];
    if (mNum && /^\d{4}$/.test(yNum)) {
      return yNum + "-" + mNum;
    }
  }
  return "";
}

function parseValidTanggalMonthKey_(formattedDateStr) {
  if (!formattedDateStr) return "";
  var match = String(formattedDateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[\s]+(\d{2}):(\d{2}):(\d{2}))?$/);
  if (!match) return "";
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  var checkDate = new Date(year, month - 1, day);
  if (
    checkDate.getFullYear() !== year ||
    checkDate.getMonth() !== month - 1 ||
    checkDate.getDate() !== day
  ) {
    return "";
  }
  if (match[4] !== undefined) {
    var hour = Number(match[4]);
    var minute = Number(match[5]);
    var second = Number(match[6]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return "";
    }
  }
  return match[1] + "-" + match[2];
}

function getTxMonthKeySheet(txTanggal, noTransaksi) {
  var tStr = formatTanggalSheet(txTanggal);
  var ymd = tStr.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    return ymd[1] + "-" + ("0" + ymd[2]).slice(-2);
  }
  var dmy = tStr.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return dmy[3] + "-" + ("0" + dmy[2]).slice(-2);
  }
  if (noTransaksi) {
    var trx = String(noTransaksi).match(/TRX-(\d{4})(\d{2})/);
    if (trx) return trx[1] + "-" + trx[2];
  }
  return "";
}

function ambilSettings() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  var settings = {
    tarifDefault: 19000,
    namaUsaha: "Distribusi Air",
    periodeAktif: getApiDefaultPeriode_(),
    alamatUsaha: "Wilayah Operasional Distribusi Air",
    kontakHp: "081234567890",
    catatanStruk: "Terima kasih.",
    namaBankRek: "Kasir Tunai / Rekening Operasional",
    batasLonjakan: 40,
    batasSelisihRekonsiliasi: 50000
  };
  if (sheetSetting) {
    if (sheetSetting.getMaxRows() < 9) {
      sheetSetting.insertRowsAfter(sheetSetting.getMaxRows(), 9 - sheetSetting.getMaxRows());
    }
    var sVals = sheetSetting.getRange("B1:B9").getValues();
    settings.tarifDefault = Number(sVals[0][0]) || 19000;
    settings.namaUsaha = String(sVals[1][0] || settings.namaUsaha);
    settings.periodeAktif = formatPeriodeSheet(sVals[2][0]);
    settings.alamatUsaha = String(sVals[3][0] || settings.alamatUsaha);
    settings.kontakHp = String(sVals[4][0] || settings.kontakHp);
    settings.catatanStruk = String(sVals[5][0] || settings.catatanStruk);
    settings.namaBankRek = String(sVals[6][0] || settings.namaBankRek);
    var batasVal = Number(sVals[7][0]);
    settings.batasLonjakan = (isFinite(batasVal) && batasVal > 0) ? batasVal : 40;
    var rawSelisih = sVals[8][0];
    var selisihVal = (rawSelisih === "" || rawSelisih === null || rawSelisih === undefined) ? NaN : Number(rawSelisih);
    settings.batasSelisihRekonsiliasi = (isFinite(selisihVal) && selisihVal >= 0) ? selisihVal : 50000;
  }
  return { status: "success", settings: settings };
}

function updateSettingsApi(settings, alasanParam) {
  var cfg = settings || {};
  var rawAlasan = alasanParam || cfg.alasan || cfg.reason || "";
  var alasanCheck = typeof validasiAlasanMin_ === "function"
    ? validasiAlasanMin_(rawAlasan, 5, "Alasan perubahan pengaturan")
    : (String(rawAlasan).trim().length >= 5
      ? { ok: true, value: String(rawAlasan).trim() }
      : { ok: false, message: "Alasan perubahan pengaturan wajib diisi minimal 5 karakter." });
  if (!alasanCheck.ok) {
    return { success: false, status: "error", message: alasanCheck.message };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetSetting = ss.getSheetByName("SETTING");
  if (!sheetSetting) {
    return { success: false, status: "error", message: "Sheet SETTING tidak ditemukan." };
  }
  if (sheetSetting.getMaxRows() < 9) {
    sheetSetting.insertRowsAfter(sheetSetting.getMaxRows(), 9 - sheetSetting.getMaxRows());
  }
  var beforeVals = sheetSetting.getRange("B1:B9").getValues();
  var beforeBatas = Number(beforeVals[7][0]);
  var rawBeforeSelisih = beforeVals[8][0];
  var beforeSelisih = (rawBeforeSelisih === "" || rawBeforeSelisih === null || rawBeforeSelisih === undefined) ? NaN : Number(rawBeforeSelisih);
  var before = {
    tarifDefault: Number(beforeVals[0][0]) || 0,
    namaUsaha: String(beforeVals[1][0] || ""),
    alamatUsaha: String(beforeVals[3][0] || ""),
    kontakHp: String(beforeVals[4][0] || ""),
    catatanStruk: String(beforeVals[5][0] || ""),
    namaBankRek: String(beforeVals[6][0] || ""),
    batasLonjakan: (isFinite(beforeBatas) && beforeBatas > 0) ? beforeBatas : 40,
    batasSelisihRekonsiliasi: (isFinite(beforeSelisih) && beforeSelisih >= 0) ? beforeSelisih : 50000
  };
  var frozenRows = 0;
  var nextVals = beforeVals.map(function(row) { return [row[0]]; });
  if (cfg.tarifDefault !== undefined && Number(cfg.tarifDefault) > 0) {
    var nextTarif = Number(cfg.tarifDefault);
    if (nextTarif !== before.tarifDefault) {
      // Bekukan tarif seluruh baris INPUT METER yang sudah dicatat SEBELUM mengubah SETTING!B1
      frozenRows = bekukanTarifBarisTercatat_(ss, before.tarifDefault || 19000);
    }
    nextVals[0][0] = nextTarif;
  }
  if (cfg.namaUsaha !== undefined) nextVals[1][0] = safeCell_(String(cfg.namaUsaha));
  // Pertahankan nextVals[2][0] (B3 / periodeAktif) tanpa diubah
  if (cfg.alamatUsaha !== undefined) nextVals[3][0] = safeCell_(String(cfg.alamatUsaha));
  if (cfg.kontakHp !== undefined) nextVals[4][0] = safeCell_(String(cfg.kontakHp));
  if (cfg.catatanStruk !== undefined) nextVals[5][0] = safeCell_(String(cfg.catatanStruk));
  if (cfg.namaBankRek !== undefined) nextVals[6][0] = safeCell_(String(cfg.namaBankRek));
  if (cfg.batasLonjakan !== undefined && isFinite(Number(cfg.batasLonjakan)) && Number(cfg.batasLonjakan) > 0) {
    if (String(sheetSetting.getRange("A8").getValue() || "").trim() === "") {
      sheetSetting.getRange("A8").setValue("Batas Lonjakan Pemakaian (m³)");
    }
    nextVals[7][0] = Math.round(Number(cfg.batasLonjakan));
  }
  if (cfg.batasSelisihRekonsiliasi !== undefined && isFinite(Number(cfg.batasSelisihRekonsiliasi)) && Number(cfg.batasSelisihRekonsiliasi) >= 0) {
    if (String(sheetSetting.getRange("A9").getValue() || "").trim() === "") {
      sheetSetting.getRange("A9").setValue("Batas Selisih Rekonsiliasi");
    }
    nextVals[8][0] = Math.round(Number(cfg.batasSelisihRekonsiliasi));
  }
  sheetSetting.getRange("B1:B9").setValues(nextVals);
  SpreadsheetApp.flush();
  var afterVals = sheetSetting.getRange("B1:B9").getValues();
  var afterBatas = Number(afterVals[7][0]);
  var rawAfterSelisih = afterVals[8][0];
  var afterSelisih = (rawAfterSelisih === "" || rawAfterSelisih === null || rawAfterSelisih === undefined) ? NaN : Number(rawAfterSelisih);
  var after = {
    tarifDefault: Number(afterVals[0][0]) || 0,
    namaUsaha: String(afterVals[1][0] || ""),
    alamatUsaha: String(afterVals[3][0] || ""),
    kontakHp: String(afterVals[4][0] || ""),
    catatanStruk: String(afterVals[5][0] || ""),
    namaBankRek: String(afterVals[6][0] || ""),
    batasLonjakan: (isFinite(afterBatas) && afterBatas > 0) ? afterBatas : 40,
    batasSelisihRekonsiliasi: (isFinite(afterSelisih) && afterSelisih >= 0) ? afterSelisih : 50000
  };
  return {
    success: true,
    status: "success",
    frozenRows: frozenRows,
    message: "Pengaturan berhasil disimpan ke server.",
    _audit: {
      entityType: "SETTINGS",
      entityId: "SETTING",
      sebelum: before,
      sesudah: after,
      alasan: alasanCheck.value,
      meta: frozenRows > 0 ? { frozenTarifRows: frozenRows } : ""
    }
  };
}

function ambilDataPelanggan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
  var customers = [];
  if (sheetPelanggan) {
    var cData = sheetPelanggan.getDataRange().getValues();
    for (var i = 1; i < cData.length; i++) {
      if (cData[i][0]) {
        var cTunggakan = Math.max(0, Number(cData[i][3]) || 0);
        customers.push({
          id: String(cData[i][0]),
          nama: String(cData[i][1]),
          meterAwal: Number(cData[i][2]) || 0,
          tunggakan: cTunggakan,
          status: cTunggakan > 0 ? "BELUM LUNAS" : "LUNAS"
        });
      }
    }
  }
  return { status: "success", customers: customers };
}

function parseStrictRoleGas_(roleRaw) {
  var r = String(roleRaw === undefined || roleRaw === null ? "" : roleRaw).trim().toLowerCase();
  if (r === "admin" || r === "petugas" || r === "pencatat") return r;
  return null;
}

function normalizeRoleGas_(roleRaw) {
  var r = String(roleRaw || "").trim().toLowerCase();
  if (r === "admin") return "admin";
  if (r === "petugas") return "petugas";
  return "pencatat";
}

function isPencatatSession_(session) {
  return Boolean(session && normalizeRoleGas_(session.role) === "pencatat");
}

function isNonAdminSession_(session) {
  if (!session) return false;
  var r = normalizeRoleGas_(session.role);
  return r === "petugas" || r === "pencatat";
}

function isPetugasSession_(session) {
  return isNonAdminSession_(session);
}

var REVISION_REQUEST_TYPES_ = ["REVISI_METER", "RESET_METER", "REVISI_BAYAR", "BATAL_BAYAR"];
var REVISION_REQUEST_HEADERS_ = [
  "ID_AJUAN", "TIMESTAMP", "TIPE", "TARGET_ID", "NAMA_PELANGGAN", "PERIODE",
  "DATA_LAMA_JSON", "DATA_BARU_JSON", "ALASAN", "PEMOHON_USERNAME",
  "PEMOHON_NAMA", "PEMOHON_ROLE", "STATUS", "ADMIN_NAMA", "ADMIN_TIMESTAMP", "CATATAN_ADMIN"
];

function ensureRevisionRequestsSheet_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = targetSs.getSheetByName("PENGAJUAN_REVISI");
  if (!sheet) {
    sheet = targetSs.insertSheet("PENGAJUAN_REVISI");
  }
  if (sheet.getMaxColumns() < 16) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 16 - sheet.getMaxColumns());
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange("A1:P1").setValues([REVISION_REQUEST_HEADERS_]);
    sheet.getRange("A1:P1")
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#38bdf8")
      .setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  } else {
    var existingRevHeaders = sheet.getRange(1, 1, 1, REVISION_REQUEST_HEADERS_.length).getValues()[0];
    for (var rhIdx = 0; rhIdx < REVISION_REQUEST_HEADERS_.length; rhIdx++) {
      if (String(existingRevHeaders[rhIdx] || "").trim() === "") {
        sheet.getRange(1, rhIdx + 1)
          .setValue(REVISION_REQUEST_HEADERS_[rhIdx])
          .setFontWeight("bold")
          .setBackground("#0f172a")
          .setFontColor("#38bdf8")
          .setHorizontalAlignment("center");
      }
    }
  }
  return sheet;
}

function stripDataImages_(val) {
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    return val.indexOf("data:image/") === 0 ? "" : val;
  }
  if (Array.isArray(val)) {
    return val.map(stripDataImages_);
  }
  if (typeof val === "object") {
    var out = {};
    var keys = Object.keys(val);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "fotoMeter" && typeof val[k] === "string" && val[k].indexOf("data:image/") === 0) {
        continue;
      }
      out[k] = stripDataImages_(val[k]);
    }
    return out;
  }
  return val;
}

function safeParseJsonObj_(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    var parsed = JSON.parse(String(raw || "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function formatRevisionRequestRow_(row) {
  var formattedTs = row[1] ? formatTanggalSheet(row[1]) : "";
  var formattedAdminTs = row[14] ? formatTanggalSheet(row[14]) : "";
  return {
    idAjuan: String(row[0] || "").trim(),
    timestamp: formattedTs || String(row[1] || "").trim(),
    tipe: String(row[2] || "").trim().toUpperCase(),
    targetId: String(row[3] || "").trim(),
    namaPelanggan: String(row[4] || "").trim(),
    periode: String(row[5] || "").trim(),
    dataLama: safeParseJsonObj_(row[6]),
    dataBaru: safeParseJsonObj_(row[7]),
    alasan: String(row[8] || "").trim(),
    pemohonUsername: String(row[9] || "").trim(),
    pemohonNama: String(row[10] || "").trim(),
    pemohonRole: normalizeRoleGas_(row[11]),
    status: String(row[12] || "PENDING").trim().toUpperCase(),
    adminNama: String(row[13] || "").trim() || undefined,
    adminTimestamp: formattedAdminTs || String(row[14] || "").trim() || undefined,
    catatanAdmin: String(row[15] || "").trim() || undefined
  };
}

function ambilPengajuanRevisi_(ss) {
  var targetSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = targetSs.getSheetByName("PENGAJUAN_REVISI");
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][0]) {
      list.push(formatRevisionRequestRow_(rows[i]));
    }
  }
  list.reverse();
  return list;
}

function scopeRevisionRequestsForSession_(list, session) {
  var arr = Array.isArray(list) ? list : [];
  if (isNonAdminSession_(session)) {
    var sesUser = String(session.username || "").trim().toLowerCase();
    return arr.filter(function(item) {
      return String(item.pemohonUsername || "").trim().toLowerCase() === sesUser;
    });
  }
  var pending = [];
  var processed = [];
  for (var i = 0; i < arr.length; i++) {
    if (String(arr[i].status || "").toUpperCase() === "PENDING") {
      pending.push(arr[i]);
    } else if (processed.length < 50) {
      processed.push(arr[i]);
    }
  }
  return pending.concat(processed);
}

function submitRevisionRequestApi_(data, session) {
  var tipe = String((data && data.tipe) || "").trim().toUpperCase();
  if (REVISION_REQUEST_TYPES_.indexOf(tipe) === -1) {
    return { success: false, status: "error", message: "Tipe pengajuan revisi tidak valid: " + tipe };
  }
  var sesRole = normalizeRoleGas_(session && session.role);
  if (sesRole === "pencatat" && tipe !== "REVISI_METER" && tipe !== "RESET_METER") {
    return {
      success: false,
      status: "error",
      forbidden: true,
      message: "Akses ditolak. Akun Pencatat hanya dapat mengajukan revisi atau pembatalan catatan meter."
    };
  }
  var targetId = String((data && data.targetId) || "").trim();
  if (!targetId) {
    return { success: false, status: "error", message: "Target ID pelanggan atau nomor transaksi wajib diisi." };
  }
  var alasan = String((data && (data.alasan || data.reason)) || "").trim();
  if (alasan.length < 5) {
    return { success: false, status: "error", message: "Alasan pengajuan revisi wajib diisi minimal 5 karakter." };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingRes = ambilSettings();
  var serverPeriodeAktif = String((settingRes.settings && settingRes.settings.periodeAktif) || "").trim();
  var activeKey = periodToMonthKeySheet(serverPeriodeAktif);
  if ((tipe === "REVISI_METER" || tipe === "RESET_METER") && data && data.periode !== undefined && data.periode !== null && String(data.periode).trim() !== "") {
    var reqPeriodeKey = periodToMonthKeySheet(formatPeriodeSheet(data.periode));
    if (activeKey && reqPeriodeKey && reqPeriodeKey !== activeKey) {
      return {
        success: false,
        status: "error",
        code: "PERIOD_CLOSED",
        message: "Pengajuan revisi meter berasal dari periode (" + formatPeriodeSheet(data.periode) + ") yang berbeda dengan periode aktif (" + serverPeriodeAktif + ")."
      };
    }
  }
  var periodeAktif = serverPeriodeAktif;

  var serverDataLama = null;
  var serverNamaPelanggan = "";

  if (tipe === "REVISI_METER" || tipe === "RESET_METER") {
    var sheetInput = ss.getSheetByName("INPUT METER");
    var foundMeter = false;
    var hasRecordedMeter = false;
    if (sheetInput && sheetInput.getLastRow() >= 2) {
      var mRows = sheetInput.getDataRange().getValues();
      for (var m = 1; m < mRows.length; m++) {
        if (String(mRows[m][0] || "").trim().toUpperCase() === targetId.toUpperCase()) {
          foundMeter = true;
          var rawKini = mRows[m][3];
          if (rawKini !== "" && rawKini !== null && rawKini !== undefined && String(rawKini).trim() !== "") {
            var numKini = Number(rawKini);
            if (isFinite(numKini)) {
              hasRecordedMeter = true;
              serverNamaPelanggan = String(mRows[m][1] || "").trim();
              serverDataLama = {
                meterLalu: Number(mRows[m][2]) || 0,
                meterKini: numKini,
                pemakaian: Number(mRows[m][4]) || 0,
                tarif: Number(mRows[m][5]) || 0,
                biayaAir: Number(mRows[m][6]) || 0,
                tunggakanLalu: Number(mRows[m][7]) || 0,
                totalTagihan: Number(mRows[m][8]) || 0,
                fotoUrl: String(mRows[m][10] || "").trim()
              };
            }
          }
          break;
        }
      }
    }
    if (!foundMeter) {
      return {
        success: false,
        status: "error",
        message: "Pelanggan '" + targetId + "' tidak ditemukan di sheet INPUT METER."
      };
    }
    if (!hasRecordedMeter || !serverDataLama) {
      return {
        success: false,
        status: "error",
        message: "Meter pelanggan '" + targetId + "' belum dicatat pada periode aktif."
      };
    }
  }

  if (tipe === "REVISI_BAYAR" || tipe === "BATAL_BAYAR") {
    var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
    var foundTx = null;
    if (sheetRiwayat && sheetRiwayat.getLastRow() >= 2) {
      var rRows = sheetRiwayat.getDataRange().getValues();
      for (var r = 1; r < rRows.length; r++) {
        if (String(rRows[r][0] || "").trim().toUpperCase() === targetId.toUpperCase()) {
          foundTx = {
            noTransaksi: String(rRows[r][0] || "").trim(),
            tanggal: formatTanggalSheet(rRows[r][1]),
            idPelanggan: String(rRows[r][2] || "").trim(),
            namaPelanggan: String(rRows[r][3] || "").trim(),
            jumlahBayar: Number(rRows[r][4]) || 0,
            sisaTunggakan: Number(rRows[r][5]) || 0,
            metode: String(rRows[r][6] || "").trim(),
            kasir: String(rRows[r][7] || "").trim(),
            keterangan: String(rRows[r][10] || "").trim(),
            _kasirUsername: String(rRows[r][11] || "").trim()
          };
          break;
        }
      }
    }
    if (!foundTx) {
      return { success: false, status: "error", message: "Transaksi '" + targetId + "' tidak ditemukan." };
    }
    var foundMethodUpper = String(foundTx.metode || "").trim().toUpperCase();
    if (
      foundMethodUpper === "DIBATALKAN" ||
      foundMethodUpper === "PENYESUAIAN" ||
      foundMethodUpper.indexOf("REVISI") === 0
    ) {
      return {
        success: false,
        status: "error",
        message: "Transaksi dengan metode '" + foundTx.metode + "' tidak dapat diajukan revisi atau pembatalan."
      };
    }
    if (sesRole === "petugas") {
      var txKey = getTxMonthKeySheet(foundTx.tanggal, foundTx.noTransaksi);
      if (activeKey && txKey && txKey !== activeKey) {
        return { success: false, status: "error", forbidden: true, message: "Petugas hanya dapat mengajukan revisi transaksi pada periode aktif." };
      }
    }
    serverNamaPelanggan = foundTx.namaPelanggan;
    serverDataLama = {
      noTransaksi: foundTx.noTransaksi,
      tanggal: foundTx.tanggal,
      idPelanggan: foundTx.idPelanggan,
      namaPelanggan: foundTx.namaPelanggan,
      jumlahBayar: foundTx.jumlahBayar,
      sisaTunggakan: foundTx.sisaTunggakan,
      metode: foundTx.metode,
      kasir: foundTx.kasir,
      keterangan: foundTx.keterangan
    };
  }

  var dataLama = serverDataLama || stripDataImages_(safeParseJsonObj_(data && data.dataLama));
  var rawDataBaru = safeParseJsonObj_(data && data.dataBaru);
  var dataBaru = stripDataImages_(rawDataBaru);
  if (tipe === "REVISI_METER") {
    // F-06: Kontrak eksplisit — bandingkan fotoUrl dan fotoMeter secara independen terhadap foto lama
    var hasRawFotoUrl = rawDataBaru && Object.prototype.hasOwnProperty.call(rawDataBaru, "fotoUrl") && rawDataBaru.fotoUrl !== undefined;
    var hasRawFotoMeter = rawDataBaru && Object.prototype.hasOwnProperty.call(rawDataBaru, "fotoMeter") && rawDataBaru.fotoMeter !== undefined;
    var oldFotoVal = String(dataLama.fotoUrl || dataLama.fotoMeter || "").trim();
    var fotoUrlChanged = false;
    var fotoMeterChanged = false;
    if (hasRawFotoUrl) {
      var rawFotoUrlField = rawDataBaru.fotoUrl;
      fotoUrlChanged = (rawFotoUrlField !== null && typeof rawFotoUrlField !== "string")
        ? true
        : String(rawFotoUrlField === null ? "" : rawFotoUrlField).trim() !== oldFotoVal;
    }
    if (hasRawFotoMeter) {
      var rawFotoMeterField = rawDataBaru.fotoMeter;
      fotoMeterChanged = (rawFotoMeterField !== null && typeof rawFotoMeterField !== "string")
        ? true
        : String(rawFotoMeterField === null ? "" : rawFotoMeterField).trim() !== oldFotoVal;
    }
    if (fotoUrlChanged || fotoMeterChanged) {
      return {
        success: false,
        status: "error",
        code: "PHOTO_REVISION_UNSUPPORTED",
        message: "Perubahan foto meter belum didukung melalui jalur pengajuan revisi; ubah foto langsung melalui Admin."
      };
    }
    var reqMeterLalu = dataBaru.meterLalu !== undefined && dataBaru.meterLalu !== "" && dataBaru.meterLalu !== null
      ? Number(dataBaru.meterLalu)
      : Number(dataLama.meterLalu);
    var reqMeterKini = dataBaru.meterKini !== undefined && dataBaru.meterKini !== "" && dataBaru.meterKini !== null
      ? Number(dataBaru.meterKini)
      : Number(dataLama.meterKini);
    var maxMeterLimit = typeof MAX_METER_READING !== "undefined" ? MAX_METER_READING : 9999999;
    if (!isFinite(reqMeterLalu) || reqMeterLalu < 0 || reqMeterLalu > maxMeterLimit || !isFinite(reqMeterKini) || reqMeterKini < 0 || reqMeterKini > maxMeterLimit) {
      return { success: false, status: "error", message: "Angka meter lalu dan meter kini harus berupa angka valid (0 - " + maxMeterLimit.toLocaleString("id-ID") + ")." };
    }
    if (reqMeterKini < reqMeterLalu) {
      return { success: false, status: "error", message: "Meter kini tidak boleh lebih kecil dari meter lalu." };
    }
    var oldMeterLalu = dataLama.meterLalu !== undefined && dataLama.meterLalu !== "" ? Number(dataLama.meterLalu) : NaN;
    var oldMeterKini = dataLama.meterKini !== undefined && dataLama.meterKini !== "" ? Number(dataLama.meterKini) : NaN;
    var sameFoto = !fotoUrlChanged && !fotoMeterChanged;
    if (isFinite(oldMeterLalu) && isFinite(oldMeterKini) && reqMeterLalu === oldMeterLalu && reqMeterKini === oldMeterKini && sameFoto) {
      return { success: false, status: "error", message: "Data baru identik dengan data lama. Tidak ada perubahan untuk diajukan." };
    }
  } else if (tipe === "REVISI_BAYAR") {
    var reqBayar = dataBaru.jumlahBayar !== undefined && dataBaru.jumlahBayar !== "" && dataBaru.jumlahBayar !== null
      ? Number(dataBaru.jumlahBayar)
      : Number(dataLama.jumlahBayar);
    if (!isFinite(reqBayar) || reqBayar <= 0 || Math.floor(reqBayar) !== reqBayar) {
      return { success: false, status: "error", message: "Jumlah bayar harus berupa bilangan bulat Rupiah lebih besar dari 0." };
    }
    var rawReqMetode = String(dataBaru.metode !== undefined && dataBaru.metode !== "" ? dataBaru.metode : (dataLama.metode || "Tunai")).trim();
    var reqMetode = typeof normalisasiMetodeBayar_ === "function" ? normalisasiMetodeBayar_(rawReqMetode) : rawReqMetode;
    if (!reqMetode) {
      return { success: false, status: "error", message: "Metode pembayaran '" + rawReqMetode + "' tidak valid. Gunakan Tunai atau Transfer." };
    }
    var oldBayarVal = Number(dataLama.jumlahBayar);
    var oldMetodeVal = String(dataLama.metode || "").trim().toUpperCase();
    var oldKetVal = String(dataLama.keterangan || "").trim();
    var newKetVal = String(dataBaru.keterangan !== undefined ? dataBaru.keterangan : oldKetVal).trim();
    if (isFinite(oldBayarVal) && reqBayar === oldBayarVal && reqMetode.toUpperCase() === oldMetodeVal && newKetVal === oldKetVal) {
      return { success: false, status: "error", message: "Data baru identik dengan data lama. Tidak ada perubahan untuk diajukan." };
    }
  }

  var sheet = ensureRevisionRequestsSheet_(ss);
  var requestedId = String((data && data.idAjuan) || "").trim();
  var targetUpper = targetId.toUpperCase();
  if (sheet.getLastRow() >= 2) {
    var existingRows = sheet.getDataRange().getValues();
    for (var i = 1; i < existingRows.length; i++) {
      var eId = String(existingRows[i][0] || "").trim();
      var eTipe = String(existingRows[i][2] || "").trim().toUpperCase();
      var eTarget = String(existingRows[i][3] || "").trim().toUpperCase();
      var eStatus = String(existingRows[i][12] || "").trim().toUpperCase();
      if (requestedId && eId && eId === requestedId) {
        var existingPemohonUser = String(existingRows[i][9] || "").trim().toLowerCase();
        var reqPemohonUser = String((session && session.username) || "").trim().toLowerCase();
        var sameOwner = Boolean(reqPemohonUser && existingPemohonUser === reqPemohonUser);
        var sameScope = eTipe === tipe && eTarget === targetUpper;
        if (!sameOwner || !sameScope) {
          return {
            success: false,
            status: "error",
            code: "SUBMISSION_ID_CONFLICT",
            message: "ID pengajuan sudah digunakan."
          };
        }
        return {
          success: true,
          status: "success",
          alreadyProcessed: true,
          request: formatRevisionRequestRow_(existingRows[i]),
          message: "Pengajuan revisi sudah tercatat sebelumnya."
        };
      }
      if (eTarget === targetUpper && eStatus === "PENDING") {
        if (eTipe === tipe) {
          return {
            success: false,
            status: "error",
            code: "DUPLICATE_PENDING",
            message: "Masih ada pengajuan " + tipe.replace(/_/g, " ") + " yang menunggu persetujuan Admin untuk " + targetId + "."
          };
        }
        var conflictMeterPair = (tipe === "REVISI_METER" || tipe === "RESET_METER") && (eTipe === "REVISI_METER" || eTipe === "RESET_METER");
        var conflictPayPair = (tipe === "REVISI_BAYAR" || tipe === "BATAL_BAYAR") && (eTipe === "REVISI_BAYAR" || eTipe === "BATAL_BAYAR");
        if (conflictMeterPair || conflictPayPair) {
          return {
            success: false,
            status: "error",
            code: "CONFLICTING_PENDING",
            message: "Masih ada pengajuan " + eTipe.replace(/_/g, " ") + " yang menunggu persetujuan Admin untuk " + targetId + ". Selesaikan terlebih dahulu sebelum membuat pengajuan baru."
          };
        }
      }
    }
  }

  var now = new Date();
  var ts = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  var idAjuan = requestedId || ("REV-" + Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 8).toUpperCase());
  var namaPelanggan = serverNamaPelanggan || String((data && data.namaPelanggan) || "").trim();
  var pemohonUsername = String((session && session.username) || "").trim();
  var pemohonNama = String((session && session.namaLengkap) || pemohonUsername || "Petugas").trim();

  var newRow = [
    safeCell_(idAjuan),
    ts,
    tipe,
    safeCell_(targetId),
    safeCell_(namaPelanggan),
    safeCell_(periodeAktif),
    JSON.stringify(dataLama),
    JSON.stringify(dataBaru),
    safeCell_(alasan),
    safeCell_(pemohonUsername),
    safeCell_(pemohonNama),
    sesRole,
    "PENDING",
    "",
    "",
    ""
  ];
  var nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, 16).setNumberFormat("@").setValues([newRow]);
  SpreadsheetApp.flush();

  var reqObj = formatRevisionRequestRow_([
    idAjuan, ts, tipe, targetId, namaPelanggan, periodeAktif,
    JSON.stringify(dataLama), JSON.stringify(dataBaru), alasan,
    pemohonUsername, pemohonNama, sesRole, "PENDING", "", "", ""
  ]);

  return {
    success: true,
    status: "success",
    request: reqObj,
    message: "Pengajuan revisi berhasil dikirim ke Admin untuk ditinjau.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: dataLama,
      sesudah: { tipe: tipe, targetId: targetId, dataBaru: dataBaru, status: "PENDING" },
      alasan: alasan
    }
  };
}

function approveRevisionRequestApi_(data, session) {
  var idAjuan = String((data && data.idAjuan) || "").trim();
  if (!idAjuan) {
    return { success: false, status: "error", message: "ID pengajuan revisi wajib diisi." };
  }
  var catatanAdmin = String((data && data.catatanAdmin) || "").trim();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureRevisionRequestsSheet_(ss);
  if (sheet.getLastRow() < 2) {
    return { success: false, status: "error", message: "Pengajuan revisi tidak ditemukan." };
  }

  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;
  var existingObj = null;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === idAjuan) {
      foundRow = i + 1;
      existingObj = formatRevisionRequestRow_(rows[i]);
      break;
    }
  }
  if (foundRow === -1 || !existingObj) {
    return { success: false, status: "error", message: "Pengajuan revisi '" + idAjuan + "' tidak ditemukan." };
  }
  if (existingObj.status !== "PENDING") {
    return {
      success: true,
      status: "success",
      alreadyProcessed: true,
      request: existingObj,
      message: "Pengajuan revisi sudah diproses sebelumnya (" + existingObj.status + ")."
    };
  }

  var adminName = String((session && (session.namaLengkap || session.username)) || "Admin").trim();
  var combinedReason = "[Disetujui Admin " + adminName + " | Ajuan " + existingObj.pemohonNama + "]: " + existingObj.alasan;
  var newData = existingObj.dataBaru || {};
  var execRes = null;

  try {
    if (existingObj.tipe === "REVISI_METER") {
      var rawTargetMeter = (newData.meterKini !== undefined && newData.meterKini !== null && String(newData.meterKini).trim() !== "")
        ? newData.meterKini
        : newData.meterKiniBaru;
      var targetMeter = (rawTargetMeter !== undefined && rawTargetMeter !== null && String(rawTargetMeter).trim() !== "")
        ? Number(rawTargetMeter)
        : NaN;
      var targetMeterLalu = (newData.meterLalu !== undefined && newData.meterLalu !== null && String(newData.meterLalu).trim() !== "")
        ? Number(newData.meterLalu)
        : undefined;
      var oldDataRev = existingObj.dataLama || {};
      var expectedRevKini = oldDataRev.meterKini !== undefined && oldDataRev.meterKini !== "" && oldDataRev.meterKini !== null
        ? Number(oldDataRev.meterKini)
        : NaN;
      if (!isFinite(expectedRevKini)) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot meter lama pada pengajuan revisi tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = revisiMeterPelanggan(
        existingObj.targetId,
        targetMeter,
        combinedReason,
        adminName,
        targetMeterLalu,
        idAjuan,
        undefined,
        newData.konfirmasiLonjakan === true || (data && data.konfirmasiLonjakan === true),
        {
          periode: existingObj.periode || undefined,
          expectedMeterKini: expectedRevKini
        }
      );
    } else if (existingObj.tipe === "RESET_METER") {
      var oldDataReset = existingObj.dataLama || {};
      var expectedResetKini = oldDataReset.meterKini !== undefined && oldDataReset.meterKini !== "" && oldDataReset.meterKini !== null
        ? Number(oldDataReset.meterKini)
        : NaN;
      if (!isFinite(expectedResetKini)) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot meter lama pada pengajuan reset tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = batalCatatMeter(existingObj.targetId, combinedReason, {
        periode: existingObj.periode || undefined,
        expectedMeterKini: expectedResetKini,
        actionId: idAjuan,
        petugas: adminName
      });
    } else if (existingObj.tipe === "REVISI_BAYAR") {
      var oldDataRevPay = existingObj.dataLama || {};
      var expRevPayAmt = oldDataRevPay.jumlahBayar !== undefined && oldDataRevPay.jumlahBayar !== "" && oldDataRevPay.jumlahBayar !== null
        ? Number(oldDataRevPay.jumlahBayar)
        : NaN;
      if (!isFinite(expRevPayAmt) || expRevPayAmt <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot nominal lama pada pengajuan revisi pembayaran tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = revisiPembayaranApi({
        actionId: idAjuan,
        noTransaksi: existingObj.targetId,
        jumlahBayarBaru: Number(newData.jumlahBayar !== undefined ? newData.jumlahBayar : newData.jumlahBayarBaru),
        metode: newData.metode,
        kasir: newData.kasir || undefined,
        keterangan: newData.keterangan,
        alasan: combinedReason,
        allowClosedPeriod: data && data.allowClosedPeriod === true,
        expectedJumlahBayar: expRevPayAmt,
        expectedMetode: oldDataRevPay.metode || undefined
      }, session);
    } else if (existingObj.tipe === "BATAL_BAYAR") {
      var oldDataCancelPay = existingObj.dataLama || {};
      var expCancelPayAmt = oldDataCancelPay.jumlahBayar !== undefined && oldDataCancelPay.jumlahBayar !== "" && oldDataCancelPay.jumlahBayar !== null
        ? Number(oldDataCancelPay.jumlahBayar)
        : NaN;
      if (!isFinite(expCancelPayAmt) || expCancelPayAmt <= 0) {
        return {
          success: false,
          status: "error",
          code: "INVALID_SNAPSHOT",
          message: "Snapshot nominal lama pada pengajuan pembatalan pembayaran tidak valid atau kosong. Tolak pengajuan ini dan minta pengajuan ulang."
        };
      }
      execRes = batalkanPembayaran(
        existingObj.targetId,
        combinedReason,
        session,
        data && data.allowClosedPeriod === true,
        {
          expectedJumlahBayar: expCancelPayAmt,
          expectedMetode: oldDataCancelPay.metode || undefined
        }
      );
    } else {
      return { success: false, status: "error", message: "Tipe pengajuan tidak dikenal: " + existingObj.tipe };
    }
  } catch (errExec) {
    return {
      success: false,
      status: "error",
      message: "Gagal mengeksekusi pengajuan revisi: " + errExec.toString()
    };
  }

  if (execRes && (execRes.success === false || execRes.status === "error")) {
    var errOut = {
      success: false,
      status: "error",
      message: execRes.message || "Gagal mengeksekusi perubahan revisi pada data utama."
    };
    if (execRes.code) errOut.code = execRes.code;
    if (execRes.pemakaian !== undefined) errOut.pemakaian = execRes.pemakaian;
    if (execRes.batasLonjakan !== undefined) errOut.batasLonjakan = execRes.batasLonjakan;
    return errOut;
  }

  var adminTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  sheet.getRange(foundRow, 13, 1, 4).setNumberFormat("@").setValues([[
    "APPROVED",
    safeCell_(adminName),
    adminTs,
    safeCell_(catatanAdmin)
  ]]);
  SpreadsheetApp.flush();

  existingObj.status = "APPROVED";
  existingObj.adminNama = adminName;
  existingObj.adminTimestamp = adminTs;
  existingObj.catatanAdmin = catatanAdmin || undefined;

  return {
    success: true,
    status: "success",
    request: existingObj,
    executionResult: execRes,
    message: "Pengajuan revisi disetujui dan perubahan telah diterapkan ke Google Sheets.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: { status: "PENDING", tipe: existingObj.tipe, targetId: existingObj.targetId },
      sesudah: { status: "APPROVED", dataBaru: newData, catatanAdmin: catatanAdmin },
      alasan: combinedReason
    }
  };
}

function rejectRevisionRequestApi_(data, session) {
  var idAjuan = String((data && data.idAjuan) || "").trim();
  if (!idAjuan) {
    return { success: false, status: "error", message: "ID pengajuan revisi wajib diisi." };
  }
  var catatanAdmin = String((data && (data.catatanAdmin || data.alasan || data.reason)) || "").trim();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureRevisionRequestsSheet_(ss);
  if (sheet.getLastRow() < 2) {
    return { success: false, status: "error", message: "Pengajuan revisi tidak ditemukan." };
  }

  var rows = sheet.getDataRange().getValues();
  var foundRow = -1;
  var existingObj = null;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === idAjuan) {
      foundRow = i + 1;
      existingObj = formatRevisionRequestRow_(rows[i]);
      break;
    }
  }
  if (foundRow === -1 || !existingObj) {
    return { success: false, status: "error", message: "Pengajuan revisi '" + idAjuan + "' tidak ditemukan." };
  }
  if (existingObj.status !== "PENDING") {
    return {
      success: true,
      status: "success",
      alreadyProcessed: true,
      request: existingObj,
      message: "Pengajuan revisi sudah diproses sebelumnya (" + existingObj.status + ")."
    };
  }

  var adminName = String((session && (session.namaLengkap || session.username)) || "Admin").trim();
  var adminTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  sheet.getRange(foundRow, 13, 1, 4).setNumberFormat("@").setValues([[
    "REJECTED",
    safeCell_(adminName),
    adminTs,
    safeCell_(catatanAdmin)
  ]]);
  SpreadsheetApp.flush();

  existingObj.status = "REJECTED";
  existingObj.adminNama = adminName;
  existingObj.adminTimestamp = adminTs;
  existingObj.catatanAdmin = catatanAdmin || undefined;

  return {
    success: true,
    status: "success",
    request: existingObj,
    message: "Pengajuan revisi telah ditolak.",
    _audit: {
      entityType: "REVISION_REQUEST",
      entityId: idAjuan,
      sebelum: { status: "PENDING", tipe: existingObj.tipe, targetId: existingObj.targetId },
      sesudah: { status: "REJECTED", catatanAdmin: catatanAdmin },
      alasan: catatanAdmin || "Ditolak oleh Admin " + adminName
    }
  };
}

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

var ALL_DATA_CACHE_PREFIX = "AIR_ALL_DATA_V3_";
var ALL_DATA_CACHE_TTL = 60; // Simpan cache selama 60 detik

var DATA_WRITE_SEQ_PROP_KEY = "AIR_DATA_WRITE_SEQ";
var DATA_WRITE_TS_PROP_KEY = "AIR_DATA_WRITE_TS";
var DATA_WRITE_STALE_MS = 390000; // 6,5 menit (melampaui batas eksekusi 6 menit Google Apps Script)

function getDataWriteSeqState_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var rawSeq = props.getProperty(DATA_WRITE_SEQ_PROP_KEY);
    var rawTs = props.getProperty(DATA_WRITE_TS_PROP_KEY);
    var parsedSeq = parseInt(rawSeq, 10);
    var seq = (isFinite(parsedSeq) && parsedSeq >= 0) ? parsedSeq : 0;
    var startedAt = parseInt(rawTs, 10);
    if (!isFinite(startedAt) || startedAt < 0) startedAt = 0;
    var isOdd = (seq % 2) === 1;
    var isStale = isOdd && startedAt > 0 && (Date.now() - startedAt > DATA_WRITE_STALE_MS);
    return {
      seq: seq,
      startedAt: startedAt,
      inProgress: isOdd && !isStale,
      stale: isStale,
      error: false
    };
  } catch (e) {
    console.error("Gagal membaca status seqlock ScriptProperties: " + e);
    // Fail-closed: anggap snapshot tidak stabil bila ScriptProperties gagal dibaca
    return { seq: -1, startedAt: 0, inProgress: true, stale: false, error: true };
  }
}

function beginDataMutation_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var state = getDataWriteSeqState_();
    if (state.error) {
      console.error("Gagal menandai awal mutasi seqlock: status sebelumnya tidak dapat dibaca.");
      return -1;
    }
    var prevWasOdd = (state.seq % 2) === 1;
    var prevStartedAt = state.startedAt;
    var baseEven = prevWasOdd ? state.seq + 1 : state.seq;
    var oddSeq = baseEven + 1;
    // Tulis timestamp terlebih dulu agar pembaca yang melihat seq ganjil selalu memiliki ts yang valid
    props.setProperty(DATA_WRITE_TS_PROP_KEY, String(Date.now()));
    try {
      props.setProperty(DATA_WRITE_SEQ_PROP_KEY, String(oddSeq));
    } catch (eSeq) {
      try {
        if (prevWasOdd && prevStartedAt > 0) {
          // F-02-R1: pulihkan timestamp lama bila sequence sebelumnya masih ganjil/stale
          // agar status tidak berubah menjadi startedAt=0 (inProgress permanen).
          props.setProperty(DATA_WRITE_TS_PROP_KEY, String(prevStartedAt));
        } else if (!prevWasOdd) {
          props.deleteProperty(DATA_WRITE_TS_PROP_KEY);
        }
      } catch (eCleanTs) {}
      throw eSeq;
    }
    return oddSeq;
  } catch (e) {
    console.error("Gagal menandai awal mutasi seqlock: " + e);
    return -1;
  }
}

function endDataMutation_(oddSeq) {
  try {
    var props = PropertiesService.getScriptProperties();
    var targetEven;
    if (typeof oddSeq === "number" && oddSeq >= 1 && oddSeq % 2 === 1) {
      targetEven = oddSeq + 1;
    } else {
      var st = getDataWriteSeqState_();
      if (st.error) {
        console.error("Gagal menutup penanda mutasi seqlock: status tidak dapat dibaca.");
        return -1;
      }
      targetEven = (st.seq % 2 === 1) ? st.seq + 1 : st.seq;
    }
    props.setProperty(DATA_WRITE_SEQ_PROP_KEY, String(targetEven));
    props.deleteProperty(DATA_WRITE_TS_PROP_KEY);
    return targetEven;
  } catch (e) {
    console.error("Gagal menutup penanda mutasi seqlock: " + e);
    return -1;
  }
}

function getDataVersion_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(DATA_VERSION_PROP_KEY);
    var parsed = parseInt(raw, 10);
    return isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch (e) {
    return 0;
  }
}

function naikkanDataVersion_() {
  var props = PropertiesService.getScriptProperties();
  var next = getDataVersion_() + 1;
  props.setProperty(DATA_VERSION_PROP_KEY, String(next));
  return next;
}

function shiftMonthKeySheet_(monthKey, deltaMonths) {
  var m = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return "";
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10) - 1 + Number(deltaMonths || 0);
  var d = new Date(Date.UTC(year, month, 1));
  var yOut = d.getUTCFullYear();
  var mOut = ("0" + (d.getUTCMonth() + 1)).slice(-2);
  return yOut + "-" + mOut;
}

function getAllDataCacheKey_(periodeFilter, includeAllHistory, versionOverride) {
  var cleanKey = String(periodeFilter || "ALL").trim().toUpperCase().replace(/[^A-Z0-9]/g, "_");
  var scopeSuffix = cleanKey === "ALL" ? (includeAllHistory === true ? "_FULL" : "_RECENT") : "";
  var ver = typeof versionOverride === "number" && isFinite(versionOverride) ? versionOverride : getDataVersion_();
  return ALL_DATA_CACHE_PREFIX + ver + "_" + cleanKey + scopeSuffix;
}

var ARCHIVED_REPORTS_CACHE_PREFIX = "AIR_ARCHIVED_REPORTS_V1_";

var ALL_DATA_CACHE_CHUNK_BYTES = 90000;
var ALL_DATA_CACHE_MAX_CHUNKS = 7;

function utf8ByteLength_(str) {
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function splitUtf8SafeChunks_(str, maxBytes) {
  var chunks = [];
  var start = 0;
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    var charLen = 1;
    var charBytes = 1;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        charBytes = 4;
        charLen = 2;
      } else {
        charBytes = 3;
      }
    } else {
      charBytes = 3;
    }
    if (bytes + charBytes > maxBytes && i > start) {
      chunks.push(str.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += charBytes;
    if (charLen === 2) {
      i++;
    }
  }
  if (start < str.length) {
    chunks.push(str.slice(start));
  }
  return chunks;
}

function removeChunkedAllDataCache_(cache, baseKey) {
  if (!cache || !baseKey) return;
  try { cache.remove(baseKey); } catch (e0) {}
  try { cache.remove(baseKey + "_META"); } catch (eMeta) {}
  for (var ci = 0; ci < ALL_DATA_CACHE_MAX_CHUNKS; ci++) {
    try { cache.remove(baseKey + "_P" + ci); } catch (eChunk) {}
  }
}

function readChunkedAllDataCache_(cache, baseKey) {
  if (!cache || !baseKey) return null;
  var single = cache.get(baseKey);
  if (single) return single;
  var metaRaw = cache.get(baseKey + "_META");
  if (!metaRaw) return null;
  var meta = null;
  try {
    meta = JSON.parse(metaRaw);
  } catch (eMetaParse) {
    return null;
  }
  if (!meta || !meta.chunks || meta.chunks < 1 || meta.chunks > ALL_DATA_CACHE_MAX_CHUNKS) {
    return null;
  }
  var keys = [];
  for (var i = 0; i < meta.chunks; i++) {
    keys.push(baseKey + "_P" + i);
  }
  var parts = cache.getAll ? cache.getAll(keys) : null;
  var combined = "";
  for (var j = 0; j < keys.length; j++) {
    var val = parts ? parts[keys[j]] : cache.get(keys[j]);
    if (typeof val !== "string") return null;
    combined += val;
  }
  return combined || null;
}

function writeChunkedAllDataCache_(cache, baseKey, serialized, ttl) {
  if (!cache || !baseKey || typeof serialized !== "string") return;
  if (utf8ByteLength_(serialized) <= ALL_DATA_CACHE_CHUNK_BYTES) {
    try {
      cache.put(baseKey, serialized, ttl);
      try { cache.remove(baseKey + "_META"); } catch (eMetaOld) {}
      for (var oldCi = 0; oldCi < ALL_DATA_CACHE_MAX_CHUNKS; oldCi++) {
        try { cache.remove(baseKey + "_P" + oldCi); } catch (eChunkOld) {}
      }
    } catch (eSingle) {
      removeChunkedAllDataCache_(cache, baseKey);
    }
    return;
  }
  var chunks = splitUtf8SafeChunks_(serialized, ALL_DATA_CACHE_CHUNK_BYTES);
  if (chunks.length < 1 || chunks.length > ALL_DATA_CACHE_MAX_CHUNKS) {
    removeChunkedAllDataCache_(cache, baseKey);
    return;
  }
  var batch = {};
  for (var i = 0; i < chunks.length; i++) {
    batch[baseKey + "_P" + i] = chunks[i];
  }
  try {
    try { cache.remove(baseKey); } catch (eSingleOld) {}
    if (cache.putAll) {
      cache.putAll(batch, ttl);
    } else {
      var bKeys = Object.keys(batch);
      for (var k = 0; k < bKeys.length; k++) {
        cache.put(bKeys[k], batch[bKeys[k]], ttl);
      }
    }
    for (var extraCi = chunks.length; extraCi < ALL_DATA_CACHE_MAX_CHUNKS; extraCi++) {
      try { cache.remove(baseKey + "_P" + extraCi); } catch (eExtraChunk) {}
    }
    cache.put(baseKey + "_META", JSON.stringify({ chunks: chunks.length }), ttl);
  } catch (eChunkWrite) {
    removeChunkedAllDataCache_(cache, baseKey);
  }
}

function clearAllDataCache_() {
  try {
    var cache = CacheService.getScriptCache();
    removeChunkedAllDataCache_(cache, getAllDataCacheKey_("", false));
    removeChunkedAllDataCache_(cache, getAllDataCacheKey_("", true));
    cache.remove(ARCHIVED_REPORTS_CACHE_PREFIX + getDataVersion_());
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetSetting = ss.getSheetByName("SETTING");
    if (sheetSetting) {
      var aktif = formatPeriodeSheet(sheetSetting.getRange("B3").getValue());
      removeChunkedAllDataCache_(cache, getAllDataCacheKey_(aktif, false));
    }
  } catch (e) {}
}

function ambilArchivedReports_(ss, settings, allTransactions) {
  var reports = [];
  if (!ss) return reports;
  var sheets = ss.getSheets();
  var fallbackTarif = Number(settings && settings.tarifDefault) || 0;
  var prefix = "ARSIP METER ";
  var archiveTs = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    var name = String(sheet.getName() || "");
    if (name.indexOf(prefix) !== 0) continue;

    var rawPeriode = name.slice(prefix.length).trim();
    if (!rawPeriode) continue;
    var periodeName = formatPeriodeSheet(rawPeriode) || rawPeriode;
    var monthKey = periodToMonthKeySheet(periodeName) || rawPeriode.toLowerCase().replace(/[^a-z0-9]+/g, "-");

    var archCustomers = [];
    var archCustMap = {};
    var pelSheet = ss.getSheetByName(("ARSIP PELANGGAN " + rawPeriode).slice(0, 99))
      || ss.getSheetByName(("ARSIP PELANGGAN " + periodeName).slice(0, 99));
    if (pelSheet && pelSheet.getLastRow() >= 2) {
      var pRows = pelSheet.getDataRange().getValues();
      for (var p = 1; p < pRows.length; p++) {
        var pId = String(pRows[p][0] || "").trim();
        if (!pId) continue;
        var pTunggakan = Math.max(0, Number(pRows[p][3]) || 0);
        var pStatus = pTunggakan > 0 ? "BELUM LUNAS" : "LUNAS";
        var custObj = {
          id: pId,
          nama: String(pRows[p][1] || ""),
          meterAwal: Number(pRows[p][2]) || 0,
          tunggakan: pTunggakan,
          status: pStatus
        };
        archCustomers.push(custObj);
        archCustMap[pId.toUpperCase()] = custObj;
      }
    }

    var archMeters = [];
    var detectedTarif = 0;
    if (sheet.getLastRow() >= 2) {
      var mRows = sheet.getDataRange().getValues();
      for (var m = 1; m < mRows.length; m++) {
        var mId = String(mRows[m][0] || "").trim();
        if (!mId) continue;
        var mIdUpper = mId.toUpperCase();
        var mLalu = Number(mRows[m][2]) || 0;
        var mKiniRaw = mRows[m][3];
        var hasValidMKini = mKiniRaw !== "" && mKiniRaw !== null && mKiniRaw !== undefined && isFinite(Number(mKiniRaw));
        var isRecorded = hasValidMKini && Number(mKiniRaw) >= mLalu;
        var mKini = hasValidMKini ? Number(mKiniRaw) : mLalu;
        var parseArchiveNumOrFallback_ = function(rawVal, fallbackVal) {
          if (rawVal === "" || rawVal === null || rawVal === undefined || typeof rawVal === "boolean") {
            return fallbackVal;
          }
          if (typeof rawVal === "string" && rawVal.trim() === "") {
            return fallbackVal;
          }
          var parsedVal = Number(rawVal);
          return isFinite(parsedVal) ? parsedVal : fallbackVal;
        };
        var mPemakaian = parseArchiveNumOrFallback_(mRows[m][4], Math.max(0, mKini - mLalu));
        var mTarif = parseArchiveNumOrFallback_(mRows[m][5], fallbackTarif);
        if (!detectedTarif && mTarif > 0) detectedTarif = mTarif;
        var mBiayaAir = parseArchiveNumOrFallback_(mRows[m][6], mPemakaian * mTarif);
        var mTunggakanLalu = parseArchiveNumOrFallback_(mRows[m][7], 0);
        var mTotalTagihan = parseArchiveNumOrFallback_(mRows[m][8], mBiayaAir + mTunggakanLalu);
        var mStatusRaw = String(mRows[m][9] || "").trim().toUpperCase();
        var mFotoUrl = String(mRows[m][10] || "").trim();
        var matchedCust = archCustMap[mIdUpper];
        var sisaTagihan = matchedCust
          ? Math.max(0, matchedCust.tunggakan)
          : (mStatusRaw === "LUNAS" ? 0 : mTotalTagihan);
        var terbayar = Math.max(0, mTotalTagihan - sisaTagihan);
        var finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");

        archMeters.push({
          id: mId,
          nama: String(mRows[m][1] || ""),
          meterLalu: mLalu,
          meterKini: mKini,
          pemakaian: mPemakaian,
          tarif: mTarif,
          biayaAir: mBiayaAir,
          tunggakanLalu: mTunggakanLalu,
          totalTagihan: mTotalTagihan,
          terbayar: terbayar,
          sisaTagihan: sisaTagihan,
          status: finalStatus,
          isRecorded: isRecorded,
          fotoUrl: mFotoUrl || undefined
        });

        if (!matchedCust && !pelSheet) {
          var derivedCust = {
            id: mId,
            nama: String(mRows[m][1] || ""),
            meterAwal: mLalu,
            tunggakan: sisaTagihan,
            status: sisaTagihan > 0 ? "BELUM LUNAS" : "LUNAS"
          };
          archCustomers.push(derivedCust);
          archCustMap[mIdUpper] = derivedCust;
        }
      }
    }

    var txSheet = ss.getSheetByName(("ARSIP TRANSAKSI " + rawPeriode).slice(0, 99))
      || ss.getSheetByName(("ARSIP TRANSAKSI " + periodeName).slice(0, 99));
    var archTxs = [];
    if (txSheet && txSheet.getLastRow() >= 2) {
      var tRows = txSheet.getDataRange().getValues();
      for (var tk = 1; tk < tRows.length; tk++) {
        if (!tRows[tk][0]) continue;
        var tSisa = Math.max(0, Number(tRows[tk][5]) || 0);
        var tMetode = String(tRows[tk][6]) || "Tunai";
        var tIsVoid = tMetode.toUpperCase() === "DIBATALKAN";
        var tCatatan = String(tRows[tk][10] || "").trim();
        archTxs.push({
          noTransaksi: String(tRows[tk][0]),
          tanggal: formatTanggalSheet(tRows[tk][1]),
          idPelanggan: String(tRows[tk][2]),
          namaPelanggan: String(tRows[tk][3]),
          totalTagihan: tMetode.toUpperCase() === "PENYESUAIAN"
            ? 0
            : (Number(tRows[tk][4]) || 0) + tSisa,
          jumlahBayar: Number(tRows[tk][4]) || 0,
          sisaTunggakan: tSisa,
          statusPembayaran: tIsVoid ? "DIBATALKAN" : (tSisa <= 0 ? "LUNAS" : "CICILAN"),
          keterangan: tCatatan || "Pembayaran Air",
          metode: tMetode,
          kasir: String(tRows[tk][7]) || "Admin Kasir",
          isCancelled: tIsVoid,
          cancelReason: tIsVoid && tCatatan ? tCatatan : undefined
        });
      }
    } else if (Array.isArray(allTransactions)) {
      archTxs = stripInternalTxFields_(allTransactions.filter(function(t) {
        return getTxMonthKeySheet(t.tanggal, t.noTransaksi) === monthKey;
      }));
    }

    reports.push({
      id: monthKey,
      periode: periodeName,
      archivedAt: archiveTs,
      source: "rollover",
      tarifDefault: detectedTarif || fallbackTarif,
      namaUsaha: (settings && settings.namaUsaha) || "",
      alamatUsaha: (settings && settings.alamatUsaha) || "",
      kontakHp: (settings && settings.kontakHp) || "",
      customers: archCustomers,
      meterRecords: archMeters,
      transactions: archTxs
    });
  }

  reports.sort(function(a, b) {
    return String(b.id || "").localeCompare(String(a.id || ""));
  });
  return reports;
}

function ambilArchivedReportsApi_() {
  var cacheKey = ARCHIVED_REPORTS_CACHE_PREFIX + getDataVersion_();
  try {
    var cached = CacheService.getScriptCache().get(cacheKey);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        return { success: true, status: "success", archivedReports: parsed };
      }
    }
  } catch (eCacheRead) {}

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settings = ambilSettings().settings;
  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var allTransactions = sheetRiwayat
    ? mapRiwayatRowsToTransactions_(sheetRiwayat.getDataRange().getValues())
    : [];

  var reports = ambilArchivedReports_(ss, settings, allTransactions);
  try {
    var serialized = JSON.stringify(reports);
    if (utf8ByteLength_(serialized) <= ALL_DATA_CACHE_CHUNK_BYTES) {
      CacheService.getScriptCache().put(cacheKey, serialized, ALL_DATA_CACHE_TTL);
    }
  } catch (eCacheWrite) {}

  return { success: true, status: "success", archivedReports: reports };
}

function finalizeAllDataForSession_(payloadResult, session) {
  if (!payloadResult) return payloadResult;
  var isNonAdmin = isNonAdminSession_(session);
  var isPencatat = isPencatatSession_(session);
  var rawTx = Array.isArray(payloadResult.transactions) ? payloadResult.transactions : [];
  var scopedRequests = scopeRevisionRequestsForSession_(payloadResult.revisionRequests, session);
  if (isNonAdmin) {
    var activeKey = (payloadResult.activePeriodSummary && payloadResult.activePeriodSummary.monthKey) ||
      periodToMonthKeySheet((payloadResult.settings && payloadResult.settings.periodeAktif) || "");
    var scopedTx = isPencatat ? [] : rawTx.filter(function(t) {
      return !activeKey || getTxMonthKeySheet(t.tanggal, t.noTransaksi) === activeKey;
    });
    var scopedActiveCount = isPencatat ? 0 : scopedTx.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN";
    }).length;
    var nonAdminOut = {
      status: payloadResult.status,
      apiVersion: payloadResult.apiVersion,
      dataVersion: payloadResult.dataVersion,
      settings: payloadResult.settings,
      customers: payloadResult.customers,
      meterRecords: payloadResult.meterRecords,
      transactions: isPencatat ? [] : stripInternalTxFields_(scopedTx),
      revisionRequests: scopedRequests,
      activePeriodSummary: {
        periode: (payloadResult.activePeriodSummary && payloadResult.activePeriodSummary.periode) ||
          (payloadResult.settings && payloadResult.settings.periodeAktif) || "",
        monthKey: activeKey,
        transactionCount: scopedActiveCount
      },
      hasOlderHistory: false,
      includeAllHistory: false
    };
    if (payloadResult.snapshotUnstable) {
      nonAdminOut.snapshotUnstable = true;
    }
    return nonAdminOut;
  }
  var adminOut = {
    status: payloadResult.status,
    apiVersion: payloadResult.apiVersion,
    dataVersion: payloadResult.dataVersion,
    settings: payloadResult.settings,
    customers: payloadResult.customers,
    meterRecords: payloadResult.meterRecords,
    transactions: stripInternalTxFields_(rawTx),
    revisionRequests: scopedRequests,
    activePeriodSummary: payloadResult.activePeriodSummary,
    hasOlderHistory: payloadResult.hasOlderHistory === true,
    includeAllHistory: payloadResult.includeAllHistory === true
  };
  if (payloadResult.snapshotUnstable) {
    adminOut.snapshotUnstable = true;
  }
  return adminOut;
}

function ambilSemuaData(periodeFilter, session, includeAllHistory, _retryAttempt) {
  var retryAttempt = _retryAttempt || 0;
  var isNonAdmin = isPetugasSession_(session) || isPencatatSession_(session);
  var effectiveFilter = isNonAdmin ? "" : periodeFilter;
  var effectiveIncludeAll = !isNonAdmin && includeAllHistory === true;
  var startWriteState = getDataWriteSeqState_();
  var startVersion = getDataVersion_();
  var cacheKey = getAllDataCacheKey_(effectiveFilter, effectiveIncludeAll, startVersion);
  if (!startWriteState.inProgress && !startWriteState.error) {
    try {
      var cachedJson = readChunkedAllDataCache_(CacheService.getScriptCache(), cacheKey);
      if (cachedJson) {
        var checkWriteAfterCache = getDataWriteSeqState_();
        if (!checkWriteAfterCache.error && !checkWriteAfterCache.inProgress && checkWriteAfterCache.seq === startWriteState.seq) {
          return finalizeAllDataForSession_(JSON.parse(cachedJson), session);
        }
      }
    } catch (e) {}
  } else if (retryAttempt < 2) {
    if (typeof Utilities !== "undefined" && typeof Utilities.sleep === "function") {
      try { Utilities.sleep(150); } catch (eSleep) {}
    }
    return ambilSemuaData(periodeFilter, session, includeAllHistory, retryAttempt + 1);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settings = ambilSettings().settings;
  var tarif = settings.tarifDefault;
  var periode = settings.periodeAktif;
  
  var customers = ambilDataPelanggan().customers;
  var customerMap = {};
  for (var idxC = 0; idxC < customers.length; idxC++) {
    customerMap[String(customers[idxC].id || "").trim().toUpperCase()] = customers[idxC];
  }

  var sheetRiwayat = ss.getSheetByName("RIWAYAT PEMBAYARAN");
  var allTransactions = sheetRiwayat
    ? mapRiwayatRowsToTransactions_(sheetRiwayat.getDataRange().getValues())
    : [];

  var activePeriodKey = periodToMonthKeySheet(periode);
  var filterPeriodName = effectiveFilter ? formatPeriodeSheet(effectiveFilter) : "";
  var filterKey = filterPeriodName ? periodToMonthKeySheet(filterPeriodName) : "";
  var returnedTransactions;
  var hasOlderHistory = false;
  if (filterKey) {
    returnedTransactions = allTransactions.filter(function(t) { return getTxMonthKeySheet(t.tanggal, t.noTransaksi) === filterKey; });
  } else if (effectiveIncludeAll || !activePeriodKey) {
    returnedTransactions = allTransactions;
  } else {
    var cutoffMonthKey = shiftMonthKeySheet_(activePeriodKey, -2);
    returnedTransactions = allTransactions.filter(function(t) {
      var mk = getTxMonthKeySheet(t.tanggal, t.noTransaksi);
      return !mk || mk >= cutoffMonthKey;
    });
    hasOlderHistory = returnedTransactions.length < allTransactions.length;
  }

  var activePeriodTx = activePeriodKey
    ? allTransactions.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN" &&
        getTxMonthKeySheet(t.tanggal, t.noTransaksi) === activePeriodKey;
    })
    : allTransactions.filter(function(t) {
      var method = String(t.metode || "").toUpperCase();
      return !t.isCancelled && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN";
    });

  var sheetInput = ss.getSheetByName("INPUT METER");
  var meterRecords = [];
  if (sheetInput) {
    var mRange = sheetInput.getDataRange();
    var mData = mRange.getValues();
    for (var j = 1; j < mData.length; j++) {
      if (mData[j][0]) {
        var mId = String(mData[j][0]);
        var mIdUpper = mId.trim().toUpperCase();
        var custMatch = customerMap[mIdUpper];
        var mLalu = Number(mData[j][2]) || 0;
        var mKiniRaw = mData[j][3];
        var hasValidMKini = mKiniRaw !== "" && mKiniRaw !== null && mKiniRaw !== undefined && isFinite(Number(mKiniRaw));
        var isRecorded = hasValidMKini && Number(mKiniRaw) >= mLalu;
        var mKini = hasValidMKini ? Number(mKiniRaw) : mLalu;

        var mPemakaianRaw = mData[j][4];
        var hasValidMPemakaian = mPemakaianRaw !== "" && mPemakaianRaw !== null && mPemakaianRaw !== undefined && isFinite(Number(mPemakaianRaw));
        var mPemakaian = hasValidMPemakaian ? Number(mPemakaianRaw) : Math.max(0, mKini - mLalu);

        var mTarifRaw = mData[j][5];
        var hasValidMTarif = mTarifRaw !== "" && mTarifRaw !== null && mTarifRaw !== undefined && isFinite(Number(mTarifRaw));
        var mTarif = hasValidMTarif ? Number(mTarifRaw) : tarif;

        var mBiayaAirRaw = mData[j][6];
        var hasValidMBiayaAir = mBiayaAirRaw !== "" && mBiayaAirRaw !== null && mBiayaAirRaw !== undefined && isFinite(Number(mBiayaAirRaw));
        var mBiayaAir = hasValidMBiayaAir ? Number(mBiayaAirRaw) : (mPemakaian * mTarif);

        var mTunggakanLaluRaw = mData[j][7];
        var hasValidMTunggakanLalu = mTunggakanLaluRaw !== "" && mTunggakanLaluRaw !== null && mTunggakanLaluRaw !== undefined && isFinite(Number(mTunggakanLaluRaw));
        var mTunggakanLalu = hasValidMTunggakanLalu ? Number(mTunggakanLaluRaw) : 0;

        var mTotalTagihanRaw = mData[j][8];
        var hasValidMTotalTagihan = mTotalTagihanRaw !== "" && mTotalTagihanRaw !== null && mTotalTagihanRaw !== undefined && isFinite(Number(mTotalTagihanRaw));
        var mTotalTagihan = hasValidMTotalTagihan ? Number(mTotalTagihanRaw) : (mBiayaAir + mTunggakanLalu);
        var mFotoUrl = String(mData[j][10] || "").trim();

        var sisaTagihan = 0;
        var finalStatus = "LUNAS";
        if (custMatch) {
          sisaTagihan = Math.max(0, custMatch.tunggakan);
          finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");
        } else {
          sisaTagihan = mTotalTagihan;
          finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");
        }
        var terbayar = Math.max(0, mTotalTagihan - sisaTagihan);

        meterRecords.push({
          id: mId,
          nama: String(mData[j][1]),
          meterLalu: mLalu,
          meterKini: mKini,
          pemakaian: mPemakaian,
          tarif: mTarif,
          biayaAir: mBiayaAir,
          tunggakanLalu: mTunggakanLalu,
          totalTagihan: mTotalTagihan,
          terbayar: terbayar,
          sisaTagihan: sisaTagihan,
          status: finalStatus,
          isRecorded: isRecorded,
          fotoUrl: mFotoUrl || undefined
        });
      }
    }
  }

  var totalKasPeriodeAktif = activePeriodTx.reduce(function(sum, t) {
    return sum + (Number(t.jumlahBayar) || 0);
  }, 0);
  
  var revisionRequests = ambilPengajuanRevisi_(ss);

  var endWriteState = getDataWriteSeqState_();
  var endVersion = getDataVersion_();
  var snapshotUnstable = (
    startWriteState.error ||
    endWriteState.error ||
    startWriteState.inProgress ||
    endWriteState.inProgress ||
    endWriteState.seq !== startWriteState.seq ||
    endVersion !== startVersion
  );
  if (snapshotUnstable && retryAttempt < 2) {
    if ((endWriteState.inProgress || endWriteState.error) && typeof Utilities !== "undefined" && typeof Utilities.sleep === "function") {
      try { Utilities.sleep(150); } catch (eSleepEnd) {}
    }
    return ambilSemuaData(periodeFilter, session, includeAllHistory, retryAttempt + 1);
  }

  if (snapshotUnstable) {
    return {
      success: false,
      status: "error",
      retryable: true,
      code: "SNAPSHOT_UNSTABLE",
      message: "Data server sedang berubah dan belum dapat dibaca secara konsisten. Silakan coba lagi."
    };
  }

  var payloadResult = {
    status: "success",
    apiVersion: API_VERSION,
    dataVersion: endVersion,
    settings: settings,
    customers: customers,
    meterRecords: meterRecords,
    transactions: returnedTransactions,
    revisionRequests: revisionRequests,
    activePeriodSummary: {
      periode: periode,
      monthKey: activePeriodKey,
      transactionCount: activePeriodTx.length,
      totalKasMasuk: totalKasPeriodeAktif
    },
    hasOlderHistory: hasOlderHistory,
    includeAllHistory: effectiveIncludeAll
  };

  try {
    var serialized = JSON.stringify(payloadResult);
    writeChunkedAllDataCache_(CacheService.getScriptCache(), cacheKey, serialized, ALL_DATA_CACHE_TTL);
  } catch (e) {}

  return finalizeAllDataForSession_(payloadResult, session);
}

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

function onEdit(e) {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(3000);
  } catch (errLock) {}
  // SYNC-002: jangan menjalankan invalidasi cache & increment dataVersion non-atomik bila lock gagal diperoleh.
  if (!hasLock) {
    console.warn("onEdit melewati invalidasi cache/dataVersion karena ScriptLock sedang sibuk.");
    return;
  }
  try {
    clearAllDataCache_();
    try {
      naikkanDataVersion_();
    } catch (errVer) {
      console.error("Gagal menaikkan dataVersion saat onEdit: " + errVer);
    }
  } finally {
    try { lock.releaseLock(); } catch (errRel) {}
  }
}

/**
 * Reset password akun Admin secara darurat langsung dari editor Apps Script.
 * JANGAN ekspos fungsi ini ke doGet atau doPost.
 */
function resetPasswordAdminDarurat(usernameInput, passwordBaruInput) {
  var username = String(usernameInput || "").trim();
  var passwordBaru = String(passwordBaruInput || "");
  if (!username || !passwordBaru) {
    return { success: false, message: "Username dan password baru wajib diisi." };
  }
  var pwCheck = validasiPasswordBaru_(passwordBaru, username);
  if (!pwCheck.ok) {
    return { success: false, message: pwCheck.message };
  }

  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(10000);
    if (!hasLock) {
      return { success: false, message: "Server sedang sibuk. Coba lagi sesaat." };
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetUsers = ensureUsersSheet(ss);
    var rows = sheetUsers.getDataRange().getValues();
    var foundRow = -1;
    var foundId = "";
    var foundUser = "";
    var foundRole = "";

    for (var i = 1; i < rows.length; i++) {
      var rowUser = String(rows[i][1] || "").trim();
      if (rowUser && rowUser.toLowerCase() === username.toLowerCase()) {
        foundRow = i + 1;
        foundId = String(rows[i][0] || "").trim();
        foundUser = rowUser;
        foundRole = normalizeRoleGas_(rows[i][3]);
        break;
      }
    }

    if (foundRow === -1) {
      return { success: false, message: "Akun '" + username + "' tidak ditemukan di sheet USERS." };
    }
    if (foundRole !== "admin") {
      return { success: false, message: "Reset darurat hanya diizinkan untuk akun dengan role admin." };
    }

    var hashedPass = hashPasswordGas(passwordBaru);
    sheetUsers.getRange(foundRow, 3).setNumberFormat("@").setValue(hashedPass);
    SpreadsheetApp.flush();

    var emergencyRevokeRes = revokeSessionsForUsername(foundUser);
    clearUserActivityCache_(foundUser);
    clearUserRoleCache_(foundUser);

    var userKeyHash = cacheKeyHash_(foundUser);
    try {
      var cache = CacheService.getScriptCache();
      cache.remove("AIR_ROLE_" + userKeyHash);
      cache.remove("AIR_LOGIN_FAIL_" + userKeyHash);
      cache.remove("AIR_RESET_FAIL_" + userKeyHash);
    } catch (eCache) {}

    tulisAudit_({
      username: "sheet-owner",
      role: "admin",
      aksi: "updateUser",
      entityType: "USER",
      entityId: foundId || foundUser,
      sebelum: { username: foundUser, role: "admin" },
      sesudah: { username: foundUser, role: "admin", passwordChanged: true, emergencyReset: true },
      alasan: "Reset password Admin darurat dari editor Apps Script",
      meta: { source: "apps-script-editor" }
    });

    var emergencyResp = {
      success: true,
      message: (emergencyRevokeRes && !emergencyRevokeRes.ok)
        ? "Password Admin '" + foundUser + "' berhasil direset, tetapi pencabutan sebagian sesi lama belum tuntas."
        : "Password Admin '" + foundUser + "' berhasil direset. Seluruh sesi lama telah dicabut."
    };
    if (emergencyRevokeRes && !emergencyRevokeRes.ok) {
      emergencyResp.sessionRevocationFailed = true;
      emergencyResp.revocationErrors = emergencyRevokeRes.errors;
      emergencyResp.sessionRevocationWarning = emergencyRevokeRes.authVersion < 0
        ? "authVersion dan pembersihan sesi lama gagal dipastikan."
        : "authVersion telah dinaikkan, tetapi sebagian pembersihan cache/properti sesi gagal.";
    }
    return emergencyResp;
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

/**
 * Pemicu sementara untuk reset password Admin darurat dari editor Apps Script.
 * PENTING: Hapus/kosongkan password di bawah ini SEGERA setelah fungsi selesai dijalankan!
 */
function jalankanResetAdminDarurat() {
  return resetPasswordAdminDarurat("", "");
}

