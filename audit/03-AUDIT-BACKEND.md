# 03 — AUDIT BACKEND GOOGLE APPS SCRIPT

Dokumen ini memuat hasil audit menyeluruh terhadap 4 file backend Google Apps Script aktual:
- **Tahap 3:** `Api.gs` (4.747 baris) — **SELESAI**
- **Tahap 4:** `Code.gs` (2.754 baris) — **SELESAI**
- **Tahap 5:** `Setup.gs` (761 baris) — **SELESAI**
- **Tahap 6:** `Migrasi.gs` (410 baris) — **SELESAI**

---

## BAGIAN I — AUDIT `Api.gs` (TAHAP 3)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Cakupan Baris:** `Api.gs:1–4747` (**100% file diperiksa** — gabungan Tahap 2 & Tahap 3).
- **Jumlah Temuan `Api.gs` (Tahap 3):** **14 temuan** — `0 KRITIS`, `3 TINGGI`, `6 SEDANG`, `4 RENDAH`, `1 INFORMASI`. *(Catatan: temuan autentikasi/sesi/RBAC `Api.gs` tercatat terpisah di `audit/02-AUTENTIKASI-KEAMANAN.md` sebagai `T2-01`–`T2-03`, `T2-06`, `T2-09`, `T2-10`, `T2-11`.)*

### 1. Ringkasan Arsitektur `Api.gs`

| Komponen | Lokasi | Catatan |
|---|---|---|
| `doGet(e)` | `Api.gs:31–69` | Hanya menerima `action=ping`; seluruh aksi data via GET ditolak |
| `doPost(e)` | `Api.gs:71–526` | JSON parse → login (luar lock) → cek format/sesi UUID → fast-path read (luar lock) → `LockService.waitLock(25000)` → dispatcher tulis → `clearAllDataCache_` & `naikkanDataVersion_` → `tulisAudit_` |
| `cekPeriodeSesuaiServer` | `Api.gs:530–550` | Guard periode untuk `saveMeter` *(lihat `T3-10`)* |
| `safeCell_` | `Api.gs:552–557` | Anti *CSV/formula injection* |
| `ambilFotoMeterApi_` | `Api.gs:619–723` | Otorisasi file ID Drive terhadap kolom K `INPUT METER` / `ARSIP METER *` (admin), batas 512 KB, deteksi MIME bytes |
| CRUD Pelanggan | `Api.gs:2278–2585` | `addCustomerApi`, `deleteCustomerApi`, `updateCustomerApi` *(lihat `T3-04`)* |
| Sinkronisasi Massal | `Api.gs:2591–3095` | `sinkronkanSemuaDataDariApp` (`append-missing` & `replace-master`) *(lihat `T3-01`, `T3-02`)* |
| Backup Drive & Redaksi | `Api.gs:3097–3174` | `bersihkanBackupDriveLama_`, `bersihkanSheetUsersPadaBackup_` *(lihat `T3-09`)* |
| Pengaturan | `Api.gs:3307–3434` | `ambilSettings`, `updateSettingsApi` (membekukan tarif baris tercatat sebelum ubah `B1`) |
| Pengajuan Revisi (*Maker-Checker*) | `Api.gs:3479–4004` | `submitRevisionRequestApi_`, `approveRevisionRequestApi_`, `rejectRevisionRequestApi_` *(lihat `T3-03`, `T3-08`)* |
| Transaksi, Arsip, `getAllData` | `Api.gs:4006–4539` | Filtering per role, cache `< 95 KB`, riwayat 3 bulan default *(lihat `T3-05`, `T3-06`)* |
| Audit Log API | `Api.gs:4541–4637` | `ambilAuditLogsApi_` (filter aksi/entity/search, maks 500) *(lihat `T3-12`)* |
| `onEdit` & Reset Admin Darurat | `Api.gs:4639–4745` | `onEdit`, `resetPasswordAdminDarurat`, `jalankanResetAdminDarurat` *(lihat `T3-07`, `T3-13`)* |

---

### 2. Daftar Temuan Tahap 3 (`Api.gs`)

#### T3-01 — Risiko *Partial Write* & Pengurangan Tunggakan Tidak Aman pada `append-missing`
1. **ID Temuan:** `T3-01`
2. **Nama Modul:** Sinkronisasi Massal (`syncAllData` / `append-missing`)
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:2785–2994` (khususnya `2934–2993`)
5. **Nama Fungsi:** `sinkronkanSemuaDataDariApp`
6. **Bukti Kode:**
   ```js
   // Api.gs:2934-2939
   if (cleanM !== "DIBATALKAN" && cleanM !== "PENYESUAIAN" && cleanM !== "REVISI METER" && cleanM !== "REVISI PEMBAYARAN" && bayarVal > 0) {
     var txCustKeySync = String(t.idPelanggan || "").trim().toUpperCase();
     if (txCustKeySync && preExistingCustKeys[txCustKeySync]) {
       activePaymentsByCustKey[txCustKeySync] = (activePaymentsByCustKey[txCustKeySync] || 0) + bayarVal;
     }
   }
   ```
   ```js
   // Api.gs:2974-2978
   var oldTunggakanDeduct = Math.max(0, Number(custRowsDeduct[dr][3]) || 0);
   var nextTunggakanDeduct = Math.max(0, oldTunggakanDeduct - activePaymentsByCustKey[dIdKey]);
   ```
7. **Penjelasan Masalah:**
   - Dalam mode `append-missing`, setiap transaksi baru dalam array `transactions` milik pelanggan lama langsung mengurangi kolom `Tunggakan` di `DATA PELANGGAN`, **tanpa memeriksa apakah transaksi berasal dari periode aktif** atau apakah pembayarannya sudah pernah tercermin pada saldo tunggakan server.
   - Tidak memanggil validasi periode maupun batas nominal positif (`bayarVal` hanya dibaca `Number(t.jumlahBayar) || 0`, tanpa cek `<= oldTunggakanDeduct` atau `Math.floor`).
   - Penulisan berurutan ke 5 sheet (`SETTING` → `DATA PELANGGAN` → `INPUT METER` → `RIWAYAT PEMBAYARAN` → `PEMBAYARAN` → update `DATA PELANGGAN`/`INPUT METER`) tidak memiliki rollback jika gagal/timeout di tengah (misalnya saat `buildInputMeterSyncRow_` mengunggah foto Drive di `Api.gs:2618`).
8. **Penyebab Teknis:** Mode `append-missing` menerima dump mentah array dari klien dan menulis langsung ke banyak sheet tanpa *staging/validation* saldo terlebih dahulu.
9. **Dampak:** Risiko **saldo tunggakan berkurang ganda / salah** jika file JSON historis atau transaksi dengan `noTransaksi` berbeda diimpor lalu disinkronkan via `append-missing`, serta risiko *partial write* bila timeout.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Validasi seluruh `transactions` (`bayarVal > 0`, integer, bulan cocok periode aktif) sebelum menulis baris apa pun; tolak transaksi historis agar tidak memotong tunggakan aktif, dan simpan foto Drive sebelum memodifikasi sheet.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-02 — `replace-master` Mengosongkan `DATA PELANGGAN` & `INPUT METER` Sebelum Upload Foto/Validasi Selesai & Risiko Hapus Foto Lama
1. **ID Temuan:** `T3-02`
2. **Nama Modul:** Sinkronisasi Massal (`syncAllData` / `replace-master`)
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:3010–3070`, `Api.gs:2617–2622`
5. **Nama Fungsi:** `sinkronkanSemuaDataDariApp`, `buildInputMeterSyncRow_`
6. **Bukti Kode:**
   ```js
   // Api.gs:3013 & 3038
   sheetPelanggan.getRange(2, 1, lastCustomerRow - 1, 5).clearContent();
   ...
   sheetInput.getRange(2, 1, lastInputRow - 1, 11).clearContent();
   ...
   var mRows = validMeters.map(function(rec, mIdx) {
     return buildInputMeterSyncRow_(mIdx + 2, rec, ...); // upload Drive di dalam loop!
   });
   ```
7. **Penjelasan Masalah:**
   - Kedua sheet master dibersihkan (`clearContent()`) **sebelum** baris baru (`mRows`) selesai dibangun dan foto inline `data:image/` diunggah ke Google Drive satu per satu.
   - Bila eksekusi GAS melewati batas waktu (6 menit) atau gagal di tengah loop foto, sheet live tertinggal **kosong atau terisi sebagian**. *(Ada backup Drive sebelum mulai di `Api.gs:2706`, tetapi memulihkan produksi tetap butuh intervensi manual.)*
   - Setelah menulis ulang, loop pembersihan (`Api.gs:3051–3068`) menghapus semua foto lama di Drive yang ID-nya tidak ada di `mRows` — jika ada record meter yang gagal ikut ditulis/id berbeda format, foto bukti lama bisa terhapus permanen.
8. **Penyebab Teknis:** Urutan operasi *clear-then-build* alih-alih *build-then-swap*.
9. **Dampak:** Risiko **downtime / kehilangan data operasional live** sementara dan hilangnya foto bukti bila proses gagal di tengah atau daftar meter tidak lengkap.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Bangun seluruh `cRows` dan `mRows` (termasuk unggah foto Drive) **sebelum** menjalankan `clearContent()`, dan hanya hapus foto lama yang benar-benar digantikan setelah `setValues` & `SpreadsheetApp.flush()` sukses.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(risiko timeout nyata tergantung jumlah foto inline: PERLU PENGUJIAN RUNTIME)*.

---

#### T3-03 — `approveRevisionRequestApi_` Rentan *Partial Write* & Bypass `allowClosedPeriod` Otomatis
1. **ID Temuan:** `T3-03`
2. **Nama Modul:** Persetujuan Revisi (*Maker-Checker*)
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:3853–3918`
5. **Nama Fungsi:** `approveRevisionRequestApi_`
6. **Bukti Kode:**
   ```js
   // Api.gs:3854
   var combinedReason = "[Disetujui Admin " + adminName + " | Ajuan " + existingObj.pemohonNama + "]: " + existingObj.alasan;
   ...
   // Api.gs:3883 & 3890
   allowClosedPeriod: combinedReason.length >= 15
   ...
   batalkanPembayaran(existingObj.targetId, combinedReason, session, combinedReason.length >= 15);
   ```
   ```js
   // Api.gs:3912-3917 (dijalankan SETELAH execRes berhasil!)
   sheet.getRange(foundRow, 13, 1, 4).setNumberFormat("@").setValues([["APPROVED", ...]]);
   ```
7. **Penjelasan Masalah:**
   - **Bypass `allowClosedPeriod`:** Karena prefix `"[Disetujui Admin ... | Ajuan ...]: "` selalu melebihi 30 karakter, ekspresi `combinedReason.length >= 15` **selalu bernilai `true`**, sehingga syarat alasan substantif minimal 15 karakter untuk mengoreksi/membatalkan transaksi periode tertutup menjadi tidak efektif.
   - ***Partial write* status ajuan:** Data utama (meter/pembayaran) dimodifikasi terlebih dahulu, baru kemudian status baris `PENGAJUAN_REVISI` diubah ke `"APPROVED"`. Bila timeout/error terjadi di antara kedua langkah, status tetap `"PENDING"` walaupun perubahan sudah terjadi (untuk `RESET_METER` / `BATAL_BAYAR`, ini membuka risiko eksekusi ulang atau error state).
8. **Penyebab Teknis:** Evaluasi panjang string dilakukan pada `combinedReason` yang sudah diberi prefix panjang (bukan `existingObj.alasan`), serta tidak ada penanda status transisi `"PROCESSING"`.
9. **Dampak:** Pelonggaran kontrol audit untuk perubahan periode tertutup dan potensi inkonsistensi status ajuan vs data utama.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Evaluasi `allowClosedPeriod` berdasarkan `existingObj.alasan.trim().length >= 15` (atau flag eksplisit dari Admin), dan terapkan mekanisme penandaan idempoten/cek ulang state sebelum menyetujui.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-04 — Koersi `NaN` Menjadi `0` di CRUD Pelanggan & Hapus Foto Drive Sebelum `deleteRow`
1. **ID Temuan:** `T3-04`
2. **Nama Modul:** Manajemen Pelanggan
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:2284–2289`, `2433–2440`, `2515–2519`
5. **Nama Fungsi:** `addCustomerApi`, `deleteCustomerApi`, `updateCustomerApi`
6. **Bukti Kode:**
   ```js
   // Api.gs:2515-2519
   if (data.meterAwal !== undefined && isFinite(Number(data.meterAwal)) && Number(data.meterAwal) < 0) {
     return { success: false, status: "error", message: "Meter awal tidak boleh negatif." };
   }
   var nextMeterAwal = data.meterAwal !== undefined ? Math.max(0, Number(data.meterAwal) || 0) : before.meterAwal;
   var nextTunggakan = data.tunggakan !== undefined ? Math.max(0, Number(data.tunggakan) || 0) : before.tunggakan;
   ```
   ```js
   // Api.gs:2435-2439
   if (oldFotoRef && typeof hapusFotoMeterDrive_ === "function") {
     hapusFotoMeterDrive_(oldFotoRef);
   }
   sheetInput.deleteRow(meterRow);
   ```
