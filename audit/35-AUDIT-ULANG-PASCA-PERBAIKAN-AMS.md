# 35 — Audit Ulang Faktual Bagian yang Diperbaiki (`AMS-01` s.d. `AMS-38`)

- **Tanggal:** 2026-12-28
- **Sifat:** Read-only (tidak mengubah kode sumber aplikasi).
- **Metode:** Inspeksi baris-demi-baris kode hasil perbaikan + uji reproduksi kasus tepi di Node `vm` terhadap `Code.gs` dan `Api.gs`.
- **Kesimpulan Singkat:** Sebagian besar perbaikan utama memang benar terpasang dan lulus tes dasar (`146/146`), **tetapi ditemukan 10 celah/ketidakkonsistenan nyata** pada kode hasil perbaikan yang sebelumnya belum tertangkap oleh simulasi awal (`S1`–`S8`).

---

## 1. Bukti Reproduksi Kasus Tepi (Node `vm`, Output Asli)

```text
GAP1_CUST_STATUS: 0 LUNAS | GAP1_METER_COL10: BELUM LUNAS
GAP2_EXPECTED_TOTAL: 140000 | GAP2_ACTUAL_CUST_SALDO: 100000 | RECOVERED: true
GAP3_NOTE_WRITTEN: "catatan [pending-saldo] [saldo-applied]"
GAP4_PEMBAYARAN_ROWS_AFTER_RETRY: 0
GAP5_SPIKE_REVISION_RESULT: {"success":false,"code":"LONJAKAN"}
```

---

## 2. Daftar Celah Nyata yang Masih Ditemukan

### TINGGI (Dapat Merusak Konsistensi Saldo atau Memblokir Alur Utama)

1. **`GAP-01` — Pemulihan `AMS-03` (`Code.gs:642–667`, `747–756`) dapat salah menghitung tagihan dan menghapus penanda**
   - `catatMeterPelanggan` menyimpan `totalTagihan` ke `AIR_MTR_PEND_<target>` (`Code.gs:751`), bukan `meterKini` atau `tunggakanLalu` asal.
   - Saat retry memulihkan tagihan (`Code.gs:647–651`), kode membaca `rowValsRec[7]` (`tunggakanLalu`) dari `INPUT METER`. Jika crash terjadi tepat setelah `setValue(meterKini)` (`:754`) dan sebelum `setValue(tunggakanLalu)` (`:756`), nilai `rowValsRec[7]` masih kosong/usang.
   - Bukti (`GAP2`): pelanggan punya tunggakan awal `40000` + biaya air `100000` (`140000`), tetapi hasil pemulihan menulis saldo `100000`, mengembalikan `recoveredBilling: true`, lalu menghapus `AIR_MTR_PEND_A001`.
   - Selain itu, `catch (eRecMtr) {}` (`:667`) menelan error secara diam-diam sehingga pemulihan yang gagal tetap mengembalikan `success: true`.

2. **`GAP-02` — Interaksi `AMS-06` + `AMS-13` (`src/utils/offlineSync.ts:746`, `892–903`) membuat aksi online baru tertahan**
   - `flushQueue` sudah memutar item yang gagal `retryable` berulang ke belakang antrean dan melewatinya (`continue;` di `:900`).
   - Namun `sendOrQueueActionWithResult` (`:746`) tetap menjalankan `if (allowQueue && hasPendingOfflineActions()) return enqueue();`.
   - Akibatnya, selama ada **satu saja** item `retryable` yang masih mengendap di antrean lokal, **semua transaksi online baru** (`saveMeter`, `processPayment`, dsb.) ikut dipaksa masuk ke antrean offline dan tidak langsung dikirim ke server.

3. **`GAP-03` — `AMS-38` (`src/components/modals/SyncModal.tsx:312–318`, `408–414`, `816–817` & `src/App.tsx:2109`, `6985`) dapat mengunci tombol "Ganti Data Master"**
   - `SyncModal.handlePullFromSheets` hanya memanggil `onApplySyncedData(...)` tanpa meneruskan `data.dataVersion`.
   - `App.tsx:6985` meneruskan `expectedDataVersion={serverDataVersionRef.current}` (nilai ref, bukan state reaktif).
   - Jika `serverDataVersionRef.current` masih `null`, tombol **Tarik Data Sekarang** di dalam `SyncModal` akan sukses menarik data, tetapi `expectedDataVersion` tetap `null` sehingga tombol **Ganti Data Master** tetap nonaktif sampai sinkronisasi lain mengisi ref dan memicu render ulang.

