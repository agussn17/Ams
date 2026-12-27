# 24 — Laporan Audit Ulang Final Pascaimplementasi Wave 1 (1A–1C-R1)

**Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0  
**Repository acuan:** `https://github.com/agussn17/Ams/`  
**Domain produksi:** `https://banyu-ams.pages.dev/` *(belum diperbarui dari workspace ini)*  
**Workspace aktual:** Root workspace (`/`) — terdapat 24 dokumen di `/audit/` (`00`–`23`) sebelum laporan ini dibuat  
**Mode Audit:** **STRICT READ-ONLY** — seluruh angka dan bukti di bawah diambil langsung dari pembacaan file aktual dan eksekusi perintah terbaru pada sesi ini  
**Keputusan Akhir:** **B. LULUS DENGAN CATATAN (SIAP UJI STAGING, BELUM SIAP DEPLOY PRODUKSI TANPA UJI RUNTIME)**

---

## 1. Status Verifikasi Otomatis Terkini

Seluruh pemeriksaan dijalankan ulang langsung pada kondisi workspace saat ini:

| Pemeriksaan | Perintah / Metode | Hasil Aktual |
| :--- | :--- | :--- |
| TypeScript check | `bun run lint` (`tsc --noEmit`) | **PASS** — exit 0, 0 error |
| Unit & integration test | `bun run test` (`vitest run`, v5.1.2) | **PASS** — `133/133` tests passed (`1.28s`, 1 test file) |
| Production build terisolasi | `bun run build -- --outDir /tmp/ams-reaudit-dist` | **PASS** — `1910` modul, selesai dalam `1.45s` (folder sementara dihapus) |
| Sintaks Google Apps Script | Node `vm.Script` | **PASS** — `Setup.gs` (`31,020 B`), `Code.gs` (`126,606 B`), `Api.gs` (`196,799 B`), `Migrasi.gs` (`16,566 B`) |
| Versi Cache Service Worker | Baca `sw.js` hasil build | `PAGE_CACHE = 'air-pages-v5'`, `ASSET_CACHE = 'air-assets-v5'` |
| Graf dependensi statis `CORE_SHELL_ASSETS` | Analisis regex impor statis dari `index.html` → seluruh chunk JS statis | **PASS** — `6` file (`779,416 B`), `MISSING_IN_CORE: []`, `PRELOAD_IN_CORE: true`, `PDF_IN_CORE: false`, `EXCEL_IN_CORE: false` |

Rincian graf impor statis hasil build terbaru (`entry`: `/assets/index-Coa5aU1D.js`):
- `/assets/index-Coa5aU1D.js` → `rolldown-runtime`, `vendor-icons`, `vendor-react`, `vite-preload`
- `/assets/vendor-react-DTnkcItd.js` → `rolldown-runtime`, `vendor-icons`
- `/assets/vendor-icons-DnXuNEHW.js` → `rolldown-runtime`
- `/assets/rolldown-runtime-C_36Fl_j.js` → `[]`
- `/assets/vite-preload-BIL1PvWf.js` → `[]`
- CSS di `CORE_SHELL_ASSETS`: `/assets/index-DFMmIV6I.css`
- Chunk berat yang tetap **di luar** precache inti: `vendor-pdf-CRRVqzqe.js` (`429.78 kB`), `vendor-excel-DCjFH7Xz.js` (`927.54 kB`).

*(Catatan teknis: `vite-reporter` tetap menampilkan peringatan standar ukuran chunk > 500 kB akibat `vendor-excel`, tetapi chunk tersebut lazy-loaded dan dikecualikan dari `CORE_SHELL_ASSETS`.)*

---

## 2. Matriks Audit Ulang Seluruh Temuan Wave 1

### A. Wave 1A & 1A-R1 — Keandalan PWA & Backend Kritis

