# 11 — LAPORAN FINAL AUDIT MENYELURUH AIR MANAGEMENT SYSTEM (AMS)

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository Acuan:** `https://github.com/agussn17/Ams/`
- **Domain Produksi:** `https://banyu-ams.pages.dev/`
- **Target Perangkat:** Android 9 Pie, Android 14, Chrome Desktop
- **Tanggal Penyelesaian Audit:** 25 Desember 2026
- **Mode Audit:** **STRICT READ-ONLY** — tidak ada kode aplikasi, konfigurasi, Google Apps Script, data Google Sheets, Git commit/push, maupun deployment yang diubah. Seluruh hasil disimpan dalam `/audit/`.

> **Pernyataan Batasan & Keamanan:** Laporan ini menyajikan hasil audit statis kode sumber, pemeriksaan konfigurasi, audit dependensi (`bun audit v1.4.5`), serta eksekusi *read-only* `tsc --noEmit`, `vitest run`, dan `vite build` (ke direktori sementara). **Tidak ada sistem perangkat lunak yang dapat dinyatakan 100% aman atau 100% bebas bug.** Verifikasi perilaku nyata pada perangkat Android 9/14, jaringan seluler tidak stabil, Google Apps Script staging, serta header produksi tetap memerlukan pengujian runtime sesuai checklist Bagian 6.

---

## 1. Ringkasan Eksekutif & Status Kesiapan Rilis

### Putusan Kesiapan Rilis
**`LAYAK TERBATAS — PERLU PERBAIKAN PRIORITAS (WAVE 1) & UJI PERANGKAT NYATA`**

- **Tidak ditemukan temuan `KRITIS` (`0`)** yang memblokir sistem secara darurat (tidak ada hardcoded secret/API key, tidak ada sink XSS, tidak ada `doGet` yang membocorkan token/data, seluruh 31/31 action frontend selaras dengan backend GAS, dan `116/116` unit test lulus).
- Namun ditemukan **`15` entri temuan `TINGGI`** *(setara **`13` akar masalah unik**)* yang berdampak pada:
  1. **Keandalan sinkronisasi offline & tutup periode** (`T10-01`, `T10-02`, `T9-01`, `T16-01`),
  2. **Risiko *partial write* / kehilangan data pada operasi tulis backend GAS** (`T3-01`, `T3-02`, `T3-03`, `T4-01`, `T5-01`, `T7-01`),
  3. **Eskalasi hak akses default & validasi URL transport** (`T2-01`, `T14-01`),
  4. **Kesiapan offline PWA & kompatibilitas Android 9** (`T12-01`, `T12-05` + verifikasi empiris `T15-01`: CSS hasil build Tailwind v4 mengandung `5 @layer` dan `320 color-mix(`).
- Disarankan menyelesaikan **Wave 1** (daftar di Bagian 5) dan menjalankan **Checklist Uji Runtime** (Bagian 6) pada staging & perangkat Android 9 Pie sebelum mengandalkan aplikasi untuk operasional lapangan berskala penuh.

---

## 2. Statistik Eksak Seluruh Temuan (Tahap 1–16)

