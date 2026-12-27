# 21 — Laporan Implementasi Wave 1C (Stabilitas Siklus Hidup UI & Timeout Jaringan)

**Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0  
**Repository acuan:** `https://github.com/agussn17/Ams/`  
**Domain produksi:** `https://banyu-ams.pages.dev/`  
**Workspace aktual:** Root workspace (`/`)  
**Dokumen acuan:** `/audit/12-AUDIT-PASCAIMPLEMENTASI-WAVE-1.md`, `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`, `/audit/20-IMPLEMENTASI-WAVE-1B-R1.md`  
**Status:** Implementasi selesai dan lolos verifikasi otomatis (lint, unit test, production build, dan cek graf precache). Belum di-commit, belum di-push, belum di-deploy, dan belum diuji pada GAS staging maupun perangkat fisik.

---

## 1. Ringkasan Cakupan Wave 1C

| Temuan | Status | File Diubah | Ringkasan Perbaikan |
| :--- | :--- | :--- | :--- |
| **NW-05** | Selesai | `src/components/modals/SyncModal.tsx` | Menambahkan pembatalan (`AbortController`) request pull/push aktif saat modal ditutup (`isOpen=false`) atau unmount, serta penomoran sekuens (`requestSeqRef`) dan guard `isOpenRef` agar callback/state update terlambat tidak dieksekusi. |
| **NW-06** | Selesai | `src/components/views/AuditLogView.tsx`, `src/App.tsx` | Menambahkan timeout `AbortController` terukur pada `AuditLogView` (15 detik, dibedakan dari pembatalan refetch/unmount) dan seluruh 14 panggilan `fetch()` langsung di `src/App.tsx` melalui helper `fetchWithTimeout`, serta guard konsistensi sesi (`isSameActiveAsyncSession`) pada handler asinkron kritis. |
| **NW-07** | Tetap nonaktif | *(tidak ada)* | Sesuai keputusan pemilik proyek, checkbox override revisi periode tertutup di Dashboard tidak diaktifkan; validasi backend `Api.gs` tetap fail-closed. |

### Audit Seluruh `fetch()` pada `src/`
Hasil `grep -rnIE '\bfetch\(' src/` memastikan tidak ada panggilan `fetch()` di luar daftar berikut yang tanpa timeout:
- `src/App.tsx` — 14 panggilan (seluruhnya dibungkus `fetchWithTimeout`).
- `src/components/modals/SyncModal.tsx` — 2 panggilan (`handlePullFromSheets`, `handlePushToSheets`: timeout 30 detik + abort saat close/unmount).
- `src/components/views/AuditLogView.tsx` — 1 panggilan (`fetchAuditLogs`: timeout 15 detik + abort saat refetch/unmount).
- `src/components/LoginView.tsx:151` — sudah memiliki `AbortController` timeout 15 detik (tidak diubah).
- `src/utils/photoLoader.ts:182` — sudah memiliki `AbortController` timeout + komposisi sinyal eksternal (tidak diubah).
- `src/utils/offlineSync.ts:19,24` — helper `fetchWithTimeout` 20 detik yang sudah ada sejak Wave 1A (tidak diubah).

---

## 2. Rincian Perubahan Kode

### 2.1 `src/components/modals/SyncModal.tsx` (`NW-05`)
- Menambahkan `isOpenRef`, `activeAbortControllerRef`, `requestSeqRef`, dan fungsi `abortActiveRequest()`.
- Pada cleanup unmount (`useEffect`): menandai `isMountedRef.current = false` dan memanggil `abortActiveRequest()`.
- Saat `isOpen` menjadi `false`: memanggil `abortActiveRequest()` dan mereset `isLoading` ke `false`.
- Pada `handlePullFromSheets` dan `handlePushToSheets`:
  - Membatalkan request sebelumnya sebelum memulai request baru (`reqSeq = requestSeqRef.current`).
  - Menyimpan `AbortController` aktif di `activeAbortControllerRef` dengan timeout 30 detik dan penanda `timedOut`.
  - Memperketat `isActiveSession()` menjadi:
    `isMountedRef.current && isOpenRef.current && requestSeqRef.current === reqSeq && latestAuthTokenRef.current === sessionTokenBefore`.
  - Melindungi `onApplySyncedData`, `onUpdateSyncConfig`, `onPushSuccess`, `onApiVersionDetected`, `setSyncStatus`, `setConfirmPhrase`, dispatch `auth-expired`, dan `setIsLoading(false)` di blok `finally` agar respons terlambat setelah modal ditutup/ganti sesi diabaikan.

### 2.2 `src/components/views/AuditLogView.tsx` (`NW-06`)
- Menambahkan timeout `15_000` ms pada `controller` di `fetchAuditLogs` dengan flag `timedOut` lokal dan `window.clearTimeout(timeoutId)` di blok `finally` (mencakup waktu tunggu respons `fetch()` maupun `res.json()`).
- Memperketat guard pasca-`res.json()`: `if (controller.signal.aborted || abortControllerRef.current !== controller) return;`.
- Membedakan `AbortError` karena timeout (menampilkan pesan error timeout 15 detik + toast jika `notifyOnError`) vs abort karena refetch/unmount (diam).
- Membersihkan `abortControllerRef.current = null` di `finally` bila masih menunjuk controller yang sama.

### 2.3 `src/App.tsx` (`NW-06`)
- Menambahkan konstanta `FETCH_TIMEOUT_MS` (`logout: 8_000`, `short: 15_000`, `long: 30_000`) dan helper lokal `fetchWithTimeout(url, init, timeoutMs)` yang mendukung `AbortController`, komposisi opsional `init.signal`, serta pembersihan timer dan event listener di `finally`.
- Membungkus seluruh **14 panggilan `fetch()` langsung** di `src/App.tsx`:

