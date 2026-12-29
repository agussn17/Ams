# Audit Ulang Pasca Perbaikan Audit-37 — AIR Management System (AMS)

- **Tanggal:** 28 Desember 2026
- **Acuan yang Diuji:** `/audit/38-IMPLEMENTASI-PERBAIKAN-AUDIT-37.md`
- **Sifat Audit:** *Read-only* (tidak ada perubahan pada kode sumber aplikasi selama audit ulang ini).
- **Metode Verifikasi yang Benar-Benar Dijalankan:** Pemeriksaan baris-demi-baris pada `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`, pencarian simbol lintas berkas (`grep`), serta inspeksi output build aktual di `dist/` (`dist/sw.js`, `dist/assets/index-x46G7Ynt.css`, daftar berkas `public/` dan `dist/`).
- **Batasan Penting:** Aplikasi ini **tidak** dinyatakan 100% aman. Pengujian runtime nyata pada Google Apps Script / Google Sheets produksi, header hosting produksi, E2E browser lintas peran, dan perangkat fisik Android 9 / Android 14 **belum dijalankan**.

---

## 1. Ringkasan Putusan per Item Perbaikan (`/audit/38`)

| ID Asal | Klaim `/audit/38` | Hasil Audit Ulang Jujur | Catatan Singkat |
| --- | --- | --- | --- |
| `AUD-A-01` | Selesai | **TERVERIFIKASI BERSIH** | `dist/assets/aistudio` = `false`; file `.md` di `public/` dan `dist/` = `[]`. |
| `AUD-B-01` | Selesai | **SEBAGIAN (PERLU PENGUJIAN RUNTIME)** | Implementasi PBKDF2-HMAC-SHA256 ada dan teruji di Node `vm`, tetapi waktu eksekusi 3.000 iterasi di runtime Google Apps Script nyata **belum diukur**. |
| `AUD-B-02` | Selesai | **TERVERIFIKASI BERSIH** | `recordReauthFailure_` hanya dipanggil untuk re-autentikasi per-pengguna (`Api.gs:2163, 2192, 2348`) dan terpisah dari `catatGagalRateLimitGlobalLogin_` (`Api.gs:1103, 1186`). |
| `AUD-B-03` | Selesai | **ADA BUG BARU (`RE-AUD-01`)** | *Fail-closed* dan *rollback* indeks sesi ada, **tetapi** `createSessionToken` memanggil `lock.releaseLock()` secara prematur saat dipanggil dari dalam `changeOwnPasswordApi_` yang berjalan di dalam lock utama `doPost`. |
| `AUD-C-01` | Selesai | **ADA BUG / CELAH (`RE-AUD-03`)** | Sinkronisasi nama non-formula ke kolom 2 sudah aman, **tetapi** `updateCustomerApi` memanggil `pastikanKalkulasiBarisMeter_` segera setelah menulis kolom 8 tanpa `SpreadsheetApp.flush()` terlebih dahulu. |
| `AUD-C-02` | Selesai | **TERVERIFIKASI BERSIH (dari penelusuran sebelumnya)** | Pengambilan snapshot server & penolakan `INVALID_SNAPSHOT` telah diterapkan di backend. Perlu pengujian runtime di Google Sheets nyata. |
| `AUD-C-03` | Selesai | **TERVERIFIKASI BERSIH (dari penelusuran sebelumnya)** | Peran `pencatat` dikecualikan dari pembacaan `RIWAYAT PEMBAYARAN` pada `ambilTransaksiPerBulan` dan cakupan cache admin. |
| `AUD-C-04` | Selesai | **TERVERIFIKASI BERSIH** | Ketujuh endpoint baca cepat di `doPost` (`getVersion`, `getPhoto`, `getAuditLogs`, `getAllData`, `getUsers`, `getArchivedReports`, `getTransactions`, baris `Api.gs:146–205`) seluruhnya meneruskan `preSessionLookup` ke `requireAuth`. |
| `AUD-D-01` | Selesai | **TERVERIFIKASI BERSIH** | `bersihkanBackupDriveLama_` dipanggil di `Api.gs:2242`, `Api.gs:3138`, `Code.gs:2803`, dan `Code.gs:3472`. |
| `AUD-D-02` | Selesai | **SEBAGIAN (`RE-AUD-05`)** | `applyWarningOnlyProtection_` terpasang di 8 titik di `Setup.gs` (`211, 258, 328, 380, 443, 534, 589, 761`), tetapi **tidak dipanggil** dari `Migrasi.gs` sehingga spreadsheet lama tidak otomatis mendapat proteksi. |
| `AUD-D-03` | Selesai | **TERVERIFIKASI BERSIH** | Pembersihan kunci `AIR_ARCHIVE_OK_*` terkonfirmasi pada `Code.gs:3443`. |
| `AUD-E-01` | Selesai | **TERVERIFIKASI BERSIH (dari penelusuran sebelumnya)** | Helper `sanitizeFileNameSegment` dipakai bersama oleh generator PDF dan Excel. |
| `AUD-E-02` | Selesai | **ADA BUG BARU (`RE-AUD-02`)** | Jalur `verifyOnly: true` di `resetAllDataApi_` bekerja, **tetapi** `doPost` tetap menghapus cache, menaikkan `dataVersion`, dan menulis baris audit `resetAllData` palsu meskipun tidak ada data yang direset. |
| `AUD-F-01` | Selesai | **TERVERIFIKASI BERSIH** | `dist/sw.js` memakai `air-pages-v8` dan `air-assets-v8`; `OPTIONAL_FIELD_VIEW_ASSETS` hanya berisi 7 chunk operasional inti (`DashboardView`, `DataPelangganView`, `InputMeterView`, `PaymentRevisionModal`, `PembayaranView`, `RevisionLogModal`, `useModalDialog`) tanpa chunk ekspor berat. |
| `AUD-G-01` | Sebagian | **INFORMASI (`RE-AUD-06`)** | `dist/assets/index-x46G7Ynt.css` (112.833 byte) terverifikasi mengandung `:has(` = **0** dan `oklch(` = **0** (terdapat perbedaan dengan catatan sebelumnya di `/audit/38`). Namun `color-mix(` = **328**, `@layer` = **5**, dan `@property` = **69** tetap ada; perangkat Android 9 dengan WebView lama belum diuji. |
| `AUD-I-01` | Selesai | **ADA CELAH KECIL (`RE-AUD-04`)** | Cache multi-kunci ber-manifest berfungsi, **tetapi** pemotongan memakai panjang karakter UTF-16 (`85000`), bukan batas aman byte UTF-8 (batas `CacheService` = 100 KB UTF-8 per kunci). |

