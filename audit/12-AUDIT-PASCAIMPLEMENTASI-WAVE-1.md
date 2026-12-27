# LAPORAN AUDIT PASCAIMPLEMENTASI WAVE 1 — AIR MANAGEMENT SYSTEM (AMS)

## 1. IDENTITAS AUDIT
- **Nama proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository acuan:** `https://github.com/agussn17/Ams/`
- **Domain produksi:** `https://banyu-ams.pages.dev/`
- **Tanggal audit:** 25 Desember 2026
- **Mode audit:** **STRICT READ-ONLY** (tidak ada file kode, konfigurasi, data, Google Sheets, atau deployment yang diubah)
- **File diperiksa:** `src/utils/offlineSync.ts`, `src/components/modals/SyncModal.tsx`, `src/utils/photoLoader.ts`, `src/utils/auth.ts`, `src/components/LoginView.tsx`, `src/App.tsx`, `src/utils/formatters.ts`, `src/components/views/AuditLogView.tsx`, `src/main.tsx`, `src/utils/__tests__/coreLogic.test.ts`, `vite.config.ts`, `public/sw.js`, `public/init.js`, `public/manifest.webmanifest`, `public/_headers`, `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`
- **Daftar file yang berubah pada Wave 1 (berdasarkan konteks, tidak ada `.git` di workspace untuk `git diff`):** 12 file diedit (`auth.ts`, `photoLoader.ts`, `LoginView.tsx`, `offlineSync.ts`, `SyncModal.tsx`, `Api.gs`, `Code.gs`, `Setup.gs`, `sw.js`, `vite.config.ts`, `App.tsx`, `coreLogic.test.ts`); `main.tsx` tidak diedit.

> **Catatan keterbatasan audit:** Workspace tidak memiliki direktori `.git`, sehingga audit memverifikasi **kode aktual saat ini** (bukan `git diff` baris-per-baris), hasil build sementara di `/tmp/ams-post-w1-dist` (sudah dihapus kembali), `tsc --noEmit`, `vitest run`, dan `node --check` pada 4 file `.gs`.

---

## 2. RINGKASAN EKSEKUTIF

| Kategori Status | Jumlah | Ringkasan |
|---|---:|---|
| **SELESAI** | **4** | `T2-01` (inti normalisasi role — dengan catatan minor 2 baris sisa), `T10-02` (`rolloverPeriod` tidak bisa antre), `T10-03` (pemicu flush saat cek versi — perlu backoff untuk 4xx), `T5-01` (`ScriptLock` di `Setup.gs`) |
| **SEBAGIAN SELESAI** | **6** | `T10-01` (timeout & validasi URL selesai, namun HTTP 4xx tanpa backoff), `T9-01` & `T14-01` (validasi URL & timeout SyncModal/photoLoader/LoginView selesai, namun fetch di `App.tsx`/`AuditLogView.tsx` belum bertimeout & modal tertutup masih mounted), `T3-01` (validasi nominal selesai, namun `txMonthKeySync` kosong fail-open & partial write), `T3-02` (prebuild sebelum `clearContent` selesai, namun `clearContent` → `setValues` tetap non-atomik), `T3-03` (backend fail-closed selesai, UI belum punya konfirmasi `allowClosedPeriod`), `T4-01` (urutan tulis diperbaiki, namun belum atomik/idempoten bila gagal setelah mutasi saldo) |
| **BELUM SELESAI** | **1** | `T7-01` (dual-write `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` masih sama seperti sebelumnya, di luar patch Wave 1) |
| **REGRESI / GAP BARU** | **1 (penting)** | `NW-01`: precache `sw.js` hanya memuat `index-*.js` & `index-*.css`, **tidak memuat** chunk dependensi statis (`vendor-react`, `vendor-icons`, `rolldown-runtime`) karena `modulePreload: false` |
| **PERLU PENGUJIAN RUNTIME** | **2** | Kompatibilitas CSS Tailwind v4 di **Android 9 Pie** & perilaku nyata PWA/SW/online-offline di **Android 14** & GAS terdeploy |

---

## 3. TABEL STATUS WAVE 1

