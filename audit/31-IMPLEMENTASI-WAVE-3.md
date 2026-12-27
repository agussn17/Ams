# 31 — LAPORAN IMPLEMENTASI WAVE 3 (PERFORMA, KEAMANAN HEADER, TOOLCHAIN & CI)

- **Tanggal Implementasi:** 26 Desember 2026
- **Acuan:** `audit/27-TINJAUAN-DAN-RENCANA-WAVE-2-3.md` (Bagian 3 & 4 — Wave 3)

---

## 1. Daftar Perubahan yang Diimplementasikan

| ID Temuan | File yang Diubah | Ringkasan Perubahan |
|---|---|---|
| `T13-01` | `src/App.tsx` | Menaikkan `BASE_POLL_MS` dari `8_000` ms menjadi **`20_000` ms** (sinkronisasi tetap langsung dipicu saat mount, kembali `online`, dan tab kembali `visible`). |
| `T13-02` | `src/App.tsx` | Menambahkan `lastStorageQuotaToastRef` dan helper `notifyStorageQuotaFailure` (throttled `60_000` ms) saat `safeSetLocalStorage` gagal menyimpan `users`, `settings`, `customers`, `transactions`, `revisionRequests`, `syncConfig`, `periodReports`, atau `checkpoint`. |
| `T13-03` | `src/components/views/DashboardView.tsx`, `src/components/views/LaporanView.tsx` | Membungkus `overdueCustomers` (`DashboardView`) dan membuat `periodKasById` `Map<string, number>` (`LaporanView`) dengan `useMemo` agar tidak dihitung ulang pada setiap render. |
| `T13-06` | `src/App.tsx` | Menambahkan guard `navigator.connection?.saveData` dan `effectiveType` (`'2g'` / `'slow-2g'`) pada `prefetchViews` untuk menghindari prefetch chunk saat mode hemat data/jaringan lambat. |
| `T11-06` / `T13-04` | `src/utils/photoLoader.ts`, `src/utils/__tests__/coreLogic.test.ts` | Menurunkan `MAX_CACHE_ENTRIES` dari `60` menjadi **`24`** dan mengubah eviksi cache foto privat dari FIFO menjadi **LRU** (`delete` + `set` ulang saat cache hit). Menambahkan 1 unit test LRU eviction. |
| `T14-07` | `public/_headers` | Menambahkan header `Cross-Origin-Opener-Policy: same-origin` serta direktif CSP `object-src 'none'` dan `upgrade-insecure-requests`. |
| `T14-08` | `src/App.tsx`, `src/components/views/SettingView.tsx` | Menambahkan parameter opsional `includeSyncUrl = false` pada `triggerJsonBackupDownload` & `handleExportJson` (mengosongkan `syncConfig.webAppUrl` secara default agar file ekspor aman dibagikan). Cadangan otomatis sebelum reset (`handleResetDefault`) tetap menyertakan `webAppUrl` (`true`). Menambahkan checkbox `Sertakan URL koneksi Apps Script` (nonaktif default) di `SettingView`. |
| `T1-01` | `bun.lock` | Menyelaraskan nama workspace dari `"react-example"` menjadi `"air-management-system"`. |
| `T1-03` | `package.json`, `bun.lock` | Menghapus devDependency tak terpakai `autoprefixer` (Tailwind v4 memakai `@tailwindcss/vite`) dan memperbarui `bun.lock` melalui `bun install`. |
| `T1-06` / `T15-02` / `T15-06` | `.github/workflows/ci.yml` | Menambahkan langkah `bun audit --audit-level=moderate || true` (informasional, non-blocking) serta pemeriksaan sintaks `vm.Script` untuk seluruh file `*.gs` di root repositori (`Api.gs`, `Code.gs`, `Migrasi.gs`, `Setup.gs`). |

---

## 2. Hasil Verifikasi Otomatis

| Pemeriksaan | Hasil Aktual |
|---|---|
| `compile_applet` (Vite build) | **PASS** — `Build succeeded - the applet is compiled` |
| `lint_applet` (`tsc --noEmit`) | **PASS** — `Linting completed successfully` (`0` error) |
| `bun install --frozen-lockfile` | **PASS** — `Checked 168 installs across 235 packages (no changes)` |
| `bun audit --audit-level=high` | **PASS** — `No vulnerabilities found (checked 214 packages, 1 below --audit-level=high)` |
| `bun audit --audit-level=moderate` | **INFO (1 moderate)** — `uuid@8.3.2` transitif via `exceljs` (`GHSA-w5hq-g745-h8pq`) |
| `bun run test` (`vitest run` v5.1.2) | **PASS** — **`139/139` tests passed** (`684ms` tes / `4.11s` total) |
| Sintaks `*.gs` (Node `vm.Script`) | **PASS** — `GS_OK: Api.gs`, `Code.gs`, `Migrasi.gs`, `Setup.gs` |

*Catatan perbaikan selama verifikasi:* Penambahan awal `triggerJsonBackupDownload` sempat memicu `TS2339` (`syncConfig` bertipe opsional `GoogleSyncConfig | undefined`), telah diperbaiki dengan guard `if (!sc) return undefined;` dan diverifikasi ulang hingga `tsc --noEmit` lulus bersih.

---

## 3. Item Wave 3 yang Sengaja Ditunda / Dipantau

| ID Temuan | Alasan Ditunda / Dipantau |
|---|---|
| `T1-02` | `tsconfig.json` tetap `"target": "ES2022"` karena Vite sudah men-transpile output JS ke `target: ['es2018', 'chrome69']`; mengubah target TS berisiko mengganggu cek tipe API modern tanpa manfaat bundle langsung. |
| `T14-02` | `uuid@8.3.2` (moderate) berasal dari dependensi transitif `exceljs`; tidak dilakukan override paksa karena perbedaan API major `uuid`. |
| `T14-05` | Penyaringan field `settings`/`customers` tambahan untuk role `pencatat` di `Api.gs` (`finalizeAllDataForSession_`) memerlukan konfirmasi kebutuhan tampilan `InputMeterView`. |
| `T2-02` | Jalur fallback legacy `sha256:` tetap dipertahankan untuk kompatibilitas upgrade otomatis saat login sampai seluruh pengguna dipastikan bermigrasi ke format hash baru. |
| `T1-04` / `T15-03..07` | Pemecahan bertahap `App.tsx`, pemecahan `coreLogic.test.ts`, dan penambahan smoke test E2E merupakan refaktor besar terpisah yang sebaiknya dilakukan setelah uji staging stabil. |

---

## 4. Status Pengujian Runtime & Deploy

- **Belum dijalankan di workspace ini:** deployment ke `https://banyu-ams.pages.dev/`, Git commit/push, penyalinan/deploy file GAS (`Code.gs`, `Setup.gs`) ke staging/produksi, verifikasi header HTTP live `public/_headers`, serta uji fisik Android 9/14.
- **Langkah berikutnya yang disarankan:** Jalankan daftar uji staging & perangkat fisik pada **`audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`** (termasuk verifikasi visual CSS `5 @layer` / `320 color-mix(` di Android 9, uji `Code.gs` + `Setup.gs` terbaru di GAS staging, dan verifikasi header CSP live setelah deploy ke Cloudflare Pages).