---

## 2. Daftar Temuan Nyata Pasca Perbaikan

### `RE-AUD-01` — Pelepasan `LockService` Prematur di Dalam `createSessionToken` Saat Ganti Password

- **Nama modul:** Autentikasi, Manajemen Sesi, & Konkurensi Backend
- **Lokasi file:** `Api.gs`
- **Nomor baris:** `207–209`, `239`, `543–545`, `1444–1570` (`1471–1472`, `1566–1568`), `2395–2400`
- **Nama fungsi:** `doPost`, `changeOwnPasswordApi_`, `createSessionToken`
- **Bukti kode:**
```js
// Api.gs:207-209 (doPost memperoleh script lock utama)
var lock = LockService.getScriptLock();
try {
  lock.waitLock(25000);
...
// Api.gs:239 (changeOwnPasswordApi_ berjalan DI DALAM lock doPost)
res = authChangePw.ok ? changeOwnPasswordApi_(data, authChangePw.session, token) : authChangePw.response;

// Api.gs:2395 (di dalam changeOwnPasswordApi_)
var nextToken = createSessionToken({ ... });

// Api.gs:1471-1472 & 1566-1568 (di dalam createSessionToken)
lock = LockService.getScriptLock();
hasLock = lock.tryLock(5000);
...
} finally {
  if (hasLock && lock) {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}
```
- **Penjelasan masalah:** Saat pengguna mengganti password (`changeOwnPassword`), `doPost` sudah memegang `LockService.getScriptLock()`. Kemudian `createSessionToken` memanggil `tryLock(5000)` pada *script lock* yang sama (yang bersifat *re-entrant* dalam eksekusi Apps Script yang sama sehingga `hasLock` bernilai `true`) dan memanggil `lock.releaseLock()` secara tanpa syarat di blok `finally` (`Api.gs:1567`).
- **Penyebab teknis:** `createSessionToken` tidak membedakan apakah dipanggil di luar lock utama (dari `loginUserApi` di `Api.gs:1304`) atau dari dalam lock utama `doPost` (dari `changeOwnPasswordApi_` di `Api.gs:2395`).
- **Dampak terhadap aplikasi:** Lock utama `doPost` terlepas lebih awal **sebelum** `doPost` menyelesaikan `clearAllDataCache_`, `tulisAudit_` (`Api.gs:511`), dan `finally { lock.releaseLock(); }` (`Api.gs:544`). Di bawah permintaan paralel, mutasi lain dapat masuk dan menulis ke sheet/audit secara bersamaan sebelum proses `changeOwnPassword` selesai. *(Catatan: pemanggilan dari `loginUserApi` di `Api.gs:1304`, serta `commitUserLoginMutation_` di `Api.gs:1208` dan `catatGagalRateLimitGlobalLogin_` di `Api.gs:1103`, berlangsung di luar lock utama `doPost`, sehingga ketiga titik tersebut tidak terdampak masalah ini.)*
- **Tingkat risiko:** **TINGGI**
- **Rekomendasi perbaikan:** Tambahkan parameter opsional `skipScriptLock` pada `createSessionToken(userObj, skipScriptLock)`. Jika `skipScriptLock === true`, jangan mengambil maupun melepaskan `LockService.getScriptLock()`. Teruskan `true` saat memanggil `createSessionToken` dari `changeOwnPasswordApi_` (`Api.gs:2395`).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `RE-AUD-02` — `resetAllData` dengan `verifyOnly: true` Memicu Hapus Cache, Kenaikan `dataVersion`, dan Log Audit Palsu

