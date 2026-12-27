# AUDIT INDEPENDEN PASCAIMPLEMENTASI WAVE 1B & CLEANUP MINOR AUDIT #17
## AIR Management System (AMS) — `air-management-system` v2.0.0

**Nomor Dokumen:** 19  
**Tanggal Audit:** 26 Desember 2026  
**Mode Audit:** STRICT READ-ONLY (tanpa perubahan kode aplikasi, tanpa refactor, tanpa commit/push/deploy)  
**Workspace Aktual:** Root workspace (`/`)  
**Repository Acuan:** `https://github.com/agussn17/Ams/`  
**Domain Produksi:** `https://banyu-ams.pages.dev/`  
**Dokumen Acuan:**
- `/audit/13-RENCANA-IMPLEMENTASI-WAVE-1-TERPADU.md`
- `/audit/17-AUDIT-PASCAIMPLEMENTASI-WAVE-1A-R1.md`
- `/audit/18-IMPLEMENTASI-WAVE-1B.md`

---

## 1. Putusan Audit Independen

**STATUS: B. LULUS DENGAN CATATAN — PERLU PERBAIKAN KECIL WAVE 1B-R1 SEBELUM PRODUKSI**

Implementasi Wave 1B (`T3-02`, `T4-01`, `T7-01` read-only) dan seluruh cleanup minor Audit #17 (`NW-10`, `NW-12`, `NW-13`, `NW-15`) **berhasil diverifikasi**, tidak menimbulkan regresi pada build/test/precache SW, namun ditemukan **1 temuan penting (`NW-16`, severity MEDIUM–HIGH)** pada `revisiPembayaranApi` serta **4 temuan minor/sedang (`NW-17`–`NW-20`)** yang perlu ditindaklanjuti dalam patch kecil `Wave 1B-R1` sebelum lanjut ke produksi.

---

## 2. Tabel Verifikasi Status Item Wave 1B & Cleanup Minor

| ID | Lokasi Utama | Status Audit | Ringkasan Verifikasi Independen |
| :--- | :--- | :--- | :--- |
| `T3-02` | `Api.gs:2705–2809`, `3171–3376` | **LULUS DENGAN CATATAN** | Pre-validasi berjalan sebelum backup Drive & rollback nilai+rumus bekerja, foto lama hanya dihapus sesudah `flush()`. Catatan: lihat `NW-17` & `NW-19`. |
| `T4-01` | `Code.gs:1455–1575`, `1703–1851`, `1886–1933` | **LULUS DENGAN CATATAN** | Snapshot & rollback urutan terbalik multi-sheet bekerja, guard `POSSIBLE_PARTIAL_CANCEL` aktif di `batalkanPembayaran`, `LockService` aktif di caller `Api.gs:207` & `Code.gs:2750`. Catatan kritis: lihat `NW-16` & `NW-20`. |
| `T7-01` | `Code.gs:1939–2103`, `src/types/index.ts:63–81` | **LULUS DENGAN CATATAN** | `deteksiDivergensiPembayaran()` 100% read-only (tanpa auto-repair, 0 tulis) dan komentar `PaymentTransaction` sudah membedakan `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` (12 kolom). Catatan: lihat `NW-18`. |
| `NW-10` | `src/utils/offlineSync.ts:844–887` | **LULUS** | `sessionChangedAfterAuthProbe` dan `sessionChangedAfterErrRead` dievaluasi ulang setelah `await readJsonSafely(res)`. |
| `NW-12` | `Api.gs:2206`, `3797–3805`; `Code.gs:1414` | **LULUS** | Fallback `session.role` dihapus di `changePassword`; `isPencatatSession_` & `isNonAdminSession_` memakai `normalizeRoleGas_`; `isAdminActor` fail-closed (`false` saat `session` kosong). |
| `NW-13` | `Api.gs:3595–3620` | **LULUS** | Rentang `HH` (`0–23`), `mm` (`0–59`), `ss` (`0–59`) tervalidasi; tanggal/jam invalid ditolak `""`. |
| `NW-15` | `vite.config.ts:242–245` | **LULUS** | Regex `vendor-react` dipersempit ke `/node_modules[\\/](?:react|react-dom|scheduler)(?:[\\/]|$)/`; ukuran chunk tetap `404,378 B`. |

---

## 3. Temuan Baru Hasil Audit Independen

### `NW-16` (MEDIUM–HIGH) — `revisiPembayaranApi` Belum Memiliki Guard `POSSIBLE_PARTIAL_CANCEL`
- **Lokasi:** `Code.gs:1377–1388`, `1501–1518`
- **Bukti Reproduksi (Node `vm`):**
  - Kondisi awal: `PEMBAYARAN` berstatus `"DIBATALKAN"` (sisa kegagalan pembatalan parsial sebelumnya), `RIWAYAT PEMBAYARAN` masih `"Tunai"`, tunggakan pelanggan `100000`.
  - Pemanggilan `revisiPembayaranApi({ noTransaksi: "TRX-HALF", jumlahBayarBaru: 40000, alasan: "koreksi" }, adminSession)` menghasilkan:
    - `success: true`
    - Status `PEMBAYARAN` tertimpa kembali dari `"DIBATALKAN"` menjadi **`"CICILAN"`**
    - Tunggakan pelanggan berubah menjadi **`110000`**
