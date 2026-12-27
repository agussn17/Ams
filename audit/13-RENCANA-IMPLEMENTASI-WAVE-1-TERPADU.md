# RENCANA IMPLEMENTASI TERPADU WAVE 1 — AIR MANAGEMENT SYSTEM (AMS)
**(Wave 1A + Wave 1B + Wave 1C)**

---

## 1. Identitas dan Tujuan Perencanaan

- **Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository acuan:** `https://github.com/agussn17/Ams/`
- **Domain produksi:** `https://banyu-ams.pages.dev/`
- **Tanggal perencanaan:** 25 Desember 2026
- **Sumber audit utama:** `/audit/12-AUDIT-PASCAIMPLEMENTASI-WAVE-1.md`
- **Sumber audit pendukung:** `/audit/03-AUDIT-BACKEND.md` (`T3-01`, `T3-02`, `T4-01`), `/audit/04-INTEGRITAS-GOOGLE-SHEETS.md` (`T7-01`)
- **Mode tahap ini:** **PERENCANAAN SAJA (NO CODE CHANGES)** — tidak ada kode aplikasi, konfigurasi, GAS, Google Sheets, atau dokumen audit `00`–`12` yang diubah.
- **Stack terverifikasi (`package.json`):** React `19.0.1`, Vite `8.3.7` (Rolldown), Tailwind CSS `4.3.3`, TypeScript `7.0.2`, Vitest `5.1.2`.
- **Tujuan:** Menyusun satu rencana implementasi terpadu, aman, dan berurutan untuk menutup seluruh temuan tersisa pascaimplementasi Wave 1 pada:
  - **Wave 1A:** Keandalan PWA & Backend (`NW-01`, `NW-02`, `NW-03`, `NW-04`, plus koordinasi versi cache `NW-08`).
  - **Wave 1B:** Integritas Data & Transaksi (`T3-02`, `T4-01`, `T7-01`).
  - **Wave 1C:** Ketahanan Frontend & Session (`NW-05`, `NW-06`, `NW-07`, `NW-08`).

### Batasan Wajib yang Dipatuhi
1. Tidak mengubah arsitektur aplikasi, autentikasi (selain konsistensi fallback role `NW-03`), rumus tagihan/denda/saldo/pembayaran, struktur kolom Google Sheets, format `QUEUE_KEY`/`DEAD_KEY`, maupun skema IndexedDB.
2. Tidak menghapus data atau riwayat transaksi.
3. Tidak melakukan deploy, commit, push, atau perubahan GAS produksi tanpa persetujuan eksplisit.
4. Seluruh path mengacu ke struktur workspace aktual (root `/`).

---

## 2. Ringkasan Seluruh Temuan

| Wave | ID | Keparahan | Ringkasan Masalah |
|---|---|---|---|
| **1A** | `NW-01` | **TINGGI** | Precache `sw.js` hanya memuat `index-*.js` & `index-*.css`; chunk dependensi statis (`vendor-react`, `vendor-icons`, `rolldown-runtime`) tidak ikut diprecache karena `build.modulePreload: false` menyembunyikannya dari `index.html`. |
| **1A** | `NW-02` | **TINGGI** | `offlineSync.ts` menghentikan `flushQueue` dengan `break;` tanpa backoff/batas retry pada error HTTP `>= 400`; dipadukan polling `runVersionCheck` tiap 8 detik berisiko memukul GAS tanpa henti. |
| **1A** | `NW-03` | **SEDANG** | Dua baris tersisa di `Api.gs` (`1777` `updateUserApi`, `1905` `deleteUserApi`) masih memakai fallback `"petugas"` alih-alih `normalizeRoleGas_`. |
| **1A** | `NW-04` | **SEDANG** | Filter periode pada `append-missing` (`Api.gs:2943`) bersifat *fail-open* ketika `txMonthKeySync` kosong/tak ter-parse (`!txMonthKeySync` menghasilkan `true`). |
| **1B** | `T3-02` | **SEDANG** | `replace-master` (`Api.gs:2995-3090`) sudah mem-prebuild baris sebelum `clearContent()`, namun `clearContent()` → `setValues()` tetap non-atomik, `sheetSetting` ditulis lebih awal, dan `NaN` pada `tunggakan` masih terkoersi ke `0` (`LUNAS`). |
| **1B** | `T4-01` | **SEDANG** | `revisiPembayaranApi` & `batalkanPembayaran` (`Code.gs:1455-1508, 1629-1686`) sudah memindah tulis `RIWAYAT` ke akhir, namun tetap non-atomik: kegagalan setelah mutasi `DATA PELANGGAN` memungkinkan retry `batalkanPembayaran` me-refund dua kali. |
| **1B** | `T7-01` | **TINGGI** | Dual-write `PEMBAYARAN` (9 kolom `A:I`) vs `RIWAYAT PEMBAYARAN` (12 kolom `A:L`) belum memiliki deteksi divergensi/rekonsiliasi otomatis; komentar kolom `PaymentTransaction` di `src/types/index.ts:64-72` masih merujuk skema `PEMBAYARAN` lama. |
| **1C** | `NW-05` | **SEDANG** | `SyncModal` tetap *mounted* saat `isOpen=false` (`App.tsx:6269`), sehingga menutup modal tidak membatalkan `fetch()` 30s dan tidak mencegah pembaruan state/sinkronisasi setelah modal ditutup. |
| **1C** | `NW-06` | **SEDANG** | 14 panggilan `fetch()` langsung di `App.tsx` dan `AuditLogView.tsx:184` belum memakai timeout `AbortController`; beberapa (`2290`, `2356`, `6006`) belum memverifikasi `sessionEpochRef` setelah `await`. |
| **1C** | `NW-07` | **RENDAH** | Setelah backend `approveRevisionRequestApi_` fail-closed terhadap `allowClosedPeriod`, UI persetujuan di `DashboardView.tsx:371-418` → `App.tsx:5508-5553` belum memiliki konfirmasi eksplisit periode tertutup. |
| **1A/1C** | `NW-08` | **RENDAH** | Versi cache SW masih `air-pages-v4` / `air-assets-v4`; strategi bump versi dan pembaruan cache yang aman untuk tab aktif perlu diselaraskan dengan perbaikan `NW-01`. |