| Tahap | Nama Tahap | Dokumen | Total | Kritis | Tinggi | Sedang | Rendah | Info |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | Inventarisasi Struktur Repository & Konfigurasi | `01-STRUKTUR-REPOSITORY.md` | 7 | 0 | 0 | 2 | 4 | 1 |
| 2 | Audit Autentikasi dan Keamanan | `02-AUTENTIKASI-KEAMANAN.md` | 11 | 0 | 1 | 5 | 4 | 1 |
| 3 | Audit `Api.gs` | `03-AUDIT-BACKEND.md` (I) | 14 | 0 | 3 | 5 | 5 | 1 |
| 4 | Audit `Code.gs` | `03-AUDIT-BACKEND.md` (II) | 12 | 0 | 1 | 5 | 5 | 1 |
| 5 | Audit `Setup.gs` | `03-AUDIT-BACKEND.md` (III) | 10 | 0 | 1 | 4 | 4 | 1 |
| 6 | Audit `Migrasi.gs` | `03-AUDIT-BACKEND.md` (IV) | 8 | 0 | 0 | 2 | 5 | 1 |
| 7 | Audit Google Sheets dan Integritas Database | `04-INTEGRITAS-GOOGLE-SHEETS.md` | 8 | 0 | 1 | 3 | 3 | 1 |
| 8 | Audit Seluruh Modul Bisnis | `05-AUDIT-MODUL-BISNIS.md` | 10 | 0 | 0 | 5 | 4 | 1 |
| 9 | Audit Frontend React & TypeScript | `08-AUDIT-FRONTEND.md` | 12 | 0 | 1 | 5 | 5 | 1 |
| 10 | Audit Offline dan Sinkronisasi | `06-OFFLINE-SINKRONISASI.md` (I) | 11 | 0 | 2 | 5 | 3 | 1 |
| 11 | Audit Penyimpanan Foto Offline | `06-OFFLINE-SINKRONISASI.md` (II) | 9 | 0 | 0 | 4 | 4 | 1 |
| 12 | Audit PWA dan Kompatibilitas Android | `07-PWA-ANDROID.md` | 9 | 0 | 2 | 3 | 3 | 1 |
| 13 | Audit Performa dan Stabilitas | `09-PERFORMA-STABILITAS.md` | 8 | 0 | 0 | 4 | 3 | 1 |
| 14 | Audit Keamanan Lanjutan | `02-AUTENTIKASI-KEAMANAN.md` (II) | 9 | 0 | 1 | 4 | 3 | 1 |
| 15 | Audit Pengujian | `10-PENGUJIAN.md` (I) | 8 | 0 | 1 | 3 | 3 | 1 |
| 16 | Audit Integrasi Seluruh Sistem | `10-PENGUJIAN.md` (II) | 7 | 0 | 1 | 3 | 2 | 1 |
| **TOTAL** | **16 Tahap Teknis (+ Tahap 17 Laporan Final)** | **12 file di `/audit/`** | **153** | **0** | **15** | **62** | **60** | **16** |

- **Total temuan perbaikan (di luar `INFORMASI`):** **`137`** (`0 Kritis`, `15 Tinggi`, `62 Sedang`, `60 Rendah`).
- **Distribusi status verifikasi (153 entri):** **`151` `TERBUKTI DARI KODE`**, **`2` `PERLU PENGUJIAN RUNTIME`** (`T11-07`, `T12-05`).
- **Catatan koreksi konsolidasi:** `T15-01` adalah verifikasi empiris build untuk `T12-05`, dan `T16-01` adalah sintesis rantai integrasi dari `T10-01` + `T10-02` + `T10-03` + `T12-01` (sehingga terdapat **13 akar masalah unik `TINGGI`**).

---

## 3. Daftar Lengkap Temuan `TINGGI` (15 Entri / 13 Akar Masalah Unik)

