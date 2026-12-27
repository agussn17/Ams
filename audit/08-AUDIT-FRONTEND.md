# 08 — AUDIT FRONTEND REACT & TYPESCRIPT (TAHAP 9)

- **Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Tahap Audit:** Tahap 9 — Audit Frontend React & TypeScript
- **Mode:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data, Google Sheets, GAS, Git, maupun deployment)
- **Status:** **SELESAI**
- **Ringkasan Temuan:** **12 temuan** (`0 Kritis`, `1 Tinggi`, `5 Sedang`, `5 Rendah`, `1 Informasi`)

---

## 1. Cakupan File yang Diperiksa

### 1.1 Diperiksa Penuh (100% isi file)
- **Styling, Konstanta, Context & Hooks:** `src/index.css` (278 baris), `src/context/ThemeContext.tsx` (100 baris), `src/constants/initialData.ts` (58 baris), `src/hooks/useModalDialog.ts` (75 baris), `src/hooks/usePwaInstall.ts` (117 baris), `src/hooks/useResolvedMeterPhoto.ts` (214 baris).
- **Komponen Inti:** `src/components/ErrorBoundary.tsx` (120 baris), `src/components/Header.tsx` (134 baris), `src/components/Navigation.tsx` (200 baris), `src/components/ThemeSwitcher.tsx` (80 baris).
- **Modal Tersisa:** `src/components/modals/ConfirmModal.tsx` (154 baris), `src/components/modals/ReceiptModal.tsx` (223 baris), `src/components/modals/ReportPrintModal.tsx` (306 baris), `src/components/modals/SyncModal.tsx` (829 baris), `src/components/modals/ToastNotification.tsx` (61 baris), `src/components/modals/UserGuideModal.tsx` (279 baris).
- **Utilitas PDF:** `src/utils/pdfGenerator.ts` (295 baris).
- **Views (9 file penuh):** `src/components/views/AppsScriptHubView.tsx` (340 baris), `src/components/views/AuditLogView.tsx` (664 baris), `src/components/views/DashboardView.tsx` (1.036 baris), `src/components/views/DataPelangganView.tsx` (974 baris), `src/components/views/InputMeterView.tsx` (1.213 baris), `src/components/views/LaporanView.tsx` (965 baris), `src/components/views/PembayaranView.tsx` (859 baris), `src/components/views/RiwayatPembayaranView.tsx` (698 baris), `src/components/views/SettingView.tsx` (1.973 baris).

