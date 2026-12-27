# LAPORAN IMPLEMENTASI WAVE 1A — KEANDALAN PWA & BACKEND KRITIS

**AIR Management System (AMS) — `air-management-system` v2.0.0**

---

## 1. Identitas Implementasi

| Item | Keterangan |
|---|---|
| Aplikasi | AIR Management System (AMS) — `air-management-system` v2.0.0 |
| Repository Acuan | `https://github.com/agussn17/Ams/` |
| Domain Produksi | `https://banyu-ams.pages.dev/` |
| Dokumen Acuan | `/audit/12-AUDIT-PASCAIMPLEMENTASI-WAVE-1.md`, `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md` |
| Mode Pengerjaan | Controlled Implementation — **Hanya Wave 1A** |
| Workspace Aktual | Root workspace (`/`) |
| Tanggal | 25 Desember 2026 |
| Deployment / Commit / Push | **TIDAK DILAKUKAN** (sesuai batasan izin) |

---

## 2. Status Temuan Wave 1A

| ID Temuan | Ringkasan | Status Implementasi | Catatan Verifikasi |
|---|---|---|---|
| **NW-01** | Precache Service Worker tidak mencakup static vendor/runtime chunks akibat `modulePreload: false` | **SELESAI** | `CORE_SHELL_ASSETS` hasil build memuat seluruh 5 aset shell wajib (754,07 KB) tanpa chunk berat/GAS |
| **NW-02** | Klasifikasi error HTTP dan backoff pada antrean offline (`offlineSync.ts`) | **SELESAI** | `408`/`429`/`5xx`/timeout retryable + backoff eksponensial; `400`/`404`/`413`/`422` maks 5x lalu `HTTP_4XX_REJECTED`; `401`/`403` cek `authRequired` terlebih dahulu |
| **NW-03** | Fallback role `"petugas"` tersisa di `Api.gs:1777` & `1905` dan pengecekan negatif pada `processPayment` | **SELESAI** | Diubah ke `normalizeRoleGas_(...)` (default `"pencatat"`) dan allowlist eksplisit `admin`/`petugas` pada `processPayment` |
| **NW-04** | Validasi tanggal/periode transaksi fail-open dan fallback ke `syncServerTs` pada `append-missing` | **SELESAI** | Ditambah pre-validasi sebelum penulisan sheet pertama, helper `parseValidTanggalMonthKey_`, hapus fallback `syncServerTs`, dan perbandingan periode fail-closed |
| **NW-08** | Versi cache Service Worker masih `v4` setelah perubahan precache | **SELESAI** | `PAGE_CACHE` dinaikkan ke `'air-pages-v5'` dan `ASSET_CACHE` ke `'air-assets-v5'`; `SKIP_WAITING` tetap opt-in |

> **Di luar cakupan Wave 1A (TIDAK disentuh):** `T3-02`, `T4-01`, `T7-01` (Wave 1B), `NW-05`, `NW-06`, `NW-07` (Wave 1C/deferred), serta uji perangkat nyata Android 9 Pie.

---

## 3. File yang Dibaca

1. `/vite.config.ts`
2. `/public/sw.js`
3. `/src/utils/offlineSync.ts`
4. `/Api.gs` (bagian `processPayment`, `updateUserApi`, `deleteUserApi`, `sinkronkanSemuaDataDariApp`, `formatTanggalSheet`, `periodToMonthKeySheet`, `getTxMonthKeySheet`, `normalizeRoleGas_`)
5. `/src/utils/__tests__/coreLogic.test.ts`
6. `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md` (bagian terkait `NW-02`)

---

## 4. File yang Diubah (Strict 5-File Allowlist)

Pemeriksaan timestamp file (`find . -maxdepth 4 -not -path './node_modules/*' -not -path './.git/*' -type f -mmin -10`) memastikan **hanya 5 file allowlist** yang dimodifikasi (ditambah pembuatan laporan ini):

1. `vite.config.ts` (`NW-01`)
2. `public/sw.js` (`NW-01`, `NW-08`)
3. `src/utils/offlineSync.ts` (`NW-02`)
4. `Api.gs` (`NW-03`, `NW-04`)
5. `src/utils/__tests__/coreLogic.test.ts` (pengujian regresi `NW-02`)

Tidak ada perubahan pada `Code.gs`, `Setup.gs`, `Migrasi.gs`, `App.tsx`, `SyncModal.tsx`, `DashboardView.tsx`, `AuditLogView.tsx`, `src/types/index.ts`, maupun dokumen `/audit/00`–`/audit/13`.