| Baris Awal | Fungsi / Efek | Aksi API | Timeout | Guard Sesi |
| :--- | :--- | :--- | :--- | :--- |
| 2117 | `checkBackendVersion` | `ping` | `15_000` ms | URL-scoped (hanya memperbarui versi API bila `success`) |
| 2182 | `pullLatestDataFromCloud` | `getAllData` | `30_000` ms | Sudah ada `isSamePullSession()` & `canApplyPullResult()` |
| 2290 | `handleLoadAllHistory` | `getAllData` (`includeAllHistory`) | `30_000` ms | **Ditambahkan** `isSameSession()` pasca `flushOfflineActions`, `fetch`, `res.json`, `catch`, serta cek ulang pending/inflight sebelum apply (`setIsLoadingAllHistory(false)` tetap dijalankan di `finally` agar UI tidak macet setelah logout+relogin) |
| 2356 | `loadArchivedReportsFromCloud` | `getArchivedReports` | `30_000` ms | **Ditambahkan** `isSameSession()` pasca `fetch` dan `res.json` |
| 2694 | `runVersionCheck` | `getVersion` | `15_000` ms | Sudah ada `cancelled`, **ditambahkan** cek `cancelled` tepat setelah `fetchWithTimeout` |
| 2801 | `performSessionExit` | `logout` | `8_000` ms | Fire-and-forget (`.catch(() => {})`) |
| 2902 | `useEffect` auto-fetch users | `getUsers` | `15_000` ms | Sudah ada cek `sessionEpochRef.current !== sessionEpochBefore` |
| 2931 | `handleRefreshUsers` | `getUsers` | `15_000` ms | Sudah ada `isSameActiveAsyncSession` |
| 2984 | `handleAddUser` | `addUser` | `15_000` ms | **Ditambahkan** `isSameSession()` + penanganan `authRequired` + pesan timeout |
| 3018 | `handleUpdateUser` | `updateUser` | `15_000` ms | **Ditambahkan** `isSameSession()` + penanganan `authRequired` + pesan timeout |
| 3048 | `handleDeleteUser` | `deleteUser` | `15_000` ms | **Ditambahkan** `isSameSession()` + penanganan `authRequired` + pesan timeout |
| 3093 | `handleForceLogoutUser` | `forceLogoutUser` | `15_000` ms | **Ditambahkan** `isSameSession()` + penanganan `authRequired` + pesan timeout |
| 3138 | `handleChangeOwnPassword` | `changeOwnPassword` | `15_000` ms | **Ditambahkan** `isSameSession()` pasca `fetch`, `res.json`, `verifyLocalUserPassword`, dan `hashPasswordLocal` + pesan timeout |
| 6006 | `handleResetDefault` | `resetAllData` | `30_000` ms | **Ditambahkan** `isSameSession()` pasca `verifyLocalUserPassword`, `fetch`, `res.json`, dan sebelum penghapusan `localStorage`/antrean/foto/reset state + pesan timeout |

---

## 3. File yang Sengaja Tidak Diubah

Untuk menjaga isolasi risiko dan hasil audit Wave 1A / 1B / 1B-R1:
- `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`
- `public/sw.js` (`v5`), `vite.config.ts`
- `src/utils/offlineSync.ts` (`QUEUE_KEY`, `DEAD_KEY`, dan skema antrean tidak berubah)
- `package.json`, `bun.lock`
- `src/components/views/DashboardView.tsx` (`NW-07` tetap nonaktif)
- Seluruh laporan sebelumnya `/audit/00`–`/audit/20`

---

## 4. Hasil Verifikasi Otomatis

| Pemeriksaan | Hasil |
| :--- | :--- |
| `compile_applet` | **PASS** — Build succeeded |
| `lint_applet` (`tsc --noEmit`) | **PASS** — 0 error |
| `bun run test` (`vitest run`, v5.1.2) | **PASS** — `133/133` tests passed |
| `bun run build -- --outDir /tmp/ams-w1c-dist` | **PASS** — built in `4.01s`, direktori sementara dihapus setelah inspeksi |
| Cek graf statis `CORE_SHELL_ASSETS` | **PASS** — `CORE_COUNT: 6` (`778,976 B`), `MISSING_STATIC_DEPENDENCIES: []`, `PRELOAD_IN_CORE: true`, `PDF_IN_CORE: false`, `EXCEL_IN_CORE: false` |

Rincian `CORE_SHELL_ASSETS` hasil build:
- `/assets/index-DFMmIV6I.css`
- `/assets/index-DN9oDauy.js`
- `/assets/rolldown-runtime-C_36Fl_j.js`
- `/assets/vendor-icons-DnXuNEHW.js`
- `/assets/vendor-react-DTnkcItd.js`
- `/assets/vite-preload-BIL1PvWf.js`

---

## 5. Batasan & Langkah Berikutnya Sebelum Produksi

1. **Audit independen strict read-only Wave 1C** (`/audit/22-AUDIT-PASCAIMPLEMENTASI-WAVE-1C.md`) disarankan untuk memverifikasi secara independen tidak ada regresi pada siklus hidup modal, abort, timeout, dan guard sesi.
2. **Belum diuji runtime pada Google Apps Script staging** (endpoint lambat/hang, reset data saat logout cepat, dan konkurensi pull/push).
3. **Belum diuji pada perangkat nyata Android 9 dan Android 14** (cold-start offline, penutupan modal saat koneksi seluler lambat, dan antrean offline).
4. Pastikan juga `deteksiDivergensiPembayaran()` dari Wave 1B-R1 dijalankan read-only di staging untuk memverifikasi data sebelum deployment produksi.
