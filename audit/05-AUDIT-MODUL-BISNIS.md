# 05 — AUDIT SELURUH MODUL BISNIS (TAHAP 8)

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository Acuan:** `https://github.com/agussn17/Ams/`
- **Mode Audit:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data, Google Sheets, maupun deployment).
- **Cakupan Pemeriksaan Tahap 8:**
  1. `src/components/modals/CashReconciliationModal.tsx` (`1–385` — 100% penuh) + verifikasi handler `handleReconcileCash` pada `src/App.tsx:5602–5685`
  2. `src/components/modals/MeterRevisionModal.tsx` (`1–815` — 100% penuh)
  3. `src/components/modals/PaymentRevisionModal.tsx` (`1–663` — 100% penuh)
  4. `src/components/modals/PeriodeRolloverModal.tsx` (`1–197` — 100% penuh)
  5. `src/components/modals/RevisionLogModal.tsx` (`1–370` — 100% penuh)
  6. `src/utils/periodReports.ts` (`1–478` — 100% penuh)
  7. `src/utils/bulkParser.ts` (`1–240` — 100% penuh)
  8. `src/utils/formatters.ts` (`1–514` — 100% penuh)
- **Catatan Cakupan:** Tampilan utama (`InputMeterView.tsx`, `PembayaranView.tsx`, `DataPelangganView.tsx`, `LaporanView.tsx`, `RiwayatPembayaranView.tsx`, `DashboardView.tsx`, `SettingView.tsx`), cetak/struk (`ReceiptModal.tsx`, `ReportPrintModal.tsx`), serta eksekusi logika bisnis backend (`Api.gs`, `Code.gs`) masing-masing dibahas pada tahap yang sesuai (Tahap 3–6 sudah selesai; Tahap 9 akan memeriksa view React & TypeScript lainnya).

---

## Ringkasan Temuan Tahap 8

| Tingkat Risiko | Jumlah | Daftar ID |
|---|---|---|
| **KRITIS** | 0 | — |
| **TINGGI** | 0 | — |
| **SEDANG** | 5 | `T8-01`, `T8-02`, `T8-03`, `T8-04`, `T8-05` |
| **RENDAH** | 4 | `T8-06`, `T8-07`, `T8-08`, `T8-09` |
| **INFORMASI** | 1 | `T8-10` |
| **TOTAL** | **10** | `T8-01` s.d. `T8-10` |

> **Status Pernyataan Keamanan:** Audit ini **tidak** menyatakan logika bisnis aplikasi 100% bebas cacat. Seluruh temuan dibedakan secara eksplisit antara `TERBUKTI DARI KODE`, `PERLU PENGUJIAN RUNTIME`, dan `BELUM DAPAT DIVERIFIKASI`.

---

## Detail Temuan

### `T8-01` — Ketidaksesuaian Basis Kas Rekonsiliasi (`Tunai + Transfer`) vs Label `"Uang Fisik"` & Konfirmasi Selisih Besar Otomatis
- **ID temuan:** `T8-01`
- **Nama modul:** Rekonsiliasi Kas (Frontend + Konfirmasi Silang `T4-03`)
- **Lokasi file:** `src/components/modals/CashReconciliationModal.tsx` & `src/App.tsx`
- **Nomor baris:** `CashReconciliationModal.tsx:39–42, 135, 178, 251` & `src/App.tsx:5620–5623, 5682`
- **Nama fungsi:** `CashReconciliationModal`, `handleReconcileCash`
- **Bukti kode:**
  ```tsx
  // CashReconciliationModal.tsx:39-42
  const activeTransactions = scopedTransactions.filter(t =>
    !t.isCancelled && !['REVISI METER', 'REVISI PEMBAYARAN'].includes(String(t.metode || '').toUpperCase())
  );
  const totalKasSistem = activeTransactions.reduce((acc, t) => acc + (t.jumlahBayar || 0), 0);

  // CashReconciliationModal.tsx:135 & 178
  Penyelarasan uang fisik yang diterima di tangan dengan catatan pembukuan sistem.
  <span className="text-[11px] text-cyan-300 block mb-1 font-semibold">Uang Fisik Diterima *</span>

  // CashReconciliationModal.tsx:251
  Diperlukan konfirmasi khusus dan alasan minimal <strong>15 karakter</strong> sebelum menyimpan penyesuaian.

  // src/App.tsx:5682
  konfirmasiSelisihBesar: isOverSelisihLimit && cleanAlasan.length >= 15
  ```