| ID Temuan Lama | Nama Masalah | File Terkait | Bukti Sebelum Implementasi | Bukti Sesudah Implementasi | Status | Risiko Tersisa |
|---|---|---|---|---|---|---|
| **T2-01** | Normalisasi role fail-open ke `petugas` | `src/utils/auth.ts`, `Api.gs` | `normalizeUserRole` & `normalizeRoleGas_` mengembalikan `'petugas'` untuk role kosong/tidak dikenal; `deleteUserApi` memakai default `"petugas"` | `auth.ts:146-151` & `Api.gs:3502-3507` fallback ke `'pencatat'`; `Api.gs:1883` memakai `normalizeRoleGas_` | **SEBAGIAN SELESAI** | **2 baris sisa di `Api.gs`** (`1777` `updateUserApi` & `1905` `deleteUserApi`) masih memakai fallback `"petugas"`; `Api.gs:292` memakai blacklist `=== "pencatat"` alih-alih allowlist |
| **T10-01** | `offlineSync` URL longgar, tanpa timeout, 5xx HTML jadi dead-letter | `src/utils/offlineSync.ts` | `/^https?:\/\//i`, tanpa `AbortController`, tidak cek `res.ok` | Memakai `isValidGasWebAppUrl`, `fetchWithTimeout` 20s (`offlineSync.ts:13-28`), `isHttpErrorResponse` (`offlineSync.ts:30-33`) mencegah `NON_JSON_ATTEMPTS` naik | **SEBAGIAN SELESAI** | HTTP 4xx permanen (400/403/404/413) & 5xx sama-sama hanya `break;` tanpa backoff/batas retry; dikombinasikan polling 8s berisiko memukul server terus-menerus |
| **T10-02** | `rolloverPeriod` dapat masuk antrean offline | `src/utils/offlineSync.ts`, `src/App.tsx` | `handleConfirmRollover` memanggil `sendOrQueueActionWithResult` tanpa opsi larang antre | Opsi `{ allowQueue?: boolean }` di `offlineSync.ts:482-515`; `App.tsx:5737-5749` mengirim `{ allowQueue: false }` | **SELESAI** | Tidak ada di jalur UI `rolloverPeriod`; pastikan backend versi terbaru ikut terdeploy |
| **T10-03** | `runVersionCheck` menunda pull saat antrean ada tanpa memicu flush | `src/App.tsx` | Hanya set `pendingVersionPullRef.current = true` | `App.tsx:2684-2691` memanggil `void flushOfflineActions(activeUrl, activeToken)` saat `!hasInflightActions() && hasPendingOfflineActions()` | **SELESAI** (dengan catatan `NW-02`) | Jika item terdepan kena HTTP 4xx/5xx tanpa `nextRetryAt`, `runVersionCheck` akan mencoba kirim ulang tiap 8 detik |
| **T9-01 / T14-01** | Validasi URL longgar, status `connected` palsu, kurang timeout & session guard | `SyncModal.tsx`, `photoLoader.ts`, `LoginView.tsx`, `App.tsx`, `AuditLogView.tsx` | 17 cek `/^https?:\/\//i` di `App.tsx`, `getUsers` tanpa regex, backup JSON tanpa validasi, `SyncModal` set `connected` saat simpan URL, tanpa timeout | Seluruh `src/` **0** cek `/^https?:\/\//i` tersisa; `SyncModal.handleSaveUrl` validasi URL & tidak memalsukan `connected`; timeout ada di Login (15s), photoLoader (15s), offlineSync (20s), SyncModal (30s); `photoLoader` memicu `auth-expired` | **SEBAGIAN SELESAI** | 12+ `fetch()` langsung di `App.tsx` & `AuditLogView.tsx:184` belum bertimeout; `SyncModal` tetap *mounted* saat ditutup (`isOpen=false`) sehingga request lama masih bisa memanggil `onApplySyncedData` jika user belum logout |
| **T3-01** | `syncAllData` (`append-missing`) kurang validasi nominal & risiko potong tunggakan lintas periode | `Api.gs:2904-2995` | `Number(...) \|\| 0` tanpa cek integer/finite, tidak ada filter periode transaksi | Cek integer/non-negatif `bayarVal`, non-negatif/finite `sisaVal`, cek `txMonthKeySync === serverMonthKeySync` | **SEBAGIAN SELESAI** | Line `2943` **fail-open** bila `txMonthKeySync` kosong (`!txMonthKeySync` bernilai `true`); partial write tetap mungkin jika gagal di tengah loop potong `DATA PELANGGAN` |
| **T3-02** | `replace-master` menghapus isi sheet sebelum validasi & upload foto selesai | `Api.gs:2995-3090` | `clearContent()` dipanggil sebelum `cRows` & `mRows` (dan upload Drive) selesai dibangun | `cRows` dan `mRows` + upload Drive dibangun dulu di memori; bila error, foto baru dibersihkan dan sheet lama tidak tersentuh | **SEBAGIAN SELESAI** | Bila `clearContent()` sukses namun `setValues()` melempar exception, sheet tetap kosong (pemulihan manual dari backup Drive); `cRows` masih mengkoersi `NaN` `tunggakan` ke `0` (`LUNAS`) |
| **T3-03** | `approveRevisionRequestApi_` otomatis mengizinkan periode tertutup | `Api.gs:3862-3940`, `src/App.tsx:5528` | `allowClosedPeriod: combinedReason.length >= 15` (selalu `true` karena prefix Admin > 30 karakter) | `Api.gs:3927 & 3934` hanya menerima `data && data.allowClosedPeriod === true` | **SEBAGIAN SELESAI** | Aman (fail-closed) di backend, tetapi UI `handleApproveRevisionRequest` (`App.tsx:5528`) belum menyediakan konfirmasi/toggle `allowClosedPeriod`, sehingga persetujuan revisi periode tertutup akan selalu ditolak server |
| **T4-01** | `revisiPembayaranApi` & `batalkanPembayaran` menulis `RIWAYAT`/cache sebelum update saldo | `Code.gs:1455-1508, 1629-1686` | `RIWAYAT` dan `AIR_REVPAY_` ditulis lebih dulu sebelum `PEMBAYARAN`, `DATA PELANGGAN`, `INPUT METER` | Penulisan `RIWAYAT` & `AIR_REVPAY_` dipindah ke akhir setelah update `PEMBAYARAN`, `DATA PELANGGAN`, `INPUT METER`, arsip, dan `flush()` | **SEBAGIAN SELESAI** | **Bukan transaksi atomik:** bila `DATA PELANGGAN` sukses diubah lalu penulisan `RIWAYAT` gagal, retry `batalkanPembayaran` akan melihat `alreadyCancelled === false` dan **mengembalikan `jumlahBayar` dua kali** |
| **T5-01** | `setupSemuaSheet` & `resetTotalDenganKonfirmasi` tanpa `LockService` | `Setup.gs:74-175` | Tidak memakai `LockService.getScriptLock()` | Keduanya memakai `tryLock(25000)` + `try/finally { lock.releaseLock(); }` tanpa nested double-lock | **SELESAI** | `setupSemuaSheetInternal_` tidak mengunci sendiri (hanya aman selama hanya dipanggil lewat 2 entry point publik tersebut) |
| **T7-01** | Dual-write `PEMBAYARAN` & `RIWAYAT PEMBAYARAN` | `Code.gs:1185-1218`, `Api.gs:2915-2975` | Dua sheet beda jumlah kolom (12 vs 9), penulisan berurutan tanpa rollback | Tidak diubah pada Wave 1; urutan kolom konsisten antar `prosesPembayaran` dan `sinkronkanSemuaDataDariApp` | **BELUM SELESAI** | Tidak ada rekonsiliasi otomatis jika satu sheet gagal ditulis; `PEMBAYARAN` tidak menyimpan `serverTs`/`clientTs`/`kasirUsername` |
| **T12-01 / T12-02 / T12-03** | Precache SW kosong untuk JS/CSS inti & tanpa `SKIP_WAITING` | `public/sw.js`, `vite.config.ts`, `src/main.tsx` | `PRECACHE_ASSETS` tidak memuat bundle entry; error install ditelan `.catch(() => {})` | `vite.config.ts` menyuntikkan `CORE_SHELL_ASSETS = ["/assets/index-Ce4O23p3.js","/assets/index-AjZu4y2S.css"]`; aset kritis memakai `addAll`; `SKIP_WAITING` listener ditambahkan | **REGRESI / GAP** (`NW-01`) | **`modulePreload: false`** membuat `vendor-react`, `vendor-icons`, & `rolldown-runtime` **tidak muncul di `index.html`** sehingga **tidak ikut diprecache** — cold-start offline gagal bila chunk vendor belum pernah ter-cache |
| **T12-05 / T15-01** | Kompatibilitas CSS Tailwind v4 di Android 9 | Build CSS `index-AjZu4y2S.css` | `5 @layer`, `320 color-mix(`, `0 oklch(` | Sama (`5 @layer`, `320 color-mix(`, `6 :has(`, `39 :where(`, `7 :is(`, `9 backdrop-filter`, `0 oklch(`, `0 dvh/svh`) | **PERLU PENGUJIAN RUNTIME** | `build.target: ['es2018', 'chrome69']` hanya mentranspilasi JS, **bukan CSS** — tampilan Android 9 (Chrome/WebView lama) sangat berisiko rusak |

