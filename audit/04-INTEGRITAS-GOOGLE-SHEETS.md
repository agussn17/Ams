# 04 — AUDIT GOOGLE SHEETS DAN INTEGRITAS DATABASE

- **Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Tahap:** Tahap 7 — Audit Google Sheets dan Integritas Database
- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **File yang Diperiksa / Disilangkan:** `Setup.gs`, `Migrasi.gs`, `Code.gs`, `Api.gs`, `src/types/index.ts`, `src/utils/sheetGenerator.ts`, `src/utils/appsScriptCode.ts`
- **Jumlah Temuan Tahap 7:** **8 temuan** — `0 KRITIS`, `1 TINGGI`, `3 SEDANG`, `3 RENDAH`, `1 INFORMASI`.

> **Koreksi Penting terhadap Tahap 5 (`T5-09`):** Pemeriksaan lintas file terhadap `src/utils/appsScriptCode.ts:192–195` membuktikan bahwa `var customerData = []`, `var meterData = []`, `var sample = []`, dan `var txData = []` di `Setup.gs` **bukan kode mati**, melainkan *injection hooks* aktif untuk fungsi `generateSetupGsCode()`. Catatan `T5-09` pada `audit/03-AUDIT-BACKEND.md` dan `audit/00-INDEX-AUDIT.md` telah dikoreksi.

---

## 1. Peta Skema 10 Sheet Inti & 3 Sheet Arsip

Seluruh nama sheet dan jumlah kolom **konsisten 100%** di `Setup.gs`, `Migrasi.gs`, `Code.gs`, `Api.gs`, dan `src/utils/sheetGenerator.ts`:

| Sheet | Rentang / Kolom | Primary Key / Relasi | Sumber Pembacaan Utama | Catatan |
|---|---|---|---|---|
| `SETTING` | `A1:B9` | Kunci baris (`B1` tarif, `B2` nama usaha, `B3` periode, `B4` alamat, `B5` kontak, `B6` catatan struk, `B7` rekening, `B8` batas lonjakan, `B9` batas rekonsiliasi) | `Api.gs:3309`, `Code.gs:112,315,323,1790` | Format `B3` text (`@`) |
| `DATA PELANGGAN` | `A:E` (5 kolom) | `ID` (kolom A, unik secara logika case-insensitive) | `Api.gs:4413`, `Code.gs:427` | `A=ID, B=Nama, C=Meter Awal, D=Tunggakan, E=Status` |
| `INPUT METER` | `A:K` (11 kolom) | FK `ID` (kolom A) → `DATA PELANGGAN!A` | `Api.gs:4453`, `Code.gs:574` | `A..J` + `K=LINK FOTO` |
| `PEMBAYARAN` | `A:I` (9 kolom) | `No Transaksi` (kolom A), FK `ID Pelanggan` (kolom C) | *Write-only / mirror* (`Code.gs:1204,1633,1858`) | Tidak dibaca `Api.gs` sebagai sumber kebenaran *(lihat `T7-01`)* |
| `RIWAYAT PEMBAYARAN` | `A:L` (12 kolom) | `ID Transaksi` (kolom A), FK `ID Pelanggan` (kolom C / `"SYS"`) | `Api.gs:4006, 4419` (sumber kebenaran) | Menampung 4 jenis entri via kolom G `Metode` *(lihat `T7-05`)* |
| `LAPORAN` | `A:G` (header baris 4, data baris 5+) | Formula `INDEX` ke `INPUT METER` | Tampilan spreadsheet | Kapasitas dinamis via `ensureLaporanRowCapacity_` |
| `DASHBOARD` | `A1:F1`, `A3:B16` | Formula agregasi ke `SETTING`, `DATA PELANGGAN`, `INPUT METER`, `RIWAYAT PEMBAYARAN` | Tampilan spreadsheet | `SUMPRODUCT` rentang terbuka *(lihat `T5-03`)* |
| `USERS` | `A:F` (6 kolom) | `ID` (A), `Username` (B) | `Api.gs` auth | `C=Password (hash)`, `D=Role`, `E=Nama Lengkap`, `F=LAST_ACTIVE`; proteksi warning-only |
| `AUDIT_LOG` | `A:K` (11 kolom) | `RequestId` (B) / append-only | `Api.gs:4543`, `Code.gs:136` | Proteksi warning-only (kecuali dibuat dari `Migrasi.gs`, *lihat `T6-05`*) |
| `PENGAJUAN_REVISI` | `A:P` (16 kolom) | `ID_AJUAN` (A), `STATUS` (M) | `Api.gs:3488,3563`, `Code.gs:1978` | Belum diberi proteksi sheet (*lihat `T5-05`*) |
| `ARSIP PELANGGAN <periode>` | `A:E` (maks 99 char) | Snapshot nilai beku dari `DATA PELANGGAN` | `Api.gs:4180`, `Code.gs:1912` | Dibuat saat `eksekusiTutupPeriode` |
| `ARSIP METER <periode>` | `A:K` (maks 99 char) | Snapshot nilai beku dari `INPUT METER` | `Api.gs:4165+`, `Code.gs:1911` | Foto kolom K dibersihkan via `bersihkanFotoArsipLama_` |
| `ARSIP TRANSAKSI <periode>` | `A:L` (maks 99 char) | Baris terfilter `RIWAYAT PEMBAYARAN` periode terkait | `Api.gs:4260`, `Code.gs:1926` | Disinkronkan saat revisi/batal via `sinkronkanBarisArsipTransaksi_` |

