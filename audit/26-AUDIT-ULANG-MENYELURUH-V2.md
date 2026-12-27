# 26 — LAPORAN AUDIT ULANG MENYELURUH (17 TAHAP) AIR MANAGEMENT SYSTEM (AMS) V2

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository Acuan:** `https://github.com/agussn17/Ams/`
- **Domain Produksi:** `https://banyu-ams.pages.dev/` *(belum diperbarui dari workspace ini)*
- **Lokasi Sumber Aktual:** Root workspace (`/`) — dokumen acuan `audit/00-INDEX-AUDIT.md` s.d. `audit/11-LAPORAN-FINAL.md`, serta riwayat Wave 1 `audit/12` s.d. `audit/25`
- **Target Perangkat:** Android 9 Pie, Android 14, Chrome Desktop
- **Tanggal Audit Ulang:** 26 Desember 2026
- **Baseline Pembanding:** Audit Awal 25 Desember 2026 (`153` entri: `0 Kritis, 15 Tinggi, 62 Sedang, 60 Rendah, 16 Info`; `13` akar masalah unik `TINGGI`; `116/116` unit test)
- **Mode Audit:** **STRICT READ-ONLY** — tidak ada kode aplikasi, konfigurasi, tes, Google Apps Script, data Google Sheets, dokumen `/audit/00`–`/audit/25`, Git commit/push, maupun deployment yang diubah.

> **Pernyataan Kejujuran & Batasan:** Dokumen ini dibuat tanpa mengarang hasil. Seluruh angka, baris kode, status temuan, hasil build, dan hasil tes berasal langsung dari pembacaan file aktual dan eksekusi pemeriksaan *read-only* pada sesi ini. Setiap item di luar cakupan Wave 1 yang **tidak** diperiksa ulang baris-per-baris ditandai secara eksplisit sebagai `BELUM DIVERIFIKASI ULANG BARIS-PER-BARIS (di luar cakupan Wave 1)`. **Tidak ada sistem perangkat lunak yang dapat dinyatakan 100% bebas bug tanpa pengujian runtime nyata.**

---

## 1. Ringkasan Eksekutif & Putusan Kesiapan Rilis

### Putusan Kesiapan Rilis Terkini
**`LAYAK UJI STAGING — SIAP UJI RUNTIME, BELUM SIAP DEPLOY PRODUKSI TANPA UJI GAS STAGING & ANDROID 9/14`**

Perbandingan langsung terhadap baseline `audit/11-LAPORAN-FINAL.md` (25 Des 2026):
- **Temuan `KRITIS`:** **`0`** (tetap bersih: `0` XSS/unsafe sink di `src/` di luar `__tests__`, `0` `window.open`).
- **Temuan `TINGGI` baseline (`15` entri / `13` akar masalah unik):**
  - **`11` entri `SUDAH DIPERBAIKI` secara kode/build** (`T2-01`, `T3-02`, `T3-03` *(backend fail-closed; UI override nonaktif)*, `T4-01`, `T5-01`, `T9-01`, `T10-01`, `T10-02`, `T12-01`, `T14-01`, `T16-01` *(rantai utama terselesaikan, sisa `T12-05`/`T15-01` & uji staging)*).
  - **`2` entri `SEBAGIAN DIPERBAIKI` secara desain/ruang lingkup** (`T3-01` — validasi tanggal & fail-closed tunggakan selesai, tetapi mutasi multi-sheet tetap membutuhkan verifikasi runtime GAS; `T7-01` — deteksi divergensi read-only selesai sesuai keputusan pemilik proyek tanpa auto-repair).
  - **`2` entri `MASIH TERBUKA / PERLU PENGUJIAN RUNTIME`** (`T12-05` & verifikasi empiris build `T15-01` — CSS hasil build Tailwind v4 tetap mengandung **`5 @layer`** dan **`320 color-mix(`**, **`0 oklch(`**, sedangkan target JS tetap `chrome69`).