- **Penjelasan masalah:** Perhitungan `totalKasSistem` di modal maupun `activeTotal` di `App.tsx` menjumlahkan seluruh transaksi aktif termasuk `Transfer` dan `PENYESUAIAN`, sementara UI meminta operator memasukkan `"Uang Fisik Diterima"`. Selain itu, peringatan selisih besar menyatakan `"Diperlukan konfirmasi khusus"`, tetapi `App.tsx:5682` mengisi `konfirmasiSelisihBesar` secara otomatis hanya berdasarkan panjang alasan ≥ 15 karakter tanpa dialog atau kotak centang konfirmasi terpisah.
- **Penyebab teknis:** Filter transaksi hanya mengecualikan `isCancelled`, `REVISI METER`, dan `REVISI PEMBAYARAN` (tidak memisahkan `Tunai` dari `Transfer`), serta flag `konfirmasiSelisihBesar` diturunkan dari ekspresi boolean panjang teks.
- **Dampak:** Operator yang menghitung uang tunai di laci tanpa menjumlahkan mutasi transfer bank dapat mencatat baris `PENYESUAIAN` negatif yang keliru sebesar total transfer. Selisih besar juga dapat tersimpan tanpa langkah konfirmasi eksplisit kedua. (Mengonfirmasi silang temuan backend `T4-03`.)
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Pisahkan tampilan dan perhitungan antara `Kas Tunai`, `Transfer/Non-Tunai`, dan `Total Kas Masuk`, atau ubah label dan definisi rekonsiliasi secara tegas sesuai kebijakan pembukuan. Tambahkan kotak centang/dialog konfirmasi eksplisit saat `isOverSelisihLimit` bernilai `true` dan teruskan nilainya langsung ke backend.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-02` — Banner Sukses Palsu & Penutupan Otomatis di `CashReconciliationModal` + Input Tertimpa Saat Sinkronisasi
- **ID temuan:** `T8-02`
- **Nama modul:** Rekonsiliasi Kas (UX & Sinkronisasi State)
- **Lokasi file:** `src/components/modals/CashReconciliationModal.tsx` & `src/App.tsx`
- **Nomor baris:** `CashReconciliationModal.tsx:27, 52–66, 108–114` & `src/App.tsx:5602–5638, 5674`
- **Nama fungsi:** `handleApplyFix`, `useEffect` (sinkronisasi `totalKasSistem`), `handleReconcileCash`
- **Bukti kode:**
  ```tsx
  // CashReconciliationModal.tsx:61-63
  } else if (totalChangedWhileOpen) {
    setTargetCashInput(String(totalKasSistem));
  }

  // CashReconciliationModal.tsx:108-114
  onReconcileCash(numTarget, trimmedKategori, trimmedAlasan);
  setSuccessMsg(`Penyesuaian kas berhasil dicatat menuju ${formatRupiah(numTarget)}.`);

  setTimeout(() => {
    setSuccessMsg('');
    onClose();
  }, 1800);

  // src/App.tsx:5602-5604, 5674
  const handleReconcileCash = (targetAmount: number, kategori: string, alasan: string) => {
    if (!requireAdminAction('rekonsiliasi kas')) return;
    if (!requireWritableBackend('menjalankan rekonsiliasi kas')) return;
    ...
    void sendOrQueueActionWithResult(...);
  ```
- **Penjelasan masalah:** (1) `handleApplyFix` memanggil `onReconcileCash` secara fire-and-forget (`void`) lalu langsung menampilkan pesan `"berhasil dicatat"` dan menjadwalkan penutupan modal 1,8 detik kemudian — bahkan bila `handleReconcileCash` keluar lebih awal karena gagal guard (`requireAdminAction`, `requireWritableBackend`, validasi), maupun bila permintaan server ditolak. (2) `setTimeout` tidak dibersihkan saat unmount/close. (3) Ketika `totalKasSistem` berubah saat modal terbuka (mis. akibat background pull atau transaksi lain), `setTargetCashInput` menimpa angka yang sedang diketik operator tanpa peringatan.
- **Penyebab teknis:** Kontrak prop `onReconcileCash` bertipe `void` alih-alih `Promise<boolean>`, serta `useEffect` mereset `targetCashInput` tanpa melacak status `isDirty`.
- **Dampak:** Admin berisiko mengira rekonsiliasi kas sudah tersimpan padahal gagal/diblokir, atau kehilangan angka yang sedang diketik akibat sync latar belakang sehingga berpotensi mengirim nominal yang berbeda dari hasil hitung fisik.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Ubah `onReconcileCash` mengembalikan `Promise<boolean>`, tampilkan status sukses dan tutup modal hanya setelah hasil terkonfirmasi berhasil, simpan ID timer dalam cleanup `useEffect`, serta hindari menimpa `targetCashInput` saat pengguna sudah mulai mengubah input (tampilkan banner bahwa total kas sistem berubah).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-03` — Validasi Numerik/Integer Tidak Ketat pada Modal Rekonsiliasi, Revisi Meter, dan Revisi Pembayaran
- **ID temuan:** `T8-03`
- **Nama modul:** Validasi Input Bisnis (Keuangan & Meter)
- **Lokasi file:** `src/components/modals/CashReconciliationModal.tsx`, `src/components/modals/MeterRevisionModal.tsx`, `src/components/modals/PaymentRevisionModal.tsx`, `src/App.tsx`
- **Nomor baris:** `CashReconciliationModal.tsx:72–73`, `MeterRevisionModal.tsx:112–113`, `PaymentRevisionModal.tsx:111, 133, 149`, `src/App.tsx:5605–5606`
- **Nama fungsi:** `CashReconciliationModal`, `MeterRevisionModal`, `PaymentRevisionModal`, `handleReconcileCash`
- **Bukti kode:**
  ```tsx
  // CashReconciliationModal.tsx:72-73
  const numTarget = Number(targetCashInput) || 0;
  const isTargetValid = Number.isFinite(numTarget) && numTarget >= 0;

  // MeterRevisionModal.tsx:112-113
  const numMeterKini = Number(meterKini) || 0;
  const numMeterLalu = Number(meterLalu) || 0;

  // PaymentRevisionModal.tsx:111, 133, 149
  const numBayar = Number(jumlahBayar) || 0;
  ...
  !Number.isFinite(numBayar) || numBayar <= 0
  ```
- **Penjelasan masalah:** (1) Pola `Number(input) || 0` mengubah string kosong `""` secara diam-diam menjadi angka `0` dengan `isTargetValid = true` di `CashReconciliationModal` — apabila operator menghapus seluruh digit dan menekan simpan, sistem menganggap kas fisik adalah **Rp 0** (selisih negatif sebesar seluruh kas aktif!). (2) Baik `CashReconciliationModal` maupun `PaymentRevisionModal` tidak memeriksa `Number.isInteger(...)` meskipun nominal Rupiah di backend (`revisiPembayaranApi` di `Code.gs`) menolak angka desimal. (3) `MeterRevisionModal` mengubah kolom meter kini/lalu yang dikosongkan menjadi `0` alih-alih menandai field belum diisi.
- **Penyebab teknis:** Konversi paksa `|| 0` menyamakan input kosong dengan nilai nol valid, dan atribut HTML `step="1"` saja tidak mencegah input desimal lewat ketik manual/paste atau submit terprogram.
- **Dampak:** Risiko kesalahan input drastis di `CashReconciliationModal` (selisih kas menjadi minus 100% jika input terhapus) dan penolakan transaksi di backend untuk nominal desimal setelah modal sudah keburu ditutup.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Tolak string kosong (`raw.trim() === ''`) sebelum parsing numerik pada ketiga modal; wajibkan `Number.isInteger(val)` untuk seluruh input nominal Rupiah (`CashReconciliationModal`, `PaymentRevisionModal`, dan `handleReconcileCash`).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-04` — `RevisionLogModal` Menyembunyikan Entri Pembatalan (`DIBATALKAN`) Jika Transaksi Pernah Direvisi & Fallback Legacy Menyesatkan
- **ID temuan:** `T8-04`
- **Nama modul:** Audit Trail / Buku Catatan Revisi UI
- **Lokasi file:** `src/components/modals/RevisionLogModal.tsx`
- **Nomor baris:** `70–83, 100–143, 343–349`
- **Nama fungsi:** `RevisionLogModal`
- **Bukti kode:**
  ```tsx
  // RevisionLogModal.tsx:70-83 (fallback legacy revisi meter)
  } else if (m.isRevised) {
    meterRevisions.push({
      ...
      meterKiniSebelum: m.meterLalu,
      meterKiniSesudah: m.meterKini,
      ...
    });
  }

  // RevisionLogModal.tsx:101-142 (percabangan mutually exclusive)
  if (t.revisionHistory && t.revisionHistory.length > 0) {
    t.revisionHistory.forEach(log => {
      paymentRevisions.push({
        ...
        status: 'DIREVISI',
        isCancelled: t.isCancelled
      });
    });
  } else if (t.isRevised) {
    ...
    jumlahSebelum: t.jumlahBayar,
    jumlahSesudah: t.jumlahBayar,
    status: 'DIREVISI',
    isCancelled: t.isCancelled
  } else if (t.isCancelled) {
    ...
    status: 'DIBATALKAN',
    isCancelled: true
  }
  ```
- **Penjelasan masalah:** (1) Karena `else if (t.isCancelled)` tidak pernah dieksekusi jika `t.revisionHistory` terisi atau `t.isRevised === true`, transaksi yang pernah direvisi lalu kemudian dibatalkan **tidak menampilkan entri pembatalannya** (waktu batal, alasan batal, nominal → Rp 0). Sebaliknya, setiap entri revisi lama diberi warna merah (`isCancelled`) namun tetap berlabel `'DIREVISI'`. (2) Pada fallback data legacy tanpa `revisionHistory`, revisi meter menampilkan `meterLalu` sebagai nilai `"meterKiniSebelum"` dan revisi pembayaran menampilkan nominal akhir yang sama di sisi `"sebelum"` maupun `"sesudah"`.
- **Penyebab teknis:** Struktur `if / else if / else if` menjadikan status `REVISI` dan `DIBATALKAN` saling meniadakan, serta nilai fallback menggunakan kolom aktif sebagai pengganti histori yang tidak tersedia.
- **Dampak:** Operator/auditor yang membaca Buku Catatan Revisi dapat salah mengira alasan/waktu pembatalan tidak tercatat, atau salah membaca nilai meter/nominal sebelum revisi pada data lama.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Ubah `else if (t.isCancelled)` menjadi blok `if (t.isCancelled)` terpisah agar entri pembatalan selalu muncul berdampingan dengan histori revisi; jangan mewarnai entri revisi lama seolah batal. Untuk data legacy tanpa rincian nilai lama, tampilkan label `"Tidak tercatat"` alih-alih `m.meterLalu` atau nilai akhir.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-05` — Penutupan Prematur Modal Revisi & Ketidakcocokan Parameter `allowClosedPeriod` pada Mode Pengajuan
- **ID temuan:** `T8-05`
- **Nama modul:** Revisi Meter & Revisi Pembayaran
- **Lokasi file:** `src/components/modals/PaymentRevisionModal.tsx` & `src/components/modals/MeterRevisionModal.tsx`
- **Nomor baris:** `PaymentRevisionModal.tsx:31–38, 178–211, 227–257, 539–562` & `MeterRevisionModal.tsx:194–226, 238–264`
- **Nama fungsi:** `handleSave`, `handleConfirmReset`, `handleConfirmCancel`
- **Bukti kode:**
  ```tsx
  // PaymentRevisionModal.tsx:178-198 (mode non-admin tidak mengirim allowClosedPeriod)
  if (isRequestMode && onSubmitRevisionRequest) {
    onSubmitRevisionRequest({
      tipe: 'REVISI_BAYAR',
      targetId: transaction.noTransaksi,
      namaPelanggan: transaction.namaPelanggan,
      dataLama: { ... },
      dataBaru: { ... },
      alasan: finalReason
    });
    onClose();
    return;
  }

  // PaymentRevisionModal.tsx:201-210 & MeterRevisionModal.tsx:217-225
  onSaveRevision(...);
  onClose();
  ```
