# LAPORAN IMPLEMENTASI WAVE 1B & CLEANUP MINOR AUDIT #17
## AIR Management System (AMS) — `air-management-system` v2.0.0

**Nomor Dokumen:** 18  
**Tanggal:** 26 Desember 2026  
**Mode:** CONTROLLED IMPLEMENTATION (Wave 1B + Cleanup Minor `NW-10`, `NW-12`, `NW-13`, `NW-15`)  
**Workspace Aktual:** Root workspace (`/`)  
**Repository Acuan:** `https://github.com/agussn17/Ams/`  
**Domain Produksi:** `https://banyu-ams.pages.dev/`  
**Dokumen Acuan:**
- `/audit/12-AUDIT-PASCAIMPLEMENTASI-WAVE-1.md`
- `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`
- `/audit/17-AUDIT-PASCAIMPLEMENTASI-WAVE-1A-R1.md`

---

## 1. Ringkasan Eksekutif

Sesuai rekomendasi pada Audit #17 (`/audit/17-AUDIT-PASCAIMPLEMENTASI-WAVE-1A-R1.md`), telah dilakukan implementasi terkendali untuk:

1. **Wave 1B:**
   - **`T3-02` (`Api.gs`):** Validasi menyeluruh seluruh data pelanggan dan meter pada `mode === "replace-master"` **sebelum** membuat backup Google Drive atau mengubah satu sel pun; pengambilan snapshot in-memory (nilai **dan rumus**) sebelum `clearContent()`/`setValues()`; rollback terbalik pada kegagalan penulisan; serta penundaan penghapusan foto Drive lama hingga seluruh penulisan dan `SpreadsheetApp.flush()` berhasil.
   - **`T4-01` (`Code.gs`):** Penguatan transaksi multi-sheet pada `revisiPembayaranApi` dan `batalkanPembayaran` menggunakan snapshot in-memory (termasuk rumus kolom J `INPUT METER` dan baris `ARSIP TRANSAKSI *`), rollback urutan terbalik bila terjadi error di tengah jalan, serta guard `POSSIBLE_PARTIAL_CANCEL` untuk mencegah pengembalian tunggakan ganda.
   - **`T7-01` (`Code.gs`, `src/types/index.ts`):** Helper **READ-ONLY** `deteksiDivergensiPembayaran()` untuk mendeteksi selisih antara `PEMBAYARAN` dan `RIWAYAT PEMBAYARAN` (tanpa auto-repair, sesuai keputusan pemilik proyek), serta penyelarasan komentar pemetaan kolom pada `PaymentTransaction`.
2. **Cleanup Minor dari Audit #17:**
   - **`NW-10` (`src/utils/offlineSync.ts`):** Evaluasi ulang `normalizeUsername(context.username) !== me` **setelah** `await readJsonSafely(res)` pada cabang `auth` dan `permanent_4xx` di `flushOfflineActions`.
   - **`NW-12` (`Api.gs`, `Code.gs`):** Fail-closed normalisasi role di `changePassword` (`Api.gs:2206`), `isPencatatSession_` & `isNonAdminSession_` (`Api.gs:3587–3595`), dan `isAdminActor` di `revisiPembayaranApi` (`Code.gs:1414`).
   - **`NW-13` (`Api.gs`):** Validasi rentang waktu `HH` (`0–23`), `mm` (`0–59`), `ss` (`0–59`) pada `parseValidTanggalMonthKey_` saat komponen jam hadir.
   - **`NW-15` (`vite.config.ts`):** Penyempitan regex chunk `vendor-react` menjadi `/node_modules[\\/](?:react|react-dom|scheduler)(?:[\\/]|$)/`.

Tidak ada perubahan pada `public/sw.js`, `Setup.gs`, `Migrasi.gs`, `package.json`, `bun.lock`, skema `QUEUE_KEY`/`DEAD_KEY`/`OfflineActionItem`, IndexedDB, maupun struktur kolom/rumus Google Sheets.

---

## 2. Daftar File yang Diubah