- **Verifikasi otomatis terkini (seluruhnya exit 0):**
  - TypeScript (`bun run lint` / `tsc --noEmit`): **PASS** (`0` error)
  - Unit & integration test (`bun run test` / `vitest run` v5.1.2): **PASS** (**`133/133`**, naik dari `116/116` baseline)
  - Production build terisolasi (`bun run build -- --outDir /tmp/ams-fullaudit-dist`): **PASS** (`1.910` modul, `1.45s`, `35` file aset / `3.466.479 B`)
  - Precache Service Worker (`air-pages-v5` / `air-assets-v5`): **`6` file inti (`779.416 B`)**, **`MISSING_IN_CORE: []`**, chunk berat (`vendor-pdf`, `vendor-excel`) tetap di luar precache inti
  - Sintaks 4 file `.gs` (Node `vm.Script`): **PASS** (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs` — total `9.582` baris, naik dari `8.668` baris baseline)
  - Keamanan dependensi (`bun audit v1.4.5`): **`1` moderate** (`uuid@8.3.2` via `exceljs`, `GHSA-w5hq-g745-h8pq`) — tidak berubah dari baseline.

---

## 2. Rekapitulasi Audit Ulang Seluruh 17 Tahap (Baseline vs Kondisi Aktual)

Format dan urutan tahap disamakan persis dengan `audit/00-INDEX-AUDIT.md` dan `audit/11-LAPORAN-FINAL.md`:

| Tahap | Nama Tahap | Baseline (25 Des 2026) | Status Audit Ulang (26 Des 2026) | Ringkasan Bukti Terkini |
|---:|---|---|---|---|
| 1 | Inventarisasi Struktur Repository & Konfigurasi | 7 (0K, 0T, 2S, 4R, 1I) | **SELESAI — SEBAGIAN BESAR TETAP TERBUKA** | `package.json` `air-management-system` v2.0.0; `bun.lock:6` masih `"react-example"` (`T1-01`); `tsconfig.json` masih `ES2022` (`T1-02`); `autoprefixer` masih ada (`T1-03`); `scripts.lint` hanya `tsc --noEmit` (`T1-05`); `ci.yml` belum cek sintaks `*.gs` (`T1-06`). Ukuran file bertambah: `App.tsx` `6.610` baris (`wc -l`, baseline `6.293`), `SettingView.tsx` `1.972`, `offlineSync.ts` `1.095`, `coreLogic.test.ts` `4.695`. |
| 2 | Audit Autentikasi dan Keamanan | 11 (0K, 1T, 5S, 4R, 1I) | **SELESAI — `T2-01` & `T2-05` & `T2-08` DIPERBAIKI** | `T2-01` diperbaiki (`auth.ts:146` & `Api.gs:3847` default `"pencatat"`, hanya 4 perbandingan eksplisit `"petugas"` tersisa); `T2-05` diperbaiki (`LoginView.tsx:147` timeout `15.000` ms + `isValidGasWebAppUrl`); `T2-08` diperbaiki (`App.tsx:3355–3387` guard `isSameActiveAsyncSession`). **`T2-04` MASIH TERBUKA** (`App.tsx:3779–3847` tidak memiliki `case STORAGE_KEY_CURRENT_USER:` saat `newValue !== null`). Item `T2-02, T2-03, T2-06, T2-07, T2-09, T2-10` di luar cakupan Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 3 | Audit `Api.gs` (`5.135` baris) | 14 (0K, 3T, 5S, 5R, 1I) | **SELESAI — `T3-02`/`T3-03` DIPERBAIKI, `T3-01` SEBAGIAN** | `vm.Script` sintaks **OK**. `T3-02` diperbaiki penuh (validasi ketat + tunda mutasi `INPUT METER!K1` + rollback di `Api.gs:2705–2847, 3278–3371`). `T3-03` backend fail-closed (`Api.gs:4272, 4279` `=== true`; arg ke-8 `Api.gs:4259` terkonfirmasi `konfirmasiLonjakan`, bukan override periode tertutup). `T3-01` diperbaiki pada validasi tanggal sebelum tulis & fail-closed pengurangan tunggakan (`Api.gs:2849–2887, 3145`), namun perilaku atomik multi-sheet tetap wajib uji runtime staging. Item `T3-04..T3-13` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 4 | Audit `Code.gs` (`3.248` baris) | 12 (0K, 1T, 5S, 5R, 1I) | **SELESAI — `T4-01` DIPERBAIKI** | `vm.Script` sintaks **OK**. `T4-01` diperbaiki: guard `POSSIBLE_PARTIAL_CANCEL` (`Code.gs:1387, 1724`) dan sanitasi rollback formula/nilai (`Code.gs:1898–1925`). `Code.gs:117, 1370, 1695` menjaga `allowClosedPeriod === true`. Item `T4-02..T4-11` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 5 | Audit `Setup.gs` (`790` baris) | 10 (0K, 1T, 4S, 4R, 1I) | **SELESAI — `T5-01` DIPERBAIKI** | `vm.Script` sintaks **OK**. `T5-01` diperbaiki: `setupSemuaSheetInternal_` (`Setup.gs:75`) dan `resetTotalDenganKonfirmasi` (`Setup.gs:118`) keduanya kini memperoleh `LockService.getScriptLock()`. Item `T5-02..T5-09` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 6 | Audit `Migrasi.gs` (`409` baris) | 8 (0K, 0T, 2S, 5R, 1I) | **SELESAI — SINTAKS OK (DI LUAR WAVE 1)** | `vm.Script` sintaks **OK** (`16.566 B`). Tidak ada temuan `TINGGI` di baseline. Item `T6-01..T6-07` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 7 | Audit Google Sheets dan Integritas Database | 8 (0K, 1T, 3S, 3R, 1I) | **SELESAI — `T7-01` SEBAGIAN (READ-ONLY)** | `deteksiDivergensiPembayaran()` (`Code.gs:1980–2203`) diperluas secara *read-only* dengan cek `invalidAmounts`, `idPelangganMismatches`, dan `LUNAS`/`CICILAN` tanpa mutasi otomatis (sesuai keputusan pemilik proyek). Item `T7-02..T7-07` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 8 | Audit Seluruh Modul Bisnis | 10 (0K, 0T, 5S, 4R, 1I) | **SELESAI — `T8-01` MASIH TERBUKA** | Terverifikasi live: `App.tsx:5964` masih menyetel `konfirmasiSelisihBesar: isOverSelisihLimit && cleanAlasan.length >= 15` secara otomatis (`T8-01`). Item `T8-02..T8-09` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 9 | Audit Frontend React & TypeScript | 12 (0K, 1T, 5S, 5R, 1I) | **SELESAI — `T9-01` & `T9-02` DIPERBAIKI** | `T9-01` diperbaiki (Wave 1C + 1C-R1: `SyncModal.tsx` memakai `isOpenRef`, `wasOpenRef`, `activeAbortControllerRef`, `requestSeqRef`, `readJsonWithAbort`; seluruh pemanggil `handleApplySyncedData` melakukan guard sesi). **`T9-02` diperbaiki** (`SyncModal.tsx:184–207`: memvalidasi dengan `isValidGasWebAppUrl(trimmed)` dan menyetel `status: 'disconnected'` saat URL berubah/kosong). Seluruh `14` panggilan jaringan di `App.tsx`, `2` di `SyncModal.tsx`, `1` di `AuditLogView.tsx`, `1` di `LoginView.tsx`, `1` di `photoLoader.ts`, dan `2` di `offlineSync.ts` telah bertimeout. Item `T9-03..T9-11` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 10 | Audit Offline dan Sinkronisasi | 11 (0K, 2T, 5S, 3R, 1I) | **SELESAI — `T10-01..03` DIPERBAIKI, `T10-06` TERBUKA** | `T10-01` diperbaiki (`fetchWithTimeout` `20.000` ms, `PERMANENT_HTTP_4XX_STATUSES = Set([400, 404, 413, 422])`, `HTTP_4XX_REJECTED` maks 5 kali, `401/403` non-JSON & `408/429/5xx`/timeout *retryable*). `T10-02` diperbaiki (`App.tsx:6049` `allowQueue: false`). `T10-03` diperbaiki (`App.tsx:2832` memanggil `flushOfflineActions`). **`T10-06` MASIH TERBUKA** (`App.tsx:4537–4541` `saveMeter` belum menyertakan `actionId`). Catatan desain: HTTP 200 non-JSON tetap menuju dead-letter setelah `MAX_NON_JSON_ATTEMPTS`. Item `T10-04, T10-05, T10-07..T10-10` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 11 | Audit Penyimpanan Foto Offline | 9 (0K, 0T, 4S, 4R, 1I) | **SELESAI — `T11-02` DIPERBAIKI** | `T11-02` diperbaiki (`photoLoader.ts:157, 164, 205`: `isValidGasWebAppUrl`, `AbortController`, dispatch `auth-expired`). Item `T11-01, T11-03..T11-08` di luar Wave 1; `T11-07` tetap `PERLU PENGUJIAN RUNTIME` (kamera/EXIF/HEIC Android 9). |
| 12 | Audit PWA dan Kompatibilitas Android | 9 (0K, 2T, 3S, 3R, 1I) | **SELESAI — `T12-01` DIPERBAIKI; `T12-02`/`T12-03` SEBAGIAN; `T12-04`/`T12-05`/`T12-07` TERBUKA** | `T12-01` diperbaiki (`CORE_SHELL_ASSETS` 6 file / `779.416 B`, `MISSING_IN_CORE: []`). `T12-02` sebagian (`sw.js:51, 63` ada `skipWaiting()` & `clients.claim()`, namun `0` kecocokan `updatefound`/`controllerchange` UI di `src/`). `T12-03` sebagian/membaik (aset kritis memakai `cache.addAll(criticalAssets)` di `sw.js:40`; hanya `OPTIONAL_PRECACHE_ASSETS` memakai `.catch(() => {})`). `T12-04` terbuka (belum ada `offline.html`). **`T12-05` tetap `PERLU PENGUJIAN RUNTIME`**. `T12-07` terbuka (`0` kecocokan `storage.persist()`). |
| 13 | Audit Performa dan Stabilitas | 8 (0K, 0T, 4S, 3R, 1I) | **SELESAI — `T13-01` TERBUKA, LISTENER SEIMBANG** | **`T13-01` MASIH TERBUKA** (`App.tsx:2791` `BASE_POLL_MS = 8_000`). Keseimbangan listener global `src/` (di luar `__tests__`): **`33` `addEventListener` vs `34` `removeEventListener`** (`0` indikasi kebocoran; `1` pembersihan ekstra di `readJsonWithAbort`). Item `T13-02..T13-06` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 14 | Audit Keamanan Lanjutan | 9 (0K, 1T, 4S, 3R, 1I) | **SELESAI — `T14-01` DIPERBAIKI; `T14-02`/`T14-03` TERBUKA** | **`T14-01` diperbaiki:** `ZERO_LOOSE_HTTP_REGEX`; `isValidGasWebAppUrl` dipakai konsisten di `SyncModal`, `SettingView`, `AuditLogView`, `LoginView`, `photoLoader`, `offlineSync`, dan `App.tsx` (termasuk `handleImportJson:6207`). `ZERO_XSS_OR_OPEN_SINKS` di `src/` (di luar `__tests__`). **`T14-02` masih terbuka** (`bun audit`: `1` moderate `uuid@8.3.2`). **`T14-03` masih terbuka** (`sheetGenerator.ts:11` & `AuditLogView.tsx:119` masih `/^[=+\-@\t\r]/`). Item `T14-05..T14-08` di luar Wave 1 (belum diverifikasi ulang baris-per-baris). |
| 15 | Audit Pengujian | 8 (0K, 1T, 3S, 3R, 1I) | **SELESAI — TEST NAIK (`133/133`), `T15-01`/`T15-02`/`T15-06` TERBUKA** | `tsc --noEmit` **PASS**, `vitest run` **PASS `133/133`** (`405ms` tes / `2.12s` total), `vite build` **PASS** (`1.45s`). **`T15-01` masih terbuka** (`index-DFMmIV6I.css` `112.388 B`: **`5 @layer`**, **`320 color-mix(`**, `0 oklch(`). `T15-02` & `T15-06` terbuka (`ci.yml` belum cek `*.gs` & masih `--audit-level=high`). `vendor-excel` tetap `927.54 kB` (lazy). |
| 16 | Audit Integrasi Seluruh Sistem | 7 (0K, 1T, 3S, 2R, 1I) | **SELESAI — RANTAI `T16-01` TERATASI DI KODE** | Rantai sistemik `T10-01` + `T10-02` + `T10-03` + `T12-01` telah diperbaiki di kode; seluruh `fetch()` aktif memiliki timeout eksplisit. Kontrak `syncAllData` terpetakan ke alias `syncDatabase` (`Api.gs:421`); rute baca `getCustomers`, `getSettings`, `getTransactions` tetap tidak dipakai UI seperti baseline. |
| 17 | Penyusunan Laporan Final | Konsolidasi 153 entri | **SELESAI (dokumen ini)** | Konsolidasi audit ulang 17 tahap terhadap baseline `25 Des 2026` + progres Wave 1A–1C-R1 + panduan uji `/audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`. |

---

## 3. Rekonsiliasi Seluruh `15` Entri Temuan `TINGGI` Baseline (`13` Akar Masalah Unik)

| ID | Tahap | Status Terkini | Ringkasan Bukti Verifikasi Aktual |
|---|---|---|
| `T2-01` | 2 | **SUDAH DIPERBAIKI** | `src/utils/auth.ts:146` & `Api.gs:3847` default ke `"pencatat"`. Grep `"petugas"`/`'petugas'` di `Api.gs` & `Code.gs` hanya menyisakan 4 perbandingan/normalisasi eksplisit (`Api.gs:294, 3850, 3861, 4046`). |
| `T3-01` | 3 | **SEBAGIAN DIPERBAIKI** | `Api.gs:2849–2887` memvalidasi seluruh tanggal transaksi baru sebelum menulis pada mode `append-missing`; `Api.gs:3145` menjaga pengurangan tunggakan tetap *fail-closed*. Risiko transaksi multi-sheet tetap memerlukan uji runtime staging GAS. |
| `T3-02` | 3 | **SUDAH DIPERBAIKI** | `Api.gs:2705–2847` (`replace-master`) memvalidasi `tarifDefault > 0`, ID/nama kosong & duplikat, `meterRecords` duplikat/yatim, dan 8 field numerik sebelum backup/tulis; mutasi `INPUT METER!K1` ditunda + rollback (`Api.gs:3278–3371`). |
| `T3-03` | 3 | **SUDAH DIPERBAIKI (backend fail-closed)** | `Api.gs:4272, 4279` dan `Code.gs:117, 1370, 1695` ketat memakai `=== true`; argumen ke-8 `Api.gs:4259` terkonfirmasi `konfirmasiLonjakan` (`Code.gs:741`). UI override (`NW-07`) tetap dinonaktifkan sesuai keputusan pemilik proyek. |
| `T4-01` | 4 | **SUDAH DIPERBAIKI** | Guard `POSSIBLE_PARTIAL_CANCEL` aktif di `Code.gs:1387` (`revisiPembayaranApi`) dan `Code.gs:1724` (`batalkanPembayaran`); sanitasi rollback formula/nilai di `Code.gs:1898–1925`. |
| `T5-01` | 5 | **SUDAH DIPERBAIKI** | `LockService.getScriptLock()` aktif di `setupSemuaSheetInternal_` (`Setup.gs:75`) dan `resetTotalDenganKonfirmasi` (`Setup.gs:118`). |
| `T7-01` | 7 | **SEBAGIAN DIPERBAIKI (read-only)** | `deteksiDivergensiPembayaran()` (`Code.gs:1980–2203`) diperluas dengan cek `invalidAmounts`, `idPelangganMismatches`, dan `LUNAS`/`CICILAN` tanpa perbaikan otomatis (sesuai keputusan pemilik proyek). |
| `T9-01` | 9 | **SUDAH DIPERBAIKI** | `SyncModal.tsx` dilengkapi `isOpenRef`, `wasOpenRef`, `activeAbortControllerRef`, `requestSeqRef`, dan `readJsonWithAbort` (timeout dibersihkan di `finally`); pemanggil `handleApplySyncedData` melakukan guard sesi. |
| `T10-01` | 10 | **SUDAH DIPERBAIKI** | `offlineSync.ts` memakai `fetchWithTimeout` (`20.000` ms), `PERMANENT_HTTP_4XX_STATUSES = Set([400, 404, 413, 422])`, `HTTP_4XX_REJECTED` setelah 5 percobaan, dan memperlakukan `401/403` non-JSON, `408/429/5xx`, serta timeout sebagai *retryable*. |
| `T10-02` | 10 | **SUDAH DIPERBAIKI** | `App.tsx:6049` meneruskan `{ allowQueue: false }` pada `rolloverPeriod`. |
| `T12-01` | 12 | **SUDAH DIPERBAIKI** | `CORE_SHELL_ASSETS` berisi tepat `6` aset inti (`779.416 B`, `MISSING_IN_CORE: []`), `vite-preload` terpisah dari `vendor-pdf`, aset kritis dimuat via `cache.addAll(criticalAssets)` (`public/sw.js:40`). |
| `T12-05` | 12 | **PERLU PENGUJIAN RUNTIME** | Sama dengan akar masalah `T15-01`; CSS hasil build Tailwind v4 tetap memuat `5 @layer` & `320 color-mix(` vs target JS `chrome69`. |
| `T14-01` | 14 | **SUDAH DIPERBAIKI** | `ZERO_LOOSE_HTTP_REGEX`; `isValidGasWebAppUrl` dipakai konsisten di `SyncModal`, `SettingView`, `AuditLogView`, `LoginView`, `photoLoader`, `offlineSync`, dan `App.tsx` (termasuk `handleImportJson:6207`). |
| `T15-01` | 15 | **MASIH TERBUKA / PERLU PENGUJIAN RUNTIME** | Bukti build terbaru (`index-DFMmIV6I.css`, `112.388 B`): **`5 @layer`**, **`320 color-mix(`**, `0 oklch(`. Wajib diuji visual pada Chrome bawaan Android 9 (≤ 110) atau ditetapkan versi minimum Chrome resmi. |
| `T16-01` | 16 | **SUDAH DIPERBAIKI (di kode)** | Rantai `T10-01` + `T10-02` + `T10-03` + `T12-01` telah diperbaiki dan diverifikasi statis/build; tetap memerlukan uji lapangan sinyal buruk & cold-start offline pada perangkat nyata. |

---

## 4. Ringkasan Status Temuan Wave 1 (`NW-01` s.d. `NW-24`)

Rincian penuh per baris tersedia di `audit/24-AUDIT-ULANG-FINAL-WAVE-1.md`. Status konsolidasi terkini:
- **Wave 1A & 1A-R1 (`NW-01`, `NW-02`, `NW-03`, `NW-04`, `NW-09`):** **TERVERIFIKASI LULUS (statis, test, & build)**.
- **Wave 1B & 1B-R1 (`NW-16`, `NW-17`, `NW-18` read-only, `NW-19`, `NW-20`):** **TERVERIFIKASI LULUS (kode)**.
- **Wave 1C & 1C-R1 (`NW-05`, `NW-06`, `NW-07` nonaktif sesuai keputusan, `NW-21`, `NW-22`, `NW-23`):** **TERVERIFIKASI LULUS (kode)**.
- **Catatan `NW-24` (`approveRevisionRequest` periode tertutup):** Statis *fail-closed* (`Api.gs:4272, 4279`), **tetap wajib diuji runtime** pada staging GAS untuk kasus `REVISI_BAYAR` / `BATAL_BAYAR`.

---

## 5. Status Temuan `SEDANG` & `RENDAH` yang Diverifikasi Langsung Masih Terbuka / Sebagian

Berikut daftar jujur item yang **terbukti masih terbuka atau sebagian** dari pemindaian live sesi ini:

| ID | Status Live | Bukti Aktual |
|---|---|---|
| `T1-01` | **MASIH TERBUKA** | `bun.lock:6` masih bernama `"react-example"`. |
| `T1-02` | **MASIH TERBUKA** | `tsconfig.json` masih `"target": "ES2022"` (mismatch vs target JS Vite `chrome69`). |
| `T1-03` | **MASIH TERBUKA** | `autoprefixer` masih tercantum di `package.json`. |
| `T1-05` | **MASIH TERBUKA** | `scripts.lint` hanya menjalankan `tsc --noEmit` (tanpa ESLint/formatter). |
| `T1-06` / `T15-02` | **MASIH TERBUKA** | `.github/workflows/ci.yml` belum memiliki cek sintaks/test untuk 4 file `*.gs`. |
| `T2-04` | **MASIH TERBUKA** | `src/App.tsx:3779–3847` tidak memiliki `case STORAGE_KEY_CURRENT_USER:` saat `event.newValue !== null`. |
| `T8-01` | **MASIH TERBUKA** | `src/App.tsx:5964` masih menyetel `konfirmasiSelisihBesar: isOverSelisihLimit && cleanAlasan.length >= 15` secara otomatis. |
| `T10-06` | **MASIH TERBUKA** | `executeSaveMeter` (`src/App.tsx:4537–4541`) belum menyertakan `actionId` (berbeda dari `reviseMeter:4979`). |
| `T12-02` | **SEBAGIAN DIPERBAIKI** | `public/sw.js:51, 63` sudah memakai `skipWaiting()` & `clients.claim()`, tetapi `src/` belum memiliki banner/listener `updatefound`/`controllerchange`. |
| `T12-03` | **SEBAGIAN DIPERBAIKI** | Aset kritis kini menggunakan `cache.addAll(criticalAssets)` (`public/sw.js:40`); hanya `OPTIONAL_PRECACHE_ASSETS` yang memakai `.catch(() => {})` (`:41`). |
| `T12-04` | **MASIH TERBUKA** | `public/sw.js` belum menyediakan fallback `offline.html`. |
| `T12-07` | **MASIH TERBUKA** | `0` pemanggilan `navigator.storage.persist()` di `src/`. |
| `T13-01` | **MASIH TERBUKA** | `src/App.tsx:2791` masih menggunakan `BASE_POLL_MS = 8_000`. |
| `T14-02` | **MASIH TERBUKA** | `bun audit v1.4.5`: `1` moderate (`uuid@8.3.2` via `exceljs`, `GHSA-w5hq-g745-h8pq`). |
| `T14-03` | **MASIH TERBUKA** | `sheetGenerator.ts:11` & `AuditLogView.tsx:119` masih memakai `/^[=+\-@\t\r]/` (belum menangani spasi/newline awal seperti backend `safeCell_`). |
| `T15-06` | **MASIH TERBUKA** | `.github/workflows/ci.yml` masih memakai `bun audit --audit-level=high` sehingga kerentanan *moderate* terlewat. |

> **Catatan Kejujuran Cakupan:** Temuan `SEDANG`/`RENDAH` lain di luar tabel di atas (kelompok Wave 2 & Wave 3 seperti `T2-02, T2-03, T2-06, T2-07, T2-09, T2-10, T3-04..T3-13, T4-02..T4-11, T5-02..T5-09, T6-01..T6-07, T7-02..T7-07, T8-02..T8-09, T9-03..T9-11, T10-04, T10-05, T10-07..T10-10, T11-01, T11-03..T11-08, T13-02..T13-06, T14-04..T14-08, T15-03..T15-05, T15-07`) **tidak diubah dalam Wave 1 dan tidak diperiksa ulang baris-per-baris pada sesi ini**, sehingga tetap diperlakukan sebagai **`BELUM DITUTUP / PERLU TINJAUAN WAVE 2–3`**.

---

## 6. Hasil Verifikasi Teknis & Build Terkini (Live)

| Pemeriksaan | Hasil Aktual | Perbandingan vs Baseline (25 Des 2026) |
|---|---|---|
| `bun run lint` (`tsc --noEmit`) | **PASS** — exit 0, `0` error | Tetap PASS |
| `bun run test` (`vitest run` v5.1.2) | **PASS** — **`133/133` tests** (`405ms` tests / `2.12s` total, 1 file) | **+17 test** (naik dari `116/116`) |
| `bun run build -- --outDir /tmp/ams-fullaudit-dist` | **PASS** — `1.910` modul, `1.45s`, `35` aset / `3.466.479 B` | Lebih cepat (`3.88s` → `1.45s`), aset naik tipis (`3.3 MB` → `3.47 MB`) |
| `CORE_SHELL_ASSETS` (`sw.js`) | `6` file (`779.416 B`), `MISSING_IN_CORE: []` (`air-pages-v5` / `air-assets-v5`) | Sebelumnya tidak mem-precache `/assets/*` |
| Lazy chunks di luar precache | `vendor-pdf-CRRVqzqe.js` (`429.78 kB`), `vendor-excel-DCjFH7Xz.js` (`927.54 kB`) | Terkendali di luar precache inti |
| CSS build (`index-DFMmIV6I.css`) | `112.388 B` — **`5 @layer`**, **`320 color-mix(`**, **`0 oklch(`** | Tidak berubah (`T12-05`/`T15-01` masih relevan) |
| Sintaks GAS (`vm.Script`) | `Setup.gs` (`31.020 B`), `Code.gs` (`126.606 B`), `Api.gs` (`196.799 B`), `Migrasi.gs` (`16.566 B`) — **ALL OK** | Total `.gs` `9.582` baris (naik dari `8.668`) |
| `bun audit v1.4.5` | `1` moderate (`uuid@8.3.2` via `exceljs`) | Tidak berubah |
| XSS / `window.open` (`src/` non-test) | **`ZERO_XSS_OR_OPEN_SINKS`** | Tetap bersih |
| Keseimbangan listener (`src/` non-test) | `33` `addEventListener` / `34` `removeEventListener` | Tidak ada indikasi kebocoran |

---

## 7. Hal yang BELUM Terbukti (Wajib Diuji Sebelum Deploy Produksi)

1. **Runtime Google Apps Script & Google Sheets nyata (staging):** belum pernah diuji langsung terhadap `SpreadsheetApp`, `DriveApp`, `LockService`, backup Drive nyata, kuota eksekusi konkuren, `deteksiDivergensiPembayaran()`, `replace-master` rollback, `append-missing`, dan kasus `NW-24` (`REVISI_BAYAR`/`BATAL_BAYAR` periode tertutup).
2. **Perangkat fisik Android 9 Pie & Android 14:** belum diuji tampilan CSS `5 @layer` / `320 color-mix(` (`T12-05`/`T15-01`) pada Chrome bawaan Android 9, instalasi PWA & *cold-start* offline (`air-pages-v5` / `air-assets-v5`), orientasi EXIF/HEIC kamera (`T11-07`), serta ketahanan antrean offline saat sinyal putus-nyambung.
3. **Header HTTP produksi:** respons aktual `https://banyu-ams.pages.dev/` (CSP, HSTS, `Cache-Control`) belum diperiksa secara live.
4. **Status deployment & Git:** belum ada commit, push ke GitHub, maupun deployment ke `https://banyu-ams.pages.dev/` dari workspace ini.

---

## 8. Rekomendasi Langkah Berikutnya

1. **Jalankan uji staging & perangkat nyata** mengikuti panduan siap pakai di **`audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`** (termasuk verifikasi visual Android 9 untuk `T12-05`/`T15-01`, `deteksiDivergensiPembayaran()` read-only, dan kasus `NW-24`) **sebelum** deploy produksi.
2. **Setelah Go/No-Go staging lulus**, jadwalkan **Wave 2** untuk menutup temuan terverifikasi yang masih terbuka dengan dampak operasional terbesar: `T10-06` (`actionId` `saveMeter`), `T8-01` (rekonsiliasi kas & `konfirmasiSelisihBesar`), `T2-04` (multi-tab `STORAGE_KEY_CURRENT_USER`), `T14-03` (sanitasi ekspor spasi/newline awal), `T12-02`/`T12-04`/`T12-07` (UI update SW, `offline.html`, `storage.persist()`), serta `T1-01/02/06`/`T15-02/06` (sinkronisasi toolchain & CI).

---

**Audit ulang menyeluruh `17 / 17` tahap selesai dalam mode STRICT READ-ONLY — tanpa perubahan kode aplikasi maupun dokumen audit sebelumnya.**
