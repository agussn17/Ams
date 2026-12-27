# AUDIT PASCAIMPLEMENTASI WAVE 1A — AIR MANAGEMENT SYSTEM (AMS)

**Mode:** STRICT READ-ONLY (Verifikasi Independen — Tanpa Perubahan Kode)  
**Putusan Akhir:** **C. GAGAL / PERLU PERBAIKAN**

---

## 1. Identitas Audit

| Item | Keterangan |
|---|---|
| Aplikasi | AIR Management System (AMS) — `air-management-system` v2.0.0 |
| Repository Acuan | `https://github.com/agussn17/Ams/` |
| Domain Produksi | `https://banyu-ams.pages.dev/` |
| Workspace Aktual | Root workspace (`/`) |
| Dokumen Acuan | `/audit/12-AUDIT-PASCAIMPLEMENTASI-WAVE-1.md`, `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`, `/audit/14-IMPLEMENTASI-WAVE-1A.md` |
| Tanggal Audit | 25 Desember 2026 |
| Status Izin | Audit independen saja — tanpa perubahan kode, konfigurasi, data, atau deployment |

---

## 2. Mode dan Batasan Audit

- **STRICT READ-ONLY:** Tidak ada kode aplikasi, konfigurasi, `package.json`, `bun.lock`, Google Apps Script produksi, Google Sheets, maupun dokumen `/audit/00`–`/audit/14` yang diubah.
- **Tidak ada perbaikan otomatis:** Seluruh masalah yang ditemukan dicatat sebagai temuan tanpa disentuh.
- **Build aman:** `bun run build` dijalankan hanya ke direktori sementara `/tmp/ams-audit15-*` dan dihapus setelah inspeksi. Pemeriksaan sintaks GAS dijalankan pada salinan sementara di `/tmp` lalu dihapus.
- **Verifikasi independen:** Analisis tidak mengandalkan klaim pada `/audit/14-IMPLEMENTASI-WAVE-1A.md`, melainkan memeriksa ulang kode sumber baris demi baris dan menelusuri graf `import` statis langsung pada file JS hasil build.

---

## 3. Ringkasan Eksekutif

Audit independen menemukan **satu temuan KRITIS baru (`NW-09`) yang menggagalkan klaim penyelesaian `NW-01`**:

- Chunk entrypoint hasil build **`/assets/index-DSVB9JS2.js`** memiliki **`import` statis tingkat atas** ke **`/assets/vendor-pdf-NXkVsNRo.js` (431.606 B)** karena Vite/Rolldown menempatkan shared preload helper (`export { s as i }`) di dalam chunk `vendor-pdf`.
- `precacheCoreShellPlugin` di `vite.config.ts` memang menelusuri `item.imports`, tetapi kemudian **membuang `/assets/vendor-pdf-NXkVsNRo.js` secara diam-diam** melalui `EXCLUDED_PRECACHE_PATTERNS` (`'vendor-pdf'`).
- Akibatnya `CORE_SHELL_ASSETS` di `dist/sw.js` hanya memuat **5 file** (`index-*.css`, `index-*.js`, `rolldown-runtime-*.js`, `vendor-icons-*.js`, `vendor-react-*.js`) dan **kehilangan 1 dependensi statis wajib** (`vendor-pdf-NXkVsNRo.js`). Pada **cold-start offline**, entrypoint `index-DSVB9JS2.js` tidak dapat diparse/dieksekusi bila `vendor-pdf-NXkVsNRo.js` belum pernah tersimpan di cache runtime.
- Laporan implementasi `/audit/14-IMPLEMENTASI-WAVE-1A.md` tidak mendeteksi ketergantungan statis tersebut karena hanya memeriksa keberadaan 5 file yang lolos filter eksklusi dan tidak menelusuri ulang `import` aktual dari `dist/assets/index-*.js`.

Sementara itu, implementasi **`NW-02`**, **`NW-03`**, **`NW-04`**, dan **`NW-08`** secara umum **benar dan berfungsi sesuai rancangan**, dengan beberapa catatan risiko rendah/informasional (`NW-10` s.d. `NW-14`) serta temuan di luar Wave 1A (`T3-02`, `T4-01`, `T7-01`, `NW-05`, `NW-06`, `NW-07`) yang memang belum dikerjakan.

Seluruh pengujian otomatis yang dijalankan lulus (`tsc --noEmit` 0 error, Vitest `130/130`, `node --check` 4 file GAS OK), namun **kelulusan unit test tidak menutupi kegagalan graf bundle/precache pada `NW-01`**. Oleh sebab itu putusan akhir adalah **`C. GAGAL / PERLU PERBAIKAN`**.

---

## 4. Status Setiap Temuan Wave 1A

