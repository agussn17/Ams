# Audit Akurasi & Integritas Mendalam — AIR Management System (AMS)

- **Tanggal:** 28 Desember 2026
- **Sifat Audit:** *Read-only* (tidak ada perubahan kode sumber selama audit ini).
- **Fokus:** Keakuratan angka & integritas alur ujung-ke-ujung (*frontend → antrean offline → `Api.gs` → `Code.gs` → Google Sheets*) meliputi Input Meter, Revisi/Reset Meter, Transaksi Pembayaran, Cicilan, Revisi/Pembatalan Pembayaran, Rekonsiliasi Kas, Maker-Checker (`PENGAJUAN_REVISI`), Manajemen Pelanggan, dan Tutup Periode.
- **Batasan Penting:** Aplikasi ini **tidak** dinyatakan 100% bebas bug atau 100% aman. Pengujian runtime nyata pada Google Apps Script/Sheets, header hosting produksi, E2E browser lintas peran, dan perangkat fisik Android 9 & 14 tetap belum dijalankan.

---

## Ringkasan Temuan Nyata

| ID | Tingkat Risiko | Modul | Inti Masalah (Terbukti dari Kode) |
| --- | --- | --- | --- |
| `ACC-01` | **TINGGI** | Pembayaran Online/Offline | `processPayment` di `src/App.tsx` tidak mengirim `periode`, dan `Code.gs` hanya memeriksa kesesuaian periode jika `offlineQueued === true`. |
| `ACC-02` | **TINGGI** | Maker-Checker (`REVISI_BAYAR`/`BATAL_BAYAR`) | `approveRevisionRequestApi_` tidak memvalidasi snapshot lama (`jumlahBayar` / `metode`) sebelum mengeksekusi revisi/pembatalan pembayaran. |
| `ACC-03` | **SEDANG** | Revisi & Reset Meter | `revisiMeterPelanggan` tidak menyinkronkan `INPUT METER!C` (bila statis); `batalCatatMeter` tidak memulihkan rumus kolom `E/G/I` bila sebelumnya sempat ditimpa angka statis. |
| `ACC-04` | **SEDANG** | Pengajuan Revisi | `submitRevisionRequestApi_` mempercayai `data.periode` kiriman klien & tidak mencegah pengajuan `REVISI` + `RESET` (atau `REVISI_BAYAR` + `BATAL_BAYAR`) bersamaan untuk target sama. |
| `ACC-05` | **SEDANG** | Cicilan & Revisi Pembayaran | `revisiPembayaranApi` menulis `newBalance` (saldo *saat ini*) sebagai `sisaTunggakan` historis pada baris cicilan lama di periode aktif. |
| `ACC-06` | **SEDANG** | Validasi Overpayment Meter | `revisiMeterPelanggan` dan `batalCatatMeter` menghitung `sudahDibayar` secara tidak langsung dari `totalLama - sisaLama` alih-alih menjumlah transaksi aktual bila sel sempat drift. |
| `ACC-07` | **RENDAH** | Sinkronisasi Saldo Frontend | Saat `processPayment` sukses dengan `diterapkan < bayar` (ada `kembalian` akibat pembayaran paralel), `customers` & `meterRecords` lokal tidak direkonsiliasi dari `srv.sisaTunggakan`/`srv.jumlahBayar`. |
| `ACC-08` | **RENDAH** | Validasi Master Pelanggan | `addCustomerApi` & `updateCustomerApi` melewatkan `NaN` (`"abc"`) karena syarat `isFinite(raw) && raw < 0` bernilai `false`, lalu diam-diam mengubahnya menjadi `0`. |
| `ACC-09` | **INFORMASI** | Locale Google Sheets & Tarif 0 | Formula hardcoded memakai pemisah `;` (locale Indonesia) tanpa peringatan di `README.md`; fallback `Number(x) || tarifDefault` memperlakukan tarif `0` sebagai tidak sah. |

---

## Rincian Temuan

### `ACC-01` — `processPayment` Tidak Mengirim `periode` dan Pemeriksaan Periode Hanya Aktif Saat Offline

