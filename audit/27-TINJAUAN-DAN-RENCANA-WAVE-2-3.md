# 27 — TINJAUAN KODE & RENCANA IMPLEMENTASI WAVE 2–3 (AIR MANAGEMENT SYSTEM)

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Acuan Peta Jalan:** `audit/11-LAPORAN-FINAL.md` (Bagian 5) & `audit/26-AUDIT-ULANG-MENYELURUH-V2.md` (Bagian 5 & 8)
- **Tanggal Tinjauan:** 26 Desember 2026
- **Mode:** **STRICT READ-ONLY** — tidak ada kode aplikasi, konfigurasi, tes, maupun dokumen `/audit/00`–`/audit/26` yang diubah. Seluruh status dan nomor baris di bawah berasal dari pemeriksaan langsung terhadap kode aktual pada sesi ini.

---

## 1. Ringkasan Eksekutif

Berdasarkan pemeriksaan ulang langsung atas kelompok **Wave 2** dan **Wave 3**:
- **Wave 2 (Akurasi Bisnis, Konsistensi Skema & UX Lapangan):** Mayoritas item utama **TERBUKTI MASIH TERBUKA** di kode aktual dan siap dipecah menjadi 3 sub-gelombang aman (**Wave 2A, 2B, 2C**). Satu item (`T14-04`) terbukti **SEBAGIAN DIPERBAIKI** (`isValidGasWebAppUrl` sudah diterapkan di `App.tsx:6208`, sisa validasi skema/ukuran/integer), dan satu item (`T9-03` pada `SyncModal.tsx:163`) sudah terbungkus `try/finally`, sedangkan 4 titik `await import()` lain masih tanpa `try/catch`.
- **Wave 3 (Hardening, Performa & Kematangan Engineering):** Seluruh item kunci yang diperiksa ulang (**`T13-01..03`, `T13-06`, `T11-06`, `T2-02`, `T14-02`, `T14-05`, `T14-07`, `T14-08`, `T1-01..06`, `T15-02`, `T15-06`**) **TERBUKTI MASIH TERBUKA** dan aman dikerjakan secara bertahap setelah Wave 2.
- **Catatan Urutan Eksekusi:** Perubahan Wave 2 yang menyentuh backend GAS (`Code.gs`, `Setup.gs`, `Api.gs`) atau perilaku operasional bisnis (`Tunai` vs `Tunai + Transfer` pada rekonsiliasi kas, pemisah formula `;` vs `,`) memerlukan **keputusan produk/pemilik proyek** sebelum diimplementasikan agar tidak memicu regresi pada Google Sheets produksi.

---

## 2. Matriks Verifikasi Aktual — WAVE 2

