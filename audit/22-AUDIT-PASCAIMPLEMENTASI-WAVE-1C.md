# 22 — Audit Independen Pascaimplementasi Wave 1C

**Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0  
**Repository acuan:** `https://github.com/agussn17/Ams/`  
**Domain produksi:** `https://banyu-ams.pages.dev/`  
**Workspace aktual:** Root workspace (`/`)  
**Mode:** **STRICT READ-ONLY** (tanpa perubahan kode aplikasi, konfigurasi, test, ataupun laporan `/audit/00`–`/audit/21`)  
**Dokumen acuan:** `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`, `/audit/20-IMPLEMENTASI-WAVE-1B-R1.md`, `/audit/21-IMPLEMENTASI-WAVE-1C.md`  
**Keputusan Audit:** **B. LULUS DENGAN CATATAN**

---

## 1. Ringkasan Eksekutif

Audit independen terhadap implementasi Wave 1C (`NW-05`, `NW-06`, dan status nonaktif `NW-07`) mengonfirmasi bahwa seluruh target utama telah diterapkan dengan benar dan tidak menimbulkan regresi pada build produksi, TypeScript, unit test, graf precache Service Worker, maupun sintaks Google Apps Script.

Seluruh panggilan `fetch()` aktif di `src/` telah memiliki batas waktu (`AbortController`) dan tidak ada panggilan jaringan langsung tanpa timeout yang terlewat. Empat catatan non-bloker (`NW-21`–`NW-24`) ditemukan untuk transparansi dan opsi penyempurnaan di masa mendatang.

---

## 2. Verifikasi Independen per Area

| Area | Status | Bukti Pemeriksaan |
| :--- | :--- | :--- |
| **NW-05 — Siklus hidup `SyncModal`** (`src/components/modals/SyncModal.tsx`) | **LULUS** | `isOpenRef`, `activeAbortControllerRef`, `requestSeqRef`, dan `abortActiveRequest()` terpasang pada cleanup unmount (baris 102–108), transisi `isOpen === false` (baris 116–119), serta sebelum memulai pull/push baru (baris 206, 395). Guard `isActiveSession()` memeriksa `isMountedRef`, `isOpenRef`, `requestSeqRef`, dan `latestAuthTokenRef` sebelum seluruh callback/state update (`onApiVersionDetected`, `onApplySyncedData`, `onUpdateSyncConfig`, `onPushSuccess`, `setSyncStatus`, `setConfirmPhrase`, `auth-expired`, dan `setIsLoading`). |
| **NW-06 — Timeout `AuditLogView`** (`src/components/views/AuditLogView.tsx`) | **LULUS** | Timeout `15_000` ms aktif mencakup `fetch()` **dan** `res.json()` (timer baru dibersihkan di `finally` baris 243). `AbortError` akibat timeout dibedakan dari pembatalan refetch/unmount lewat flag lokal `timedOut` (baris 179–183, 226–235), dan guard pasca-`res.json()` memeriksa `controller.signal.aborted \|\| abortControllerRef.current !== controller` (baris 204). |
| **NW-06 — Timeout & Guard Sesi `App.tsx`** (`src/App.tsx`) | **LULUS** | Helper `fetchWithTimeout` (baris 78–105) dengan `FETCH_TIMEOUT_MS` (`logout: 8_000`, `short: 15_000`, `long: 30_000`) membungkus **seluruh 14 pemanggilan `fetch()` langsung** (`2152, 2217, 2339, 2432, 2776, 2888, 2997, 3030, 3100, 3158, 3212, 3277, 3341, 6234`). Guard `isSameActiveAsyncSession` melindungi `handleLoadAllHistory` (baris 2317–2391), `loadArchivedReportsFromCloud` (baris 2422–2447), `handleAddUser` (3109–3122), `handleUpdateUser` (3167–3179), `handleDeleteUser` (3221–3238), `handleForceLogoutUser` (3292–3294), `handleChangeOwnPassword` (3355–3387), dan `handleResetDefault` (6248–6282, mencegah pembersihan `localStorage`, antrean offline, dead-letter, foto, dan reset state saat sesi sudah berganti). `setIsLoadingAllHistory(false)` tetap dijalankan di `finally` (baris 2397) sehingga logout+relogin tidak meninggalkan tombol macet. |
| **NW-07 — Override periode tertutup di Dashboard** | **LULUS** | Hasil `grep` pada `src/components/views/DashboardView.tsx` menunjukkan `0` kecocokan untuk `allowClosedPeriod` / `closedPeriod`. Backend `Api.gs:358,4272,4279` tetap fail-closed (`=== true`). |
| **Cakupan seluruh `fetch()` di `src/`** | **LULUS** | Selain file Wave 1C di atas, hanya terdapat `LoginView.tsx:151` (timeout `15_000` ms), `photoLoader.ts:182` (timeout + komposisi sinyal eksternal), dan `offlineSync.ts:19,24` (`fetchWithTimeout` `20_000` ms). |
| **Integritas aset tidak berubah** | **LULUS** | `QUEUE_KEY` (`air_system_offline_queue_v1`) dan `DEAD_KEY` (`air_system_offline_dead_v1`) tidak berubah; `public/sw.js` tetap `air-pages-v5` / `air-assets-v5`; sintaks keempat file `.gs` valid via `vm.Script`. |

---

## 3. Hasil Pengujian & Probe Independen

