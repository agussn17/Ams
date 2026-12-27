# 32 — AUDIT ULANG PASCA IMPLEMENTASI SELURUH WAVE (WAVE 1, 2A, 2B, 2C & 3)

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Tanggal Audit Ulang:** 26 Desember 2026
- **Mode:** **STRICT READ-ONLY** — tidak ada kode aplikasi, konfigurasi, tes, maupun dokumen `/audit/00`–`/audit/31` yang diubah. Seluruh metrik, nomor baris, dan status di bawah berasal dari pemeriksaan langsung pada kode aktual saat sesi ini.
- **Acuan Pembanding:** `audit/11-LAPORAN-FINAL.md`, `audit/24-AUDIT-ULANG-FINAL-WAVE-1.md`, `audit/26-AUDIT-ULANG-MENYELURUH-V2.md`, `audit/27-TINJAUAN-DAN-RENCANA-WAVE-2-3.md`, serta log implementasi `audit/28`–`audit/31`.

---

## 1. Ringkasan Eksekutif

Seluruh perubahan dari **Wave 1, Wave 2A, Wave 2B, Wave 2C, dan Wave 3** telah diverifikasi langsung pada kode sumber, konfigurasi CI, bundle produksi, dan rangkaian pengujian otomatis:

- **Status Build & Pengujian Otomatis:** **HIJAU (PASS)** — `tsc --noEmit` (`0` error), `vite build` (`1910` modul, `2.75s`), **`139/139` unit test lulus** (`vitest run` v5.1.2, `445ms` tes / `1.94s` total), `bun audit --audit-level=high` (`0` high/critical), dan sintaks seluruh file `*.gs` lulus `vm.Script`.
- **Status Temuan Kritis/Tinggi:** Seluruh item **Wave 1** yang menjadi cakupan `audit/24` tetap terjaga; item **Wave 2A/2B/2C & Wave 3** yang tercantum di `audit/28`–`audit/31` **terbukti ada di kode aktual**.
- **Catatan Penting Jujur (Temuan Nyata yang Belum Tuntas Penuh):**
  1. **`T10-06` hanya selesai di sisi klien:** `src/App.tsx:4648` mengirim `actionId: saveActionId`, tetapi `Api.gs:268–285` (`action === "saveMeter"`) **belum meneruskan `data.actionId`** ke `catatMeterPelanggan(...)` sehingga dedup idempotensi server untuk `saveMeter` belum aktif.
  2. **Perubahan CSS meningkat tipis akibat UI baru:** bundle CSS `index-B8ghG4RS.css` (`113.604` byte) memuat **`5` `@layer`** dan **`328` `color-mix(`** (naik dari `320` sebelumnya) — tetap wajib diuji visual di Android 9 / Chrome 69 (`T12-05`/`T15-01`).
  3. **1 kerentanan transitif `moderate`** tetap ada: `uuid@8.3.2` via `exceljs` (`GHSA-w5hq-g745-h8pq`).
  4. **Belum ada verifikasi runtime produksi/staging dari workspace ini:** `Code.gs` & `Setup.gs` terbaru belum dideploy ke GAS staging, header `public/_headers` belum diuji live di `https://banyu-ams.pages.dev/`, belum ada uji fisik Android 9/14, dan belum dilakukan Git commit/push/Cloudflare deploy.

---

## 2. Metrik Verifikasi Aktual (Diukur Langsung 26 Des 2026)