### 2.1 Kelompok 2A — Rekonsiliasi Kas, Validasi Input & Umpan Balik UI

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T4-03` / `T8-01` / `T16-02` | SEDANG | **MASIH TERBUKA** | `CashReconciliationModal.tsx:42` (`totalKasSistem`) menjumlah semua metode aktif (`Tunai + Transfer`) sementara label `:88, :135, :178` & `Code.gs:2895` menyebut `"uang tunai fisik"`. `App.tsx:5964` menyetel `konfirmasiSelisihBesar: isOverSelisihLimit && cleanAlasan.length >= 15` secara otomatis. | Konfirmasi definisi bisnis (hanya `Tunai` atau tampilkan breakdown `Tunai` + `Transfer`), tambahkan checkbox konfirmasi eksplisit bila selisih melewati batas toleransi (`batasSelisihRekonsiliasi`). |
| `T8-02` | SEDANG | **MASIH TERBUKA** | `CashReconciliationModal.tsx:61–63` menimpa `targetCashInput` saat `totalKasSistem` berubah di latar belakang ketika modal terbuka. Baris `108–114` langsung menampilkan `successMsg` dan menutup modal dalam `1800ms` tanpa menunggu hasil `onReconcileCash`. | Pisahkan sinkronisasi ulang input (tampilkan banner perbedaan, jangan timpa input pengguna) dan ubah `onReconcileCash` agar mengembalikan status hasil sebelum menampilkan toast/menutup modal. |
| `T8-03` | SEDANG | **MASIH TERBUKA** | `CashReconciliationModal.tsx:72` memakai `Number(targetCashInput) || 0` (string kosong dianggap `0` valid) dan belum memeriksa `Number.isInteger(numTarget)`. | Tolak string kosong/non-digit, wajibkan integer `>= 0` dengan `Number.isInteger`, dan terapkan pola validasi seragam pada modal revisi meter/pembayaran. |
| `T9-03` | SEDANG | **SEBAGIAN TERBUKA** | `SyncModal.tsx:163` sudah di dalam `try/finally`, tetapi dynamic `import()` pada `LaporanView.tsx:232, 250, 281`, `ReportPrintModal.tsx:50`, dan `App.tsx:6098` belum dibungkus `try/catch`. | Bungkus seluruh `await import()` ekspor dengan `try/catch` yang menampilkan pesan error ramah saat offline/gagal muat chunk. |
| `T8-05` / `T9-05` / `T9-06` | SEDANG | **PERLU CEK DETAIL SAAT EKSEKUSI** | `PaymentRevisionModal.tsx:75, 136, 550` dan `App.tsx:5218–5649` sudah meneruskan `allowClosedPeriod` eksplisit; validasi `Number.isInteger` masih minim di form (`grep` hanya menemukan 3 titik di `auth.ts`, `formatters.ts`, `sheetGenerator.ts`). | Saat Wave 2A dikerjakan, lakukan audit baris-per-baris `DataPelangganView`, `PembayaranView`, `InputMeterView`, `SettingView`, dan `RiwayatPembayaranView` untuk umpan balik async & `Number.isInteger`. |

### 2.2 Kelompok 2B — Skema Google Sheets, Formula & Ekspor

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T4-05` / `T5-02` | SEDANG | **MASIH TERBUKA** | Pemisah argumen formula `;` masih di-*hardcode* di `Setup.gs:314, 483, 490–496, 538–544, 568–572`, `Code.gs` (`batalCatatMeter` / `pulihkanFormulaTunggakanLalu`), dan `appsScriptCode.ts:130, 148–152`. | Buat helper `getFormulaArgSep_(ss)` berbasis `ss.getSpreadsheetLocale()` atau dokumentasikan wajib locale `id_ID` jika tetap `;`; uji di staging kedua locale sebelum produksi. |
| `T5-03` | SEDANG | **MASIH TERBUKA** | `Setup.gs:572` memakai `SUMPRODUCT` rentang penuh `'RIWAYAT PEMBAYARAN'!$B$2:$B` & `$E$2:$E` tanpa filter baris numerik/non-kosong (rentan `#VALUE!` tersamar jadi `0` bila ada teks). | Batasi atau bungkus kolom nominal dengan `IFERROR(VALUE(...); 0)` / helper `SUMIFS` yang tahan teks non-numerik dan lebih ringan. |
| `T5-08` | RENDAH | **MASIH TERBUKA** | `Setup.gs:499` dan `Setup.gs:549` masih menulis string formula `LAPORAN` dengan `.setValues(...)` alih-alih `.setFormulas(...)`. | Ganti menjadi `.setFormulas(...)` agar konsisten dengan `Setup.gs:317` & `Code.gs:2959, 2972`. |
| `T7-02` / `T16-04` | SEDANG | **MASIH TERBUKA** | `appsScriptCode.ts:130, 148–152` memakai `;` dan *template* generasi awal `Setup.gs` perlu diselaraskan penuh dengan kolom `A:L` (`SERVER_TS`, `CLIENT_TS`, `CATATAN`, `KASIR_USERNAME`) serta sanitasi formula. | Lengkapi generator `appsScriptCode.ts` (`A:L`, batal/penyesuaian, sanitasi formula) agar identik dengan `Setup.gs:415`. |
| `T7-04` | SEDANG | **MASIH TERBUKA** | `sheetGenerator.ts:38` melewatkan format angka pada `rowNumber < 5`; `KASIR_USERNAME` dan `CLIENT_TS` tercantum (`:188–190`). | Perbaiki guard baris header per sheet (tidak global `< 5`) serta pastikan kolom `CLIENT_TS`/`KASIR_USERNAME` berisi data yang benar. |
| `T14-03` | SEDANG | **MASIH TERBUKA** | `sheetGenerator.ts:11` dan `AuditLogView.tsx:119` masih menggunakan `/^[=+\-@\t\r]/` (belum menangani spasi/newline awal seperti backend `safeCell_`). | Seragamkan ke `/^[ \t\r\n]*[=+\-@]/` (dan ekstraksi helper bersama `sanitizeSpreadsheetFormulaValue`). |
| `T14-04` | SEDANG | **SEBAGIAN DIPERBAIKI** | `handleImportJson` (`App.tsx:6148–6225`) **sudah** memvalidasi `isValidGasWebAppUrl` (`:6208`), tetapi belum memiliki batas ukuran input, validasi tipe integer ketat per field pelanggan/meter/transaksi, dan menolak nilai negatif/NaN secara eksplisit. | Tambahkan validasi skema ketat, batas ukuran payload, dan ringkasan item ditolak sebelum menimpa state lokal. |

