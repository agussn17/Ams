# 01 — AUDIT STRUKTUR REPOSITORY & KONFIGURASI (TAHAP 1)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Sumber Acuan:** Workspace root aktual (`/`) — tidak ada subfolder `Ams-main/` dan tidak ada file `Config.gs`.

---

## 1. Ringkasan Eksekutif

Repository AIR Management System (AMS) v2.0.0 tersusun rapi dan konsisten dalam 57 file sumber/konfigurasi (di luar `node_modules/`, `dist/`, dan `.aistudio/`) dengan total **39.370 baris** (termasuk `bun.lock` dan file unit test).

- **Backend Google Apps Script:** tepat 4 file (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`) = **8.668 baris**.
- **Frontend (`src/`):** 40 file TypeScript/TSX/CSS (termasuk `coreLogic.test.ts`).
- **Aset & PWA (`public/`):** 12 file.
- **Konfigurasi root & CI:** 9 file (`.env.example`, `.github/workflows/ci.yml`, `.gitignore`, `bun.lock`, `index.html`, `metadata.json`, `package.json`, `README.md`, `tsconfig.json`, `vite.config.ts`). *(Catatan: total 57 file termasuk `src/`, `public/`, root `.gs`, dan konfigurasi — rincian penuh pada Bagian 2.)*
- **File duplikat & orphan:** Tidak ditemukan file duplikat berdasarkan nama/peran maupun file `.ts/.tsx` tanpa referensi impor di `src/`.

Ditemukan **7 temuan**: `0 KRITIS`, `0 TINGGI`, `2 SEDANG`, `4 RENDAH`, `1 INFORMASI`.

---

## 2. Inventarisasi Lengkap Struktur File

### 2.1 Root & Backend Google Apps Script

| File | Baris | Peran |
|---|---|---|
| `Api.gs` | 4.746 | Web App REST API (`doGet`/`doPost`), autentikasi, token sesi, sinkronisasi, audit log |
| `Code.gs` | 2.753 | Menu Google Sheets `onOpen()`, logika operasional sheet & Google Drive |
| `Setup.gs` | 760 | Inisialisasi/format 10 sheet dan reset total berkonfirmasi |
| `Migrasi.gs` | 409 | Migrasi skema V2 idempoten (`migrasiV2DryRun`, `migrasiV2`) |
| `package.json` | 38 | Manifest proyek (`air-management-system` v2.0.0) |
| `bun.lock` | 530 | Lockfile Bun (`lockfileVersion: 2`) |
| `tsconfig.json` | 31 | Konfigurasi TypeScript (`strict: true`, `noEmit: true`) |
| `vite.config.ts` | 37 | Konfigurasi Vite (`target: ['es2018', 'chrome69']`, manual chunks) |
| `index.html` | 33 | Entry HTML & meta PWA/OG |
| `metadata.json` | 5 | Metadata aplikasi |
| `.env.example` | 2 | Template env (`VITE_GAS_WEBAPP_URL=`) |
| `.gitignore` | 9 | Aturan ignore (`.env*` kecuali `.env.example`, `.aistudio/`, `dist/`) |
| `.github/workflows/ci.yml` | 33 | Pipeline CI GitHub Actions (Bun) |
| `README.md` | 137 | Dokumentasi arsitektur, setup, dan keamanan |

### 2.2 `public/` (PWA, Header Keamanan, SEO/Metadata, Aset)

| File | Baris / Tipe | Peran |
|---|---|---|
| `public/sw.js` | 138 | Service Worker PWA |
| `public/init.js` | 76 | Skrip inisialisasi awal halaman (dimuat dari `index.html:27`) |
| `public/manifest.webmanifest` | 60 | Web App Manifest PWA |
| `public/_headers` | 19 | Header keamanan & cache Cloudflare Pages (CSP, HSTS tidak disetel di file ini — akan ditinjau di Tahap 14) |
| `public/robots.txt` | 2 | `Disallow: /` (mencegah indexing aplikasi internal) |
| `public/llms.txt` | 4 | Deskripsi singkat aplikasi |
| `public/.well-known/ard.json` | 3 | JSON kosong `{"entries": []}` |
| `public/air-icon.svg` | 6 | Ikon SVG |
| `public/apple-touch-icon.png` | Biner | Ikon iOS |
| `public/favicon.png` | Biner | Favicon |
| `public/icon-192.png` | Biner | Ikon PWA 192px |
| `public/icon-512.png` | Biner | Ikon PWA 512px |

### 2.3 `src/` (Frontend React + TypeScript)

| Kategori | File | Baris |
|---|---|---|
| Entry & Core | `src/main.tsx` (18), `src/App.tsx` (6.293), `src/index.css` (277) | 6.588 |
| Types, Constants, Context | `src/types/index.ts` (189), `src/constants/initialData.ts` (57), `src/context/ThemeContext.tsx` (99) | 345 |
| Hooks | `src/hooks/useModalDialog.ts` (74), `src/hooks/usePwaInstall.ts` (116), `src/hooks/useResolvedMeterPhoto.ts` (213) | 403 |
| Komponen Inti | `ErrorBoundary.tsx` (119), `Header.tsx` (133), `LoginView.tsx` (519), `Navigation.tsx` (199), `ThemeSwitcher.tsx` (79) | 1.049 |
| Views (9) | `AppsScriptHubView.tsx` (339), `AuditLogView.tsx` (663), `DashboardView.tsx` (1.035), `DataPelangganView.tsx` (973), `InputMeterView.tsx` (1.212), `LaporanView.tsx` (964), `PembayaranView.tsx` (858), `RiwayatPembayaranView.tsx` (697), `SettingView.tsx` (1.972) | 8.713 |
| Modals (11) | `CashReconciliationModal.tsx` (384), `ConfirmModal.tsx` (153), `MeterRevisionModal.tsx` (814), `PaymentRevisionModal.tsx` (662), `PeriodeRolloverModal.tsx` (196), `ReceiptModal.tsx` (222), `ReportPrintModal.tsx` (305), `RevisionLogModal.tsx` (369), `SyncModal.tsx` (828), `ToastNotification.tsx` (60), `UserGuideModal.tsx` (278) | 4.271 |
| Utils (10) | `appsScriptCode.ts` (197), `auth.ts` (238), `bulkParser.ts` (239), `formatters.ts` (513), `offlinePhotoStore.ts` (298), `offlineSync.ts` (938), `pdfGenerator.ts` (294), `periodReports.ts` (477), `photoLoader.ts` (185), `sheetGenerator.ts` (541) | 3.920 |
| Tests (1) | `src/utils/__tests__/coreLogic.test.ts` | 4.117 |

*(Catatan: `wc -l` menghitung karakter newline; `view_file` menampilkan 1 baris lebih banyak jika baris terakhir tidak diakhiri newline.)*

---

## 3. Audit Konfigurasi & Dependensi

### 3.1 Dependensi Utama & Versi Terpasang
| Paket | Rentang `package.json` | Versi Terpasang (`node_modules`) | Catatan |
|---|---|---|---|
| `react` | `^19.0.1` | `19.3.0` | Runtime UI |
| `react-dom` | `^19.0.1` | *(di-lock Bun)* | Renderer DOM |
| `exceljs` | `^4.4.0` | *(chunk `vendor-excel`)* | Ekspor Excel |
| `jspdf` | `^4.2.1` | *(chunk `vendor-pdf`)* | Ekspor PDF |
| `jspdf-autotable` | `^5.0.8` | *(chunk `vendor-pdf`)* | Tabel PDF |
| `lucide-react` | `^0.546.0` | *(chunk `vendor-icons`)* | Ikon UI |
| `typescript` | `^7.0.2` | `7.0.2` | Type-check (`tsc --noEmit`) |
| `vite` | `^8.3.7` | `8.4.5` | Bundler & dev server |
| `vitest` | `^5.1.2` | `5.1.2` | Unit test runner |
| `@tailwindcss/vite` | `^4.3.3` | — | Tailwind CSS v4 plugin |
| `autoprefixer` | `^10.4.21` | — | **Tidak terpakai** (lihat `T1-03`) |

`overrides` pada `package.json:34–37`:
- `"dompurify": "^3.5.0"`
- `"unzipper": "^0.12.5"`

### 3.2 Konsistensi Package Manager & CI
- `README.md:86` dan `.github/workflows/ci.yml:17–33` konsisten menggunakan **Bun** (`bun install --frozen-lockfile`, `bun audit --audit-level=high`, `bun run lint`, `bun run test`, `bun run build`).
- Tidak ditemukan `package-lock.json`, `yarn.lock`, atau `pnpm-lock.yaml` (bersih, tidak ada konflik lockfile).

### 3.3 Deteksi API ES2019+ & File Yatim
- Pemindaian `grep` pada `src/` (di luar `__tests__`), `public/init.js`, dan `public/sw.js` untuk `.replaceAll(`, `.at(`, `.flat(`, `.flatMap(`, `.matchAll(`, `Object.fromEntries(`, `Object.hasOwn(`, `Promise.allSettled(`, `structuredClone(`, dan `crypto.randomUUID(`:
  - Hanya ditemukan **`crypto.randomUUID()`** di 6 lokasi (`PembayaranView.tsx:239`, `offlinePhotoStore.ts:43`, `App.tsx:4690,5039,5413,5642`), dan **seluruh 6 lokasi sudah dilindungi feature-guard** (`typeof crypto !== 'undefined' && ...`) dengan fallback `Math.random().toString(36)`. *(Kecukupan entropi fallback akan dievaluasi di Tahap 2 & Tahap 12.)*
- Pemindaian impor menunjukkan **0 file yatim** (tidak terimpor) di `src/`. `src/types/index.ts` diimpor pada **29 file**.

---

## 4. Daftar Temuan Tahap 1

### T1-01 — Ketidaksinkronan Nama Proyek pada `package.json` vs `bun.lock`
1. **ID Temuan:** `T1-01`
2. **Nama Modul:** Konfigurasi & Lockfile
3. **Lokasi File:** `package.json`, `bun.lock`
4. **Nomor Baris:** `package.json:2`, `bun.lock:6`
5. **Nama Fungsi:** N/A (metadata konfigurasi)
6. **Bukti Kode:**
   - `package.json:2`: `"name": "air-management-system",`
   - `bun.lock:6`: `"name": "react-example",`
7. **Penjelasan Masalah:** Nama workspace di `bun.lock` tidak cocok dengan `package.json`.
8. **Penyebab Teknis:** `package.json` diubah namanya dari template awal tanpa regenerasi `bun.lock`.
9. **Dampak:** Menurunkan kerapian metadata build; berpotensi membingungkan pemeriksaan `bun install --frozen-lockfile` atau audit dependensi otomatis pada versi Bun tertentu.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Sinkronkan `bun.lock` dengan `bun install` setelah audit selesai dan disetujui.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(dampak terhadap `--frozen-lockfile` di CI: PERLU PENGUJIAN RUNTIME)*.

---

### T1-02 — Mismatch Target JavaScript `tsconfig.json` (`ES2022`) vs `vite.config.ts` (`['es2018', 'chrome69']`)
1. **ID Temuan:** `T1-02`
2. **Nama Modul:** Kompilasi & Kompatibilitas Perangkat (Android 9 Pie)
3. **Lokasi File:** `tsconfig.json`, `vite.config.ts`
4. **Nomor Baris:** `tsconfig.json:3,9`, `vite.config.ts:15`
5. **Nama Fungsi:** N/A (konfigurasi compiler)
6. **Bukti Kode:**
   - `tsconfig.json:3,9`: `"target": "ES2022"`, `"lib": ["ES2022", "DOM", "DOM.Iterable"]`
   - `vite.config.ts:15`: `target: ['es2018', 'chrome69'],`
7. **Penjelasan Masalah:** TypeScript mengizinkan penggunaan syntax dan **global runtime API ES2019–ES2022** (seperti `Object.hasOwn`, `Array.prototype.at`, `String.prototype.replaceAll`, `Promise.allSettled`) tanpa peringatan, padahal bundler menargetkan Chrome 69 (Android 9 Pie) yang **tidak menyediakan polyfill runtime** untuk API tersebut.
8. **Penyebab Teknis:** Target type-checker tidak diselaraskan dengan target kompatibilitas browser di Vite.
9. **Dampak:** Risiko regresi senyap (*silent regression*) di masa depan yang lolos `tsc` dan build, tetapi *crash* di Android 9 Pie / Chrome 69. *(Pada pemindaian awal Tahap 1, tidak ditemukan pemakaian API tersebut tanpa guard di kode aplikasi.)*
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Selaraskan `lib` pada `tsconfig.json` atau tambahkan aturan lint kompatibilitas browser (mis. `browserslist` + pengecekan API ES2019+ di CI).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(perilaku runtime pada perangkat Android 9 asli: PERLU PENGUJIAN RUNTIME pada Tahap 12)*.

---

### T1-03 — Dependensi `autoprefixer` Tidak Digunakan
1. **ID Temuan:** `T1-03`
2. **Nama Modul:** Dependensi Proyek
3. **Lokasi File:** `package.json`
4. **Nomor Baris:** `package.json:28`
5. **Nama Fungsi:** N/A
6. **Bukti Kode:** `"autoprefixer": "^10.4.21"` bersama `"@tailwindcss/vite": "^4.3.3"` (`package.json:23`); tidak ada file `postcss.config.*` atau referensi `autoprefixer` di seluruh repo.
7. **Penjelasan Masalah:** `autoprefixer` terpasang sebagai `devDependency` tanpa digunakan.
8. **Penyebab Teknis:** Sisa dependensi dari template Tailwind v3 / PostCSS.
9. **Dampak:** Menambah ukuran `node_modules`, lockfile, dan permukaan audit keamanan tanpa manfaat.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Hapus `autoprefixer` dari `package.json` lalu perbarui `bun.lock`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T1-04 — Berkas Frontend Monolitik Sangat Besar (`App.tsx` & `SettingView.tsx`)
1. **ID Temuan:** `T1-04`
2. **Nama Modul:** Arsitektur Frontend
3. **Lokasi File:** `src/App.tsx`, `src/components/views/SettingView.tsx`
4. **Nomor Baris:** Keseluruhan file (`src/App.tsx`: 6.293 baris; `SettingView.tsx`: 1.972 baris)
5. **Nama Fungsi:** Komponen root `App` dan view `SettingView`
6. **Bukti Kode:** Hasil `wc -l`: `6293 ./src/App.tsx`, `1972 ./src/components/views/SettingView.tsx` (juga `Api.gs`: 4.746 baris, `Code.gs`: 2.753 baris).
7. **Penjelasan Masalah:** Sebagian besar orkestrasi state, efek samping, autentikasi, sinkronisasi, offline queue, pembayaran, dan manajemen modal terkonsentrasi pada satu file `App.tsx`.
8. **Penyebab Teknis:** Akumulasi fitur langsung di komponen root tanpa pemecahan menjadi custom hooks / domain modules.
9. **Dampak:** Meningkatkan risiko *race condition*, bug closure pada `useEffect`/`useCallback`, re-render luas di perangkat Android kelas bawah, serta menyulitkan audit dan pengujian terisolasi.
10. **Tingkat Risiko:** **RENDAH** *(risiko struktural/pemeliharaan; dampak runtime spesifik akan diuji/dianalisis pada Tahap 9 & 13)*.
11. **Rekomendasi Perbaikan:** Pecah secara bertahap setelah audit selesai (prioritaskan pemisahan logika sesi, sinkronisasi, dan mutasi transaksi ke custom hooks/service module).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T1-05 — Tidak Ada Linter Kode Statis (ESLint / React Hooks)
1. **ID Temuan:** `T1-05`
2. **Nama Modul:** Tooling & Kualitas Kode
3. **Lokasi File:** `package.json`
4. **Nomor Baris:** `package.json:11`
5. **Nama Fungsi:** N/A
6. **Bukti Kode:** `"lint": "tsc --noEmit"`; tidak ditemukan `eslint.config.*`, `.eslintrc*`, atau `.prettierrc*`.
7. **Penjelasan Masalah:** Skrip `lint` hanya memeriksa tipe TypeScript, tidak menjalankan analisis aturan React Hooks (`exhaustive-deps`), deteksi kode mati lanjutan, atau aturan keamanan/aksesibilitas.
8. **Penyebab Teknis:** Proyek belum mengonfigurasi ESLint.
9. **Dampak:** Masalah klasik React seperti *stale closure* pada `useEffect`/`useCallback` dan ketergantungan hilang tidak terdeteksi otomatis.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Tambahkan konfigurasi ESLint minimal dengan `eslint-plugin-react-hooks`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T1-06 — Tidak Ada Validasi Sintaks/Lint Otomatis untuk Backend GAS (`.gs`) di CI
1. **ID Temuan:** `T1-06`
2. **Nama Modul:** CI/CD Pipeline
3. **Lokasi File:** `.github/workflows/ci.yml`
4. **Nomor Baris:** `.github/workflows/ci.yml:1–34`
5. **Nama Fungsi:** Job `build-and-test`
6. **Bukti Kode:** Workflow hanya menjalankan `bun audit`, `bun run lint`, `bun run test`, dan `bun run build`.
7. **Penjelasan Masalah:** Keempat file backend (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs` — total 8.668 baris) tidak divalidasi sintaks maupun aturan linter di CI.
8. **Penyebab Teknis:** Tooling CI hanya mencakup sisi frontend Vite/TS.
9. **Dampak:** Kesalahan sintaks atau pemanggilan variabel/fungsi tidak terdefinisi pada file `.gs` dapat lolos ke branch `main` dan baru ketahuan saat deployment ke Apps Script.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Tambahkan langkah pengecekan sintaks JS (atau ESLint khusus environment Apps Script) untuk `*.gs` di CI.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T1-07 — Klarifikasi Struktur Aktual (Tanpa `Ams-main/` dan Tanpa `Config.gs`)
1. **ID Temuan:** `T1-07`
2. **Nama Modul:** Dokumentasi & Struktur Repository
3. **Lokasi File:** Root workspace (`/`)
4. **Nomor Baris:** N/A
5. **Nama Fungsi:** N/A
6. **Bukti Kode:** Hasil `list_dir` root berisi `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`, `src/`, `public/`, `package.json`, `bun.lock`, `index.html`, `metadata.json`, `tsconfig.json`, `vite.config.ts`, `.env.example`, `.gitignore`, `.github/`, `README.md`.
7. **Penjelasan Masalah:** Bukan bug. Catatan factual bahwa tidak ada subfolder `Ams-main/` dan tidak ada `Config.gs`; dokumentasi audit diletakkan di `/audit/`. Selain itu, `metadata.json:3` mencantumkan deskripsi yang sedikit lebih rinci dari `index.html:7` namun tetap selaras pada nama `"AIR Management System"`.
8. **Penyebab Teknis:** Tata letak repo langsung di root workspace.
9. **Dampak:** Informasi acuan agar tahap audit berikutnya tidak mengasumsikan file yang tidak ada.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Tidak diperlukan perubahan kode.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## 5. File yang Belum Diperiksa Isinya (Akan Diaudit pada Tahap 2–16)

- Backend GAS: `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`
- Seluruh file di dalam `src/` selain `src/main.tsx` (hanya dipindai keberadaan, jumlah baris, dan impor di Tahap 1)
- `public/sw.js`, `public/init.js`, `public/manifest.webmanifest`, serta file aset gambar di `public/`
- `src/utils/__tests__/coreLogic.test.ts` (eksekusi & audit cakupan pada Tahap 15)

---

## 6. Transisi ke Tahap Berikutnya

- **Tahap Selesai:** Tahap 1 — Inventarisasi Struktur Repository & Konfigurasi
- **Tahap Berikutnya:** **Tahap 2 — Audit Autentikasi dan Keamanan** (memeriksa `src/utils/auth.ts`, `src/components/LoginView.tsx`, alur auth/token/session di `src/App.tsx`, dan bagian autentikasi/RBAC/rate-limit di `Api.gs`).
