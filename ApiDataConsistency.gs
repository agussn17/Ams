/**
 * AIR Management System — ApiDataConsistency.gs
 * Kunci konsistensi mutasi dan versi data server.
 * File .gs berbagi global namespace; tidak diperlukan import antar modul.
 */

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