---

## 2. Daftar Temuan Tahap 7

#### T7-01 — Dual-Write `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` Tanpa Rekonsiliasi & Komentar Tipe TS Tidak Sesuai
1. **ID Temuan:** `T7-01`
2. **Nama Modul:** Skema Transaksi & Sumber Kebenaran
3. **Lokasi File:** `Setup.gs`, `Code.gs`, `Api.gs`, `src/types/index.ts`
4. **Nomor Baris:** `Setup.gs:331–334, 382–386`, `Code.gs:1186–1218, 1456–1471, 1630–1642`, `Api.gs:4006–4036`, `src/types/index.ts:63–75`
5. **Nama Fungsi:** `mapRiwayatRowsToTransactions_`, `prosesPembayaran`, `revisiPembayaranApi`, `batalkanPembayaran`
6. **Bukti Kode:**
   - `PEMBAYARAN` (`Setup.gs:331–334`): `E=Total Tagihan, F=Jumlah Bayar, G=Sisa Tunggakan, H=Status Pembayaran, I=Keterangan / Kasir`.
   - `RIWAYAT PEMBAYARAN` (`Setup.gs:382–386`): `E=Jumlah Bayar, F=Sisa Tunggakan, G=Metode, H=Petugas / Kasir, I=SERVER_TS, J=CLIENT_TS, K=CATATAN, L=KASIR_USERNAME`.
   - `Api.gs:4021–4023`: `totalTagihan: rMetodeUpper === "PENYESUAIAN" ? 0 : (Number(rData[k][4]) || 0) + rSisa` (direkonstruksi dari `RIWAYAT PEMBAYARAN` karena tidak disimpan sebagai kolom sendiri).
   - `src/types/index.ts:68–72`: komentar `PaymentTransaction` merujuk posisi kolom `PEMBAYARAN` (`E..I`), bukan `RIWAYAT PEMBAYARAN`.
