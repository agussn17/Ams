# 10 — AUDIT PENGUJIAN DAN INTEGRASI SISTEM

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Mode Audit:** **STRICT READ-ONLY** (build produksi diarahkan ke direktori sementara `/tmp/ams-audit-dist` lalu dihapus, sehingga workspace tidak berubah).

---

# BAGIAN I — Audit Pengujian (Tahap 15)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **File & Perintah yang Diperiksa:**
  - `src/utils/__tests__/coreLogic.test.ts` (4.118 baris — inventarisasi impor, `24` blok `describe`, `116` kasus uji)
  - `.github/workflows/ci.yml` (1–34 penuh)
  - `package.json` (`scripts` `lint`, `test`, `build`)
  - Eksekusi nyata *read-only*:
    - `bun run lint` (`tsc --noEmit`)
    - `bun run test` (`vitest run`)
    - `bun run build -- --outDir /tmp/ams-audit-dist` + pemeriksaan ukuran chunk & pola CSS Tailwind v4 (`@layer`, `oklch(`, `color-mix(`) + pembersihan direktori sementara

Ditemukan **8 temuan**: `0 KRITIS`, `1 TINGGI`, `3 SEDANG`, `3 RENDAH`, `1 INFORMASI`.

---

## 1. Hasil Eksekusi Pengujian & Build Aktual

| Pemeriksaan | Perintah | Hasil | Durasi | Catatan |
|---|---|---|---|---|
| Type-check TypeScript | `bun run lint` (`tsc --noEmit`) | **LULUS (exit 0)** | ~8s | 0 error TypeScript |
| Unit Test Vitest | `bun run test` (`vitest run` v5.1.2) | **LULUS (exit 0)** | `6.09s` (tests `542ms`) | `1/1` file, **`116/116` tests passed** (`transform 68%`, `import 19%`, `tests 11%`, `worker 2%`) |
| Production Build | `bun run build -- --outDir /tmp/ams-audit-dist` | **LULUS (exit 0)** | `3.88s` | Total aset `3.3M`; **1 peringatan Vite**: `vendor-excel` `927.54 kB` (> 500 kB) |
| Audit CSS Kompatibilitas | `grep -oE '@layer\|oklch\(\|color-mix\('` pada CSS hasil build | **PERINGATAN** | — | **`5 @layer`** (Chrome 99+), **`320 color-mix(`** (Chrome 111+), **`0 oklch(`** — memverifikasi `T12-05` |
| Audit Dependensi (`ci.yml`) | `bun audit --audit-level=high` (Tahap 14: `bun audit`) | **0 high / 1 moderate** | — | `uuid@8.3.2` (`exceljs > uuid`, `T14-02`) tidak memicu kegagalan CI |
| Pengujian GAS / E2E / Perangkat | — | **BELUM TERSEDIA** | — | Tidak ada test runner GAS, E2E, maupun pengujian Android 9/14 otomatis |

---

## 2. Rincian Ukuran Bundle Hasil Build (`vite build`)

| Kategori | File Chunk | Ukuran Raw | Ukuran Gzip |
|---|---|---|---|
| **Initial Load (Core)** | `index-R6RjlkHu.js` | `213.75 kB` | `54.06 kB` |
| **Initial Load (Core)** | `vendor-react-DTnkcItd.js` | `404.37 kB` | `122.80 kB` |
| **Initial Load (Core)** | `vendor-icons-DnXuNEHW.js` | `37.85 kB` | `13.41 kB` |
| **Initial Load (Core)** | `index-AjZu4y2S.css` | `111.77 kB` | `16.43 kB` |
| **Subtotal Initial (tanpa runtime)** | — | **`767.74 kB`** | **`206.70 kB`** |
| **Export (Dynamic)** | `vendor-excel-DCjFH7Xz.js` | **`927.54 kB`** | **`255.90 kB`** |
| **Export (Dynamic)** | `vendor-pdf-NXkVsNRo.js` | `431.60 kB` | `139.51 kB` |
| **Export (Dynamic)** | `html2canvas-BqR1klKu.js` | `199.23 kB` | `46.52 kB` |
| **Export (Dynamic)** | `index.es-DXCbWbJM.js` | `151.38 kB` | `48.82 kB` |
| **Export (Dynamic)** | `purify.es-Dl7kjBkO.js` | `32.55 kB` | `12.89 kB` |
| **GAS Raw (Dynamic)** | `Api.gs` / `Code.gs` / `Setup.gs` / `Migrasi.gs` | `333.54 kB` (`179.94`+`106.75`+`30.26`+`16.59`) | `71.66 kB` |
| **Views & Modals (Lazy)** | 9 views + 5+ modals + util (`InputMeterView` `81.68 kB`, `SettingView` `81.50 kB`, `LaporanView` `59.38 kB`, `DashboardView` `48.11 kB`, `DataPelangganView` `41.20 kB`, `SyncModal` `35.68 kB`, dll.) | — | — |
| **HTML** | `index.html` | `2.05 kB` | `0.76 kB` |
| **Total Direktori `assets/`** | Seluruh chunk | **`3.3 MB`** | — |

---

## 3. Matriks Cakupan `coreLogic.test.ts` (24 `describe`, 116 Test)