- **Penjelasan masalah:** (1) Baik `MeterRevisionModal` maupun `PaymentRevisionModal` memanggil `onClose()` secara sinkron tepat setelah memicu callback mutasi (`onSaveRevision`, `onResetRecord`, `onSaveRevision`, `onCancelTransaction`, `onSubmitRevisionRequest`) tanpa menunggu apakah mutasi diterima, meminta konfirmasi lonjakan pemakaian, atau gagal. (2) Pada `PaymentRevisionModal`, mode pengajuan non-admin (`isRequestMode`) mewajibkan centang `allowClosedPeriod` dan alasan ≥ 15 karakter untuk periode tertutup, namun nilai `allowClosedPeriod` tidak dikirim dalam payload `onSubmitRevisionRequest` (berkaitan langsung dengan temuan backend `T3-03` di mana `allowClosedPeriod` dievaluasi dari panjang `combinedReason` di server yang selalu ≥ 15 karakter akibat prefix Admin).
- **Penyebab teknis:** Seluruh callback modal bertipe `void` dan kontrak `onSubmitRevisionRequest` belum memiliki field eksplisit untuk penanda periode tertutup.
- **Dampak:** Jika validasi lanjutan atau jaringan gagal, input alasan dan angka yang sudah diketik hilang karena modal sudah tertutup. Selain itu, alur otorisasi periode tertutup antara UI pengajuan dan backend tidak eksplisit.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Ubah handler revisi/pembatalan agar mengembalikan hasil async (`Promise<boolean>`) dan tutup modal hanya setelah berhasil (atau setelah pengguna mengonfirmasi selesai). Sertakan field eksplisit `allowClosedPeriod` pada kontrak pengajuan revisi pembayaran dan selaraskan perbaikannya dengan `T3-03`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-06` — Fallback `"Bulan Baru"` & Tidak Ada Re-Evaluasi `hasUnsyncedActions` Saat Submit Tutup Periode
- **ID temuan:** `T8-06`
- **Nama modul:** Tutup Periode (Rollover Bulanan)
- **Lokasi file:** `src/components/modals/PeriodeRolloverModal.tsx`
- **Nomor baris:** `29–44, 48–65, 185`
- **Nama fungsi:** `PeriodeRolloverModal`, `handleExecute`
- **Bukti kode:**
  ```tsx
  // PeriodeRolloverModal.tsx:43
  return 'Bulan Baru';

  // PeriodeRolloverModal.tsx:48-58
  const hasUnsyncedActions =
    (pendingSyncCount || 0) > 0 ||
    Boolean(isSyncing) ||
    hasAnyPendingOfflineActions() ||
    hasInflightActions();
  ...
  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPeriod.trim() || hasUnsyncedActions || hasPendingRevisions || isSubmitting) return;
  ```
- **Penjelasan masalah:** Apabila `currentPeriod` memiliki format yang tidak cocok dengan pemisahan dua kata `"Bulan YYYY"`, nilai `newPeriod` jatuh ke string literal `"Bulan Baru"` namun tombol submit tidak diblokir di UI (baru akan ditolak oleh backend). Selain itu, fungsi `hasAnyPendingOfflineActions()` dan `hasInflightActions()` hanya dievaluasi saat render — tidak dipanggil ulang di dalam `handleExecute` tepat sebelum memanggil `onConfirmRollover`.
- **Penyebab teknis:** Fallback string placeholder diperlakukan seolah nama periode valid, dan pengecekan guard eksternal (`localStorage`/ref in-flight) tidak diperiksa ulang saat aksi diklik.
- **Dampak:** Pengalaman pengguna kurang jelas bila format `SETTING!B3` korup/tidak standar, dan ada celah sempit (race window) antara render terakhir dan klik tombol apabila proses sync/antrean dimulai di sela-selanya.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Jika perhitungan periode berikutnya gagal, kembalikan string kosong `''`, tampilkan pesan error format periode tidak valid, dan nonaktifkan tombol submit. Panggil ulang `hasAnyPendingOfflineActions() || hasInflightActions()` langsung di dalam `handleExecute`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-07` — Edge Case `bulkParser.ts`: Ekstraksi ID, Delimiter Koma Berisi Tanda Kutip, & Ambiguitas Desimal 3 Digit
- **ID temuan:** `T8-07`
- **Nama modul:** Impor Massal Pelanggan
- **Lokasi file:** `src/utils/bulkParser.ts`
- **Nomor baris:** `14–23, 60–69, 118–131, 147–150`
- **Nama fungsi:** `getNextCustomerId`, `parseIndonesianNumber`, `parseBulkCustomersText`
- **Bukti kode:**
  ```ts
  // bulkParser.ts:17-22
  const match = c.id.match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
  ...
  return `A${String(maxNum + 1 + offset).padStart(3, '0')}`;

  // bulkParser.ts:61-63
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    // Pemisah ribuan Indonesia: 1.500, 50.000, 1.500.000
    normalized = cleaned.replace(/\./g, '');

  // bulkParser.ts:125-126 & 147-150
  } else if (line.includes(',')) {
    parts = line.split(',');
  ...
  const firstLooksLikeId =
    /^[A-Za-z0-9_-]{1,10}$/.test(parts[0]) &&
    parts.length >= 3 &&
    parseIndonesianNumber(parts[1], false) === null;
  ```