7. **Penjelasan Masalah:** Aplikasi menulis setiap transaksi ke dua sheet dengan urutan kolom berbeda (`PEMBAYARAN` dan `RIWAYAT PEMBAYARAN`), namun API hanya membaca `RIWAYAT PEMBAYARAN` sebagai sumber kebenaran. Tidak ada mekanisme deteksi/rekonsiliasi otomatis jika kedua sheet berbeda (mis. akibat *partial write* `T4-01` atau edit manual sheet `PEMBAYARAN`).
8. **Penyebab Teknis:** Evolusi skema dari tab laporan `PEMBAYARAN` awal ke log terstruktur `RIWAYAT PEMBAYARAN` berkolom `I:L`.
9. **Dampak:** Risiko **divergensi diam-diam** antara angka pada tab `PEMBAYARAN` yang dilihat pemilik spreadsheet vs data aktual pada aplikasi web (`RIWAYAT PEMBAYARAN`), serta risiko kebingungan pengembang karena komentar kolom di `src/types/index.ts`.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Perbaiki urutan penulisan/self-healing (`T4-01`, `T4-08`), tambahkan alat cek konsistensi antara `PEMBAYARAN` dan `RIWAYAT PEMBAYARAN` (atau jadikan `PEMBAYARAN` turunan/formula dari `RIWAYAT PEMBAYARAN`), dan perbarui komentar kolom `src/types/index.ts`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-02 — Generator `Setup.gs` (`appsScriptCode.ts`) Membuang Riwayat Batal/Penyesuaian, Menghilangkan `I:L`, & Formula `;`
1. **ID Temuan:** `T7-02`
2. **Nama Modul:** Generator Kode Setup & Ekspor Skema
3. **Lokasi File:** `src/utils/appsScriptCode.ts`
4. **Nomor Baris:** `src/utils/appsScriptCode.ts:25–27, 126–196`
5. **Nama Fungsi:** `escapeGsString`, `generateSetupGsCode`
6. **Bukti Kode:**
   ```ts
   // src/utils/appsScriptCode.ts:158-165
   const validTransactions = transactions.filter(
     t => !t.isCancelled && !isRevisionLogMethod(t.metode) && t.jumlahBayar > 0
   );
   const transactionRows = validTransactions.map(
     t => `    ["${escapeGsString(t.noTransaksi)}", ..., "${escapeGsString(t.kasir || 'Admin Air')}"]` // hanya 8 kolom A:H!
   );
   ```
   ```ts
   // src/utils/appsScriptCode.ts:137
   const hasMeterInput = m && (m.isRecorded || (m.meterKini !== undefined && m.meterKini !== c.meterAwal));
   ```
7. **Penjelasan Masalah:**
   - `generateSetupGsCode` menyaring keluar transaksi `isCancelled` dan `PENYESUAIAN` negatif (`jumlahBayar <= 0`), sehingga riwayat pembatalan & rekonsiliasi hilang saat kode `Setup.gs` diekspor ulang dari aplikasi.
   - Baris `txData` hanya mencakup 8 kolom (`A:H`), kehilangan `SERVER_TS`, `CLIENT_TS`, `CATATAN`, dan `KASIR_USERNAME` (`I:L`).
   - Heuristik `hasMeterInput` menganggap meter `0` pemakaian (`meterKini === meterAwal`) sebagai belum input apabila `isRecorded` tidak disetel `true`.
   - Formula yang dihasilkan (`:130, 142, 145–152`) kembali meng-*hardcode* pemisah `;`.
   - `escapeGsString` tidak melakukan sanitasi awalan formula (`=`, `+`, `-`, `@`) pada string yang disuntikkan ke sel `DATA PELANGGAN`/`RIWAYAT PEMBAYARAN` (walau `escapeGsString` sudah aman terhadap syntax breakout string JS `\"` dan `\n`).
8. **Penyebab Teknis:** Generator `appsScriptCode.ts` masih mengikuti format array awal sebelum fitur `I:L`, `isRecorded`, dan sanitasi sel ditambahkan.
9. **Dampak:** Bila admin membuat ulang spreadsheet menggunakan script hasil ekspor `generateSetupGsCode`, histori pembatalan, rekonsiliasi negatif, catatan, `kasirUsername`, dan pencatatan pemakaian `0 m³` (tanpa flag `isRecorded`) bisa hilang.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Sertakan kolom `I:L` dan transaksi `DIBATALKAN`/`PENYESUAIAN` dengan penanda eksplisit (atau beri peringatan jelas bahwa ekspor kode hanya membawa transaksi aktif); gunakan `m.isRecorded === true` secara ketat; sanitasi formula injection dengan prefix `'` untuk sel teks.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-03 — Tidak Ada Constraint Unik/FK pada Sheet & Fallback Rekonstruksi Saat Induk Hilang
1. **ID Temuan:** `T7-03`
2. **Nama Modul:** Integritas Relasional Antar-Sheet
3. **Lokasi File:** `Api.gs`, `Code.gs`
4. **Nomor Baris:** `Api.gs:4203–4257, 4475–4483`, `Code.gs:426–442`
5. **Nama Fungsi:** `ambilArchivedReports_`, `ambilSemuaData`, `cariPelangganSaldo`
6. **Bukti Kode:**
   ```js
   // Api.gs:4223-4225 (arsip tanpa ARSIP PELANGGAN)
   var sisaTagihan = matchedCust
     ? Math.max(0, matchedCust.tunggakan)
     : (mStatusRaw === "LUNAS" ? 0 : mTotalTagihan);
   ```
   ```js
   // Api.gs:4480-4483 (INPUT METER tanpa pasangan DATA PELANGGAN)
   } else {
     sisaTagihan = mTotalTagihan;
     finalStatus = sisaTagihan > 0 ? "BELUM LUNAS" : (isRecorded ? "LUNAS" : "BELUM INPUT");
   }
   ```
