# 09 — AUDIT PERFORMA DAN STABILITAS (TAHAP 13)

- **Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Tahap Audit:** Tahap 13 — Audit Performa dan Stabilitas
- **Mode:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data, Google Sheets, GAS, Git, maupun deployment; tidak menjalankan `vite build` sehingga ukuran byte `dist/` aktual dicatat sebagai *belum dapat diverifikasi* hingga Tahap 15)
- **Status:** **SELESAI**
- **Ringkasan Temuan:** **8 temuan** (`0 Kritis`, `0 Tinggi`, `4 Sedang`, `3 Rendah`, `1 Informasi`)

---

## 1. Cakupan Pemeriksaan
- `vite.config.ts` (`1–38`) — strategi `manualChunks` & code splitting.
- `src/App.tsx` — lazy imports (`1–60`), prefetch idle (`3260–3307`), persistensi `localStorage` debounced (`3330–3435`), polling `getVersion` (`2646–2745`).
- `src/components/views/LaporanView.tsx` (`475–505`) dan `src/components/views/DashboardView.tsx` (`140–240`).
- Pemindaian statis global `src/` untuk impor library berat (`exceljs`, `jspdf`, `appsScriptCode`), `React.lazy`, `setInterval`, serta keseimbangan `addEventListener` vs `removeEventListener`.
- Korelasi silang performa backend GAS & penyimpanan media dari Tahap 3, 5, 7, 9, dan 11.

---

## 2. Daftar Temuan (Format 12 Kolom)

### `T13-01` — Polling `getVersion` Setiap 8 Detik Terhadap Kuota & Latensi Google Apps Script
1. **ID temuan:** `T13-01`
2. **Nama modul:** Polling API & Skalabilitas Backend
3. **Lokasi file:** `src/App.tsx`
4. **Nomor baris:** `2646–2647, 2659–2745`
5. **Nama fungsi:** `runVersionCheck`, `scheduleNext`
6. **Bukti kode:**
   ```ts
   const BASE_POLL_MS = 8_000;
   const MAX_BACKOFF_MS = 300_000;
   // ...
   const res = await fetch(activeUrl, {
     method: 'POST',
     headers: { 'Content-Type': 'text/plain;charset=utf-8' },
     body: JSON.stringify({ action: 'getVersion', token: activeToken })
   });
   ```
7. **Penjelasan masalah:** Setiap tab aktif yang terlihat memanggil `doPost({ action: 'getVersion' })` setiap **8 detik** (~**450 request/jam per perangkat**). Pada penggunaan 5–10 perangkat bersamaan, backend GAS menerima ~2.250–4.500 eksekusi/jam hanya untuk pengecekan versi. *(Sisi positif: backoff eksponensial hingga 5 menit sudah diterapkan saat error berturut-turut, dan polling dihentikan saat tab tersembunyi.)*
8. **Penyebab teknis:** Interval polling tetap rendah (`8_000` ms) tanpa adaptasi peran/aktivitas (mis. lebih lama saat idle).
9. **Dampak terhadap aplikasi:** Beban tinggi pada eksekusi konkuren & kuota harian GAS, konsumsi baterai/kuota seluler petugas, dan potensi perlambatan saat jam sibuk pencatatan/penagihan.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Pertimbangkan menaikkan `BASE_POLL_MS` ke 20–30 detik (dengan backoff lebih panjang saat tidak ada interaksi pengguna) dan tetap andalkan refresh eksplisit saat `online`/`visibilitychange` serta tombol Sinkronisasi.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(dampak kuota aktual: PERLU PENGUJIAN RUNTIME)*

---

### `T13-02` — Pertumbuhan `localStorage` & Kegagalan Simpan Cache Non-Meter yang Diam-Diam
1. **ID temuan:** `T13-02`
2. **Nama modul:** Penyimpanan Lokal & Skalabilitas Jangka Panjang
3. **Lokasi file:** `src/App.tsx` *(korelasi `T3-05`, `T3-12`, `T7-07`)*
4. **Nomor baris:** `3357–3435`
5. **Nama fungsi:** efek persistensi debounced (`STORAGE_KEY_USERS`, `SETTINGS`, `CUSTOMERS`, `METERS`, `TRANSACTIONS`, `REVISION_REQUESTS`, `PERIOD_REPORTS`, `CHECKPOINT`)
6. **Bukti kode:**
   ```ts
   // App.tsx:3377, 3404, 3412, 3424 (tanpa cek return boolean / toast error)
   safeSetLocalStorage(STORAGE_KEY_CUSTOMERS, JSON.stringify(customers));
   safeSetLocalStorage(STORAGE_KEY_TRANSACTIONS, JSON.stringify(transactions));
   safeSetLocalStorage(STORAGE_KEY_REVISION_REQUESTS, JSON.stringify(revisionRequests));
   safeSetLocalStorage(STORAGE_KEY_PERIOD_REPORTS, JSON.stringify(periodReports));
   ```