| ID | Status Verifikasi | Bukti Kode Aktual |
| :--- | :--- | :--- |
| **NW-01** | **TERVERIFIKASI LULUS (Statis & Build)** | `vite.config.ts:39–160` (`precacheCoreShellPlugin`) menelusuri entry chunk beserta transitive static `imports` dan `viteMetadata.importedCss`, melewati `dynamicImports`, serta menggagalkan build bila ada dependensi statis lokal yang hilang atau terkena pola eksklusi (`vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`, `/.gs/`). |
| **NW-09** | **TERVERIFIKASI LULUS (Statis & Build)** | `vite-preload-BIL1PvWf.js` terpisah dari `vendor-pdf` dan termasuk dalam `CORE_SHELL_ASSETS`; `vendor-pdf` tidak muncul di `STATIC_EDGES` entrypoint. |
| **NW-02** | **TERVERIFIKASI LULUS (Kode & Vitest)** | `src/utils/offlineSync.ts:37–41` mendefinisikan `PERMANENT_HTTP_4XX_STATUSES = Set([400, 404, 413, 422])`. Baris `853–893`: HTTP `401/403` non-JSON/HTML diperlakukan retryable; HTTP `408/429/5xx` retryable tanpa dead-letter; HTTP 4xx permanen masuk dead-letter dengan kode `HTTP_4XX_REJECTED` setelah `MAX_HTTP_4XX_ATTEMPTS` (5) dengan penjagaan urutan FIFO bila dead-letter gagal disimpan. Baris `921–925`: `AbortError`/`TimeoutError` retryable; error jaringan murni tidak menaikkan `attempts`. |
| **NW-03** | **TERVERIFIKASI LULUS (Grep `Api.gs` & `Code.gs`)** | Pencarian `"petugas"` / `'petugas'` di `Api.gs` dan `Code.gs` hanya menyisakan **4 baris** perbandingan/normalisasi eksplisit (`Api.gs:294, 3850, 3861, 4046`). Tidak ditemukan lagi fallback `"petugas"` otomatis pada backend. |
| **NW-04** | **TERVERIFIKASI LULUS (Kode)** | `Api.gs:2849–2887` memvalidasi seluruh tanggal transaksi baru sebelum menulis satu sel pun pada mode `append-missing`; `formatTanggalSheet` + `parseValidTanggalMonthKey_` menolak batch dengan pesan error bila kosong/tidak valid. Baris `3145` menjaga pengurangan tunggakan agar fail-closed bila periode/bulan tidak cocok. |

### B. Wave 1B & 1B-R1 — Integritas Data & Transaksi

| ID | Status Verifikasi | Bukti Kode Aktual |
| :--- | :--- | :--- |
| **T3-02, NW-17, NW-19** | **TERVERIFIKASI LULUS (Kode)** | `Api.gs:2705–2847` (`replace-master`) menjalankan `parseStrictNonNegNum_` (menolak `boolean`, `object`, string kosong/whitespace, nilai non-finite, dan `< 0`), memvalidasi `settings.tarifDefault > 0` (`INVALID_SETTINGS_DATA`), mengecek ID/nama kosong & duplikat pelanggan, menolak `meterRecords` duplikat maupun yatim (`!seenCustomerIds[vmIdKey]`, `INVALID_METER_DATA`), dan memvalidasi seluruh 8 field numerik meter sebelum backup Drive atau penulisan sel. Baris `3278–3371` menunda mutasi header `INPUT METER` `K1` dan menyimpan `oldInputK1Value` untuk rollback. |
| **T4-01, NW-16, NW-20** | **TERVERIFIKASI LULUS (Kode)** | `Code.gs:1387` (`revisiPembayaranApi`) dan `Code.gs:1724` (`batalkanPembayaran`) memiliki guard `POSSIBLE_PARTIAL_CANCEL` untuk mencegah pengaktifan ulang transaksi atau pengembalian tunggakan ganda saat `PEMBAYARAN` dan `RIWAYAT PEMBAYARAN` tidak sinkron. `Code.gs:1898–1925` (`sanitizeRollbackCell_`, `captureCellValueAndFormulaSafe_`, `captureRangeValuesAndFormulasSafe_`) menjaga rumus dan menetralkan string berawalan `=`, `+`, `-`, `@` saat rollback. |
| **T7-01, NW-18** | **TERVERIFIKASI LULUS (Kode — Read-Only)** | `Code.gs:1980–2203` (`deteksiDivergensiPembayaran`) bersifat read-only dan mencakup pemeriksaan `invalidAmounts` (pada `RIWAYAT PEMBAYARAN` & `PEMBAYARAN`) serta `idPelangganMismatches`. Tidak ada mutasi otomatis data pembayaran. |

### C. Wave 1C & 1C-R1 — Siklus Hidup UI, Timeout, dan Guard Sesi