- **Penjelasan masalah:** (1) `getNextCustomerId` mengambil grup digit **pertama** (`/\d+/`) sehingga ID seperti `"B2-001"` terbaca sebagai `2` (bukan `1` atau `2001`) dan selalu memaksa awalan `'A'`. (2) Splitting koma tidak mendukung CSV bertanda kutip sehingga nama seperti `"Budi, S.Pd"` terpecah menjadi dua kolom. (3) `firstLooksLikeId` membatasi panjang ID maksimal 10 karakter (mis. `"PELANGGAN-001"` dianggap nama sehingga menggeser kolom). (4) Pada `parseIndonesianNumber`, angka meter `"1.250"` (maksudnya 1,250 m³) cocok dengan regex ribuan `/^\d{1,3}(\.\d{3})+$/` sehingga diurai menjadi `1250` m³.
- **Penyebab teknis:** Parser berbasis regex dan `String.split` sederhana tanpa parser CSV atau konteks prefix ID.
- **Dampak:** Potensi salah baca kolom/ID atau lonjakan angka meter 1.000× pada input meter desimal 3 angka di belakang titik saat impor massal (terlihat pada pratinjau sebelum simpan, namun tetap berisiko lolos bila operator kurang teliti).
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Gunakan grup digit terakhir (`/\d+(?!.*\d)/`) pada `getNextCustomerId`, dukung tanda kutip CSV untuk pemisah koma/titik koma, longgarkan batas karakter ID (mis. 1–20 karakter dengan pola wajib mengandung angka atau pemisah), dan beri catatan format desimal (`koma` vs `titik`) di UI impor massal.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-08` — Rekonstruksi Arsip Memetakan `totalTagihan` ke `tunggakanLalu` & Tie-Break Detik yang Sama
- **ID temuan:** `T8-08`
- **Nama modul:** Laporan & Rekonstruksi Periode
- **Lokasi file:** `src/utils/periodReports.ts`
- **Nomor baris:** `224, 273–305`
- **Nama fungsi:** `reconstructReportForMonthKey`
- **Bukti kode:**
  ```ts
  // periodReports.ts:224
  .sort((a, b) => a.tanggal.localeCompare(b.tanggal));

  // periodReports.ts:273-278
  if (custActiveTxs.length > 0) {
    const firstTx = custActiveTxs[0];
    const lastTx = custActiveTxs[custActiveTxs.length - 1];
    sisaTagihan = Math.max(0, lastTx.sisaTunggakan ?? Math.max(0, (firstTx.totalTagihan || 0) - paidInMonth));
    totalTagihan = Math.max(firstTx.totalTagihan || 0, paidInMonth + sisaTagihan);
  }
  // periodReports.ts:296-300
  pemakaian: 0,
  tarif: settings.tarifDefault,
  biayaAir: 0,
  tunggakanLalu: totalTagihan,
  totalTagihan,
  ```
- **Penjelasan masalah:** (1) Untuk laporan berstatus `reconstructed` (bulan lama yang tidak punya snapshot arsip), seluruh `totalTagihan` dimasukkan ke field `tunggakanLalu` sementara `pemakaian` dan `biayaAir` bernilai `0` (karena memang tidak ada arsip meter), yang dapat dibaca sebagai seluruh tagihan bulan tersebut adalah tunggakan lama jika pengguna mengabaikan label sumber `'reconstructed'`. (2) Pengurutan transaksi hanya berdasarkan `a.tanggal.localeCompare(b.tanggal)` tanpa tie-breaker `noTransaksi` / sisa tunggakan, sehingga dua cicilan dalam detik yang sama dapat bertukar posisi `lastTx`.
- **Penyebab teknis:** Ketiadaan data meter historis pada bulan tanpa arsip serta tidak adanya pembanding sekunder pada fungsi sort.
- **Dampak:** Ketidakakuratan rincian kolom `Tunggakan Lalu` vs `Biaya Air` pada laporan hasil rekonstruksi dan potensi salah pilih `lastTx.sisaTunggakan` pada kasus langka dua pembayaran dalam satu detik yang sama.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Tambahkan tie-breaker sekunder pada `.sort()` (mis. membandingkan `sisaTunggakan` menurun jika `tanggal` identik, lalu `noTransaksi`). Pastikan seluruh tampilan dan ekspor laporan rekonstruksi menampilkan peringatan jelas bahwa rincian meter/tunggakan adalah estimasi dari riwayat bayar.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T8-09` — Ketidaktelitian Validasi Jam/Menit di `formatTanggal`, Kelas Tailwind Non-Standar, & Tombol Void Aktif
- **ID temuan:** `T8-09`
- **Nama modul:** Utilitas Formatter & Kebersihan UI Modal Bisnis
- **Lokasi file:** `src/utils/formatters.ts`, `src/components/modals/RevisionLogModal.tsx`, `src/components/modals/PaymentRevisionModal.tsx`
- **Nomor baris:** `formatters.ts:154–181`, `RevisionLogModal.tsx:204, 290, 343`, `PaymentRevisionModal.tsx:629–636`
- **Nama fungsi:** `formatTanggal`, `RevisionLogModal`, `PaymentRevisionModal`
- **Bukti kode:**
  ```ts
  // formatters.ts:161-165 (tidak validasi hh < 24, mm < 60, ss < 60)
  if (!isValidCalendarDate(year, month, day)) return '';
  const hh = ymdMatch[4] !== undefined ? pad2(parseInt(ymdMatch[4], 10)) : '00';
  const mm = ymdMatch[5] !== undefined ? pad2(parseInt(ymdMatch[5], 10)) : '00';
  const ss = ymdMatch[6] !== undefined ? pad2(parseInt(ymdMatch[6], 10)) : '00';
  return `${year}-${pad2(month)}-${pad2(day)} ${hh}:${mm}:${ss}`;

  // RevisionLogModal.tsx:204, 290, 343
  <div className="p-4 bg-slate-850 border-b border-slate-700 ...">
  <span className="... px-2 py-0.2 rounded-full font-semibold">

  // PaymentRevisionModal.tsx:629-631
  <button
    type="button"
    onClick={() => setIsCancelConfirmOpen(true)}
  ```