---

## 4. ANALISIS TEKNIS

1. **Validasi URL Google Apps Script (`src/utils/formatters.ts:497-512`):**
   - `isValidGasWebAppUrl` memverifikasi protokol `https:`, hostname tepat `script.google.com` atau `script.googleusercontent.com`, dan path berakhiran `/exec` atau `/exec/`.
   - Seluruh regex longgar `/^https?:\/\//i` di `src/` sudah hilang (0 temuan grep).
   - `AuditLogView.tsx:144` juga sudah memakai `isValidGasWebAppUrl(webAppUrl)` sebelum mengizinkan query.
   - `handleImportJson` di `App.tsx:5918-5926` hanya menerima `data.syncConfig.webAppUrl` bila lolos `isValidGasWebAppUrl`.
   - `isValidGasWebAppUrl` belum menolak URL dengan userinfo (`https://user@script.google.com/.../exec`), meski risiko praktisnya rendah.

2. **Timeout, `AbortController`, & HTTP Response:**
   - `LoginView.tsx:147-163`: timeout 15s dengan `window.clearTimeout` di `finally` — aman.
   - `photoLoader.ts:164-208`: timeout internal 15s digabung dengan caller `signal`, listener dan timer dibersihkan di `finally`, cek HTTP status (`!res.ok || status >= 400`), dan memancarkan `auth-expired` saat `data?.authRequired` — aman.
   - `offlineSync.ts:13-33, 600-635, 777-815`: timeout 20s dengan `globalThis.clearTimeout` di `finally`. `isHttpErrorResponse(res)` mencegah HTTP 5xx/429 HTML menaikkan `NON_JSON_ATTEMPTS`. **Kelemahan:** HTTP 4xx permanen (mis. 400/403/404/413) tidak dibedakan dari 5xx/429 sementara dan tidak menaikkan backoff (`nextRetryAt`), sehingga antrean mengulang setiap kali `runVersionCheck` berjalan (tiap 8 detik).
   - `SyncModal.tsx:214-232, 439-457`: timeout 30s dengan cleanup di `finally`. **Kelemahan:** bila modal ditutup (`isOpen=false`), `SyncModal` tetap mounted (`App.tsx:6269`), sehingga `isMountedRef.current` tetap `true` dan request lama masih dapat memanggil `onApplySyncedData`/`onUpdateSyncConfig` selama `authToken` sama.
   - `App.tsx` memiliki **14 panggilan `fetch()` langsung** (`2117, 2182, 2290, 2356, 2694, 2801, 2902, 2931, 2984, 3018, 3048, 3093, 3138, 6006`) yang **belum memiliki `AbortController`/timeout**. `AuditLogView.tsx:184` memiliki abort-on-refetch tetapi tanpa batas timeout.

