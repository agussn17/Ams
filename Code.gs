/**
 * ====================================================================
 * 💧 AIR Management System - File: Code.gs
 * ====================================================================
 * Logika Backend Utama Google Sheets:
 * - Menu kustom di Spreadsheet '💧 AIR System'
 * - Pencatatan Meter Otomatis
 * - Revisi Catatan Meter (Mencegah Salah Input)
 * - Pembatalan Catatan Meter (Reset ke Meter Lalu)
 * - Pemrosesan Pembayaran / Cicilan Real-Time
 * - Revisi & Pembatalan Transaksi Pembayaran (Void Kas)
 * - Rekonsiliasi Kas Otomatis
 * - Tutup Periode Bulanan (Ganti Bulan Otomatis)
 * - Kompatibel penuh dengan Sheet USERS (Login & Hak Akses)
 * ====================================================================
 */

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu("💧 AIR System")
    .addItem("📊 Form Catat Meter Air", "dialogInputMeter")
    .addItem("✏️ Revisi Catatan Meter Pelanggan", "dialogRevisiMeter")
    .addItem("↩️ Batalkan Catatan Meter (Reset)", "dialogBatalCatatMeter")
    .addSeparator()
    .addItem("💳 Proses Pembayaran / Cicilan", "dialogPembayaran")
    .addItem("📝 Revisi / Batalkan Pembayaran", "dialogRevisiPembayaran")
    .addItem("⚖️ Rekonsiliasi Kas Otomatis", "dialogRekonsiliasiKas")
    .addSeparator()
    .addItem("🔄 Tutup Periode Bulanan (Ganti Bulan)", "konfirmasiTutupPeriode")
    .addItem("⚡ Sinkronkan Ulang Semua Data", "sinkronkanSemuaData")
    .addItem("📂 Rapikan Folder Drive (BANYU_DATA)", "rapikanFolderDriveBanyu")
    .addItem("🧹 Bersihkan Foto Arsip (>12 Bulan)", "dialogBersihkanFotoArsipLama")
    .addItem("🗑️ Proses Ulang Foto Gagal Hapus", "dialogProsesAntreanFotoGagalHapus")
    .addItem("♻️ Masukkan Ulang Foto Overflow", "dialogRequeueOverflowFotoGagalHapus")
    .addSeparator()
    .addItem("👥 Cek / Setup Sheet Pengguna (USERS)", "bukaAtauSetupSheetUsers")
    .addItem("🛠️ Setup / Format Ulang Sheet (Aman)", "setupSemuaSheet")
    .addSeparator()
    .addSubMenu(
      ui.createMenu("⚠️ Zona Berbahaya")
        .addItem("🧨 Reset Total Semua Data (Konfirmasi)", "resetTotalDenganKonfirmasi")
    )
    .addToUi();
}

var ALLOWED_PAYMENT_METHODS = ["Tunai", "Transfer"];
var MAX_OFFLINE_BACKDATE_DAYS = 7;
var MAX_METER_READING = 9999999;
var MAX_PHOTO_BYTES = 400 * 1024;
var MAX_PHOTO_BASE64_CHARS = 546140;
var DEFAULT_BATAS_LONJAKAN = 40;
var DRIVE_ROOT_FOLDER_NAME = "BANYU_DATA";
var FOTO_SUBFOLDER_NAME = "FOTO METER";
var BACKUP_SUBFOLDER_NAME = "BACKUP";
var LEGACY_FOTO_ROOT_FOLDER_NAME = "FOTO METER AIR";
var FOTO_ROOT_FOLDER_NAME = DRIVE_ROOT_FOLDER_NAME;
var BACKUP_CATEGORY_FOLDERS = {
  Harian: "Harian",
  "Tutup Periode": "Tutup Periode",
  Migrasi: "Migrasi",
  Manual: "Manual",
  Reset: "Reset"
};
var AUDIT_LOG_HEADERS = [
  "Timestamp", "RequestId", "Username", "Role", "Aksi",
  "EntityType", "EntityId", "Sebelum", "Sesudah", "Alasan", "Meta"
];





