| ID | Tahap | Lokasi Utama | Ringkasan Masalah | Inti Rekomendasi |
|---|---|---|---|---|
| `T2-01` | 2 | `Api.gs:3458–3463`, `src/utils/auth.ts:146–151` | Normalisasi role *fail-open* ke `petugas` (punya izin pembayaran), bukan *least-privilege* `pencatat`. | Ubah default ke `pencatat` atau tolak login/request untuk role tak dikenal. |
| `T3-01` | 3 | `Api.gs` (`syncAllData` `append-missing`) | Pemotongan tunggakan dari array `transactions` tanpa cek periode/validasi nominal penuh & risiko *partial write*. | Validasi periode, nominal integer `>= 0`, dan susun urutan tulis aman/idempoten. |
| `T3-02` | 3 | `Api.gs` (`syncAllData` `replace-master`) | `clearContent()` dilakukan sebelum validasi & unggah foto Drive selesai — risiko sheet kosong/foto terhapus saat gagal. | Validasi & siapkan seluruh data/foto terlebih dahulu; ganti isi sheet hanya setelah siap. |
| `T3-03` | 3 | `Api.gs` (`approveRevisionRequestApi_`) | `allowClosedPeriod` otomatis selalu `true` karena prefix Admin; status `APPROVED` ditulis sesudah mutasi utama. | Teruskan kebijakan `allowClosedPeriod` eksplisit dari UI & tangani retry idempoten. |
| `T4-01` | 4 | `Code.gs` (`revisiPembayaranApi`, `batalkanPembayaran`) | Log `RIWAYAT`/cache idempotensi ditulis sebelum update `PEMBAYARAN`/`DATA PELANGGAN`/`INPUT METER` tanpa *self-healing retry*. | Urutkan mutasi aman atau tambahkan pemulihan otomatis saat retry seperti `prosesPembayaran`. |
| `T5-01` | 5 | `Setup.gs` (`resetTotalDenganKonfirmasi`, `setupSemuaSheetInternal_`) | Operasi reset/setup berjalan tanpa `LockService` — risiko race dengan trafik Web App & *partial reset*. | Bungkus dengan `LockService.getScriptLock()` + penanganan gagal rapi. |
| `T7-01` | 7 | `Code.gs` & `Api.gs` | Dual-write `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` (urutan kolom berbeda) tanpa rekonsiliasi otomatis; `Api.gs` hanya membaca `RIWAYAT`. | Tetapkan `RIWAYAT PEMBAYARAN` sebagai *single source of truth* & tambahkan cek rekonsiliasi. |
| `T9-01` | 9 | `SyncModal.tsx`, `App.tsx:2005–2049` | Pull/Push tanpa `AbortController`/timeout (mengunci modal); `handleApplySyncedData` tanpa cek `isSameActiveAsyncSession`. | Tambah timeout & validasi sesi sebelum menimpa state. |
| `T10-01` | 10 | `src/utils/offlineSync.ts:604–609, 739–745` | `fetch` tanpa timeout (risiko deadlock Web Lock `'air-offline-flush'`); `res.ok` tak dicek sehingga HTTP 5xx mengarantina aksi valid ke `DEAD_KEY`. | Tambah `AbortController` (15–20s) dan klasifikasi HTTP 5xx sebagai *retryable*. |
| `T10-02` | 10 | `src/App.tsx:5759–5769` | `handleConfirmRollover` memanggil `sendOrQueueActionWithResult` tanpa `allowQueue: false` — risiko `rolloverPeriod` tereksekusi otomatis di latar. | Setel `allowQueue: false` untuk aksi `rolloverPeriod`. |
| `T12-01` | 12 | `public/sw.js:5–13, 45–55` | SW tidak mem-precache app shell `/assets/*` & langsung menghapus cache lama saat `activate` — risiko gagal cold-start offline. | Precache app shell inti saat `install` (kecualikan `vendor-excel`/`vendor-pdf`) & kelola pembersihan versi aman. |
| `T12-05` / `T15-01` | 12 & 15 | `vite.config.ts:15`, `package.json:23,29` | **Terbukti dari build:** CSS Tailwind v4 memuat **`5 @layer`** (Chrome 99+) & **`320 color-mix(`** (Chrome 111+) vs target JS `chrome69`. | Uji visual pada Chrome Android 9 bawaan (≤ 110); sediakan fallback warna atau tetapkan versi minimum Chrome resmi. |
| `T14-01` | 14 | `SyncModal.tsx:134–140`, `App.tsx` (17 titik + `handleImportJson`), `offlineSync.ts`, `photoLoader.ts` | Validasi URL memakai `/^https?:\/\//i`, belum memakai `isValidGasWebAppUrl` (CSP `connect-src` melindungi produksi). | Terapkan `isValidGasWebAppUrl` di seluruh titik simpan URL & helper `gasPostJson` terpusat. |
| `T16-01` | 16 | `offlineSync.ts`, `App.tsx`, `public/sw.js` | **Sintesis rantai integrasi:** `T10-01` + `T10-02` + `T10-03` + `T12-01` menciptakan risiko kegagalan sistemik saat sinyal lapangan buruk. | Selesaikan sebagai satu paket perbaikan Wave 1. |