3. **Offline Queue & `runVersionCheck`:**
   - Web Lock `'air-offline-flush'` (`offlineSync.ts:675-677`) dan `activeFlush` mencegah pengiriman paralel dari dua tab maupun dari `runVersionCheck`.
   - Fail-closed ownership (`classifyOfflineOwner` + `if (!me) return 0;`) tetap utuh — tidak ada pemrosesan oleh akun yang salah.
   - Kontrak data antrean (`QUEUE_KEY`, `DEAD_KEY`, IndexedDB foto) **tidak berubah** dan tetap kompatibel penuh dengan antrean lama.
   - `rolloverPeriod` (`App.tsx:5737-5749`) dipanggil dengan `{ allowQueue: false }` dan tidak akan pernah masuk `QUEUE_KEY`.

4. **Backend RBAC (`Api.gs`):**
   - `doPost` mengunci seluruh mutasi lewat `LockService.getScriptLock()` (`Api.gs:207-209, 524`).
   - `requireAuth` (`Api.gs:1564-1600`) memvalidasi ulang eksistensi & kesesuaian role via `normalizeRoleGas_(authState.role) !== normalizeRoleGas_(session.role)`.
   - `Api.gs:1777` (`updateUserApi`) dan `Api.gs:1905` (`deleteUserApi`) masih tertinggal memakai `String(... || "petugas")` (dampak kecil karena perbandingan selanjutnya hanya `=== "admin"`, namun tidak konsisten).