---

## 3. Matriks Temuan dan Status Aktual (Terverifikasi dari Kode)

| ID | File & Baris Aktual | Kondisi Kode Aktual | Akar Masalah Teknis | Target Perbaikan |
|---|---|---|---|---|
| `NW-01` | `vite.config.ts:7-48, 60`; `public/sw.js:5-17, 34-47` | `precacheCoreShellPlugin` mem-parse `dist/index.html` dengan regex `/(?:src\|href)=["'](\/assets\/[^"'?#]+)["']/gi`. Karena `modulePreload: false` (`vite.config.ts:60`), `index.html` hanya berisi `index-*.js` & `index-*.css`. | Plugin membaca HTML output, bukan graf impor `generateBundle` (Rolldown/Rollup) atau `manifest.json`. | Ubah plugin build untuk menelusuri `bundle` output secara rekursif dari entry chunk (`isEntry === true` → `imports` statis + `viteMetadata.importedCss`), lalu kecualikan pola lazy/berat (`vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`, `.gs`). Pastikan `vendor-react`, `vendor-icons`, dan `rolldown-runtime` masuk `CORE_SHELL_ASSETS`. |
| `NW-02` | `src/utils/offlineSync.ts:16-33, 89-99, 600-635, 775-816`; `src/App.tsx:2684-2691` | `isHttpErrorResponse` mengembalikan `true` untuk semua `!res.ok \|\| status >= 400`. `flushQueue` langsung `break;` tanpa update `attempts`/`nextRetryAt`. `runVersionCheck` memanggil `flushOfflineActions` tiap 8 detik. | Tidak ada klasifikasi HTTP status (4xx permanen vs 408/429/5xx sementara vs timeout jaringan) dan tidak ada backoff pada error HTTP. | Klasifikasikan respons: (a) `408`/`429`/`>=500` & network/timeout → **retryable dengan backoff `nextRetryAt`** (tanpa langsung dead-letter); (b) `401`/`403` → cek payload `authRequired` dulu, jika non-JSON/HTML proxy beri backoff & sinyal peringatan sesi; (c) `4xx` lain (mis. `400`/`404`/`413`/`422`) → backoff terbatas lalu **keputusan pemilik proyek** apakah dipindah ke dead-letter setelah N percobaan (lihat Bagian 11). |
| `NW-03` | `Api.gs:1777` (`updateUserApi`), `Api.gs:1905` (`deleteUserApi`), `Api.gs:292` (`processPayment` — catatan) | `Api.gs:1777` & `1905` memakai `String(... \|\| "petugas").trim().toLowerCase()`. `Api.gs:3502-3507` `normalizeRoleGas_` sudah fallback ke `"pencatat"`. | Patch Wave 1 sebelumnya hanya mengganti `Api.gs:1883`, melewatkan `1777` & `1905`. `Api.gs:292` masih memakai blacklist `=== "pencatat"`. | Ganti `1777` dan `1905` memakai `normalizeRoleGas_(...)`. Pada `Api.gs:292`, ubah menjadi allowlist eksplisit (`role !== "admin" && role !== "petugas"` → tolak `forbidden`). |
| `NW-04` | `Api.gs:2904-2949` (`sinkronkanSemuaDataDariApp` `append-missing`) | Baris `2943`: `var isSameActivePeriodSync = !serverMonthKeySync \|\| !txMonthKeySync \|\| txMonthKeySync === serverMonthKeySync;` | Ketika `serverMonthKeySync` diketahui namun tanggal transaksi kosong/invalid (`txMonthKeySync === ""`), transaksi tetap memotong saldo periode aktif. | Validasi tanggal transaksi sebelum memasukkan/memotong saldo: jika `formatTanggalSheet(t.tanggal)` kosong/invalid → **tolak/lewati baris** dan laporkan jumlah transaksi dilewati (`counts.transactionsSkipped`). Untuk pemotongan saldo, wajibkan `serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync` (fail-closed). |
| `T3-02` | `Api.gs:2995-3095` (`sinkronkanSemuaDataDariApp` `replace-master`) | `cRows` dan `mRows` dibangun sebelum `clearContent()`, namun: (1) `Number(c.tunggakan) \|\| 0` mengkoersi `NaN` → `0` (`LUNAS`); (2) `sheetSetting` ditulis sebelum `sheetPelanggan`/`sheetInput`; (3) `clearContent()` lalu `setValues()` tidak dipulihkan otomatis bila `setValues()` gagal. | Tidak ada validasi ketat angka pelanggan sebelum fase tulis dan tidak ada strategi *overwrite-then-trim* / rollback snapshot memori. | (1) Validasi seluruh `cRows` (`id`, `meterAwal` finite ≥ 0, `tunggakan` finite ≥ 0, bukan string invalid) sebelum fase tulis (dan tentukan kebijakan reject vs skip — lihat Bagian 11). (2) Gunakan pola **write-over-existing lalu `clearContent()` hanya sisa baris lama** (`lastRow > newLength`) sehingga sheet tidak pernah dalam keadaan kosong total saat `setValues()` dipanggil, plus rollback memori `try/catch` dari `oldCustomerVals`/`oldInputVals` + backup Drive yang sudah ada. (3) Tulis `sheetSetting` paling akhir setelah `sheetPelanggan` & `sheetInput` sukses. |
| `T4-01` | `Code.gs:1310-1546` (`revisiPembayaranApi`), `Code.gs:1548-1715` (`batalkanPembayaran`) | Keduanya sudah memindahkan tulis `RIWAYAT` (dan cache `AIR_REVPAY_`) ke akhir. Namun tidak ada penanda *in-progress*/kompensasi bila `DATA PELANGGAN` berhasil berubah lalu `RIWAYAT` gagal ditulis. | Google Sheets tidak menyediakan transaksi ACID multi-sheet; retry pasca *partial write* tidak dapat membedakan apakah saldo sudah pernah dikembalikan/diubah. | Tambahkan **mekanisme kompensasi in-memory snapshot (`try/catch`)** untuk mengembalikan `DATA PELANGGAN`, `INPUT METER`, dan `PEMBAYARAN` jika penulisan `RIWAYAT` gagal + catat marker rekonsiliasi/idempotensi `[id:<requestKey>]` atau `txState` pada catatan `PEMBAYARAN` sehingga retry dapat mendeteksi apakah saldo/pembayaran sudah terproses dan mencegah double-refund / double-diff. |
| `T7-01` | `Code.gs:1185-1218, 1455-1505, 1629-1686`; `Api.gs:2915-2975`; `src/types/index.ts:63-75` | `RIWAYAT PEMBAYARAN` (A:L, sumber kebenaran API) & `PEMBAYARAN` (A:I, mirror) ditulis berurutan tanpa pengecekan konsistensi. Komentar `src/types/index.ts:64-72` masih menyebut posisi kolom `PEMBAYARAN`. | Evolusi skema tanpa alat deteksi/rekonsiliasi divergensi dan tanpa pembaruan komentar tipe. | (1) Pertahankan urutan kolom `A:I` & `A:L` apa adanya. (2) Tambahkan fungsi helper backend baca-saja/rekonsiliasi terukur (`cekKonsistensiPembayaranRiwayat_`) dan menu/opsi laporan ketidaksesuaian (serta opsi perbaikan terarah dari `RIWAYAT` → `PEMBAYARAN` hanya dengan persetujuan manusia — lihat Bagian 11). (3) Perbarui komentar kolom `src/types/index.ts:63-75` agar sesuai `RIWAYAT PEMBAYARAN` dan catat pemetaan `PEMBAYARAN`. |
| `NW-05` | `src/App.tsx:6269`; `src/components/modals/SyncModal.tsx:84-93, 196-286, 435-495` | `SyncModal` tetap *mounted* ketika `isOpen=false` (`return null`). `isMountedRef` tetap `true` dan `AbortController` lokal di handler tidak disimpan di ref sehingga tidak dibatalkan saat modal ditutup. | Lifecycle abort hanya dikaitkan ke timeout 30s dan `authToken`, bukan ke transisi `isOpen` menjadi `false` atau `sessionEpochRef`. | Simpan `activeAbortControllerRef` + `requestSeqRef` di `SyncModal`; saat `isOpen` berubah ke `false` (cleanup `useEffect`) atau unmount, batalkan request aktif (`abort()`), naikkan `requestSeqRef`, reset `isLoading` aman, dan guard seluruh callback (`onApplySyncedData`, `onUpdateSyncConfig`, `onPushSuccess`, `setSyncStatus`) terhadap `(seq === requestSeqRef.current && isOpenRef.current && authToken === sessionTokenBefore)`. Tambahkan juga opsi guard `sessionEpochRef` di sisi `App.tsx` untuk `handleApplySyncedData` jika diperlukan. |
| `NW-06` | `src/App.tsx:2117, 2182, 2290, 2356, 2694, 2801, 2902, 2931, 2984, 3018, 3048, 3093, 3138, 6006`; `src/components/views/AuditLogView.tsx:184-232` | 14 `fetch()` langsung di `App.tsx` tanpa `AbortController`/timeout; `AuditLogView.tsx:184` punya abort-on-refetch namun tanpa timeout. `handleLoadAllHistory` (`2290`), `loadArchivedReportsFromCloud` (`2356`), dan `handleResetDefault` (`6006`) belum memverifikasi `sessionEpochRef` pasca `await`. | Implementasi Wave 1 membatasi timeout hanya ke 4 modul utama. | Buat helper ringan `fetchWithTimeout` terpusat (atau gunakan util yang sama) untuk `App.tsx` (15–30s sesuai aksi; `logout` fire-and-forget cukup 8s) dan `AuditLogView.tsx` (15s digabung dengan `abortControllerRef` eksisting). Tambahkan guard `isSameActiveAsyncSession` pada `2290`, `2356`, `6006` (dan cek konsistensi di `2984`, `3018`, `3048`, `3093`, `3138`). |
| `NW-07` | `src/components/views/DashboardView.tsx:41, 371-418`; `src/App.tsx:5508-5553`; `Api.gs:3862-3940` | `Api.gs:3927 & 3934` sudah fail-closed (`data && data.allowClosedPeriod === true`). `DashboardView` & `handleApproveRevisionRequest` tidak mendeteksi transaksi periode tertutup dan tidak mengirim `allowClosedPeriod`. | Tidak ada jalur UI eksplisit untuk override periode tertutup setelah bug auto-bypass `T3-03` ditutup. | **Menunggu keputusan pemilik proyek (Bagian 11):** bila diizinkan, tiru pola `PaymentRevisionModal.tsx:550` (deteksi periode tertutup + checkbox konfirmasi eksplisit + wajib catatan Admin ≥ 15 karakter), teruskan parameter `allowClosedPeriod?: boolean` ke `handleApproveRevisionRequest`. Jika tidak diizinkan, tampilkan penjelasan informatif bahwa revisi periode tertutup harus dilakukan langsung oleh Admin di Riwayat Pembayaran. |
| `NW-08` | `public/sw.js:1-2, 49-65`; `src/main.tsx:6-12` | `PAGE_CACHE = 'air-pages-v4'`, `ASSET_CACHE = 'air-assets-v4'`. `SKIP_WAITING` listener sudah tersedia tanpa pemanggil otomatis. | Nama cache tidak dinaikkan saat strategi precache berubah; tab lama bisa kehilangan lazy chunk jika cache lama dihapus terlalu agresif saat `activate`. | Naikkan ke `air-pages-v5` & `air-assets-v5` **bersamaan** dengan perbaikan `NW-01`. Pertahankan kebijakan: tidak memicu `SKIP_WAITING` / reload otomatis di tengah pengisian form. Evaluasi strategi retensi aset hashed (hanya hapus cache non-aktif pada navigasi baru / saat tidak ada tab aktif lama, atau biarkan `ASSET_CACHE` lama bersih setelah `v5` aktif dengan `skipWaiting` opt-in). |