- **Dampak:** Berbeda dengan `batalkanPembayaran` (`Code.gs:1712`) yang sudah memblokir kondisi parsial tersebut, `revisiPembayaranApi` dapat "menghidupkan kembali" transaksi yang setengah dibatalkan dan merusak konsistensi saldo.
- **Rekomendasi:** Tambahkan pengecekan yang sama (`String(payments[p][7] || "").trim().toUpperCase() === "DIBATALKAN"`) di `revisiPembayaranApi` dan kembalikan `code: "POSSIBLE_PARTIAL_CANCEL"`.

### `NW-17` (MEDIUM) — Celah Koersi Tipe Numerik, `tarifDefault` Negatif, dan Mutasi Header `K1` pada `replace-master`
- **Lokasi:** `Api.gs:2667`, `2738–2759`, `2796–2806`, `2927–2930`
- **Bukti Reproduksi (Node `vm`):**
  1. Validasi `Number(val)` meloloskan `"   "` (`0`), `true` (`1`), `false` (`0`), dan `[]` (`0`) sebagai angka valid.
  2. `settings.tarifDefault` negatif (`-5000`) tidak ditolak pada blok pre-validasi `replace-master`.
  3. Header `INPUT METER` sel `K1` diubah menjadi `"LINK FOTO"` (`k1Writes: 1`) **sebelum** `buildInputMeterSyncRow_` dipanggil; ketika upload Drive gagal (`DRIVE_UPLOAD_BOOM`), `K1` sudah termutasi meskipun pesan error menyatakan *"sebelum mengubah sheet ... Data lama tetap utuh"*.
- **Rekomendasi:** Tolak nilai bertipe `boolean`/object/string whitespace pada validasi angka `replace-master`, validasi `settings.tarifDefault > 0` jika diisi, dan pindahkan penulisan header `K1` ke dalam blok `try` setelah `buildInputMeterSyncRow_` sukses (dengan ikut mengembalikan `K1` jika rollback).

### `NW-18` (LOW–MEDIUM) — Blind Spot pada `deteksiDivergensiPembayaran()`
- **Lokasi:** `Code.gs:1969–1972`, `1989–1992`, `2023–2054`
- **Bukti Reproduksi (Node `vm`):**
  - Input: `RIWAYAT` memiliki `idPelanggan: "A001"`, `jumlahBayar: "abc"`, `sisaTunggakan: 0`, `metode: "Tunai"`; `PEMBAYARAN` memiliki `idPelanggan: "Z999"`, `jumlahBayar: "ERROR"`, `sisaTunggakan: 0`, `statusPembayaran: "CICILAN"`.
  - Output aktual: **`ok: true`, `totalIssues: 0`**.
- **Penyebab:**
  1. `Number("abc") || 0` dan `Number("ERROR") || 0` sama-sama terkoersi menjadi `0` sehingga korupsi string non-numerik tidak terdeteksi.
  2. `idPelanggan` tidak dibandingkan antar dua sheet.
  3. Konsistensi status `sisaTunggakan === 0` vs `CICILAN` / `sisaTunggakan > 0` vs `LUNAS` tidak diperiksa.
- **Rekomendasi:** Deteksi nilai non-numerik mentah sebagai `invalidAmounts`, tambahkan pengecekan `idPelangganMismatches`, dan tambahkan cek paritas status pelunasan dasar (tetap **read-only**, tanpa auto-repair).

### `NW-19` (LOW–MEDIUM) — `replace-master` Mengizinkan `meterRecords` Yatim (Orphan ID)
- **Lokasi:** `Api.gs:2762–2808`
- **Bukti Reproduksi (Node `vm`):**
  - `customers: [{ id: "A001", nama: "Budi", ... }]` dan `meterRecords: [{ id: "ORPHAN-999", meterLalu: 0, meterKini: 10 }]`.
  - Output aktual: **`success: true`, `customersReplaced: 1`, `metersReplaced: 1`**.
- **Dampak:** Baris `ORPHAN-999` masuk ke `INPUT METER` padahal `DATA PELANGGAN` tidak memilikinya, sehingga rumus `VLOOKUP` menghasilkan nama kosong dan saldo `0`.
- **Rekomendasi:** Pastikan setiap `vmIdKey` pada `meterRecords` ada di `seenCustomerIds` saat mode `replace-master` (kecuali memang ada kebijakan khusus untuk meter historis, yang saat ini tidak dibutuhkan pada `replace-master`).