### 2.3 Kelompok 2C — Offline, Dead-Letter, Media & Sesi Multi-Tab

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T10-06` | SEDANG | **MASIH TERBUKA** | `executeSaveMeter` (`App.tsx:4537–4545`) masih mengirim `{ action: 'saveMeter', id, meterKini, periode, petugas, fotoMeter, konfirmasiLonjakan }` tanpa `actionId` UUID. | Tambahkan `actionId` (UUID per submit) dan pastikan `Api.gs`/`Code.gs` melakukan dedup idempotensi untuk `saveMeter`. |
| `T10-04` | SEDANG | **MASIH TERBUKA** | `App.tsx:6470–6481`: tombol `"Tarik Ulang Data Server"` langsung memanggil `clearOfflineDeadLetters()` tanpa konfirmasi/pratinjau daftar aksi yang ditolak. *(Catatan positif: banner `unownedQueueCount` sudah tampil di `:6485`.)* | Tambahkan dialog konfirmasi yang menampilkan ringkasan aksi dead-letter (jenis aksi, pelanggan, alasan gagal) sebelum penghapusan. |
| `T10-05` | SEDANG | **MASIH TERBUKA** | `offlineSync.ts:661–747`: fungsi `enqueue()` dipanggil langsung tanpa pembungkus Web Lock (`navigator.locks`), berisiko *lost update* bila dua tab mengantrekan aksi bersamaan. | Bungkus read-modify-write `QUEUE_KEY` & `DEAD_KEY` dalam helper `withOfflineLock` (dengan fallback aman bila `navigator.locks` tak tersedia). |
| `T11-01` | SEDANG | **MASIH TERBUKA** | `offlinePhotoStore.ts:53–79` mengembalikan `cleanDataUrl` mentah (inline Base64 → masuk `localStorage`) saat `openPhotoDb()` gagal/diblokir tanpa peringatan ke pengguna. | Kembalikan status eksplisit / tampilkan peringatan kuota penyimpanan lokal saat fallback dari IndexedDB terjadi. |
| `T11-03` | SEDANG | **MASIH TERBUKA** | `useResolvedMeterPhoto.ts:27–28, 80–83`: untuk URL Drive penuh masih mem-probe `thumbnail` → `lh3` sebelum fallback `getPhoto` terautentikasi (menyebabkan 2 request gagal untuk foto `PRIVATE`). | Tambahkan flag/heuristik atau gunakan jalur `getPhoto` langsung untuk foto privat dari GAS guna menekan latensi seluler. |
| `T11-04` | SEDANG | **MASIH TERBUKA** | `pendingOrphanPhotoCleanupsRef.current.set(...)` hanya muncul di `App.tsx:5015` (`executeReviseMeter`), belum ada di `executeSaveMeter` saat `result.status === 'failed'` atau `QUEUE_FULL`. | Jadwalkan pembersihan foto yatim `pendingOrphanPhotoCleanupsRef` di `executeSaveMeter` identik dengan `executeReviseMeter`. |
| `T11-05` | RENDAH | **MASIH TERBUKA** | `offlinePhotoStore.ts:62` (`req.onerror`) tidak memanggil `db.close()`; `getOfflineMeterPhoto:93–108` tidak memiliki handler `tx.onerror`. | Tambahkan `db.close()` pada `req.onerror` dan lengkapi `tx.onerror` di `getOfflineMeterPhoto`. |
| `T2-04` | SEDANG | **MASIH TERBUKA** | `App.tsx:3779–3847` (`handleStorageSync`) belum memiliki `case STORAGE_KEY_CURRENT_USER:` untuk `event.newValue !== null` (ganti akun atau rotasi token di tab lain). | Tangani `STORAGE_KEY_CURRENT_USER` lintas tab dengan aman (perbarui sesi atau muat ulang/reset state per user bila username berubah). |
| `T2-03` | SEDANG | **MASIH TERBUKA** | `Api.gs:1212, 1344, 2257`: `createSessionToken` mengelola `AIR_USER_SES_` di luar `LockService.getScriptLock()` (`Api.gs:87–185` login sengaja di luar lock utama). | Gunakan lock terpisah berdurasi pendek (`tryLock(3000)`) atau struktur kunci per token untuk mengurangi risiko *lost update* saat login paralel. |
| `T12-02` / `T12-04` / `T12-07` | SEDANG / RENDAH | **SEBAGIAN / TERBUKA** | `public/sw.js:51, 63` sudah memiliki `skipWaiting()` & `clients.claim()`, tetapi belum ada listener/banner `updatefound`/`controllerchange` di `src/`, belum ada `offline.html`, dan belum ada `navigator.storage.persist()`. | Tambahkan deteksi pembaruan SW ringan, fallback `offline.html` pada precache inti, dan pemanggilan `navigator.storage.persist?.()` yang aman. |

---

## 3. Matriks Verifikasi Aktual — WAVE 3

### 3.1 Kelompok 3A — Performa, Memori & Penyimpanan

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T13-01` | SEDANG | **MASIH TERBUKA** | `App.tsx:2791`: `const BASE_POLL_MS = 8_000;` (~450 req/jam per perangkat saat tab aktif). | Naikkan default atau buat adaptif (`20_000–30_000ms` saat tidak ada aksi aktif / segera polling saat fokus atau online kembali). |
| `T13-02` | SEDANG | **MASIH TERBUKA** | `App.tsx:3643–3714`: kegagalan `safeSetLocalStorage` untuk `users`, `settings`, `customers`, `transactions`, `revisionRequests`, `periodReports` tidak memberi peringatan ke pengguna (hanya `meterRecords:3667` yang memiliki fallback strip inline). | Tambahkan throttling peringatan *toast/banner* bila `safeSetLocalStorage` gagal akibat kuota penuh. |
| `T13-03` | SEDANG | **MASIH TERBUKA** | `LaporanView.tsx:487` memanggil `filterTransactionsByPeriod` per periode di dalam render loop; `DashboardView.tsx:184` menyalin & menyortir ulang `customersWithSyncedDebt` tanpa `useMemo`. | Bungkus keduanya dengan `useMemo` berbasis dependensi minimal. |
| `T13-06` | RENDAH | **MASIH TERBUKA** | `App.tsx:3548–3584` (`prefetchViews`) belum memeriksa `navigator.connection?.saveData` atau `effectiveType` (`2g`/`slow-2g`). | Lewati prefetch latar bila `saveData === true` atau jaringan sangat lambat. |
| `T11-06` / `T13-04` | RENDAH / SEDANG | **MASIH TERBUKA** | `photoLoader.ts:7, 219–223`: `MAX_CACHE_ENTRIES = 60` dengan eviksi FIFO (bukan LRU), berpotensi menahan ~32 MB+ Base64 di heap RAM Android 9. | Turunkan batas (mis. `20–30` entri) dan ubah menjadi LRU (`delete` lalu `set` ulang saat cache hit). |