- **Nama modul:** Reset Data, Cache, & Audit Log Backend
- **Lokasi file:** `Api.gs`
- **Nomor baris:** `484`, `496–523`, `2215–2222`
- **Nama fungsi:** `doPost`, `resetAllDataApi_`
- **Bukti kode:**
```js
// Api.gs:2215-2222 (resetAllDataApi_)
if (data && data.verifyOnly === true) {
  return {
    success: true,
    status: "success",
    verified: true,
    message: "Password Admin terverifikasi."
  };
}

// Api.gs:496-509 (doPost)
if (writeActions.indexOf(action) !== -1 && res && res.success !== false) {
  clearAllDataCache_();
  if (!res.alreadyProcessed && !res.alreadyExists) {
    res.dataVersion = action === "rolloverPeriod" ? getDataVersion_() : naikkanDataVersion_();
  }
}
if (
  auditActions.indexOf(action) !== -1 &&
  res &&
  res.success !== false &&
  !res.alreadyProcessed &&
  !res.alreadyExists &&
  typeof tulisAudit_ === "function"
) {
```
- **Penjelasan masalah:** Aksi `resetAllData` terdaftar di `writeActions` (`Api.gs:484`) dan otomatis masuk `auditActions`. Ketika klien hanya memverifikasi password Admin (`verifyOnly: true`), server mengembalikan `{ success: true, verified: true }` tanpa mereset data apa pun. Namun kondisi di `doPost` hanya mengecualikan `alreadyProcessed` dan `alreadyExists`, tidak mengecualikan `res.verified === true`.
- **Penyebab teknis:** Penambahan mode `verifyOnly: true` pada `resetAllDataApi_` tidak diiringi pengecualian efek samping mutasi di blok pasca-aksi `doPost`.
- **Dampak terhadap aplikasi:** Setiap kali Admin memverifikasi password (termasuk bila langkah unduh cadangan atau konfirmasi dibatalkan), server tetap: (1) mengosongkan seluruh cache `getAllData`, (2) menaikkan `dataVersion` sehingga semua perangkat klien dipaksa memuat ulang data, dan (3) menulis baris menyesatkan `aksi: "resetAllData"` ke sheet `AUDIT_LOG` dengan `sebelum`/`sesudah` kosong. Selain itu, baris `Api.gs:2211–2213` juga dapat melakukan *upgrade* hash password lama saat `verifyOnly: true` (efek samping keamanan yang baik, namun perlu disadari sebagai penulisan kecil di sheet `USERS`).
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Tambahkan pengecualian `&& !res.verified` pada syarat pembersihan cache/kenaikan `dataVersion` (`Api.gs:496`) dan penulisan audit (`Api.gs:502–508`) di `doPost`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `RE-AUD-03` — `updateCustomerApi` Tidak Memanggil `SpreadsheetApp.flush()` Sebelum `pastikanKalkulasiBarisMeter_`