### 1.2 Diperiksa Parsial / Pemindaian Statis
- **`src/App.tsx` (6.294 baris):** Diperiksa irisan spesifik yang terkait interaksi frontend Tahap 9: `handleApplySyncedData` (`2005–2049`), `handleDeleteCustomer` (`4035–4085`), `handleReviseMeter` (`4759–4820`), serta pemindaian simbol `isSameActiveAsyncSession`, `handleSaveMeter`, `handleProcessPayment`, `setInterval(`, dan prop wiring baris `6252–6269`. *(Bagian auth/multi-tab sudah diperiksa di Tahap 2; `handleReconcileCash` di Tahap 8; sisa logika offline/sync di `App.tsx` akan diperiksa di Tahap 10–11.)*
- **Pemindaian statis global `src/`:** Pencarian sink XSS (`dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, `new Function`), popup native (`window.open(`, `window.alert(`, `window.confirm(`, `window.prompt(`), supresi TypeScript (`@ts-ignore`, `@ts-expect-error`), dan kelas Tailwind non-standar (`bg-slate-850`, `bg-slate-750`, `py-0.2`).

---

## 2. Daftar Temuan (Format 12 Kolom)

### `T9-01` — Tidak Ada Timeout/`AbortController` pada Pull/Push `SyncModal` & `handleApplySyncedData` Tanpa Guard Sesi
1. **ID temuan:** `T9-01`
2. **Nama modul:** Sinkronisasi Manual & State Global Frontend (`SyncModal` / `App`)
3. **Lokasi file:** `src/components/modals/SyncModal.tsx` & `src/App.tsx`
4. **Nomor baris:** `SyncModal.tsx:95, 189–204, 228–242, 395–402`; `App.tsx:2005–2049, 6269`
5. **Nama fungsi:** `handlePullFromSheets`, `handlePushToSheets`, `handleApplySyncedData`
6. **Bukti kode:**
   ```ts
   // SyncModal.tsx:189–198 (tanpa AbortController / signal)
   const response = await fetch(targetUrl, {
     method: 'POST',
     headers: { 'Content-Type': 'text/plain;charset=utf-8' },
     body: JSON.stringify({ action: 'getAllData', token: authToken })
   });
   // SyncModal.tsx:228–234
   onApplySyncedData({
     customers: pulledCustomers !== undefined ? pulledCustomers : customers, ...
   });
   // App.tsx:2034–2037 (tanpa isSameActiveAsyncSession)
   pendingBalanceDraftRef.current = null;
   setPendingLocalRestore(false);
   setCustomers(reconciled.customers);
   setMeterRecords(reconciled.meterRecords);
   ```
7. **Penjelasan masalah:** Baik Pull (`getAllData`) maupun Push di `SyncModal` memanggil `fetch()` tanpa `AbortController`/timeout. Selama permintaan menggantung, `isLoading` tetap `true` dan `useModalDialog(isOpen, onClose, isLoading)` (`SyncModal.tsx:95`) memblokir penutupan modal (termasuk tombol `Escape`). Selain itu, setelah `await fetch`, `handlePullFromSheets` langsung memanggil `onApplySyncedData` tanpa memeriksa apakah komponen masih ter-mount atau sesi masih sama, dan `handleApplySyncedData` di `App.tsx` menimpa seluruh state serta menghapus `pendingBalanceDraftRef.current = null` tanpa guard `isSameActiveAsyncSession`.
8. **Penyebab teknis:** Tidak ada wrapper timeout/cancellation bersama untuk request `SyncModal`, serta `handleApplySyncedData` tidak memverifikasi epoch sesi sebagaimana mekanisme sinkronisasi otomatis lain di `App.tsx`.
9. **Dampak terhadap aplikasi:** Pada jaringan seluler lambat atau GAS cold start/timeout, modal sinkronisasi dapat terkunci permanen sehingga pengguna terpaksa me-refresh halaman. Jika respons lambat datang setelah perubahan sesi/state lokal, draf lokal yang belum selesai berpotensi tertimpa tanpa peringatan.
10. **Tingkat risiko:** **TINGGI**
11. **Rekomendasi perbaikan:** Tambahkan `AbortController` dengan batas waktu eksplisit (mis. 30–60 detik) serta abort saat modal unmount; sediakan tombol batal saat timeout/lambat; cek `isSameActiveAsyncSession` dan ref mount sebelum `onApplySyncedData`/`onUpdateSyncConfig` dijalankan.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-02` — `handleSaveUrl` di `SyncModal` Tidak Memvalidasi URL GAS & Langsung Menandai `'connected'`
1. **ID temuan:** `T9-02`
2. **Nama modul:** Konfigurasi Koneksi Backend (`SyncModal`)
3. **Lokasi file:** `src/components/modals/SyncModal.tsx`
4. **Nomor baris:** `134–146` *(bandingkan dengan `SettingView.tsx:262–277`)*
5. **Nama fungsi:** `handleSaveUrl`
6. **Bukti kode:**
   ```ts
   const handleSaveUrl = () => {
     const trimmed = urlInput.trim();
     onUpdateSyncConfig({
       ...syncConfig,
       webAppUrl: trimmed,
       status: trimmed ? 'connected' : 'disconnected'
     });
     setSyncStatus({ type: 'success', title: 'URL Berhasil Disimpan', ... });
   };
   ```
7. **Penjelasan masalah:** Berbeda dari `SettingView.tsx:265` yang memanggil `isValidGasWebAppUrl(cleanedUrl)`, `handleSaveUrl` di `SyncModal` menerima string URL apa saja (termasuk bukan HTTPS atau bukan `script.google.com/.../exec`), menyimpannya, lalu langsung menetapkan `status: 'connected'` tanpa ping/verifikasi.
8. **Penyebab teknis:** Validasi `isValidGasWebAppUrl` hanya diterapkan di `handlePullFromSheets` (`SyncModal.tsx:159`) dan `SettingView.tsx:265`, tetapi terlewat di `handleSaveUrl`.
9. **Dampak terhadap aplikasi:** Salah ketik atau URL tidak valid tersimpan ke konfigurasi dengan indikator seolah-olah terhubung, meningkatkan risiko kebingungan operasional atau kesalahan arah koneksi (termasuk risiko salah konfigurasi antara staging dan produksi).
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Terapkan `isValidGasWebAppUrl(trimmed)` di `handleSaveUrl`, tampilkan pesan error yang jelas jika tidak valid, dan ubah status koneksi menjadi belum terverifikasi (`idle`/terpisah dari hasil tes koneksi nyata) hingga Pull/ping berhasil.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-03` — Dynamic `import()` Ekspor/Skrip & `promptInstall` Tanpa `try/catch` (Unhandled Promise Rejection)
1. **ID temuan:** `T9-03`
2. **Nama modul:** Laporan, Cetak PDF, Salin Skrip & Prompt Install PWA
3. **Lokasi file:** `src/components/views/LaporanView.tsx`, `src/components/modals/ReportPrintModal.tsx`, `src/components/modals/SyncModal.tsx`, `src/hooks/usePwaInstall.ts`
4. **Nomor baris:** `LaporanView.tsx:230–294`; `ReportPrintModal.tsx:49–52`; `SyncModal.tsx:108–132`; `usePwaInstall.ts:96–97`
5. **Nama fungsi:** `handleExportExcel`, `handleExportAllExcel`, `handleDownloadPDF`, `handleCopyScript`, `promptInstall`
6. **Bukti kode:**
   ```ts
   // LaporanView.tsx:230–245
   const handleExportExcel = async () => {
     if (!isAdmin) return;
     const { exportLaporanPeriodToExcel } = await import('../../utils/sheetGenerator');
     await exportLaporanPeriodToExcel(...);
     onShowToast?.(..., 'success', 'Export Excel Sukses');
   };
   // ReportPrintModal.tsx:49–52
   const handleDownloadPDF = async () => {
     const { exportLaporanToPDF } = await import('../../utils/pdfGenerator');
     exportLaporanToPDF(...);
   };
   // usePwaInstall.ts:96–97
   await promptEvent.prompt();
   const { outcome } = await promptEvent.userChoice;
   ```
7. **Penjelasan masalah:** Keempat jalur asinkron tersebut tidak membungkus `await` dengan `try/catch`. Di `SyncModal.tsx:108–132`, blok `try ... finally` tidak memiliki `catch`, dan apabila `copyTextToClipboard(code)` mengembalikan `false`, tidak ada umpan balik kegagalan kepada pengguna.
8. **Penyebab teknis:** Asumsi optimis bahwa dynamic chunk JS selalu tersedia di cache dan API ekspor/clipboard/PWA prompt tidak pernah melempar exception.
9. **Dampak terhadap aplikasi:** Saat offline (chunk belum ter-cache), koneksi terputus saat mengunduh chunk, atau error library PDF/XLSX terjadi, tombol tampak tidak merespons tanpa notifikasi error dan memicu *unhandled promise rejection* di console.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Bungkus seluruh dynamic `import()`, ekspor file, dan `promptEvent.prompt()` dalam `try/catch` dengan toast/status error ramah pengguna, serta tampilkan peringatan jika `copyTextToClipboard` gagal.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-04` — Inkonstensi Aksi Transaksi: `PENYESUAIAN` Dapat Direvisi, Saldo Periode Aktif Dipakai untuk Riwayat, & Transaksi Batal Masih Bisa Dicetak/WA
1. **ID temuan:** `T9-04`
2. **Nama modul:** Riwayat Pembayaran & Pembayaran
3. **Lokasi file:** `src/components/views/RiwayatPembayaranView.tsx`, `src/components/views/PembayaranView.tsx`
4. **Nomor baris:** `RiwayatPembayaranView.tsx:519–527, 675–682`; `PembayaranView.tsx:264–288, 807–822`
5. **Nama fungsi:** render tabel aksi riwayat, `PaymentRevisionModal` prop `customerBalance`, `handleSendWA`
6. **Bukti kode:**
   ```tsx
   // RiwayatPembayaranView.tsx:519–527
   {isAdmin && !isCancelled && (
     <button onClick={() => handleOpenRevision(t)} ...>
       <Edit3 className="w-3.5 h-3.5" />
     </button>
   )}
   // RiwayatPembayaranView.tsx:675–682
   customerBalance={(() => {
     if (!selectedTx) return undefined;
     const m = meterRecords.find(item => item.id === selectedTx.idPelanggan);
     if (m !== undefined) return Math.max(0, Number(m.sisaTagihan) || 0);
     ...
   })()}
   // PembayaranView.tsx:807–822 (tanpa disabled={isVoid})
   <button type="button" onClick={() => onPrintReceipt(tx)} ...>
   <button type="button" onClick={() => handleSendWA(tx)} ...>
   ```
7. **Penjelasan masalah:**
   - Di `RiwayatPembayaranView`, tombol Revisi tetap tampil pada baris `PENYESUAIAN` (rekonsiliasi kas) selama `!isCancelled`, padahal `PaymentRevisionModal` membatasi metode hanya `Tunai`/`Transfer` dan nominal `> 0` (tidak cocok untuk penyesuaian negatif).
   - Prop `customerBalance` dihitung dari `meterRecords`/`customers` periode **aktif** bahkan ketika Admin membuka transaksi dari periode lampau/tertutup.
   - Di tabel riwayat `PembayaranView`, tombol Cetak dan WA tidak dinonaktifkan saat transaksi batal, dan `handleSendWA` tidak memiliki guard `!tx.isCancelled` (berbeda dari `RiwayatPembayaranView.tsx:191–196`).
8. **Penyebab teknis:** Kondisi tampilan tombol belum memeriksa tipe metode `PENYESUAIAN` maupun `isVoid` secara seragam di kedua tampilan transaksi.
9. **Dampak terhadap aplikasi:** Risiko kebingungan Admin saat mencoba merevisi entri rekonsiliasi kas atau salah membaca sisa tagihan pada revisi transaksi historis, serta potensi pengiriman kwitansi WhatsApp/struk untuk transaksi yang sudah dibatalkan melalui halaman Pembayaran.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Sembunyikan/nonaktifkan tombol Revisi untuk baris `PENYESUAIAN` di `RiwayatPembayaranView`, hitung `customerBalance` hanya untuk transaksi periode aktif (`undefined` untuk arsip), serta nonaktifkan tombol Cetak/WA dan tambahkan guard `isCancelled` pada `handleSendWA` di `PembayaranView`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-05` — Toast Sukses Palsu & Penutupan Modal Sebelum Mutasi Selesai
1. **ID temuan:** `T9-05`
2. **Nama modul:** Data Pelanggan, Pengaturan & Riwayat Pembayaran
3. **Lokasi file:** `src/components/views/DataPelangganView.tsx`, `src/components/views/SettingView.tsx`, `src/components/views/RiwayatPembayaranView.tsx`, `src/App.tsx`
4. **Nomor baris:** `DataPelangganView.tsx:243–245`; `App.tsx:4035–4051`; `SettingView.tsx:245–259`; `RiwayatPembayaranView.tsx:181–187`
5. **Nama fungsi:** `handleDelete`, `handleDeleteCustomer`, `handleSave` (`SettingView`), pembatalan cepat (`RiwayatPembayaranView`)
6. **Bukti kode:**
   ```ts
   // DataPelangganView.tsx:243–245
   () => {
     onDeleteCustomer(id);
     if (onShowToast) onShowToast(`Data pelanggan "${nama}" (${id}) berhasil dihapus.`, 'info');
   }
   // App.tsx:4048–4051 (mengembalikan void setelah menolak!)
   if ((hasDebt || hasRecordedMeter || hasActiveTx) && (!isForce || cleanAlasan.length < 15)) {
     showToast('Pelanggan masih memiliki tunggakan...', 'error', 'Penghapusan Diblokir');
     return;
   }
   ```
7. **Penjelasan masalah:**
   - `DataPelangganView` langsung menampilkan toast `"berhasil dihapus"` tanpa menunggu atau memeriksa hasil `onDeleteCustomer(id)`. Apabila `App.tsx` memblokir penghapusan (mis. data masih bertunggakan/bertransaksi, atau bukan Admin/backend read-only), pengguna menerima dua toast yang saling bertentangan.
   - `SettingView.tsx:245–259` mengosongkan alasan perubahan, menyalakan `savedSuccess`, dan menampilkan toast sukses segera setelah memanggil `onUpdateSettings` tanpa memeriksa keberhasilannya.
   - Modal batal cepat di `RiwayatPembayaranView.tsx:181–187` langsung menutup diri sebelum hasil `onCancelPayment` diketahui.
8. **Penyebab teknis:** Callback aksi dari `App.tsx` umumnya bersifat fire-and-forget (`void`), sehingga komponen anak tidak dapat mengetahui apakah validasi/mutasi diterima atau ditolak.
9. **Dampak terhadap aplikasi:** Umpan balik UI tidak mencerminkan status sebenarnya, berisiko menyesatkan Admin agar mengira penghapusan pelanggan atau perubahan pengaturan sudah tersimpan padahal ditolak.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Jadikan sumber tunggal toast sukses/gagal di handler `App.tsx`, atau ubah return type callback menjadi `Promise<{ success: boolean; message?: string }>` agar komponen anak hanya menampilkan sukses dan menutup modal bila benar-benar berhasil.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-06` — Validasi Numerik & Koersi Diam-Diam di Form Pembayaran, Pelanggan, Pengaturan & Input Meter
1. **ID temuan:** `T9-06`
2. **Nama modul:** Pembayaran, Data Pelanggan, Pengaturan & Input Meter
3. **Lokasi file:** `src/components/views/PembayaranView.tsx`, `src/components/views/DataPelangganView.tsx`, `src/components/views/SettingView.tsx`, `src/components/views/InputMeterView.tsx`
4. **Nomor baris:** `PembayaranView.tsx:215–228`; `DataPelangganView.tsx:198–205`; `SettingView.tsx:242–255`; `InputMeterView.tsx:211, 283–290` *(catatan: guard `App.tsx:4780–4783` tetap aktif)*
5. **Nama fungsi:** `handleSubmitPayment`, `handleSave` (`DataPelangganView`), `handleSave` (`SettingView`), `handleSaveCurrentMeter`
6. **Bukti kode:**
   ```ts
   // PembayaranView.tsx:215
   const numBayar = Number(inputBayar) || 0;
   // SettingView.tsx:251–252
   batasLonjakan: Number.isFinite(parsedLonjakan) && parsedLonjakan > 0 ? Math.round(parsedLonjakan) : 40,
   batasSelisihRekonsiliasi: Number.isFinite(parsedSelisih) && parsedSelisih >= 0 ? Math.round(parsedSelisih) : 50000
   // InputMeterView.tsx:283–290
   onReviseMeter(selectedCustomerId, numMeterKini, meterLalu, 'Koreksi cepat dari Form Catat', ...);
   ```
7. **Penjelasan masalah:**
   - `PembayaranView` tidak memvalidasi `Number.isInteger(numBayar)` di JS sehingga nominal desimal Rupiah (mis. `10000.5`) masih dapat lolos bila browser mengabaikan atribut `step="1"`.
   - `DataPelangganView` memakai `Number(...) || 0` tanpa cek integer untuk `tunggakan` dan tanpa cek negatif eksplisit di JS (hanya `min="0"` HTML).
   - `SettingView` secara diam-diam mengganti nilai tidak valid pada `batasLonjakan` / `batasSelisihRekonsiliasi` menjadi `40` / `50000` alih-alih menampilkan error (berbeda dari `tarifInput`).
   - `InputMeterView` mengonversi string kosong menjadi `meterLalu` (tampil pemakaian `0`) serta memungkinkan Admin melakukan koreksi cepat lewat form kiri dengan alasan statis `'Koreksi cepat dari Form Catat'` (melewati pratinjau/peringatan di `MeterRevisionModal`, walaupun `App.tsx:4780–4783` tetap memblokir overpayment `terbayar > newTotalTagihan` dan memicu `requestConfirm`).
8. **Penyebab teknis:** Ketergantungan berlebih pada validasi atribut HTML dan pola fallback `|| 0` / nilai default.
9. **Dampak terhadap aplikasi:** Risiko input angka desimal/salah ketik tersimpan tanpa pemberitahuan yang jelas, serta jejak alasan revisi meter yang kurang deskriptif pada koreksi cepat.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Validasi eksplisit `Number.isFinite`, `Number.isInteger` untuk Rupiah, dan non-negatif di handler JS seluruh form; tampilkan error pada `batasLonjakan`/`batasSelisihRekonsiliasi` tak valid; minta alasan khusus atau arahkan ke `MeterRevisionModal` untuk koreksi cepat meter.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-07` — Normalisasi ID Pelanggan Tidak Konsisten pada Lookup `Map` / `.find()`
1. **ID temuan:** `T9-07`
2. **Nama modul:** Data Pelanggan, Input Meter, Pembayaran, Riwayat Pembayaran & SyncModal
3. **Lokasi file:** `src/components/views/DataPelangganView.tsx`, `src/components/modals/SyncModal.tsx`, `src/components/views/InputMeterView.tsx`, `src/components/views/PembayaranView.tsx`, `src/components/views/RiwayatPembayaranView.tsx`
4. **Nomor baris:** `DataPelangganView.tsx:266–268`; `SyncModal.tsx:338, 340–341`; `InputMeterView.tsx:104–105, 176, 305, 343, 603`; `PembayaranView.tsx:130–131, 201, 265, 846–847`; `RiwayatPembayaranView.tsx:677–680`
5. **Nama fungsi:** pemetaan `meterMap` / `customerMap` & pencarian record aktif
6. **Bukti kode:**
   ```ts
   // DataPelangganView.tsx:266–268 (exact case)
   const meterMap = new Map(meterRecords.map(m => [m.id, m]));
   const customersWithSyncedDebt = customers.map(c => {
     const m = meterMap.get(c.id);
   // PembayaranView.tsx:265 (exact case, padahal meterMap :111 uppercase)
   const custMeter = meterRecords.find(m => m.id === tx.idPelanggan);
   ```
7. **Penjelasan masalah:** Berbeda dari `DashboardView.tsx:151`, `LaporanView.tsx:151`, dan `App.tsx:4039` yang selalu memakai `.trim().toUpperCase()`, sejumlah lookup di 5 file tersebut masih mencocokkan `id` secara *case-sensitive* tanpa `trim()`.
8. **Penyebab teknis:** Tidak ada helper tunggal `normalizeCustomerId(id)` yang digunakan konsisten di seluruh komponen view/modal.
9. **Dampak terhadap aplikasi:** Jika terdapat baris sheet hasil edit manual dengan spasi berlebih atau huruf kecil (`a01` vs `A01`), saldo/catatan meter terkait gagal ditemukan pada tampilan tersebut.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Gunakan satu helper normalisasi `String(id || '').trim().toUpperCase()` untuk seluruh konstruksi `Map` dan pencarian ID pelanggan.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-08` — Kelas Utilitas Tailwind Tidak Terdefinisi & Catatan CSS `:has()` / Tema Terang
1. **ID temuan:** `T9-08`
2. **Nama modul:** Styling Global (`index.css`) & Konsistensi Tema UI
3. **Lokasi file:** `src/index.css`, `src/components/modals/PaymentRevisionModal.tsx`, `src/components/modals/MeterRevisionModal.tsx`, `src/components/modals/RevisionLogModal.tsx`, `src/components/views/RiwayatPembayaranView.tsx`
4. **Nomor baris:** `src/index.css:121–157, 197–222, 248–276`; `PaymentRevisionModal.tsx:642`; `MeterRevisionModal.tsx:598, 794`; `RevisionLogModal.tsx:204, 290, 343`; `RiwayatPembayaranView.tsx:470, 478`
5. **Nama fungsi:** aturan stylesheet global & kelas Tailwind komponen
6. **Bukti kode:**
   - Hasil pemindaian `src/index.css`: `bg-slate-850`, `bg-slate-750`, dan `py-0.2` **tidak didefinisikan** sebagai utilitas/theme kustom di Tailwind v4.
   - `src/index.css:197–222`: menggunakan CSS `:has()` untuk mode cetak (Chrome 69–74 / Android 9 Pie belum mendukung `:has()`, namun aman dimitigasi oleh `body.printing-report` di baris `248–276`).
7. **Penjelasan masalah:** Beberapa kelas hover/background/padding tidak menghasilkan aturan CSS sama sekali. Selain itu, aturan `[data-theme="light"] .text-cyan-300` (dan warna serupa di `src/index.css:121–157`) melakukan remap global ke `-700`, yang berpotensi menurunkan kontras apabila kelas tersebut terpasang pada badge/tombol di atas latar gelap.
8. **Penyebab teknis:** Penggunaan nama kelas konvensi lama/non-bawaan Tailwind v4 dan override warna berbasis selektor utilitas global.
9. **Dampak terhadap aplikasi:** Sedikit perbedaan visual/hover/padding pada modal revisi dan riwayat, serta potensi kontras kurang optimal di tema terang (perlu verifikasi visual runtime).
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Ganti kelas non-standar ke skala bawaan Tailwind (`bg-slate-800/80`, `hover:bg-slate-700`, `py-0.5`), dan lakukan audit visual tema terang pada badge/modal gelap.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(kontras tema terang & tampilan cetak Android 9: PERLU PENGUJIAN RUNTIME)*

---

### `T9-09` — Unduhan Blob Sinkron, Status `isOnline` Non-Reaktif, & `setTimeout` Tanpa Cleanup
1. **ID temuan:** `T9-09`
2. **Nama modul:** Kompatibilitas Browser, Indikator Jaringan & Siklus Hidup React
3. **Lokasi file:** `src/components/views/AppsScriptHubView.tsx`, `src/components/views/LaporanView.tsx`, `src/components/modals/SyncModal.tsx`, `src/components/views/DashboardView.tsx`, `src/components/views/SettingView.tsx`, `src/components/views/InputMeterView.tsx`
4. **Nomor baris:** `AppsScriptHubView.tsx:139, 143–151`; `LaporanView.tsx:120, 318–320`; `SyncModal.tsx:127`; `DashboardView.tsx:228`; `SettingView.tsx:258, 339, 389, 405`; `InputMeterView.tsx:1128, 1133`
5. **Nama fungsi:** `handleDownloadFile`, inisialisasi `isOnline`, timer feedback UI
6. **Bukti kode:**
   ```ts
   // AppsScriptHubView.tsx:143–151
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a');
   a.href = url; a.download = fileName;
   a.click();
   URL.revokeObjectURL(url);
   ```
7. **Penjelasan masalah:**
   - `handleDownloadFile` memanggil `URL.revokeObjectURL(url)` secara sinkron tepat setelah `a.click()` tanpa menambahkan elemen ke DOM (berisiko membatalkan unduhan pada WebView/Chrome Android lama).
   - `LaporanView.tsx:120` membaca `navigator.onLine` langsung saat render tanpa event listener `online`/`offline`, sehingga banner offline (`:553–566`) tidak berubah otomatis saat koneksi putus/tersambung.
   - Beberapa `setTimeout` untuk reset pesan sukses/copy tidak dibersihkan pada unmount.
8. **Penyebab teknis:** Tidak adanya helper unduh file standar, hook `useOnlineStatus()`, dan hook cleanup timeout.
9. **Dampak terhadap aplikasi:** Unduhan `.gs` di Android lama berpotensi gagal; status banner offline di halaman Laporan bisa basi; minor memory/state warning pada timer unmount (React 19 umumnya aman, namun tidak bersih secara siklus hidup).
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Tempel `<a>` ke `document.body`, klik, hapus, dan tunda `revokeObjectURL` (mis. `setTimeout(..., 1000)`), gunakan hook `useOnlineStatus`, dan bersihkan timer di `useEffect` cleanup.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-10` — Aksesibilitas (Keyboard/ARIA) & Kepadatan Navigasi Mobile
1. **ID temuan:** `T9-10`
2. **Nama modul:** Navigasi, Toast, Modal & Aksesibilitas UI
3. **Lokasi file:** `src/hooks/useModalDialog.ts`, `src/components/modals/ToastNotification.tsx`, `src/components/Navigation.tsx`, `src/components/Header.tsx`, `src/components/views/RiwayatPembayaranView.tsx`, `src/components/views/InputMeterView.tsx`, `src/components/views/SettingView.tsx`, `src/components/modals/ReceiptModal.tsx`, `src/components/modals/ReportPrintModal.tsx`, `src/components/modals/UserGuideModal.tsx`, `src/components/modals/SyncModal.tsx`, `src/components/views/DataPelangganView.tsx`
4. **Nomor baris:** `useModalDialog.ts:1–75`; `Navigation.tsx:117, 169–173`; `Header.tsx:32`; `RiwayatPembayaranView.tsx:468–475`; `InputMeterView.tsx:661–667`; `SettingView.tsx:1551–1560, 1734, 1876`; tombol tutup `<X />` di `ReceiptModal:89`, `ReportPrintModal:93`, `UserGuideModal:50`, `SyncModal:480`, `DataPelangganView:709, 907`
5. **Nama fungsi:** `useModalDialog`, `ToastNotification`, `Navigation`, elemen interaktif modal/tabel
6. **Bukti kode:**
   - `Navigation.tsx:117`: sidebar desktop memakai `top-[65px] h-[calc(100vh-65px)]` walau `Header.tsx:32` memakai `flex-wrap`.
   - `Navigation.tsx:169–173`: bottom bar mobile memakai `grid-cols-6` untuk Admin/Petugas (≈53–60px per tab pada layar 320–360px).
   - `SettingView.tsx:1551–1560`: `<label>` membungkus `<input type="file" className="hidden">` tanpa dukungan fokus keyboard.
7. **Penjelasan masalah:**
   - `useModalDialog` mengelola stack `Escape`, lock scroll, dan pengembalian fokus, namun belum memiliki *Tab focus trap* (hanya `ConfirmModal.tsx:56–75` yang memilikinya).
   - `ToastNotification` belum memiliki `role="status"` / `aria-live="polite"` (atau `role="alert"` untuk error) maupun `aria-label` pada tombol tutup; beberapa tombol `<X />` dan pesan error modal (`SettingView.tsx:1734, 1876`) juga kurang atribut ARIA.
   - Terdapat elemen non-semantik yang bisa diklik (`<span onClick>` dan `<div onClick>`).
   - Bottom nav mobile 6 kolom cukup sempit untuk target sentuh & label teks pada layar kecil.
8. **Penyebab teknis:** Standar aksesibilitas belum diterapkan merata di seluruh komponen lama.
9. **Dampak terhadap aplikasi:** Pengalaman pembaca layar/navigasi keyboard kurang lengkap, dan label navigasi bawah pada ponsel berlayar sempit berisiko rapat atau terpotong (perlu uji visual perangkat).
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Tambahkan Tab focus trap di `useModalDialog`, atribut ARIA pada toast/error/tombol tutup, ubah `<span/div onClick>` menjadi `<button>`, gunakan `sr-only` pada input file Backup JSON, dan tinjau keterbacaan bottom nav 6 kolom pada lebar 320–360px.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(tampilan layar 320–360px & wrap header: PERLU PENGUJIAN RUNTIME)*

---

### `T9-11` — Higienitas React, Ketidaksesuaian Teks Panduan & Double-Probe URL Foto Drive
1. **ID temuan:** `T9-11`
2. **Nama modul:** Komponen Modal, Input Meter, Panduan & Hook Foto
3. **Lokasi file:** `src/components/modals/ConfirmModal.tsx`, `src/components/views/InputMeterView.tsx`, `src/components/modals/UserGuideModal.tsx`, `src/hooks/useResolvedMeterPhoto.ts`
4. **Nomor baris:** `ConfirmModal.tsx:30`; `InputMeterView.tsx:137, 172, 196, 208`; `UserGuideModal.tsx:138, 140, 247, 255`; `useResolvedMeterPhoto.ts:154–164`
5. **Nama fungsi:** `ConfirmModal`, `InputMeterView`, `UserGuideModal`, `useResolvedMeterPhoto`
6. **Bukti kode:**
   - `ConfirmModal.tsx:30`: `onCancelRef.current = onCancel;` langsung di badan render (bukan di `useEffect`).
   - `InputMeterView.tsx:137, 172, 196, 208`: dependency array `useEffect` tidak mencantumkan seluruh fungsi/nilai yang dipakai (tidak tertangkap otomatis karena belum ada ESLint — terkait `T1-05`).
   - `useResolvedMeterPhoto.ts:154–164`: mencoba 2 URL publik Google Drive (`thumbnail` → `lh3`) sebelum fallback GAS `getPhoto`, padahal backend `Code.gs` menyimpan foto sebagai `PRIVATE`.
7. **Penjelasan masalah:** Mutasi ref saat render dan dependency array tak lengkap berisiko menyulitkan kompatibilitas React concurrent mode di masa depan. Teks di `UserGuideModal` memuat sedikit ketidaksesuaian (`*Sebelum vs Sesudah*` literal, batas lonjakan `> 40 m³` hardcoded, checkbox vs tombol toggle, `"Ekspor Data (.json)"`/`"Template Sheet"`). Probe URL Drive publik memicu 2 request `<img>` gagal per foto tak ter-cache (ditindaklanjuti pada Tahap 11 & 13).
8. **Penyebab teknis:** Ketiadaan linter React Hooks dan evolusi fitur yang tidak selalu memperbarui copy panduan maupun urutan fallback foto.
9. **Dampak terhadap aplikasi:** Risiko kecil bug stale closure dan request jaringan gagal yang tidak perlu saat membuka foto meter.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Pindahkan pembaruan `onCancelRef.current` ke `useEffect`, lengkapi dependency array setelah mengaktifkan ESLint `react-hooks/exhaustive-deps`, perbarui teks `UserGuideModal`, dan evaluasi langsung memakai `getPhoto` untuk foto Drive `PRIVATE` (Tahap 11/13).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T9-12` — Kontrol Positif Frontend React & TypeScript
1. **ID temuan:** `T9-12`
2. **Nama modul:** Seluruh Frontend `src/`
3. **Lokasi file:** Seluruh `src/` (`ErrorBoundary.tsx`, `AuditLogView.tsx`, `ThemeContext.tsx`, `SettingView.tsx`, `PembayaranView.tsx`, `ReceiptModal.tsx`, `pdfGenerator.ts`)
4. **Nomor baris:** Lihat rincian bukti di bawah
5. **Nama fungsi:** Kontrol keamanan & reliabilitas UI lintas modul
6. **Bukti kode:**
   - **0 temuan** di seluruh `src/` untuk: `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, `new Function`, `window.open(`, `window.alert(`, `window.confirm(`, `window.prompt(`, `@ts-ignore`, dan `@ts-expect-error`.
   - `ErrorBoundary.tsx`: menangani error render dan *chunk load error* dengan antarmuka pemulihan ramah pengguna.
   - `AuditLogView.tsx`: menerapkan `AbortController`, sanitasi formula CSV, dan debounce pencarian.
   - `ThemeContext.tsx`: membungkus akses `localStorage` dengan aman serta menyediakan fallback `matchMedia.addListener` untuk browser lama (Android 9).
   - `SettingView.tsx:203–206, 265, 1845–1868`: cleanup `clearInterval` tepat, validasi URL `isValidGasWebAppUrl`, serta reset data dengan double-confirmation (`RESET` + verifikasi password Admin + `try/catch/finally`).
   - `PembayaranView.tsx:147–176` & `ReceiptModal.tsx:48–54`: reaktif terhadap `OFFLINE_QUEUE_CHANGED_EVENT` dan `online`/`offline` serta menampilkan banner kwitansi sementara offline.
   - `pdfGenerator.ts:88–98`: sanitasi nama file ekspor dan label peringatan untuk laporan rekonstruksi.
7. **Penjelasan masalah:** Tidak ada masalah — entri ini mendokumentasikan kontrol positif yang terbukti dari kode.
8. **Penyebab teknis:** Praktik pengembangan defensif yang sudah baik di sebagian besar modul inti.
9. **Dampak terhadap aplikasi:** Mengurangi risiko XSS, crash tak tertangani, kehilangan fokus modal, dan kesalahan ekspor/reset. *(Catatan: aplikasi tetap tidak dapat dinyatakan 100% bebas celah sebelum seluruh tahap audit dan pengujian runtime selesai.)*
10. **Tingkat risiko:** **INFORMASI**
11. **Rekomendasi perbaikan:** Pertahankan standar ini dan terapkan pola `AbortController`, validasi `try/catch`, serta normalisasi ID ke seluruh modul yang tercatat pada `T9-01` hingga `T9-11`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

## 3. Catatan untuk Tahap Selanjutnya
- **Tahap 10–11 (Offline & Foto Offline):** Telusuri `src/utils/offlineSync.ts`, `src/utils/offlinePhotoStore.ts`, `src/utils/photoLoader.ts`, serta sisa alur antrean & foto offline di `src/App.tsx`.
- **Tahap 13 (Performa & Stabilitas):** Tinjau `filterTransactionsByPeriod` di dalam `periodOptions.map` (`LaporanView.tsx:487–489`), pengurutan inline `overdueCustomers` (`DashboardView.tsx`), serta dampak 2 probe `<img>` gagal di `useResolvedMeterPhoto.ts:154–164`.