- **Nama modul:** Pembayaran & Tutup Periode
- **Lokasi file:** `src/App.tsx` (`4940–4948`), `Api.gs` (`307–318`), `Code.gs` (`1391–1414`)
- **Nama fungsi:** `handleProcessPayment` (frontend), `doPost` (`processPayment`), `prosesPembayaran`
- **Bukti kode:**
```ts
// src/App.tsx:4940-4948 (tidak ada field periode, berbeda dengan saveMeter di baris 4688)
const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
  action: 'processPayment',
  noTransaksi: normalizedTx.noTransaksi,
  idPelanggan: normalizedTx.idPelanggan,
  jumlahBayar: normalizedTx.jumlahBayar,
  metode: normalizedTx.metode,
  kasir: normalizedTx.kasir || currentUser?.namaLengkap || 'Kasir Web',
  keterangan: normalizedTx.keterangan
});
```
```js
// Code.gs:1392-1404
if (offlineQueued === true) {
  ...
  if (periodeKlien !== undefined && periodeKlien !== null && String(periodeKlien).trim() !== "") {
    sourceOfflineMonthKey = periodToMonthKeySheet(formatPeriodeCode(periodeKlien));
  }
  if (!sourceOfflineMonthKey) {
    sourceOfflineMonthKey = getTxMonthKeySheet(clientTs, requestedId) || getTxMonthKeySheet(tanggalFormat, requestedId);
  }
```
- **Penjelasan masalah:** Frontend tidak menyertakan `periode: settings.periodeAktif` pada `processPayment`, dan backend hanya menjalankan pemeriksaan `PERIOD_CLOSED` ketika `offlineQueued === true`.
- **Penyebab teknis:** Pengamanan kesesuaian periode yang sudah diterapkan pada `saveMeter` (`Api.gs:274` + `src/App.tsx:4688`) tidak diterapkan secara simetris pada `processPayment`.
- **Dampak terhadap aplikasi:** Jika perangkat kasir masih membuka tab periode lama sementara Admin menutup periode di perangkat lain, pembayaran online tetap diproses terhadap saldo baru dan diberi tanggal periode baru. Saat antrean offline gagal dan fallback ke `clientTs`, jam HP yang meleset juga dapat mengacaukan deteksi periode transaksi.
- **Tingkat risiko:** **TINGGI**
- **Rekomendasi perbaikan:** Kirim `periode: settings.periodeAktif` dari `src/App.tsx` pada `processPayment`, dan di `prosesPembayaran` (`Code.gs`) maupun `Api.gs` periksa kesesuaian `periodeKlien` terhadap `SETTING!B3` baik untuk permintaan **online** maupun **offline** (mengembalikan `PERIOD_CLOSED` bila tidak cocok).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-02` — `approveRevisionRequestApi_` Tidak Memvalidasi Snapshot Transaksi pada `REVISI_BAYAR` & `BATAL_BAYAR`

- **Nama modul:** Maker-Checker / Persetujuan Revisi Pembayaran
- **Lokasi file:** `Api.gs` (`4598–4615`), `Code.gs` (`1578–1705`, `1902–2019`)
- **Nama fungsi:** `approveRevisionRequestApi_`, `revisiPembayaranApi`, `batalkanPembayaran`
- **Bukti kode:**
```js
// Api.gs:4598-4615 (tidak ada expectedJumlahBayar / expectedMetode dari existingObj.dataLama)
} else if (existingObj.tipe === "REVISI_BAYAR") {
  execRes = revisiPembayaranApi({
    actionId: idAjuan,
    noTransaksi: existingObj.targetId,
    jumlahBayarBaru: Number(newData.jumlahBayar !== undefined ? newData.jumlahBayar : newData.jumlahBayarBaru),
    metode: newData.metode,
    kasir: newData.kasir || undefined,
    keterangan: newData.keterangan,
    alasan: combinedReason,
    allowClosedPeriod: data && data.allowClosedPeriod === true
  }, session);
} else if (existingObj.tipe === "BATAL_BAYAR") {
  execRes = batalkanPembayaran(
    existingObj.targetId,
    combinedReason,
    session,
    data && data.allowClosedPeriod === true
  );
```
- **Penjelasan masalah:** Untuk `REVISI_METER` & `RESET_METER`, backend mewajibkan `expectedMeterKini` agar ajuan basi ditolak (`INVALID_SNAPSHOT` / `STALE_METER`). Sebaliknya, untuk `REVISI_BAYAR` & `BATAL_BAYAR`, backend sama sekali tidak memeriksa apakah `jumlahBayar` / `metode` transaksi masih sama dengan `existingObj.dataLama`.
- **Penyebab teknis:** Validasi snapshot sebelumnya hanya ditambahkan pada jalur meter, belum pada jalur pembayaran.
- **Dampak terhadap aplikasi:** Jika Admin merevisi langsung transaksi Rp 50.000 menjadi Rp 80.000 saat ada pengajuan revisi `PENDING` (berbasis snapshot Rp 50.000 → Rp 40.000), lalu pengajuan tersebut disetujui belakangan, transaksi akan diam-diam tertimpa menjadi Rp 40.000 dan saldo pelanggan bertambah Rp 40.000 secara keliru.
- **Tingkat risiko:** **TINGGI**
- **Rekomendasi perbaikan:** Tambahkan parameter opsional `expectedJumlahBayar` dan `expectedMetode` pada `revisiPembayaranApi` dan `batalkanPembayaran`, wajibkan snapshot `dataLama.jumlahBayar` valid di `approveRevisionRequestApi_` (tolak dengan `INVALID_SNAPSHOT`), dan kembalikan `STALE_PAYMENT` jika nominal/metode di sheet sudah berubah.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-03` — Sinkronisasi `INPUT METER!C` pada `revisiMeterPelanggan` & Pemulihan Rumus `E/G/I` pada `batalCatatMeter`

- **Nama modul:** Revisi & Reset Meter
- **Lokasi file:** `Code.gs` (`1046–1054`, `1240–1255`, `566–568`)
- **Nama fungsi:** `revisiMeterPelanggan`, `batalCatatMeter`, `pastikanKalkulasiBarisMeter_`
- **Bukti kode:**
```js
// Code.gs:1046-1049 (hanya memperbarui DATA PELANGGAN!C, tidak memeriksa INPUT METER!C jika statis)
if (hasNewMeterLalu && customerRow !== -1) {
  sheetPelanggan.getRange(customerRow, 3).setValue(meterLalu);
}
sheetInput.getRange(row, 4).setValue(meterKiniBaru);

// Code.gs:1240-1242 (hanya memulihkan kolom 4, 6, 8; tidak memulihkan rumus kolom 5, 7, 9)
sheetInput.getRange(row, 4).setValue("");
sheetInput.getRange(row, 6).setFormula("=SETTING!$B$1");
sheetInput.getRange(row, 8).setFormula("=IFERROR(VLOOKUP(A" + row + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)");
```
- **Penjelasan masalah:** (1) Jika kolom `C` (`Meter Lalu`) pada `INPUT METER` berisi angka statis (bukan formula VLOOKUP), `revisiMeterPelanggan` saat mengoreksi `meterLalu` hanya mengubah `DATA PELANGGAN!C` sehingga `INPUT METER!C` tertinggal di angka lama. (2) Jika `pastikanKalkulasiBarisMeter_` pernah menimpa kolom `E` (`Pemakaian`), `G` (`Biaya Air`), atau `I` (`Total Tagihan`) dengan angka statis, `batalCatatMeter` tidak memulihkan rumus kolom tersebut sehingga tagihan lama bisa tampak tetap terisi walau `Meter Kini` sudah dikosongkan.
- **Penyebab teknis:** Kedua fungsi mengasumsikan seluruh kolom rumus `INPUT METER` selalu utuh dan tidak pernah menjadi angka statis.
- **Dampak terhadap aplikasi:** Ketidakkonsistenan tampilan angka `Meter Lalu` atau sisa angka `Pemakaian`/`Biaya Air`/`Total Tagihan` di Google Sheets setelah koreksi meter lalu atau pembatalan meter.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Pada `revisiMeterPelanggan`, jika `hasNewMeterLalu` dan sel `INPUT METER!C` tidak memiliki formula (`!getFormula()`), perbarui nilainya ke `meterLalu`. Pada `batalCatatMeter`, pulihkan formula standar kolom `E`, `G`, dan `I` (bila bukan formula) agar kembali kosong/tunggakan saja.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-04` — `submitRevisionRequestApi_` Mempercayai `data.periode` Klien & Mengizinkan Duplikasi Konflik `REVISI` + `RESET`

- **Nama modul:** Pengajuan Revisi (`PENGAJUAN_REVISI`)
- **Lokasi file:** `Api.gs` (`4277`, `4449–4456`, `4462`)
- **Nama fungsi:** `submitRevisionRequestApi_`
- **Bukti kode:**
```js
// Api.gs:4277
var periodeAktif = String((data && data.periode) || (settingRes.settings && settingRes.settings.periodeAktif) || "").trim();

// Api.gs:4449
if (eTarget === targetUpper && eTipe === tipe && eStatus === "PENDING") {

// Api.gs:4462
var idAjuan = requestedId || ("REV-" + Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd-HHmmss") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase());
```
- **Penjelasan masalah:** (1) `periodeAktif` mendahulukan `data.periode` dari klien tanpa memverifikasi kesesuaian terhadap `SETTING!B3` di server. (2) Pengecekan `DUPLICATE_PENDING` hanya menolak tipe yang **identik**, sehingga untuk target yang sama bisa ada `REVISI_METER` + `RESET_METER` atau `REVISI_BAYAR` + `BATAL_BAYAR` yang sama-sama `PENDING`. (3) Fallback `idAjuan` masih memakai `Math.random()`.
- **Penyebab teknis:** Validasi periode dan konflik antar-tipe pengajuan belum dikunci di `submitRevisionRequestApi_`.
- **Dampak terhadap aplikasi:** Tab lama dapat mengirim pengajuan dengan stempel periode keliru; Admin juga bisa melihat dua ajuan bertentangan untuk pelanggan/transaksi yang sama sekaligus.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Gunakan periode aktif server (`SETTING!B3`) untuk `REVISI_METER`/`RESET_METER` (dan tolak bila `data.periode` berbeda), blokir pasangan pengajuan yang saling bertentangan (`REVISI_METER`↔`RESET_METER` dan `REVISI_BAYAR`↔`BATAL_BAYAR`) saat sudah ada yang `PENDING`, serta ganti `Math.random()` dengan `Utilities.getUuid().slice(0, 8).toUpperCase()`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-05` — `revisiPembayaranApi` Mengubah `sisaTunggakan` Historis Cicilan Pertama Menjadi Saldo Saat Ini

- **Nama modul:** Cicilan & Riwayat Pembayaran
- **Lokasi file:** `Code.gs` (`1695–1708`, `1779–1785`, `1809`)
- **Nama fungsi:** `revisiPembayaranApi`
- **Bukti kode:**
```js
// Code.gs:1704-1707
var newBalance = customerFound ? Math.max(0, customerBalance - diff) : null;
var newRemaining = (!customerFound || closedCheck.isClosedPeriod)
  ? Math.max(0, oldRemaining - diff)
  : newBalance;
```
- **Penjelasan masalah:** Saat pelanggan memiliki **lebih dari satu cicilan** di periode aktif (mis. tagihan Rp 100.000; Tx1 Rp 40.000 → sisa Rp 60.000; Tx2 Rp 60.000 → sisa Rp 0 `LUNAS`), jika Admin merevisi **Tx1** turun menjadi Rp 30.000 (`diff = -10.000`), `newBalance` benar (`Rp 10.000`), tetapi kolom `sisaTunggakan` **Tx1** ditulis sebagai `Rp 10.000` (`CICILAN`), padahal sisa saat Tx1 seharusnya Rp 70.000 sementara Tx2 tetap tercatat `sisa = 0` (`LUNAS`).
- **Penyebab teknis:** `newRemaining` pada periode aktif langsung disamakan dengan `newBalance`, mengabaikan adanya cicilan lain setelah transaksi yang direvisi.
- **Dampak terhadap aplikasi:** Saldo pelanggan di `DATA PELANGGAN!D` tetap akurat, tetapi cetakan/riwayat sisa tunggakan pada baris transaksi Tx1 menjadi menyesatkan saat audit kasir/pelanggan.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Gunakan `Math.max(0, oldRemaining - diff)` secara konsisten untuk kolom historis `sisaTunggakan` transaksi (`newRemaining`), sementara `DATA PELANGGAN!D` & `INPUT METER!J` tetap memakai `newBalance`. (Perhatikan juga penyesuaian `statusPembayaran` pada baris `PEMBAYARAN`.)
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-06` — Perhitungan `sudahDibayar` Tidak Langsung pada `revisiMeterPelanggan` & `batalCatatMeter`

- **Nama modul:** Revisi & Reset Meter
- **Lokasi file:** `Code.gs` (`1013`, `1229`)
- **Nama fungsi:** `revisiMeterPelanggan`, `batalCatatMeter`
- **Bukti kode:**
```js
// Code.gs:1013 & 1229
var sudahDibayar = Math.max(0, totalLama - sisaLama);
```
- **Penjelasan masalah:** Kedua fungsi menyimpulkan jumlah uang yang sudah dibayar pelanggan dari selisih `totalLama - sisaLama`, bukan dari pemeriksaan transaksi `RIWAYAT PEMBAYARAN` periode berjalan.
- **Penyebab teknis:** Optimasi lokal untuk menghindari pembacaan penuh `RIWAYAT PEMBAYARAN`.
- **Dampak terhadap aplikasi:** Selama `INPUT METER!I` dan `DATA PELANGGAN!D` konsisten, angkanya tepat. Namun jika seseorang pernah mengedit `DATA PELANGGAN!D` atau `INPUT METER!I` langsung di spreadsheet di luar aplikasi, perhitungan `sudahDibayar` dan pengecekan `OVERPAYMENT` bisa meleset.
- **Tingkat risiko:** **SEDANG**
- **Rekomendasi perbaikan:** Pertahankan logika saat ini hanya sebagai pemeriksaan cepat, atau cocokkan dengan jumlah pembayaran bersih aktif periode berjalan untuk pelanggan tersebut sebelum menerima revisi/reset meter.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-07` — `customers` & `meterRecords` Lokal Tidak Direkonsiliasi Bila Server Membatasi Nominal Pembayaran

- **Nama modul:** Frontend Pembayaran (`src/App.tsx`)
- **Lokasi file:** `src/App.tsx` (`4909–4979`)
- **Nama fungsi:** `handleProcessPayment`
- **Bukti kode:**
```ts
// src/App.tsx:4952-4969 (hanya memperbarui transactions & lastConfirmedPayment, tidak customers / meterRecords / pendingBalanceDraftRef)
if (result.status === 'synced') {
  const srv = result.serverData;
  const confirmedAmount = srv?.jumlahBayar !== undefined ? srv.jumlahBayar : bayar;
  const confirmedRemaining = srv?.sisaTunggakan !== undefined ? srv.sisaTunggakan : normalizedTx.sisaTunggakan;
  ...
  setTransactions(prev => prev.map(t => t.noTransaksi === txNo ? { ...t, ...syncedTx } : t));
  setLastConfirmedPayment(syncedTx);
```
- **Penjelasan masalah:** Jika perangkat lain baru saja membayar sebagian tagihan pelanggan sebelum pembayaran ini diproses, server akan membatasi `diterapkan = Math.min(diterima, tunggakanAwal)` dan mengembalikan `kembalian > 0` serta `sisaTunggakan` aktual. Frontend memperbarui popup & kwitansi, tetapi tidak menyinkronkan ulang `customers.tunggakan`, `meterRecords.sisaTagihan`, maupun `pendingBalanceDraftRef.current` dari respons server.
- **Penyebab teknis:** Update optimistis dilakukan dengan `computedSisa` lokal dan tidak dikoreksi pada cabang `result.status === 'synced'`.
- **Dampak terhadap aplikasi:** Saldo pelanggan di layar lokal sementara tampil berbeda dari server sampai sinkronisasi/pull berikutnya.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Saat `result.status === 'synced'` dan `srv?.sisaTunggakan !== undefined`, sinkronkan `customers.tunggakan`/`status`, `meterRecords.terbayar`/`sisaTagihan`/`status`, serta `pendingBalanceDraftRef.current` dari `srv.sisaTunggakan` dan `srv.jumlahBayar` (atau picu pull ringan bila `confirmedAmount !== bayar`).
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-08` — Bypass Validasi `NaN` pada `addCustomerApi` & `updateCustomerApi`

- **Nama modul:** Master Data Pelanggan
- **Lokasi file:** `Api.gs` (`2433–2438`, `2664–2666`)
- **Nama fungsi:** `addCustomerApi`, `updateCustomerApi`
- **Bukti kode:**
```js
// Api.gs:2433-2438
var rawMeterAwal = data.meterAwal !== undefined ? Number(data.meterAwal) : 0;
if (isFinite(rawMeterAwal) && rawMeterAwal < 0) {
  return { success: false, status: "error", message: "Meter awal tidak boleh negatif." };
}
var meterAwal = Math.max(0, Number(data.meterAwal) || 0);
var tunggakan = Math.max(0, Number(data.tunggakan) || 0);
```
- **Penjelasan masalah:** Jika request mengirim string non-numerik seperti `"abc"` untuk `meterAwal` atau `tunggakan`, `Number("abc")` menghasilkan `NaN`, kondisi `isFinite(NaN) && NaN < 0` bernilai `false`, lalu nilainya diam-diam diubah menjadi `0`.
- **Penyebab teknis:** Syarat validasi menolak angka negatif namun tidak menolak `!isFinite(...)`.
- **Dampak terhadap aplikasi:** Kesalahan input atau payload API tidak valid tidak ditolak dan dapat mereset `meterAwal`/`tunggakan` menjadi `0` secara diam-diam.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Tolak eksplisit bila nilai dikirim (bukan `undefined`/`null`/`""`) namun `!isFinite(Number(val)) || Number(val) < 0` di `addCustomerApi` dan `updateCustomerApi`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `ACC-09` — Ketergantungan Locale Indonesia (`;`) untuk Formula Google Sheets & Fallback Tarif `0`

- **Nama modul:** Setup, Formula Spreadsheet, & Pengaturan Tarif
- **Lokasi file:** `Setup.gs` (`290`), `Api.gs` (`2464–2472`, `2780`, `4034`), `Code.gs` (`986`, `1242`, `3285`)
- **Nama fungsi:** `setupSheetInputMeter`, `addCustomerApi`, `batalCatatMeter`, `pulihkanFormulaTunggakanLalu`, `revisiMeterPelanggan`, `updateCustomerApi`, `updateSettingsApi`
- **Bukti kode:** Semua formula memakai pemisah titik-koma (`;`), misalnya `=IFERROR(VLOOKUP(A2;'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)`. Selain itu, `Number(mCalcVals[3]) || Number(ambilSettings().settings.tarifDefault) || 0` akan mengganti tarif `0` dengan `tarifDefault`.
- **Penjelasan masalah:** Pada Google Sheets dengan **Locale United States** (default banyak akun Google), formula berpemisah `;` menghasilkan `#ERROR!`. Selain itu tarif `0` (jika pernah diinginkan) tidak dianggap nilai sah.
- **Penyebab teknis:** Formula disesuaikan untuk locale Indonesia tanpa catatan setup eksplisit.
- **Dampak terhadap aplikasi:** Instalasi baru di akun Google ber-locale Inggris dapat mengalami error formula pada seluruh baris `INPUT METER`.
- **Tingkat risiko:** **INFORMASI**
- **Rekomendasi perbaikan:** Tambahkan peringatan wajib di `README.md` agar **File > Settings > Locale** spreadsheet diatur ke **Indonesia** sebelum menjalankan `setupSemuaSheet`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

## Ringkasan Jujur Area yang Belum Diuji Secara Runtime

Laporan ini hanya membuktikan kondisi **dari pembacaan kode sumber**. Area berikut tetap **belum terverifikasi secara runtime nyata**:
- Eksekusi live Google Apps Script / Google Sheets (latensi PBKDF2 3.000 iterasi, konkurensi `LockService`, evaluasi formula riil di locale Indonesia).
- Pengujian E2E browser lintas peran (`admin`, `petugas`, `pencatat`), termasuk alur cicilan ganda, revisi/batal bayar, offline queue dengan foto, dan tutup periode.
- Header keamanan hosting produksi & perangkat fisik Android 9 / Android 14.

---

## Urutan Prioritas Perbaikan yang Direkomendasikan

1. **`ACC-01` (`TINGGI`)** — Kirim `periode` pada `processPayment` dan periksa kesesuaian periode untuk online maupun offline.
2. **`ACC-02` (`TINGGI`)** — Tambahkan validasi snapshot `expectedJumlahBayar` / `expectedMetode` pada `REVISI_BAYAR` & `BATAL_BAYAR` di maker-checker.
3. **`ACC-03` (`SEDANG`)** — Sinkronkan `INPUT METER!C` non-formula pada `revisiMeterPelanggan` & pulihkan rumus `E/G/I` pada `batalCatatMeter`.
4. **`ACC-04` (`SEDANG`)** — Gunakan periode aktif server pada `submitRevisionRequestApi_`, blokir konflik `REVISI`↔`RESET` `PENDING`, dan ganti `Math.random()` dengan `Utilities.getUuid()`.
5. **`ACC-05` (`SEDANG`)** — Gunakan `Math.max(0, oldRemaining - diff)` untuk `sisaTunggakan` historis pada `revisiPembayaranApi`.
6. **`ACC-07`, `ACC-08`, `ACC-09` (`RENDAH`/`INFORMASI`)** — Rekonsiliasi state lokal `customers`/`meterRecords` saat `diterapkan !== bayar`, tolak `NaN` pada `addCustomerApi`/`updateCustomerApi`, dan tambahkan catatan Locale Indonesia di `README.md`.