- **Nama modul:** Data Pelanggan & Kalkulasi Tagihan (`INPUT METER`)
- **Lokasi file:** `Api.gs` (`2772–2784`) dan `Code.gs` (`554–570`)
- **Nama fungsi:** `updateCustomerApi`, `pastikanKalkulasiBarisMeter_`
- **Bukti kode:**
```js
// Api.gs:2772-2783
if (sheetInputUpd && hasMeterKini && inputTargetRow !== -1 && deltaTunggakan !== 0) {
  var updatedTunggakanLalu = oldTunggakanLalu + deltaTunggakan;
  sheetInputUpd.getRange(inputTargetRow, 8).setValue(updatedTunggakanLalu);
  if (typeof pastikanKalkulasiBarisMeter_ === "function") {
    var mCalcVals = sheetInputUpd.getRange(inputTargetRow, 3, 1, 5).getValues()[0];
    ...
    pastikanKalkulasiBarisMeter_(sheetInputUpd, inputTargetRow, mPakaiVal, mBiayaVal, mBiayaVal + updatedTunggakanLalu);
  }
}

// Code.gs:566-568
if (isMissing || !isFinite(num) || Math.abs(num - c.expected) > 1e-6) {
  sheetInput.getRange(row, c.col).setValue(c.expected);
}
```
- **Penjelasan masalah:** Setelah mengubah kolom 8 (`tunggakanLalu`) pada `INPUT METER`, `updateCustomerApi` langsung membaca ulang dan memeriksa kolom 5, 7, dan 9 melalui `pastikanKalkulasiBarisMeter_` tanpa memanggil `SpreadsheetApp.flush()` terlebih dahulu. `SpreadsheetApp.flush()` baru dipanggil di `Api.gs:2789`.
- **Penyebab teknis:** Penulisan Apps Script bersifat *buffered*. Di Google Sheets nyata, sel formula kolom 9 (total tagihan) dapat masih mengembalikan nilai lama saat dibaca sebelum `flush()`.
- **Dampak terhadap aplikasi:** `pastikanKalkulasiBarisMeter_` melihat ketidaksesuaian (`Math.abs(num - c.expected) > 1e-6`) lalu memanggil `setValue(c.expected)`, berpotensi menimpa formula hidup pada kolom 5, 7, atau 9 menjadi angka statis.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Panggil `SpreadsheetApp.flush()` tepat sebelum `pastikanKalkulasiBarisMeter_` di `Api.gs:2775`, dan pertimbangkan di `pastikanKalkulasiBarisMeter_` (`Code.gs:554`) agar memeriksa `getFormula()` sehingga formula yang valid tidak ditimpa nilai statis (atau hanya menulis nilai fallback bila sel tidak memiliki formula).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `RE-AUD-04` — Pemotongan Chunk Cache `getAllData` Berdasarkan Panjang Karakter UTF-16, Bukan Margin Byte UTF-8