---

## 5. Ringkasan Perubahan per File

### 5.1 `vite.config.ts`
- Menambahkan helper `isExcludedPrecacheAsset()` yang mengecualikan URL eksternal (`http://`, `https://`, `//`), file `.gs` (menggunakan regex `/\.gs([^a-z0-9]|$)/i` agar domain seperti `fonts.gstatic.com` tidak salah tercocokkan), serta pola chunk berat/lazy: `vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`.
- Mengganti pemindaian regex `dist/index.html` pada `precacheCoreShellPlugin` menjadi hook `generateBundle(_options, bundle)` yang menelusuri seluruh entry chunk (`item.isEntry`) beserta **static `imports`** secara rekursif (tidak mengikuti `dynamicImports`) dan seluruh CSS di `item.viteMetadata?.importedCss`.
- Pada `closeBundle()`, hanya menyuntikkan path unik (diurutkan) yang benar-benar ada di disk dalam `outDir` ke placeholder `/*__PRECACHE_CORE__*/[]` di `sw.js`.
- `build.target: ['es2018', 'chrome69']`, `build.modulePreload: false`, dan konfigurasi `manualChunks` dipertahankan tanpa perubahan.

### 5.2 `public/sw.js`
- Menaikkan `PAGE_CACHE` dari `'air-pages-v4'` ke `'air-pages-v5'`.
- Menaikkan `ASSET_CACHE` dari `'air-assets-v4'` ke `'air-assets-v5'`.
- Listener `message` (`SKIP_WAITING`) dipertahankan opt-in tanpa pemaksaan `skipWaiting()` atau `location.reload()` otomatis.
- Daftar `CRITICAL_PRECACHE_ASSETS`, `OPTIONAL_PRECACHE_ASSETS`, dan `CORE_SHELL_ASSETS` tetap tidak diubah strukturnya.

### 5.3 `src/utils/offlineSync.ts`
- Menambahkan konstanta ekspor `MAX_HTTP_4XX_ATTEMPTS = 5` dan `HTTP_RETRY_BACKOFF_MS = [15_000, 60_000, 300_000, 900_000, 1_800_000]`. Konstanta lama `MAX_NON_JSON_ATTEMPTS` dan `NON_JSON_BACKOFF_MS` tetap dipertahankan.
- Menambahkan klasifikasi status HTTP `classifyHttpErrorStatus(status)`:
  - `401`, `403` → `'auth'`
  - `400`, `404`, `413`, `422` → `'permanent_4xx'`
  - `408`, `429`, `>= 500`, `0`, serta status ambigu lainnya → `'retryable'`
- Menambahkan helper `isTimeoutError(err)` (`AbortError` / `TimeoutError`), `readJsonSafely(res)`, dan `scheduleTransientBackoff(itemId, existingAttempts)`.
- Menggunakan `Map` in-memory `transientRetryCounts` khusus untuk menghitung eskalasi backoff error sementara (`408`/`429`/`5xx`/timeout/proxy HTML `401`-`403`) sembari tetap menyimpan `nextRetryAt` ke `QUEUE_KEY` tanpa menaikkan `item.attempts` — sehingga gangguan server sementara tidak mencemari batas 5 percobaan untuk error `4xx` permanen maupun `NON_JSON_MAX_RETRIES`, serta tidak mengubah skema `OfflineActionItem`.
- Memperbarui `sendOrQueueActionWithResult()` untuk memeriksa `authRequired` ketika menerima HTTP `401`/`403` sebelum mengantrekan dan memancarkan event `auth-expired`.
- Memperbarui `flushQueue()` untuk menangani:
  - `'auth'` (`401`/`403`): jika JSON memuat `authRequired: true`, picu `auth-expired` (bila sesi tidak berubah) lalu `break` tanpa dead-letter. Jika HTML/non-JSON/proxy error tanpa `authRequired`, terapkan backoff sementara tanpa membuang antrean atau memicu `auth-expired`.
  - `'retryable'` (`408`/`429`/`>= 500`/ambigu): terapkan backoff bertahap (`15s → 60s → 300s → 900s → 1800s`), `break`, **tidak pernah** masuk dead-letter.
  - `'permanent_4xx'` (`400`/`404`/`413`/`422`): naikkan `item.attempts` dan terapkan backoff bertahap; pada percobaan ke-5 pindahkan ke dead-letter dengan kode **`HTTP_4XX_REJECTED`** (hanya menghapus dari `QUEUE_KEY` jika `reportRejected()` mengembalikan `true` agar FIFO tetap aman), lalu lanjutkan item berikutnya jika sesi belum berubah.
  - `AbortError` / `TimeoutError`: terapkan backoff sementara tanpa dead-letter.
  - Error jaringan murni (`TypeError: Failed to fetch`): tetap **tidak** menaikkan `attempts`, tidak mengatur `nextRetryAt`, dan tidak masuk dead-letter (mempertahankan kontrak pengujian lama `q-net`).
