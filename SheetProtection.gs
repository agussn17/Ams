/**
 * AIR Management System - File: SheetProtection.gs
 * Pengelolaan dan verifikasi proteksi sheet inti.
 *
 * Fungsi pada file .gs ini tetap berada di global namespace Apps Script.
 */

function applyRestrictedSheetProtectionDetailed_(sheet) {
  if (!sheet || typeof sheet.getProtections !== "function" || typeof sheet.protect !== "function") {
    return {
      ok: false,
      status: "failed",
      reason: "INVALID_SHEET_API",
      error: "Objek sheet tidak mendukung getProtections/protect."
    };
  }
  var getUserEmailLower_ = function(u) {
    if (!u) return "";
    try {
      if (typeof u.getEmail === "function") return String(u.getEmail() || "").trim().toLowerCase();
      if (typeof u.email === "string") return String(u.email).trim().toLowerCase();
    } catch (eMail) {}
    return "";
  };
  var getIdentityContext_ = function() {
    var me = null;
    var hasSessionUserApi = typeof Session !== "undefined" && typeof Session.getEffectiveUser === "function";
    if (hasSessionUserApi) {
      try {
        me = Session.getEffectiveUser();
      } catch (eMe) {
        me = null;
      }
    }
    var myEmail = getUserEmailLower_(me);
    var ownerEmail = "";
    try {
      if (typeof sheet.getParent === "function") {
        var parentSs = sheet.getParent();
        if (parentSs && typeof parentSs.getOwner === "function") {
          ownerEmail = getUserEmailLower_(parentSs.getOwner());
        }
      }
    } catch (eOwnerRead) {}
    return {
      hasSessionUserApi: hasSessionUserApi,
      me: me,
      myEmail: myEmail,
      ownerEmail: ownerEmail
    };
  };
  var inspectProtection_ = function(protection, ctx) {
    if (!protection) {
      return {
        ok: false,
        status: "failed",
        reason: "NULL_PROTECTION_OBJECT",
        error: "Objek proteksi tidak valid."
      };
    }
    try {
      if (typeof protection.isWarningOnly === "function" && protection.isWarningOnly() === true) {
        return {
          ok: false,
          status: "warning-only",
          reason: "STILL_WARNING_ONLY",
          error: "Proteksi sheet masih berstatus warning-only."
        };
      }
    } catch (eWarnVerify) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_FAILED",
        error: "Gagal membaca status warning-only: " + String(eWarnVerify)
      };
    }
    try {
      if (typeof protection.canDomainEdit === "function" && protection.canDomainEdit() === true) {
        return {
          ok: false,
          status: "failed",
          reason: "DOMAIN_EDIT_ENABLED",
          error: "Izin edit domain masih aktif pada proteksi sheet."
        };
      }
    } catch (eDomVerify) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_FAILED",
        error: "Gagal membaca status domainEdit: " + String(eDomVerify)
      };
    }
    if (typeof protection.getEditors === "function") {
      try {
        var verifiedEditors = protection.getEditors() || [];
        var unexpected = [];
        for (var i = 0; i < verifiedEditors.length; i++) {
          var ed = verifiedEditors[i];
          if (ctx.me && ed === ctx.me) continue;
          var edEmail = getUserEmailLower_(ed);
          if (ctx.myEmail && edEmail === ctx.myEmail) continue;
          if (ctx.ownerEmail && edEmail === ctx.ownerEmail) continue;
          unexpected.push(edEmail || "(tanpa email)");
        }
        if (unexpected.length > 0) {
          return {
            ok: false,
            status: "failed",
            reason: "UNEXPECTED_EDITORS",
            error: "Masih ada editor di luar effective user/owner: " + unexpected.join(", ")
          };
        }
      } catch (eEdVerify) {
        return {
          ok: false,
          status: "failed",
          reason: "VERIFICATION_FAILED",
          error: "Gagal memverifikasi daftar editor proteksi: " + String(eEdVerify)
        };
      }
    }
    return {
      ok: true,
      status: "restricted",
      reason: "",
      error: ""
    };
  };
  var hasAnyWarningOnly_ = function(list) {
    for (var i = 0; i < list.length; i++) {
      try {
        if (list[i] && typeof list[i].isWarningOnly === "function" && list[i].isWarningOnly() === true) {
          return true;
        }
      } catch (eHasWarn) {}
    }
    return false;
  };
  var restrictSingleProtection_ = function(protection, isExisting, ctx) {
    if (!protection) {
      return {
        ok: false,
        status: "failed",
        reason: "NULL_PROTECTION_OBJECT",
        error: "Objek proteksi tidak ditemukan."
      };
    }
    var wasWarningOnly = false;
    try {
      if (typeof protection.isWarningOnly === "function") {
        wasWarningOnly = protection.isWarningOnly() === true;
      }
    } catch (eWarnRead) {}
    if (
      ctx.hasSessionUserApi &&
      ctx.me &&
      typeof protection.addEditor === "function" &&
      typeof protection.removeEditors === "function" &&
      typeof protection.getEditors === "function"
    ) {
      try {
        if (wasWarningOnly && typeof protection.setWarningOnly === "function") {
          protection.setWarningOnly(false);
        }
        protection.addEditor(ctx.me);
        var currentEditors = protection.getEditors() || [];
        var toRemove = [];
        for (var i = 0; i < currentEditors.length; i++) {
          var ed = currentEditors[i];
          if (ed === ctx.me) continue;
          var edEmail = getUserEmailLower_(ed);
          if (ctx.myEmail && edEmail === ctx.myEmail) continue;
          if (ctx.ownerEmail && edEmail === ctx.ownerEmail) continue;
          toRemove.push(ed);
        }
        if (toRemove.length > 0 && !ctx.myEmail) {
          // Email effective user kosong sehingga identitas tidak dapat dipastikan terhadap daftar editor;
          // jangan memanggil removeEditors() secara membabi buta. Pulihkan warningOnly bila proteksi baru/sebelumnya warningOnly.
          if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
            try { protection.setWarningOnly(true); } catch (eRestoreEmptyMail) {}
          }
          return {
            ok: false,
            status: (!isExisting || wasWarningOnly) ? "warning-only" : "failed",
            reason: "EFFECTIVE_USER_EMAIL_EMPTY",
            error: "Email effective user kosong sehingga editor lain tidak dihapus."
          };
        }
        if (toRemove.length > 0) {
          protection.removeEditors(toRemove);
        }
        if (typeof protection.canDomainEdit === "function" && typeof protection.setDomainEdit === "function" && protection.canDomainEdit()) {
          protection.setDomainEdit(false);
        }
        return inspectProtection_(protection, ctx);
      } catch (errRestrict) {
        if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
          try { protection.setWarningOnly(true); } catch (eRestoreWarn) {}
        }
        var stillWarnAfterErr = false;
        try {
          stillWarnAfterErr = typeof protection.isWarningOnly === "function" && protection.isWarningOnly() === true;
        } catch (eCheckWarnErr) {}
        return {
          ok: false,
          status: stillWarnAfterErr ? "warning-only" : "failed",
          reason: "INSUFFICIENT_PERMISSION_OR_ERROR",
          error: String(errRestrict)
        };
      }
    }
    if (typeof protection.setWarningOnly === "function" && (!isExisting || wasWarningOnly)) {
      try { protection.setWarningOnly(true); } catch (eFallbackWarn) {}
    }
    return {
      ok: false,
      status: (!isExisting || wasWarningOnly) ? "warning-only" : "failed",
      reason: "NO_EFFECTIVE_USER_OR_EDITOR_API",
      error: "Session.getEffectiveUser() atau API editor proteksi tidak tersedia."
    };
  };
  try {
    var ctx = getIdentityContext_();
    var existingProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    var firstFailure = null;
    if (existingProtections.length > 0) {
      // Rekonsiliasi seluruh proteksi SHEET yang sudah ada tanpa membuat duplikat
      for (var p = 0; p < existingProtections.length; p++) {
        var updRes = restrictSingleProtection_(existingProtections[p], true, ctx);
        if (!updRes.ok && !firstFailure) {
          firstFailure = updRes;
        }
      }
    } else {
      var newProtection = sheet.protect();
      var newRes = restrictSingleProtection_(newProtection, false, ctx);
      if (!newRes.ok) {
        firstFailure = newRes;
      }
    }
    // Verifikasi ulang konfigurasi proteksi aktual dari sheet setelah perubahan
    var verifiedProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    if (firstFailure) {
      if (hasAnyWarningOnly_(verifiedProtections)) {
        firstFailure.status = "warning-only";
      }
      return firstFailure;
    }
    if (verifiedProtections.length === 0) {
      return {
        ok: false,
        status: "failed",
        reason: "VERIFICATION_NO_PROTECTION",
        error: "Verifikasi ulang tidak menemukan proteksi SHEET pada sheet."
      };
    }
    for (var v = 0; v < verifiedProtections.length; v++) {
      var verRes = inspectProtection_(verifiedProtections[v], ctx);
      if (!verRes.ok) {
        if (hasAnyWarningOnly_(verifiedProtections)) {
          verRes.status = "warning-only";
        }
        return verRes;
      }
    }
    return {
      ok: true,
      status: "restricted",
      reason: "",
      error: "",
      protectionCount: verifiedProtections.length
    };
  } catch (errProtect) {
    return {
      ok: false,
      status: "failed",
      reason: "PROTECTION_EXCEPTION",
      error: String(errProtect)
    };
  }
}