---

## 4. Pemetaan Ketergantungan

```text
[Wave 1A]
  NW-01 (vite.config.ts + sw.js precache) ──┐
                                            ├──► NW-08 (sw.js cache v5 & safe update)
  NW-02 (offlineSync.ts HTTP backoff) ◄─────┘    (terkait polling App.tsx:2684-2691)
  NW-03 (Api.gs:1777, 1905, 292 role)  ──┐
  NW-04 (Api.gs:2943 period fail-closed) ─┼──► [Wave 1B]
                                          │     T3-02 (Api.gs replace-master write-over-trim & rollback)
                                          │     T4-01 (Code.gs revisi/batal compensation + marker)
                                          │       └──► T7-01 (PEMBAYARAN <-> RIWAYAT reconciliation helper)
                                          │
[Wave 1C]                                 │
  NW-05 (SyncModal abort on close/unmount + App.tsx guard)
  NW-06 (fetch timeout + sessionEpochRef di App.tsx & AuditLogView.tsx)
  NW-07 (DashboardView + App.tsx allowClosedPeriod UX) ──► bergantung pada Api.gs:3927,3934 (sudah fail-closed)
```

**Catatan ketergantungan kritis:**
1. **`NW-01` dan `NW-08` harus dikerjakan bersamaan** agar klien yang sudah memasang `sw.js` `v4` segera menerima daftar `CORE_SHELL_ASSETS` lengkap pada `v5`.
2. **`NW-02` harus diselesaikan sebelum pengujian lapangan `T10-03`** karena `runVersionCheck` di `App.tsx:2684-2691` sudah aktif memicu `flushOfflineActions` tiap 8 detik.
3. **`NW-04` dan `T3-02` sama-sama menyentuh `sinkronkanSemuaDataDariApp` di `Api.gs`** — jangan dijalankan paralel; kerjakan `NW-03` + `NW-04` di 1A, lalu `T3-02` di 1B pada salinan kode yang sama.
4. **`T4-01` mendahului `T7-01`** karena perbaikan kompensasi dan marker transaksi di `revisiPembayaranApi`/`batalkanPembayaran` (`Code.gs`) menentukan informasi apa yang dipakai helper deteksi/rekonsiliasi `T7-01`.
5. **`NW-06` sebaiknya memakai helper `fetchWithTimeout` terpusat** (atau util baru ringan bila diizinkan) agar perilaku timeout konsisten antara `offlineSync.ts`, `App.tsx`, `SyncModal.tsx`, dan `AuditLogView.tsx` tanpa menduplikasi boilerplate `AbortController`.