5. **Integritas Data & Dual-Write (`Api.gs`, `Code.gs`, `Setup.gs`):**
   - `sinkronkanSemuaDataDariApp`:
     - `append-missing` (`Api.gs:2904-2995`) memvalidasi `bayarVal` (integer ≥ 0) dan `sisaVal` (finite ≥ 0). Namun baris `2943` (`!serverMonthKeySync || !txMonthKeySync || txMonthKeySync === serverMonthKeySync`) **fail-open** bila tanggal transaksi gagal di-parse (`txMonthKeySync === ""`).
     - `replace-master` (`Api.gs:2995-3090`) aman terhadap error upload foto/build baris; namun tetap melakukan `clearContent()` sebelum `setValues()`, dan `tunggakan` `NaN` masih terkoersi diam-diam ke `0` (`LUNAS`).
   - `revisiPembayaranApi` (`Code.gs:1455-1508`) dan `batalkanPembayaran` (`Code.gs:1629-1686`) memindahkan penulisan `RIWAYAT` dan cache `AIR_REVPAY_` ke akhir, **tetapi tetap tidak atomik** jika gagal setelah menulis `DATA PELANGGAN`.
   - `Setup.gs:74-175`: `setupSemuaSheet()` dan `resetTotalDenganKonfirmasi()` terlindungi `LockService` dengan `try/finally`, tanpa potensi deadlock antar keduanya.

6. **PWA & Service Worker (`vite.config.ts`, `public/sw.js`):**
   - `vite.config.ts` berhasil menyuntikkan `index-Ce4O23p3.js` dan `index-AjZu4y2S.css` ke `dist/sw.js`, dan **tidak** memasukkan `vendor-excel`, `vendor-pdf`, `html2canvas`, `purify.es`, atau chunk `.gs` (`Api`, `Code`, `Setup`, `Migrasi`).
   - Namun karena `modulePreload: false`, `index.html` **tidak mencantumkan** `vendor-react-DTnkcItd.js` (395 KB), `vendor-icons-DnXuNEHW.js` (37 KB), dan `rolldown-runtime-C_36Fl_j.js` (980 B) — padahal `index-Ce4O23p3.js` mengimpor chunk tersebut secara statis untuk boot awal!
   - `sw.js` masih memakai nama cache `'air-pages-v4'` / `'air-assets-v4'` (tidak di-bump).
   - `SKIP_WAITING` listener tersedia di `sw.js:50-53`, dan **tidak ada** pemanggil otomatis di `src/`, sehingga aman tidak memicu reload di tengah pengisian form.
   - `manifest.webmanifest`, `init.js` (`beforeinstallprompt`), `usePwaInstall.ts`, dan `_headers` tetap utuh dan tidak mengalami regresi.