| Pemeriksaan | Hasil Aktual |
|---|---|
| `bun run lint` (`tsc --noEmit`) | **PASS** (`0` error) |
| `bun run test` (`vitest run` v5.1.2) | **PASS** — **`139/139` tests passed** (`1` file, `445ms` tes / `1.94s` total) |
| `bun audit --audit-level=high` | **PASS** — `No vulnerabilities found (checked 214 packages, 1 below --audit-level=high)` |
| `bun audit --audit-level=moderate` | **INFO (1 moderate)** — `uuid@8.3.2` (`exceljs > uuid`, `GHSA-w5hq-g745-h8pq`) |
| `vm.Script` sintaks `*.gs` | **PASS** — `Api.gs` (`5136` baris), `Code.gs` (`3254` baris), `Migrasi.gs` (`410` baris), `Setup.gs` (`792` baris) |
| `bun run build -- --outDir /tmp/ams-reaudit-dist` | **PASS** (`2.75s`, `1910` modul; folder sementara langsung dihapus) |
| Ukuran chunk terbesar (non-precache) | `vendor-excel`: `927.54 kB` (gzip `255.90 kB`), `vendor-pdf`: `429.78 kB` (gzip `138.62 kB`), `vendor-react`: `404.37 kB` (gzip `122.80 kB`), `index`: `229.99 kB` (gzip `57.88 kB`) |
| Service Worker & Offline Fallback | **`HAS_V6: true`** (`air-pages-v6` / `air-assets-v6`), **`HAS_OFFLINE_HTML_IN_SW: true`**, **`OFFLINE_HTML_EXISTS: true`** (`public/offline.html`, `65` baris, tanpa `<script>`) |
| `CORE_SHELL_ASSETS` (hasil injeksi Vite) | **6 aset inti:** `index-B8ghG4RS.css`, `index-DntHFvzB.js`, `rolldown-runtime-C_36Fl_j.js`, `vendor-icons-DnXuNEHW.js`, `vendor-react-DTnkcItd.js`, `vite-preload-BIL1PvWf.js` |
| Analisis CSS modern (`index-B8ghG4RS.css`) | `113.604` byte — **`5` `@layer`**, **`328` `color-mix(`** |
| Ukuran file monolitik utama | `src/App.tsx`: **`6.884` baris**; `src/utils/__tests__/coreLogic.test.ts`: **`4.847` baris** |

---

## 3. Matriks Audit Kode Aktual — Wave 2 & Wave 3

### 3.1 Wave 2A (Keamanan Ekspor, Offline, Media & Multi-Tab)

| ID | Status Aktual | Bukti Kode Langsung |
|---|---|---|
| `T14-03` | **TERVERIFIKASI DITUTUP** | Helper bersama `sanitizeSpreadsheetFormulaValue` di `src/utils/formatters.ts:515`, dipakai oleh `AuditLogView.tsx:18,119`, `sheetGenerator.ts:3,10`, dan `appsScriptCode.ts:2,30`. |
| `T11-05` | **TERVERIFIKASI DITUTUP** | `src/utils/offlinePhotoStore.ts`: `db.close()` dipanggil pada `req.onerror` (`:64`), `tx.oncomplete` (`:69`), `tx.onerror` (`:72–74`), `tx.onabort` (`:77`), serta lengkap di `getOfflineMeterPhoto` (`:103–120`). |
| `T11-01` | **TERVERIFIKASI DITUTUP** | Event `offline-photo-warning` dikirim di `src/utils/offlineSync.ts:213` dan didengarkan di `src/App.tsx:2797`. |
| `T10-05` | **TERVERIFIKASI DITUTUP** | `OFFLINE_STORAGE_LOCK_NAME = 'air-offline-storage'` (`src/utils/offlineSync.ts:528`) terpisah dari `'air-offline-flush'` (`:809`) dan membungkus read-modify-write di `withOfflineStorageLock` (`:530,616`). |
| `T10-04` | **TERVERIFIKASI DITUTUP** | `getDeadLettersForCurrentUser()` (`offlineSync.ts:1093`) & `formatDeadLetterSummary` (`:1101`) dipakai di `src/App.tsx:6737–6749` lewat `requestConfirm` sebelum `clearOfflineDeadLetters()`. |
| `T10-06` | **SEBAGIAN (KLIEN SAJA)** | `src/App.tsx:4643–4655` mengirim `actionId: saveActionId` pada `action: 'saveMeter'`. Namun `Api.gs:268–285` **belum** meneruskan `data.actionId` ke `catatMeterPelanggan(...)` (dedup server `saveMeter` belum aktif). |
| `T11-04` | **TERVERIFIKASI DITUTUP** | `pendingOrphanPhotoCleanupsRef` (`src/App.tsx:2045`) dikelola bersama mekanisme cleanup (`:2649`, `:3031`). |
| `T2-04` | **TERVERIFIKASI DITUTUP** | `handleStorageSync` di `src/App.tsx:3822–3865` menangani `event.key === STORAGE_KEY_CURRENT_USER` ketika `event.newValue !== null`, termasuk kedaluwarsa, sinkronisasi token untuk user yang sama, dan reset state saat ganti akun. |
| `T9-03` | **TERVERIFIKASI DITUTUP** | Seluruh 5 titik `await import()` (`LaporanView.tsx:245,271,310`, `ReportPrintModal.tsx:54`, `src/App.tsx:6251`) terbungkus `try/catch` dengan pesan error ramah pengguna. |
| `T14-04` | **TERVERIFIKASI DITUTUP** | Guard `MAX_IMPORT_JSON_CHARS` dan validasi impor terpasang pada `handleImportJson` (`src/App.tsx`). |