---

## 5. Urutan Implementasi Wave 1A, 1B, dan 1C

### Tahap 1 — Wave 1A (Keandalan PWA & Backend Kritis)
1. **`NW-01` + `NW-08` (PWA Shell Precache & Cache Versioning):**
   - Perbarui `precacheCoreShellPlugin` di `vite.config.ts` agar menggunakan hook `generateBundle` (menelusuri entry chunk → `chunk.imports` statis + CSS terkait dari metadata Vite/Rolldown, mengecualikan chunk lazy/berat `vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`, `.gs`) untuk menyuntikkan seluruh aset shell wajib (`index-*.js`, `index-*.css`, `vendor-react-*.js`, `vendor-icons-*.js`, `rolldown-runtime-*.js`) ke `dist/sw.js`.
   - Naikkan `PAGE_CACHE` → `'air-pages-v5'` dan `ASSET_CACHE` → `'air-assets-v5'` di `public/sw.js`.
   - Verifikasi manual hasil `dist/sw.js` di `/tmp` bahwa seluruh static imports milik `index-*.js` tercantum dan tidak ada chunk berat yang ikut.
2. **`NW-02` (Backoff & Klasifikasi HTTP pada Offline Queue):**
   - Tambahkan konstanta backoff HTTP di `src/utils/offlineSync.ts` (tetap menggunakan field `attempts` & `nextRetryAt` yang sudah ada agar **kompatibel 100%** dengan format `QUEUE_KEY` lama).
   - Pisahkan `408`/`429`/`>=500` & network error/timeout (retryable + backoff bertahap tanpa dead-letter) dari `4xx` permanen (`400`/`403`/`404`/`413`/`422`) dengan perilaku sesuai keputusan pemilik proyek di Bagian 11.
   - Jangan mengubah struktur `OfflineActionItem` maupun `DEAD_KEY`.
   - Tambahkan unit test multi-attempt backoff HTTP `429`/`502` dan HTTP `400`/`404`/`413` di `src/utils/__tests__/coreLogic.test.ts`.