- Membersihkan entri `transientRetryCounts` saat item dihapus melalui `updateQueue()` maupun `clearOfflineQueue()`.
- Format `QUEUE_KEY`, `DEAD_KEY`, `OfflineActionItem`, penyimpanan IndexedDB foto, isolasi kepemilikan/karantina, Web Lock, dan urutan FIFO dipertahankan utuh.

### 5.4 `Api.gs`
- **`NW-03`:**
  - `processPayment` (sekitar baris 292): mengganti cek negatif `role === "pencatat"` menjadi allowlist eksplisit `payRole === "admin" || payRole === "petugas"` menggunakan `normalizeRoleGas_(authPay.session.role)`, dengan pesan penolakan spesifik untuk `pencatat` maupun role tak dikenal.
  - `updateUserApi` (baris 1777): mengganti `String(rows[i][3] || "petugas").trim().toLowerCase()` menjadi `normalizeRoleGas_(rows[i][3])`.
  - `deleteUserApi` (baris 1905): mengganti `String(targetRowData[3] || "petugas").trim().toLowerCase()` menjadi `normalizeRoleGas_(targetRowData[3])`.
- **`NW-04`:**
  - Menginisialisasi `var serverPeriode = "";` di luar blok `if (sheetSetting)` pada `sinkronkanSemuaDataDariApp`.
  - Menambahkan helper `parseValidTanggalMonthKey_(formattedDateStr)` yang memvalidasi format `YYYY-MM-DD[ HH:mm:ss]` sekaligus validitas kalender nyata (menolak bulan `13`, tanggal `30 Feb`, `29 Feb` tahun bukan kabisat, dan string acak yang sebelumnya lolos karena `formatTanggalSheet()` mengembalikan string mentah).
  - Menambahkan pass **pre-validasi** pada mode `append-missing` sebelum penulisan sel pertama ke sheet mana pun (`SETTING`, `DATA PELANGGAN`, `INPUT METER` termasuk header `LINK FOTO`, `RIWAYAT PEMBAYARAN`, `PEMBAYARAN`): bila ada transaksi baru kandidat yang memiliki tanggal kosong/tidak valid, seluruh batch ditolak dengan `code: "INVALID_TRANSACTION_DATE"` dan tanpa mutasi satu sel pun.
  - Menghapus fallback diam-diam `|| syncServerTs` saat menulis tanggal transaksi baru di fase 4 dan menggantinya dengan penjagaan fail-closed `if (!tglFmt || !txMonthKeySync)`.
  - Mengubah pengecekan periode aktif dari fail-open (`!serverMonthKeySync || !txMonthKeySync || ...`) menjadi **fail-closed**: `Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync)`.

### 5.5 `src/utils/__tests__/coreLogic.test.ts`
- Mengimpor `HTTP_RETRY_BACKOFF_MS` dan `MAX_HTTP_4XX_ATTEMPTS` dari `../offlineSync`.
- Memperbarui pengujian `q-http-err` (HTTP `502`) untuk memverifikasi backoff `nextRetryAt` dan bahwa pemanggilan ulang sebelum waktunya tidak memicu `fetch`.
- Menambahkan pengujian regresi `NW-02`:
  1. HTTP `429` dengan eskalasi backoff eksponensial 6 kali tanpa masuk dead-letter.
  2. HTTP `503` (4x berturut-turut) tidak menghabiskan kuota 5 percobaan HTTP `400` permanen setelahnya.
  3. Parameterisasi HTTP `400`, `404`, `413`, `422`: backoff bertahap, FIFO tidak dilompati sebelum percobaan ke-5, dead-letter `HTTP_4XX_REJECTED` pada percobaan ke-5, lalu item valid di belakangnya berhasil disinkronkan.
  4. HTTP `401` dan `403` dengan `{ authRequired: true }` memancarkan event `auth-expired` tepat 1 kali tanpa masuk dead-letter.
  5. HTTP `401` dan `403` berupa HTML/non-JSON proxy error menerapkan backoff tanpa memancarkan `auth-expired` dan tanpa membuang antrean.
  6. `AbortError` timeout menerapkan backoff tanpa masuk dead-letter dan menahan `fetch` selama jendela backoff.
  7. Isolasi kepemilikan tetap terjaga saat penolakan `HTTP_4XX_REJECTED` terjadi.