| File | Item | Ringkasan Perubahan |
| :--- | :--- | :--- |
| `/Api.gs` | `T3-02`, `NW-12`, `NW-13` | Pre-validasi seluruh `customers` & `meterRecords` sebelum backup/write pada `replace-master`; snapshot nilai+rumus & rollback terbalik saat gagal tulis; tunda hapus foto lama Drive sampai sesudah `flush()`; hapus fallback `session.role` di `changePassword`; pakai `normalizeRoleGas_` di `isPencatatSession_` & `isNonAdminSession_`; validasi `HH:mm:ss` di `parseValidTanggalMonthKey_`. |
| `/Code.gs` | `T4-01`, `T7-01`, `NW-12` | Snapshot in-memory + rollback terbalik multi-sheet (`RIWAYAT PEMBAYARAN`, `ARSIP TRANSAKSI`, `INPUT METER`, `DATA PELANGGAN`, `PEMBAYARAN`) di `revisiPembayaranApi` dan `batalkanPembayaran`; helper `snapshotArsipTransaksiRows_` & `restoreArsipTransaksiRows_`; guard `POSSIBLE_PARTIAL_CANCEL`; helper read-only `deteksiDivergensiPembayaran()`; fail-closed `isAdminActor`. |
| `/src/types/index.ts` | `T7-01` | Penyelarasan komentar pemetaan kolom sheet `PEMBAYARAN` (A–I) vs `RIWAYAT PEMBAYARAN` (12 kolom). Tidak ada perubahan tipe runtime. |
| `/src/utils/offlineSync.ts` | `NW-10` | Hitung `sessionChangedAfterAuthProbe` dan `sessionChangedAfterErrRead` **setelah** `await readJsonSafely(res)`. |
| `/vite.config.ts` | `NW-15` | Regex `vendor-react` dipersempit ke `react`, `react-dom`, dan `scheduler`. |
| `/src/utils/__tests__/coreLogic.test.ts` | Uji regresi | Tambahan 3 test suite baru: `NW-10` (switch sesi saat baca body HTTP 401 & 422), serta retry backoff HTTP `408`, HTTP `500`, dan `TimeoutError`. |

---

## 3. Detail Perubahan Teknis

### 3.1 `T3-02` — Validasi Penuh & Rollback `replace-master` (`Api.gs`)
- Sebelum membuat backup Google Drive maupun menulis header `INPUT METER`, seluruh elemen `customers` diverifikasi:
  - Harus berupa objek non-null dengan `id` dan `nama` terisi (tidak kosong setelah `trim()`).
  - Tidak boleh ada duplikasi `id` (case-insensitive).
  - `meterAwal` dan `tunggakan` (bila diisi) wajib finite dan `>= 0`.
- Seluruh elemen `meterRecords` diverifikasi:
  - Harus berupa objek non-null dengan `id` tidak kosong dan tidak duplikat.
  - Field numerik (`meterLalu`, `meterKini`, `tarif`, `biayaAir`, `tunggakanLalu`, `totalTagihan`, `terbayar`, `sisaTagihan`) bila diisi wajib finite dan `>= 0`.
- Bila ditemukan satu pun data tidak valid, operasi langsung ditolak dengan `code: "INVALID_CUSTOMER_DATA"` atau `"INVALID_METER_DATA"` tanpa membuat backup Drive dan tanpa menyentuh sel mana pun.
- Menghapus penyaringan diam-diam `filter(c => c && c.id)`.
- Mengambil snapshot in-memory sebelum `clearContent()`/`setValues()`: `SETTING` (`B1:B7` + format `B3`), `DATA PELANGGAN` (`A2:E` + format kolom A), dan `INPUT METER` (`A2:K` gabungan **rumus** + nilai + format kolom A).
- Bila penulisan gagal di tengah jalan, seluruh sheet yang sempat termutasi dipulihkan dalam urutan terbalik (`INPUT METER` → `DATA PELANGGAN` → `SETTING`), foto baru yang baru diunggah dibersihkan, foto lama **tidak dihapus**, dan dikembalikan `code: "REPLACE_MASTER_WRITE_FAILED"` beserta status `rollbackSucceeded`.
- Penghapusan foto lama Drive yang tidak lagi dipakai hanya dijalankan **setelah** seluruh penulisan sheet dan `SpreadsheetApp.flush()` berhasil.