4. **`GAP-04` — `AMS-15` (`Api.gs:4340` & `src/App.tsx:6010–6014` & `src/components/views/DashboardView.tsx:406`) memblokir persetujuan revisi meter lonjakan**
   - Backend tidak lagi memaksa `konfirmasiLonjakan: true` (`Api.gs:4340`).
   - Namun `DashboardView.tsx:406` dan `App.tsx:6010–6014` tidak pernah menyediakan konfirmasi atau mengirim `konfirmasiLonjakan: true` pada `approveRevisionRequest`.
   - Bukti (`GAP5`): pengajuan revisi meter dengan pemakaian melebihi batas lonjakan selalu ditolak dengan `code: "LONJAKAN"` dan tidak bisa disetujui dari UI.

### SEDANG (Ketidakkonsistenan Data Sekunder & Celah Penanda)

5. **`GAP-05` — Pemulihan `AMS-01` (`Code.gs:1247–1256`) tidak memperbarui kolom 10 `INPUT METER`**
   - Jalur normal (`Code.gs:1390–1404`) memperbarui status `INPUT METER` kolom 10 (`LUNAS` / `BELUM LUNAS` / `BELUM INPUT`).
   - Jalur retry `[pending-saldo]` (`:1247–1256`) hanya memperbarui `DATA PELANGGAN` dan penanda kolom K di `RIWAYAT PEMBAYARAN`, sehingga jika crash terjadi sebelum `:1400`, status `INPUT METER` tertinggal.
   - Bukti (`GAP1`): `DATA PELANGGAN` menjadi `0 LUNAS`, sementara `INPUT METER` kolom 10 tetap `BELUM LUNAS`.

6. **`GAP-06` — Pemulihan `AMS-01` (`Code.gs:1247–1256`) tidak melengkapi baris `PEMBAYARAN` yang hilang**
   - Jika crash terjadi antara `RIWAYAT PEMBAYARAN.appendRow` (`:1354`) dan `PEMBAYARAN.appendRow` (`:1374`), retry tidak menambahkan baris yang kurang ke sheet `PEMBAYARAN`.
   - Bukti (`GAP4`): `GAP4_PEMBAYARAN_ROWS_AFTER_RETRY: 0`.

7. **`GAP-07` — Sanitasi penanda `[pending-saldo]` (`Code.gs:1347–1350`) belum ada**
   - Jika `keterangan` dari klien memuat teks literal `[pending-saldo]`, `existingNote.replace("[pending-saldo]", "[saldo-applied]")` pada jalur retry hanya mengganti kemunculan pertama dan string `[pending-saldo]` dapat tetap memicu cabang pemulihan.
   - Bukti (`GAP3`): `GAP3_NOTE_WRITTEN: "catatan [pending-saldo] [saldo-applied]"`.

8. **`GAP-08` — `AMS-15` (`Api.gs:4341–4350`) belum meneruskan `periode` pada `REVISI_METER` dan `RESET_METER`**
   - `approveRevisionRequestApi_` meneruskan `expectedMeterKini`, tetapi belum meneruskan `periode: existingObj.periode`, sehingga ajuan lama dari periode yang sudah ditutup belum otomatis tertahan oleh pemeriksaan `PERIOD_CLOSED` di `revisiMeterPelanggan`/`batalCatatMeter` (hanya bergantung pada `expectedMeterKini`).

### RENDAH (Kelengkapan Fitur & Kosmetik Data)

9. **`GAP-09` — `AMS-34` (`src/utils/periodReports.ts:289–314`) masih menyetel `customer.status = 'LUNAS'`**
   - `meterRecords[0].status` sudah benar menjadi `'BELUM INPUT'`, tetapi `reconstructedCustomers[0].status` (`:293`, `:312`) tetap memakai `sisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS'` sehingga pelanggan di bulan lama tanpa arsip/transaksi masih berstatus `'LUNAS'` pada objek customer arsip.

10. **`GAP-10` — `AMS-07` (`src/utils/offlineSync.ts:431`, `1204`) belum punya UI retry dan peringatan potong >500**
    - Fungsi `retryDeadLetterItem` sudah diekspor dan lulus unit test, tetapi belum dihubungkan ke tombol UI mana pun di `src/App.tsx`.
    - `MAX_DEAD_LETTERS = 500` tetap memotong entri ke-501 ke atas secara diam-diam tanpa memancarkan peringatan khusus.

---

## 3. Catatan Tambahan yang Terverifikasi Benar