3. **`NW-03` (Konsistensi Role Backend):**
   - Ubah `Api.gs:1777` (`updateUserApi`) dan `Api.gs:1905` (`deleteUserApi`) memakai `normalizeRoleGas_(...)`.
   - Perketat `Api.gs:292` (`processPayment`) menjadi allowlist (`normalizeRoleGas_(authPay.session.role) !== "admin" && normalizeRoleGas_(authPay.session.role) !== "petugas"` → `forbidden`).
4. **`NW-04` (Fail-Closed Validasi Tanggal & Periode di `append-missing`):**
   - Di `Api.gs:2904-2949`, tolak/lewati transaksi yang `formatTanggalSheet(t.tanggal)` kosong/invalid (catat `counts.transactionsSkipped`).
   - Ubah syarat pemotongan saldo baris `2943` menjadi `Boolean(serverMonthKeySync && txMonthKeySync && txMonthKeySync === serverMonthKeySync)`.
5. **Checkpoint Verifikasi Wave 1A:** `tsc --noEmit`, `vitest run`, `node --check` pada 4 `.gs`, dan build sementara di `/tmp` untuk memeriksa `sw.js` & daftar asset.

### Tahap 2 — Wave 1B (Integritas Data & Transaksi)
1. **`T3-02` (Penguatan `replace-master`):**
   - Di `Api.gs:2995-3095`, validasi `meterAwal` & `tunggakan` setiap pelanggan secara ketat sebelum menulis sheet (reject/skip sesuai keputusan Bagian 11).
   - Simpan salinan `oldCustomerVals`/`oldInputVals` sebelum modifikasi; gunakan pola **tulis menimpa baris yang ada (`setValues`) lalu `clearContent()` hanya sisa baris lama** jika baris baru lebih sedikit.
   - Bungkus fase tulis dalam `try/catch` yang memulihkan snapshot memori jika `setValues()` melempar exception, dan tulis `sheetSetting` paling akhir setelah `sheetPelanggan` & `sheetInput` sukses.
2. **`T4-01` (Kompensasi & Perlindungan Double-Refund pada Revisi/Pembatalan):**
   - Di `Code.gs:1310-1715` (`revisiPembayaranApi` dan `batalkanPembayaran`), simpan snapshot nilai sebelum mutasi (`oldCustomerVals`, `oldInputStatus`, `oldPembVals`, `oldRiwayatVals`).
   - Bila penulisan `RIWAYAT` (atau sheet lanjutan) gagal, jalankan blok kompensasi `try/catch` untuk mengembalikan snapshot baris sebelumnya dan laporkan pesan error eksplisit (termasuk status pemulihan untuk Admin).
   - Pastikan pemeriksaan `alreadyCancelled` / `[id:<requestKey>]` juga memvalidasi/menyelaraskan baris `PEMBAYARAN` jika sebelumnya terjadi divergensi partial write.
3. **`T7-01` (Konsistensi & Rekonsiliasi Dual-Write):**
   - Perbarui komentar skema `PaymentTransaction` di `src/types/index.ts:63-75` agar akurat merujuk kolom `RIWAYAT PEMBAYARAN` (`A:L`) dan membedakan `PEMBAYARAN` (`A:I`).
   - Tambahkan helper deteksi ketidaksesuaian baca-saja (`auditKonsistensiPembayaranRiwayat_`) di `Code.gs` (dan menu/opsi terarah sesuai keputusan Bagian 11) tanpa mengubah urutan kolom sheet yang sudah ada.
4. **Checkpoint Verifikasi Wave 1B:** `node --check` pada 4 `.gs`, review skenario kegagalan parsial baris-per-baris, dan `tsc --noEmit` + `vitest run` (untuk `src/types/index.ts` & kontrak API).

### Tahap 3 — Wave 1C (Ketahanan Frontend & Session)
1. **`NW-05` (Abort & Guard Penutupan `SyncModal`):**
   - Tambahkan `activeAbortControllerRef`, `requestSeqRef`, dan `isOpenRef` di `SyncModal.tsx`.
   - Saat `isOpen` berubah ke `false` atau unmount, jalankan `abort()`, naikkan `requestSeqRef`, dan pastikan respons yang datang belakangan tidak pernah memanggil `onApplySyncedData`, `onUpdateSyncConfig`, `onPushSuccess`, atau `setSyncStatus`.
   - Pertimbangkan guard `sessionEpochRef` di `App.tsx` untuk callback `handleApplySyncedData` yang dikirim ke `SyncModal`.