| Pengujian | Hasil |
| :--- | :--- |
| `node` `vm.Script` (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`) | **PASS** — `OK` pada seluruh 4 file |
| `bun run lint` (`tsc --noEmit`) | **PASS** — exit 0, tanpa error |
| `bun run test` (`vitest run`, v5.1.2) | **PASS** — `133/133` tests passed |
| `bun run build -- --outDir /tmp/ams-audit22-dist` | **PASS** — `2.47s`, folder sementara dihapus |
| Cek graf statis `CORE_SHELL_ASSETS` | **PASS** — `CORE_COUNT: 6` (`778,976 B`), `MISSING_STATIC_DEPENDENCIES: []`, `PRELOAD_IN_CORE: true`, `PDF_IN_CORE: false`, `EXCEL_IN_CORE: false` |
| Probe Node `fetchWithTimeout` (hang timeout, external abort, listener cleanup) | **PASS** — `PROBE_HANG_ABORT: "AbortError"`, `PROBE_EXT_ABORT: "AbortError"`, `PROBE_LISTENER_REMOVED: true` |
| Probe Node `slow-body` pasca-header | **TERKONFIRMASI (`NW-21`)** — `PROBE_TIMER_CLEARED_BEFORE_JSON_BODY: true`, `PROBE_SLOW_BODY_RESOLVED_DESPITE_40MS_TIMEOUT: true` |

Rincian `CORE_SHELL_ASSETS` hasil build audit:
- `/assets/index-DFMmIV6I.css`
- `/assets/index-DN9oDauy.js`
- `/assets/rolldown-runtime-C_36Fl_j.js`
- `/assets/vendor-icons-DnXuNEHW.js`
- `/assets/vendor-react-DTnkcItd.js`
- `/assets/vite-preload-BIL1PvWf.js`

---

## 4. Temuan Baru Non-Bloker (Read-Only, Tidak Diubah)

| ID | Tingkat | Lokasi | Deskripsi & Dampak | Rekomendasi |
| :--- | :--- | :--- | :--- | :--- |
| **NW-21** | Rendah | `src/App.tsx:99–104`, `src/components/modals/SyncModal.tsx:259–261,496–498` | Timer timeout dibersihkan segera setelah `fetch()` menerima header HTTP, sebelum `await res.json()`. Jika proxy mengirim header `200 OK` lalu menahan body JSON, pembacaan body tidak terpotong oleh timeout (berbeda dari `AuditLogView.tsx:243`). Pada `SyncModal`, penutupan/unmount tetap membatalkan request melalui `activeAbortControllerRef`. | Opsional: pindahkan `clearTimeout` agar juga mencakup `res.json()` (atau gunakan helper `fetchJsonWithTimeout`). |
| **NW-22** | Rendah (Pra-eksisting) | `src/components/modals/SyncModal.tsx:110–120` | `useEffect` mereset `syncStatus` setiap kali `syncConfig.webAppUrl` berubah saat modal terbuka. Jika admin mengganti URL lalu langsung menekan Pull/Push hingga sukses, `onUpdateSyncConfig` memperbarui prop tersebut sehingga pesan sukses langsung kembali ke `idle`. | Opsional: reset `syncStatus` hanya pada transisi `isOpen` dari `false` ke `true`. |
| **NW-23** | Info (Pra-eksisting) | `src/App.tsx:2997–3008` | Auto-fetch `getUsers` di `useEffect` memeriksa `sessionEpochRef.current !== sessionEpochBefore` sebelum menerapkan data, tetapi tidak mengecek `res.ok` atau `actionUsername` sebelum `r.json()`. Risiko rendah karena `sessionEpochRef` naik pada setiap exit sesi. | Opsional: tambahkan guard `if (!r.ok) return null;` dan cek `sessionEpochRef` sebelum `r.json()`. |
| **NW-24** | Info (Pra-eksisting) | `src/App.tsx:5720` | `applyApprovedRevisionLocally` memanggil `executeCancelPayment(..., true, { skipRemote: true, silent: true })` hanya sebagai cerminan lokal setelah `approveRevisionRequest` server disetujui (bukan checkbox Dashboard `NW-07`). | Pastikan saat uji staging GAS bahwa otorisasi periode tertutup pada endpoint `approveRevisionRequest` tetap fail-closed. |

---

## 5. Kesimpulan & Prasyarat Sebelum Deploy Produksi

- **Keputusan:** **LULUS DENGAN CATATAN (`B`)** untuk Wave 1C. Tidak ada temuan kritis atau tinggi; `NW-21`–`NW-24` tidak memblokir kesiapan kode lokal, tetapi `NW-21` dan `NW-22` layak dipertimbangkan pada patch pemolesan opsional.
- **Prasyarat wajib sebelum produksi (di luar jangkauan audit statis):**
  1. Uji runtime **GAS staging**: simulasi respons lambat/timeout untuk `getAllData`, `getAuditLogs`, `getUsers`, dan `resetAllData`; uji tutup `SyncModal` di tengah Pull/Push; uji logout cepat saat `resetAllData` berjalan; jalankan `deteksiDivergensiPembayaran()` secara read-only.
  2. Uji **perangkat nyata Android 9 dan Android 14**: cold-start offline (`air-pages-v5` / `air-assets-v5`), koneksi seluler lambat/putus di tengah antrean offline, dan penutupan modal saat sinkronisasi berjalan.
  3. Lakukan review/deploy hanya setelah kedua poin pengujian runtime di atas dinyatakan lulus oleh pemilik proyek.