| ID | Cakupan | Status Audit Independen | Ringkasan Bukti |
|---|---|---|---|
| **NW-01** | Precache Core Shell (`vite.config.ts`) | **GAGAL (TERBANTAH OLEH `NW-09`)** | `index-DSVB9JS2.js` memiliki static import `import{i as P}from"./vendor-pdf-NXkVsNRo.js"` (431.606 B) yang dibuang dari `CORE_SHELL_ASSETS` oleh `EXCLUDED_PRECACHE_PATTERNS` |
| **NW-02** | HTTP Retry & Backoff (`src/utils/offlineSync.ts`) | **LULUS DENGAN CATATAN** | Klasifikasi `retryable`/`auth`/`permanent_4xx`, batas 5x `HTTP_4XX_REJECTED`, `AbortError`/`TimeoutError`, `authRequired`, FIFO, Web Lock, dan isolasi kepemilikan benar; ada catatan minor `NW-10` & `NW-11` |
| **NW-03** | Validasi Role GAS (`Api.gs`) | **LULUS DENGAN CATATAN** | Ketiga titik Wave 1A (`Api.gs:293-294`, `1782`, `1910`) sudah fail-closed dan tidak ada lagi `\|\| "petugas"`; masih ada titik lain di luar target utama (`NW-12`) |
| **NW-04** | Validasi Tanggal & Periode (`Api.gs`) | **LULUS DENGAN CATATAN** | Pre-validasi berjalan sebelum penulisan sel pertama, fallback `syncServerTs` dihapus, perbandingan periode fail-closed, tahun kabisat benar; ada catatan minor validasi jam `HH:mm:ss` (`NW-13`) |
| **NW-08** | Service Worker Cache `v5` (`public/sw.js`) | **LULUS DENGAN CATATAN** | `air-pages-v5` & `air-assets-v5`, `SKIP_WAITING` opt-in, tidak ada auto-reload/auto-skipWaiting; namun cache `v5` tetap belum lengkap untuk cold-start offline selama `NW-09` belum diperbaiki dan `clients.claim()` memiliki risiko tab lama (`NW-14`) |

---

## 5. Pemeriksaan Teknis per File

### 5.1 `/vite.config.ts` (`NW-01`)
- **Plugin `precacheCoreShellPlugin` (`vite.config.ts:26–94`):**
  - Hook `generateBundle(_options, bundle)` (baris 36–75) menelusuri seluruh chunk dengan `item.isEntry`, menggunakan `visited = new Set<string>()` sehingga **siklus dependensi tertangani aman** (terbukti pada siklus aktual `vendor-react-DTnkcItd.js` ↔ `vendor-icons-DnXuNEHW.js`).
  - Mengikuti hanya `item.imports` (baris 63–65), **tidak** mengikuti `dynamicImports`.
  - Membaca `item.viteMetadata?.importedCss` (baris 51–60) dan memverifikasi keberadaan di `bundle[cssFile]`.
  - `isExcludedPrecacheAsset()` (baris 15–24) mengecualikan URL eksternal (`http://`, `https://`, `//`), regex `/\.gs([^a-z0-9]|$)/i` (tidak salah mengenai `.gstatic.com`), serta `vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`.
  - `closeBundle()` (baris 76–92) memverifikasi file ada di disk `outDir` sebelum mengganti `/*__PRECACHE_CORE__*/[]`.
- **Cacat kritis yang ditemukan (`NW-09`):**
  - `manualChunks` (`vite.config.ts:109–116`) memasukkan modul `jspdf` ke chunk `vendor-pdf`.
  - Rolldown menempatkan shared Vite preload helper (fungsi `s` untuk `modulepreload` / `csp-nonce`) di awal `vendor-pdf-NXkVsNRo.js` lalu mengekspornya sebagai `export { s as i, ... }`.
  - Hasilnya **`index-DSVB9JS2.js`** (dan juga `LaporanView`, `SyncModal`, `appsScriptCode`, `index.es`, `pdfGenerator`) melakukan **`import` statis** ke `./vendor-pdf-NXkVsNRo.js`.
  - `precacheCoreShellPlugin` baris 47 memfilter keluar `/assets/vendor-pdf-NXkVsNRo.js` **tanpa gagal build atau peringatan** meski chunk tersebut merupakan *static import* wajib dari entry chunk `index-DSVB9JS2.js`!

### 5.2 `/public/sw.js` (`NW-01`, `NW-08`)
- `PAGE_CACHE = 'air-pages-v5'` (baris 1) dan `ASSET_CACHE = 'air-assets-v5'` (baris 2).
- `CRITICAL_PRECACHE_ASSETS = ['/init.js']` (baris 5); seluruh file `CRITICAL` dan 6 file `OPTIONAL_PRECACHE_ASSETS` terverifikasi `exists=true` di hasil build `/tmp/ams-audit15-dist`.
- `install` (baris 34–47): menggunakan `cache.addAll(criticalAssets)` untuk `/init.js` + `CORE_SHELL_ASSETS`, `cache.add(...).catch(() => {})` untuk aset opsional, dan `cache.add('/')` ke `PAGE_CACHE`.
- `message` (baris 49–53): `self.skipWaiting()` hanya dipanggil jika menerima `{ type: 'SKIP_WAITING' }`. Hasil `grep` pada `src/` dan `public/` membuktikan **tidak ada pemanggil otomatis `SKIP_WAITING` atau `skipWaiting()`**.
- `activate` (baris 55–65): menghapus seluruh cache berawalan `air-` selain `air-pages-v5` dan `air-assets-v5`, lalu memanggil `self.clients.claim()` (baris 63).
- `fetch` (baris 67–148): melewati `script.google.com` dan `script.googleusercontent.com`; cache-first untuk Google Fonts (batas 30 entri); network-first untuk navigasi HTML dengan fallback cache `/`; cache-first untuk hashed `/assets/*` (seluruh 5 aset core shell cocok dengan regex `/-[A-Za-z0-9_-]{8,}\.[^/]+$/`) maupun `PRECACHE_ASSETS`.
- `src/components/ErrorBoundary.tsx:56` memiliki `window.location.reload()` hanya pada tombol/recovery ErrorBoundary, bukan auto-reload update SW.