7. **Penjelasan Masalah:**
   - Google Sheets tidak mendukung `PRIMARY KEY` / `FOREIGN KEY` bawaan. Jika operator mengedit `DATA PELANGGAN` manual dan menyisipkan ID duplikat (mis. dua baris `"A001"`), seluruh loop pencarian (`cariPelangganSaldo`, `revisiPembayaranApi`, `batalkanPembayaran`) berhenti pada baris pertama (`break;`) dan membiarkan baris duplikat tetap usang.
   - Jika baris `INPUT METER` kehilangan induk di `DATA PELANGGAN` (atau arsip kehilangan tab `ARSIP PELANGGAN`), `sisaTagihan` jatuh kembali ke `mTotalTagihan` penuh sehingga pembayaran cicilan yang sudah terjadi tidak terhitung pada tampilan tersebut.
8. **Penyebab Teknis:** Sifat basis data spreadsheet non-relasional tanpa constraint skema.
9. **Dampak:** Risiko inkonsistensi saldo hanya bila terjadi edit manual duplikat ID atau sheet terhapus sebagian.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan pemeriksaan deteksi duplikat ID pada `DATA PELANGGAN` / `INPUT METER` (mis. lewat peringatan diagnostik di `SettingView` atau menu sheet), dan catat peringatan jika `INPUT METER` memiliki ID yatim.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-04 — Bug Format Baris 1–4 & Kehilangan `KASIR_USERNAME` / `CLIENT_TS` pada Ekspor Excel (`sheetGenerator.ts`)
1. **ID Temuan:** `T7-04`
2. **Nama Modul:** Ekspor Template Excel / Rekap
3. **Lokasi File:** `src/utils/sheetGenerator.ts`, `Api.gs`
4. **Nomor Baris:** `src/utils/sheetGenerator.ts:36–49, 203–207`, `Api.gs:4038–4049`
5. **Nama Fungsi:** `appendWorksheet`, `downloadGoogleSheetsTemplate`, `stripInternalTxFields_`
6. **Bukti Kode:**
   ```ts
   // src/utils/sheetGenerator.ts:37-39
   ws.eachRow((row, rowNumber) => {
     if (rowNumber < 5) return; // Melewati baris 2-4 pada DATA PELANGGAN / INPUT METER / PEMBAYARAN / RIWAYAT!
   ```
   ```ts
   // src/utils/sheetGenerator.ts:203-207
   formatTanggal(t.tanggal), // SERVER_TS
   '',                       // CLIENT_TS hilang
   ...,
   t.kasir || ''             // ditulis ke KASIR_USERNAME (padahal nama tampilan, bukan username!)
   ```
7. **Penjelasan Masalah:**
   - Guard `if (rowNumber < 5) return;` berlaku global di `appendWorksheet`, sehingga tidak memformat angka baris 2–4 pada sheet yang datanya mulai di baris 2 (saat ini `downloadGoogleSheetsTemplate` tidak mempassing `colNumFormats`, namun bila digunakan untuk template bernilai numerik akan terlewati).
   - Kolom `L` (`KASIR_USERNAME`) pada template `RIWAYAT PEMBAYARAN` diisi dengan `t.kasir` (nama lengkap tampilan, bukan `username`), dan `CLIENT_TS` selalu dikosongkan (`''`) karena API menghapus `_kasirUsername` sebelum dikirim ke frontend (`Api.gs:4038–4049`).
