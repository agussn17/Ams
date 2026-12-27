# 23 — Laporan Patch Wave 1C-R1 & Checklist Uji Pra-Produksi

**Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0  
**Repository acuan:** `https://github.com/agussn17/Ams/`  
**Domain produksi:** `https://banyu-ams.pages.dev/`  
**Workspace aktual:** Root workspace (`/`)  
**Dokumen acuan:** `/audit/21-IMPLEMENTASI-WAVE-1C.md`, `/audit/22-AUDIT-PASCAIMPLEMENTASI-WAVE-1C.md`  
**Status:** Patch `NW-21`, `NW-22`, dan `NW-23` selesai diterapkan dan lolos verifikasi otomatis. Menunggu uji runtime GAS staging dan perangkat nyata Android 9/14 sebelum deployment produksi.

---

## 1. Ringkasan Perbaikan

| ID | File Diubah | Perubahan |
| :--- | :--- | :--- |
| **NW-21** | `src/components/modals/SyncModal.tsx`, `src/App.tsx` | Menambahkan `readJsonWithAbort` dan `fetchJsonWithTimeout` (di `App.tsx`) serta memindahkan `clearTimeout(timeoutId)` ke blok `finally` terluar di `SyncModal.tsx`. Timeout kini mencakup **pembacaan body JSON** (`res.json()`), bukan hanya header HTTP. Pada `handlePushToSheets`, `AbortError`/timeout di blok catch JSON diteruskan ulang agar pesan error yang tampil tetap pesan timeout (bukan pesan "bukan JSON valid"). |
| **NW-22** | `src/components/modals/SyncModal.tsx` | Menambahkan `wasOpenRef` pada `useEffect([isOpen, syncConfig.webAppUrl])` sehingga reset `urlInput`, `syncStatus`, `pushMode`, dan `confirmPhrase` hanya terjadi saat transisi `isOpen` dari `false` ke `true`, dan pembatalan request + reset `isLoading` hanya saat `true` ke `false`. Perubahan URL akibat Pull/Push sukses tidak lagi menghapus pesan sukses. |
| **NW-23** | `src/App.tsx` | Auto-fetch `getUsers` di `useEffect` kini memakai `fetchJsonWithTimeout(..., FETCH_TIMEOUT_MS.short, { requireOk: true })`, memeriksa `!ok`, dan memvalidasi `isSameActiveAsyncSession` (`sessionEpochBefore` + `actionUsername`) sebelum memperbarui state. |
| **NW-24** | *(tidak diubah — verifikasi staging)* | `applyApprovedRevisionLocally` tetap hanya cerminan lokal pasca-persetujuan server; pastikan endpoint `approveRevisionRequest` di staging GAS menolak revisi periode tertutup bila tanpa otorisasi eksplisit. |

---

## 2. File yang Tidak Diubah

- `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`
- `public/sw.js` (`air-pages-v5` / `air-assets-v5`), `vite.config.ts`
- `src/utils/offlineSync.ts`, `src/components/views/DashboardView.tsx` (`NW-07` tetap nonaktif)
- `package.json`, `bun.lock`
- Seluruh dokumen `/audit/00`–`/audit/22`

---

## 3. Hasil Verifikasi Otomatis

| Pemeriksaan | Hasil |
| :--- | :--- |
| `compile_applet` | **PASS** — Build succeeded |
| `lint_applet` (`tsc --noEmit`) | **PASS** — exit 0, 0 error |
| `bun run test` (`vitest run`, v5.1.2) | **PASS** — `133/133` tests passed |
| `bun run build -- --outDir /tmp/ams-w1c-r1-dist` | **PASS** — `3.52s`, direktori sementara dihapus |
| Cek graf statis `CORE_SHELL_ASSETS` | **PASS** — `CORE_COUNT: 6` (`779,416 B`), `MISSING_STATIC_DEPENDENCIES: []`, `PRELOAD_IN_CORE: true`, `PDF_IN_CORE: false`, `EXCEL_IN_CORE: false` |
| Probe Node `readJsonWithAbort` (body stall, fast JSON, listener cleanup, late reject) | **PASS** — `PROBE_SLOW_BODY_ABORT: "AbortError"`, `PROBE_ELAPSED_MS: 93`, `PROBE_FAST_JSON_OK: true`, `PROBE_LISTENER_REMOVED: true`, `PROBE_LATE_JSON_REJECT_HANDLED: true` |

Rincian `CORE_SHELL_ASSETS`:
- `/assets/index-Coa5aU1D.js`
- `/assets/index-DFMmIV6I.css`
- `/assets/rolldown-runtime-C_36Fl_j.js`
- `/assets/vendor-icons-DnXuNEHW.js`
- `/assets/vendor-react-DTnkcItd.js`
- `/assets/vite-preload-BIL1PvWf.js`

---

## 4. Checklist Uji Runtime Pra-Produksi

### A. Google Apps Script Staging (gunakan spreadsheet uji terpisah)
- [ ] Jalankan `deteksiDivergensiPembayaran()` (read-only dari Wave 1B-R1) dan pastikan laporan `invalidAmounts`, `idPelangganMismatches`, dan status `LUNAS`/`CICILAN` sesuai data uji.
- [ ] Uji `replace-master` dengan data pelanggan invalid, tarif `<= 0`, dan `meterRecords` yatim (`id` tidak ada di pelanggan) → pastikan seluruh operasi ditolak tanpa satu sel pun berubah.
- [ ] Uji `revisiPembayaranApi` & `batalkanPembayaran` pada kasus revisi beruntun dan kegagalan tengah jalan → pastikan tidak ada refund ganda dan guard `POSSIBLE_PARTIAL_CANCEL` aktif.
- [ ] Uji endpoint `approveRevisionRequest` terhadap periode tertutup tanpa otorisasi eksplisit → pastikan backend tetap fail-closed (`NW-24`).
- [ ] Uji `SyncModal`: ganti URL ke URL staging baru lalu jalankan Pull hingga sukses → pastikan pesan sukses **tetap tampil** dan tidak tereset menjadi kosong (`NW-22`).
- [ ] Uji `SyncModal`: tutup modal tepat di tengah Pull/Push lambat → pastikan request dibatalkan dan tidak muncul toast/update data setelah modal tertutup (`NW-05`).
- [ ] Uji timeout jaringan lambat/hang pada `getAllData`, `getAuditLogs`, `getUsers`, dan `resetAllData` (termasuk respons body JSON lambat) → pastikan spinner berhenti dan pesan timeout tampil dalam 15/30 detik (`NW-06`, `NW-21`).
- [ ] Uji logout cepat atau ganti akun saat `resetAllData` / `handleLoadAllHistory` sedang berjalan → pastikan `localStorage`, antrean offline, dan state akun baru tidak terhapus/tertimpa.

### B. Perangkat Nyata Android 9 & Android 14
- [ ] Instal/buka PWA saat online hingga Service Worker `air-pages-v5` / `air-assets-v5` aktif.
- [ ] Aktifkan mode pesawat, tutup penuh browser/PWA, lalu buka ulang (**cold-start offline**) → pastikan shell aplikasi terbuka tanpa layar putih atau gagal muat chunk.
- [ ] Input meter dan pembayaran saat offline → pastikan tersimpan di antrean offline dan terkirim utuh saat online kembali (termasuk uji sinyal lambat/putus di tengah sync).
- [ ] Buka dan tutup `SyncModal` di jaringan seluler lambat → pastikan aplikasi tetap responsif dan tidak terjadi error UI.
- [ ] Setelah seluruh poin A & B lulus, barulah lakukan commit/push/deploy produksi.