- **Penjelasan masalah:** (1) `formatTanggal` memvalidasi kalender (`isValidCalendarDate`) tetapi menerima nilai jam/menit/detik di luar rentang (mis. `25:99:80`) pada cabang regex `ymdMatch` dan `dmyMatch`. (2) `RevisionLogModal.tsx` menggunakan kelas utilitas non-standar Tailwind (`bg-slate-850` dan `py-0.2`), serta `MeterRevisionModal.tsx:598` memakai `hover:bg-slate-750` (perlu cek `src/index.css` di Tahap 9 apakah didefinisikan sebagai custom utility). (3) Tombol `"Batalkan Transaksi (Void)"` di `PaymentRevisionModal.tsx:629` tidak diberi `disabled={Boolean(transaction.isCancelled)}` meskipun tombol konfirmasi di dalamnya sudah nonaktif.
- **Penyebab teknis:** Validasi waktu belum disertakan dalam helper tanggal, typo minor nama utilitas Tailwind, dan guard `disabled` hanya dipasang pada tombol konfirmasi akhir.
- **Dampak:** String waktu tidak valid lolos format tanpa terdeteksi, sedikit perbedaan visual styling, dan interaksi klik tambahan yang membingungkan pada transaksi yang sudah dibatalkan.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Validasi `hour >= 0 && hour <= 23`, `minute >= 0 && minute <= 59`, `second >= 0 && second <= 59` pada `formatTanggal`; ganti kelas non-standar ke palet/spacing Tailwind yang valid; tambahkan `disabled={Boolean(transaction.isCancelled)}` pada tombol Void utama.
- **Status verifikasi:** **TERBUKTI DARI KODE** (definisi custom CSS `slate-850`/`slate-750` **PERLU DIVERIFIKASI** di Tahap 9 saat audit `src/index.css`).