function applyRestrictedSheetProtection_(sheet) {
  return applyRestrictedSheetProtectionDetailed_(sheet).ok === true;
}

function upgradeCoreSheetsToRestrictedProtection(ssOpt) {
  var ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
  var coreSheetNames = [
    "SETTING",
    "DATA PELANGGAN",
    "INPUT METER",
    "PEMBAYARAN",
    "RIWAYAT PEMBAYARAN",
    "LAPORAN",
    "DASHBOARD",
    "USERS",
    "AUDIT_LOG",
    "PENGAJUAN_REVISI"
  ];
  var results = [];
  var restrictedCount = 0;
  var warningOnlyCount = 0;
  var failedCount = 0;
  var missingCount = 0;
  if (!ss || typeof ss.getSheetByName !== "function") {
    var invalidRes = {
      success: false,
      restrictedCount: 0,
      warningOnlyCount: 0,
      failedCount: coreSheetNames.length,
      missingCount: 0,
      sheets: []
    };
    if (typeof Logger !== "undefined" && typeof Logger.log === "function") {
      try { Logger.log(JSON.stringify(invalidRes, null, 2)); } catch (eLogInv) {}
    }
    return invalidRes;
  }
  for (var i = 0; i < coreSheetNames.length; i++) {
    var name = coreSheetNames[i];
    try {
      var sheet = ss.getSheetByName(name);
      if (!sheet) {
        missingCount++;
        results.push({
          sheet: name,
          status: "missing",
          reason: "SHEET_NOT_FOUND"
        });
        continue;
      }
      var detail = applyRestrictedSheetProtectionDetailed_(sheet);
      if (detail.ok) {
        restrictedCount++;
        results.push({
          sheet: name,
          status: "restricted",
          protectionCount: detail.protectionCount || 1
        });
        continue;
      }
      if (detail.status === "warning-only") {
        warningOnlyCount++;
        results.push({
          sheet: name,
          status: "warning-only",
          reason: detail.reason || "STILL_WARNING_ONLY",
          error: detail.error || ""
        });
      } else {
        failedCount++;
        results.push({
          sheet: name,
          status: "failed",
          reason: detail.reason || "PROTECTION_FAILED",
          error: detail.error || ""
        });
      }
    } catch (eSheet) {
      failedCount++;
      results.push({
        sheet: name,
        status: "failed",
        reason: "SHEET_EXCEPTION",
        error: String(eSheet)
      });
    }
  }
  var summary = {
    success: restrictedCount === coreSheetNames.length && warningOnlyCount === 0 && failedCount === 0 && missingCount === 0,
    restrictedCount: restrictedCount,
    warningOnlyCount: warningOnlyCount,
    failedCount: failedCount,
    missingCount: missingCount,
    sheets: results
  };
  if (typeof Logger !== "undefined" && typeof Logger.log === "function") {
    try { Logger.log(JSON.stringify(summary, null, 2)); } catch (eLogSum) {}
  }
  return summary;
}

function applyWarningOnlyProtection_(sheet) {
  if (!sheet || typeof sheet.getProtections !== "function" || typeof sheet.protect !== "function") return false;
  try {
    if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
      sheet.protect().setWarningOnly(true);
      return true;
    }
  } catch (errProtect) {}
  return false;
}