7. **Penjelasan Masalah:**
   - Pada `addCustomerApi` dan `updateCustomerApi`, nilai non-numerik (mis. `"abc"` atau `NaN`) tidak lolos pengecekan `isFinite(...)`, sehingga tidak ditolak dan diam-diam berubah menjadi **`0`** — pada `updateCustomerApi` ini dapat **mengosongkan tunggakan atau mereset meter awal menjadi 0**.
   - Pada `deleteCustomerApi`, `hapusFotoMeterDrive_` dipanggil *sebelum* `sheetInput.deleteRow(meterRow)`. Bila `deleteRow` gagal, foto sudah terhapus.
8. **Penyebab Teknis:** Validasi menggunakan `isFinite(x) && x < 0` alih-alih `!isFinite(x) || x < 0`.
9. **Dampak:** Risiko korupsi angka saldo/tunggakan dari payload cacat dan risiko foto bukti hilang saat hapus baris gagal.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tolak eksplisit bila `!isFinite(num) || num < 0` untuk `meterAwal` dan `tunggakan`; pindahkan `hapusFotoMeterDrive_` setelah `deleteRow` & `SpreadsheetApp.flush()` sukses.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-05 — Operator `||` pada Nilai Numerik & Batas Cache `95 KB` pada `ambilSemuaData`
1. **ID Temuan:** `T3-05`
2. **Nama Modul:** Pembacaan Data & Performa Cache
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:4214–4219`, `4468–4472`, `4531–4535`
5. **Nama Fungsi:** `ambilArchivedReports_`, `ambilSemuaData`
6. **Bukti Kode:**
   ```js
   // Api.gs:4468-4472
   var mPemakaian = Number(mData[j][4]) || Math.max(0, mKini - mLalu);
   var mTarif = Number(mData[j][5]) || tarif;
   var mBiayaAir = Number(mData[j][6]) || (mPemakaian * mTarif);
   var mTunggakanLalu = Number(mData[j][7]) || 0;
   var mTotalTagihan = Number(mData[j][8]) || (mBiayaAir + mTunggakanLalu);
   ```
   ```js
   // Api.gs:4533-4535
   if (serialized.length < 95000) {
     CacheService.getScriptCache().put(cacheKey, serialized, ALL_DATA_CACHE_TTL);
   }
   ```
7. **Penjelasan Masalah:**
   - Penggunaan `||` untuk nilai numerik menganggap `0` sebagai *falsy* dan menggantinya dengan fallback. Bila nilai sel `INPUT METER` atau `ARSIP METER` berbeda atau dikoreksi menjadi `0`, API bisa mengembalikan nilai turunan yang berbeda dari sheet.
   - `CacheService` Google Apps Script membatasi 100 KB per entri, sehingga `getAllData` berhenti di-cache sama sekali saat payload mencapai ≥ 95 KB (kira-kira beberapa ratus pelanggan + transaksi 3 bulan).
8. **Penyebab Teknis:** Pola fallback JS lama (`||`) dan batas keras `CacheService`.
9. **Dampak:** Risiko selisih angka jika sel bernilai `0` secara eksplisit, serta degradasi performa login/pull ketika basis data membesar.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Gunakan pengecekan `raw !== "" && raw !== null && raw !== undefined && isFinite(Number(raw))`; untuk skala besar, pertimbangkan cache terkompresi/chunked atau endpoint paginasi.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(ukuran payload nyata saat produksi: PERLU PENGUJIAN RUNTIME)*.

---

#### T3-06 — `rolloverPeriod` Tidak Menaikkan `dataVersion` di `doPost` & Pembersihan Cache Terbatas
1. **ID Temuan:** `T3-06`
2. **Nama Modul:** Sinkronisasi Versi Data & Cache
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:481–486`, `4145–4158`
5. **Nama Fungsi:** `doPost`, `clearAllDataCache_`
6. **Bukti Kode:**
   ```js
   // Api.gs:483-485
   if (!res.alreadyProcessed && !res.alreadyExists) {
     res.dataVersion = action === "rolloverPeriod" ? getDataVersion_() : naikkanDataVersion_();
   }
   ```
7. **Penjelasan Masalah:** `doPost` sengaja menyerahkan penaikan `dataVersion` aksi `rolloverPeriod` ke fungsi `eksekusiTutupPeriode` di `Code.gs` (akan diverifikasi silang pada **Tahap 4**). Selain itu, `clearAllDataCache_` (`Api.gs:4145–4158`) hanya menghapus kunci cache `""` (`false`/`true`) dan periode aktif, tidak menghapus kunci cache `periodeFilter` spesifik bulan lain.
8. **Penyebab Teknis:** Menghindari kenaikan ganda `dataVersion` bila `eksekusiTutupPeriode` sudah menaikkannya.
9. **Dampak:** **Terkonfirmasi aman untuk `rolloverPeriod`** pada Tahap 4: `eksekusiTutupPeriode` (`Code.gs:2073–2078`) memang memanggil `clearAllDataCache_()` dan `naikkanDataVersion_()`. Risiko tersisa hanya pembersihan kunci cache `periodeFilter` bulan selain periode aktif.
10. **Tingkat Risiko:** **RENDAH** *(diturunkan dari SEDANG setelah verifikasi silang `Code.gs:2073–2078`; sisa isu hanya cakupan `clearAllDataCache_`)*.
11. **Rekomendasi Perbaikan:** Pertahankan penaikan versi di `eksekusiTutupPeriode`; pertimbangkan invalidasi cache lintas filter periode bila data historis direvisi.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(verifikasi silang Tahap 4 selesai)*.

---

#### T3-07 — `onEdit` Memakai Lock & Tidak Membersihkan Cache Role `AIR_ROLE_`
1. **ID Temuan:** `T3-07`
2. **Nama Modul:** Trigger Spreadsheet & Cache Role
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:772, 4639–4650`
5. **Nama Fungsi:** `onEdit`, `getCurrentUserAuthState_`
6. **Bukti Kode:** `onEdit(e)` hanya memanggil `clearAllDataCache_()` dan `naikkanDataVersion_()`, tidak memeriksa apakah sheet yang diedit adalah `USERS`.
7. **Penjelasan Masalah:** Jika pemilik spreadsheet mengubah role atau menghapus akun langsung di tab `USERS`, cache `AIR_ROLE_` tetap valid hingga 45 detik (`USER_ROLE_CACHE_TTL_SECONDS = 45`). Selain itu, `onEdit` berjalan pada setiap ketikan sel dan berebut `ScriptLock` dengan request API (meski memakai `tryLock(3000)` sehingga tidak memblokir lama).
8. **Penyebab Teknis:** Implementasi `onEdit` generik untuk invalidasi cache data.
9. **Dampak:** Delay hingga 45 detik untuk pencabutan akses setelah edit manual sheet `USERS`.
10. **Tingkat Risiko:** **SEDANG** *(dampak praktis rendah–sedang)*.
11. **Rekomendasi Perbaikan:** Jika `e.range.getSheet().getName() === "USERS"`, hapus juga `AIR_ROLE_` untuk username terkait (atau bersihkan cache user pada baris yang diedit).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-08 — `submitRevisionRequestApi_` Memercayai `dataLama` & `namaPelanggan` dari Klien dan ID Acak Lemah
1. **ID Temuan:** `T3-08`
2. **Nama Modul:** Pengajuan Revisi (*Maker-Checker*)
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:3696–3736, 3770–3771`
5. **Nama Fungsi:** `submitRevisionRequestApi_`
6. **Bukti Kode:**
   - `Api.gs:3696`: `var dataLama = stripDataImages_(safeParseJsonObj_(data && data.dataLama));`
   - `Api.gs:3770`: `var idAjuan = requestedId || ("REV-" + ... + "-" + Math.random().toString(36).slice(2, 6).toUpperCase());`
   - `Api.gs:3771`: `var namaPelanggan = String((data && data.namaPelanggan) || "").trim();`
7. **Penjelasan Masalah:**
   - Snapshot `dataLama` dan `namaPelanggan` diambil dari payload klien, bukan dari pembacaan aktual sheet server.
   - Validasi `"Data baru identik dengan data lama"` (`Api.gs:3714, 3733`) dapat dikelabui bila klien mengirim `dataLama` yang usang atau dimanipulasi.
   - Fallback `idAjuan` hanya memakai 4 karakter base36 (`Math.random()`).
8. **Penyebab Teknis:** Penghematan kode untuk tidak memetakan ulang baris sumber ke objek `dataLama`.
9. **Dampak:** Integritas tampilan perbandingan *before/after* bagi Admin pada UI persetujuan revisi berpotensi tidak mencerminkan kondisi server aktual.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Bentuk `dataLama` dan `namaPelanggan` langsung dari baris sheet server (`INPUT METER` / `RIWAYAT PEMBAYARAN`), dan gunakan `Utilities.getUuid()` untuk fallback `idAjuan`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-09 — Fallback Pencarian Backup Global `DriveApp.searchFiles` Lintas Spreadsheet
1. **ID Temuan:** `T3-09`
2. **Nama Modul:** Manajemen Backup Google Drive
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:3120–3135, 3155`
5. **Nama Fungsi:** `bersihkanBackupDriveLama_`
6. **Bukti Kode:**
   ```js
   // Api.gs:3133-3135
   if (!usedParentFolders) {
     collectFromIter(DriveApp.searchFiles("title contains 'BACKUP_AIR_' and trashed = false"));
   }
   ```
7. **Penjelasan Masalah:** Jika `getParents()` gagal atau tidak mengembalikan folder induk, rotasi backup mencari seluruh file `BACKUP_AIR_` di akun Google dan dapat memindahkannya ke Trash (`b.file.setTrashed(true)`).
8. **Penyebab Teknis:** Strategi fallback agar pembersihan tetap jalan bila file berada di root/tanpa parent terbaca.
9. **Dampak:** Jika lebih dari satu spreadsheet AMS (mis. produksi + staging) berbagi akun Google yang sama, backup spreadsheet lain berisiko terhapus ke Trash.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Batalkan pembersihan otomatis bila folder induk tidak teridentifikasi (fail-safe) atau sertakan Spreadsheet ID unik pada nama file backup.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-10 — `cekPeriodeSesuaiServer` *Fail-Open* Tanpa Sheet `SETTING` & Skip Cek Periode Jika Kosong di `syncAllData`
1. **ID Temuan:** `T3-10`
2. **Nama Modul:** Validasi Periode Aktif
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:539–540, 2688–2697`
5. **Nama Fungsi:** `cekPeriodeSesuaiServer`, `sinkronkanSemuaDataDariApp`
6. **Bukti Kode:**
   - `Api.gs:540`: `if (!sheetSetting) return null;` (mengizinkan lanjut).
   - `Api.gs:2690`: `if (settings.periodeAktif && cleanPeriode !== serverPeriode)` (cek dilewati bila `settings.periodeAktif` kosong).