---

### `T8-10` — Kontrol Logika Bisnis yang Terbukti Baik
- **ID temuan:** `T8-10`
- **Nama modul:** Seluruh Modul Bisnis Tahap 8
- **Lokasi file:** `CashReconciliationModal.tsx`, `MeterRevisionModal.tsx`, `PaymentRevisionModal.tsx`, `PeriodeRolloverModal.tsx`, `periodReports.ts`, `bulkParser.ts`, `formatters.ts`
- **Nomor baris:** Berbagai baris (dirinci di bawah)
- **Nama fungsi:** Multi-fungsi
- **Bukti kode:**
  - `MeterRevisionModal.tsx:119`: memakai tarif beku baris `Number(record.tarif) > 0 ? Number(record.tarif) : settings.tarifDefault`.
  - `MeterRevisionModal.tsx:132–133, 181, 230`: memblokir revisi meter maupun reset meter bila `terbayar > newTotalTagihan` / `terbayar > tunggakanLalu`.
  - `MeterRevisionModal.tsx:141, 527, 569`: membatasi ubah/hapus foto bukti meter hanya untuk Admin (`!isRequestMode`).
  - `PaymentRevisionModal.tsx:108–118`: perhitungan `maxBayar` dan `newSisaTunggakan` memperhitungkan cicilan lain pada tagihan yang sama (`hasCustomerBalance`).
  - `PeriodeRolloverModal.tsx:48–54, 185`: memblokir tutup periode jika ada antrean offline, sync berjalan, atau pengajuan revisi `PENDING`.
  - `periodReports.ts:372–379, 414`: memprioritaskan arsip `rollover`/`manual` dibanding `reconstructed` dan membatasi gap fill maksimal 18 bulan (`guard < 18`).
  - `formatters.ts:31–38, 100–126, 402–512`: mengunci zona waktu `Asia/Jakarta` (termasuk normalisasi `hour === '24'` untuk WebView Android) dan menerapkan allowlist ketat pada URL gambar, referensi foto Drive/IDB, serta URL GAS Web App (`/exec`).