2. **`NW-06` (Timeout & Session Guard di `App.tsx` & `AuditLogView.tsx`):**
   - Terapkan timeout `AbortController` konsisten (mis. `15_000`–`30_000` ms; `8_000` ms untuk `logout` fire-and-forget) pada 14 `fetch()` langsung di `App.tsx` dan `AuditLogView.tsx:184`.
   - Tambahkan pemeriksaan `isSameActiveAsyncSession` pasca `await` pada `handleLoadAllHistory` (`2290`), `loadArchivedReportsFromCloud` (`2356`), `handleResetDefault` (`6006`), dan handler manajemen pengguna (`2984`, `3018`, `3048`, `3093`, `3138`).
3. **`NW-07` (UI Konfirmasi Revisi Periode Tertutup — *Conditional on Approval*):**
   - Hanya dijalankan setelah keputusan Bagian 11 disetujui: sesuaikan `DashboardView.tsx:371-418` dan `App.tsx:5508-5553` (pola konsisten dengan `PaymentRevisionModal.tsx:550`).
4. **`NW-08` (Verifikasi Siklus Update SW Aman):**
   - Pastikan tidak ada pemanggil otomatis `SKIP_WAITING` atau `location.reload()` selama pengisian form; dokumentasikan prosedur rilis & refresh manual di perangkat.
5. **Checkpoint Verifikasi Wave 1C:** `tsc --noEmit`, `vitest run` (termasuk tes baru NW-05/NW-06), dan build sementara di `/tmp`.

---

## 6. Daftar File yang Akan Dibaca Sebelum Implementasi

- **Wave 1A:** `vite.config.ts`, `public/sw.js`, `src/utils/offlineSync.ts`, `src/App.tsx` (sekitar `2640-2700`), `Api.gs` (`280-315`, `1765-1935`, `2900-2995`), `src/utils/__tests__/coreLogic.test.ts`.
- **Wave 1B:** `Api.gs` (`2595-2638`, `2995-3095`), `Code.gs` (`1180-1240`, `1310-1715`), `Setup.gs` (`320-395` untuk konfirmasi header `PEMBAYARAN`/`RIWAYAT PEMBAYARAN`), `src/types/index.ts` (`60-100`).
- **Wave 1C:** `src/components/modals/SyncModal.tsx` (`80-500`), `src/components/views/AuditLogView.tsx` (`140-250`), `src/App.tsx` (`2005-2055`, `2110-2400`, `2680-3180`, `5505-5560`, `5985-6050`, `6260-6275`), `src/components/views/DashboardView.tsx` (`35-65`, `350-425`), `src/components/modals/PaymentRevisionModal.tsx` (`525-565` sebagai referensi pola `NW-07`), `src/main.tsx`.

---

## 7. Daftar File yang Diizinkan untuk Diubah pada Masing-Masing Wave

| Wave | File Diizinkan Diubah | Alasan |
|---|---|---|
| **1A** | `vite.config.ts` | Memperbaiki `precacheCoreShellPlugin` via `generateBundle` agar seluruh chunk entry statis ikut terdeteksi (`NW-01`). |
| **1A** | `public/sw.js` | Menaikkan versi cache ke `v5` dan memastikan daftar precache inti tetap aman (`NW-01`, `NW-08`). |
| **1A** | `src/utils/offlineSync.ts` | Klasifikasi HTTP 4xx/429/5xx, backoff `nextRetryAt`, batas retry aman (`NW-02`). |
| **1A** | `Api.gs` | Memperbaiki fallback role `1777`/`1905` + allowlist `292` (`NW-03`) & fail-closed tanggal/periode `2943` (`NW-04`). |
| **1A** | `src/utils/__tests__/coreLogic.test.ts` | Menambah unit test regresi HTTP backoff/4xx/5xx/timeout (`NW-02`). |
| **1B** | `Api.gs` | Memperkuat validasi & write-over-trim + rollback memori pada `replace-master` (`T3-02`). |
| **1B** | `Code.gs` | Menambahkan snapshot kompensasi `revisiPembayaranApi`/`batalkanPembayaran` (`T4-01`) & helper deteksi/rekonsiliasi `PEMBAYARAN` vs `RIWAYAT` (`T7-01`). |
| **1B** | `src/types/index.ts` | Memperbarui komentar kolom `PaymentTransaction` agar sesuai `RIWAYAT PEMBAYARAN` (`T7-01`). |
| **1C** | `src/components/modals/SyncModal.tsx` | Pembatalan `AbortController` saat modal ditutup + guard `requestSeqRef`/`isOpenRef` (`NW-05`). |
| **1C** | `src/components/views/AuditLogView.tsx` | Timeout `AbortController` 15s digabung dengan abort-on-refetch eksisting (`NW-06`). |
| **1C** | `src/App.tsx` | Timeout & `isSameActiveAsyncSession` pada 14 `fetch()` langsung (`NW-06`), guard callback `SyncModal` (`NW-05`), dan (jika disetujui) parameter `allowClosedPeriod` (`NW-07`). |
| **1C** | `src/components/views/DashboardView.tsx` | *(Hanya jika opsi `NW-07` UI disetujui)* Konfirmasi eksplisit / pesan informatif revisi periode tertutup. |
| **1C** | `src/utils/__tests__/coreLogic.test.ts` | Menambah tes helper timeout/session-guard bila diekstrak atau diuji terisolasi. |

**Daftar file yang TIDAK BOLEH diubah:** `Setup.gs` (sudah selesai `T5-01`, hanya dibaca), `Migrasi.gs`, `src/utils/auth.ts`, `src/utils/formatters.ts`, `src/utils/photoLoader.ts`, `src/components/LoginView.tsx`, `src/utils/offlinePhotoStore.ts`, `src/utils/periodReports.ts`, `src/utils/pdfGenerator.ts`, `src/utils/sheetGenerator.ts`, `public/init.js`, `public/manifest.webmanifest`, `public/_headers`, `package.json`, dan seluruh dokumen audit `00`–`12`.