### 3.2 Kelompok 3B — Keamanan Lanjutan & Dependensi

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T2-02` | SEDANG | **MASIH TERBUKA** | `Api.gs:853` tetap memakai prefix `pbkdf2_sha256$` dan fallback legacy `sha256:` (`Api.gs:955`, `src/utils/auth.ts:58, 137`) masih diterima (otomatis di-upgrade saat login di `Api.gs:1196, 2080`). | Dokumentasikan algoritma aktual secara akurat (iterated HMAC-SHA256) dan jadwalkan rencana sunset format legacy `sha256:` bila seluruh pengguna sudah bermigrasi. |
| `T14-02` | SEDANG | **MASIH TERBUKA** | `bun audit v1.4.5`: `1` moderate transitif (`uuid@8.3.2` via `exceljs`, `GHSA-w5hq-g745-h8pq`). | Pantau rilis `exceljs` terbaru yang menaikkan `uuid`; jangan lakukan override paksa tanpa uji ekspor Excel karena perbedaan API major `uuid`. |
| `T14-05` | SEDANG | **MASIH TERBUKA** | `Api.gs:4735–4768` (`finalizeAllDataForSession_`): role `pencatat` sudah dikosongkan `transactions: []`, tetapi tetap menerima `settings` penuh (`namaBankRek`, `batasSelisihRekonsiliasi`) dan `customers` beserta tunggakan penuh. | Konfirmasi apakah UI `InputMeterView` milik `pencatat` membutuhkan field tunggakan/rekening; bila tidak, saring field sensitif tersebut di server. |
| `T14-07` | RENDAH | **MASIH TERBUKA** | `public/_headers:1–7`: CSP sudah ketat (`script-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), belum memuat `object-src 'none'`, `upgrade-insecure-requests`, dan `Cross-Origin-Opener-Policy`. | Tambahkan direktif pengerasan CSP dan verifikasi respons header live di `https://banyu-ams.pages.dev/`. |
| `T14-08` | RENDAH | **MASIH TERBUKA** | `triggerJsonBackupDownload` (`App.tsx:6114–6127`) menyertakan `syncConfig` (termasuk `webAppUrl`) di file cadangan JSON. | Opsional sediakan checkbox `"Sertakan URL koneksi Apps Script"` (default nonaktif untuk berbagi file cadangan dengan aman). |

