# 28 — LAPORAN IMPLEMENTASI WAVE 2A (AIR MANAGEMENT SYSTEM)

- **Tanggal Implementasi:** 26 Desember 2026
- **Acuan Rencana:** `audit/27-TINJAUAN-DAN-RENCANA-WAVE-2-3.md` (Bagian 4 — Wave 2A)
- **Cakupan:** Perbaikan frontend aman **tanpa mengubah backend Google Apps Script (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`) maupun aturan bisnis inti**.

---

## 1. Daftar Perubahan yang Diimplementasikan

| ID Temuan | File yang Diubah | Ringkasan Perubahan |
|---|---|---|
| `T14-03` | `src/utils/formatters.ts`, `src/utils/sheetGenerator.ts`, `src/components/views/AuditLogView.tsx` | Menambahkan helper bersama `sanitizeSpreadsheetFormulaValue` dengan pola `/^[ \t\r\n]*[=+\-@]/` untuk menetralkan formula injection (termasuk spasi/tab/newline awal) pada ekspor Excel & CSV Audit Log. |
| `T11-05` | `src/utils/offlinePhotoStore.ts` | Menutup koneksi `db.close()` pada handler `req.onerror` di `saveOfflineMeterPhoto` dan menambahkan handler `tx.onerror` di `getOfflineMeterPhoto`. |
| `T11-01` | `src/utils/offlineSync.ts` | Memancarkan peringatan melalui kanal event `offline-photo-warning` saat `saveOfflineMeterPhoto` gagal menggunakan IndexedDB dan jatuh kembali ke penyimpanan inline Base64. |
| `T10-05` | `src/utils/offlineSync.ts` | Membungkus operasi baca-modifikasi-tulis `QUEUE_KEY` pada `enqueue()` dengan Web Lock terpisah **`'air-offline-storage'`** (terpisah dari `'air-offline-flush'` agar bebas risiko deadlock saat `fetch`), dengan fallback aman bila `navigator.locks` tidak tersedia. Penyimpanan foto IndexedDB tetap dilakukan sebelum lock agar durasi penguncian tetap singkat. |
| `T10-04` | `src/utils/offlineSync.ts`, `src/App.tsx` | Menambahkan helper `getDeadLettersForCurrentUser()` dan `formatDeadLetterSummary()`. Tombol `"Tarik Ulang Data Server"` kini menampilkan dialog konfirmasi (`requestConfirm`) berisi ringkasan aksi yang ditolak sebelum menghapus dead-letter dan foto yatim terkait. |
| `T10-06` | `src/App.tsx` | Menambahkan `actionId` UUID pada payload `saveMeter` di `executeSaveMeter`. *(Catatan jujur: deduplikasi idempotensi `actionId` di sisi server untuk `saveMeter` belum ditambahkan karena Wave 2A sengaja tidak mengubah backend GAS.)* |
| `T11-04` | `src/App.tsx` | Menjadwalkan pembersihan foto offline baru melalui `pendingOrphanPhotoCleanupsRef` ketika `executeSaveMeter` berakhir `status === 'failed'` (melindungi `oldFotoRef` dan status `'rejected'`), selaras dengan perilaku `executeReviseMeter`. |
| `T2-04` | `src/App.tsx` | Menangani `STORAGE_KEY_CURRENT_USER` ketika `event.newValue !== null` di `handleStorageSync`: menyinkronkan token terbaru untuk akun yang sama (termasuk `username`, `token`, `savedAt`, `expiresAt`), menangani sesi kedaluwarsa, serta mereset state/cache terikat akun lama ketika terjadi pergantian akun dari tab lain. |
| `T9-03` | `src/components/views/LaporanView.tsx`, `src/components/modals/ReportPrintModal.tsx`, `src/App.tsx` | Membungkus seluruh 5 titik dynamic `await import()` ekspor (`handleExportExcel`, `handleExportAllExcel`, `handleDownloadPDF` di `LaporanView`, `handleDownloadPDF` di `ReportPrintModal`, dan `handleDownloadSheet` di `App.tsx`) dengan `try/catch` serta menampilkan pesan error ramah (toast atau banner inline `role="alert"`). |
| `T14-04` | `src/App.tsx` | Memperketat validasi `handleImportJson`: batas ukuran maksimal 5 MB (`5_000_000` karakter), validasi `tarifDefault > 0` yang finite, penyaringan objek dan angka finite non-negatif untuk pelanggan (`meterAwal`, `tunggakan`), meter (`meterLalu`, `meterKini`), dan transaksi (`jumlahBayar`), sambil mempertahankan validasi `isValidGasWebAppUrl`. Jumlah entri invalid/duplikat yang dilewati dilaporkan di toast. |

---

## 2. Hasil Verifikasi Otomatis

| Pemeriksaan | Perintah / Tool | Hasil |
|---|---|---|
| Build produksi | `compile_applet` | **PASS** — `Build succeeded - the applet is compiled` |
| Type-check TypeScript | `lint_applet` (`tsc --noEmit`) | **PASS** — `0` error |
| Unit & integration test | `bun run test` (`vitest run` v5.1.2) | **PASS** — **`136/136` tests passed** (`538ms` tes / `3.83s` total, naik `+3` tes baru untuk Wave 2A) |

Unit test baru pada `src/utils/__tests__/coreLogic.test.ts`:
1. `sanitizeSpreadsheetFormulaValue` menetralkan awalan spasi, tab, `\r\n` sebelum `=`, `+`, `-`, `@` tanpa merusak teks normal.
2. `getDeadLettersForCurrentUser` & `formatDeadLetterSummary` menyaring data hanya milik akun aktif dan memotong pratinjau dengan benar.
3. Enqueue offline paralel menggunakan `navigator.locks` (`'air-offline-storage'`) tanpa kehilangan item (`2/2` tersimpan dengan `lockCalls === 2`).

---

## 3. Catatan Batasan & Hal yang Belum Diuji Runtime

- **Backend GAS tidak diubah** pada Wave 2A; deduplikasi server-side `actionId` untuk `saveMeter` (`T10-06` sisi backend) belum diterapkan.
- Belum dilakukan pengujian interaktif di browser multi-tab nyata (`T2-04`), skenario IndexedDB diblokir di perangkat fisik Android 9/14 (`T11-01`), maupun uji staging GAS sesuai `audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`.
- Kelompok **Wave 2B** (rekonsiliasi kas `Tunai` vs `Tunai + Transfer`, checkbox konfirmasi selisih besar, tunggu hasil async modal, validasi integer form), **Wave 2C** (PWA update banner, `offline.html`, `storage.persist()`, skema/formula Sheets), dan **Wave 3** (performa, CSP, toolchain & CI) masih menunggu giliran berikutnya.
