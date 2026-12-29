# Implementasi Perbaikan Audit Ulang Menyeluruh — AIR Management System (AMS)

- **Tanggal:** 28 Desember 2026
- **Acuan:** `/audit/37-AUDIT-ULANG-MENYELURUH-AMS.md`
- **Cakupan:** Seluruh temuan yang dapat diperbaiki secara aman pada kode aplikasi, backend Google Apps Script, Setup, Service Worker, CSS/kompatibilitas, dan utilitas ekspor.

## Ringkasan Perbaikan yang Diterapkan

| ID Temuan | Status | Perubahan Utama |
| --- | --- | --- |
| `AUD-A-01` | **Selesai** | Memindahkan `public/assets/aistudio/Laporan-Audit_fdd43548.md` ke `audit/Laporan-Audit_fdd43548.md` dan menghapus folder kosong `public/assets/aistudio/`. Verifikasi build: `dist/assets/aistudio` tidak ada. |
| `AUD-B-01` | **Selesai** | Mengimplementasikan **PBKDF2-HMAC-SHA256 standar RFC 2898** (`pbkdf2_rfc2898_sha256$<iter>$<salt>$<hash>`) di `Api.gs` dengan salt dari `Utilities.getUuid()` (tanpa `Math.random()`). Verifikasi tetap mendukung format lama `pbkdf2_sha256$` & `sha256:` lalu otomatis melakukan *upgrade* saat login atau verifikasi reset. |
| `AUD-B-02` | **Selesai** | Memisahkan `recordReauthFailure_` (per-user saja, tidak memicu lockout login global) untuk `changeOwnPasswordApi_` dan `resetAllDataApi_`, serta melindungi `catatGagalRateLimitGlobalLogin_` dengan `LockService.getScriptLock().tryLock(1500)`. |
| `AUD-B-03` | **Selesai** | Melindungi `createSessionToken` dengan `LockService.getScriptLock().tryLock(5000)`, menerapkan *fail-closed* (mengembalikan `null` jika `ScriptProperties` gagal walau setelah cleanup), serta *rollback* kunci sesi jika penulisan `indexKey` gagal. `loginUserApi` mengembalikan `retryable: true` dan `changeOwnPasswordApi_` / `App.tsx` menangani `reloginRequired: true`. |
| `AUD-C-01` | **Selesai** | `updateCustomerApi` kini menyinkronkan nama ke kolom 2 `INPUT METER` (hanya jika bukan formula) dan memanggil `pastikanKalkulasiBarisMeter_` setelah memperbarui `tunggakanLalu` kolom 8 saat meter sudah tercatat. |
| `AUD-C-02` | **Selesai** | `submitRevisionRequestApi_` kini mengambil snapshot `dataLama` dan `namaPelanggan` langsung dari sheet `INPUT METER` / `RIWAYAT PEMBAYARAN` di server (mengabaikan `dataLama` kiriman klien), termasuk validasi eksistensi transaksi untuk semua peran. `approveRevisionRequestApi_` menolak (`INVALID_SNAPSHOT`) bila `expectedMeterKini` hilang/tidak valid pada `REVISI_METER` atau `RESET_METER`. |
| `AUD-C-03` | **Selesai** | Memperbaiki `isNonAdmin` pada `ambilTransaksiPerBulan` dan `ambilSemuaData` agar mencakup `isPencatatSession_(session)`, serta mengembalikan hasil kosong untuk `pencatat` di `ambilTransaksiPerBulan` sebelum membaca sheet `RIWAYAT PEMBAYARAN`. |
| `AUD-C-04` | **Selesai** | Menambahkan parameter opsional `preloadedLookup` pada `requireAuth` dan memakainya ulang di seluruh 7 endpoint baca cepat dalam `doPost` untuk menghilangkan lookup sesi ganda. |
| `AUD-D-01` | **Selesai** | Memperluas `bersihkanBackupDriveLama_` untuk mengelola retensi `BACKUP_AIR_*`, `BACKUP_HARIAN_AMS_*` (maks 14), `BACKUP_TUTUP_PERIODE_*` (maks 12), serta `BACKUP_AIR_RESET_*` / `BACKUP_MIGRASI_V2_*` (maks 10), dan memanggilnya setelah backup tutup periode maupun backup harian di `Code.gs`. |
| `AUD-D-02` | **Selesai** | Menambahkan helper `applyWarningOnlyProtection_` (`setWarningOnly(true)`) ke seluruh sheet inti pada `Setup.gs` (`SETTING`, `DATA PELANGGAN`, `INPUT METER`, `PEMBAYARAN`, `RIWAYAT PEMBAYARAN`, `LAPORAN`, `DASHBOARD`, `PENGAJUAN_REVISI`, selain `USERS` dan `AUDIT_LOG`). |
| `AUD-D-03` | **Selesai** | `resetSemuaDataOperasional_` kini menghapus kunci `AIR_ARCHIVE_OK_*` dari `ScriptProperties` ketika `includeArchives === true`. |
| `AUD-E-01` | **Selesai** | Mengekstrak `sanitizeFileNameSegment` di `src/utils/formatters.ts` dan menggunakannya secara seragam pada ekspor PDF (`pdfGenerator.ts`) dan Excel (`sheetGenerator.ts`). |
| `AUD-E-02` | **Selesai** | `resetAllDataApi_` mendukung `verifyOnly: true`. `handleResetDefault` di `src/App.tsx` kini memverifikasi password Admin di server terlebih dahulu sebelum mengunduh file JSON cadangan lokal. |
| `AUD-F-01` | **Selesai** | Meningkatkan cache SW ke `v8` dan menambahkan `OPTIONAL_FIELD_VIEW_ASSETS` di `vite.config.ts` & `public/sw.js` untuk precache *best-effort* chunk operasional inti (`DashboardView`, `InputMeterView`, `PembayaranView`, `DataPelangganView`) tanpa menarik chunk ekspor/GAS berat. |
| `AUD-G-01` | **Sebagian (mitigasi aman)** | Menghapus aturan cetak `:has(#printable-report)` dari `src/index.css` (`:has(` di CSS produksi turun menjadi **0**; pencetakan sudah memakai class `body.printing-report`). Menambahkan deteksi WebView/Chrome lama (<111) di `public/init.js` dengan banner peringatan yang bisa ditutup agar pengguna Android 9 memperbarui Chrome/Android System WebView. *Catatan:* CSS Tailwind v4 tetap memancarkan `color-mix()`, `@layer`, `@property`, dan `oklch()` — dukungan penuh WebView Chrome 69 tanpa pembaruan Play Store memerlukan migrasi styling besar di luar cakupan perbaikan aman ini. |
| `AUD-I-01` | **Selesai** | Mengganti batas cache tunggal 95 KB pada `ambilSemuaData` dengan cache multi-kunci ber-manifest (`ALL_DATA_CACHE_CHUNK_SIZE = 85000`, maks 5 chunk = ~425 KB) lengkap dengan `readChunkedAllDataCache_`, `writeChunkedAllDataCache_`, dan `removeChunkedAllDataCache_` pada `clearAllDataCache_`. |