---

## 6. Penjelasan Teknis Keputusan Desain

1. **Pemisahan penghitung transient vs permanent pada `NW-02`:** Karena `OfflineActionItem` tidak boleh diubah skemanya untuk menjaga kompatibilitas penuh dengan `QUEUE_KEY` produksi yang sudah ada, penghitung eskalasi retry transient (`408`/`429`/`5xx`/timeout/proxy HTML `401`-`403`) ditempatkan di `Map` in-memory sementara `nextRetryAt` tetap dipersistensikan di `localStorage`. Dengan cara ini: (a) reload browser tetap menghormati jendela backoff aktif, (b) 4x gangguan `502` tidak akan membuat 1x error `400` langsung terbuang ke dead-letter, dan (c) format penyimpanan lama kompatibel 100%.
2. **Pre-validasi sebelum fase tulis pertama pada `NW-04`:** Di `append-missing`, penulisan terjadi berurutan pada `SETTING` → `DATA PELANGGAN` → `INPUT METER` → `RIWAYAT PEMBAYARAN`/`PEMBAYARAN`. Jika validasi tanggal hanya ditaruh di fase 4, kegagalan tanggal akan meninggalkan mutasi parsial di fase 1–3. Oleh sebab itu pass pre-validasi ditempatkan segera setelah pembacaan `serverPeriode`, bahkan sebelum penulisan header `LINK FOTO` di `INPUT METER`.
3. **Tidak memakai fallback `noTransaksi` untuk validasi `t.tanggal` pada `NW-04`:** `getTxMonthKeySheet(tglFmt, noTrx)` memiliki fallback regex `TRX-YYYYMM`. Untuk menolak tanggal invalid secara tegas, validasi memakai `parseValidTanggalMonthKey_(tglFmt)` murni terhadap hasil `formatTanggalSheet(t.tanggal)`.
4. **Cakupan status permanen konservatif pada `NW-02`:** Hanya `400`, `404`, `413`, dan `422` yang masuk kelompok `permanent_4xx`. Status tak terduga seperti `409`, `425`, atau `499` diperlakukan sebagai `retryable` agar tidak ada transaksi valid yang terbuang akibat perilaku edge/proxy.

---

## 7. Hasil `bun run lint` (`tsc --noEmit`)

- **Status:** **LULUS (exit code 0)**
- **Output:** Tidak ada error TypeScript (`$ tsc --noEmit`).

---

## 8. Hasil `bun run test` (`vitest run`)

- **Status:** **LULUS (exit code 0)**
- **Framework:** Vitest `v5.1.2`
- **Test Files:** `1 passed (1)` — `src/utils/__tests__/coreLogic.test.ts`
- **Tests:** **`130 passed (130)`** (120 tes eksisting tetap lulus + 10 tes baru Wave 1A termasuk 4 kasus parameterized `400`/`404`/`413`/`422`)
- **Durasi:** `1.42s`

*(Catatan: pada eksekusi pertama terjadi 1 kegagalan assertion pada tes baru `authRequired` karena `clearOfflineQueue`/`saveOfflineQueue` ikut memancarkan event `offline-queue-changed`/`offline-dead-letter-changed` ke mock `window.dispatchEvent`. Assertion dipersempit untuk menghitung khusus event `auth-expired`, lalu seluruh 130 tes lulus.)*

---

## 9. Hasil `node --check` pada 4 File Google Apps Script

Pemeriksaan dilakukan melalui salinan sementara di `/tmp` lalu salinan langsung dihapus:

- `Api.gs`: **OK**
- `Code.gs`: **OK**
- `Setup.gs`: **OK**
- `Migrasi.gs`: **OK**