### 5.3 `/src/utils/offlineSync.ts` (`NW-02`)
Pemeriksaan menyeluruh baris 1–1095 dan verifikasi 20 skenario:

| # | Skenario | Hasil Pemeriksaan Kode & Pengujian |
|---|---|---|
| 1–4 | HTTP `400`, `404`, `413`, `422` | `PERMANENT_HTTP_4XX_STATUSES` (baris 37) → `permanent_4xx`; naikkan `item.attempts` + backoff `[15s, 60s, 300s, 900s, 1800s]`; pada percobaan ke-5 masuk dead-letter kode `HTTP_4XX_REJECTED` (baris 865–892) dan membuka blokir FIFO berikutnya. **Teruji di Vitest.** |
| 5–9 | HTTP `408`, `429`, `500`, `502`, `503` | Masuk `'retryable'` (baris 42, 858–862) → `scheduleTransientBackoff()` menyimpan `nextRetryAt` tanpa menaikkan `item.attempts` dan tidak pernah dead-letter. **`429`, `502`, `503` teruji di Vitest; `408` dan `500` terverifikasi statis.** |
| 10–11 | HTTP `401`/`403` dengan `{ authRequired: true }` | `readJsonSafely(res)` mendeteksi `authProbe?.authRequired` → memancarkan `auth-expired` (bila `!sessionChangedOnHttp`) dan `break` tanpa dead-letter atau kenaikan `attempts` (baris 845–852). Di `sendOrQueueActionWithResult` (baris 690–701) mengantrekan & memancarkan `auth-expired`. **Teruji di Vitest.** |
| 12 | HTTP `401`/`403` HTML/non-JSON proxy | `readJsonSafely(res)` mengembalikan `null` → `scheduleTransientBackoff()` tanpa memancarkan `auth-expired` dan tanpa membuang antrean (baris 853–855). **Teruji di Vitest.** |
| 13–14 | `AbortError` & `TimeoutError` | `isTimeoutError(err)` (baris 45–49) → `scheduleTransientBackoff()` tanpa dead-letter (baris 920–923). **`AbortError` teruji di Vitest; `TimeoutError` terverifikasi statis.** |
| 15 | `TypeError: Failed to fetch` | Tidak masuk `SyntaxError` maupun `isTimeoutError` → `break` tanpa menaikkan `attempts` atau mengubah `nextRetryAt` (baris 924–925). **Teruji di Vitest (`q-net`).** |
| 16 | Pemanggilan ulang sebelum `nextRetryAt` | `flushQueue` baris 805–811 melakukan `break` saat `Date.now() < item.nextRetryAt`. **Teruji di Vitest.** |
| 17 | FIFO antrean | Seluruh cabang backoff/auth/network/quota failure melakukan `break`; item di belakang hanya jalan setelah item depan sukses atau berhasil masuk dead-letter. **Teruji di Vitest.** |
| 18 | Isolasi kepemilikan | `flushQueue` memfilter `classifyOfflineOwner(item.username, me) === 'current'`; item pengguna lain dan `unowned` dilewati tanpa disentuh; dead-letter mempertahankan `itemOwner`. **Teruji di Vitest.** |
| 19 | Dead-letter & kegagalan `reportRejected()` | Bila `reportRejected()` mengembalikan `false` (mis. `QuotaExceededError`), baris 879–882, 907–910, dan 954–957 melakukan `break` **tanpa menghapus item dari `QUEUE_KEY`**. |
| 20 | Perubahan sesi saat flush | Dicek di awal loop (baris 803), setelah fetch normal (baris 928, 936, 940), dan di blok HTTP error (baris 843 — **lihat catatan kecil `NW-10`**). |

Pemeriksaan khusus `NW-02`:
- `transientRetryCounts` (`offlineSync.ts:74`) dibersihkan di `updateQueue()` (baris 499–501) dan `clearOfflineQueue()` (baris 1082–1084), dan dibatasi oleh `MAX_QUEUE_SIZE = 200` dalam operasi normal; delay dibatasi maksimum `1_800_000 ms` (30 menit). Tidak menyebabkan retry tak terkendali.
- Setelah **reload browser**, `item.nextRetryAt` tetap dipatuhi selama jendela backoff masih aktif karena dipersistensikan di `QUEUE_KEY`. Namun `transientRetryCounts` di memori kembali ke `0`, sehingga percobaan ulang pasca-reload memulai ulang eskalasi delay dari `15s` (`NW-11`).
- `item.attempts` hanya bertambah untuk `permanent_4xx` (`400`/`404`/`413`/`422`) dan `SyntaxError` non-JSON. Gangguan `429`/`5xx`/timeout tidak mencemari kuota 5 percobaan `4xx` (**teruji**).
- Keamanan konkurensi: `activeFlush` mencegah eksekusi ganda dalam 1 tab, dan `navigator.locks.request('air-offline-flush', run)` mencegah duplikasi lintas tab pada browser yang mendukung Web Locks (baris 767–776).
- Format `QUEUE_KEY`, `DEAD_KEY`, `OfflineActionItem`, IndexedDB, dan kepemilikan tidak berubah.