## Item yang Sengaja Dipertahankan / Memerlukan Pengujian Lanjutan

- **`AUD-A-02` (`uuid@8.3.2` via `exceljs`):** Tidak dipaksa override ke `uuid@11` karena `exceljs` memuat `require('uuid')` secara CommonJS dan hanya memanggil `v4()` tanpa parameter buffer eksternal (tidak terdampak jalur `buf` v3/v5/v6).
- **`AUD-A-03` & `AUD-H-01` (dekomposisi file monolitik & pengetatan tipe `any`):** Disarankan bertahap agar tidak memicu regresi besar.
- **`AUD-J-01` (pengujian runtime nyata):** Tetap wajib dijalankan di lingkungan staging Google Apps Script/Sheets, header hosting produksi, browser E2E lintas peran, dan perangkat fisik Android 9 & 14 sebelum rilis penuh.

## Hasil Verifikasi Eksekusi Aktual

- `compile_applet` (`vite build`): **BERHASIL**
- `lint_applet` (`tsc --noEmit`): **BERHASIL**
- `bun run test` (`vitest run`): **148/148 tes lulus**
- Sintaks Apps Script (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`): **OK**
- Simulasi perilaku Node `vm`:
  - `TEST_PBKDF2_RFC2898_AND_LEGACY_OK` (cocok byte-for-byte dengan `crypto.pbkdf2Sync` Node.js + kompatibilitas hash lama)
  - `TEST_RATE_LIMIT_ISOLATION_OK`
  - `TEST_SESSION_FAIL_CLOSED_AND_ROLLBACK_OK`
  - `TEST_CHUNKED_CACHE_OK`
  - `TEST_BACKUP_RETENTION_OK`
  - `TEST_REVISION_SNAPSHOT_FAIL_CLOSED_OK`
  - `TEST_PENCATAT_NO_RIWAYAT_READ_OK`
  - `TEST_SERVER_SNAPSHOT_OVERRIDE_OK`
  - `TEST_UPDATE_CUSTOMER_RECALC_AND_NAME_OK`
- Inspeksi output produksi `dist/`:
  - `dist/assets/aistudio`: **tidak ada** (`false`)
  - CSS `:has(`: **0** kemunculan
  - `dist/sw.js` `OPTIONAL_FIELD_VIEW_ASSETS`: `DashboardView`, `DataPelangganView`, `InputMeterView`, `PembayaranView`, `PaymentRevisionModal`, `RevisionLogModal`, `useModalDialog` (tanpa `vendor-excel`, `vendor-pdf`, `html2canvas`, `Api.gs`, atau `Code.gs`).

> **Catatan:** Jangan lupa perbarui/deploy ulang `Setup.gs`, `Code.gs`, dan `Api.gs` pada proyek Google Apps Script produksi Anda agar perbaikan backend ikut aktif.
