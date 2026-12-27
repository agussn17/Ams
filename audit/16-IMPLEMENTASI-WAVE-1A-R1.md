# LAPORAN IMPLEMENTASI WAVE 1A-R1 — PERBAIKAN NW-09

**AIR Management System (AMS) — `air-management-system` v2.0.0**

---

## 1. Identitas Implementasi

| Item | Keterangan |
|---|---|
| Aplikasi | AIR Management System (AMS) — `air-management-system` v2.0.0 |
| Repository Acuan | `https://github.com/agussn17/Ams/` |
| Domain Produksi | `https://banyu-ams.pages.dev/` |
| Workspace Aktual | Root workspace (`/`) |
| Referensi Wajib | `/audit/14-IMPLEMENTASI-WAVE-1A.md`, `/audit/15-AUDIT-PASCAIMPLEMENTASI-WAVE-1A.md`, `vite.config.ts`, `public/sw.js` |
| Tanggal | 25 Desember 2026 |
| Mode Pengerjaan | Implementasi Terbatas (**Hanya `NW-09`**) |
| Satu-satunya File Aplikasi Diubah | **`vite.config.ts`** |
| Deployment / Commit / Push | **TIDAK DILAKUKAN** |

---

## 2. Masalah NW-09

Audit independen `/audit/15-AUDIT-PASCAIMPLEMENTASI-WAVE-1A.md` membuktikan bahwa chunk entrypoint `/assets/index-DSVB9JS2.js` memiliki *top-level static import*:

```js
import { i as P } from "./vendor-pdf-NXkVsNRo.js";
```

Ukuran `vendor-pdf-NXkVsNRo.js` adalah `431.606 B`. Sementara itu `EXCLUDED_PRECACHE_PATTERNS` pada `vite.config.ts` mengecualikan `'vendor-pdf'` dari `CORE_SHELL_ASSETS`. Akibatnya:
- Entrypoint memiliki dependensi statis lokal yang tidak tercakup dalam `CORE_SHELL_ASSETS`.
- Cold-start offline berpotensi gagal memuat modul utama aplikasi.
- Wave 1A belum dapat dinyatakan lulus.

---

## 3. Analisis Penyebab Teknis

**Terbukti dari hasil build (probe Rolldown `generateBundle`):**
1. Daftar `Object.keys(pdf.modules)` pada `vendor-pdf-NXkVsNRo.js` menunjukkan modul virtual **`\x00vite/preload-helper.js`** ditempatkan di dalam `vendor-pdf` bersama `jspdf`, `jspdf-autotable`, `fflate`, `iobuffer`, `fast-png`, dan helper `@babel/runtime`/`@oxc-project+runtime`.
2. Konfigurasi lama memakai `rollupOptions.output.manualChunks(id)`. Pada **Vite 8.4.5 + Rolldown**, `manualChunks` tidak memisahkan `\x00vite/preload-helper.js` dari `vendor-pdf` meskipun fungsi sudah mengembalikan `'vite-preload'` — Rolldown tetap menggabungkannya ke `vendor-pdf` (`PDF_MODULES_HAS_PRELOAD: true`).
3. Konfigurasi native Vite 8/Rolldown adalah **`rolldownOptions.output.codeSplitting.groups`** dengan `priority` eksplisit (`node_modules/vite/dist/node/index.d.ts` menyatakan `rollupOptions` *deprecated* dan menyarankan `rolldownOptions`).

---

## 4. File yang Diubah

Pemeriksaan `find . -maxdepth 4 -not -path './node_modules/*' -not -path './.git/*' -type f -mmin -5`:
- **`./vite.config.ts`** (satu-satunya file aplikasi yang diubah)
- **`/audit/16-IMPLEMENTASI-WAVE-1A-R1.md`** (laporan ini)

Tidak ada perubahan pada `public/sw.js`, `src/utils/offlineSync.ts`, `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`, `package.json`, `bun.lock`, maupun file aplikasi dan dokumen audit lainnya.

---

## 5. Perubahan Konfigurasi Chunk (`vite.config.ts`)

**Terbukti dari kode:** Mengganti `build.rollupOptions.output.manualChunks` dengan `build.rolldownOptions.output.codeSplitting.groups`:

| Group `name` | `test` | `priority` | Tujuan |
|---|---|---|---|
| `vite-preload` | `/vite\/preload-helper/` | `100` | Mengisolasi virtual module `\x00vite/preload-helper.js` ke chunk kecil tersendiri agar tidak masuk `vendor-pdf` |
| `vendor-excel` | `/node_modules[\\/].*exceljs/` | `20` | Mempertahankan ExcelJS tetap terpisah dan lazy |
| `vendor-pdf` | `/node_modules[\\/].*jspdf/` | `20` | Mempertahankan jsPDF & plugin terkait tetap terpisah dan lazy |
| `vendor-icons` | `/node_modules[\\/].*lucide-react/` | `20` | Mempertahankan ikon UI di chunk core |
| `vendor-react` | `/node_modules[\\/].*(?:react\|react-dom)/` | `10` | Mempertahankan runtime React di chunk core |

`build.target: ['es2018', 'chrome69']` dan `build.modulePreload: false` tetap dipertahankan tanpa perubahan.

---

## 6. Perubahan Validasi Pasca-Build (`precacheCoreShellPlugin`)

**Terbukti dari kode:** Plugin `precacheCoreShellPlugin` diperkuat dengan validasi ketat di `generateBundle()` dan `closeBundle()`:

1. Memastikan minimal satu entry chunk (`item.isEntry`) ditemukan di objek `bundle`; jika tidak, memanggil `this.error(...)`.
2. Menelusuri seluruh **transitive static imports** (`item.imports`) secara rekursif dengan `visited` set untuk menangani siklus dependensi tanpa infinite loop. **Tidak** menelusuri `dynamicImports`.
3. Mengabaikan URL eksternal (`http://`, `https://`, `//`).
4. Memeriksa setiap static dependency lokal dan setiap CSS pada `item.viteMetadata?.importedCss`:
   - Jika tidak ditemukan di `bundle`, mencatat pelanggaran.
   - Jika cocok dengan `EXCLUDED_PRECACHE_PATTERNS` (`vendor-excel`, `vendor-pdf`, `html2canvas`, `index.es`, `purify.es`) atau pola Google Apps Script (`/\.gs([^a-z0-9]|$)/i`), mencatat pelanggaran beserta alasan spesifik.
5. Jika terdapat pelanggaran apa pun (termasuk bila `vendor-pdf` menjadi static dependency langsung maupun transitif dari entry chunk), **menggagalkan build** melalui `this.error(...)` dengan pesan rinci memuat:
   - Entry chunk yang diperiksa
   - Nama file dependency yang bermasalah
   - Rantai impor (`importerChain.join(' -> ')`)
   - Alasan dependency tidak tercakup dalam precache
6. Pada `closeBundle()`:
   - Menggagalkan build jika `sw.js` atau placeholder `/*__PRECACHE_CORE__*/[]` tidak ditemukan.
   - Memverifikasi ulang setiap static dependency lokal wajib **ada di disk** (`outDir`) dan **tercantum di `CORE_SHELL_ASSETS`**. Jika ada yang hilang, build digagalkan.

---

## 7. Graf Static Import Sebelum Perbaikan