### 3.2 `T4-01` — Snapshot Rollback Multi-Sheet Pembayaran (`Code.gs`)
- **`revisiPembayaranApi` & `batalkanPembayaran`:**
  - Mengidentifikasi seluruh baris target (`PEMBAYARAN`, `DATA PELANGGAN`, `INPUT METER`, `ARSIP TRANSAKSI *`, `RIWAYAT PEMBAYARAN`) dan menyimpan snapshot nilai/rumus **sebelum** mutasi pertama.
  - Membungkus seluruh rangkaian tulis + `SpreadsheetApp.flush()` dalam `try/catch`; jika error terjadi, setiap sheet yang sudah berubah dipulihkan dalam urutan terbalik (`RIWAYAT` → `ARSIP` → `INPUT METER` → `DATA PELANGGAN` → `PEMBAYARAN`).
  - Mengembalikan `code: "REVISE_PAYMENT_FAILED"` atau `"CANCEL_PAYMENT_FAILED"` dengan `rollbackSucceeded` dan pesan arahan ke `deteksiDivergensiPembayaran()` bila pemulihan sebagian gagal.
- **Guard anti double-refund di `batalkanPembayaran`:** bila `PEMBAYARAN` sudah berstatus `DIBATALKAN` sementara `RIWAYAT PEMBAYARAN` belum, pembatalan dihentikan dengan `code: "POSSIBLE_PARTIAL_CANCEL"` agar tunggakan pelanggan tidak dikembalikan dua kali.

### 3.3 `T7-01` — Deteksi Divergensi Read-Only (`Code.gs`, `src/types/index.ts`)
- `deteksiDivergensiPembayaran()` **100% read-only** (tanpa `setValue`/`setValues`/`clearContent`/`appendRow`/`flush`).
- Memeriksa:
  - `missingInPembayaran` (mengecualikan entri internal `REVISI METER` dan `REVISI PEMBAYARAN`).
  - `missingInRiwayat`.
  - `amountMismatches` (`RIWAYAT` col E vs `PEMBAYARAN` col F).
  - `remainingMismatches` (`RIWAYAT` col F vs `PEMBAYARAN` col G).
  - `statusMismatches` (ketidaksesuaian flag `DIBATALKAN` / `PENYESUAIAN`).
  - `duplicatesInRiwayat` dan `duplicatesInPembayaran`.
- Komentar pada `PaymentTransaction` di `src/types/index.ts` diperbarui agar membedakan kolom sheet `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` (12 kolom).

### 3.4 Cleanup Minor (`NW-10`, `NW-12`, `NW-13`, `NW-15`)
- `NW-10`: mencegah race condition bila pergantian akun terjadi saat `await readJsonSafely(res)` sedang berlangsung.
- `NW-12`:
  - `Api.gs:2206`: `normalizeRoleGas_(rowData[3])` (tidak lagi fallback ke `session.role`).
  - `Api.gs:3587–3595`: `isPencatatSession_` dan `isNonAdminSession_` menggunakan `normalizeRoleGas_(session.role)`.
  - `Code.gs:1414`: `isAdminActor` bernilai `false` jika `session` kosong/null (fail-closed).
- `NW-13`: `parseValidTanggalMonthKey_` menolak komponen jam/menit/detik di luar rentang valid (`24:00:00`, `25:99:99`, `12:60:00`, `12:00:60`).
- `NW-15`: regex `vendor-react` tidak lagi menangkap paket pihak ketiga lain yang namanya kebetulan mengandung `react`.

---

## 4. Hasil Verifikasi Aktual