| ID | Status Verifikasi | Bukti Kode Aktual |
| :--- | :--- | :--- |
| **NW-05** | **TERVERIFIKASI LULUS (Kode)** | `src/components/modals/SyncModal.tsx:108–143, 230–360, 418–575` menerapkan `isOpenRef`, `wasOpenRef`, `activeAbortControllerRef`, `requestSeqRef`, dan `abortActiveRequest()` pada close/unmount serta sebelum memulai pull/push baru. Seluruh callback dan state update terlindung oleh `isActiveSession()`. |
| **NW-06** | **TERVERIFIKASI LULUS (Grep & Kode)** | `src/components/views/AuditLogView.tsx:179–243` memakai timeout `15_000` ms yang mencakup `fetch()` dan `res.json()`. Seluruh **14 panggilan jaringan langsung** di `src/App.tsx` kini melalui `fetchWithTimeout` (`logout` pada baris `2949`) atau `fetchJsonWithTimeout` (13 baris: `2214, 2283, 2404, 2496, 2839, 3059, 3102, 3171, 3227, 3279, 3342, 3404, 6295`). Panggilan lain di `src/` hanya `LoginView.tsx:151`, `photoLoader.ts:182`, dan `offlineSync.ts:683,835` — seluruhnya sudah memiliki timeout. |
| **NW-07** | **TERVERIFIKASI NONAKTIF SESUAI KEPUTUSAN** | `grep` pada `src/components/views/DashboardView.tsx` menghasilkan `0` kecocokan untuk `allowClosedPeriod`/`closedPeriod`. Endpoint backend `Api.gs:358, 4272, 4279` dan `Code.gs:117, 1370, 1695` tetap fail-closed (`=== true`). Pada `Api.gs:4259`, argumen ke-8 yang bernilai `true` di `revisiMeterPelanggan` telah diverifikasi merupakan `konfirmasiLonjakan` (`Code.gs:741`), bukan override periode tertutup. |
| **NW-21** | **TERVERIFIKASI LULUS (Kode)** | `readJsonWithAbort` dan `fetchJsonWithTimeout` (`src/App.tsx:107–166`) serta `readJsonWithAbort` di `src/components/modals/SyncModal.tsx:24–43` menjaga timer timeout tetap aktif sampai `res.json()` selesai atau dibatalkan, tanpa risiko unhandled rejection. |
| **NW-22** | **TERVERIFIKASI LULUS (Kode)** | `SyncModal.tsx:108, 133–142` memakai `wasOpenRef` sehingga reset `urlInput`/`syncStatus`/`pushMode`/`confirmPhrase` hanya dijalankan pada transisi `false → true`. |
| **NW-23** | **TERVERIFIKASI LULUS (Kode)** | `App.tsx:3059–3080` (auto-fetch `getUsers` di `useEffect`) memakai `fetchJsonWithTimeout(..., { requireOk: true })`, mengecek `if (!ok) return;`, dan memvalidasi `isSameActiveAsyncSession` dengan `sessionEpochBefore` serta `actionUsername`. |

---

## 3. Batasan Nyata & Hal yang BELUM Terbukti (Tidak Boleh Diklaim Lulus)

Agar laporan ini jujur dan akurat, poin-poin berikut **belum pernah diuji** pada lingkungan nyata dari sesi ini:

1. **Runtime Google Apps Script & Google Sheets produksi/staging:** tidak ada eksekusi terhadap `SpreadsheetApp`, `DriveApp`, `LockService`, backup Drive nyata, kuota eksekusi GAS, maupun redirect HTTP asli Google Web App.
2. **Perangkat nyata Android 9 dan Android 14:** belum dilakukan uji instalasi PWA, cold-start offline (`air-pages-v5` / `air-assets-v5`), manajemen memori WebView/Chrome, maupun putus-sambung jaringan seluler di tengah sinkronisasi antrean.
3. **Deployment produksi & version control:** tidak ada `.git` commit, push ke GitHub, maupun deployment ke `https://banyu-ams.pages.dev/`. Aplikasi produksi masih berjalan pada build yang sebelumnya ter-deploy.
4. **Catat perilaku desain `NON_JSON_MAX_RETRIES`:** pada `src/utils/offlineSync.ts:901–920`, respons non-JSON dengan status HTTP `200` (bukan `401/403`) masih berpindah ke dead-letter setelah `MAX_NON_JSON_ATTEMPTS`. Ini adalah perilaku desain yang disengaja untuk mencegah antrean macet permanen jika URL Web App salah/bermasalah, tetapi wajib diuji saat staging agar tidak membingungkan operator.
5. **Validasi runtime `NW-24` (`approveRevisionRequest`):** meskipun `Api.gs:4272,4279` terlihat fail-closed secara statis (`data && data.allowClosedPeriod === true`), kasus ajuan `REVISI_BAYAR`/`BATAL_BAYAR` terhadap periode tertutup tetap harus diverifikasi pada staging GAS.

---

## 4. Kesimpulan Akhir

- **Kualitas kode & build lokal:** **LULUS (`B — Lulus dengan Catatan`)**. Seluruh temuan Wave 1A, 1A-R1, 1B, 1B-R1, 1C, dan 1C-R1 terverifikasi secara langsung pada source code aktual, `tsc --noEmit` bersih (`0` error), Vitest `133/133` lulus, sintaks 4 file `.gs` valid, dan `CORE_SHELL_ASSETS` mencakup 100% dependensi statis entrypoint (`MISSING_IN_CORE: []`).
- **Kesiapan produksi:** **BELUM DIREKOMENDASIKAN DEPLOY LANGSUNG** sebelum checklist uji runtime di `/audit/23-IMPLEMENTASI-WAVE-1C-R1.md` (GAS staging + `deteksiDivergensiPembayaran()` read-only + cold-start offline perangkat nyata Android 9 dan Android 14) diselesaikan dan dinyatakan lulus oleh pemilik proyek.
