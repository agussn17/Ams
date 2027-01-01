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



// H5: meter yang diantrekan di periode lama atau tanpa periode tidak boleh masuk ke periode aktif










// -------------------------------------------------------------
// AUTENTIKASI, TOKEN SESI, & MANAJEMEN PENGGUNA (SHEET USERS)
// -------------------------------------------------------------







var USER_ROLE_CACHE_TTL_SECONDS = 45;







var LEGACY_PASSWORD_HASH_PREFIX = "pbkdf2_sha256$";
var PASSWORD_HASH_PREFIX = "pbkdf2_rfc2898_sha256$";
// Tetap 3000 iterasi sampai waktu eksekusi PBKDF2 dibenchmark di Google Apps Script produksi;
// parser verifyPasswordGas menerima hingga 600000 agar siap untuk migrasi hash lebih kuat.
var PASSWORD_HASH_ITERATIONS = 3000;
var PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS = 600000;
var SESSION_KEY_PREFIX = "AIR_SES_";





























var LOGIN_LOCKOUT_MAX_FUTURE_SKEW_SECONDS = 300;
var GLOBAL_LOGIN_MAX_FUTURE_SKEW_SECONDS = 30;







var GLOBAL_LOGIN_RATE_KEY = "AIR_LOGIN_GLOBAL_RATE";
var GLOBAL_LOGIN_MAX_PER_WINDOW = 30;
var GLOBAL_LOGIN_WINDOW_SECONDS = 60;



















var USER_SESSIONS_PREFIX = "AIR_USER_SES_";
var MAX_SESSIONS_PER_USER = 5;
var SESSION_TOKEN_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;







var USER_AUTH_VERSION_PREFIX = "AIR_AUTH_VER_";





































// -------------------------------------------------------------
// MANAJEMEN PELANGGAN
// -------------------------------------------------------------







// -------------------------------------------------------------
// SINKRONISASI & PEMBACAAN DATA SPREADSHEET
// -------------------------------------------------------------







































var REVISION_REQUEST_TYPES_ = ["REVISI_METER", "RESET_METER", "REVISI_BAYAR", "BATAL_BAYAR"];
var REVISION_REQUEST_HEADERS_ = [
  "ID_AJUAN", "TIMESTAMP", "TIPE", "TARGET_ID", "NAMA_PELANGGAN", "PERIODE",
  "DATA_LAMA_JSON", "DATA_BARU_JSON", "ALASAN", "PEMOHON_USERNAME",
  "PEMOHON_NAMA", "PEMOHON_ROLE", "STATUS", "ADMIN_NAMA", "ADMIN_TIMESTAMP", "CATATAN_ADMIN"
];

























var ALL_DATA_CACHE_PREFIX = "AIR_ALL_DATA_V3_";
var ALL_DATA_CACHE_TTL = 60; // Simpan cache selama 60 detik

var DATA_WRITE_SEQ_PROP_KEY = "AIR_DATA_WRITE_SEQ";
var DATA_WRITE_TS_PROP_KEY = "AIR_DATA_WRITE_TS";
var DATA_WRITE_STALE_MS = 390000; // 6,5 menit (melampaui batas eksekusi 6 menit Google Apps Script)















var ARCHIVED_REPORTS_CACHE_PREFIX = "AIR_ARCHIVED_REPORTS_V1_";

var ALL_DATA_CACHE_CHUNK_BYTES = 90000;
var ALL_DATA_CACHE_MAX_CHUNKS = 7;

























/**
 * Reset password akun Admin secara darurat langsung dari editor Apps Script.
 * JANGAN ekspos fungsi ini ke doGet atau doPost.
 */


/**
 * Pemicu sementara untuk reset password Admin darurat dari editor Apps Script.
 * PENTING: Hapus/kosongkan password di bawah ini SEGERA setelah fungsi selesai dijalankan!
 */