7. **Penjelasan Masalah:** Pada dua titik tersebut, kondisi tak terduga/kosong diperlakukan permisif (*fail-open*).
8. **Penyebab Teknis:** Menghindari error keras bila setting awal belum lengkap.
9. **Dampak:** Risiko data periode lain masuk jika `settings.periodeAktif` tidak disertakan pada panggilan `syncAllData` atau sheet `SETTING` bermasalah.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Ubah menjadi *fail-closed* (kembalikan error bila sheet `SETTING` tidak ada atau `settings.periodeAktif` kosong pada mode `replace-master`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-11 — Ekspos Pesan Error Internal (`errExec.toString()`, `errBackup`) & Refleksi `action`
1. **ID Temuan:** `T3-11`
2. **Nama Modul:** Penanganan Error API
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:451, 2095, 2715, 3899`
5. **Nama Fungsi:** `doPost`, `resetAllDataApi_`, `sinkronkanSemuaDataDariApp`, `approveRevisionRequestApi_`
6. **Bukti Kode:** `res = { ..., message: "Gagal mengeksekusi pengajuan revisi: " + errExec.toString() }` (`Api.gs:3899`); `"Action POST tidak valid: " + action` (`Api.gs:451`).
7. **Penjelasan Masalah:** Pesan exception internal GAS dikirim langsung ke respons API.
8. **Penyebab Teknis:** Kemudahan debugging.
9. **Dampak:** Dapat membocorkan informasi teknis internal (nama sheet, quota error, atau detail API Apps Script) ke klien.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Log detail exception lewat `console.error(...)` dan kembalikan pesan generik terstruktur untuk klien.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-12 — Pemindaian Penuh Sheet pada `ambilAuditLogsApi_` & `ambilFotoMeterApi_` (Admin)
1. **ID Temuan:** `T3-12`
2. **Nama Modul:** Skalabilitas Backend
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:659–681, 4554–4565`
5. **Nama Fungsi:** `ambilFotoMeterApi_`, `ambilAuditLogsApi_`
6. **Bukti Kode:** `var rows = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();` (`Api.gs:4556`); loop `ss.getSheets()` untuk seluruh `ARSIP METER *` (`Api.gs:660–675`).
7. **Penjelasan Masalah:** Seiring bertambahnya tahun operasi, kedua fungsi membaca semakin banyak sel setiap kali cache miss.
8. **Penyebab Teknis:** Google Sheets tidak memiliki indeks basis data bawaan.
9. **Dampak:** Potensi lambat/timeout pada instalasi jangka panjang dengan puluhan ribu baris log atau puluhan arsip bulanan.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Untuk `AUDIT_LOG`, baca hanya *N* baris terakhir saat tidak memakai pencarian global, dan arsipkan log tahunan.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-13 — Pemakaian `namaLengkap` (Non-Unik) & Fungsi `jalankanResetAdminDarurat` di File API
1. **ID Temuan:** `T3-13`
2. **Nama Modul:** Jejak Operasional & Pemeliharaan
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:282, 306, 4743–4745`
5. **Nama Fungsi:** `doPost` (`saveMeter`, `processPayment`), `jalankanResetAdminDarurat`
6. **Bukti Kode:** `Api.gs:4743–4745`: helper sementara untuk mengetik password Admin darurat di editor Apps Script.
7. **Penjelasan Masalah:** Bila dua akun memiliki `namaLengkap` sama, pencatatan nama di sheet `INPUT METER` bisa ambigu (walau `AUDIT_LOG` dan kolom L `RIWAYAT PEMBAYARAN` tetap mencatat `username`). Pada `jalankanResetAdminDarurat`, terdapat risiko human error jika pemilik lupa menghapus password setelah eksekusi lalu melakukan copy-paste kode.
8. **Penyebab Teknis:** Desain keterbacaan sheet & utilitas darurat.
9. **Dampak:** Rendah (tidak diekspos ke API publik).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Pertahankan `username` di `AUDIT_LOG` dan tambahkan pengingat untuk segera mengosongkan parameter `jalankanResetAdminDarurat`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T3-14 — Kekuatan Implementasi `Api.gs` yang Terbukti Baik
1. **ID Temuan:** `T3-14`
2. **Nama Modul:** Backend API
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:31–58, 145–205, 207–525, 552–557, 2409–2425, 3380–3383, 4069–4087, 4346–4394`
5. **Nama Fungsi:** `doGet`, `doPost`, `safeCell_`, `deleteCustomerApi`, `updateSettingsApi`, `ambilTransaksiPerBulan`, `finalizeAllDataForSession_`
6. **Bukti Kode:** Fast-path read di luar `LockService`, lock 25s dengan `finally releaseLock()`, sanitasi formula `safeCell_`, pembekuan tarif sebelum ubah `SETTING!B1`, proteksi hapus pelanggan bertransaksi/tunggakan, filter ketat per role (`pencatat` tidak menerima transaksi; `petugas` dibatasi periode aktif & pengajuan sendiri).
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai praktik baik yang wajib dipertahankan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Memperkuat keandalan operasional dan isolasi data dasar.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan pada perbaikan selanjutnya.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## BAGIAN II — AUDIT `Code.gs` (TAHAP 4)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Cakupan Baris:** `Code.gs:1–2754` (**100% file diperiksa**).
- **Jumlah Temuan `Code.gs` (Tahap 4):** **12 temuan** — `0 KRITIS`, `1 TINGGI`, `5 SEDANG`, `5 RENDAH`, `1 INFORMASI`.
- **Resolusi Verifikasi Silang `T3-06`:** `eksekusiTutupPeriode` (`Code.gs:2073–2078`) **terbukti** memanggil `clearAllDataCache_()` dan `naikkanDataVersion_()`, sehingga pengecualian kenaikan ganda di `Api.gs:484` benar. *(Catatan: cakupan `clearAllDataCache_` yang hanya menghapus periode aktif tetap tercatat pada `T3-06` dengan risiko diturunkan ke **RENDAH**.)*

### 1. Ringkasan Arsitektur `Code.gs`

| Komponen | Lokasi | Catatan |
|---|---|---|
| `onOpen()` & Konstanta | `Code.gs:18–53` | Menu `💧 AIR System`, `FOTO_ROOT_FOLDER_NAME`, batas foto 400 KB, header `AUDIT_LOG` |
| Helper Tanggal, Periode & Audit | `Code.gs:55–465` | `cekPeriodeTransaksiTertutup_`, `sanitizeAuditPayload_`, `sinkronkanStatusPelanggan`, `tanggalDariKlien` |
| Validasi & Penyimpanan Foto Drive | `Code.gs:467–552` | Cek *magic bytes* JPEG/PNG/WebP, akses `PRIVATE`, `hapusFotoMeterDrive_` *(lihat `T4-02`, `T4-07`)* |
| `catatMeterPelanggan` | `Code.gs:572–720` | Simpan meter + rollback foto baru bila `setValue` gagal |
| `revisiMeterPelanggan` | `Code.gs:722–968` | Revisi meter, bekukan tarif, log `REVISI METER` *(lihat `T4-02`, `T4-08`)* |
| `batalCatatMeter` | `Code.gs:970–1056` | Reset meter ke belum input, pulihkan formula *(lihat `T4-02`, `T4-05`, `T4-10`)* |
| `prosesPembayaran` | `Code.gs:1058–1269` | Idempotency `TRX-*`, self-healing saldo, guard periode offline *(lihat `T4-08`, `T4-11`)* |
| `sinkronkanBarisArsipTransaksi_` | `Code.gs:1272–1308` | Sinkronisasi revisi/batal ke `ARSIP TRANSAKSI *` |
| `revisiPembayaranApi` | `Code.gs:1310–1546` | Revisi nominal/metode tanpa menimpa kolom H kasir asli *(lihat `T4-01`, `T4-10`)* |
| `batalkanPembayaran` | `Code.gs:1548–1715` | Void kas & kembalikan tunggakan *(lihat `T4-01`)* |
| `rekonsiliasiKas` | `Code.gs:1717–1855` | Penyesuaian kas periode aktif & batas toleransi `B9` *(lihat `T4-03`)* |
| `arsipkanPeriode` & `eksekusiTutupPeriode` | `Code.gs:1908–2096` | Cek `PENDING`, arsip dulu, batch write, `SETTING!B3` terakhir, `naikkanDataVersion_` *(lihat `T4-04`)* |
| Dialog Menu Spreadsheet | `Code.gs:2150–2448` | `dialogInputMeter`, `dialogRevisiMeter`, `dialogBatalCatatMeter`, `dialogPembayaran`, `dialogRevisiPembayaran`, `dialogRekonsiliasiKas` *(lihat `T4-06`, `T4-09`)* |
| Pemulihan Formula, Reset & Bersih Foto Arsip | `Code.gs:2455–2752` | `pulihkanFormulaTunggakanLalu`, `pulihkanFormulaTarif_`, `resetSemuaDataOperasional_`, `bersihkanFotoArsipLama_` *(lihat `T4-02`, `T4-05`)* |

---

### 2. Daftar Temuan Tahap 4 (`Code.gs`)

#### T4-01 — *Partial Write* & *Premature Idempotency Lock* pada `revisiPembayaranApi` dan `batalkanPembayaran`
1. **ID Temuan:** `T4-01`
2. **Nama Modul:** Revisi & Pembatalan Pembayaran
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:1456–1503`, `Code.gs:1590–1592`, `Code.gs:1630–1682`
5. **Nama Fungsi:** `revisiPembayaranApi`, `batalkanPembayaran`
6. **Bukti Kode:**
   ```js
   // Code.gs:1456-1464 (revisiPembayaranApi)
   sheetRiwayat.getRange(rowRiwayat, 5, 1, 3).setValues([[jumlahBaru, newRemaining, newMethod]]);
   sheetRiwayat.getRange(rowRiwayat, 11).setValue(amanSel_(nextCatatan));
   if (revPayCache && revPayCacheKey) {
     try { revPayCache.put(revPayCacheKey, "1", 21600); } catch (eRevCachePut) {}
   }
   if (sheetPembayaran && paymentRow !== -1) { ... } // baru ditulis SETELAHNYA
   // DATA PELANGGAN (:1477), INPUT METER (:1489), ARSIP TRANSAKSI (:1496) ditulis paling akhir
   ```
   ```js
   // Code.gs:1630-1638 (batalkanPembayaran)
   sheetRiwayat.getRange(rRow, 7).setValue("DIBATALKAN");
   sheetRiwayat.getRange(rRow, 11).setValue(amanSel_(nextCatatan));
   // PEMBAYARAN (:1638), DATA PELANGGAN (:1656), INPUT METER (:1667), ARSIP (:1677) ditulis sesudahnya
   ```
7. **Penjelasan Masalah:**
   - Pada `revisiPembayaranApi`, baris `RIWAYAT PEMBAYARAN` (termasuk tag `[id:requestKey]`) dan cache idempotensi `AIR_REVPAY_<key>` (TTL 6 jam) ditulis **sebelum** `PEMBAYARAN`, `DATA PELANGGAN`, `INPUT METER`, dan `ARSIP TRANSAKSI` diperbarui.
   - Pada `batalkanPembayaran`, status `"DIBATALKAN"` di `RIWAYAT PEMBAYARAN` ditulis **sebelum** tunggakan di `DATA PELANGGAN` dikembalikan.
   - Bila terjadi error/timeout Apps Script di antara langkah penulisan tersebut, retry dengan ID yang sama langsung mengembalikan `{ success: true, alreadyProcessed: true }` (dari `revPayCache` / cek `alreadyCancelled` di `:1590`) tanpa *self-healing* saldo seperti yang dimiliki `prosesPembayaran`.
8. **Penyebab Teknis:** Urutan tulis menempatkan catatan riwayat dan penanda idempotensi di awal, alih-alih setelah seluruh sheet operasional selesai ditulis dan di-`flush()`.
9. **Dampak:** Risiko **inkonsistensi permanen antara riwayat transaksi dan saldo tunggakan pelanggan** (`DATA PELANGGAN` / `PEMBAYARAN` / `INPUT METER` tertinggal pada nilai lama) yang tersamar sebagai transaksi sukses saat retry.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Pindahkan `revPayCache.put(...)` ke **setelah** seluruh penulisan sheet dan `SpreadsheetApp.flush()` sukses; perbarui `DATA PELANGGAN`, `PEMBAYARAN`, dan `INPUT METER` sebelum menandai `[id:requestKey]`/`DIBATALKAN` final di `RIWAYAT PEMBAYARAN` (atau tambahkan *self-healing* rekonsiliasi saldo saat retry).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(skenario timeout tengah eksekusi: PERLU PENGUJIAN RUNTIME)*.

---

#### T4-02 — Hapus Foto Google Drive Sebelum Pembaruan/Penghapusan Sel & Sheet
1. **ID Temuan:** `T4-02`
2. **Nama Modul:** Manajemen Foto Google Drive
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:539–552`, `890–895`, `1030–1034`, `2599–2611`, `2685–2696`
5. **Nama Fungsi:** `hapusFotoMeterDrive_`, `revisiMeterPelanggan`, `batalCatatMeter`, `resetSemuaDataOperasional_`, `bersihkanFotoArsipLama_`
6. **Bukti Kode:**
   ```js
   // Code.gs:892-894 (revisiMeterPelanggan)
   var oldFotoClear = sheetInput.getRange(row, 11).getValue();
   hapusFotoMeterDrive_(oldFotoClear);
   sheetInput.getRange(row, 11).setValue("");
   ```
   ```js
   // Code.gs:2688-2694 (bersihkanFotoArsipLama_)
   hapusFotoMeterDrive_(ref);
   photoVals[r][0] = "";
   ...
   photoRange.setValues(photoVals); // dijalankan SETELAH loop hapus Drive
   ```
7. **Penjelasan Masalah:** Pada empat jalur penghapusan foto (`revisiMeterPelanggan` saat menghapus foto, `batalCatatMeter`, `resetSemuaDataOperasional_`, dan `bersihkanFotoArsipLama_`), file Drive dipindahkan ke Trash **sebelum** kolom K dikosongkan atau sheet arsip dihapus. Error pada `hapusFotoMeterDrive_` juga ditelan diam-diam (`catch (e) {}` di `:551`). *(Sebaliknya, jalur penggantian foto baru di `revisiMeterPelanggan:908–915` sudah benar: tulis URL baru dulu, baru hapus foto lama.)*
8. **Penyebab Teknis:** Urutan *delete-file-first* alih-alih *clear-ref-first*.
9. **Dampak:** Bila penulisan sheet atau penghapusan sheet arsip gagal/timeout di tengah proses, file foto sudah masuk Trash sementara tautan mati tertinggal di spreadsheet.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Kosongkan sel kolom K (dan `SpreadsheetApp.flush()`) atau hapus sheet arsip **lebih dulu** setelah menyimpan daftar `fileId` di memori, baru pindahkan file Drive ke Trash setelah mutasi sheet berhasil; catat kegagalan `setTrashed` via `console.error`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-03 — `rekonsiliasiKas` Menjumlahkan Seluruh Metode (`Tunai` + `Transfer`), Berbeda dari Prompt `"Uang Tunai Fisik"`
1. **ID Temuan:** `T4-03`
2. **Nama Modul:** Rekonsiliasi Kas
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:1775–1783`, `Code.gs:2400`
5. **Nama Fungsi:** `rekonsiliasiKas`, `dialogRekonsiliasiKas`
6. **Bukti Kode:**
   ```js
   // Code.gs:1776-1782
   for (var i = 1; i < data.length; i++) {
     var method = String(data[i][6] || "").trim().toUpperCase();
     var txMonthKey = getTxMonthKeySheet(data[i][1], data[i][0]);
     if (method !== "DIBATALKAN" && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN" &&
         (!sumMonthKey || txMonthKey === sumMonthKey)) {
       totalKasTercatat += Number(data[i][4]) || 0;
     }
   }
   ```
   ```js
   // Code.gs:2400
   var resKas = ui.prompt("⚖️ Rekonsiliasi Kas Aktual", "Masukkan total uang tunai fisik yang ada di kasir (contoh: 1754000):", ui.ButtonSet.OK_CANCEL);
   ```
7. **Penjelasan Masalah:** `rekonsiliasiKas` menghitung `totalKasTercatat` dari **seluruh** transaksi pembayaran periode aktif (termasuk `Transfer`), tetapi prompt `dialogRekonsiliasiKas` meminta pengguna memasukkan `"uang tunai fisik yang ada di kasir"`.
8. **Penyebab Teknis:** Tidak ada pemisahan perhitungan antara kas tunai laci dan saldo bank (`Transfer`), maupun keselarasan redaksi prompt.
9. **Dampak:** Bila periode berjalan memiliki pembayaran `Transfer` dan operator memasukkan uang tunai fisik saja, sistem mencatat transaksi `PENYESUAIAN` negatif sebesar total seluruh `Transfer`.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Pastikan aturan bisnis apakah rekonsiliasi mencakup kas total (`Tunai + Transfer`) atau kas tunai fisik saja: jika total, perbaiki teks prompt agar eksplisit `"Total kas tercatat (Tunai + Transfer)"`; jika fisik, filter perhitungan hanya untuk `method === "TUNAI"` dan `PENYESUAIAN` kas tunai. *(Akan diverifikasi silang dengan `CashReconciliationModal.tsx` pada Tahap 8.)*
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-04 — Blok `catch` Kosong Saat Pemulihan Formula di `eksekusiTutupPeriode`
1. **ID Temuan:** `T4-04`
2. **Nama Modul:** Tutup Periode (Rollover)
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:2065–2070`
5. **Nama Fungsi:** `eksekusiTutupPeriode`
6. **Bukti Kode:**
   ```js
   // Code.gs:2066-2070
   try { pulihkanFormulaTarif_(sheetInput); } catch (errTarifFormula) {}
   try { pulihkanFormulaTunggakanLalu(sheetInput); } catch (errFormula) {}

   // Majukan SETTING!B3 TERAKHIR (penanda rollover selesai)
   sheetSetting.getRange("B3").setNumberFormat("@").setValue(nextPeriodeText);
   ```
7. **Penjelasan Masalah:** Jika `pulihkanFormulaTarif_` atau `pulihkanFormulaTunggakanLalu` melempar exception (mis. batas sheet, error locale, atau izin), error ditelan tanpa logging dan tanpa menghentikan pemajuan `SETTING!B3`.
8. **Penyebab Teknis:** Penanganan defensif terlalu permisif agar rollover tidak gagal di langkah akhir.
9. **Dampak:** Periode baru dapat terbuka dengan kolom tarif (F) atau tunggakan lalu (H) yang masih berisi angka beku periode sebelumnya tanpa peringatan kepada Admin.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Minimal catat error melalui `console.error(...)` dan kembalikan field peringatan (`warning`) ke respons API/dialog serta audit log; pertimbangkan membatalkan pemajuan `SETTING!B3` atau menyediakan perbaikan formula satu klik yang terlihat.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-05 — Pemisah Argumen Formula Spreadsheet `;` Di-*hardcode* (Risiko `#ERROR!` pada Locale US)
1. **ID Temuan:** `T4-05`
2. **Nama Modul:** Formula Google Sheets
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:1029`, `Code.gs:2461`
5. **Nama Fungsi:** `batalCatatMeter`, `pulihkanFormulaTunggakanLalu`
6. **Bukti Kode:**
   ```js
   // Code.gs:1029 & 2461
   "=IFERROR(VLOOKUP(A" + row + ";'DATA PELANGGAN'!$A$2:$E;4;FALSE); 0)"
   ```
7. **Penjelasan Masalah:** Pemisah argumen formula menggunakan titik koma (`;`) yang hanya valid pada locale spreadsheet tertentu (seperti Indonesia/Eropa).
8. **Penyebab Teknis:** Mengikuti locale spreadsheet Indonesia secara statis.
9. **Dampak:** Jika file spreadsheet baru dibuat dengan locale default US/English (mis. saat setup ulang atau staging), formula menghasilkan `#ERROR!` dan memutus perhitungan tunggakan di sheet `INPUT METER`. *(Pada Apps Script `setFormula()` selalu memakai sintaks English/koma atau harus disesuaikan dengan `ss.getSpreadsheetLocale()`.)*
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Deteksi pemisah dari `ss.getSpreadsheetLocale()` (`,` vs `;`) atau gunakan `setFormula` dengan standar `,` (di Apps Script Google Sheets akan otomatis menampilkan pemisah sesuai locale UI bila diatur benar — verifikasi saat Tahap 5 `Setup.gs`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(perilaku di locale US nyata: PERLU PENGUJIAN RUNTIME)*.

---

#### T4-06 — Ketidakcocokan Fitur & Sanitasi Input pada Dialog Menu Spreadsheet
1. **ID Temuan:** `T4-06`
2. **Nama Modul:** Dialog Menu Spreadsheet
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:26`, `2158`, `2211`, `2312`, `2352–2396`, `2402`, `2418`
5. **Nama Fungsi:** `onOpen`, `dialogInputMeter`, `dialogRevisiMeter`, `dialogPembayaran`, `dialogRevisiPembayaran`, `dialogRekonsiliasiKas`
6. **Bukti Kode:**
   - `Code.gs:26` vs `2358` vs `2368`: menu `"📝 Revisi / Batalkan Pembayaran"` & prompt `"(minimal 5 karakter; minimal 15 karakter untuk periode tertutup)"`, tetapi memanggil `batalkanPembayaran(noTx, alasan, "Admin Sheet", false)` (tidak ada alur revisi nominal, dan `allowClosedPeriod` dikunci `false`).
   - `Code.gs:2158` & `2211`: `Number(resMeter.getResponseText().trim())` — string kosong `""` berubah menjadi `0`.
   - `Code.gs:2312` & `2402`: `Number(res.getResponseText().trim().replace(/[^0-9]/g, ""))` — input negatif `"-5000"` atau desimal `"100.50"` berubah diam-diam menjadi `5000` / `10050`.
   - `Code.gs:2418`: `rekonsiliasiKas(target, alasan, "Admin Kasir", "", kategori, "sheet-owner")` tanpa parameter `konfirmasiSelisihBesar`.
7. **Penjelasan Masalah:** Beberapa dialog menu spreadsheet memiliki validasi input permisif dan deskripsi yang tidak sesuai dengan fungsi aktualnya.
8. **Penyebab Teknis:** Parsing string cepat menggunakan `Number(...)` dan `.replace(/[^0-9]/g, "")` tanpa validasi regex ketat, serta pembaruan API yang belum disinkronkan ke dialog menu sheet.
9. **Dampak:** Risiko kesalahan input operator (tercatat meter `0`, nominal negatif/desimal berubah menjadi angka positif berbeda) dan kebingungan admin saat mencoba merevisi transaksi atau membatalkan periode tertutup lewat menu sheet.
10. **Tingkat Risiko:** **SEDANG** *(hanya memengaruhi jalur menu spreadsheet langsung oleh pemilik, bukan jalur API web app)*.
11. **Rekomendasi Perbaikan:** Tolak input kosong/negatif/non-digit secara eksplisit (`/^\d+$/`); pisahkan atau perbarui label menu & prompt `dialogRevisiPembayaran`; tambahkan dialog konfirmasi khusus pada `dialogRekonsiliasiKas` bila `r.code === "RECON_LIMIT"`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-07 — Nama Folder Root Google Drive Global (`"FOTO METER AIR"`) Tanpa Isolasi Instance
1. **ID Temuan:** `T4-07`
2. **Nama Modul:** Penyimpanan Foto Google Drive
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:49`, `Code.gs:513–518`
5. **Nama Fungsi:** `simpanFotoMeterKeDrive`
6. **Bukti Kode:** `var rootFolders = DriveApp.getFoldersByName(FOTO_ROOT_FOLDER_NAME);` (`FOTO_ROOT_FOLDER_NAME = "FOTO METER AIR"`).
7. **Penjelasan Masalah:** Folder penyimpanan foto dicari secara global berdasarkan nama statis di seluruh Google Drive akun pemilik.
8. **Penyebab Teknis:** Tidak mengaitkan folder foto dengan Spreadsheet ID atau folder induk spreadsheet.
9. **Dampak:** Jika produksi dan staging (atau dua instalasi AMS) memakai akun Google yang sama, foto dari kedua sistem bercampur dalam folder `FOTO METER AIR` yang sama.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Simpan folder foto di samping spreadsheet induk atau gunakan ID folder terkonfigurasi di `ScriptProperties` per instance.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-08 — *Partial Write* Log `REVISI METER` & *Self-Healing* Terbatas pada Retry `prosesPembayaran`
1. **ID Temuan:** `T4-08`
2. **Nama Modul:** Keandalan Transaksi & Revisi Meter
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:869–944`, `1079–1091`, `1186–1237`
5. **Nama Fungsi:** `revisiMeterPelanggan`, `prosesPembayaran`
6. **Bukti Kode:**
   - `revisiMeterPelanggan`: mengubah `DATA PELANGGAN` (`:870`), `INPUT METER` (`:872–875`), status (`:880`), foto (`:894`/`908`), baru menulis baris `REV-MTR-...` ke `RIWAYAT PEMBAYARAN` (`:927`).
   - `prosesPembayaran`: retry idempotensi (`:1082–1089`) memulihkan saldo/status `DATA PELANGGAN`, namun tidak mengecek kelengkapan baris `PEMBAYARAN` maupun status kolom J `INPUT METER`.
7. **Penjelasan Masalah:** Bila timeout terjadi menjelang akhir kedua fungsi, jejak log revisi meter atau status `INPUT METER`/`PEMBAYARAN` dapat tertinggal tidak sinkron meski operasi utama sudah masuk.
8. **Penyebab Teknis:** Keterbatasan Google Sheets yang tidak mendukung transaksi ACID multi-sheet.
9. **Dampak:** Risiko kecil ketidaksinkronan status tampilan atau hilangnya jejak idempotensi `REV-MTR-*` pada kondisi timeout langka.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Lengkapi blok *self-healing* retry `prosesPembayaran` untuk menyinkronkan kolom J `INPUT METER`; gunakan `CacheService` atau cek status server saat retry revisi meter.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-09 — Audit Log & Invalidasi Cache Dipanggil Walau `r.alreadyProcessed === true` di Tiga Dialog
1. **ID Temuan:** `T4-09`
2. **Nama Modul:** Audit Log & Cache
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:2233–2249`, `2279–2295`, `2373–2389`
5. **Nama Fungsi:** `dialogRevisiMeter`, `dialogBatalCatatMeter`, `dialogRevisiPembayaran`
6. **Bukti Kode:** Ketiga dialog langsung memanggil `tulisAudit_`, `clearAllDataCache_()`, dan `naikkanDataVersion_()` tanpa penjaga `if (!r.alreadyProcessed)` (berbeda dengan `dialogInputMeter:2176`, `dialogPembayaran:2325`, dan `dialogRekonsiliasiKas:2423`).
7. **Penjelasan Masalah:** Eksekusi ulang pembatalan yang sudah dibatalkan tetap menulis entri audit baru dan menaikkan `dataVersion`.
8. **Penyebab Teknis:** Ketidakkonsistenan pola antara enam fungsi dialog.
9. **Dampak:** Menimbulkan entri audit duplikat minor dan memicu polling ulang klien tanpa ada perubahan data aktual.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Bungkus ketiga pemanggilan tersebut dengan `if (!r.alreadyProcessed)` secara konsisten.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-10 — `batalCatatMeter` Tidak Mengecek Status Belum Input & `revisiPembayaranApi` Menerima `data.kasir` untuk Audit
1. **ID Temuan:** `T4-10`
2. **Nama Modul:** Revisi Meter & Pembayaran
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:970–1043`, `Code.gs:1446`, `1533`
5. **Nama Fungsi:** `batalCatatMeter`, `revisiPembayaranApi`
6. **Bukti Kode:**
   - `batalCatatMeter` (`:993–1041`): membaca `meterLama = dataInput[i][3]` tetapi tidak mengembalikan `alreadyProcessed` jika `meterLama === ""`.
   - `revisiPembayaranApi` (`:1446`): `var newCashier = String(data.kasir || (session && session.namaLengkap) || oldCashier || "Admin");` yang kemudian dimasukkan ke `_audit.sesudah.kasir` (`:1533`).
7. **Penjelasan Masalah:** Reset ulang baris meter yang memang kosong tetap menulis ulang formula dan memicu audit; pada `revisiPembayaranApi`, field `kasir` di snapshot audit *sesudah* dapat berasal dari payload klien (meski kolom H sheet asli dan `actorName` dari sesi tetap aman).
8. **Penyebab Teknis:** Tidak ada *early return* pada `batalCatatMeter` dan prioritas `data.kasir` sebelum `session.namaLengkap` di `revisiPembayaranApi`.
9. **Dampak:** Rendah — sekadar kebisingan audit dan ambiguitas kecil pada metadata `_audit.sesudah.kasir`.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Kembalikan `alreadyProcessed: true` di `batalCatatMeter` bila `meterKini` sudah kosong; prioritaskan `session.namaLengkap` di atas `data.kasir` (atau catat `oldCashier` tetap sebagai `kasir` dan aktor revisi sebagai `revisedBy`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-11 — Resolusi `T3-06` & Guard `periodeKlien` Kosong pada Pembayaran Offline
1. **ID Temuan:** `T4-11`
2. **Nama Modul:** Sinkronisasi Versi & Pembayaran Offline
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:1129–1151`, `Code.gs:2073–2078`
5. **Nama Fungsi:** `prosesPembayaran`, `eksekusiTutupPeriode`
6. **Bukti Kode:**
   - `Code.gs:2073–2078`: `clearAllDataCache_()` dan `naikkanDataVersion_()` dipanggil eksplisit di akhir `eksekusiTutupPeriode` (**menutup keraguan `T3-06`**).
   - `Code.gs:1141`: `if (activeMonthKeyPay && sourceOfflineMonthKey && sourceOfflineMonthKey !== activeMonthKeyPay)` — jika `sourceOfflineMonthKey` kosong/tidak dapat di-parse, pembayaran offline tetap lolos.
7. **Penjelasan Masalah:** Validasi kecocokan periode pada `prosesPembayaran` untuk antrean offline bersifat *fail-open* ketika `periodeKlien` kosong dan format `clientTs`/`requestedId` tidak mengandung bulan valid.
8. **Penyebab Teknis:** Pengaman dibuat agar pembayaran dengan timestamp tidak standar tetap tidak tertolak.
9. **Dampak:** Risiko kecil pembayaran offline dari klien modifikasi/cacat lolos tanpa verifikasi periode (terbatas oleh validasi `requestedId` dan `tanggalDariKlien` maks 7 hari).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Untuk jalur `offlineQueued === true`, wajibkan `periodeKlien` atau `sourceOfflineMonthKey` terbaca valid sebelum diterima.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T4-12 — Kekuatan Implementasi `Code.gs` yang Terbukti Baik
1. **ID Temuan:** `T4-12`
2. **Nama Modul:** Backend Inti Spreadsheet
3. **Lokasi File:** `Code.gs`
4. **Nomor Baris:** `Code.gs:181–224`, `410–423`, `467–502`, `527–531`, `698–702`, `900–915`, `1079–1091`, `1978–2070`
5. **Nama Fungsi:** `sanitizeAuditPayload_`, `tanggalDariKlien`, `validasiFotoBase64_`, `simpanFotoMeterKeDrive`, `catatMeterPelanggan`, `revisiMeterPelanggan`, `prosesPembayaran`, `eksekusiTutupPeriode`
6. **Bukti Kode:** Sanitasi payload audit (menghapus `password`/`token`/`secret`/`data:image/`), batas backdate offline 7 hari, validasi *magic bytes* JPEG/PNG/WebP + batas 400 KB, file Drive diset `PRIVATE`, rollback foto baru saat `setValue` gagal, penjaga anti-overpayment, penolakan tutup periode saat ada `PENGAJUAN_REVISI` berstatus `PENDING`, pengarsipan sebelum mutasi, dan pembaruan `SETTING!B3` paling akhir.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan arsitektur yang wajib dipertahankan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Meningkatkan ketahanan operasional dan keamanan data gambar serta tutup periode.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan seluruh kontrol ini saat memperbaiki temuan `T4-01`–`T4-11`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## BAGIAN III — AUDIT `Setup.gs` (TAHAP 5)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Cakupan Baris:** `Setup.gs:1–761` (**100% file diperiksa**).
- **Jumlah Temuan `Setup.gs` (Tahap 5):** **10 temuan** — `0 KRITIS`, `1 TINGGI`, `4 SEDANG`, `4 RENDAH`, `1 INFORMASI`.

### 1. Ringkasan Struktur & 10 Sheet yang Dibuat `Setup.gs`

| Sheet | Fungsi | Baris | Kolom / Struktur |
|---|---|---|---|
| `SETTING` | `setupSheetSetting` | `Setup.gs:157–207` | `A1:B9` (termasuk `B8` batas lonjakan & `B9` batas rekonsiliasi) |
| `DATA PELANGGAN` | `setupSheetDataPelanggan` | `Setup.gs:213–253` | `A:E` (5 kolom) |
| `INPUT METER` | `setupSheetInputMeter` | `Setup.gs:258–322` | `A:K` (11 kolom, termasuk `LINK FOTO`) |
| `PEMBAYARAN` | `setupSheetPembayaran` | `Setup.gs:327–373` | `A:I` (9 kolom) |
| `RIWAYAT PEMBAYARAN` | `setupSheetRiwayatPembayaran` | `Setup.gs:378–434` | `A:L` (12 kolom, termasuk `SERVER_TS`..`KASIR_USERNAME`) |
| `LAPORAN` | `setupSheetLaporan` & `ensureLaporanRowCapacity_` | `Setup.gs:439–524` | `A:G` (header baris 4, formula dinamis baris 5+, min 1.000 baris) |
| `DASHBOARD` | `setupSheetDashboard` | `Setup.gs:529–578` | Ringkasan KPI `A1:F1` & `A3:B16` |
| `USERS` | `setupSheetUsers` | `Setup.gs:584–628` | `A:F` (6 kolom, termasuk `LAST_ACTIVE`, proteksi warning-only) |
| `AUDIT_LOG` | `setupSheetAuditLog` | `Setup.gs:633–688` | `A:K` (11 kolom, freeze row 1, proteksi warning-only) |
| `PENGAJUAN_REVISI` | `setupSheetPengajuanRevisi` | `Setup.gs:693–749` | `A:P` (16 kolom, freeze row 1) |

*(Helper tambahan: `getPeriodeSaatIniJakarta_` `:20–28`, `setupSemuaSheetInternal_` `:30–72`, `setupSemuaSheet` `:74–83`, `resetTotalDenganKonfirmasi` `:85–152`, `getOrCreateSheet` `:751–760`.)*

---

### 2. Daftar Temuan Tahap 5 (`Setup.gs`)

#### T5-01 — `resetTotalDenganKonfirmasi` & `setupSemuaSheetInternal_` Berjalan Tanpa `LockService` dan Rentan *Partial Reset*
1. **ID Temuan:** `T5-01`
2. **Nama Modul:** Reset Total & Inisialisasi Sistem
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:30–72`, `Setup.gs:85–152`
5. **Nama Fungsi:** `setupSemuaSheetInternal_`, `resetTotalDenganKonfirmasi`
6. **Bukti Kode:**
   ```js
   // Setup.gs:107-123
   backupCopy = DriveApp.getFileById(ss.getId()).makeCopy(backupName);
   bersihkanSheetUsersPadaBackup_(backupCopy);
   ...
   setupSemuaSheetInternal_(true); // Tanpa LockService!
   ```
7. **Penjelasan Masalah:**
   - Berbeda dari dialog operasional di `Code.gs`, `resetTotalDenganKonfirmasi` dan `setupSemuaSheet` tidak memperoleh `LockService.getScriptLock()`.
   - Jika pemilik menjalankan reset total saat petugas sedang mengirim pembayaran/input meter melalui web app, kedua proses berjalan paralel dan dapat saling menimpa (mis. transaksi baru masuk setelah backup selesai dibuat lalu ikut terhapus, atau masuk tepat di tengah loop `setupSemuaSheetInternal_(true)`).
   - Selain itu, tidak ada *rollback* otomatis bila `setupSemuaSheetInternal_(true)` gagal/timeout di tengah setelah sebagian sheet di-`clear()`.
8. **Penyebab Teknis:** Fungsi setup/reset menu sheet belum dibungkus `LockService`.
9. **Dampak:** Risiko **kehilangan transaksi yang masuk setelah backup** atau **kondisi sheet separuh ter-reset** bila dijalankan bersamaan dengan trafik operasional.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Bungkus `setupSemuaSheet()` dan `resetTotalDenganKonfirmasi()` dengan `LockService.getScriptLock().tryLock(15000)` + `finally releaseLock()`, dan pertimbangkan memanggil `resetSemuaDataOperasional_` agar jalur reset terpusat satu implementasi.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-02 — Pemisah Argumen Formula `;` Di-*hardcode* pada `INPUT METER`, `LAPORAN`, dan `DASHBOARD`
1. **ID Temuan:** `T5-02`
2. **Nama Modul:** Formula Inisialisasi Spreadsheet
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:284`, `453`, `460–466`, `508–514`, `538–552`
5. **Nama Fungsi:** `setupSheetInputMeter`, `setupSheetLaporan`, `ensureLaporanRowCapacity_`, `setupSheetDashboard`
6. **Bukti Kode:**
   ```js
   // Setup.gs:453 & 460
   sheet.getRange("A2").setFormula('=CONCATENATE("Nama Usaha: "; SETTING!$B$2; " | Periode: "; SETTING!$B$3)');
   "=IFERROR(IF(INDEX('INPUT METER'!$A:$A; ROW()-3)=\"\"; \"\"; INDEX('INPUT METER'!$A:$A; ROW()-3)); \"\")"
   ```
   ```js
   // Setup.gs:546-552
   ["Tarif Aktif", "=IFERROR(SETTING!$B$1; 0)"],
   ["Total Pelanggan", "=IFERROR(COUNTA('DATA PELANGGAN'!A2:A); 0)"],
   ```
7. **Penjelasan Masalah:** Seluruh formula bawaan pada 4 fungsi menggunakan pemisah titik koma (`;`) alih-alih menyesuaikan locale spreadsheet (memperluas temuan `T4-05` di `Code.gs`).
8. **Penyebab Teknis:** Mengasumsikan spreadsheet selalu memakai locale Indonesia.
9. **Dampak:** Pada spreadsheet baru dengan locale default English/US (mis. saat setup ulang atau pembuatan lingkungan staging), seluruh sel KPI `DASHBOARD` dan 1.000+ baris `LAPORAN` berisiko menampilkan `#ERROR!`.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Buat helper pembangun formula yang menyesuaikan pemisah berdasarkan `ss.getSpreadsheetLocale()` (`,` vs `;`), atau setel locale spreadsheet secara eksplisit (mis. `ss.setSpreadsheetLocale("id_ID")`) pada proses setup awal bila memang disyaratkan locale Indonesia.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(perilaku nyata pada locale US: PERLU PENGUJIAN RUNTIME)*.

---

#### T5-03 — Formula `Total Kas Masuk` di `DASHBOARD` Rentan `#VALUE!` Diam-Diam Menjadi `0` & Beban Komputasi Rentang Penuh
1. **ID Temuan:** `T5-03`
2. **Nama Modul:** KPI Spreadsheet `DASHBOARD`
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:538–543`
5. **Nama Fungsi:** `setupSheetDashboard`
6. **Bukti Kode:**
   ```js
   // Setup.gs:540-543
   var kasMasukFormula =
     '=IFERROR(' +
     'SUMPRODUCT((IFERROR(TEXT(\'RIWAYAT PEMBAYARAN\'!$B$2:$B;"yyyy-mm");LEFT(TO_TEXT(\'RIWAYAT PEMBAYARAN\'!$B$2:$B);7))=(' + exprY + '&"-"&TEXT(' + exprM + ';"00")))*\'RIWAYAT PEMBAYARAN\'!$E$2:$E*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"DIBATALKAN")*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"REVISI METER")*(\'RIWAYAT PEMBAYARAN\'!$G$2:$G<>"REVISI PEMBAYARAN"))' +
     ';0)';
   ```
7. **Penjelasan Masalah:**
   - Perkalian langsung `* 'RIWAYAT PEMBAYARAN'!$E$2:$E` di dalam `SUMPRODUCT` gagal dengan `#VALUE!` bila terdapat **satu saja** sel teks non-numerik pada kolom E. Karena seluruh rumus dibungkus `IFERROR(...; 0)`, kegagalan tersebut tersamar menjadi **`Rp 0`** alih-alih menampilkan kesalahan.
   - Evaluasi `IFERROR(TEXT(...))` dan `SUMPRODUCT` atas rentang terbuka penuh (`$B$2:$B`, `$E$2:$E`, `$G$2:$G`) dieksekusi ulang pada setiap perubahan spreadsheet.
   - Sama seperti `rekonsiliasiKas` (`T4-03`), formula ini menjumlahkan `Tunai` + `Transfer` + `PENYESUAIAN` sebagai `"Total Kas Masuk"` (di `DASHBOARD` penamaannya sudah akurat sebagai Kas Masuk total).
8. **Penyebab Teknis:** Kombinasi `SUMPRODUCT` rentang terbuka dengan perkalian langsung dan `IFERROR` pembungkus terluar.
9. **Dampak:** Risiko KPI `"Total Kas Masuk"` di tab spreadsheet menampilkan `Rp 0` bila ada salah ketik teks di kolom E, serta penurunan responsivitas sheet saat riwayat membesar.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Gunakan `SUMIFS` atau filter nilai numerik eksplisit agar satu sel cacat tidak menolkan seluruh total; batasi evaluasi bila memungkinkan atau dokumentasikan sebagai ringkasan opsional.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(dampak performa pada ribuan baris: PERLU PENGUJIAN RUNTIME)*.

---

#### T5-04 — `setupSemuaSheetInternal_(true)` Menghapus Foto Drive Sebelum `deleteSheet` & Duplikasi Logika Reset
1. **ID Temuan:** `T5-04`
2. **Nama Modul:** Manajemen Arsip & Reset Data
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:44–70`
5. **Nama Fungsi:** `setupSemuaSheetInternal_`
6. **Bukti Kode:**
   ```js
   // Setup.gs:58-68
   if (shName.indexOf("ARSIP METER ") === 0 && ...) {
     ...
     hapusFotoMeterDrive_(arsipPhotoVals[apIdx][0]);
   }
   if (ss.getSheets().length > 1) {
     ss.deleteSheet(sh);
   }
   ```
7. **Penjelasan Masalah:** Identik dengan `resetSemuaDataOperasional_` di `Code.gs:2599–2611` (`T4-02`), file foto Google Drive pada sheet `ARSIP METER *` dipindahkan ke Trash **sebelum** `ss.deleteSheet(sh)` berhasil dijalankan. Selain itu, logika penghapusan sheet arsip terduplikasi di dua file (`Setup.gs` dan `Code.gs`).
8. **Penyebab Teknis:** Dua jalur reset (`resetTotalDenganKonfirmasi` di `Setup.gs` dan `resetSemuaDataOperasional_` di `Code.gs`) dipelihara terpisah.
9. **Dampak:** Bila `deleteSheet(sh)` gagal/timeout, foto arsip sudah terhapus di Drive sementara sheet arsip tetap ada dengan tautan mati. Risiko perawatan ganda bila daftar prefix arsip berubah.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Kumpulkan daftar `fileId` terlebih dahulu, hapus sheet arsip dengan sukses, baru pindahkan file Drive ke Trash; satukan fungsi penghapusan arsip ke satu helper bersama.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-05 — Proteksi Sheet `USERS` dan `AUDIT_LOG` Bersifat *Warning-Only*
1. **ID Temuan:** `T5-05`
2. **Nama Modul:** Keamanan Integritas Sheet
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:623–627`, `Setup.gs:683–687`
5. **Nama Fungsi:** `setupSheetUsers`, `setupSheetAuditLog`
6. **Bukti Kode:**
   ```js
   // Setup.gs:624-626 & 684-686
   if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
     sheet.protect().setWarningOnly(true);
   }
   ```
7. **Penjelasan Masalah:** Proteksi `setWarningOnly(true)` hanya memunculkan dialog konfirmasi dan **tidak benar-benar memblokir** akun Editor lain untuk mengubah role/hash password di `USERS` atau menghapus baris `AUDIT_LOG`. *(Catatan: sheet `PENGAJUAN_REVISI` juga belum diberi proteksi sama sekali.)*
8. **Penyebab Teknis:** Memilih mode peringatan agar tidak mengunci pemilik/akun kolaborator saat setup.
9. **Dampak:** Selama spreadsheet hanya dibagikan ke pemilik (tidak ke petugas), risiko praktis rendah. Namun jika spreadsheet dibagikan dengan hak Editor ke staf lain, integritas `USERS`, `AUDIT_LOG`, dan `PENGAJUAN_REVISI` tidak terjaga di level sheet.
10. **Tingkat Risiko:** **SEDANG** *(bergantung pada izin berbagi spreadsheet — pastikan spreadsheet tidak dibagikan sebagai Editor ke non-owner)*.
11. **Rekomendasi Perbaikan:** Batasi hak berbagi spreadsheet hanya ke pemilik/admin tepercaya, atau gunakan `protection.removeEditors(...)` pada `USERS` dan `AUDIT_LOG` (serta tambahkan pada `PENGAJUAN_REVISI`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-06 — Data Default *Placeholder* pada `SETTING` & Backup Tanpa Guard Fungsi / Folder Induk
1. **ID Temuan:** `T5-06`
2. **Nama Modul:** Konfigurasi Awal & Backup Reset
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:108–120`, `Setup.gs:164–174`
5. **Nama Fungsi:** `resetTotalDenganKonfirmasi`, `setupSheetSetting`
6. **Bukti Kode:**
   - `Setup.gs:165, 169`: `["Tarif Default", 19000]`, `["Kontak / No WA", "081234567890"]`.
   - `Setup.gs:108–109`: `backupCopy = DriveApp.getFileById(ss.getId()).makeCopy(backupName); bersihkanSheetUsersPadaBackup_(backupCopy);` (tanpa cek `typeof === "function"` dan tanpa menyalin ke folder induk spreadsheet).
   - `Setup.gs:116`: pesan exception mentah `errBackup` ditampilkan ke pengguna.
7. **Penjelasan Masalah:** Setup awal memasukkan nomor telepon *placeholder* `"081234567890"` yang berisiko tercetak di struk bila admin lupa mengubahnya. Selain itu, `makeCopy()` pada Drive tanpa argumen folder menempatkan backup di root My Drive (berpotensi di luar folder induk spreadsheet).
8. **Penyebab Teknis:** Nilai awal praktis untuk template instalasi baru.
9. **Dampak:** Risiko kecil salah informasi kontak di struk dan ketidakteraturan lokasi backup Drive; `bersihkanSheetUsersPadaBackup_` akan melempar `ReferenceError` jika file `Api.gs` tidak dipasang bersamaan (tertangkap blok `catch` sehingga reset batal dengan aman).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Kosongkan `"Kontak / No WA"` (atau gunakan teks `"Isi nomor WA layanan"`); simpan salinan backup di folder induk spreadsheet jika tersedia dan cek `typeof bersihkanSheetUsersPadaBackup_ === "function"`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-07 — Batas Format Sel `Math.max(100, lastRow)` & Format `@` Belum Mencakup Semua Kolom Teks
1. **ID Temuan:** `T5-07`
2. **Nama Modul:** Format Data Spreadsheet
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:241–246`, `304–309`, `358–362`, `416–420`, `668–669`, `729–731`
5. **Nama Fungsi:** `setupSheetDataPelanggan`, `setupSheetInputMeter`, `setupSheetPembayaran`, `setupSheetRiwayatPembayaran`, `setupSheetAuditLog`, `setupSheetPengajuanRevisi`
6. **Bukti Kode:** `var lastRow = Math.max(100, sheet.getLastRow());` pada 4 sheet operasional; `setupSheetAuditLog:669` hanya memformat kolom `A2:A` sebagai `"@"`; `setupSheetPengajuanRevisi:730–731` melewatkan kolom `G:H`.
7. **Penjelasan Masalah:** Format `"@"` (mencegah auto-parse angka seperti ID `"001"` atau tanggal) dan format Rupiah hanya diterapkan hingga baris 100 (atau `lastRow` saat `setupSemuaSheet` dijalankan). Baris baru di atas baris 100 yang ditambahkan kemudian tidak otomatis terformat `@` kecuali ditulis oleh kode API yang memanggil `setNumberFormat("@")` ulang.
8. **Penyebab Teknis:** Optimasi agar tidak memformat jutaan sel kosong.
9. **Dampak:** Risiko rendah auto-konversi format pada baris > 100 (mis. ID pelanggan angka nol di depan atau tanggal bila diinput manual di sheet).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Gunakan rentang kolom penuh (mis. `sheet.getRange("A2:A")`) untuk format `"@"` pada sheet master/ID, atau format setiap baris baru di fungsi penulisan; sertakan kolom `G2:H` pada `PENGAJUAN_REVISI` dan kolom `B2:K` relevan di `AUDIT_LOG`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-08 — Inkonsistensi Pemulihan Header Parsial & Penggunaan `setValues` untuk Formula `LAPORAN`
1. **ID Temuan:** `T5-08`
2. **Nama Modul:** Pemeliharaan Header & Formula `LAPORAN`
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:229–232`, `290–295`, `346–349`, `469`, `519`
5. **Nama Fungsi:** `setupSheetDataPelanggan`, `setupSheetInputMeter`, `setupSheetPembayaran`, `setupSheetLaporan`, `ensureLaporanRowCapacity_`
6. **Bukti Kode:**
   - `Setup.gs:230, 291, 347`: `if (existingH.every(function(v) { return String(v || "").trim() === ""; }))` (hanya memulihkan header jika **seluruh** baris 1 kosong, berbeda dari `RIWAYAT PEMBAYARAN:403`, `USERS:598`, `AUDIT_LOG:654`, `PENGAJUAN_REVISI:715` yang memulihkan per kolom).
   - `Setup.gs:469 & 519`: `sheet.getRange(...).setValues(laporanFormulas);` (menggunakan `setValues`, bukan `setFormulas`).
7. **Penjelasan Masalah:** Bila satu sel header saja tidak sengaja terhapus di `DATA PELANGGAN`, `INPUT METER` (kolom A–J), atau `PEMBAYARAN`, `setupSemuaSheet()` tidak mengembalikannya. Selain itu, penggunaan `setFormulas()` untuk array formula lebih eksplisit dibanding `setValues()`.
8. **Penyebab Teknis:** Perbedaan pola implementasi antara sheet lama dan sheet baru.
9. **Dampak:** Rendah — sekadar ketidakkonsistenan pemeliharaan dan keterbacaan kode. *(Catatan: di Google Apps Script `setValues` tetap mengevaluasi string awalan `=` sebagai formula, namun `setFormulas` lebih aman secara semantik.)*
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Seragamkan pemulihan header per kolom kosong dan ganti `setValues(laporanFormulas)` / `setValues(formulas)` menjadi `setFormulas(...)`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T5-09 — Duplikasi Helper Periode & `catch` Kosong pada Alert UI *(Koreksi Lintas File Tahap 7)*
1. **ID Temuan:** `T5-09`
2. **Nama Modul:** Kebersihan & Pemeliharaan Kode
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:20–28`, `82`, `223–227`, `276–288`, `339–344`, `395–400`
5. **Nama Fungsi:** `getPeriodeSaatIniJakarta_`, `setupSemuaSheet`, `setupSheetDataPelanggan`, `setupSheetInputMeter`, `setupSheetPembayaran`, `setupSheetRiwayatPembayaran`
6. **Bukti Kode:** `var customerData = [];`, `var meterData = [];`, `var sample = [];`, `var txData = [];` *(ditemukan pada Tahap 7 dipakai aktif oleh `src/utils/appsScriptCode.ts:192–195` melalui `replaceVarArrayAssignment()`!)*. `getPeriodeSaatIniJakarta_` juga diduplikasi oleh `getDefaultPeriodeJakarta_` di `Code.gs:55–65`.
7. **Penjelasan Masalah:** **Koreksi Tahap 7:** Keempat array kosong di `Setup.gs` **BUKAN kode mati** — jangan dihapus karena menjadi *injection hook* aktif untuk `generateSetupGsCode()`. Sisa catatan minor hanya duplikasi helper `getPeriodeSaatIniJakarta_` / `getDefaultPeriodeJakarta_` serta blok `catch (errUi) {}` kosong pada `setupSemuaSheet` (wajar untuk eksekusi headless).
8. **Penyebab Teknis:** Template injection berbasis regex/string pada `src/utils/appsScriptCode.ts`.
9. **Dampak:** Tidak ada dampak keamanan/runtime; berisiko rusak jika seseorang menghapus keempat deklarasi `var ... = []` karena mengiranya kode mati.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** **Pertahankan** keempat deklarasi array (tambahkan komentar penanda *template hook*), dan satukan helper periode pada refactor berikutnya. *(Kekurangan logika injeksi di `appsScriptCode.ts` dicatat terpisah sebagai `T7-02`.)*
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(dikoreksi pada Tahap 7)*.

---

#### T5-10 — Kekuatan Implementasi `Setup.gs` yang Terbukti Baik
1. **ID Temuan:** `T5-10`
2. **Nama Modul:** Setup & Reset Sistem
3. **Lokasi File:** `Setup.gs`
4. **Nomor Baris:** `Setup.gs:12–16`, `98–120`, `157–207`, `494–524`, `584–749`
5. **Nama Fungsi:** `setupSemuaSheet`, `resetTotalDenganKonfirmasi`, `setupSheetSetting`, `ensureLaporanRowCapacity_`, `setupSheetUsers`, `setupSheetAuditLog`, `setupSheetPengajuanRevisi`
6. **Bukti Kode:** `setupSemuaSheet()` aman dijalankan ulang (tidak menghapus sheet berisi data), migrasi otomatis `SETTING!A8:B9` tanpa menimpa setting lama, `resetTotalDenganKonfirmasi()` mewajibkan frasa persis `"HAPUS SEMUA DATA"`, membuat backup Drive dan **meredaksi sheet `USERS`** (`bersihkanSheetUsersPadaBackup_`) sebelum menghapus apapun (plus membuang backup parsial jika redaksi gagal!), serta kapasitas baris `LAPORAN` otomatis berkembang dinamis lewat `ensureLaporanRowCapacity_`.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai praktik baik yang wajib dipertahankan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Melindungi data produksi dari reset tidak sengaja dan kebocoran hash password pada file backup.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan kontrol ini saat menambahkan `LockService` (`T5-01`) dan memperbaiki pemisah formula (`T5-02`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## BAGIAN IV — AUDIT `Migrasi.gs` (TAHAP 6)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **Cakupan Baris:** `Migrasi.gs:1–410` (**100% file diperiksa**).
- **Jumlah Temuan `Migrasi.gs` (Tahap 6):** **8 temuan** — `0 KRITIS`, `0 TINGGI`, `2 SEDANG`, `5 RENDAH`, `1 INFORMASI`.
- **Status Keseluruhan Audit Backend GAS (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`):** **SELESAI 100%** (`8.672` baris telah diperiksa penuh).

### 1. Ringkasan Alur `migrasiV2(dryRun)`

| Langkah | Lokasi | Perilaku |
|---|---|---|
| Entrypoint | `Migrasi.gs:23–25` | `migrasiV2DryRun()` memanggil `migrasiV2(true)` |
| 1. Backup Drive | `Migrasi.gs:35–53` | `makeCopy("BACKUP_MIGRASI_V2_...")` + `bersihkanSheetUsersPadaBackup_()` *(lihat `T6-03`)* |
| 2. Header `RIWAYAT PEMBAYARAN` (`I:L`) | `Migrasi.gs:55–113` | Menambah `SERVER_TS`, `CLIENT_TS`, `CATATAN`, `KASIR_USERNAME` jika kosong; tidak menimpa label berbeda |
| 3. Sheet `AUDIT_LOG` (`A:K`) | `Migrasi.gs:115–174` | Membuat baru atau memperbarui header kosong / legacy `SERVER_TS` tanpa data *(lihat `T6-05`, `T6-07`)* |
| 3b. Sheet `PENGAJUAN_REVISI` (`A:P`) | `Migrasi.gs:176–239` | Membuat baru atau melengkapi header kolom kosong *(lihat `T6-05`, `T6-07`)* |
| 4. Bekukan Tarif `INPUT METER` col F | `Migrasi.gs:246–297` | Mengubah formula `=` pada baris tercatat menjadi nilai angka *(lihat `T6-01`, `T6-02`)* |
| 5. `SETTING!B8` & `B9` | `Migrasi.gs:299–362` | Menambahkan batas lonjakan (`40`) & batas rekonsiliasi (`50000`) jika kosong |
| Finalisasi & Laporan | `Migrasi.gs:364–409` | `flush()`, `clearAllDataCache_()`, `naikkanDataVersion_()` hanya bila `changedCount > 0`; `Logger.log` + alert UI *(lihat `T6-04`)* |

---

### 2. Daftar Temuan Tahap 6 (`Migrasi.gs`)

#### T6-01 — `migrasiV2` Berjalan Tanpa `LockService` & Pembekuan Tarif Ditulis Per Sel
1. **ID Temuan:** `T6-01`
2. **Nama Modul:** Migrasi Skema V2
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:27–53`, `Migrasi.gs:289–293`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:**
   ```js
   // Migrasi.gs:289-293
   for (var fIdx = 0; fIdx < rowsToFreeze.length; fIdx++) {
     sheetInput.getRange(rowsToFreeze[fIdx].row, 6)
       .setValue(rowsToFreeze[fIdx].value)
       .setNumberFormat("Rp #,##0");
   }
   ```
7. **Penjelasan Masalah:** `migrasiV2(false)` tidak memperoleh `LockService.getScriptLock()`. Selain itu, langkah pembekuan tarif menulis kolom F satu sel per iterasi (`setValue` + `setNumberFormat`), bukan operasi batch.
8. **Penyebab Teknis:** Skrip migrasi dirancang untuk eksekusi manual satu kali dari editor Apps Script tanpa mempertimbangkan trafik web app bersamaan.
9. **Dampak:** Jika dijalankan saat aplikasi aktif digunakan (mis. `updateSettings` mengubah `SETTING!B1` atau `saveMeter`/`reviseMeter` menulis `INPUT METER`), terdapat risiko *race condition* dan waktu eksekusi lama pada jumlah pelanggan besar.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Bungkus eksekusi non-dry-run dengan `LockService.getScriptLock().tryLock(15000)` + `finally releaseLock()`, dan ganti loop per sel kolom F menjadi pembaruan batch (`getRange(2, 6, numRows, 1).setValues(...)`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-02 — Fallback Diam-Diam ke `SETTING!B1` Saat Formula Tarif Bernilai `0`/Error & Tanpa Cek `maxColumns`
1. **ID Temuan:** `T6-02`
2. **Nama Modul:** Pembekuan Tarif Historis
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:262–280`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:**
   ```js
   // Migrasi.gs:276-278
   var currentTarifNum = Number(inputVals[rIdx][5]);
   var frozenValue = (isFinite(currentTarifNum) && currentTarifNum > 0) ? currentTarifNum : defaultTarif;
   rowsToFreeze.push({ row: rIdx + 2, value: frozenValue });
   ```
7. **Penjelasan Masalah:**
   - Apabila sel formula kolom F pada baris tercatat mengevaluasi ke `0` atau nilai error (`#REF!`, `#ERROR!`, `NaN`), migrasi diam-diam membekukannya menggunakan `SETTING!B1` (`defaultTarif`) tanpa menambahkan pesan ke `warnings`.
   - Pembacaan `sheetInput.getRange(2, 1, numRows, 6)` (`:262`) tidak memeriksa `sheetInput.getMaxColumns() >= 6` terlebih dahulu (berbeda dari pemeriksaan `maxCols` pada langkah `RIWAYAT PEMBAYARAN`, `AUDIT_LOG`, dan `PENGAJUAN_REVISI`).
8. **Penyebab Teknis:** Fallback defensif agar kolom tarif tidak dibekukan pada angka `NaN`.
9. **Dampak:** Risiko kecil membekukan tarif yang salah tanpa sepengetahuan operator bila ada baris formula rusak atau tarif khusus `0`.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan peringatan eksplisit ke `warnings` (atau lewati baris tersebut untuk tinjauan manual) jika `currentTarifNum` bukan angka positif yang valid, dan cek `sheetInput.getMaxColumns() >= 6`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-03 — Backup Drive Selalu Dibuat Walau `changedCount === 0` & Tanpa Guard `typeof` / Folder Induk
1. **ID Temuan:** `T6-03`
2. **Nama Modul:** Backup Migrasi Drive
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:41–53`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:**
   ```js
   // Migrasi.gs:43-44
   backupCopy = DriveApp.getFileById(ss.getId()).makeCopy(plannedBackupName);
   bersihkanSheetUsersPadaBackup_(backupCopy);
   ```
7. **Penjelasan Masalah:**
   - Salinan backup selalu dibuat di awal fungsi bahkan saat spreadsheet sudah V2 penuh (`changedCount === 0`).
   - `makeCopy(plannedBackupName)` menyimpan file di root Drive (bukan folder induk spreadsheet).
   - Pemanggilan `bersihkanSheetUsersPadaBackup_` tidak mengecek `typeof === "function"` (berbeda dari helper lintas file lain di baris `364, 367, 370`).
   - Pesan exception mentah `errBackup` diteruskan ke `Error(...)` (`:51`).
8. **Penyebab Teknis:** Eksekusi backup dijalankan linear sebagai langkah 1 sebelum deteksi perubahan.
9. **Dampak:** Rendah — hanya menumpuk file backup duplikat jika `migrasiV2()` dijalankan berulang, dan berisiko gagal (`ReferenceError`, tertangkap `catch` sehingga aman membatalkan) jika file `Api.gs` belum terpasang.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Lakukan deteksi kebutuhan perubahan terlebih dahulu (seperti mode dry-run); hanya buat backup jika memang ada perubahan (`plannedChanges > 0`), simpan di folder induk spreadsheet, dan tambahkan guard `typeof bersihkanSheetUsersPadaBackup_ === "function"`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-04 — `migrasiV2` Tidak Mencatat Eksekusi ke `AUDIT_LOG`
1. **ID Temuan:** `T6-04`
2. **Nama Modul:** Jejak Audit Migrasi
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:364–373`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:** Setelah `SpreadsheetApp.flush()`, `clearAllDataCache_()`, dan `naikkanDataVersion_()`, `migrasiV2` hanya memanggil `Logger.log(summary)` (`:391`) — tidak memanggil `tulisAudit_`.
7. **Penjelasan Masalah:** Perubahan skema dan pembekuan tarif yang dilakukan `migrasiV2(false)` hanya tercatat di log sementara Apps Script (yang otomatis hilang), tidak terekam permanen di sheet `AUDIT_LOG`.
8. **Penyebab Teknis:** Belum mengintegrasikan helper `tulisAudit_` yang sudah ada di `Code.gs`.
9. **Dampak:** Kurangnya jejak audit permanen pada sheet jika pernah terjadi perubahan struktur/tarif via migrasi.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Panggil `if (typeof tulisAudit_ === "function") tulisAudit_(...)` ketika `!isDryRun && changedCount > 0` dengan metadata `backupName`, `changedCount`, dan ringkasan langkah.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-05 — Duplikasi Skema Header & Inkonsistensi Proteksi `AUDIT_LOG` Dibanding `Setup.gs`
1. **ID Temuan:** `T6-05`
2. **Nama Modul:** Konsistensi Skema Backend
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:116–239`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:** Pembuatan `AUDIT_LOG` (`:126–146`) tidak memanggil `sheetAudit.protect().setWarningOnly(true)` (berbeda dari `Setup.gs:683–687`), dan header `auditHeaders` / `revReqHeaders` didefinisikan ulang di `Migrasi.gs`.
7. **Penjelasan Masalah:** Bila `AUDIT_LOG` dibuat oleh `migrasiV2()` (bukan `setupSemuaSheet()`), sheet tersebut tidak mendapatkan proteksi warning-only yang diterapkan `Setup.gs`.
8. **Penyebab Teknis:** Skrip migrasi dibuat berdiri sendiri tanpa memanggil `setupSheetAuditLog` / `setupSheetPengajuanRevisi`.
9. **Dampak:** Rendah — perbedaan konfigurasi minor bergantung pada urutan eksekusi `Migrasi.gs` vs `Setup.gs`.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Panggil helper terpusat dari `Setup.gs` (dengan guard `typeof`) atau selaraskan proteksi dan definisi header pada satu sumber tunggal.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-06 — Cakupan Migrasi Belum Mencakup `INPUT METER` Kolom K & `USERS` Kolom F
1. **ID Temuan:** `T6-06`
2. **Nama Modul:** Kelengkapan Migrasi Skema
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:7–15`, `Migrasi.gs:27–362`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:** `migrasiV2` hanya memeriksa `RIWAYAT PEMBAYARAN` (`I:L`), `AUDIT_LOG` (`A:K`), `PENGAJUAN_REVISI` (`A:P`), pembekuan tarif kolom F `INPUT METER`, dan `SETTING!B8:B9`.
7. **Penjelasan Masalah:** Header kolom terbaru `INPUT METER!K1` (`LINK FOTO`) dan `USERS!F1` (`LAST_ACTIVE`) tidak dilengkapi oleh `migrasiV2`, sehingga tetap bergantung pada menjalankan `setupSemuaSheet()` secara terpisah (atau auto-add saat penulisan API).
8. **Penyebab Teknis:** Fitur foto meter & `LAST_ACTIVE` ditambahkan terpisah dari skrip migrasi V2 awal.
9. **Dampak:** Rendah — dokumentasi upgrade harus menyebutkan keduanya (`migrasiV2` dan `setupSemuaSheet`) agar tidak ada header yang tertinggal pada spreadsheet versi lama.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Cantumkan instruksi menjalankan `setupSemuaSheet()` setelah `migrasiV2()` atau tambahkan pengecekan non-destruktif kolom `K1` dan `F1` ke `migrasiV2()`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-07 — Batas Format `@` Statis & Cek Header `AUDIT_LOG` Tidak Per Kolom
1. **ID Temuan:** `T6-07`
2. **Nama Modul:** Format & Pemulihan Header
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:92–103`, `133`, `152–154`, `195–196`, `233–235`
5. **Nama Fungsi:** `migrasiV2`
6. **Bukti Kode:** `sheetAudit.getRange("A2:A1000").setNumberFormat("@")` (`:133`); `auditRow1Empty = existingAuditRow1.every(...)` (`:152`); `PENGAJUAN_REVISI` melewatkan format `@` untuk kolom `G:H` (`:195–196, 234–235`); `RIWAYAT PEMBAYARAN` membatasi `formatRows = Math.max(100, lastRow - 1)` (`:92`).
7. **Penjelasan Masalah:** Pola batas format dan pemulihan header pada `Migrasi.gs` memiliki celah minor serupa dengan `Setup.gs` (`T5-07`, `T5-08`).
8. **Penyebab Teknis:** Salinan pola format awal dari `Setup.gs`.
9. **Dampak:** Risiko rendah auto-parse format pada baris baru di luar rentang statis atau satu sel header kosong yang tidak terdeteksi.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Selaraskan dengan perbaikan `T5-07` dan `T5-08` (pemulihan per kolom kosong dan format rentang teks penuh bila sesuai).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T6-08 — Kekuatan Implementasi `Migrasi.gs` yang Terbukti Baik
1. **ID Temuan:** `T6-08`
2. **Nama Modul:** Migrasi Skema V2
3. **Lokasi File:** `Migrasi.gs`
4. **Nomor Baris:** `Migrasi.gs:23–53`, `67–81`, `309–327`, `365–373`
5. **Nama Fungsi:** `migrasiV2DryRun`, `migrasiV2`
6. **Bukti Kode:** Tersedia mode simulasi `migrasiV2DryRun()`, backup Drive teredaksi `USERS` (plus penghapusan backup parsial jika redaksi gagal), penolakan menimpa header `RIWAYAT PEMBAYARAN` yang berbeda, perlindungan nilai kustom `SETTING!B8`/`B9`, pemrosesan idempoten, dan penaikan `dataVersion` hanya bila `changedCount > 0`.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai praktik baik yang wajib dipertahankan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Meminimalkan risiko kerusakan data saat upgrade skema spreadsheet lama.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan seluruh kontrol keamanan ini saat menambahkan `LockService` (`T6-01`) dan pencatatan `AUDIT_LOG` (`T6-04`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## 3. Ringkasan Akhir Audit Backend Google Apps Script (Tahap 3–6)

| File | Tahap | Baris | Kritis | Tinggi | Sedang | Rendah | Info | Total |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `Api.gs` | Tahap 3 | 4.747 | 0 | 3 | 5 | 5 | 1 | 14 |
| `Code.gs` | Tahap 4 | 2.754 | 0 | 1 | 5 | 5 | 1 | 12 |
| `Setup.gs` | Tahap 5 | 761 | 0 | 1 | 4 | 4 | 1 | 10 |
| `Migrasi.gs` | Tahap 6 | 410 | 0 | 0 | 2 | 5 | 1 | 8 |
| **Total** | **Tahap 3–6** | **8.672** | **0** | **5** | **16** | **19** | **4** | **44** |

*(Catatan: `T3-06` telah diturunkan dari SEDANG ke RENDAH setelah verifikasi silang `Code.gs:2073–2078` pada Tahap 4. Temuan autentikasi/sesi/RBAC `Api.gs` berada terpisah di `audit/02-AUTENTIKASI-KEAMANAN.md`.)*

## 4. Transisi ke Tahap Berikutnya

- **Tahap Selesai:** Tahap 6 — Audit `Migrasi.gs` (seluruh 4 file backend GAS selesai diperiksa penuh).
- **Tahap Berikutnya:** **Tahap 7 — Audit Google Sheets dan Integritas Database** (`audit/04-INTEGRITAS-GOOGLE-SHEETS.md`: konsistensi nama/kolom/tipe/relasi lintas seluruh sheet dan kode frontend/backend, termasuk `SETTING`, `DATA PELANGGAN`, `INPUT METER`, `PEMBAYARAN`, `RIWAYAT PEMBAYARAN`, `LAPORAN`, `DASHBOARD`, `USERS`, `AUDIT_LOG`, `PENGAJUAN_REVISI`, dan `ARSIP *`).