- **Nama modul:** Performa & Cache Backend
- **Lokasi file:** `Api.gs`
- **Nomor baris:** `4869–4870`, `4905–4926`
- **Nama fungsi:** `writeChunkedAllDataCache_`
- **Bukti kode:**
```js
// Api.gs:4869-4870
var ALL_DATA_CACHE_CHUNK_SIZE = 85000;
var ALL_DATA_CACHE_MAX_CHUNKS = 5;

// Api.gs:4915
batch[baseKey + "_P" + i] = serialized.slice(i * ALL_DATA_CACHE_CHUNK_SIZE, (i + 1) * ALL_DATA_CACHE_CHUNK_SIZE);
```
- **Penjelasan masalah:** Google Apps Script `CacheService` membatasi ukuran nilai per kunci sebesar **100 KB (byte UTF-8)**, bukan jumlah karakter JavaScript UTF-16. Pemotongan memakai `.slice(..., 85000)` hanya menyisakan margin ~15 KB per chunk.
- **Penyebab teknis:** Karakter multi-byte UTF-8 (misalnya `m³`, tanda baca khusus, nama beraksen, atau emoji di catatan/nama) memakan 2–4 byte per karakter.
- **Dampak terhadap aplikasi:** Jika payload berisi banyak teks multi-byte, satu chunk 85.000 karakter berpotensi melampaui batas 100 KB UTF-8 sehingga `cache.putAll` / `cache.put` gagal menyimpan cache dan memaksa fallback pembacaan langsung ke Google Sheets.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Turunkan `ALL_DATA_CACHE_CHUNK_SIZE` menjadi `60000` (dan naikkan `ALL_DATA_CACHE_MAX_CHUNKS` menjadi `7` untuk mempertahankan kapasitas ~420 KB) atau potong berdasarkan ukuran byte UTF-8.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `RE-AUD-05` — Proteksi `applyWarningOnlyProtection_` Hanya Ada di `Setup.gs`, Tidak Diterapkan Otomatis ke Spreadsheet Lama

- **Nama modul:** Integritas Google Sheets & Migrasi
- **Lokasi file:** `Setup.gs` (`211, 258, 328, 380, 443, 534, 589, 761, 764`) dan `Migrasi.gs`
- **Nama fungsi:** `applyWarningOnlyProtection_`
- **Bukti kode:** Hasil pencarian `grep` di seluruh berkas `.gs` menunjukkan `applyWarningOnlyProtection_` hanya muncul di `Setup.gs` (9 kali termasuk definisi di baris `764`) dan **0 kali** di `Migrasi.gs`.
- **Penjelasan masalah:** Spreadsheet produksi yang sudah terpasang tidak akan otomatis memperoleh proteksi *warning-only* pada 8 sheet inti baru sampai fungsi setup dijalankan ulang secara manual.
- **Penyebab teknis:** Penambahan proteksi belum disinkronkan ke alur migrasi idempoten di `Migrasi.gs`.
- **Dampak terhadap aplikasi:** Pengguna/operator dengan akses langsung ke spreadsheet lama masih dapat tidak sengaja menimpa kolom rumus atau header tanpa peringatan Google Sheets.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Panggil `applyWarningOnlyProtection_` secara aman di dalam `Migrasi.gs` (dengan pengecekan proteksi yang sudah ada agar idempoten) atau dokumentasikan langkah jalankan ulang fungsi setup proteksi setelah deploy.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `RE-AUD-06` — Ketidaksesuaian Catatan `oklch()` dan Realitas Kompatibilitas CSS Android 9

- **Nama modul:** PWA & Kompatibilitas Android (Build CSS Produksi)
- **Lokasi file:** `dist/assets/index-x46G7Ynt.css` (`112833` byte) dan `/audit/38-IMPLEMENTASI-PERBAIKAN-AUDIT-37.md` (`25`)
- **Nama fungsi:** — (output kompilasi CSS Tailwind v4)
- **Bukti kode:** Pemeriksaan langsung pada file CSS produksi `dist/assets/index-x46G7Ynt.css` menghasilkan:
  - `bytes: 112833`
  - `oklch(: 0`
  - `color-mix(: 328`
  - `:has(: 0`
  - `@layer: 5`
  - `@property: 69`