- **`API_VERSION = 3` (`Api.gs:20`)** cocok dengan **`REQUIRED_API_VERSION = 3` (`src/utils/offlineSync.ts:10`)**.
- **`AMS-02` (`Api.gs:2539–2591` & `src/App.tsx:4376–4408`):** Pemeriksaan `VERSION_CONFLICT`, `VERSION_REQUIRED`, dan `STALE_CUSTOMER` aktif dan frontend hanya mengirim field yang berubah dengan `{ allowQueue: false }`.
- **`AMS-04` (`Code.gs:858–869`, `937–946`, `1105–1165`, `1206–1208`):** Pemeriksaan `PERIOD_CLOSED`, `STALE_METER`, dan cache `AIR_RESET_` benar-benar ditulis (`resetCache.put` di `:1207`).
- **`AMS-05` (`Code.gs:2451–2462` & `Api.gs:382`):** `CASH_CHANGED` aktif dan terhubung dari frontend.
- **`AMS-08` (`Code.gs:2588–2656`):** Penanda `AIR_ARCHIVE_OK_<PERIODE>` aktif dan membuat ulang arsip jika penanda belum ada.
- **`AMS-09` (`Code.gs:2696–2707`, `3351–3380`):** Backup Drive sebelum tutup periode dan helper `buatBackupHarianOtomatis()` / `pasangTriggerBackupHarian()` terpasang (tetap perlu dijalankan sekali di editor Apps Script).
- **`AMS-10` (`src/App.tsx:2980–3012` & `src/components/LoginView.tsx:67–69`):** `STORAGE_KEY_USERS` dipertahankan dengan batas offline **7 hari** (`lastOnlineLoginAt`). Catatan keamanan: pada perangkat bersama, hash verifier lokal tetap tersimpan di `localStorage` dan state `users` di memori React pasca-logout.
- **`AMS-11` (`Api.gs:533–536`):** `clearAllDataCache_()` dan `naikkanDataVersion_()` dipanggil di `catch` `doPost`.
- **`AMS-19` (`Setup.gs:42–44`):** `setupSheetUsers`, `setupSheetAuditLog`, dan `setupSheetPengajuanRevisi` selalu menerima `false`.
- **`AMS-20` (`src/App.tsx:6456–6462`):** Reset sistem diblokir bila `hasAnyPendingOfflineActions()` bernilai `true`.
- **`AMS-21` (`Migrasi.gs:31–37`, `420–422`):** `migrasiV2` non-dry-run dilindungi `LockService.getScriptLock().tryLock(25000)` + `releaseLock()`.
- **`AMS-22` (`src/App.tsx:6153–6156` & `src/components/modals/PeriodeRolloverModal.tsx:48–53`):** Rollover diblokir bila `deadLetterCount > 0`.
- **`AMS-23` (`Api.gs:2749–2769`):** `replace-master` mewajibkan `expectedDataVersion`.
- **`AMS-24` (`Code.gs:1787–1788`):** `_audit.sesudah` memisahkan `kasir: oldCashier` dan `direvisiOleh: actorName`.
- **`AMS-29` (`public/sw.js:1–3`, `109–130`):** Cache dinaikkan ke `v7` dengan `AbortController` timeout 8 detik pada navigasi.
- **`AMS-32` (`Code.gs:744–745`, `947–948`):** `Math.round` aktif pada `biayaAir` dan `totalTagihan`.
- **`AMS-35` (`src/App.tsx:6285–6315`):** Backup JSON menyertakan `historyScope` & `historyRangeNote` serta toast peringatan bila `hasOlderHistory` bernilai `true`.
- **`AMS-36` (`Code.gs:3252`, `3309–3337`):** Sheet `ARSIP *` dan fotonya dipertahankan kecuali `options.includeArchives === true`.
- **`AMS-37` (`src/components/views/InputMeterView.tsx:283–289`):** Tidak lagi mengisi otomatis alasan `"Koreksi cepat dari Form Catat"`, tetapi juga mengabaikan angka/foto baru yang sempat diubah di form utama (pengguna harus mengisi ulang di modal revisi).

---

## 4. Urutan Perbaikan Lanjutan yang Disarankan

1. **Prioritas 1:** Perbaiki `GAP-01` (simpan `pel.saldo` / `tarif` / `meterKini` di `AIR_MTR_PEND_` dan jangan hapus penanda di `catch`), `GAP-02` (pisahkan item ter-rotate dari `hasPendingOfflineActions()` pada pengiriman online), `GAP-03` (teruskan `data.dataVersion` dari `SyncModal` dan ubah ke state reaktif di `App.tsx`), dan `GAP-04` (tambahkan konfirmasi lonjakan saat Admin menyetujui ajuan `REVISI_METER`).
2. **Prioritas 2:** Perbaiki `GAP-05` & `GAP-06` (lengkapi update `INPUT METER` col 10 dan backfill baris `PEMBAYARAN` di retry `[pending-saldo]`), `GAP-07` (sanitasi string `[pending-saldo]`/`[saldo-applied]` dari `keterangan` pengguna), dan `GAP-08` (teruskan `periode: existingObj.periode` di `approveRevisionRequestApi_`).
3. **Prioritas 3:** Rapikan `GAP-09` & `GAP-10` (status customer pada bulan lama tanpa arsip, tombol retry dead-letter & peringatan saat mencapai 500 entri), serta prafill angka pada modal revisi (`AMS-37`).