---

## 4. Ringkasan Kekuatan & Kontrol Positif yang Sudah Terbukti

- **Keamanan & Autentikasi:** 0 sink XSS (`dangerouslySetInnerHTML`/`innerHTML`/`eval`), 0 hardcoded API key/password/URL produksi, `doGet` menolak token & aksi baca data via URL, identitas petugas/kasir diambil dari sesi server, anti-timing & anti-username-enumeration dasar, hash token sesi di server (`AIR_SES_`), proteksi Admin terakhir, rotasi token saat ganti password, redaksi audit/backup `USERS`, seluruh link `target="_blank"` memakai `rel="noopener noreferrer"`, CSP `script-src 'self'` ketat, dan Service Worker mem-bypass seluruh request GAS.
- **Integritas Bisnis & Data:** 31/31 `action` frontend cocok persis dengan `Api.gs`; `API_VERSION = 2 === REQUIRED_API_VERSION = 2`; `prosesPembayaran` memvalidasi metode, nominal integer `> 0`, backdate offline maks 7 hari, cek periode, dan menghitung ulang saldo dari sheet `DATA PELANGGAN`; tarif baris dibekukan saat tarif default berubah; skema 10 sheet inti + 3 arsip konsisten lintas 5 file; `LockService` + `finally` di `doPost`.
- **Offline, Media & Performa:** Kepemilikan antrean per akun + fail-closed + Web Lock flush, penyimpanan foto terpisah di IndexedDB dengan kompresi 800px/JPEG 0.65/400 KB & magic bytes check, keseimbangan `addEventListener`/`removeEventListener` **1:1** di seluruh `src/` (0 bocor), `manualChunks` + 9 view & 5 modal `React.lazy` + dynamic import Excel/PDF/`*.gs?raw`, initial load ramping (`767.74 kB` raw / `206.70 kB` gzip).
- **Verifikasi Otomatis Lulus:** `tsc --noEmit` (**0 error**), `vitest run` (**`116/116` tests passed** dalam `542ms`), `vite build` (**sukses** dalam `3.88s`).

---

## 5. Peta Jalan Perbaikan Prioritas

### Wave 1 — Stabilitas Operasional, Integritas Data & Keamanan Kritis (Sebelum Skala Penuh)
1. **Transport & Antrean Offline (`T10-01`, `T10-02`, `T10-03`, `T9-01`, `T14-01`, `T16-03`):**
   Buat satu helper `gasPostJson()` terpusat dengan `isValidGasWebAppUrl`, `AbortController`/timeout (15–20s), cek `res.ok` (5xx → *retryable*), dan dispatch `auth-expired`. Setel `allowQueue: false` pada `rolloverPeriod`, panggil `flushOfflineActions` saat `runVersionCheck` mendeteksi antrean pending, dan tambahkan guard `isSameActiveAsyncSession` pada `handleApplySyncedData`.
2. **RBAC Default & Backend Atomisitas (`T2-01`, `T3-01`, `T3-02`, `T3-03`, `T4-01`, `T5-01`):**
   Ubah default `normalizeRoleGas_`/`normalizeUserRole` ke *least-privilege* (`pencatat` atau tolak login); tambahkan `LockService` di `Setup.gs` reset/setup; validasi & siapkan data sebelum `clearContent()` di `replace-master`; perketat *self-healing retry* di `revisiPembayaranApi`/`batalkanPembayaran`; dan perbaiki `allowClosedPeriod` di `approveRevisionRequestApi_`.