### 3.2 Wave 2B (Rekonsiliasi Kas & Validasi Input)

| ID | Status Aktual | Bukti Kode Langsung |
|---|---|---|
| `T4-03` / `T8-01` / `T16-02` | **TERVERIFIKASI DITUTUP** *(sesuai keputusan produk `Tunai + Transfer`)* | `summarizeCashBreakdown` (`CashReconciliationModal.tsx:37,107`) menjumlah `Tunai + Transfer + Penyesuaian` dengan rincian metode; mewajibkan `konfirmasiSelisihBesar: boolean` (`:91`); prompt `dialogRekonsiliasiKas` (`Code.gs:2895`) telah diselaraskan menjadi `Total kas aktual (Tunai + Transfer)`. |
| `T8-02` | **TERVERIFIKASI DITUTUP** | Modal menunggu hasil async `onReconcileCash` dan `handleReconcileCash` mengembalikan `{ ok, status?, message? }` (`src/App.tsx:6141–6145`). |
| `T8-03` | **TERVERIFIKASI DITUTUP** | `parseCashReconciliationInput` (`CashReconciliationModal.tsx:67,154`) terverifikasi oleh unit test (`coreLogic.test.ts:4795–4803`); `Code.gs:2898` memvalidasi `/^\d+$/`. |

### 3.3 Wave 2C (PWA, Formula Sheets & Generator)

| ID | Status Aktual | Bukti Kode Langsung |
|---|---|---|
| `T12-04` | **TERVERIFIKASI DITUTUP** | `public/offline.html` (`65` baris, tanpa `<script>`), `public/sw.js:1–2` (`air-pages-v6` / `air-assets-v6`), `CRITICAL_PRECACHE_ASSETS = ['/init.js', '/offline.html']` (`:5`), dan fallback `/offline.html` (`:126`). |
| `T12-02` | **TERVERIFIKASI DITUTUP** | `src/main.tsx:19` mengirim event `ams-sw-update-available`; `src/App.tsx:2057–2058` mendengarkan event; `public/sw.js:50` mendukung `SKIP_WAITING`. |
| `T12-07` | **TERVERIFIKASI DITUTUP** | `src/main.tsx:6–7` memanggil `navigator.storage.persist()` secara feature-detected dan non-blocking. |
| `T5-08` | **TERVERIFIKASI DITUTUP** | `Setup.gs:317,500,550` dan `Code.gs:2964,2977` seluruhnya memakai `.setFormulas(...)`. |
| `T5-03` | **TERVERIFIKASI DITUTUP** | `Setup.gs:573` membungkus nominal `'RIWAYAT PEMBAYARAN'!$E$2:$E` dengan `IFERROR(VALUE(...);0)` di dalam `SUMPRODUCT`. |
| `T7-02` | **TERVERIFIKASI DITUTUP** | `src/utils/appsScriptCode.ts:29–30,170` memakai `escapeSafeGsCell` dan menulis `12` kolom `A:L` (`KASIR_USERNAME` dikosongkan); `Setup.gs:429` memakai lebar dinamis `Math.min(12, txData[0].length)`. |
| `T7-04` | **TERVERIFIKASI DITUTUP** | `src/utils/sheetGenerator.ts:23,35` menerima parameter `firstDataRow = 5` untuk guard baris format numerik per sheet. |