| Pengujian | Perintah / Metode | Hasil |
| :--- | :--- | :--- |
| TypeScript check | `bun run lint` (`tsc --noEmit`) | **PASS** (0 error) |
| Unit & regression tests | `bun run test` (Vitest v5.1.2) | **PASS** — **133/133** (+3 test baru) |
| Sintaks GAS | `node --check` via salinan `/tmp/*.js` untuk `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs` | **PASS** (semua OK) |
| Build & precache core shell | `bun run build -- --outDir /tmp/ams-w1b-dist` | **PASS** (`4.00s`), `CORE_SHELL_ASSETS`: **6 aset** (`774,080 B`), `MISSING_STATIC_DEPENDENCIES: []`, `vite-preload` termasuk, `vendor-pdf` & `vendor-excel` tetap lazy-loaded (`inCore: false`) |
| Simulasi VM `NW-13` | Node `vm` pada `Api.gs` | **PASS** (`2026-12-25 23:59:59` → `"2026-12"`; `24:00:00`, `25:99:99`, `12:60:00`, `12:00:60`, `2026-02-30` → `""`) |
| Simulasi VM `NW-12` | Node `vm` pada `Api.gs` & `Code.gs` | **PASS** (role tidak dikenal → fail-closed `pencatat`; `session: null` ditolak saat pelanggan tidak ditemukan) |
| Simulasi VM `T3-02` | Node `vm` dengan mock Sheets & Drive | **PASS** (7 kasus data invalid ditolak sebelum backup/tulis; simulasi gagal tulis `INPUT METER` memulihkan `SETTING`, `DATA PELANGGAN`, `INPUT METER` beserta rumus dan menghapus hanya foto baru; happy path menghapus foto lama hanya sesudah `flush()`) |
| Simulasi VM `T4-01` | Node `vm` pada `Code.gs` | **PASS** (`revisiPembayaranApi` & `batalkanPembayaran` memulihkan seluruh sheet termasuk rumus & arsip saat gagal tulis `RIWAYAT`; `batalkanPembayaran` menolak `POSSIBLE_PARTIAL_CANCEL` tanpa double refund) |
| Simulasi VM `T7-01` | Node `vm` pada `Code.gs` | **PASS** (mendeteksi missing, orphan, selisih nominal, selisih sisa, selisih status, dan duplikat; mengecualikan `REVISI METER`; **0 operasi tulis**) |

**Daftar `CORE_SHELL_ASSETS` hasil build:**
- `/assets/index-DFMmIV6I.css` (`112,388 B`)
- `/assets/index-g6Q1dO7b.js` (`216,593 B`)
- `/assets/rolldown-runtime-C_36Fl_j.js` (`980 B`)
- `/assets/vendor-icons-DnXuNEHW.js` (`37,855 B`)
- `/assets/vendor-react-DTnkcItd.js` (`404,378 B`)
- `/assets/vite-preload-BIL1PvWf.js` (`1,886 B`)

---

## 5. Item yang Belum Dikerjakan (Di Luar Cakupan Turn Ini)

- **Wave 1C (belum dimulai):**
  - `NW-05` (`SyncModal.tsx`)
  - `NW-06` (`AuditLogView.tsx` / `App.tsx`)
  - `NW-07` (keputusan produk: tetap dinonaktifkan untuk approval periode tertutup di Dashboard)
- **Auto-repair `T7-01`:** sengaja **tidak** dibuat sesuai keputusan pemilik proyek (hanya laporan read-only).

---

## 6. Keterbatasan Verifikasi & Langkah Berikutnya

- Pengujian `Api.gs` dan `Code.gs` dilakukan secara terisolasi melalui Node `vm` dengan mock Google Sheets/Drive/CacheService; perilaku runtime asli di Google Apps Script (batas eksekusi, lock, kuota Drive, dan izin spreadsheet nyata) **belum** diuji.
- Belum dilakukan uji cold-start offline pada perangkat nyata (Android 9/14) maupun deployment ke produksi.
- Belum ada commit, push, maupun deployment frontend/GAS.

**Rekomendasi langkah selanjutnya:** lakukan audit independen **STRICT READ-ONLY** pascaimplementasi Wave 1B (`/audit/19-AUDIT-PASCAIMPLEMENTASI-WAVE-1B.md`) sebelum melanjutkan ke Wave 1C atau deployment.