### 5.4 `/Api.gs` (`NW-03` & `NW-04`)
- **`NW-03`:**
  - `normalizeRoleGas_(roleRaw)` (`Api.gs:3580–3585`): mengembalikan `"admin"`, `"petugas"`, atau default fail-closed `"pencatat"` untuk kosong/`null`/`undefined`/role tak dikenal. Teruji di Node `vm` untuk 12 variasi input termasuk beda kapitalisasi.
  - `processPayment` (`Api.gs:293–318`): memakai `var payRole = normalizeRoleGas_(authPay.session.role);` dan allowlist eksplisit `payRole === "admin" || payRole === "petugas"`. Role lain ditolak dengan `forbidden: true`.
  - `updateUserApi` (`Api.gs:1782`): memakai `normalizeRoleGas_(rows[i][3])`.
  - `deleteUserApi` (`Api.gs:1910`): memakai `normalizeRoleGas_(targetRowData[3])`.
  - Tidak ada lagi pola fallback `|| "petugas"` di `Api.gs`, `Code.gs`, `Setup.gs`, maupun `Migrasi.gs`.
  - Catatan lain di luar 3 titik utama Wave 1A dicatat pada `NW-12` (`Api.gs:2206`, `Api.gs:3587–3599`, `Code.gs:1414`).
- **`NW-04`:**
  - Pre-validasi di `sinkronkanSemuaDataDariApp` (`Api.gs:2707–2747`) berjalan tepat setelah pemeriksaan `serverPeriode` (baris 2692–2703) dan **sebelum**: pembuatan backup, penulisan header `LINK FOTO` di `INPUT METER` (baris 2821–2824), penulisan `SETTING` (baris 2837–2860), `DATA PELANGGAN` (baris 2863–2894), `INPUT METER` (baris 2897–2922), maupun `RIWAYAT PEMBAYARAN`/`PEMBAYARAN` (baris 2925–3035).
  - Tidak ada fallback diam-diam ke `syncServerTs` pada jalur tulis (baris 2976–2985 memeriksa ulang `!tglFmt || !txMonthKeySync` dan menolak dengan `code: "INVALID_TRANSACTION_DATE"`).
  - `parseValidTanggalMonthKey_()` (`Api.gs:3393–3410`) memvalidasi kalender nyata (`new Date(year, month - 1, day)` dicocokkan ulang) tanpa fallback regex `TRX-YYYYMM`.
  - Terbukti melalui simulasi Node `vm`: menerima `"2026-12-25 10:30:00"`, `"2026-12-25"`, `"25/12/2026 09:00:00"`, `"2026-12-25T10:30:00Z"`, kabisat `"2024-02-29"`, dan `"Thu Dec 10 2026 21:26:39 GMT+0700 (Waktu Indonesia Barat)"`; menolak `""`, `null`, `undefined`, `"bukan-tanggal"`, `"2026-12-XX"`, `"2026-02-29"`, `"2026-02-30"`, `"2026-13-01"`, `"2026-00-10"`, `"0000-01-01"`.
  - Catatan kecil `NW-13`: `parseValidTanggalMonthKey_` tidak memvalidasi rentang jam/menit/detik sehingga `"2026-12-25 25:99:99"` tetap mengembalikan `"2026-12"`.
  - Perbandingan periode (`Api.gs:3002`) sudah **fail-closed**: `Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync)`. Transaksi periode lain tetap tercatat di `RIWAYAT PEMBAYARAN`/`PEMBAYARAN` tanpa mengurangi tunggakan periode aktif.
  - Rumus `INPUT METER` pada `buildInputMeterSyncRow_` (`Api.gs:2629–2641`) dan logika pemotongan tunggakan (`Api.gs:3036–3060`) tidak berubah.

### 5.5 `/src/utils/__tests__/coreLogic.test.ts`
- Berisi 130 pengujian (`120` eksisting + `10` pengujian baru Wave 1A termasuk parameterized `400`/`404`/`413`/`422`), seluruhnya lulus.
- Belum mencakup uji integrasi graf chunk build (`NW-01`/`NW-09`), uji `408`/`500`/`TimeoutError` eksplisit, maupun uji sintaks/simulasi `Api.gs`.

---

## 6. Hasil Pengujian (Dipisah Berdasarkan Jenis Bukti)

### 6.1 Bukti Statis
- `grep` role fallback di `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`: **0 sisa** `|| "petugas"`. Ditemukan catatan sekunder di `Api.gs:2206`, `Api.gs:3587–3595`, dan `Code.gs:1414`.
- `grep` `skipWaiting`/`SKIP_WAITING`/`location.reload` di `src/` & `public/`: hanya `public/sw.js:50–51` (listener opt-in) dan `src/components/ErrorBoundary.tsx:56`.
- `node --check` pada salinan sementara `/tmp` dari `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`: **semua OK (exit code 0)**.

### 6.2 Bukti TypeScript & Unit Test
- **`bun run lint` (`tsc --noEmit`):** **LULUS** (exit code 0, 0 error).
- **`bun run test` (`vitest run` v5.1.2):** **LULUS** — `1 passed (1)`, **`130 passed (130)`**, durasi `2.27s`.