### 3.3 Kelompok 3C — Toolchain, Pengujian, CI & Refaktor

| ID | Risiko Baseline | Status Aktual (26 Des 2026) | Bukti Kode Aktual | Rencana Perbaikan |
|---|---|---|---|---|
| `T1-01` | SEDANG | **MASIH TERBUKA** | `bun.lock:6` masih bernama `"react-example"`. | Sinkronkan nama workspace dengan `package.json` (`air-management-system`). |
| `T1-02` | SEDANG | **MASIH TERBUKA** | `tsconfig.json` masih `"target": "ES2022"` vs target JS Vite `chrome69`. | Selaraskan target TypeScript atau tetapkan dukungan versi minimum Chrome resmi (sekaligus selaras dengan `T12-05`/`T15-01`). |
| `T1-03` | RENDAH | **MASIH TERBUKA** | `autoprefixer` masih tercantum di `package.json` tanpa konfigurasi PostCSS. | Hapus dependensi tak terpakai. |
| `T1-05` / `T1-06` / `T15-02` / `T15-06` | RENDAH / SEDANG | **MASIH TERBUKA** | `.github/workflows/ci.yml:24` memakai `bun audit --audit-level=high`, tidak ada cek sintaks `*.gs` (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`), dan `scripts.lint` hanya `tsc --noEmit`. | Tambahkan langkah `vm.Script` sintaks `*.gs` di CI, tambahkan pelaporan `bun audit` non-blocking untuk level `moderate`, dan pertimbangkan ESLint ringan untuk React Hooks. |
| `T1-04` / `T15-03..07` | RENDAH / SEDANG | **MASIH TERBUKA** | `App.tsx` `6.610` baris (`wc -l`), `coreLogic.test.ts` `4.695` baris (1 file), `vendor-excel` `927.54 kB` (lazy). | Pecah secara inkremental setelah Wave 2 stabil: ekstrak helper murni dari `App.tsx`, tambah unit test `sheetGenerator`/`photoLoader`/`appsScriptCode`, dan siapkan smoke test E2E. |

---

## 4. Urutan Eksekusi yang Direkomendasikan

Agar risiko regresi tetap rendah dan setiap perubahan mudah diaudit:

1. **Prasyarat Sebelum Deploy:** Jalankan uji staging & perangkat nyata Android 9/14 sesuai **`audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`** (termasuk verifikasi visual CSS `5 @layer` / `320 color-mix(` dan `deteksiDivergensiPembayaran()` read-only).
2. **Wave 2A (Frontend Aman, Tanpa Ubah Backend GAS):**
   - `T10-06` (`actionId` sisi klien — koordinasi dedup `Api.gs` bila perlu), `T11-04` (cleanup foto yatim `executeSaveMeter`), `T11-01` & `T11-05` (`offlinePhotoStore.ts`), `T10-04` (konfirmasi sebelum hapus dead-letter), `T10-05` (Web Lock `enqueue`), `T2-04` (multi-tab `STORAGE_KEY_CURRENT_USER`), `T9-03` (`try/catch` dynamic import), `T14-03` (sanitasi ekspor spasi/newline awal), `T14-04` (validasi skema ketat `handleImportJson`).
3. **Wave 2B (Keputusan Bisnis & UX Kas/Modal):**
   - `T4-03`/`T8-01`/`T8-02`/`T8-03`/`T16-02` (rekonsiliasi kas `Tunai` vs `Tunai + Transfer`, checkbox konfirmasi selisih besar, tunggu hasil async, `Number.isInteger`).
4. **Wave 2C (PWA Polish & Konsistensi Skema Sheets):**
   - `T12-02`/`T12-04`/`T12-07` (UI update SW, `offline.html`, `storage.persist()`), `T5-08` (`setFormulas`), `T5-03` (`SUMPRODUCT` aman teks), `T7-02`/`T7-04` (`appsScriptCode.ts` & `sheetGenerator.ts`), dan evaluasi locale `T4-05`/`T5-02`.
5. **Wave 3 (Hardening, Performa & CI):**
   - `T13-01` (polling adaptif), `T13-02` (warning kuota `safeSetLocalStorage`), `T13-03` (`useMemo`), `T13-06` (`saveData`), `T11-06` (LRU cache foto lebih kecil), `T14-07` (header CSP), `T14-08` (backup JSON opsional tanpa URL), `T1-01..03`, `T1-06`/`T15-02`/`T15-06` (CI sintaks `*.gs` & audit moderate).

---

**Dokumen tinjauan selesai dalam mode STRICT READ-ONLY — tidak ada kode aplikasi yang diubah. Siap lanjut ke implementasi Wave 2A apabila Anda menyetujui urutan di atas.**