- **Penjelasan masalah:** Dokumen `/audit/38` baris `25` menyebutkan CSS Tailwind v4 memancarkan `oklch()`, tetapi pengecekan aktual pada `dist/assets/index-x46G7Ynt.css` saat ini mengembalikan **`oklch(: 0`**. Di sisi lain, fitur CSS modern lain (`color-mix(` = `328`, `@layer` = `5`, `@property` = `69`) memang masih ada sehingga keterbatasan pada WebView/Chrome Android 9 versi lama (<111) tetap nyata dan baru dimitigasi oleh banner peringatan di `public/init.js`, bukan penurunan versi CSS penuh.
- **Penyebab teknis:** Ketidaksesuaian catatan pada `/audit/38` terhadap output `dist/assets/index-x46G7Ynt.css` saat ini (penyebab perbedaan log tidak disimpulkan tanpa bukti tambahan).
- **Dampak terhadap aplikasi:** Tidak menimbulkan error pada browser modern; pada Android 9 dengan WebView/Chrome yang tidak diperbarui, tampilan warna/layer masih berisiko tidak sesuai harapan apabila pengguna mengabaikan banner peringatan.
- **Tingkat risiko:** **INFORMASI**
- **Rekomendasi perbaikan:** Perbarui catatan di dokumentasi rilis agar hanya memuat angka aktual (`oklch: 0`, `color-mix: 328`, `:has: 0`, `@layer: 5`, `@property: 69`) dan uji langsung pada perangkat fisik Android 9 (WebView bawaan & WebView diperbarui) serta Android 14.
- **Status verifikasi:** **PERLU PENGUJIAN RUNTIME**

---

## 3. Area yang Belum Dapat Diverifikasi Tanpa Lingkungan Runtime Nyata

Item-item berikut **tidak** dinyatakan lulus karena belum benar-benar dijalankan di lingkungan nyata:

1. **Google Apps Script & Google Sheets produksi/staging:**
   - Waktu eksekusi `hashPasswordGas` / `verifyPasswordGas` (PBKDF2-HMAC-SHA256 3.000 iterasi berbasis array byte) terhadap batas waktu eksekusi GAS dan latensi login.
   - Uji konkurensi nyata `LockService` (termasuk reproduksi `RE-AUD-01`).
   - Perilaku formula hidup kolom 5/7/9 saat `updateCustomerApi` berjalan (termasuk reproduksi `RE-AUD-03`).
   - Izin Drive & perilaku pembersihan `bersihkanBackupDriveLama_` pada jumlah file besar.
2. **Header keamanan & hosting produksi:** Pemeriksaan runtime header HTTP (mis. `_headers` Cloudflare Pages) pada domain deployment nyata.
3. **Browser E2E per peran:** Alur penuh `admin`, `petugas`, dan `pencatat` (login, ganti password, input meter, revisi, pembayaran, reset data dengan `verifyOnly: true`, antrean offline).
4. **Perangkat fisik Android 9 & Android 14:** Instalasi PWA, cold start offline, persistensi sesi, dan tampilan CSS Tailwind v4 pada WebView lama.

---

## 4. Prioritas Tindak Lanjut yang Disarankan

1. **Perbaiki `RE-AUD-01` (`TINGGI`)** — cegah pelepasan lock prematur dengan parameter `skipScriptLock` pada `createSessionToken`.
2. **Perbaiki `RE-AUD-02` (`SEDANG`)** — kecualikan `res.verified === true` dari clear cache, bump `dataVersion`, dan tulis audit di `doPost`.
3. **Perbaiki `RE-AUD-03` (`SEDANG`)** — tambahkan `SpreadsheetApp.flush()` sebelum `pastikanKalkulasiBarisMeter_` di `updateCustomerApi` (serta proteksi sel ber-formula di `Code.gs`).
4. **Perbaiki `RE-AUD-04` (`RENDAH`)** — turunkan `ALL_DATA_CACHE_CHUNK_SIZE` ke `60000` (maks `7` chunk).
5. **Opsional `RE-AUD-05` (`RENDAH`)** — integrasikan `applyWarningOnlyProtection_` secara idempoten ke `Migrasi.gs`.
6. **Lanjutkan pengujian runtime nyata** pada staging GAS/Sheets, browser E2E, dan perangkat Android 9 & 14.