### 3.4 Wave 3 (Performa, Memori, CSP, Toolchain & CI)

| ID | Status Aktual | Bukti Kode Langsung |
|---|---|---|
| `T13-01` | **TERVERIFIKASI DITUTUP** | `BASE_POLL_MS = 20_000` di `src/App.tsx:2810` (backoff hingga `MAX_BACKOFF_MS`). |
| `T13-02` | **TERVERIFIKASI DITUTUP** | `notifyStorageQuotaFailure` (`src/App.tsx:2203`) aktif untuk kegagalan simpan `users`, `settings`, `customers`, `transactions`, `revisionRequests`, `syncConfig`, `periodReports`, dan `checkpoint` (`:3671–3757`). |
| `T13-03` | **TERVERIFIKASI DITUTUP** | `overdueCustomers` (`DashboardView.tsx:184`) dan `periodKasById` (`LaporanView.tsx:114,522`) telah memakai `useMemo`. |
| `T13-06` | **TERVERIFIKASI DITUTUP** | `src/App.tsx:3572–3574` memeriksa `conn?.saveData` dan `effectiveType` (`'2g'`/`'slow-2g'`). |
| `T11-06` / `T13-04` | **TERVERIFIKASI DITUTUP** | `MAX_CACHE_ENTRIES = 24` (`src/utils/photoLoader.ts:7,222`) dengan eviksi LRU yang diuji oleh unit test (`139/139` pass). |
| `T14-07` | **TERVERIFIKASI DITUTUP** *(lokal; belum diverifikasi live)* | `public/_headers:7–8` menambahkan `Cross-Origin-Opener-Policy: same-origin`, `object-src 'none'`, dan `upgrade-insecure-requests`. |
| `T14-08` | **TERVERIFIKASI DITUTUP** | `SettingView.tsx:159,1545,1555` (`includeSyncUrlInExport` default `false`) dan `src/App.tsx:6274–6287` mengosongkan `webAppUrl` saat ekspor biasa (cadangan otomatis sebelum reset tetap menyertakan URL). |
| `T1-01` | **TERVERIFIKASI DITUTUP** | `bun.lock:6` dan `package.json:2` sama-sama `"name": "air-management-system"`. |
| `T1-03` | **TERVERIFIKASI DITUTUP** | `autoprefixer` sudah tidak ada di `package.json` maupun `bun.lock`. |
| `T1-06` / `T15-02` / `T15-06` | **TERVERIFIKASI DITUTUP** | `.github/workflows/ci.yml:27` melaporkan `bun audit --audit-level=moderate || true`; `:37` menjalankan `new vm.Script(...)` untuk seluruh file `*.gs`. |

---

## 4. Daftar Temuan yang Masih Terbuka / Sebagian / Sengaja Ditunda