Pemeriksaan tambahan terisolasi via Node `vm` langsung terhadap `Api.gs`:
- `formatTanggalSheet` + `parseValidTanggalMonthKey_`: **11/11 kasus PASS** (valid `YYYY-MM-DD HH:mm:ss`, `YYYY-MM-DD`, `DD/MM/YYYY HH:mm:ss`, ISO UTC, kabisat `2024-02-29`; menolak `""`, `"bukan-tanggal"`, `"2026-13-45"`, `"2026-02-30"`, non-kabisat `"2026-02-29"`).
- `normalizeRoleGas_`: **7/7 kasus PASS** (`admin`/`ADMIN` → `admin`, `petugas` → `petugas`, `pencatat`/kosong/`null`/role asing → `pencatat`).
- Sisa pola fallback `|| "petugas"` di `Api.gs`: **0 (tidak ditemukan)**.

---

## 10. Hasil Build & Inspeksi `CORE_SHELL_ASSETS`

Build dijalankan ke direktori sementara `/tmp/ams-w1a-dist` (tanpa menimpa workspace) lalu `/tmp/ams-w1a-dist` dihapus setelah verifikasi:

- **Command:** `bun run build -- --outDir /tmp/ams-w1a-dist`
- **Status:** **LULUS (exit code 0)**, `vite v8.4.5`, selesai dalam `4.19s` (`1910 modules transformed`)
- **`PAGE_CACHE` di `sw.js`:** `'air-pages-v5'`
- **`ASSET_CACHE` di `sw.js`:** `'air-assets-v5'`
- **`CORE_SHELL_ASSETS` (5 file — seluruhnya `exists=true`):**

| File | Ada di Disk | Ukuran |
|---|---|---|
| `/assets/index-DFMmIV6I.css` | `true` | 112.388 B |
| `/assets/index-DSVB9JS2.js` | `true` | 216.569 B |
| `/assets/rolldown-runtime-C_36Fl_j.js` | `true` | 980 B |
| `/assets/vendor-icons-DnXuNEHW.js` | `true` | 37.855 B |
| `/assets/vendor-react-DTnkcItd.js` | `true` | 404.378 B |
| **TOTAL** | **5/5** | **772.170 B (754,07 KB)** |

- **Pemeriksaan eksklusi (`FORBIDDEN_HITS`):** `[]` (tidak memuat `vendor-excel` [927 KB], `vendor-pdf` [431 KB], `html2canvas` [199 KB], `index.es` [151 KB], `purify.es` [32 KB], `Api-*` [185 KB], `Code-*` [106 KB], `Setup-*` [31 KB], `Migrasi-*` [16 KB]).
- **Pemeriksaan `.gs` (`GS_HITS`):** `[]`.

---

## 11. Hasil Pengujian Backoff & Klasifikasi HTTP (`NW-02`)

| Skenario | Perilaku Aktual | Dead-Letter | `nextRetryAt` |
|---|---|---|---|
| HTTP `429` (6x berturut-turut) | Retryable dengan eskalasi 15s → 60s → 300s → 900s → 1800s → 1800s | Tidak | Terisi, menahan `fetch` sebelum jatuh tempo |
| HTTP `502` / `503` | Retryable dengan eskalasi backoff; `item.attempts` tetap `0` | Tidak | Terisi, menahan `fetch` sebelum jatuh tempo |
| 4x HTTP `503` lalu HTTP `400` | `503` tidak mencemari kuota `attempts`; `400` tetap mendapat 5 percobaan penuh | Hanya pada percobaan `400` ke-5 (`HTTP_4XX_REJECTED`) | Terisi pada setiap kegagalan |
| HTTP `400`, `404`, `413`, `422` | Backoff bertahap 1–4 menjaga FIFO; percobaan ke-5 dead-letter & unblock item berikutnya | Ya, `HTTP_4XX_REJECTED` | Terisi pada percobaan 1–4 |
| HTTP `401` / `403` + `{ authRequired: true }` | Memancarkan `auth-expired` tepat 1x lalu berhenti | Tidak | Tidak diubah |
| HTTP `401` / `403` HTML/non-JSON proxy | Retryable dengan backoff tanpa memancarkan `auth-expired` | Tidak | Terisi (15s pada percobaan 1) |
| `AbortError` (timeout) | Retryable dengan backoff; `item.attempts` tetap `0` | Tidak | Terisi (15s pada percobaan 1) |
| `TypeError: Failed to fetch` (`q-net`) | Error jaringan murni; `attempts` tetap `0`, `nextRetryAt` tetap `undefined` | Tidak | Tidak diubah |
| Isolasi kepemilikan | Item milik `petugas1` tidak tersentuh saat item `admin1` mencapai `HTTP_4XX_REJECTED` | Hanya item `admin1` | Sesuai pemilik masing-masing |