var AIR_AUDIT_RETRY_QUEUE_KEY = "AIR_AUDIT_RETRY_QUEUE";
var AIR_AUDIT_RETRY_INDEX_KEY = "AIR_AUDIT_RETRY_INDEX";
var AIR_AUDIT_RETRY_CHUNK_PREFIX = "AIR_AUDIT_RETRY_C_";
var AIR_AUDIT_RETRY_OVERFLOW_KEY = "AIR_AUDIT_RETRY_OVERFLOW";
var AIR_AUDIT_RETRY_CHUNK_MAX_BYTES = 7000;
var AIR_AUDIT_RETRY_MAX_CHUNKS = 20;
var AIR_PHOTO_CLEANUP_QUEUE_KEY = "AIR_PHOTO_CLEANUP_QUEUE";
var AIR_PHOTO_CLEANUP_INDEX_KEY = "AIR_PHOTO_CLEANUP_INDEX";
var AIR_PHOTO_CLEANUP_CHUNK_PREFIX = "AIR_PHOTO_CLEANUP_C_";
var AIR_PHOTO_CLEANUP_OVERFLOW_KEY = "AIR_PHOTO_CLEANUP_OVERFLOW";
var AIR_PHOTO_CLEANUP_QUARANTINE_KEY = "AIR_PHOTO_CLEANUP_QUARANTINE";
var AIR_PHOTO_CLEANUP_CHUNK_MAX_BYTES = 7000;
var AIR_PHOTO_CLEANUP_MAX_CHUNKS = 10;
var AIR_PHOTO_CLEANUP_QUARANTINE_MAX_BYTES = 7000;
var _lastAuditEnqueueError = "";































































/**
 * AUDIT-002: Worker terjadwal aman-lock untuk menguras antrean retry AUDIT_LOG
 * walaupun tidak ada transaksi bisnis baru yang memanggil tulisAudit_().
 */














/**
 * Terima waktu perangkat (clientTs) HANYA jika permintaan berasal dari antrean
 * offline (offlineQueued === true) dan selisihnya wajar: maksimal
 * MAX_OFFLINE_BACKDATE_DAYS (7 hari) ke belakang dan <= 5 menit ke depan.
 * Selain itu selalu gunakan jam server (Asia/Jakarta).
 */


/** Cari baris & saldo pelanggan di DATA PELANGGAN. Return null jika tidak ada. */











































/**
 * NW-20: Simpan nilai sel/rumus dengan aman agar teks catatan berawalan =, +, -, atau @
 * tidak dievaluasi menjadi rumus saat rollback.
 */










/**
 * T7-01 + NW-18: Helper deteksi divergensi READ-ONLY antara sheet PEMBAYARAN dan RIWAYAT PEMBAYARAN.
 * Tidak menulis/memperbaiki data apa pun secara otomatis.
 */






























/**
 * OPSIONAL (disarankan): panggil di akhir eksekusiTutupPeriode(), sebelum
 * SpreadsheetApp.flush(), agar kolom H kembali menjadi formula setiap awal periode.
 * Pemisah ';' mengikuti locale Indonesia, sama seperti Setup.gs.
 */


/**
 * Pulihkan formula kolom F (=SETTING!$B$1) pada INPUT METER saat memulai periode baru.
 */




/**
 * Menghapus hanya sel berisi nilai statis (bukan rumus) pada rentang tertentu
 * agar formatting, header, dan formula utama tetap utuh.
 */


/**
 * Mengosongkan seluruh baris data operasional mulai baris ke-2 ke bawah
 * tanpa merusak header, formatting, dan rumus utama.
 * Sheet USERS, SETTING, dan AUDIT_LOG tetap dipertahankan.
 */


/**
 * AMS-09: Backup harian otomatis ke Google Drive (tanpa password pengguna).
 * Jalankan pasangTriggerBackupHarian() sekali dari editor Apps Script untuk mengaktifkan jadwal harian.
 */
var DAILY_BACKUP_STATUS_PROP_KEY = "AIR_DAILY_BACKUP_STATUS_V1";
var DAILY_BACKUP_MAX_RETRIES_PER_DAY = 3;



