---

## 8. Risiko dan Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Chunk berat (`vendor-excel`, `vendor-pdf`, `.gs`) tidak sengaja ikut masuk `CORE_SHELL_ASSETS` di `NW-01` | Pemborosan kuota/penyimpanan & install SW lambat di jaringan seluler | Filter eksklusi ketat (`EXCLUDED_PRECACHE_PATTERNS`) + skrip verifikasi pasca-build di `/tmp` yang memeriksa ukuran & isi `CORE_SHELL_ASSETS`. |
| Hapus cache `v4` saat tab lama masih terbuka (`NW-08`) | Tab lama gagal memuat lazy chunk saat berpindah menu | Tidak memaksa `SKIP_WAITING` otomatis; biarkan SW `v5` menunggu hingga tab lama ditutup/dimuat ulang, atau pastikan semua chunk baru aktif saat navigasi penuh. |
| Error sementara (mis. `429`/`502`/`503`) dianggap permanen di `NW-02` | Transaksi pembayaran valid terbuang ke dead-letter | Hanya kelompokkan `4xx` non-`408`/non-`429` sesuai kebijakan yang disetujui; semua `408`/`429`/`5xx`/network/timeout wajib *retryable* dengan backoff eksponensial tanpa dibuang. |
| Timeout terlalu pendek di `NW-06` pada cold-start GAS (Apps Script bisa lambat 10–25 detik) | Request mutasi gagal di klien padahal selesai di server | Gunakan timeout proporsional (`20–30s` untuk operasi berat `getAllData`/`syncAllData`/`resetAllData`, `15s` untuk baca ringan/login/audit, `8s` untuk `logout`). |
| Pemulihan rollback `T4-01` / `T3-02` ikut gagal karena gangguan GAS beruntun | Kondisi spreadsheet tidak konsisten | Tetap pertahankan backup Drive wajib sebelum `replace-master`, log error rinci di `AUDIT_LOG`/return message, dan sediakan helper `T7-01` untuk mendeteksi divergensi `PEMBAYARAN` vs `RIWAYAT`. |
| Perubahan `NW-07` membuka celah bypass periode tertutup | Transaksi lama berubah tanpa sengaja | Pertahankan validasi backend `Api.gs:3927 & 3934` tetap `data.allowClosedPeriod === true` dan wajibkan checkbox + alasan minimal 15 karakter bila fitur UI diaktifkan. |
| Regresi tampilan CSS Tailwind v4 di Android 9 | Tampilan tidak ter-render rapi | Tidak termasuk dalam cakupan Wave 1A/1B/1C; wajib diuji langsung pada perangkat Android 9 sebelum dinyatakan rilis penuh. |

---

## 9. Rencana Pengujian

1. **Otomatis — TypeScript:** `bun run lint` (`tsc --noEmit`) — wajib 0 error.
2. **Otomatis — Vitest (full suite):** `bun run test` — seluruh 120 tes eksisting wajib tetap lulus ditambah tes baru untuk:
   - `NW-02`: retry dengan backoff `nextRetryAt` untuk HTTP `429`/`502`/`503` (tidak masuk dead-letter), perlakuan HTTP `400`/`404`/`413` sesuai kebijakan, dan jalur `AbortError`/timeout.
   - `NW-02` + `T10-03`: memastikan panggilan `flushOfflineActions` berulang saat `nextRetryAt` belum lewat tidak memicu `fetch`.
   - `NW-05`/`NW-06`: pengujian unit helper timeout & guard session jika diekstrak ke fungsi murni.
3. **Otomatis — Build & Inspeksi SW (di `/tmp`, tanpa menimpa workspace):**
   - `bun run build -- --outDir /tmp/ams-plan-verify`
   - Verifikasi `CORE_SHELL_ASSETS` di `dist/sw.js` **memuat** `index-*.js`, `index-*.css`, `vendor-react-*.js`, `vendor-icons-*.js`, dan `rolldown-runtime-*.js`.
   - Verifikasi **tidak memuat** `vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`, atau `Api`/`Code`/`Setup`/`Migrasi`.
   - Verifikasi cache name sudah `air-pages-v5` dan `air-assets-v5`.
4. **Otomatis — Sintaks GAS:** `node --check` pada salinan `/tmp` dari `Api.gs`, `Code.gs`, `Setup.gs`, dan `Migrasi.gs`.
5. **Manual — Staging GAS (wajib sebelum produksi):**
   - `updateUser`/`deleteUser` dengan baris role kosong/tak dikenal; `processPayment` dengan token role `pencatat` atau tidak dikenal.
   - `syncAllData` (`append-missing`) dengan tanggal transaksi kosong/invalid dan transaksi bulan lalu.
   - `syncAllData` (`replace-master`) dengan data pelanggan invalid dan simulasi gagal upload foto.
   - `revisiPembayaranApi`, `batalkanPembayaran`, dan `approveRevisionRequest` (periode aktif & tertutup).
   - Helper deteksi konsistensi `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` (`T7-01`).
6. **Manual — Perangkat Nyata (Android 9 Pie & Android 14):**
   - Cold-start offline PWA (Airplane Mode sejak pertama dibuka setelah install `v5`).
   - Penutupan `SyncModal` saat proses pull/push masih berlangsung.
   - Uji tampilan aktual (warna, transparansi, kontras, modal, tabel) di Android 9 Pie & kamera/install di Android 14.