**Terbukti dari hasil build sebelum Wave 1A-R1 (Audit #15):**

```text
assets/index-DSVB9JS2.js
 ├── assets/rolldown-runtime-C_36Fl_j.js
 ├── assets/vendor-react-DTnkcItd.js  (↔ vendor-icons-DnXuNEHW.js)
 ├── assets/vendor-icons-DnXuNEHW.js
 └── assets/vendor-pdf-NXkVsNRo.js    [431.606 B — HILANG DARI CORE_SHELL_ASSETS!]
```

---

## 8. Graf Static Import Sesudah Perbaikan

**Terbukti dari hasil build aktual (`/tmp/ams-w1a-r1-dist`, penelusuran independen):**

```text
index-kP_ju_Q-.js
 ├── rolldown-runtime-C_36Fl_j.js  -> []
 ├── vendor-react-DTnkcItd.js      -> [rolldown-runtime-C_36Fl_j.js, vendor-icons-DnXuNEHW.js]
 ├── vendor-icons-DnXuNEHW.js      -> [rolldown-runtime-C_36Fl_j.js]
 └── vite-preload-BIL1PvWf.js      -> []
```

- `MISSING_STATIC_JS_FROM_CORE_SHELL`: `[]`
- Siklus `vendor-react` ↔ `vendor-icons` tertangani aman tanpa infinite loop.
- `vendor-pdf` **tidak ada lagi** pada graf static import entrypoint.

---

## 9. Bukti `vendor-pdf` dan `vendor-excel` Tetap Lazy-Loaded

**Terbukti dari hasil build aktual (`/tmp/ams-w1a-r1-dist`):**

| Item | Nilai Aktual |
|---|---|
| `vite-preload-BIL1PvWf.js` | `1.886 B` (`1,84 KB`) — masuk `CORE_SHELL_ASSETS` |
| `vendor-pdf-CRRVqzqe.js` | `429.785 B` — `VENDOR_PDF_IN_CORE_SHELL: false`, `VENDOR_PDF_HAS_PRELOAD_HELPER: false` |
| Static importer `vendor-pdf` | Hanya `index.es-co1dKVMe.js` (lazy) dan `pdfGenerator-DSKURzd2.js` (lazy) |
| Cara `LaporanView` memuat `pdfGenerator` | Dynamic import: `` await import(`./pdfGenerator-DSKURzd2.js`) `` |
| `vendor-excel-DCjFH7Xz.js` | `927.547 B` — `VENDOR_EXCEL_IN_CORE_SHELL: false` |
| Static importer `vendor-excel` | Hanya `sheetGenerator-fkpy6B_-.js` (lazy) |

---

## 10. Bukti Seluruh Static Dependency Tercakup Precache

**Terbukti dari inspeksi `/tmp/ams-w1a-r1-dist/sw.js`:**
- `PAGE_CACHE`: `'air-pages-v5'`
- `ASSET_CACHE`: `'air-assets-v5'`
- `CORE_SHELL_ASSETS` (**6 file**, seluruhnya `exists=true` dan cocok dengan regex hashed asset SW):

| File | Ada di Disk | Ukuran |
|---|---|---|
| `/assets/index-DFMmIV6I.css` | `true` | 112.388 B |
| `/assets/index-kP_ju_Q-.js` | `true` | 216.571 B |
| `/assets/rolldown-runtime-C_36Fl_j.js` | `true` | 980 B |
| `/assets/vendor-icons-DnXuNEHW.js` | `true` | 37.855 B |
| `/assets/vendor-react-DTnkcItd.js` | `true` | 404.378 B |
| `/assets/vite-preload-BIL1PvWf.js` | `true` | 1.886 B |
| **TOTAL** | **6/6** | **774.058 B (755,92 KB)** |

- `INDEX_HTML_CSS`: `["/assets/index-DFMmIV6I.css"]` — `ALL_IN_CORE: true`.
- `ALL_CORE_MATCH_SW_HASH_RE`: `true`.
- Seluruh total precache shell hanya bertambah **`1.888 B`** dibanding sebelum Wave 1A-R1 (bukan menambah `429 KB` chunk PDF).

---

## 11. Hasil `bun run lint`, `bun run test`, dan Build

- **`bun run lint` (`tsc --noEmit`):** **LULUS** (exit code 0, 0 error).
- **`bun run test` (Vitest `v5.1.2`):** **LULUS** — `1 passed (1)`, **`130 passed (130)`**, durasi `2.21s`.
- **`bun run build -- --outDir /tmp/ams-w1a-r1-dist`:** **LULUS** (`vite v8.4.5`, `1910 modules transformed`, `1.55s`). Direktori `/tmp/ams-w1a-r1-dist` telah dihapus setelah inspeksi.

*(Catatan: peringatan ukuran chunk Vite `> 500 kB` berasal dari chunk lazy `vendor-excel-DCjFH7Xz.js` sebesar 927,54 kB yang tidak masuk core shell.)*

---

## 12. Hasil Pengujian Negatif Validator

**Terbukti dari pengujian nyata & pengujian terisolasi (tanpa mengubah source permanen):**

1. **Uji negatif pada build produksi nyata (sebelum beralih dari `manualChunks` ke `codeSplitting.groups`):**
   Build **gagal dengan exit code 1**:
   ```text
   RolldownError: [precacheCoreShellPlugin] Build digagalkan: ditemukan 1 static dependency lokal entrypoint yang tidak tercakup CORE_SHELL_ASSETS:
   - Entry: assets/index-DSVB9JS2.js
     Dependency: /assets/vendor-pdf-NXkVsNRo.js
     Rantai impor: assets/index-DSVB9JS2.js -> assets/vendor-pdf-NXkVsNRo.js
     Alasan: cocok dengan EXCLUDED_PRECACHE_PATTERNS ("vendor-pdf")
   ```
2. **Uji negatif/positif terisolasi langsung terhadap `precacheCoreShellPlugin` dari `vite.config.ts`:**
   - `NEG_1_STATIC_VENDOR_PDF`: **PASS** (build gagal menyebut `index-AAA.js` dan `vendor-pdf-BBB.js`).
   - `NEG_2_TRANSITIVE_VENDOR_EXCEL`: **PASS** (build gagal menyebut rantai impor `shared-1.js -> assets/vendor-excel-2.js`).
   - `NEG_3_MISSING_CSS`: **PASS** (build gagal menyebut `missing-CSS.css`).
   - `NEG_4_GHOST_IMPORT`: **PASS** (build gagal menyebut `ghost-123.js`).
   - `POS_5_CYCLE_EXTERNAL_DYNAMIC_PDF`: **PASS** (siklus `a ↔ b` selesai tanpa infinite loop, URL eksternal & `dynamicImports` `vendor-pdf` diabaikan).

---

## 13. Pemeriksaan Regresi `NW-02` / `NW-03` / `NW-04` / `NW-08`

- **Terbukti dari batas file (`find`):** `public/sw.js`, `src/utils/offlineSync.ts`, `Api.gs`, dan `src/utils/__tests__/coreLogic.test.ts` **tidak diubah**.
- **Terbukti dari pengujian:** `130/130` Vitest tetap lulus (mencakup seluruh tes `NW-02`).
- **Terbukti dari hasil build:** `PAGE_CACHE = 'air-pages-v5'` dan `ASSET_CACHE = 'air-assets-v5'` tetap utuh (`NW-08`).

---

## 14. Keterbatasan Verifikasi

**Belum diuji pada browser / perangkat nyata:**
- Cold-start offline PWA penuh pada browser nyata setelah SW `v5` terpasang.
- Transisi live cache `air-assets-v4 → air-assets-v5` pada skenario dua tab.
- Eksekusi ekspor PDF/Excel lazy secara end-to-end di browser setelah pemisahan chunk `vite-preload`.
- Uji perangkat fisik **Android 9 Pie** dan **Android 14**.
- Uji `closeBundle()` skenario file hilang di disk belum disimulasikan terpisah (hanya terverifikasi statis di kode).

---

## 15. Kesimpulan dan Status Implementasi

Perbaikan **`NW-09`** selesai dengan perubahan terbatas hanya pada **`vite.config.ts`**:
- Virtual module `\x00vite/preload-helper.js` berhasil diisolasi ke `vite-preload-BIL1PvWf.js` (`1.886 B`).
- `vendor-pdf-CRRVqzqe.js` (`429.785 B`) dan `vendor-excel-DCjFH7Xz.js` (`927.547 B`) tetap **lazy-loaded** dan tidak masuk `CORE_SHELL_ASSETS`.
- Seluruh 6 dependensi statis wajib entrypoint (`755,92 KB`) terverifikasi tercakup dalam `CORE_SHELL_ASSETS`.
- Validator pasca-build terbukti menggagalkan build bila ada dependensi statis lokal yang tidak tercakup precache.

**AMS belum dinyatakan siap rilis** hanya berdasarkan keberhasilan build dan unit test.  
**STATUS AKHIR: MENUNGGU AUDIT INDEPENDEN STRICT READ-ONLY.** Tidak ada Wave 1B, Wave 1C, perbaikan `NW-10`–`NW-14`, commit, push, maupun deployment yang dilakukan.