**Sudah tercakup baik:**
- `formatters`, `auth`, `periodReports`, URL & Drive photo validation, `bulkParser`
- `offlineSync` (ownership, fail-closed, queue/dead-letter, non-JSON backoff, Web Lock mock, `readQueueAndDeadLetterPhotoRefsSafe`)
- `offlinePhotoStore` (`cleanupOrphanOfflineMeterPhotos` saja)
- Helper murni di `src/App.tsx` (39 fungsi): rollback atomik `saveMeter`/pembayaran/revisi/cancel/bulk (`B1-V02`, `B1-V03`, `R-01`, `R-02`, `R-03`, `M-02`, `L-01`, `V-01..V-04`), TTL sesi PWA 24 jam (`F-01`, `M-01`), feedback admin (`F-04`/`F-10`)
- `LaporanView`: `resolveReportRecordRemainingBalance`

**Belum tercakup pengujian otomatis:**
- Seluruh 4 file backend GAS (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs` — 8.668 baris)
- Seluruh komponen UI React (9 view, 11 modal, `LoginView`, `Header`, `Navigation`, `ErrorBoundary`, `ThemeSwitcher`)
- Alur E2E browser / perangkat mobile Android 9 & 14
- Service Worker (`public/sw.js`) & `public/init.js`
- `photoLoader.ts`, `useResolvedMeterPhoto.ts`, `usePwaInstall.ts`, `sheetGenerator.ts`, `pdfGenerator.ts`, `appsScriptCode.ts`, `ThemeContext.tsx`, dan operasi simpan/baca/hapus IndexedDB di `offlinePhotoStore.ts`

---

## 4. Daftar Temuan Tahap 15

### T15-01 — Verifikasi Empiris CSS Hasil Build Tailwind v4 Mengandung `5 @layer` & `320 color-mix(` (Memperkuat `T12-05`)
1. **ID Temuan:** `T15-01`
2. **Nama Modul:** Build Output & Kompatibilitas Android 9
3. **Lokasi File:** `vite.config.ts`, `package.json`, output `assets/index-AjZu4y2S.css` (build sementara)
4. **Nomor Baris:** `vite.config.ts:15` (`target: ['es2018', 'chrome69']`), `package.json:23, 29` (`tailwindcss ^4.3.3`)
5. **Nama Fungsi:** N/A (pipeline build `@tailwindcss/vite`)
6. **Bukti Kode:** Hasil pemeriksaan aktual pada `assets/index-AjZu4y2S.css` (`111.77 kB` / gzip `16.43 kB`):
   ```text
   === CSS COMPAT ===
       320 color-mix(
         5 @layer
   ```
   *(Tidak ditemukan `oklch(` pada output CSS hasil build.)*
7. **Penjelasan Masalah:** Walaupun JavaScript ditargetkan ke `es2018`/`chrome69`, CSS yang dihasilkan Tailwind CSS v4 memuat **`@layer`** (didukung Chrome 99+) dan **320 ekspresi `color-mix(`** (didukung Chrome 111+).
8. **Penyebab Teknis:** `@tailwindcss/vite` v4 secara bawaan mengeluarkan sintaks CSS modern tanpa fallback warna rgba/statis untuk Chrome 69–110.
9. **Dampak:** Pada perangkat **Android 9 Pie** dengan Chrome/WebView bawaan yang belum diperbarui ke versi 111+, aturan warna/transparansi dan kaskade `@layer` berisiko gagal diterapkan sehingga tampilan UI rusak atau tidak terbaca.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Lakukan uji visual nyata pada Chrome/WebView Android 9 versi bawaan (≤ Chrome 110). Bila benar rusak, pertimbangkan plugin transformasi/polyfill CSS (atau downgrade/konfigurasi kompatibilitas warna statis) untuk target browser lapangan lama, serta cantumkan versi minimum Chrome di dokumentasi operasional.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(output build nyata; perilaku visual nyata di perangkat Android 9: PERLU PENGUJIAN RUNTIME)*.

---

### T15-02 — Tidak Ada Pengujian Otomatis & Validasi Sintaks CI untuk 4 File Backend GAS
1. **ID Temuan:** `T15-02`
2. **Nama Modul:** Pengujian Backend & CI/CD
3. **Lokasi File:** `.github/workflows/ci.yml`, `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`
4. **Nomor Baris:** `.github/workflows/ci.yml:10–34`
5. **Nama Fungsi:** Workflow job `build-and-test`
6. **Bukti Kode:** `ci.yml` hanya menjalankan `bun install`, `bun audit --audit-level=high`, `bun run lint` (`tsc --noEmit`), `bun run test` (`vitest run`), dan `bun run build`. Tidak ada langkah pemeriksaan untuk `*.gs`.
7. **Penjelasan Masalah:** Sebanyak **8.668 baris** logika bisnis kritis backend (autentikasi, RBAC, perhitungan saldo/tagihan, revisi, rollover, backup, migrasi) tidak memiliki unit test otomatis maupun cek sintaks/lint di CI *(memperluas `T1-06`)*.
8. **Penyebab Teknis:** Keterbatasan lingkungan runtime Google Apps Script (bergantung pada global `SpreadsheetApp`, `LockService`, `CacheService`, `DriveApp`, `Utilities`).
9. **Dampak:** Regresi sintaks atau logika bisnis pada backend GAS baru terdeteksi setelah deploy ke staging/produksi.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan minimal cek sintaks JS (`node --check` atau ESLint target ES5/ES6 dengan daftar globals GAS) di CI dan buat smoke-test unit berbasis mock sederhana untuk fungsi murni backend (`normalizeRoleGas_`, `formatPeriodeSheet`, `prosesPembayaran` helper, `amanSel_`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T15-03 — Tidak Ada Pengujian Komponen UI React, Service Worker, maupun E2E
1. **ID Temuan:** `T15-03`
2. **Nama Modul:** Cakupan Pengujian Frontend & PWA
3. **Lokasi File:** `src/utils/__tests__/coreLogic.test.ts`, `public/sw.js`
4. **Nomor Baris:** `src/utils/__tests__/coreLogic.test.ts:1–80`
5. **Nama Fungsi:** N/A (tidak ada suite React Testing Library / Playwright)
6. **Bukti Kode:** Hanya ditemukan tepat **1 file test** di seluruh repositori (`find src -name '*test*' -o -name '*spec*'`). Tidak ada dependensi `@testing-library/react`, `jsdom`/`happy-dom`, maupun `playwright`/`cypress` di `package.json`.
7. **Penjelasan Masalah:** Interaksi pengguna nyata (login, navigasi tab, form input meter & kamera, cicilan/pembayaran, modal revisi/rollover/rekonsiliasi, toast/error modal, serta perilaku offline Service Worker) belum terverifikasi otomatis.
8. **Penyebab Teknis:** Fokus pengujian saat ini diarahkan pada fungsi logika murni (`coreLogic.test.ts`).
9. **Dampak:** Bug seperti penutupan modal prematur (`T8-02`, `T8-05`, `T9-05`), toast sukses palsu (`T9-05`), kegagalan precache SW saat cold-start offline (`T12-01`), dan `SyncModal` tanpa `isValidGasWebAppUrl` (`T14-01`) tidak tertangkap oleh suite test.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan smoke E2E (Playwright) untuk alur kritis Admin, Petugas, dan Pencatat (termasuk skenario offline → online & cold-start PWA) terhadap environment staging.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T15-04 — Modul Utilitas Penting Belum Memiliki Unit Test
1. **ID Temuan:** `T15-04`
2. **Nama Modul:** Cakupan Unit Test Utilitas
3. **Lokasi File:** `src/utils/photoLoader.ts`, `src/utils/sheetGenerator.ts`, `src/utils/pdfGenerator.ts`, `src/utils/appsScriptCode.ts`, `src/utils/offlinePhotoStore.ts`, `src/hooks/useResolvedMeterPhoto.ts`, `src/hooks/usePwaInstall.ts`, `src/context/ThemeContext.tsx`
4. **Nomor Baris:** `src/utils/__tests__/coreLogic.test.ts:1–73` (daftar impor)
5. **Nama Fungsi:** Fungsi simpan/baca IDB, kompresi foto, ekspor Excel/PDF, generator kode `Setup.gs`
6. **Bukti Kode:** Dari `offlinePhotoStore.ts`, hanya `cleanupOrphanOfflineMeterPhotos` yang diimpor di baris `30`. Modul `photoLoader.ts`, `sheetGenerator.ts`, `pdfGenerator.ts`, dan `appsScriptCode.ts` sama sekali tidak diimpor.
7. **Penjelasan Masalah:** Fungsi sanitasi ekspor (`sanitizeExcelCell`, `T14-03`), generator template Excel/PDF, generator `Setup.gs` (`appsScriptCode.ts`, `T7-02`), serta kompresi/cache/resolusi foto meter belum diuji otomatis.
8. **Penyebab Teknis:** Prioritas awal difokuskan pada konsistensi saldo & antrean offline.
9. **Dampak:** Perubahan pada modul ekspor atau media dapat memicu regresi diam-diam (mis. format kolom Excel meleset, formula injection lolos, atau fallback foto gagal).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan unit test terpisah untuk `sheetGenerator.ts` (termasuk pengujian formula injection spasi awal), `appsScriptCode.ts`, dan `photoLoader.ts` (validasi URL, timeout, `authRequired`, ukuran cache).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T15-05 — Peringatan Chunk `vendor-excel` (`927.54 kB`) & Total Build `3.3 MB`
1. **ID Temuan:** `T15-05`
2. **Nama Modul:** Ukuran Bundle Produksi
3. **Lokasi File:** `vite.config.ts`, output `bun run build`
4. **Nomor Baris:** output build `vendor-excel-DCjFH7Xz.js` (`927.54 kB` | gzip `255.90 kB`), `vendor-pdf` (`431.60 kB` | gzip `139.51 kB`), `html2canvas` (`199.23 kB` | gzip `46.52 kB`)
5. **Nama Fungsi:** N/A (manualChunks Vite)
6. **Bukti Kode:**
   ```text
   ../../tmp/ams-audit-dist/assets/vendor-excel-DCjFH7Xz.js  927.54 kB │ gzip: 255.90 kB
   [plugin builtin:vite-reporter] (!) Some chunks are larger than 500 kB after minification.
   ```
7. **Penjelasan Masalah:** Chunk `vendor-excel` melewati batas peringatan 500 kB Vite (karena ukuran inheren pustaka `exceljs`), dan total direktori `assets/` mencapai **3,3 MB**. Namun hal positifnya, `vendor-excel`, `vendor-pdf`, `html2canvas`, dan seluruh `*.gs?raw` **tidak masuk ke bundle initial load** (`767.74 kB` raw / `206.70 kB` gzip).
8. **Penyebab Teknis:** `exceljs` adalah pustaka spreadsheet berfitur lengkap; `jspdf` juga menarik `html2canvas` dan `purify.es`.
9. **Dampak:** Beban unduh saat pertama kali Admin membuka fitur ekspor Excel/PDF cukup besar di jaringan seluler lambat (2G/3G), dan akan menambah ruang cache jika kelak seluruh `/assets/*` di-precache SW (`T12-01` — jangan precache `vendor-excel`/`vendor-pdf` bila tidak diperlukan!).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Pertahankan pemuatan dinamis untuk `vendor-excel`/`vendor-pdf`/`*.gs?raw` dan pastikan saat memperbaiki `T12-01`, SW mem-precache hanya *app shell* & chunk inti (bukan `vendor-excel`/`vendor-pdf`/`html2canvas`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(waktu unduh nyata di jaringan 3G Android 9: PERLU PENGUJIAN RUNTIME)*.

---

### T15-06 — Tidak Ada Pengukuran *Code Coverage* & CI Mengabaikan Kerentanan `moderate`
1. **ID Temuan:** `T15-06`
2. **Nama Modul:** Konfigurasi Kualitas & Pipeline CI
3. **Lokasi File:** `package.json`, `.github/workflows/ci.yml`
4. **Nomor Baris:** `package.json:6–13`, `.github/workflows/ci.yml:24`
5. **Nama Fungsi:** Skrip `test`, langkah `Security audit`
6. **Bukti Kode:** `.github/workflows/ci.yml:24`: `run: bun audit --audit-level=high`. `package.json:12`: `"test": "vitest run"` (tanpa opsi coverage).
7. **Penjelasan Masalah:** Tim tidak memiliki metrik *coverage* baris/cabang untuk mengetahui bagian logika kritis mana yang belum teruji, dan ambang `--audit-level=high` membuat temuan *moderate* seperti `uuid@8.3.2` (`T14-02`) tidak terlihat di status gagal/peringatan CI.
8. **Penyebab Teknis:** Konfigurasi CI minimal untuk menjaga kecepatan & menghindari false block.
9. **Dampak:** Penurunan cakupan tes atau munculnya dependensi *moderate* berisiko tidak terpantau.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Tambahkan skrip `test:coverage` (opsional non-blocking atau ambang minimal) dan pertimbangkan langkah laporan informasional `bun audit` level `moderate` di CI.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T15-07 — File Tes Monolitik Mengimpor 39 Fungsi Langsung dari `src/App.tsx`
1. **ID Temuan:** `T15-07`
2. **Nama Modul:** Arsitektur Pengujian
3. **Lokasi File:** `src/utils/__tests__/coreLogic.test.ts`
4. **Nomor Baris:** `src/utils/__tests__/coreLogic.test.ts:32–73`
5. **Nama Fungsi:** 39 helper yang diekspor dari `src/App.tsx` & 1 dari `LaporanView.tsx`
6. **Bukti Kode:** Output `vitest run`: `Duration 6.09s (transform 68%, import 19%, tests 11%, worker 2%)` — eksekusi 116 tes hanya `542ms`.
7. **Penjelasan Masalah:** Sebagian besar waktu jalan tes (`~87%`) habis untuk mentransformasi & mengimpor `src/App.tsx` (6.294 baris) dan `LaporanView.tsx`. Selain itu, 1 file test berisikan 4.118 baris sehingga navigasi dan pemeliharaan mulai berat.
8. **Penyebab Teknis:** Helper murni rollback/saldo/sesi masih diletakkan di dalam `src/App.tsx` (`T1-04`).
9. **Dampak:** Memperlambat siklus umpan balik pengembang dan meningkatkan risiko konflik merge.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Saat merapikan `src/App.tsx`, pindahkan helper murni ke modul domain (`src/utils/balanceHelpers.ts`, `src/utils/sessionHelpers.ts`) dan pecah suite test per modul.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T15-08 — Hasil Verifikasi Otomatis Positif (`lint`, `test`, `build` Lulus 100%)
1. **ID Temuan:** `T15-08`
2. **Nama Modul:** Kualitas Pengujian & Build
3. **Lokasi File:** Seluruh repo TypeScript/Vite
4. **Nomor Baris:** N/A
5. **Nama Fungsi:** `bun run lint`, `bun run test`, `bun run build`
6. **Bukti Kode:** `tsc --noEmit` exit `0`; `vitest run` **`116 passed (116)`** dalam `542ms`; `vite build` sukses dalam `3.88s`.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan fondasi proyek. Kualitas test untuk logika saldo, rollback atomik, antrean offline, dan TTL sesi PWA tergolong sangat mendalam.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Mengurangi risiko regresi pada logika keuangan inti dan mekanisme antrean offline sisi klien.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan 100% kelulusan suite ini sebagai syarat wajib setiap perubahan kode.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(pengujian integrasi nyata lintas backend & perangkat: dijadwalkan di Tahap 16 & checklist uji runtime Tahap 17)*.

---

---

# BAGIAN II — Audit Integrasi Seluruh Sistem (Tahap 16)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Sumber Verifikasi Silang:**
  - Seluruh daftar `action` di `src/` dibandingkan langsung dengan `doPost` di `Api.gs:88–450`
  - Kontrak `API_VERSION` (`Api.gs:20`) vs `REQUIRED_API_VERSION` (`src/utils/offlineSync.ts:9`)
  - Kontrak flag respons (`authRequired`, `periodeMismatch`, `retryable`, `alreadyProcessed`, `konfirmasiLonjakan`, `konfirmasiSelisihBesar`, `allowClosedPeriod`) lintas `App.tsx`, `offlineSync.ts`, `Api.gs`, dan `Code.gs`
  - Konsolidasi temuan lintas lapisan dari Tahap 1–15

Ditemukan **7 temuan integrasi**: `0 KRITIS`, `1 TINGGI`, `3 SEDANG`, `2 RENDAH`, `1 INFORMASI`.

---

## 1. Matriks Keselarasan Kontrak API (Frontend ↔ Backend GAS)

| Kontrak | Sisi Frontend | Sisi Backend (`Api.gs`) | Status |
|---|---|---|---|
| **Daftar 31 Action POST** | `login`, `logout`, `getVersion`, `getPhoto`, `getAuditLogs`, `getAllData`, `getUsers`, `getArchivedReports`, `changeOwnPassword`, `addUser`, `updateUser`, `deleteUser`, `forceLogoutUser`, `addCustomer`, `deleteCustomer`, `updateCustomer`, `saveMeter`, `processPayment`, `revisePayment`, `reviseMeter`, `resetMeter`, `cancelPayment`, `reconcileCash`, `updateSettings`, `rolloverPeriod`, `syncAllData`, `resetAllData`, `submitRevisionRequest`, `approveRevisionRequest`, `rejectRevisionRequest` (+ `ping` GET) | Seluruhnya tertangani persis di `Api.gs:36, 88–450` | **SELARAS (31/31)** |
| **Route Backend Tidak Dipakai UI** | Tidak dipanggil di `src/` | `getTransactions` (`Api.gs:198`), alias `syncDatabase` (`Api.gs:416`) | *Dead API surface* ringan (`T16-03`) |
| **Versi API (`API_VERSION`)** | `REQUIRED_API_VERSION = 2` (`offlineSync.ts:9`, `App.tsx:2100–2106`) | `API_VERSION = 2` (`Api.gs:20, 37, 149, 4514`) | **SELARAS** |
| **Flag `authRequired`** | Ditangani di `App.tsx` & `offlineSync.ts` | Dikembalikan `requireAuth` (`Api.gs`) | **SEBAGIAN** (`photoLoader.ts` belum dispatch `auth-expired`, `T16-03`) |
| **Flag `periodeMismatch`** | Ditangani saat `saveMeter`/`processPayment` | `cekPeriodeSesuaiServer` (`Api.gs:530–550`), `prosesPembayaran` (`Code.gs:1141–1149`) | **SELARAS** |
| **Flag `konfirmasiLonjakan`** | Dikirim dari `App.tsx:2574, 4262, 4697` | Diterima `Api.gs:284, 336` | **SELARAS** |
| **Flag `allowClosedPeriod`** | Dikirim dari `App.tsx:5052, 5273` | `Api.gs:353` & `approveRevisionRequest` (`T3-03`: selalu `true` karena prefix Admin) | **PERLU PERBAIKAN** (`T16-05`) |
| **Flag `konfirmasiSelisihBesar`** | Diset otomatis di `App.tsx:5682` | `Api.gs:367` | **PERLU PERBAIKAN** (`T16-02`) |

---

## 2. Peta Risiko Integrasi Ujung-ke-Ujung (8 Alur Utama)

| Alur Bisnis | Rantai Lapisan | Titik Risiko Integrasi Utama | Rujukan |
|---|---|---|---|
| **1. Autentikasi & Sesi** | `LoginView` → `App.tsx` → `Api.gs` → `USERS` | Tanpa timeout login; multi-tab ganti akun tak sinkron; race indeks sesi; role default *fail-open* ke `petugas`. | `T2-01..T2-06` |
| **2. Catat Meter & Foto** | `InputMeterView` → `offlinePhotoStore` → `offlineSync` → `Api.gs` → `Code.gs` → Drive & `INPUT METER` | `saveMeter` tanpa `actionId`; double-probe URL Drive `PRIVATE`; cleanup foto yatim tak jalan di `failed`/`QUEUE_FULL`; hapus Drive sebelum sel dikosongkan. | `T4-02`, `T10-06`, `T11-02..04` |
| **3. Bayar, Revisi & Batal** | `Pembayaran`/`Riwayat`/`PaymentRevisionModal` → `offlineSync` → `Api.gs` → `Code.gs` → `RIWAYAT` + `PEMBAYARAN` + `DATA PELANGGAN` | Dual-write `PEMBAYARAN` vs `RIWAYAT` beda kolom; *partial write* di revisi/batal bayar; modal tutup prematur; `Number("") === 0`. | `T3-03`, `T4-01`, `T7-01`, `T8-03`, `T8-05`, `T9-05` |
| **4. Rekonsiliasi Kas** | `CashReconciliationModal` → `App.tsx` → `Api.gs` → `Code.gs` → `RIWAYAT` | Seluruh lapisan menjumlah `Tunai + Transfer` vs label `"uang fisik"`; `konfirmasiSelisihBesar` otomatis; modal tutup sebelum cek hasil. | `T4-03`, `T8-01`, `T8-02`, `T16-02` |
| **5. Tutup Periode (Rollover)** | `PeriodeRolloverModal` → `App.tsx` → `Api.gs` → `Code.gs` → `ARSIP *` + `SETTING!B3` | Tanpa `allowQueue: false` (risiko eksekusi latar); `catch` kosong pemulihan formula; formula `;` hardcoded; reset tanpa `LockService`. | `T4-04`, `T4-05`, `T5-01`, `T10-02` |
| **6. Sinkronisasi & Polling** | `SyncModal` → `App.tsx` → `offlineSync` → `Api.gs` | Tanpa timeout & cek `res.ok`; polling 8s tak flush antrean; URL tak tervalidasi ketat; `replace-master` `clearContent()` terlalu awal; dead-letter dihapus tanpa konfirmasi. | `T3-02`, `T9-01`, `T10-01`, `T10-03`, `T10-04`, `T13-01`, `T14-01` |
| **7. Ekspor, Template & Backup** | `Laporan`/`AppsScriptHub`/`AuditLog` → `sheetGenerator`/`pdfGenerator`/`appsScriptCode` → Drive | `appsScriptCode` buang `DIBATALKAN`/`PENYESUAIAN` & `I:L`; regex formula spasi awal; `handleImportJson` kurang validasi; backup sertakan `webAppUrl`. | `T7-02`, `T7-04`, `T14-02..04`, `T14-08` |
| **8. PWA & Android 9** | `sw.js` + `init.js` + `_headers` + Tailwind v4 CSS | SW tak precache `/assets/*` & hapus cache lama; CSS hasil build mengandung `5 @layer` & `320 color-mix(` vs target JS `chrome69`. | `T12-01..02`, `T12-05`, `T15-01` |

---

## 3. Daftar Temuan Tahap 16

### T16-01 — Rantai Risiko Integrasi Offline → Sinkronisasi → Rollover → Cold-Start PWA
1. **ID Temuan:** `T16-01`
2. **Nama Modul:** Integrasi Lintas Lapisan (Offline / Sinkronisasi / Rollover / PWA)
3. **Lokasi File:** `src/utils/offlineSync.ts`, `src/App.tsx`, `public/sw.js`
4. **Nomor Baris:** `offlineSync.ts:604–609, 739–745` (`T10-01`), `src/App.tsx:2684–2688` (`T10-03`), `src/App.tsx:5759–5769` (`T10-02`), `public/sw.js:5–13, 45–55` (`T12-01`)
5. **Nama Fungsi:** `sendOrQueueActionWithResult`, `flushOfflineActions`, `runVersionCheck`, `handleConfirmRollover`, SW `install`/`activate`
6. **Bukti Kode:** Penggabungan 4 celah yang telah terbukti langsung dari kode (masing-masing didokumentasikan rinci di `T10-01`, `T10-02`, `T10-03`, dan `T12-01`).
7. **Penjelasan Masalah:** Secara terpisah tiap temuan tampak terbatas, tetapi secara sistemik membentuk rantai kegagalan saat kondisi lapangan buruk (sinyal putus-nyambung di Android 9):
   - Jaringan menggantung mengunci Web Lock `'air-offline-flush'` (`T10-01`).
   - HTTP 5xx HTML mengarantina aksi valid ke `DEAD_KEY` (`T10-01`).
   - Tab yang kembali online tidak otomatis memicu flush lewat `runVersionCheck` (`T10-03`).
   - `rolloverPeriod` yang putus di tengah request dapat masuk antrean dan dieksekusi otomatis kemudian (`T10-02`).
   - Deploy baru + cold-start offline gagal membuka *app shell* / chunk lazy (`T12-01`).
8. **Penyebab Teknis:** Kebijakan retry, timeout, precache, dan *non-queueable action* dirancang terpisah antar modul tanpa kontrak end-to-end terpadu.
9. **Dampak:** Risiko gangguan operasional tertinggi di lapangan (tutup periode tak terduga, antrean macet/hilang, dan layar blank saat offline).
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Selesaikan keempat celah tersebut sebagai **satu paket prioritas rilis (Wave 1)** sebelum uji lapangan menyeluruh di Android 9/14.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(skenario putus sinyal nyata: PERLU PENGUJIAN RUNTIME)*.

---

### T16-02 — Ketidaksesuaian Semantik Lintas Lapisan pada Rekonsiliasi Kas
1. **ID Temuan:** `T16-02`
2. **Nama Modul:** Integrasi Rekonsiliasi Kas (UI ↔ App ↔ Backend ↔ Sheet Dialog)
3. **Lokasi File:** `src/components/modals/CashReconciliationModal.tsx`, `src/App.tsx`, `Code.gs`
4. **Nomor Baris:** `CashReconciliationModal.tsx:39–42`, `src/App.tsx:5620–5623, 5682`, `Code.gs` (`rekonsiliasiKas`, `dialogRekonsiliasiKas` — lihat `T4-03`, `T8-01`, `T8-02`)
5. **Nama Fungsi:** `CashReconciliationModal`, `handleReconcileCash`, `rekonsiliasiKas`, `dialogRekonsiliasiKas`
6. **Bukti Kode:** Seluruh 4 titik menjumlahkan seluruh metode (`Tunai` + `Transfer`), sementara prompt/label menyebut `"uang tunai fisik"`, dan `App.tsx:5682` menyetel `konfirmasiSelisihBesar` otomatis.
7. **Penjelasan Masalah:** Tidak ada pemisahan definisi antara kas tunai fisik dan total kas masuk (tunai + transfer) dari frontend hingga backend dan dialog spreadsheet.
8. **Penyebab Teknis:** Definisi domain keuangan rekonsiliasi belum dibakukan di satu kontrak spesifikasi.
9. **Dampak:** Risiko selisih semu dan penyesuaian saldo kas yang tidak akurat saat terdapat transaksi `Transfer`.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Sepakati satu definisi bisnis (hanya `Tunai` atau total `Tunai + Transfer` dengan label jelas), perbaiki serempak di modal, `App.tsx`, `rekonsiliasiKas`, dan `dialogRekonsiliasiKas`, serta wajibkan konfirmasi eksplisit pengguna untuk selisih besar.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T16-03 — Inkonsistensi Penanganan Kontrak Error/Auth di Jalur Sekunder & Dead Route Backend
1. **ID Temuan:** `T16-03`
2. **Nama Modul:** Kontrak Komunikasi Frontend ↔ Backend
3. **Lokasi File:** `src/utils/photoLoader.ts`, `src/components/LoginView.tsx`, `src/components/modals/SyncModal.tsx`, `Api.gs`
4. **Nomor Baris:** `photoLoader.ts:164–173` (`T11-02`), `LoginView.tsx:147` (`T2-05`), `SyncModal.tsx:189, 395` (`T9-01`), `Api.gs:198, 416`
5. **Nama Fungsi:** `fetchPrivateMeterPhoto`, `handleSubmit`, `handlePullFromSheets`, `doPost`
6. **Bukti Kode:**
   - `photoLoader.ts` belum memeriksa `res.ok`, timeout, dan belum men-dispatch `'auth-expired'`.
   - `Api.gs:198` (`getTransactions`) dan alias `Api.gs:416` (`syncDatabase`) tidak dipanggil oleh kode `src/`.
7. **Penjelasan Masalah:** Hanya `App.tsx` dan sebagian `offlineSync.ts` yang mengikuti kontrak penanganan error/sesi penuh. Sementara dua endpoint/alias backend (`getTransactions`, `syncDatabase`) tidak lagi dipakai oleh frontend.
8. **Penyebab Teknis:** Evolusi bertahap klien web dan backend tanpa lapisan HTTP client bersama.
9. **Dampak:** Perilaku UX tidak konsisten saat sesi habis/timeout (terutama saat memuat foto atau pull manual) dan sedikit memperluas permukaan API yang harus dipelihara.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Buat satu helper `gasPostJson()` bersama (dengan `isValidGasWebAppUrl`, `AbortController`, cek `res.ok`, dan dispatch `auth-expired` terpadu), serta dokumentasikan/pensiunkan alias `syncDatabase` dan `getTransactions` bila memang tidak digunakan klien lain.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T16-04 — Divergensi Kontrak Skema Ekspor Excel, Generator `Setup.gs`, dan Dual-Write Transaksi
1. **ID Temuan:** `T16-04`
2. **Nama Modul:** Integrasi Data Ekspor & Skema Google Sheets
3. **Lokasi File:** `src/utils/appsScriptCode.ts`, `src/utils/sheetGenerator.ts`, `Code.gs`, `Api.gs`
4. **Nomor Baris:** merujuk `T7-01`, `T7-02`, `T7-04`
5. **Nama Fungsi:** `generateSetupScript`, `downloadGoogleSheetsTemplate`, `prosesPembayaran`, `ambilSemuaData`
6. **Bukti Kode:**
   - `appsScriptCode.ts` membuang `DIBATALKAN`/`PENYESUAIAN` dan hanya menulis kolom `A:H`.
   - `sheetGenerator.ts` mengisi kolom `L` (`KASIR_USERNAME`) dengan nama tampilan.
   - `Code.gs` menulis ke `PEMBAYARAN` + `RIWAYAT PEMBAYARAN` (urutan kolom berbeda), sedangkan `Api.gs` hanya membaca `RIWAYAT`.
7. **Penjelasan Masalah:** Jalur ekspor/bootstrap ulang tidak bersifat *round-trip lossless* terhadap skema produksi aktual di Google Sheets.
8. **Penyebab Teknis:** Skema `RIWAYAT PEMBAYARAN` diperluas ke 12 kolom (`I:L`) tanpa menyelaraskan seluruh generator & template lama.
9. **Dampak:** Kehilangan metadata penting (`CLIENT_TS`, `KASIR_USERNAME`, transaksi batal/penyesuaian) bila template Excel atau generator `Setup.gs` dipakai untuk migrasi/pemulihan.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Jadikan `RIWAYAT PEMBAYARAN` sebagai satu *source of truth* terdokumentasi dan selaraskan kolom `A:L` di `appsScriptCode.ts` serta `sheetGenerator.ts`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T16-05 — Ketidaksinkronan Aturan Validasi Antara Frontend & Backend (`URL`, `Formula`, `allowClosedPeriod`)
1. **ID Temuan:** `T16-05`
2. **Nama Modul:** Konsistensi Guard Validasi Lintas Lapisan
3. **Lokasi File:** `src/App.tsx`, `src/utils/sheetGenerator.ts`, `src/components/views/AuditLogView.tsx`, `Api.gs`
4. **Nomor Baris:** `T14-01`, `T14-03`, `T3-03`, `Api.gs:556`, `Code.gs:171`
5. **Nama Fungsi:** `isValidGasWebAppUrl` vs `/^https?:\/\//i`, `sanitizeExcelCell`/`sanitizeCsvCell` vs `safeCell_`, `approveRevisionRequestApi_`
6. **Bukti Kode:** Aturan yang sama ditulis ulang di beberapa file dengan ketegasan berbeda.
7. **Penjelasan Masalah:** Perbedaan kecil antar regex/guard menghasilkan celah defensif ketika alur pindah dari frontend ke backend atau ke file ekspor.
8. **Penyebab Teknis:** Tidak adanya konstanta/spesifikasi validasi terpusat.
9. **Dampak:** Validasi lebih lemah di jalur tertentu (`SyncModal.handleSaveUrl`, impor JSON, ekspor Excel/CSV, persetujuan revisi periode tertutup).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Seragamkan helper validasi URL, regex sanitasi formula (`/^[ \t\r\n]*[=+\-@]/`), dan kebijakan `allowClosedPeriod` eksplisit dari UI Admin ke backend.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T16-06 — Ketidaksinkronan Target Build (`tsconfig` vs `vite` vs Tailwind v4 CSS) & Ketiadaan Contract Test CI
1. **ID Temuan:** `T16-06`
2. **Nama Modul:** Pipeline Build & Kompatibilitas Platform
3. **Lokasi File:** `tsconfig.json`, `vite.config.ts`, `package.json`, `.github/workflows/ci.yml`
4. **Nomor Baris:** `tsconfig.json:3,9` (`T1-02`), `vite.config.ts:15`, `T15-01`, `T15-02`
5. **Nama Fungsi:** Konfigurasi build & workflow CI
6. **Bukti Kode:** Target JS `es2018`/`chrome69`, target TS `ES2022`, CSS Tailwind v4 berisi `5 @layer` + `320 color-mix(` (Chrome 99–111+), dan CI tanpa tes backend GAS/E2E.
7. **Penjelasan Masalah:** Ekspektasi kompatibilitas browser Android 9 tidak dijaga secara sinkron oleh seluruh toolchain (TS, Vite JS, Tailwind CSS, dan CI).
8. **Penyebab Teknis:** Peningkatan versi pustaka (`tailwindcss v4`, `vite v8`, `typescript v7`) berjalan lebih cepat daripada penyesuaian target perangkat lama.
9. **Dampak:** Potensi perbedaan perilaku runtime antara Chrome Desktop modern dan Chrome bawaan Android 9.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Selaraskan matriks browser minimum resmi dan tambahkan pengecekan CSS/GAS dasar ke CI.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T16-07 — Kontrak Integrasi Inti Terbukti Selaras (31/31 Action & `API_VERSION = 2`)
1. **ID Temuan:** `T16-07`
2. **Nama Modul:** Integrasi Frontend ↔ Backend
3. **Lokasi File:** `src/`, `Api.gs`, `src/utils/offlineSync.ts`
4. **Nomor Baris:** `Api.gs:20, 36–450`, `offlineSync.ts:9`
5. **Nama Fungsi:** `doGet`, `doPost`, `isApiVersionCompatible`
6. **Bukti Kode:** 31/31 nama `action` frontend cocok persis dengan `Api.gs`; `API_VERSION = 2 === REQUIRED_API_VERSION = 2`; `dataVersion`, `periodeMismatch`, `konfirmasiLonjakan`, dan identitas petugas berbasis sesi berjalan konsisten.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan arsitektur integrasi.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Tidak ditemukan broken endpoint atau mismatch versi API di antara frontend dan backend saat ini.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan keselarasan ini dengan *contract test* otomatis saat menambahkan action baru di masa mendatang.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## 4. Transisi ke Tahap Final

- **Tahap Selesai:** Tahap 15 (`audit/10-PENGUJIAN.md` Bagian I) dan **Tahap 16 (`audit/10-PENGUJIAN.md` Bagian II)**
- **Tahap Berikutnya:** **Tahap 17 — Penyusunan Laporan Final** (`audit/11-LAPORAN-FINAL.md`).

