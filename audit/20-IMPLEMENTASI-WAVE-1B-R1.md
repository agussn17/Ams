# LAPORAN IMPLEMENTASI WAVE 1B-R1 — PERBAIKAN `NW-16` s.d. `NW-20`
## AIR Management System (AMS) — `air-management-system` v2.0.0

**Nomor Dokumen:** 20  
**Tanggal:** 26 Desember 2026  
**Mode:** CONTROLLED IMPLEMENTATION (Hanya `Api.gs` dan `Code.gs`)  
**Workspace Aktual:** Root workspace (`/`)  
**Dokumen Acuan:** `/audit/19-AUDIT-PASCAIMPLEMENTASI-WAVE-1B.md`

---

## 1. Ringkasan Perubahan

Seluruh 5 temuan hasil Audit #19 (`NW-16`, `NW-17`, `NW-18`, `NW-19`, `NW-20`) telah diperbaiki secara minimal dan terfokus hanya pada `/Api.gs` dan `/Code.gs`:

| ID | File | Perubahan Utama |
| :--- | :--- | :--- |
| `NW-16` | `/Code.gs` | Menambahkan guard `POSSIBLE_PARTIAL_CANCEL` di `revisiPembayaranApi` saat `PEMBAYARAN` sudah berstatus `DIBATALKAN` sementara `RIWAYAT PEMBAYARAN` belum tersinkron, mencegah transaksi setengah batal diaktifkan ulang. |
| `NW-17` | `/Api.gs` | Memperketat validasi angka pada `replace-master` via `parseStrictNonNegNum_` (menolak `boolean`, `object`, array, dan string spasi kosong); memvalidasi `settings.tarifDefault > 0` bila diisi; menunda penulisan header `INPUT METER` sel `K1` sampai sesudah `buildInputMeterSyncRow_` sukses (dan memulihkan `K1` bila rollback). |
| `NW-18` | `/Code.gs` | Memperluas `deteksiDivergensiPembayaran()` (tetap **100% read-only**, tanpa auto-repair) untuk mendeteksi `invalidAmounts` (non-numerik seperti `"abc"` / `"ERROR"`), `idPelangganMismatches`, serta ketidakkonsistenan `LUNAS`/`CICILAN` terhadap `sisaTunggakan`. |
| `NW-19` | `/Api.gs` | Menolak `meterRecords` yatim (`!seenCustomerIds[vmIdKey]`) pada mode `replace-master` dengan `code: "INVALID_METER_DATA"` sebelum backup Drive atau penulisan sheet. |
| `NW-20` | `/Code.gs` | Menambahkan helper `sanitizeRollbackCell_`, `captureCellValueAndFormulaSafe_`, dan `captureRangeValuesAndFormulasSafe_` untuk menjaga rumus asli sekaligus men-escape teks literal berawalan `=`, `+`, `-`, atau `@` saat rollback pada `revisiPembayaranApi`, `batalkanPembayaran`, dan `snapshotArsipTransaksiRows_`. |

Tidak ada perubahan pada `src/*`, `vite.config.ts`, `public/sw.js`, `Setup.gs`, `Migrasi.gs`, `package.json`, `bun.lock`, skema `QUEUE_KEY`/`DEAD_KEY`, IndexedDB, maupun dokumen audit nomor 00–19.

---

## 2. Hasil Verifikasi Aktual

| Pengujian | Metode / Perintah | Hasil |
| :--- | :--- | :--- |
| Sintaks GAS | `node --check` salinan `/tmp/w1br1_*.js` (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`) | **PASS** (semua OK) |
| Simulasi VM `NW-16` | Node `vm` (`revisiPembayaranApi` pada transaksi setengah batal) | **PASS** — menolak `POSSIBLE_PARTIAL_CANCEL`, 0 tulis, status tetap `DIBATALKAN` |
| Simulasi VM `NW-17` + `NW-19` | Node `vm` (`replace-master`: 7 payload invalid, gagal upload Drive, gagal tulis setelah `K1`) | **PASS** — menolak seluruh payload invalid tanpa backup/tulis; `K1` tetap kosong saat gagal Drive maupun sesudah rollback |
| Simulasi VM `NW-18` | Node `vm` (`deteksiDivergensiPembayaran` dengan `"abc"`/`"ERROR"`, beda `idPelanggan`, `CICILAN` dengan sisa `0`) | **PASS** — `ok: false`, `readOnly: true`, `invalidAmounts: 2`, `idPelangganMismatches: 1`, `statusMismatches: 1`, `totalIssues: 4` |
| Simulasi VM `NW-20` | Node `vm` (simulasi `getValue()` melepas `'` pada `'+Nota Awal` dan `'=SUM(1,2)`) | **PASS** — rollback mengembalikan `'+Nota Awal` dan `'=SUM(1,2)` sebagai teks literal (`formulas[1][10] === ""`) |
| Build & TypeScript | `compile_applet` & `lint_applet` (`tsc --noEmit`) | **PASS** (0 error) |
| Unit & regression tests | `bun run test` (Vitest v5.1.2) | **PASS** — **133/133** (`2.54s`) |

---

## 3. Keterbatasan & Langkah Berikutnya

- Pengujian backend masih menggunakan simulasi Node `vm` dengan mock Google Sheets/Drive/CacheService; perilaku runtime asli di Google Apps Script dan uji perangkat nyata Android 9/14 tetap diperlukan sebelum deployment produksi.
- Belum ada commit, push, maupun deployment.
- **Rekomendasi berikutnya:** jalankan audit cepat verifikasi **Wave 1B-R1** atau lanjutkan ke perencanaan/implementasi **Wave 1C** (`NW-05` `SyncModal.tsx`, `NW-06` `AuditLogView.tsx`/`App.tsx`; `NW-07` tetap dinonaktifkan sesuai keputusan pemilik proyek).