| ID | Status Saat Ini | Penjelasan Jujur & Bukti |
|---|---|---|
| `T10-06` (backend) | **SEBAGIAN** | Klien sudah mengirim `actionId` (`src/App.tsx:4648`), tetapi `Api.gs:268–285` belum meneruskan `data.actionId` ke `catatMeterPelanggan(...)`. |
| `T2-03` | **MASIH TERBUKA** | `createSessionToken` (`Api.gs:1212,1344,2257`) tetap berjalan di luar lock utama (sengaja belum diubah agar tidak memperlambat login paralel tanpa uji beban staging). |
| `T11-03` | **MASIH TERBUKA** | `useResolvedMeterPhoto.ts:27–28` untuk URL Drive penuh masih mencoba `thumbnail` → `lh3` sebelum fallback `getPhoto` terautentikasi. |
| `T4-05` / `T5-02` | **KEPUTUSAN PRODUK (DIPERTAHANKAN)** | Pemisah formula `;` (`Setup.gs:573`, dll.) sengaja tidak diubah agar tidak merusak spreadsheet Google Sheets ber-locale `id_ID`. |
| `T7-01` | **KEPUTUSAN PRODUK (READ-ONLY)** | `deteksiDivergensiPembayaran()` (`Code.gs:1980`) tetap mode deteksi read-only tanpa auto-repair. |
| `NW-07` | **KEPUTUSAN PRODUK (FAIL-CLOSED)** | Backend mewajibkan `allowClosedPeriod === true` (`Api.gs:358,4272,4279`, `Code.gs:117,1370,1626,1695,1887`). |
| `T1-02` | **SENGAJA DITUNDA** | `tsconfig.json:3` tetap `"target": "ES2022"` karena output JS ditranspile oleh Vite ke `['es2018', 'chrome69']`. |
| `T14-02` | **DIPANTAU** | `uuid@8.3.2` (`moderate`, via `exceljs`, `GHSA-w5hq-g745-h8pq`) menunggu pembaruan upstream `exceljs`. |
| `T14-05` | **MENUNGGU KEPUTUSAN PRODUK** | `finalizeAllDataForSession_` (`Api.gs:4735`) belum menyaring field tambahan `settings`/`customers` untuk role `pencatat` sampai dipastikan tidak dibutuhkan oleh `InputMeterView`. |
| `T2-02` | **DIPANTAU** | `Api.gs:853` tetap memakai prefix `pbkdf2_sha256$`; fallback legacy `sha256:` (`Api.gs:955`, `src/utils/auth.ts:58,137`) masih dipertahankan untuk upgrade otomatis saat login (`Api.gs:1196,2080`). |
| `T12-05` / `T15-01` | **WAJIB UJI PERANGKAT** | Bundle CSS saat ini memiliki **`5` `@layer`** dan **`328` `color-mix(`**; belum diuji visual langsung pada Android 9 / Chrome 69. |
| `T1-04` / `T15-03..07` | **REFAKTOR JANGKA PANJANG** | `src/App.tsx` masih `6.884` baris dan `coreLogic.test.ts` masih `4.847` baris (1 file); belum ada smoke test E2E. |

---

## 5. Batasan Pengujian & Rekomendasi Langkah Berikutnya

1. **Belum teruji runtime dari workspace ini:**
   - Deploy dan eksekusi nyata `Api.gs`, `Code.gs`, `Setup.gs`, dan `Migrasi.gs` terbaru di Google Apps Script staging/produksi.
   - Uji fisik pada perangkat **Android 9 (Chrome WebView lama)** dan **Android 14** (khususnya tampilan CSS `5 @layer`/`328 color-mix(`, fallback `offline.html`, banner pembaruan SW `v6`, dan modal rekonsiliasi kas).
   - Verifikasi HTTP header live `public/_headers` (`Cross-Origin-Opener-Policy`, `object-src 'none'`, `upgrade-insecure-requests`) setelah deploy ke `https://banyu-ams.pages.dev/`.
   - Belum ada `git commit`, `git push`, ataupun deployment Cloudflare Pages dari workspace ini.
2. **Prioritas lanjutan paling bernilai (jika ingin menutup sisa item kecil):**
   - Menjalankan panduan uji staging & perangkat fisik pada **`audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`**.
   - Opsional patch backend kecil untuk **`T10-06`** (meneruskan `data.actionId` di `Api.gs:268–285` ke `catatMeterPelanggan(...)` dengan dedup idempotensi) dan evaluasi **`T11-03`** / **`T2-03`**.
   - Setelah staging stabil, baru lakukan pemecahan bertahap `App.tsx` dan `coreLogic.test.ts` (`T1-04` / `T15-03..07`).

---

**Audit ulang selesai dalam mode STRICT READ-ONLY — tidak ada kode aplikasi yang diubah.**