---

## 5. TEMUAN BARU

| ID | Keparahan | Deskripsi | Lokasi |
|---|---|---|---|
| **NW-01** | **TINGGI** | Precache `sw.js` kehilangan chunk runtime/vendor wajib (`vendor-react`, `vendor-icons`, `rolldown-runtime`) karena `modulePreload: false` menyembunyikannya dari `index.html` | `vite.config.ts` (`precacheCoreShellPlugin`), `dist/sw.js` |
| **NW-02** | **TINGGI** | HTTP 4xx/5xx pada `flushQueue` diperlakukan dengan `break;` tanpa backoff/batas retry, berpotensi memicu retry setiap 8 detik dari `runVersionCheck` | `src/utils/offlineSync.ts:782-786`, `src/App.tsx:2684-2691` |
| **NW-03** | **SEDANG** | Dua fallback `"petugas"` tersisa di `Api.gs` (`updateUserApi` & `deleteUserApi`) | `Api.gs:1777`, `Api.gs:1905` |
| **NW-04** | **SEDANG** | Filter periode `append-missing` fail-open jika tanggal transaksi tidak bisa di-parse (`!txMonthKeySync`) | `Api.gs:2943` |
| **NW-05** | **SEDANG** | `SyncModal` tetap *mounted* saat `isOpen=false`, sehingga menutup modal tidak membatalkan request sinkronisasi yang sedang berjalan | `src/App.tsx:6269`, `src/components/modals/SyncModal.tsx:84-93` |
| **NW-06** | **SEDANG** | `fetch()` langsung di `App.tsx` (14 titik) dan `AuditLogView.tsx:184` belum memiliki timeout `AbortController`; beberapa (`2290`, `2356`, `6006`) juga belum mengecek `sessionEpochRef` setelah `await` | `src/App.tsx`, `src/components/views/AuditLogView.tsx` |
| **NW-07** | **RENDAH** | Setelah `T3-03` fail-closed di backend, UI belum memiliki konfirmasi eksplisit `allowClosedPeriod` saat menyetujui ajuan revisi/batal bayar periode tertutup | `src/App.tsx:5528-5532` |
| **NW-08** | **RENDAH** | Versi cache SW tetap `v4` (`air-pages-v4`, `air-assets-v4`), sehingga perangkat yang sudah menginstal SW lama dengan daftar precache berbeda tidak otomatis membersihkan cache lama | `public/sw.js:1-2` |

---

## 6. REGRESSION CHECK

- **Aman (terverifikasi dari kode & test):**
  - Perhitungan tagihan & tunggakan, struktur Google Sheets (12 kolom `RIWAYAT PEMBAYARAN` / 9 kolom `PEMBAYARAN`), struktur IndexedDB & format antrean offline, ownership/quarantine antrean, pencegahan duplikasi Web Lock, alur instalasi PWA (`init.js` + `manifest.webmanifest` + `usePwaInstall`), keamanan header (`_headers`), validasi `isValidGasWebAppUrl`, `rolloverPeriod` tidak bisa antre, `Setup.gs` dengan `ScriptLock`, tidak ada auto-reload `SKIP_WAITING` di tengah form.
- **Berpotensi bermasalah / perlu penyempurnaan:**
  - Cold-start offline pada instalasi baru (`NW-01`).
  - Retry tanpa backoff pada HTTP 4xx/5xx (`NW-02`).
  - Persetujuan revisi transaksi periode tertutup lewat UI (`NW-07` — kini selalu ditolak server secara aman).
  - Menutup `SyncModal` saat sinkronisasi berjalan (`NW-05`).
- **Belum diuji (butuh runtime/perangkat nyata/staging):**
  - Login & logout live terhadap GAS terdeploy.
  - Input meter & foto meter online/offline nyata + upload Google Drive.
  - Pembayaran, revisi pembayaran, pembatalan pembayaran, rekonsiliasi kas, rollover periode, laporan, export PDF/Excel, backup/restore di browser nyata.
  - Multi-tab sync, pergantian akun, cold-start PWA offline, dan tampilan/performa **Android 9 Pie** & **Android 14**.