### 6.3 Bukti Build & Inspeksi Graf Bundle Independen (`/tmp/ams-audit15-dist`)
- **`bun run build -- --outDir /tmp/ams-audit15-dist`:** **LULUS** (`vite v8.4.5`, `1910 modules transformed`, `1.60s`).
- `PAGE_CACHE`: `'air-pages-v5'`, `ASSET_CACHE`: `'air-assets-v5'`.
- `CORE_SHELL_ASSETS` aktual di `sw.js`:
  - `/assets/index-DFMmIV6I.css` — `exists=true`, `112.388 B`
  - `/assets/index-DSVB9JS2.js` — `exists=true`, `216.569 B`
  - `/assets/rolldown-runtime-C_36Fl_j.js` — `exists=true`, `980 B`
  - `/assets/vendor-icons-DnXuNEHW.js` — `exists=true`, `37.855 B`
  - `/assets/vendor-react-DTnkcItd.js` — `exists=true`, `404.378 B`
  - **Total yang di-precache:** `772.170 B` (`754,07 KB`).
- **Penelusuran `import` statis independen dari `index-DSVB9JS2.js`:**
  - `rolldown-runtime-C_36Fl_j.js` (ada di `CORE_SHELL_ASSETS`)
  - `vendor-react-DTnkcItd.js` (ada di `CORE_SHELL_ASSETS`)
  - `vendor-icons-DnXuNEHW.js` (ada di `CORE_SHELL_ASSETS`)
  - **`vendor-pdf-NXkVsNRo.js` (`431.606 B`) — TIDAK ADA DI `CORE_SHELL_ASSETS`!**