---

## 12. Pemeriksaan Regresi

- Seluruh 120 pengujian eksisting di `coreLogic.test.ts` tetap lulus tanpa regresi (termasuk `q-net`, `NON_JSON_MAX_RETRIES`, `QuotaExceededError` FIFO guard, isolasi kepemilikan, foto offline, dan rollback).
- Tidak ada perubahan rumus Google Sheets, nama/urutan kolom, domain produksi, atau skema IndexedDB/`QUEUE_KEY`/`DEAD_KEY`.
- `build.modulePreload: false` dan `build.target: ['es2018', 'chrome69']` tetap utuh.
- Peringatan Vite `Some chunks are larger than 500 kB` berasal dari chunk lazy `vendor-excel` (927 KB) yang memang tidak termasuk `CORE_SHELL_ASSETS`.

---

## 13. Keterbatasan Pengujian

1. **Runtime browser nyata & Service Worker lifecycle:** Belum dilakukan pengujian install/activate cache `v5` dan simulasi cold-start offline penuh di browser nyata (Chrome/Safari/WebView).
2. **Perangkat Android 9 Pie:** Uji kompatibilitas nyata CSS Tailwind v4 dan perilaku PWA pada Android 9 belum dilakukan dan tetap menjadi prasyarat sebelum keputusan kompatibilitas akhir.
3. **Runtime Google Apps Script produksi:** `Api.gs` diverifikasi dengan `node --check` dan simulasi VM terisolasi untuk `formatTanggalSheet`, `parseValidTanggalMonthKey_`, dan `normalizeRoleGas_`, bukan dijalankan langsung di atas Google Sheets/Drive/LockService nyata.
4. **Hitung ulang `transientRetryCounts` setelah reload tab:** Bila pengguna me-reload browser di tengah backoff `429`/`5xx`, `nextRetryAt` tetap dipatuhi sampai jatuh tempo, tetapi urutan eskalasi delay dimulai lagi dari 15s (konsekuensi sengaja demi menjaga kompatibilitas skema `OfflineActionItem` tanpa field baru).

---

## 14. Risiko Tersisa

1. **Cache `v4` → `v5` saat tab lama masih terbuka:** Karena `SKIP_WAITING` tetap opt-in, tab lama mungkin baru beralih ke `v5` setelah seluruh tab aplikasi ditutup atau dimuat ulang penuh.
2. **Temuan Wave 1B belum ditangani:** `T3-02` (`replace-master` rollback/validasi menyeluruh), `T4-01` (konsistensi revisi/pembatalan multi-sheet), dan `T7-01` (deteksi read-only divergensi `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN`).
3. **Temuan Wave 1C / Deferred belum ditangani:** `NW-05` (`SyncModal` abort/unmount guard), `NW-06` (`AuditLogView`/`App.tsx` timeout & AbortController), dan `NW-07` (persetujuan revisi periode tertutup dari Dashboard tetap dinonaktifkan).
4. **Kompatibilitas Android 9 Pie:** Belum terverifikasi pada perangkat fisik.

---

## 15. Rekomendasi Tahap Berikutnya

1. **STOP pada implementasi.** Jangan langsung memulai Wave 1B, Wave 1C, ataupun deployment.
2. Lakukan **audit pascaimplementasi Wave 1A (STRICT READ-ONLY)** setelah mendapat persetujuan eksplisit pemilik proyek.
3. Jika audit pascaimplementasi Wave 1A dinyatakan lulus, lanjutkan secara bertahap dengan persetujuan terpisah:
   - **Wave 1B** (`T3-02` validasi menyeluruh sebelum mutasi, `T4-01`, dan `T7-01` mode laporan read-only saja).
   - **Wave 1C** (`NW-05`, `NW-06`; `NW-07` tetap dinonaktifkan sesuai keputusan pemilik proyek).
4. Lakukan uji cold-start offline & update Service Worker `v4 → v5` di browser nyata serta uji perangkat fisik **Android 9 Pie** sebelum rilis produksi penuh.

---

*Laporan implementasi Wave 1A disimpan di `/audit/14-IMPLEMENTASI-WAVE-1A.md`. Seluruh perubahan dibatasi ketat pada 5 file allowlist. Tidak ada commit, push, deploy, atau perubahan Google Sheets. Menunggu persetujuan eksplisit pemilik proyek untuk audit pascaimplementasi Wave 1A (STRICT READ-ONLY).*