8. **Penyebab Teknis:** Parameter `startRow` tidak diparameterisasi di `appendWorksheet`, dan model `PaymentTransaction` di frontend tidak menyimpan `kasirUsername`/`clientTs`.
9. **Dampak:** Bila admin mengunduh template Excel lalu mengimpornya kembali ke spreadsheet baru, data kolom `KASIR_USERNAME` berisi nama tampilan (sehingga aturan isolasi pemilik berbasis `username` di `Api.gs` tidak cocok pada data lama hasil re-import!).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan parameter `formatStartRow = 5` di `appendWorksheet`; beri label peringatan jelas bahwa template Excel tidak mengekspor `CLIENT_TS` / `KASIR_USERNAME` asli (atau jangan isi kolom `L` dengan nama tampilan agar tidak membingungkan).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-05 — Pencampuran 4 Jenis Entri dalam Satu Tabel `RIWAYAT PEMBAYARAN`
1. **ID Temuan:** `T7-05`
2. **Nama Modul:** Desain Skema `RIWAYAT PEMBAYARAN`
3. **Lokasi File:** `Code.gs`, `Api.gs`, `Setup.gs`
4. **Nomor Baris:** `Code.gs:934, 1630, 1819`, `Api.gs:4445`
5. **Nama Fungsi:** `revisiMeterPelanggan`, `batalkanPembayaran`, `rekonsiliasiKas`, `ambilSemuaData`
6. **Bukti Kode:** Kolom G (`Metode`) dipakai sebagai diskriminator tipe record: `"Tunai"`, `"Transfer"`, `"DIBATALKAN"`, `"PENYESUAIAN"` (`idPelanggan="SYS"`), dan `"REVISI METER"` (`jumlahBayar=0`). Filter di seluruh sistem juga secara defensif mengecualikan `"REVISI PEMBAYARAN"` meski tidak pernah ada baris tersebut yang disisipkan.
7. **Penjelasan Masalah:** Satu tabel menyimpan transaksi pembayaran, void, penyesuaian kas, sekaligus log revisi meter. Setiap query/formula baru (seperti `SUMPRODUCT` di `DASHBOARD`, `rekonsiliasiKas`, dan laporan frontend) **wajib** selalu mengingat daftar pengecualian `Metode`.
8. **Penyebab Teknis:** Desain awal minimalis agar tidak menambah banyak tab sheet.
9. **Dampak:** Risiko bug regresi bila fitur pelaporan baru lupa memfilter salah satu tipe internal (`REVISI METER`, `REVISI PEMBAYARAN`, `DIBATALKAN`).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Pertahankan helper terpusat (`isRevisionLogMethod` di frontend) dan buat helper padanan di backend GAS agar daftar pengecualian tipe non-kas tidak tersebar di banyak tempat.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-06 — Penulisan `appendRow` Tanpa Format `@` untuk ID Pelanggan Numerik (`"0012"`) di Baris > 100
1. **ID Temuan:** `T7-06`
2. **Nama Modul:** Preservasi Tipe Data Teks/Angka
3. **Lokasi File:** `Code.gs`, `Api.gs`
4. **Nomor Baris:** `Code.gs:1186–1202, 1206–1217, 1812–1829, 1864–1875`
5. **Nama Fungsi:** `prosesPembayaran`, `rekonsiliasiKas`, `ensureReconciliationPaymentRow`
6. **Bukti Kode:**
   ```js
   // Code.gs:1200-1202
   var lastRiwayatRow = sheetRiwayat.getLastRow();
   sheetRiwayat.getRange(lastRiwayatRow, 2).setNumberFormat("@").setValue(tanggalFormat);
   sheetRiwayat.getRange(lastRiwayatRow, 9, 1, 2).setNumberFormat("@").setValues([[serverTs, clientTsStr]]);
   // Kolom A (noTransaksi) & C (idPelanggan) tidak di-set format "@"
   ```