- **Chunk lain yang secara statis mengimpor `vendor-pdf-NXkVsNRo.js`:** `index-DSVB9JS2.js` (24 pemanggilan `P(`), `LaporanView-QrrY_SUt.js`, `SyncModal-ClRUs_Z2.js`, `appsScriptCode-D6S2tnXx.js`, `index.es-DXCbWbJM.js`, `pdfGenerator-CqZMGKDi.js`.
- **Pemeriksaan `vendor-excel`:** hanya diimpor secara statis oleh `sheetGenerator-BA7bQnW8.js` (tidak bocor ke entrypoint).
- **Siklus statis terdeteksi:** `vendor-react-DTnkcItd.js` ↔ `vendor-icons-DnXuNEHW.js` (tertangani aman oleh `visited` set).
- **Aset `CRITICAL` dan `OPTIONAL` di disk:** `/init.js`, `/manifest.webmanifest`, `/air-icon.svg`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`, `/favicon.png` seluruhnya `exists=true`.

### 6.4 Bukti Simulasi Terisolasi (Node `vm`)
- `formatTanggalSheet()` + `parseValidTanggalMonthKey_()`: 17 kasus uji (16 sesuai ekspektasi; 1 anomali jam tidak valid `"2026-12-25 25:99:99"` lolos sebagai `"2026-12"`).
- `periodToMonthKeySheet()`: 5/5 kasus sesuai ekspektasi (`"Desember 2026"` & `"2026-12"` → `"2026-12"`; kosong/`"invalid"`/`null` → `""`).
- `normalizeRoleGas_()`: 12/12 kasus sesuai ekspektasi (fail-closed ke `"pencatat"`).

### 6.5 Bukti Runtime Nyata
- **BELUM DILAKUKAN:** Browser nyata cold-start offline PWA, transisi live SW `v4 → v5`, perangkat fisik **Android 9 Pie**, perangkat fisik **Android 14**, dan eksekusi nyata Google Apps Script terhadap Google Sheets/Drive/LockService produksi.

---

## 7. Tabel Bukti dan Lokasi Kode

| Komponen | File & Baris | Temuan / Verifikasi |
|---|---|---|
| Precache plugin | `vite.config.ts:7–24, 36–92` | Mengecualikan `vendor-pdf` meski menjadi static import entrypoint (`NW-09`) |
| Manual chunking | `vite.config.ts:109–116` | Rolldown menaruh shared preload helper `s` di `vendor-pdf-NXkVsNRo.js` |
| SW cache & lifecycle | `public/sw.js:1–2, 34–65, 131–148` | `air-pages-v5`, `air-assets-v5`, `SKIP_WAITING` opt-in, `clients.claim()` baris 63 |
| HTTP classify & backoff | `src/utils/offlineSync.ts:35–75, 484–514` | Klasifikasi aman, `transientRetryCounts` in-memory + `nextRetryAt` persisted |
| Online HTTP auth probe | `src/utils/offlineSync.ts:688–704` | Cek `authRequired` pada `401`/`403` sebelum enqueue |
| Flush HTTP & timeout | `src/utils/offlineSync.ts:840–926` | Penanganan `auth`, `retryable`, `permanent_4xx` (`HTTP_4XX_REJECTED`), `SyntaxError`, `AbortError`/`TimeoutError`, network error |
| Session check async | `src/utils/offlineSync.ts:843–885` | `sessionChangedOnHttp` dibaca sebelum `await readJsonSafely(res)` (`NW-10`) |
| Role allowlist payment | `Api.gs:293–318` | Fail-closed allowlist `admin` / `petugas` |
| Role user management | `Api.gs:1782, 1910` | `normalizeRoleGas_` menggantikan fallback `"petugas"` |
| Role fallback sekunder | `Api.gs:2206, 3587–3599`; `Code.gs:1414` | Sisa pola non-fail-closed / string compare mentah (`NW-12`) |
| Pre-validasi tanggal | `Api.gs:2707–2747, 2976–2985` | Menolak batch sebelum mutasi sel pertama; tanpa fallback `syncServerTs` |
| Parser tanggal kalender | `Api.gs:3393–3410` | Validasi kalender nyata + kabisat; belum memvalidasi rentang `HH:mm:ss` (`NW-13`) |
| Perbandingan periode | `Api.gs:3002` | `Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync)` |

---

## 8. Temuan Baru

### **NW-09 — Entrypoint `index-*.js` Mengimpor `vendor-pdf-*.js` Secara Statis tetapi `vendor-pdf` Dibuang dari `CORE_SHELL_ASSETS`**
- **Tingkat Risiko:** **KRITIS**
- **File dan Lokasi Kode:** `vite.config.ts:7–24`, `vite.config.ts:46–49`, `vite.config.ts:109–116`; output build `dist/assets/index-DSVB9JS2.js` (baris 1) & `dist/assets/vendor-pdf-NXkVsNRo.js` (`export { s as i, ... }`).
- **Bukti Teknis:**
  - `index-DSVB9JS2.js` memiliki top-level static import: `import{i as P}from"./vendor-pdf-NXkVsNRo.js";` dan memanggil `P(` sebanyak **24 kali** (helper preload untuk lazy dynamic import).
  - `EXCLUDED_PRECACHE_PATTERNS` memuat `'vendor-pdf'`, sehingga `precacheCoreShellPlugin` menghapus `/assets/vendor-pdf-NXkVsNRo.js` (`431.606 B`) dari `CORE_SHELL_ASSETS` tanpa error.
- **Dampak:**
  - **Cold-start offline gagal total** jika `vendor-pdf-NXkVsNRo.js` belum sempat di-cache secara runtime (layar kosong / error load ES module).
  - Bahkan saat online, setiap pengguna tetap mengunduh `431 KB` chunk PDF pada muatan awal karena preload helper berada di chunk yang sama dengan `jspdf`.
- **Rekomendasi:**
  - Pisahkan modul preload helper Vite/Rolldown keluar dari `vendor-pdf` (mis. audit `manualChunks` / `advancedChunks` Rolldown sehingga hanya `jspdf` murni yang masuk `vendor-pdf` dan preload helper berada di `rolldown-runtime` atau chunk kecil tersendiri), **DAN** tambahkan validasi pasca-build yang **menggagalkan build** bila ada *static import* milik entrypoint yang tidak tercakup di `CORE_SHELL_ASSETS`.
- **Status Verifikasi:** **TERBUKTI DARI HASIL BUILD (BELUM DIPERBAIKI).**

### **NW-10 — Jendela Async Kecil pada Pemeriksaan Perubahan Sesi (`sessionChangedOnHttp`) di `flushQueue`**
- **Tingkat Risiko:** **Rendah**
- **File dan Lokasi Kode:** `src/utils/offlineSync.ts:843–885`.
- **Bukti Teknis:** `const sessionChangedOnHttp = normalizeUsername(context.username) !== me;` dievaluasi di baris 843 **sebelum** `await readJsonSafely(res)` di baris 846 (cabang `401`/`403`) dan baris 865 (cabang `permanent_4xx`).
- **Dampak:** Jika pengguna berganti akun tepat saat `res.json()` sedang diproses pada respons `401`/`403` atau `4xx` ke-5, `auth-expired` atau iterasi FIFO berikutnya berpotensi memakai nilai `sessionChangedOnHttp` yang sudah basi.
- **Rekomendasi:** Evaluasi ulang `normalizeUsername(context.username) !== me` setelah `await readJsonSafely(res)`.
- **Status Verifikasi:** **TERIDENTIFIKASI STATIS (BELUM DIPERBAIKI).**

### **NW-11 — `transientRetryCounts` In-Memory Reset Setelah Reload & Nilai Balik `saveOfflineQueue` di `updateQueue` Diabaikan**
- **Tingkat Risiko:** **Rendah / Informasional**
- **File dan Lokasi Kode:** `src/utils/offlineSync.ts:74, 484–514`.
- **Bukti Teknis:** `transientRetryCounts` hanya disimpan di memori (bukan di `QUEUE_KEY`), sedangkan `updateQueue()` tidak memeriksa nilai balik boolean `saveOfflineQueue(latest)`.
- **Dampak:** Setelah reload browser dan lewatnya `nextRetryAt`, eskalasi backoff `429`/`5xx`/timeout dimulai kembali dari `15s` (bukan meneruskan tangga 1m/5m/15m/30m). Bila `localStorage` penuh saat menyimpan backoff, tidak ada data hilang, tetapi item dapat dicoba ulang lebih cepat dari jadwal.
- **Rekomendasi:** Dapat diterima sementara demi menjaga kompatibilitas skema `OfflineActionItem`; bila eskalasi lintas reload diinginkan di masa depan, pertimbangkan field opsional baru dengan migrasi kompatibel mundur.
- **Status Verifikasi:** **TERIDENTIFIKASI STATIS.**

### **NW-12 — Sisa Pola Role Sekunder di Luar 3 Titik Target Wave 1A**
- **Tingkat Risiko:** **Rendah** (untuk `Api.gs:2206` & `3587–3599`); **Sedang** (untuk `Code.gs:1414` bila pernah dipanggil tanpa `session` valid).
- **File dan Lokasi Kode:** `Api.gs:2206` (`normalizeRoleGas_(rowData[3] || session.role)`), `Api.gs:3587–3595` (`isPencatatSession_`, `isNonAdminSession_` menggunakan perbandingan string mentah bukan `normalizeRoleGas_`), `Code.gs:1414` (`var isAdminActor = !session || String(session.role || "").toLowerCase() === "admin";`).
- **Bukti Teknis:** Ditemukan lewat pencarian menyeluruh `grep` lintas 4 file GAS.
- **Dampak:** Baris `Api.gs:2206` tidak fail-closed jika kolom role di `USERS` kosong; `Code.gs:1414` memperlakukan `session` kosong sebagai admin actor pada pengecekan keberadaan pelanggan saat revisi pembayaran (jalur API publik tetap melewati `requireAuth(token, "admin")`, tetapi jalur internal tidak fail-closed).
- **Rekomendasi:** Rapikan pada Wave 1B atau gelombang hardening backend berikutnya menggunakan `normalizeRoleGas_` secara menyeluruh dan hapus asumsi `!session` sebagai admin.
- **Status Verifikasi:** **TERIDENTIFIKASI STATIS (BELUM DIPERBAIKI).**

### **NW-13 — `parseValidTanggalMonthKey_` Belum Memvalidasi Rentang Waktu `HH:mm:ss`**
- **Tingkat Risiko:** **Rendah**
- **File dan Lokasi Kode:** `Api.gs:3325–3348, 3393–3410`.
- **Bukti Teknis:** Simulasi Node `vm` menunjukkan input `"2026-12-25 25:99:99"` tetap lolos sebagai `MONTH_KEY="2026-12"` karena validasi hanya memeriksa `year`, `month`, dan `day`.
- **Dampak:** String jam tidak valid dapat tersimpan di kolom tanggal transaksi meski bulan/tahunnya sah.
- **Rekomendasi:** Tambahkan pengecekan opsional rentang jam (`0..23`), menit (`0..59`), dan detik (`0..59`) bila grup waktu hadir.
- **Status Verifikasi:** **TERBUKTI MELALUI SIMULASI VM (BELUM DIPERBAIKI).**

### **NW-14 — Risiko `clients.claim()` Menghapus `air-assets-v4` Saat Tab Lama Masih Aktif**
- **Tingkat Risiko:** **Sedang (Transisi Rilis)**
- **File dan Lokasi Kode:** `public/sw.js:55–65`.
- **Bukti Teknis:** `activate` menghapus seluruh cache `air-*` lama (`air-assets-v4`) dan memanggil `self.clients.claim()`.
- **Dampak:** Saat pengguna memiliki tab lama terbuka (referensi chunk hash `v4`) lalu SW `v5` aktif (mis. setelah semua tab ditutup/dibuka ulang atau `SKIP_WAITING`), tab yang masih memegang HTML lama dapat gagal mengambil lazy chunk `v4`.
- **Rekomendasi:** Pastikan `NW-09` diselesaikan terlebih dahulu dan uji skenario transisi `v4 → v5` dengan dua tab terbuka pada browser nyata.
- **Status Verifikasi:** **TERIDENTIFIKASI STATIS.**

---

## 9. Regresi yang Ditemukan

- Tidak ada regresi pada **120 pengujian unit eksisting** (`coreLogic.test.ts` 130/130 lulus).
- Tidak ada regresi sintaks GAS (`node --check` 4 file lulus).
- Tidak ada perubahan rumus Google Sheets pada `buildInputMeterSyncRow_`.
- **Regresi/kegagalan fungsional pada target Wave 1A (`NW-01`):** Mekanisme `EXCLUDED_PRECACHE_PATTERNS` pada `vite.config.ts` masih membuat precache core shell kehilangan chunk wajib `vendor-pdf-NXkVsNRo.js` (`NW-09`). Regresi performa muatan awal (`vendor-pdf` terimpor statis oleh entrypoint) sudah ada dari `manualChunks` Vite/Rolldown namun tidak terdeteksi oleh implementasi maupun laporan Wave 1A.

---

## 10. Pemeriksaan Batas Perubahan

- **Keterbatasan Git:** Direktori `.git` **tidak tersedia** di workspace (`ls: cannot access '.git': No such file or directory`). Oleh sebab itu audit ini **tidak dapat membuktikan diff baris demi baris secara kriptografis melalui `git diff` / `git status`**.
- **Bukti yang tersedia:** Daftar 5 file allowlist (`vite.config.ts`, `public/sw.js`, `src/utils/offlineSync.ts`, `Api.gs`, `src/utils/__tests__/coreLogic.test.ts`) sesuai dengan dokumen `/audit/14-IMPLEMENTASI-WAVE-1A.md`. Pemeriksaan konten memastikan tidak ada implementasi Wave 1B (`T3-02`, `T4-01`, `T7-01`) atau Wave 1C (`NW-05`, `NW-06`, `NW-07`) yang masuk ke file-file terkait yang diperiksa.
- **Batas audit ini:** Tidak ada file aplikasi maupun `/audit/00`–`/audit/14` yang diubah. Hanya file laporan ini (`/audit/15-AUDIT-PASCAIMPLEMENTASI-WAVE-1A.md`) yang dibuat.

---

## 11. Temuan di Luar Wave 1A (Masih Terbuka — Tidak Disentuh)

| ID | Status | Bukti Singkat Saat Ini |
|---|---|---|
| **T3-02** | Terbuka (Wave 1B) | `replace-master` masih di `Api.gs:2647, 2751, 3065`; validasi menyeluruh pelanggan invalid sebelum tulis belum diterapkan |
| **T4-01** | Terbuka (Wave 1B) | `revisiPembayaranApi` (`Code.gs:1310`) dan `batalkanPembayaran` (`Code.gs:1548`) belum diperkuat snapshot kompensasi multi-sheet |
| **T7-01** | Terbuka (Wave 1B) | Divergensi `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` belum memiliki helper laporan read-only |
| **NW-05** | Terbuka (Wave 1C) | `SyncModal.tsx` memiliki `AbortController` (`214`, `439`) dengan timeout 30s namun belum memiliki abort-on-close / guard unmount menyeluruh |
| **NW-06** | Terbuka (Wave 1C) | `AuditLogView.tsx:177` memiliki `AbortController` namun tanpa timeout `setTimeout`; `App.tsx` belum diaudit ulang penuh untuk timeout fetch |
| **NW-07** | Deferred (keputusan pemilik) | `allowClosedPeriod` tetap aktif di `PaymentRevisionModal.tsx`, `RiwayatPembayaranView.tsx`, `App.tsx`, dan fail-closed di `Api.gs:358, 4005, 4012`; belum diaktifkan di Dashboard |

---

## 12. Keterbatasan Audit & Risiko Runtime

1. **Tanpa `.git`:** Tidak dapat melakukan `git diff` atau memastikan secara mutlak bahwa tidak ada file lain di luar 5 file allowlist yang pernah berubah sebelum sesi audit ini.
2. **Belum ada uji perangkat Android 9 Pie:** Kompatibilitas CSS Tailwind v4 dan WebView/Chrome 69–7x belum terverifikasi.
3. **Belum ada uji perangkat Android 14:** Siklus install/background/resume PWA dan Web Locks lintas tab belum terverifikasi.
4. **Belum ada uji cold-start offline Service Worker nyata:** Meskipun `NW-09` sudah terbukti secara statis dari graf bundle, perilaku fallback cache nyata di browser tetap harus diuji setelah `NW-09` diperbaiki.
5. **Belum ada uji Google Apps Script & Google Sheets nyata:** Validasi `Api.gs` baru berupa `node --check` dan simulasi VM terisolasi (tanpa `SpreadsheetApp`, `DriveApp`, `LockService`, atau `CacheService` asli).

---

## 13. Rekomendasi

1. **Prioritas #1 — Perbaiki `NW-09` (pemblokir Wave 1A):**
   - Ubah konfigurasi `manualChunks` / `codeSplitting` di `vite.config.ts` agar Vite/Rolldown preload helper **tidak** ditempatkan di dalam `vendor-pdf` (sehingga `index-*.js` tidak mengimpor `vendor-pdf` secara statis), dan tambahkan assertion pasca-build di `precacheCoreShellPlugin` yang **menggagalkan build** jika masih ada static import entry chunk yang tidak masuk `CORE_SHELL_ASSETS`.
   - Setelah diperbaiki, jalankan ulang audit pascaimplementasi khusus `NW-01`/`NW-09` sebelum melanjutkan ke Wave 1B.
2. **Perbaikan kecil opsional bersamaan:**
   - Evaluasi ulang `sessionChangedOnHttp` setelah `await readJsonSafely(res)` di `src/utils/offlineSync.ts` (`NW-10`).
   - Tambahkan validasi rentang `HH:mm:ss` di `parseValidTanggalMonthKey_` (`NW-13`).
   - Tambahkan tes Vitest eksplisit untuk HTTP `408`, `500`, dan `TimeoutError`.
3. **Lanjutan sesuai urutan (setelah `NW-09` lulus):**
   - Wave 1B (`T3-02`, `T4-01`, `T7-01` read-only, plus rapikan `NW-12`).
   - Wave 1C (`NW-05`, `NW-06`; `NW-07` tetap nonaktif sesuai keputusan pemilik).
   - Uji runtime nyata: cold-start offline PWA, transisi SW `v4 → v5`, **Android 9 Pie**, **Android 14**, dan staging Google Sheets/Apps Script.

---

## 14. Kesimpulan Akhir

**PUTUSAN: `C. GAGAL / PERLU PERBAIKAN`**

Implementasi `NW-02`, `NW-03`, `NW-04`, dan `NW-08` pada dasarnya sudah baik dan terverifikasi dengan catatan risiko rendah. Namun **`NW-01` gagal pada verifikasi graf bundle aktual** akibat temuan kritis **`NW-09`**: `index-DSVB9JS2.js` memiliki *static top-level import* ke `vendor-pdf-NXkVsNRo.js` (`431.606 B`), sedangkan `vite.config.ts` membuang `vendor-pdf` dari `CORE_SHELL_ASSETS`. Selama masalah ini belum diperbaiki, Wave 1A belum aman untuk dinyatakan lulus atau dilanjutkan ke deployment/Wave 1B.

---

*Laporan audit independen STRICT READ-ONLY disimpan di `/audit/15-AUDIT-PASCAIMPLEMENTASI-WAVE-1A.md`. Tidak ada kode, konfigurasi, data, maupun dokumen audit sebelumnya yang diubah. Berhenti di sini dan menunggu persetujuan eksplisit pemilik proyek untuk langkah perbaikan `NW-09` atau tahap berikutnya.*