### `NW-20` (LOW) — Perlindungan Formula/Teks Saat Rollback Catatan di `T4-01`
- **Lokasi:** `Code.gs:1476–1489`, `1540–1564`, `1762–1776`, `1816–1840`, `1905–1927`
- **Analisis:** Snapshot `riwayatCatatanSnapshot`, `pembSnapshot`, dan `archiveSnapshots` (`E:G` dan `K`) menggunakan `getValue()`/`getValues()` tanpa `getFormulas()` maupun `amanSel_`/`setNumberFormat("@")` saat pemulihan. Di Google Sheets, `getValue()` melepas tanda kutip tunggal awal `'`, sehingga teks catatan yang sebelumnya diawali `=`, `+`, `-`, atau `@` berpotensi dievaluasi sebagai rumus saat rollback.
- **Rekomendasi:** Gunakan helper pembaca nilai+formula atau `setNumberFormat("@")` / `amanSel_` pada kolom teks catatan saat rollback.

---

## 4. Pemeriksaan Regresi & Hasil Pengujian Independen

| Pemeriksaan | Metode | Hasil |
| :--- | :--- | :--- |
| TypeScript | `bun run lint` (`tsc --noEmit`) | **PASS** (0 error) |
| Unit & regression tests | `bun run test` (Vitest v5.1.2) | **PASS** — **133/133** (`1.99s`) |
| Sintaks GAS | `node --check` salinan `/tmp/aud19_*.js` (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`) | **PASS** (semua OK, file temp dibersihkan) |
| Build produksi & SW precache | `bun run build -- --outDir /tmp/ams-audit19-dist` | **PASS** (`1.57s`), **6 aset core shell** (`774,080 B`), `MISSING_STATIC_DEPENDENCIES: []`, `PRELOAD_IN_CORE: true`, `PDF_IN_CORE: false`, `EXCEL_IN_CORE: false` |
| Cek pola fallback role | `grep` pada `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs` | **PASS** — tidak ada fallback `|| "petugas"` atau `!session \|\| ... === "admin"` tersisa |
| Cek `LockService` | `grep` pada `Api.gs` & `Code.gs` | **PASS** — endpoint tulis `Api.gs:207` dan trigger sheet `Code.gs:2750` terlindungi `LockService` |
| Probe `NW-16`..`NW-19` | Node `vm` terisolasi | Semua 4 temuan **terkonfirmasi secara empiris** |

**Daftar `CORE_SHELL_ASSETS` hasil build ulang independen:**
- `/assets/index-DFMmIV6I.css` (`112,388 B`)
- `/assets/index-g6Q1dO7b.js` (`216,593 B`)
- `/assets/rolldown-runtime-C_36Fl_j.js` (`980 B`)
- `/assets/vendor-icons-DnXuNEHW.js` (`37,855 B`)
- `/assets/vendor-react-DTnkcItd.js` (`404,378 B`)
- `/assets/vite-preload-BIL1PvWf.js` (`1,886 B`)

---

## 5. Keterbatasan Audit

- Audit dilakukan secara statis dan melalui simulasi Node `vm` dengan mock Google Sheets/Drive/CacheService; perilaku runtime asli di Google Apps Script (kuota, timeout, izin Drive, formula engine Sheets nyata) **belum** diuji.
- Belum ada uji cold-start offline pada perangkat Android nyata (Android 9/14) maupun browser produksi.
- Selama audit ini **tidak ada satu pun** file kode aplikasi, konfigurasi, maupun dokumen audit nomor 00–18 yang diubah.

---

## 6. Rekomendasi Langkah Selanjutnya

1. **Prioritas terdekat (Patch kecil `Wave 1B-R1` — hanya `Api.gs` dan `Code.gs`):**
   - Tutup `NW-16` (guard `POSSIBLE_PARTIAL_CANCEL` di `revisiPembayaranApi`).
   - Tutup `NW-17` (validasi ketat tipe angka, `tarifDefault > 0`, tunda penulisan header `K1`).
   - Tutup `NW-18` (deteksi non-numeric amount, `idPelanggan` mismatch, dan paritas status lunas/cicilan pada `deteksiDivergensiPembayaran()` — tetap read-only).
   - Tutup `NW-19` (tolak `meterRecords` yatim pada `replace-master`).
   - Tutup `NW-20` (pengamanan teks/formula catatan saat rollback).
2. Setelah `Wave 1B-R1` diverifikasi, lanjutkan ke **Wave 1C** (`NW-05` `SyncModal.tsx`, `NW-06` `AuditLogView.tsx`/`App.tsx`; `NW-07` tetap dinonaktifkan sesuai keputusan pemilik proyek).
3. Lakukan uji runtime nyata di Google Apps Script (spreadsheet staging) dan perangkat Android 9/14 sebelum deployment produksi.