3. **PWA Cold-Start & Kompatibilitas Android 9 (`T12-01`, `T12-02`, `T12-05`, `T15-01`):**
   Precache *app shell* inti (bukan `vendor-excel`/`vendor-pdf`) + mekanisme update SW (`skipWaiting`/`updatefound` banner); uji visual nyata di Android 9 Chrome bawaan dan tentukan fallback CSS atau versi minimum Chrome resmi.

### Wave 2 — Akurasi Bisnis, Konsistensi Skema & UX Lapangan
1. **Rekonsiliasi Kas & Validasi Input (`T4-03`, `T8-01..03`, `T8-05`, `T9-05`, `T9-06`, `T16-02`):**
   Bakukan definisi `Tunai` vs `Tunai + Transfer`; hapus `konfirmasiSelisihBesar` otomatis; tunggu hasil server sebelum menampilkan sukses/menutup modal; ganti `Number(input) || 0` & tambah `Number.isInteger`.
2. **Skema Sheets, Formula & Ekspor (`T4-05`, `T5-02`, `T7-01..04`, `T14-03`, `T14-04`, `T16-04`):**
   Selaraskan pemisah formula sesuai locale spreadsheet; jadikan `RIWAYAT PEMBAYARAN` sumber utama; lengkapi `appsScriptCode.ts` (`A:L` & batal/penyesuaian) dan `sheetGenerator.ts`; seragamkan regex formula `/^[ \t\r\n]*[=+\-@]/`; tambah validasi skema `handleImportJson`.
3. **Media Offline & Dead-Letter (`T10-04..06`, `T11-01..04`, `T2-03..05`):**
   Tambah `actionId` di `executeSaveMeter`, jadwalkan cleanup foto yatim saat `failed`/`QUEUE_FULL`, hapus double-probe Drive publik untuk foto `PRIVATE`, sediakan pratinjau/konfirmasi sebelum hapus dead-letter, tambah timeout `LoginView`, dan tangani multi-tab `STORAGE_KEY_CURRENT_USER` + lock indeks sesi.

### Wave 3 — Hardening, Performa & Kematangan Engineering
1. **Performa & Penyimpanan (`T13-01..06`, `T11-06`):** Evaluasi interval polling `getVersion` (8s → 20–30s atau adaptif visibilitas), beri peringatan saat `safeSetLocalStorage` gagal, memoisasi `LaporanView`/`DashboardView`, kurangi cache foto memori ke LRU lebih kecil, dan hormati `saveData` pada `prefetchViews`.
2. **Keamanan & Dependensi (`T2-02`, `T14-02`, `T14-05`, `T14-07`, `T14-08`):** Perbarui dokumentasi hashing backend (iterated HMAC-SHA256), pantau pembaruan `uuid` (`exceljs`), batasi field finansial role `pencatat` bila tak dibutuhkan UI, tambah `object-src 'none'`/`upgrade-insecure-requests`/verifikasi HSTS, dan opsional kecualikan `webAppUrl` dari JSON backup.
3. **Pengujian & Refaktor (`T1-04..06`, `T15-02..07`):** Tambah cek sintaks `*.gs` & laporan `bun audit` moderate di CI, tambah *code coverage*, smoke E2E Playwright, unit test `sheetGenerator`/`photoLoader`/`appsScriptCode`, serta pecah helper murni keluar dari `src/App.tsx` & `coreLogic.test.ts`.

---

## 6. Checklist Pengujian Runtime Wajib (Sebelum Rilis Penuh)

- [ ] **Android 9 Pie (Chrome/WebView bawaan ≤ 110 & Chrome terbaru):**
  - Verifikasi visual warna, kontras, modal, dan tema terang/gelap terhadap CSS `@layer` & `color-mix(` (`T12-05`/`T15-01`).
  - Instal PWA → buka offline (*cold-start*) → pindah seluruh tab utama & modal.
  - Uji kamera & unggah foto: orientasi EXIF, kompresi ≤ 400 KB, format JPEG/HEIC, dan fallback saat IndexedDB diblokir (`T11-07`).
  - Uji sinyal putus-nyambung saat login, `saveMeter`, `processPayment`, `rolloverPeriod`, dan `SyncModal` pull/push.
