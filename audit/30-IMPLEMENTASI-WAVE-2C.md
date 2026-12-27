# 30 — LAPORAN IMPLEMENTASI WAVE 2C (PWA, FORMULA SHEETS & GENERATOR)

- **Tanggal Implementasi:** 26 Desember 2026
- **Acuan:** `audit/27-TINJAUAN-DAN-RENCANA-WAVE-2-3.md` (Bagian 4 — Wave 2C)

---

## 1. Daftar Perubahan yang Diimplementasikan

| ID Temuan | File yang Diubah / Ditambah | Ringkasan Perubahan |
|---|---|---|
| `T12-04` | `public/offline.html`, `public/sw.js` | Menambahkan halaman fallback `offline.html` mandiri (tanpa inline script, patuh CSP), menaikkan versi cache ke **`air-pages-v6`** / **`air-assets-v6`**, mem-precache `/offline.html` di `CRITICAL_PRECACHE_ASSETS`, dan menyajikannya saat navigasi offline gagal serta `PAGE_CACHE` kosong. |
| `T12-02` | `src/main.tsx`, `src/App.tsx` | Menambahkan deteksi `registration.waiting` & `updatefound` (`statechange === 'installed'`) yang memicu banner pembaruan non-intrusif (`Versi aplikasi baru tersedia` dengan tombol `Nanti` / `Muat Ulang`). Reload hanya dijalankan saat pengguna menekan `Muat Ulang` (`ams-sw-apply-update` → `SKIP_WAITING` → `controllerchange`). |
| `T12-07` | `src/main.tsx` | Memanggil `navigator.storage.persist()` secara aman (feature-detected, non-blocking, mengabaikan penolakan/ketidakdukungan browser). |
| `T5-08` | `Setup.gs` | Mengganti `.setValues(...)` menjadi `.setFormulas(...)` untuk formula `LAPORAN` pada `setupSheetLaporan` dan `ensureLaporanRowCapacity_`. |
| `T5-03` | `Setup.gs` | Membungkus `'RIWAYAT PEMBAYARAN'!$E$2:$E` dengan `IFERROR(VALUE(...);0)` di formula `SUMPRODUCT` `Total Kas Masuk` (`setupSheetDashboard`) agar sel teks non-numerik tidak membuat seluruh KPI berubah menjadi `#VALUE!`/`0`. |
| `T7-02` | `src/utils/appsScriptCode.ts`, `Setup.gs` | Memperluas generator `transactionRows` (`RIWAYAT PEMBAYARAN`) menjadi **12 kolom `A:L`**, mempertahankan baris `DIBATALKAN`/`PENYESUAIAN`, menerapkan sanitasi formula injection (`escapeSafeGsCell`), dan membuat `setupSheetRiwayatPembayaran` (`Setup.gs:429`) menggunakan lebar kolom dinamis `Math.min(12, txData[0].length)`. |
| `T7-04` | `src/utils/sheetGenerator.ts` | Menambahkan parameter `firstDataRow = 5` pada `appendWorksheet` sehingga sheet ber-header baris 1 (`DATA PELANGGAN`, `INPUT METER`, `PEMBAYARAN`, `RIWAYAT PEMBAYARAN`) memformat sel numerik mulai baris `2`. Kolom `KASIR_USERNAME` dikosongkan pada template ekspor karena `PaymentTransaction` hanya menyimpan nama tampilan `kasir` (bukan username). |

---

## 2. Hasil Verifikasi Otomatis

| Pemeriksaan | Hasil Aktual |
|---|---|
| `compile_applet` (Vite build) | **PASS** — `Build succeeded - the applet is compiled` |
| `lint_applet` (`tsc --noEmit`) | **PASS** — `0` error |
| `bun run test` (`vitest run` v5.1.2) | **PASS** — **`138/138` tests passed** (`697ms` tes / `3.47s` total) |
| Sintaks `Setup.gs` (Node `vm.Script`) | **PASS** — `SETUP_GS_SYNTAX_OK` |
| Verifikasi bundle & SW (`bun run build -- --outDir /tmp/ams-wave2c-dist`) | **PASS** — `1.99s`, **`HAS_V6: true`**, **`HAS_OFFLINE_HTML: true`**, **`CORE_COUNT: 6`** |

---

## 3. Catatan Batasan & Langkah Berikutnya

- **Pemisah formula `;` (`T4-05`/`T5-02`)** sengaja **tidak** diubah otomatis menjadi `,` agar tidak mematahkan spreadsheet Google Sheets ber-locale Indonesia (`id_ID`); wajib diuji pada staging sebelum mendukung locale US/English.
- Perubahan `Setup.gs` (dan `Code.gs` dari Wave 2B) wajib disalin dan diuji di GAS staging sesuai `audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`.
- **Wave 2 selesai.** Langkah berikutnya sesuai peta jalan adalah **Wave 3** (polling adaptif `T13-01`, peringatan gagal `safeSetLocalStorage` `T13-02`, `useMemo` `T13-03`, `saveData` pada `prefetchViews` `T13-06`, LRU cache foto lebih kecil `T11-06`, pengerasan CSP `T14-07`, serta perbaikan toolchain/CI `T1-01..03`, `T1-06`/`T15-02`/`T15-06`).