---

## 10. Kriteria Penerimaan (Acceptance Criteria)

- **Wave 1A selesai apabila:**
  1. `dist/sw.js` memakai cache `v5` dan `CORE_SHELL_ASSETS` mencakup seluruh static imports entry (`index`, `vendor-react`, `vendor-icons`, `rolldown-runtime`, `index.css`) tanpa chunk berat/GAS.
  2. `offlineSync.ts` menerapkan backoff `nextRetryAt` pada HTTP `>= 400`, membedakan sementara (`408`/`429`/`5xx`) vs permanen (`4xx`), dan semua tes backoff/timeout baru lulus.
  3. Tidak ada fallback `"petugas"` tersisa di `Api.gs`, `processPayment` memakai allowlist role, dan `Api.gs:2943` fail-closed untuk tanggal transaksi kosong/invalid.
- **Wave 1B selesai apabila:**
  1. `replace-master` memvalidasi angka sebelum menulis, tidak mengosongkan seluruh sheet sebelum `setValues()`, menulis `SETTING` paling akhir, dan punya blok pemulihan memori pada kegagalan tulis.
  2. `revisiPembayaranApi` dan `batalkanPembayaran` memiliki kompensasi rollback bila `RIWAYAT` gagal ditulis serta melindungi terhadap double-refund/double-diff saat retry.
  3. Komentar `src/types/index.ts` akurat dan tersedia helper deteksi/rekonsiliasi `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` tanpa mengubah struktur kolom sheet.
- **Wave 1C selesai apabila:**
  1. Menutup `SyncModal` saat request berjalan membatalkan `fetch()` dan mencegah pembaruan state/callback yang terlambat.
  2. Seluruh 14 `fetch()` langsung di `App.tsx` dan `AuditLogView.tsx:184` memiliki timeout `AbortController`, dan `handleLoadAllHistory`, `loadArchivedReportsFromCloud`, serta `handleResetDefault` memiliki guard `sessionEpochRef`.
  3. `NW-07` diterapkan sesuai keputusan pemilik proyek dan kebijakan tidak ada auto-reload SW di tengah form tetap terjaga.
- **Lintas seluruh Wave:** `tsc --noEmit` exit 0, `vitest run` 100% lulus, 4 file `.gs` lulus `node --check`, dan tidak ada perubahan pada rumus bisnis, struktur Sheets, format antrean, atau file di luar allowlist.

---

## 11. Hal-Hal yang Membutuhkan Keputusan atau Persetujuan Manusia

1. **`NW-02` — Kebijakan akhir HTTP `4xx` permanen (`400`/`404`/`413`/`422`) di `offlineSync.ts`:**
   - **Opsi A (direkomendasikan):** Retry dengan backoff bertahap hingga maks 5 percobaan, lalu pindahkan ke dead-letter dengan kode khusus (`HTTP_4XX_REJECTED`) agar tidak memblokir antrean FIFO di belakangnya.
   - **Opsi B:** Tetap simpan di antrean selamanya dengan backoff panjang (mis. hingga 30 menit) tanpa memindahkan ke dead-letter.
2. **`T3-02` — Perlakuan baris pelanggan invalid (`NaN`/negatif) di `replace-master`:**
   - **Opsi A (direkomendasikan):** Tolak seluruh operasi `replace-master` sebelum menulis satu sel pun agar tidak ada data pelanggan hilang diam-diam.
   - **Opsi B:** Lewati baris invalid dan lanjutkan penulisan sisa baris.
3. **`T7-01` — Cakupan rekonsiliasi `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN`:**
   - **Opsi A (direkomendasikan untuk Wave 1B):** Tambahkan fungsi deteksi/laporan ketidaksesuaian **read-only** terlebih dahulu (+ perbaikan komentar `src/types/index.ts`), tanpa mengubah data `PEMBAYARAN` secara otomatis.
   - **Opsi B:** Tambahkan juga fungsi perbaikan otomatis (`RIWAYAT PEMBAYARAN` → `PEMBAYARAN`) yang dijalankan manual oleh Admin dari menu Spreadsheet.
4. **`NW-07` — Kebijakan UI untuk menyetujui revisi transaksi periode tertutup:**
   - **Opsi A (direkomendasikan):** Tambahkan deteksi periode tertutup + checkbox konfirmasi eksplisit `allowClosedPeriod` + wajib alasan/catatan Admin ≥ 15 karakter di `DashboardView.tsx` (selaras dengan `PaymentRevisionModal.tsx`).
   - **Opsi B:** Tetap tanpa checkbox di Dashboard; tampilkan pesan bahwa persetujuan periode tertutup harus dilakukan Admin langsung dari menu Riwayat Pembayaran.
5. **Android 9 Pie (Tailwind v4 CSS):** Konfirmasi apakah pemilik proyek akan menyediakan uji perangkat nyata Android 9 Pie terlebih dahulu sebelum memutuskan perlu tidaknya migrasi/downgrade CSS di luar cakupan Wave 1.
6. **Izin mulai implementasi:** Konfirmasi eksplisit apakah boleh langsung memulai **Wave 1A** terlebih dahulu setelah keputusan nomor 1 (untuk `NW-02`) ditetapkan.

---

*Perencanaan selesai dalam mode READ-ONLY (hanya membuat dokumen `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`). Tidak ada kode aplikasi, konfigurasi, GAS, atau Google Sheets yang diubah. Menunggu persetujuan eksplisit pemilik proyek sebelum memulai implementasi Wave 1A.*