7. **Penjelasan masalah:** Saat data pelanggan, transaksi historis, dan snapshot `periodReports` membesar dalam 1–2 tahun, serialisasi `JSON.stringify` berulang di main thread dapat menimbulkan jank pada HP Android 9 dan mendekati batas ~5 MB `localStorage`. Hanya `STORAGE_KEY_METERS` (`:3385–3395`) yang memberi peringatan bila `safeSetLocalStorage` gagal; kegagalan pada key `customers`, `transactions`, `revisionRequests`, dan `periodReports` tidak diberitahukan. Di sisi server, cache `getAllData` berhenti aktif pada ≥ 95 KB (`T3-05`) dan sheet transaksi/log tidak dipangkas saat rollover (`T7-07`).
8. **Penyebab teknis:** Persistensi cache data operasional diletakkan di `localStorage` sinkron, bukan IndexedDB, dan nilai balik boolean `safeSetLocalStorage` diabaikan pada 4 key besar.
9. **Dampak terhadap aplikasi:** Degradasi kecepatan pemuatan dashboard/login serta risiko cache offline tidak terbarui tanpa pemberitahuan saat kuota `localStorage` penuh.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Periksa nilai balik `safeSetLocalStorage` untuk menampilkan peringatan kuota pada semua key penting; pertimbangkan memindahkan `periodReports` dan `transactions` (cache besar) ke IndexedDB pada rilis mendatang.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T13-03` — Komputasi Berulang Tanpa Memoisasi di Render Path (`LaporanView` & `DashboardView`)
1. **ID temuan:** `T13-03`
2. **Nama modul:** Performa Rendering React
3. **Lokasi file:** `src/components/views/LaporanView.tsx` & `src/components/views/DashboardView.tsx`
4. **Nomor baris:** `LaporanView.tsx:484–489`; `DashboardView.tsx:169–186`
5. **Nama fungsi:** render opsi periode (`LaporanView`), kalkulasi KPI & `overdueCustomers` (`DashboardView`)
6. **Bukti kode:**
   ```ts
   // LaporanView.tsx:484–489 (dijalankan ulang di tiap render!)
   {periodOptions.map(opt => {
     const cleanOptPeriode = formatPeriode(opt.periode) || opt.periode;
     const optKas = filterTransactionsByPeriod(opt.transactions, cleanOptPeriode)
       .filter(t => !t.isCancelled && !isRevisionLogMethod(t.metode))
       .reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);
   // DashboardView.tsx:184–186 (copy + sort tanpa useMemo)
   const overdueCustomers = [...customersWithSyncedDebt]
     .filter(c => c.tunggakan > 0)
     .sort((a, b) => b.tunggakan - a.tunggakan);
   ```
7. **Penjelasan masalah:** Di `LaporanView`, `filterTransactionsByPeriod` dipanggil ulang untuk **seluruh** periode arsip pada setiap re-render (mis. setiap ketikan di kotak pencarian). Di `DashboardView`, `overdueCustomers` menyalin & mengurutkan array di luar `useMemo`, disertai beberapa pass `.filter()`/`.reduce()` terpisah atas `meterRecords` dan `customersWithSyncedDebt`.
8. **Penyebab teknis:** Kalkulasi turunan belum sepenuhnya dibungkus `useMemo`.
9. **Dampak terhadap aplikasi:** Hampir tak terasa untuk < 200 pelanggan, namun mulai memengaruhi responsivitas input pencarian di perangkat Android kelas bawah ketika pelanggan dan jumlah bulan arsip mencapai ribuan baris transaksi.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Pre-compute `optKas` per periode di dalam `useMemo` di `LaporanView`, dan bungkus `overdueCustomers` serta agregat KPI `DashboardView` dalam `useMemo` satu pass.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T13-04` — Latensi Double-Probe Foto Drive (`T11-03`) & Tekanan Heap `photoCache` (`T11-06`)
1. **ID temuan:** `T13-04`
2. **Nama modul:** Performa Jaringan & Memori Media
3. **Lokasi file:** `src/hooks/useResolvedMeterPhoto.ts` & `src/utils/photoLoader.ts`
4. **Nomor baris:** `useResolvedMeterPhoto.ts:152–164, 189–205`; `photoLoader.ts:7, 19, 179–183`
5. **Nama fungsi:** `useResolvedMeterPhoto`, `fetchPrivateMeterPhoto`
6. **Bukti kode:** Rujuk bukti lengkap pada `T11-03` dan `T11-06` (`MAX_CACHE_ENTRIES = 60` × hingga ~546 KB base64; 2 probe `<img>` gagal sebelum `getPhoto` GAS).
7. **Penjelasan masalah:** Setiap foto Drive baru (`PRIVATE`) yang dibuka tanpa cache memicu 2 request HTTP gagal sebelum fallback terautentikasi `getPhoto`, memperpanjang waktu tampil di koneksi seluler. Cache memori 60 foto berpotensi menahan ~32 MB+ string base64 (eviksi FIFO), meningkatkan tekanan RAM di perangkat Android 9 (RAM 2–3 GB).
8. **Penyebab teknis:** Strategi resolusi foto lama dan cache tanpa batas byte/LRU.
9. **Dampak terhadap aplikasi:** Pemuatan foto terasa lambat di lapangan dan berisiko mempercepat pembersihan tab oleh OS Android pada perangkat memori rendah.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Prioritaskan `getPhoto` langsung untuk URL Drive ketika terautentikasi, dan batasi `photoCache` berdasarkan byte/entri lebih kecil dengan eviksi LRU.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(waktu muat & jejak memori aktual: PERLU PENGUJIAN RUNTIME)*

---

### `T13-05` — Bottleneck Backend Saat Data Membesar (`LockService`, `SUMPRODUCT`, Pemindaian Penuh)
1. **ID temuan:** `T13-05`
2. **Nama modul:** Skalabilitas Google Apps Script & Sheets
3. **Lokasi file:** `Api.gs`, `Setup.gs`, `Code.gs` *(rujukan silang `T3-05`, `T3-07`, `T3-12`, `T5-03`, `T7-07`)*
4. **Nomor baris:** Lihat rincian temuan terkait di `03-AUDIT-BACKEND.md` & `04-INTEGRITAS-GOOGLE-SHEETS.md`
5. **Nama fungsi:** `onEdit`, `ambilSemuaData`, `ambilAuditLogsApi_`, `ambilFotoMeterApi_`, formula `DASHBOARD`
6. **Bukti kode:** Ringkasan hasil audit backend:
   - `onEdit` merebut `ScriptLock` global saat sel diedit manual (`T3-07`).
   - `SUMPRODUCT` di `DASHBOARD` memindai rentang penuh (`T5-03`).
   - `ambilAuditLogsApi_` memindai penuh `AUDIT_LOG` & `ambilFotoMeterApi_` (admin) memindai semua sheet `ARSIP METER *` saat cache miss (`T3-12`).
   - `ambilSemuaData` membaca penuh `RIWAYAT PEMBAYARAN` sebelum memfilter 3 bulan (`T7-07`).
7. **Penjelasan masalah:** Meski efisien untuk skala RT/desa kecil–menengah (puluhan–ratusan pelanggan), beberapa jalur baca/hitung belum dibatasi jendela baris sehingga latensi meningkat linear terhadap total riwayat.
8. **Penyebab teknis:** Keterbatasan mesin query Google Sheets yang selalu membaca rentang sheet.
9. **Dampak terhadap aplikasi:** Peningkatan waktu tunggu backend (mendekati risiko timeout) setelah bertahun-tahun pemakaian tanpa arsip/pemangkasan.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Batasi pembacaan akhir sheet transaksi/audit pada rentang terbaru bila jumlah baris sudah besar, ganti `SUMPRODUCT` rentang terbuka dengan rentang terukur, dan terapkan kebijakan arsip tahunan spreadsheet.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T13-06` — Prefetch Otomatis Semua View Lazy Tanpa Cek `saveData` / Koneksi Lambat
1. **ID temuan:** `T13-06`
2. **Nama modul:** Strategi Pemuatan Chunk (`App.tsx`)
3. **Lokasi file:** `src/App.tsx`
4. **Nomor baris:** `3261–3307`
5. **Nama fungsi:** `prefetchViews`
6. **Bukti kode:**
   ```ts
   if (!isAuthenticated || !authenticatedRole) return;
   if (typeof navigator !== 'undefined' && !navigator.onLine) return;
   // ... loaders.forEach(load => { void load().catch(() => {}); });
   ```
7. **Penjelasan masalah:** Setelah login, aplikasi langsung mengunduh seluruh chunk view yang sesuai peran di waktu idle (2 detik / `requestIdleCallback`). Ini sangat membantu kesiapan offline, *tetapi* belum menghormati preferensi penghemat data (`navigator.connection?.saveData`) atau koneksi sangat lambat (`2g`/`slow-2g`).
8. **Penyebab teknis:** Hanya memeriksa `navigator.onLine` sebelum prefetch.
9. **Dampak terhadap aplikasi:** Konsumsi kuota seluler awal sedikit lebih besar untuk pengguna yang hanya membuka 1–2 halaman.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Hormati `saveData` bila tersedia pada Network Information API (dengan tetap aman bila API tak didukung di browser lawas).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T13-07` — Verifikasi Timer & Event Listener (Keseimbangan 1:1, Minor `setTimeout` Tanpa Cleanup)
1. **ID temuan:** `T13-07`
2. **Nama modul:** Kebersihan Memori, Listener & Timer
3. **Lokasi file:** Seluruh `src/` *(rujukan silang `T9-09`)*
4. **Nomor baris:** `SettingView.tsx:204–205` (satu-satunya `setInterval`); `SyncModal:127`, `AppsScriptHubView:139`, `DashboardView:228`, `LaporanView:318–320`, `SettingView:258, 339, 389, 405`, `InputMeterView:1128, 1133`
5. **Nama fungsi:** `addEventListener` / `removeEventListener`, `setInterval`, `setTimeout`
6. **Bukti kode:**
   - Hasil grep jumlah `addEventListener(` vs `removeEventListener(` per file di `src/`:
     - `ConfirmModal.tsx`: 1 / 1
     - `ReceiptModal.tsx`: 3 / 3
     - `PembayaranView.tsx`: 3 / 3
     - `AuditLogView.tsx`: 2 / 2
     - `ThemeSwitcher.tsx`: 2 / 2
     - `useResolvedMeterPhoto.ts`: 1 / 1
     - `usePwaInstall.ts`: 3 / 3
     - `useModalDialog.ts`: 1 / 1
     - `ThemeContext.tsx`: 1 / 1
     - `App.tsx`: 10 / 10
   - Satu-satunya `setInterval` (`SettingView.tsx:204`) dibersihkan dengan `window.clearInterval(intervalId)` (`:205`).
7. **Penjelasan masalah:** Tidak ditemukan kebocoran event listener atau `setInterval`. Sisa isu minor hanyalah beberapa `setTimeout` pendek (2,5–4,5 detik) untuk pesan feedback UI yang belum dibersihkan saat unmount (`T9-09`).
8. **Penyebab teknis:** Timer feedback UI dipasang langsung di event handler tanpa ref cleanup.
9. **Dampak terhadap aplikasi:** Sangat rendah — tidak berpotensi memicu kebocoran memori signifikan.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Gunakan hook `useTransientState` atau ref timer yang dibersihkan saat unmount.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T13-08` — Kontrol Positif Arsitektur Performa & Catatan Pengukuran Bundle Aktual
1. **ID temuan:** `T13-08`
2. **Nama modul:** Code Splitting, Bundling & Efisiensi Awal
3. **Lokasi file:** `vite.config.ts`, `src/App.tsx`, `src/utils/sheetGenerator.ts`, `src/utils/pdfGenerator.ts`, `src/utils/appsScriptCode.ts`
4. **Nomor baris:** `vite.config.ts:17–28`; `App.tsx:13–26, 3357–3435, 5811`
5. **Nama fungsi:** `manualChunks`, `React.lazy`, dynamic `import()`
6. **Bukti kode:**
   - `manualChunks` memisahkan `vendor-excel`, `vendor-pdf`, `vendor-icons`, dan `vendor-react`.
   - Seluruh **9 views** dan **5 modal besar** di `App.tsx:13–26` menggunakan `React.lazy` + `Suspense`.
   - Library berat (`exceljs`, `jspdf`, `jspdf-autotable`) dan 4 file `*.gs?raw` diimpor dinamis (`import()`) hanya saat fitur terkait dibuka/diekspor.
   - Persistensi `localStorage` di `App.tsx:3357–3435` di-debounce 250ms.
   - **Belum dapat diverifikasi di tahap ini:** ukuran byte aktual output `dist/` (JS/CSS/gzip), waktu login/dashboard aktual, serta profil memori & frame-rate perangkat Android 9/14 *(akan diverifikasi build pada Tahap 15 dan uji perangkat nyata)*.
7. **Penjelasan masalah:** Tidak ada masalah — mendokumentasikan kontrol performa positif dan batasan pengukuran statis.
8. **Penyebab teknis:** Penerapan code splitting dan lazy loading yang baik.
9. **Dampak terhadap aplikasi:** Beban muat awal (login & dashboard) tetap ramping karena library PDF/Excel/skrip GAS tidak masuk bundle utama.
10. **Tingkat risiko:** **INFORMASI**
11. **Rekomendasi perbaikan:** Lakukan pengukuran ukuran bundle aktual (`vite build`) dan uji kecepatan login/dashboard di Tahap 15–16 serta perangkat Android target.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(metrik ukuran bundle & waktu muat aktual: BELUM DAPAT DIVERIFIKASI)*