- **Penjelasan masalah:** Bukan masalah; dokumentasi kontrol positif yang sudah terbukti di kode.
- **Penyebab teknis:** —
- **Dampak:** Menjaga konsistensi tarif historis, mencegah *overpayment* diam-diam, menjaga keamanan tautan foto/URL, dan mencegah rollover saat data belum bersih.
- **Tingkat risiko:** **INFORMASI**
- **Rekomendasi perbaikan:** Pertahankan kontrol ini saat memperbaiki temuan `T8-01` s.d. `T8-09` dan tambahkan uji regresi otomatis (ditinjau pada Tahap 15).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

## Hal yang Perlu Pengujian Runtime (Tidak Dapat Dibuktikan Statis Saja)
1. Perilaku `CashReconciliationModal` di browser saat transaksi baru masuk lewat background pull di tengah pengetikan nominal kas fisik (`T8-02`).
2. Perilaku `<input type="number" step="1">` di Android 9 Pie & Android 14 WebView saat operator mengetik/menempel angka desimal atau menghapus isi input (`T8-03`).
3. Alur revisi/batal transaksi yang sebelumnya pernah direvisi pada `RevisionLogModal` (`T8-04`).
4. Ekspor & impor teks massal Excel Indonesia/US dengan koma, titik, dan angka desimal meter (`T8-07`).
5. Perhitungan `Intl.DateTimeFormat(..., { timeZone: 'Asia/Jakarta' })` pada Android 9 Pie WebView untuk memastikan format tanggal/periode identik dengan Chrome Desktop.