---

## 7. HASIL TEST (AKTUAL)

| Pemeriksaan | Perintah | Hasil Aktual |
|---|---|---|
| TypeScript | `bun run lint` (`tsc --noEmit`) | **PASS** (exit 0, 0 error) |
| Vitest (full suite) | `bun run test` (`vitest run` v5.1.2) | **PASS** (`1 passed`, **`120 / 120` tests**, durasi `1.16s`, 0 gagal) |
| Build sementara | `bun run build -- --outDir /tmp/ams-post-w1-dist` | **PASS** (`2.70s`; `CORE_SHELL_ASSETS` hanya berisi `index-Ce4O23p3.js` & `index-AjZu4y2S.css`; chunk vendor/GAS tidak masuk; direktori sementara sudah dihapus) |
| Sintaks GAS | `node --check` pada salinan `/tmp/audit-*.gs.js` | **PASS** (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs` seluruhnya `OK`) |
| Analisis CSS Android 9 | Inspeksi `/tmp/ams-post-w1-dist/assets/index-AjZu4y2S.css` | `5 @layer`, `320 color-mix(`, `6 :has(`, `39 :where(`, `7 :is(`, `9 backdrop-filter`, `0 oklch(`, `0 dvh/svh` |
| Uji perangkat / browser / GAS live | — | **BELUM DIUJI** (audit strict read-only tanpa staging/perangkat nyata) |

*Catatan kualitas tes baru:* 4 tes Wave 1 di `coreLogic.test.ts` benar-benar menguji regresi `normalizeUserRole`, penolakan `INVALID_URL`, `{ allowQueue: false }`, dan HTTP 502 tunggal tidak masuk dead-letter. Namun belum ada tes untuk timeout `AbortError`, retry HTTP 4xx berulang/backoff, session guard `SyncModal`, `photoLoader` `authRequired`, dan kelengkapan precache `sw.js`.

---

## 8. RISIKO TERSISA

- **Frontend:** 14 panggilan `fetch()` di `App.tsx` dan `AuditLogView.tsx` tanpa timeout; `SyncModal` tetap mounted saat ditutup; tidak ada UI konfirmasi `allowClosedPeriod` untuk persetujuan revisi periode tertutup.
- **Backend:** Dua baris fallback `"petugas"` tersisa di `Api.gs:1777 & 1905`; `processPayment` memakai blacklist bukan allowlist; `txMonthKeySync` kosong fail-open di `append-missing`.
- **Google Sheets:** `revisiPembayaranApi`, `batalkanPembayaran`, `replace-master`, dan dual-write `PEMBAYARAN`/`RIWAYAT` belum atomik bila gagal di tengah penulisan sheet.
- **Offline:** HTTP 4xx permanen & 5xx berulang tanpa backoff saat `runVersionCheck` berjalan tiap 8 detik; timeout 20s saat aksi non-idempoten bisa memicu retry.
- **PWA:** **Cold-start offline gagal** jika `vendor-react`, `vendor-icons`, dan `rolldown-runtime` belum pernah di-cache oleh runtime fetch sebelumnya (`NW-01`); cache name SW belum dinaikkan.
- **Android:** CSS Tailwind v4 (`@layer`, `color-mix()`, `:has()`) sangat berisiko tidak ter-render benar pada **Android 9 Pie** (WebView/Chrome lama).
- **Keamanan:** Pastikan versi baru `Api.gs`, `Code.gs`, dan `Setup.gs` benar-benar di-deploy ke GAS agar perbaikan sisi server berlaku; risiko URL userinfo di `isValidGasWebAppUrl` sangat rendah.
- **Operasional:** Tidak ada riwayat Git lokal di workspace untuk audit diff otomatis; selalu buat backup Drive/JSON sebelum menguji `replace-master` atau `resetAllData`.

---

## 9. REKOMENDASI

- **Harus diperbaiki sebelum deploy:**
  1. Perbaiki `precacheCoreShellPlugin` di `vite.config.ts` agar membaca manifest Vite atau *bundle chunks* Rollup/Rolldown sehingga `vendor-react`, `vendor-icons`, dan `rolldown-runtime` ikut masuk `CORE_SHELL_ASSETS` (`NW-01`), serta bump versi cache SW (`v5`).
  2. Bedakan HTTP 4xx permanen vs 429/5xx di `offlineSync.ts` dengan backoff `nextRetryAt` dan batas retry terkendali agar tidak terjadi loop POST tiap 8 detik (`NW-02`).
  3. Ubah 2 fallback `"petugas"` tersisa di `Api.gs:1777` & `1905` ke `normalizeRoleGas_`, dan ubah filter `Api.gs:2943` agar fail-closed bila `serverMonthKeySync` ada namun `txMonthKeySync` kosong (`NW-03`, `NW-04`).
- **Perlu diuji di staging:**
  - Deploy ulang `Api.gs`, `Code.gs`, dan `Setup.gs` ke GAS staging, lalu uji `syncAllData` (`append-missing` & `replace-master`), `approveRevisionRequest` (periode aktif & tertutup), `revisiPembayaranApi`, `batalkanPembayaran`, `rolloverPeriod`, dan cold-start offline PWA (Airplane Mode sejak pertama dibuka).
- **Perlu diuji di Android 9 (dan Android 14):**
  - Uji tampilan aktual (warna, transparansi, kontras, modal, backdrop, tabel, form) di **Android 9 Pie** dan alur install/offline/kamera di **Android 14**.
- **Dapat ditunda ke Wave 2:**
  - Menambahkan timeout `AbortController` & guard `sessionEpochRef` pada seluruh `fetch()` di `App.tsx` dan `AuditLogView.tsx`, abort/unmount guard saat `SyncModal` ditutup (`NW-05`), konfirmasi eksplisit `allowClosedPeriod` di UI persetujuan revisi (`NW-07`), serta strategi rekonsiliasi/jurnal kompensasi untuk partial write & dual-write (`T4-01`, `T7-01`).
- **Dapat ditunda ke Wave 3:**
  - Pembaruan paket `exceljs` / mitigasi advisory `uuid`, refactoring arsitektural `App.tsx`, dan perluasan automated tests (termasuk simulasi GAS & SW).

---

## 10. KESIMPULAN FINAL

### **B. LULUS DENGAN CATATAN**

**Alasan teknis & bukti pendukung:**
Implementasi Wave 1 **berhasil menutup secara nyata** beberapa celah berisiko tinggi (seluruh validasi URL GAS terpusat tanpa regex longgar tersisa, `rolloverPeriod` dilarang masuk antrean, `normalizeUserRole` & `normalizeRoleGas_` fallback ke `pencatat`, `ScriptLock` di `Setup.gs`, prebuild `replace-master` sebelum `clearContent()`, fail-closed `allowClosedPeriod` di `Api.gs`, timeout pada alur auth/sync/foto/offline utama, serta lulus `tsc --noEmit`, `120/120` unit test, build, dan `node --check` pada 4 file `.gs`).

Namun status **A. LULUS** belum dapat diberikan karena masih ditemukan celah nyata dari kode aktual: **`NW-01`** (precache SW belum mencakup `vendor-react`, `vendor-icons`, & `rolldown-runtime`), **`NW-02`** (HTTP 4xx/5xx pada `flushQueue` tanpa backoff berisiko retry tiap 8 detik), **`NW-03`/`NW-04`** (2 fallback `"petugas"` tersisa dan filter periode fail-open untuk tanggal tak ter-parse di `Api.gs`), sifat non-atomik pada partial write Google Sheets (`T4-01`/`T7-01`), serta **kesiapan rilis penuh masih memerlukan pengujian langsung di perangkat Android 9 Pie dan Android 14** (khususnya CSS Tailwind v4: `5 @layer`, `320 color-mix(`, `6 :has(`).

---

Audit selesai dalam mode **STRICT READ-ONLY**. Tidak ada file yang diubah. Audit berhenti di sini menunggu persetujuan eksplisit pemilik proyek sebelum tindakan lanjutan apa pun.