- [ ] **Android 14:**
  - Verifikasi `beforeinstallprompt`/mode standalone, persistensi sesi 24 jam setelah app ditutup OS, notifikasi update SW, dan kinerja RAM pada 50+ foto meter.
- [ ] **Chrome Desktop:**
  - Uji multi-tab (ganti akun / ganti password di Tab A → cek reaksi Tab B, `T2-04`).
  - Uji ekspor PDF, Excel tunggal & multi-bulan, CSV Audit Log (buka di Excel/LibreOffice/Google Sheets untuk memastikan tidak ada `#ERROR!` maupun formula injection).
  - Uji backup JSON → restore → `syncAllData` (`append-missing` dan `replace-master`).
- [ ] **Staging Google Apps Script & Google Sheets:**
  - Verifikasi header respons HTTP aktual di `https://banyu-ams.pages.dev/` (CSP, HSTS, `Cache-Control`).
  - Uji locale spreadsheet (Indonesia vs US/English) terhadap formula `;` (`T4-05`/`T5-02`).
  - Uji kuota/eksekusi paralel (login bersamaan multi-device `T2-03`, `saveMeter` + `processPayment` serentak, rollover dengan `PENDING`, dan HTTP 5xx simulasi).
  - Uji migrasi `migrasiV2(true)` & `migrasiV2(false)` pada salinan spreadsheet lama.

---

## 7. Indeks Lengkap Seluruh Dokumen Audit (`/audit/`)

1. `audit/00-INDEX-AUDIT.md` — Indeks utama, progres `17/17` (100%), dan ringkasan 153 entri temuan.
2. `audit/01-STRUKTUR-REPOSITORY.md` — Tahap 1: Struktur repo, konfigurasi, lockfile, dependensi, dan inventarisasi.
3. `audit/02-AUTENTIKASI-KEAMANAN.md` — Tahap 2 (Autentikasi/Sesi/RBAC) & Tahap 14 (Keamanan Lanjutan & `bun audit`).
4. `audit/03-AUDIT-BACKEND.md` — Tahap 3 (`Api.gs`), Tahap 4 (`Code.gs`), Tahap 5 (`Setup.gs`), & Tahap 6 (`Migrasi.gs`).
5. `audit/04-INTEGRITAS-GOOGLE-SHEETS.md` — Tahap 7: Skema 10 sheet inti + 3 arsip, dual-write, `appsScriptCode.ts`, `sheetGenerator.ts`.
6. `audit/05-AUDIT-MODUL-BISNIS.md` — Tahap 8: Modal bisnis, rekonsiliasi, revisi, rollover, `periodReports`, `bulkParser`, `formatters`.
7. `audit/06-OFFLINE-SINKRONISASI.md` — Tahap 10 (Offline & Sync Queue) & Tahap 11 (Penyimpanan Foto Offline).
8. `audit/07-PWA-ANDROID.md` — Tahap 12: Service Worker, manifest, CSP, ikon, polyfill, Android 9/14.
9. `audit/08-AUDIT-FRONTEND.md` — Tahap 9: 9 views, komponen inti, hooks, modal, CSS/tema, PDF.
10. `audit/09-PERFORMA-STABILITAS.md` — Tahap 13: Polling, storage, memoisasi, listener/timer, code-splitting.
11. `audit/10-PENGUJIAN.md` — Tahap 15 (`tsc`, `vitest`, `vite build`, CSS compat) & Tahap 16 (Integrasi Lintas Lapisan).
12. `audit/11-LAPORAN-FINAL.md` — **Tahap 17: Laporan Final Eksekutif & Teknis (dokumen ini).**

---

**Audit selesai `17 / 17` tahap (100%) dalam mode STRICT READ-ONLY.**