7. **Penjelasan Masalah:** Kolom tanggal (`B`, `I:J`) sudah diproteksi format `"@"` saat penulisan baris baru, tetapi kolom `A` (`noTransaksi`) dan `C` (`idPelanggan`) tidak disetel `"@"`. Untuk baris di atas baris 100 (yang belum diformat oleh `Setup.gs`, lihat `T5-07`), Google Sheets dapat mengubah ID numerik dengan nol di depan (mis. `"0012"`) menjadi angka `12`.
8. **Penyebab Teknis:** Asumsi ID pelanggan selalu berawalan huruf (seperti `"A001"`).
9. **Dampak:** Risiko mismatch relasi pelanggan bila instalasi memakai ID pelanggan berupa angka dengan nol di depan pada jumlah transaksi/pelanggan > 100.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Panggil `setNumberFormat("@")` pada kolom `A` dan `C` saat menulis baris baru (atau terapkan format `"@"` pada seluruh kolom `A:A` dan `C:C` di `Setup.gs`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T7-07 — Pertumbuhan Tanpa Batas Sheet Transaksi & Log Tanpa Pengarsipan Otomatis
1. **ID Temuan:** `T7-07`
2. **Nama Modul:** Kapasitas & Retensi Data
3. **Lokasi File:** `Api.gs`, `Code.gs`
4. **Nomor Baris:** `Api.gs:4419–4440, 4554–4565`, `Code.gs:1925–1953, 2622–2735`
5. **Nama Fungsi:** `ambilSemuaData`, `ambilAuditLogsApi_`, `arsipkanPeriode`, `bersihkanFotoArsipLama_`
6. **Bukti Kode:** `arsipkanPeriode` menyalin baris transaksi ke `ARSIP TRANSAKSI <periode>` tetapi **tidak memindahkan/memangkas** baris lama dari `RIWAYAT PEMBAYARAN`; `ambilSemuaData` selalu memuat seluruh `sheetRiwayat.getDataRange().getValues()` sebelum memfilter 3 bulan terakhir di memori (`:4434–4438`).
7. **Penjelasan Masalah:** Dalam penggunaan multi-tahun (ribuan pelanggan × 12 bulan), `RIWAYAT PEMBAYARAN`, `PEMBAYARAN`, `AUDIT_LOG`, dan `PENGAJUAN_REVISI` tumbuh tanpa batas, memperlambat waktu baca API dan berisiko mendekati batas sel Google Sheets (10 juta sel per spreadsheet).
8. **Penyebab Teknis:** Pilihan desain aman agar histori lengkap tetap berada di satu tab sumber.
9. **Dampak:** Degradasi performa bertahap dalam jangka panjang (multi-tahun).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Rencanakan SOP arsip tahunan untuk `RIWAYAT PEMBAYARAN`, `PEMBAYARAN`, dan `AUDIT_LOG` (dengan tetap menjaga backup sebelum pemangkasan).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(ambang batas aktual: PERLU PENGUJIAN RUNTIME)*.

---

#### T7-08 — Konsistensi Skema & Kontrol Proteksi Data yang Terbukti Baik
1. **ID Temuan:** `T7-08`
2. **Nama Modul:** Integritas Google Sheets
3. **Lokasi File:** `Setup.gs`, `Migrasi.gs`, `Code.gs`, `Api.gs`, `src/utils/sheetGenerator.ts`
4. **Nomor Baris:** Seluruh definisi header & pemetaan kolom
5. **Nama Fungsi:** `amanSel_`, `safeCell_`, `sanitizeExcelCell`, `stripInternalTxFields_`, `arsipkanPeriode`
6. **Bukti Kode:**
   - Seluruh 10 sheet inti dan 3 prefix arsip **identik** antara `Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`, dan `sheetGenerator.ts`.
   - Nama tab arsip dipotong aman di 99 karakter (batas Google Sheets 100) dan nama sheet Excel di 31 karakter (`sanitizeSheetName`).
   - Proteksi *formula injection* (`= + - @ \t \r`) aktif baik di backend (`amanSel_` / `safeCell_`) maupun ekspor Excel (`sanitizeExcelCell`).
   - Data sensitif (`password`, `token`, `secret`, `data:image/`) dan field internal (`_kasirUsername`) disaring sebelum dicatat ke `AUDIT_LOG` atau dikirim ke frontend.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan integritas data yang wajib dipertahankan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Menjaga konsistensi dasar lintas modul backend dan ekspor.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan keseragaman skema ini saat memperbaiki `T7-01`–`T7-07`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

## 3. Transisi ke Tahap Berikutnya

- **Tahap Selesai:** Tahap 7 — Audit Google Sheets dan Integritas Database
- **Tahap Berikutnya:** **Tahap 8 — Audit Seluruh Modul Bisnis** (`audit/05-AUDIT-MODUL-BISNIS.md`: rumus pemakaian/tarif/tagihan/tunggakan/cicilan/kembalian, revisi & batal meter/bayar, maker-checker pengajuan revisi, rekonsiliasi kas lintas UI & backend, tutup periode, serta laporan periode & rekonstruksi).
