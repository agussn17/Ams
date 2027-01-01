# AIR Management System

Aplikasi web (PWA) manajemen pencatatan meteran air, penagihan bulanan, kasir pembayaran, laporan keuangan multi-bulan (PDF & Excel), dan kwitansi digital yang terintegrasi dengan **Google Sheets, Google Drive, & Google Apps Script**.

Dirancang responsif untuk **Desktop & Perangkat Mobile (HP Android/iOS)** dengan dukungan **Mode Offline (antrean otomatis & Service Worker `v10`)**, **Autentikasi Pengguna (PBKDF2-HMAC-SHA256 standar RFC 2898 di backend GAS & Web Crypto PBKDF2-HMAC-SHA256 `pbkdf2_v1` 100.000 iterasi di cache lokal)**, serta pembagian hak akses berbasis peran (**Admin**, **Petugas**, dan **Pencatat**).

---

## Fitur Utama

1. **Autentikasi, Keamanan & Hak Akses Berbasis Peran (`Admin`, `Petugas`, `Pencatat`)**
   - **Admin**: Akses penuh ke seluruh fitur, termasuk Dashboard keuangan lengkap, Data Pelanggan, Input & Revisi Meter, Pembayaran, Riwayat Transaksi (termasuk void/revisi kas & rekonsiliasi kas), persetujuan pengajuan revisi, Laporan & Arsip Periode, Pengaturan Sistem, Manajemen Pengguna (`USERS`), Reset Data Operasional, serta Kode Google Apps Script.
   - **Petugas**: Fokus pada operasional lapangan (catat meter, pembayaran & kwitansi per pelanggan, ajukan revisi meter/pembayaran, serta melihat Laporan Pemakaian tanpa metrik kas keseluruhan).
   - **Pencatat**: Khusus pencatatan meter lapangan dan pengajuan revisi meter, tanpa akses ke menu kas/pembayaran maupun pembacaan sheet `RIWAYAT PEMBAYARAN` di backend.
   - Password di-hash menggunakan **PBKDF2-HMAC-SHA256 standar RFC 2898 (`pbkdf2_rfc2898_sha256$`, 3.000 iterasi, salt dari `Utilities.getUuid()`)** pada backend GAS — dengan kompatibilitas verifikasi & *auto-upgrade* otomatis dari format lama (`pbkdf2_sha256$` / `sha256:`) saat login atau verifikasi reset — serta **Web Crypto PBKDF2-HMAC-SHA256 (`pbkdf2_v1`, 100.000 iterasi dengan salt acak 16-byte)** untuk cache lokal.
   - Dilengkapi *rate-limiting* login bertingkat (per-user & global, terpisah dari re-autentikasi ganti password/reset) dengan validasi skema & batas semantik cache (`parseLoginFailStateJson_`, `parseGlobalLoginRateState_`) serta penanganan *fail-closed* `RATE_LIMIT_UNAVAILABLE` saat `CacheService`/lock gagal, validasi ketat `authVersion` (menolak nilai kosong/tidak valid/*unsafe integer*, dengan batas safe-integer pada `bumpUserAuthVersion_`), token sesi *fail-closed* dengan verifikasi `deleteProperty` saat *eviction* batas 5 sesi (`AUTH-003`), pembaruan *epoch* sesi saat token berubah untuk username yang sama lintas tab (`AUTH-002`), penomoran ID pengguna tanpa pemotongan (`U1000+`, `USER-001`), pembatasan ukuran body `doPost` berbasis byte UTF-8 (`API-001`), validasi periode & `actionId` saat tautan foto tertunda ditulis (`PHOTO-001`), `onEdit` yang tidak membersihkan cache secara non-atomik bila lock gagal (`SYNC-002`), validasi snapshot pengajuan revisi langsung dari server, pembacaan `AUDIT_LOG` bertahap per 500 baris dari akhir (`AUDIT-PERF-001`), serta penyamaran kolom password `USERS` (`[REDACTED]`) dengan verifikasi ulang pada setiap salinan backup Google Drive (`DR-005`).

2. **Pencatatan Meteran, Foto Bukti & Deteksi Anomali**
   - Input angka meter bulanan dengan kalkulasi otomatis pemakaian ($m^3$), biaya air, akumulasi tunggakan sebelumnya, dan total tagihan.
   - Peringatan dan konfirmasi ulang otomatis apabila angka meter lebih kecil dari meter lalu atau terjadi lonjakan pemakaian melebihi batas wajar (`SETTING!B8`).
   - Kompresi foto meteran otomatis di browser dan unggah langsung ke folder Google Drive (`FOTO METER AIR`) dengan tautan tersimpan di sheet `INPUT METER`; saat offline, foto bukti meter disimpan sementara di **IndexedDB** sebelum diunggah ke Google Drive.
   - Dukungan revisi/reset catatan meter (khusus Admin) lengkap dengan jejak log audit.

3. **Kasir Pembayaran, Cicilan & Kwitansi**
   - Mendukung pembayaran lunas maupun cicilan melalui Tunai atau Transfer.
   - Penerbitan struk/kwitansi cetak (58mm / 80mm), ekspor PDF kwitansi, dan kirim rincian tagihan/kwitansi via WhatsApp.
   - Fitur revisi nominal dan pembatalan transaksi (void) yang otomatis mengembalikan saldo tagihan pelanggan.

4. **Laporan Multi-Bulan & Tutup Periode**
   - Rekapitulasi periode berjalan dan arsip/rekonstruksi periode sebelumnya.
   - Ekspor laporan ke **PDF** maupun **Excel (`.xlsx`)** per periode atau gabungan seluruh bulan.
   - Tutup periode bulanan (rollover) otomatis mengarsipkan data bulan berjalan (`ARSIP METER`, `ARSIP PELANGGAN`, dan `ARSIP TRANSAKSI`), memindahkan Meter Kini menjadi Meter Awal bulan berikutnya, dan membawa sisa tunggakan.

5. **Mode Offline, PWA & Cadangan Data (Backup JSON + Retensi Drive)**
   - Dapat dipasang langsung ke layar utama HP Android/Desktop sebagai aplikasi (**PWA**) dengan Service Worker `air-pages-v10` / `air-assets-v10` yang melakukan *precache best-effort* untuk tampilan operasional inti (`DashboardView`, `DataPelangganView`, `InputMeterView`, `PembayaranView`, serta modal pendukung ringan).
   - Transaksi dan pencatatan meter saat sinyal terputus otomatis masuk ke antrean offline dan tersinkronisasi saat perangkat kembali online.
   - Backend menyediakan cache `getAllData` multi-kunci aman UTF-8 (batas 90.000 byte UTF-8 per chunk, hingga 7 chunk) dengan *rollback* otomatis bila penulisan cache gagal, status & *retry* terbatas backup harian (`AIR_DAILY_BACKUP_STATUS_V1`, `retryBackupHarianOtomatis` maks. 3x/hari saat lock sibuk), pembersihan otomatis salinan backup yang gagal/tidak terverifikasi di `buatBackupHarianOtomatis()` dan `tutupPeriode()`, fungsi terjadwal `flushPendingAuditLogsScheduled()` untuk menguras antrean audit tertunda, serta pembersihan retensi backup Google Drive otomatis (`BACKUP_AIR_*`, `BACKUP_HARIAN_AMS_*`, `BACKUP_TUTUP_PERIODE_*`, `BACKUP_AIR_RESET_*`, dan `BACKUP_MIGRASI_V2_*`).
   - Pada sisi klien, impor pelanggan massal menolak baris CSV berkoma ambigu tanpa tanda kutip maupun kolom berlebih (`BULK-001`) serta mencadangkan ID eksplisit batch pada mode tambah (`BULK-002`), formulir tambah/edit pelanggan (`DataPelangganView`) memvalidasi batas angka non-negatif/`<= 9.999.999 m³` serta menormalkan kunci pencocokan ID, `InputMeterView`, `PembayaranView`, dan `MeterRevisionModal` memvalidasi batas angka hingga `9.999.999 m³` / `Rp 999.999.999` tanpa mengonversi input kosong/`NaN` secara diam-diam, menormalkan kunci pencocokan ID pelanggan & nomor transaksi, serta mengunci tombol hapus foto pada baris tercatat untuk peran non-admin, `SettingView` menolak `tarifDefault`, `batasLonjakan`, dan `batasSelisihRekonsiliasi` yang tidak valid/negatif/berlebih alih-alih meresetnya diam-diam, membatasi ukuran file impor JSON (`<= 5 MB`) sebelum dibaca, serta menonaktifkan tombol *Logout Paksa* saat penghapusan akun yang sama sedang berjalan, impor JSON memvalidasi `meterKini >= meterLalu`, `idAjuan`, keunikan `noTransaksi`, dan nominal pembayaran (`IMPORT-001`), sinkronisasi antrean offline memakai fallback *lease-lock* `localStorage` dengan perpanjangan *heartbeat* otomatis dan penghentian bila kepemilikan *lease* hilang ketika Web Locks tidak tersedia (`OFFLINE-001` / `F-04`; catatan: `localStorage` tetap tidak menyediakan *compare-and-swap* atomik sekuat Web Locks), *polling* perubahan data menambahkan *jitter* acak ±15% (`PERF-007`), laporan hasil rekonstruksi menampilkan tanda `—`/`-` untuk kolom `pemakaian` & `biayaAir` yang tidak tersedia di tampilan web, pratinjau cetak A4 (`ReportPrintModal`), ekspor Excel, maupun ekspor PDF (`REPORT-001`) dengan sisa piutang per baris di-*clamp* non-negatif (`>= 0`), log revisi (`RevisionLogModal`) membedakan entri `DIREVISI`, `DIBATALKAN` (`BATAL_TRANSAKSI`), dan `Ganti Foto` (`GANTI_FOTO`) berdasarkan tipe log, modal tutup periode (`PeriodeRolloverModal`) dan sinkronisasi (`SyncModal`) terkunci selama proses berjalan, `MeterRevisionModal` dan `PaymentRevisionModal` memasang *focus-trap* dialog serta *aria-label* tombol tutup, pembatalan transaksi/reset meter di `RiwayatPembayaranView`, `PaymentRevisionModal`, dan `MeterRevisionModal` mewajibkan input alasan eksplisit (tanpa teks bawaan), kwitansi/WhatsApp transaksi bulan lampau tidak mencampur angka meter bulan aktif, unduhan file/CSV pada `AppsScriptHubView` dan `AuditLogView` menunda `URL.revokeObjectURL` 1 detik untuk mencegah pembatalan unduhan di browser seluler/Safari, dan tes koneksi login memperingatkan server `< API v3` selaras dengan *gate* kompatibilitas API v3 yang *fail-closed* (`COMPAT-001`).
   - Fitur ekspor/impor cadangan data JSON, unduh template Excel multi-sheet, serta fitur **Reset Data Default** yang memverifikasi password Admin ke server terlebih dahulu (`verifyOnly: true`, tanpa efek samping hapus cache/audit palsu) sebelum mengunduh cadangan JSON dan membuat backup Google Drive (kolom password `USERS` disamarkan menjadi `[REDACTED]`) lalu mengosongkan data operasional.
   - Pada browser Android lama (WebView/Chrome `< 111`), aplikasi menampilkan banner peringatan pembaruan WebView/Chrome karena CSS produksi Tailwind v4 masih memakai `color-mix()`, `@layer`, dan `@property` (meskipun aturan `:has()` telah dihapus dan output CSS saat ini tidak memuat `oklch()`).

---

## Struktur Google Sheets (10 Sheet Terintegrasi)

1. **`DASHBOARD`** — Ringkasan KPI tarif, periode aktif, total pelanggan, pemakaian air, tagihan berjalan, kas masuk (formula tunggal yang mengecualikan transaksi batal/revisi), dan sisa tunggakan.
2. **`DATA PELANGGAN`** — Master data pelanggan (`ID`, `Nama Pelanggan`, `Meter Awal`, `Tunggakan`, `Status`).
3. **`INPUT METER`** — Pencatatan meter periode aktif (`A:K`) lengkap dengan kalkulasi otomatis pemakaian, pembekuan tarif per baris tercatat, tagihan, status, dan `LINK FOTO` Google Drive.
4. **`PEMBAYARAN`** — Log transaksi pembayaran dan status pelunasan per tagihan.
5. **`RIWAYAT PEMBAYARAN`** — Jurnal kas masuk (`A:L`), revisi meter, penyesuaian rekonsiliasi, transaksi dibatalkan, serta cap waktu server/klien (`SERVER_TS`, `CLIENT_TS`, `CATATAN`, `KASIR_USERNAME`).
6. **`LAPORAN`** — Rekapitulasi tagihan dan pemakaian air hingga 500 pelanggan.
7. **`SETTING`** — Konfigurasi sistem (`Tarif Default`, `Nama Usaha`, `Periode Aktif`, `Alamat Usaha`, `Kontak / No WA`, `Catatan Struk`, `Rekening Kasir`, `Batas Lonjakan Pemakaian (m³)`, `Batas Selisih Rekonsiliasi`).
8. **`USERS`** — Daftar akun login, hak akses, dan aktivitas terakhir (`ID`, `Username`, `Password`, `Role`, `Nama Lengkap`, `LAST_ACTIVE`); template unduhan hanya mengekspor header tanpa password.
9. **`AUDIT_LOG`** — Log audit terstruktur (`Timestamp`, `RequestId`, `Username`, `Role`, `Aksi`, `EntityType`, `EntityId`, `Sebelum`, `Sesudah`, `Alasan`, `Meta`) untuk melacak setiap perubahan penting.
10. **`PENGAJUAN_REVISI`** — Antrean dan riwayat pengajuan revisi meter/pembayaran (`A:P`) untuk alur persetujuan *maker-checker* oleh Admin (`ID_AJUAN`, `TIMESTAMP`, `TIPE`, `TARGET_ID`, `NAMA_PELANGGAN`, `PERIODE`, `DATA_LAMA_JSON`, `DATA_BARU_JSON`, `ALASAN`, `PEMOHON_USERNAME`, `PEMOHON_NAMA`, `PEMOHON_ROLE`, `STATUS`, `ADMIN_NAMA`, `ADMIN_TIMESTAMP`, `CATATAN_ADMIN`).

---

## Panduan Pemilik (Workflow No-Code / Low-Code)

Panduan ini ditujukan bagi pemilik atau pengelola usaha yang ingin memperbarui dan mengelola aplikasi **tanpa perlu membuka terminal, Command Prompt, atau VS Code**.

### 1. Arsitektur Sistem (No-Code / Low-Code)
- **Frontend (Antarmuka Aplikasi):** Diedit langsung melalui **Google AI Studio**, disimpan di repositori **GitHub**, dan di-hosting otomatis oleh **Cloudflare Pages**.
- **Backend & Database:** Menggunakan **Google Sheets** sebagai basis data, **Google Drive** sebagai penyimpanan foto meteran, dan **Google Apps Script (GAS)** sebagai server API.

### 2. Cara Update Tampilan (Frontend)
1. Buka project aplikasi Anda di **Google AI Studio**.
2. Lakukan perubahan tampilan atau fitur melalui kolom chat **AI Studio**.
3. Setelah perubahan selesai dan sesuai, buka menu **GitHub** di AI Studio lalu klik **"Push / Sync"**.
4. **Cloudflare Pages** akan otomatis mendeteksi pembaruan di GitHub, melakukan proses *build*, dan merilis versi terbaru ke alamat web Anda.

### 3. Cara Update Server / Database (Backend)
1. Buka aplikasi, login sebagai **Admin**, lalu masuk ke menu **Setting > Pengaturan Google Apps Script URL > Alat Setup & Developer > Lihat Kode Apps Script** (atau langsung lihat file di root project AI Studio).
2. Salin (*Copy*) kode terbaru pada masing-masing file di root project: `Setup.gs`, `Code.gs`, `Api.gs`, dan `Migrasi.gs`.
3. Buka Google Spreadsheet Anda, lalu masuk ke editor Apps Script melalui menu **Ekstensi > Apps Script** dan tempel (*Paste*) kode terbaru ke file yang sesuai.
4. Klik tombol **Deploy** (*Terapkan*) > **Manage deployments** (*Kelola penerapan*) > klik ikon **Edit (Pensil)** > pada pilihan versi pilih **"New version"** (*Versi baru*) > klik **Deploy**.

### 4. Cara Menghubungkan Frontend ke Database
1. Buka aplikasi web Anda (hasil hosting Cloudflare Pages atau preview), lalu login sebagai **Admin**.
2. Masuk ke menu **Setting**, lalu buka panel **Pengaturan Google Apps Script URL**.
3. Tempel (*Paste*) **URL Web App** dari Google Apps Script (yang berakhiran `/exec`) ke kolom **Google Apps Script Web App URL**.
4. Klik **Simpan URL**.

---

## Panduan Pengembang / Developer (Lokal & Produksi)

### Prasyarat
- [Bun](https://bun.sh) (direkomendasikan, sesuai `bun.lock` proyek).

### Menjalankan Secara Lokal
```bash
# 1. Clone atau unduh repositori proyek
git clone <URL_REPOSITORI_ANDA>
cd <NAMA_FOLDER_PROYEK>

# 2. Instal dependensi
bun install

# 3. Jalankan server pengembangan (default port 3000)
bun run dev
```

Buka browser dan akses `http://localhost:3000`.

### Type-Check, Test & Build Produksi
```bash
bun run lint
bun run test
bun run build
```
Hasil build statis berada di folder `dist/`, siap di-deploy ke **Cloudflare Pages**, **Vercel**, **Netlify**, atau web server statis lainnya. Suite verifikasi otomatis (`npm test` / `bun run test`) saat ini mencakup **216 tes** (`fullBackendAndOffline.test.ts` — 36 tes integrasi backend GAS & 9 tes sinkronisasi offline, serta `coreLogic.test.ts` — 171 tes). Jam uji pada `Backend GAS Integration Suite` dikunci ke `2026-12-15T12:00:00+07:00` (`vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })` + `vi.setSystemTime`) agar selaras dengan fixture periode `Desember 2026` dan tidak bergantung pada tanggal sistem saat dijalankan. Workflow CI (`.github/workflows/ci.yml`) juga memeriksa audit dependensi, sintaks `.gs` (`vm.Script`), `lint`, `test`, `build`, serta kebersihan `dist/` dari sourcemap/`.env`/aset AI Studio.

---

## Panduan Setup & Deploy Backend Google Apps Script

Untuk menghubungkan aplikasi dengan Google Spreadsheet Anda secara online:

1. Buat Google Spreadsheet baru (buka `sheets.new` di browser). **Wajib sebelum menjalankan setup:** buka **File** > **Setelan** (*Settings*) > **Bahasa/Wilayah** (*Locale*) lalu ubah ke **Indonesia** agar seluruh formula Google Sheets yang memakai pemisah argumen `;` (`IFERROR`, `SUMIF`, dsb.) tidak menghasilkan `#ERROR!`.
   - *Catatan tarif & rekonstruksi:* di sisi backend, `revisiMeterPelanggan`, pemulihan `catatMeterPelanggan`, `batalCatatMeter` (`Code.gs`), `updateCustomerApi` (`Api.gs`), `bekukanTarifBarisTercatat_` (`Api.gs`), serta pembekuan formula pada `migrasiV2` (`Migrasi.gs`) kini mempertahankan nilai `tarif = 0` numerik yang eksplisit pada baris `INPUT METER` (sel kosong, boolean, atau tidak valid tetap jatuh kembali ke `tarifDefault` dari sheet `SETTING`). Di sisi frontend, helper bersama `isFrozenMeterTarif` dan `resolveMeterTarif` (`src/utils/formatters.ts`) menjaga konsistensi tarif beku `0` pada `reconcileBalancesByCustomerAuthority`, `handleApplySyncedData`, `SyncModal`, `generateSetupGsCode`, `MeterRevisionModal`, `ReceiptModal`, `InputMeterView`, `PembayaranView`, `DataPelangganView`, `DashboardView`, dan `RiwayatPembayaranView`. Sanitasi formula spreadsheet (`amanSel_` di `Code.gs` dan `safeCell_` di `Api.gs`) menetralkan karakter *newline* di awal (`\n`, `\r`, `\t`, spasi) sebelum simbol `=`, `+`, `-`, atau `@`, selaras dengan frontend. Rekonstruksi laporan periode (`periodReports.ts`) memakai `isRevisionLogMethod` dan *tie-breaker* `noTransaksi` untuk transaksi pada tanggal yang sama. Pada ekspor Excel (`src/utils/sheetGenerator.ts`), sheet template `PEMBAYARAN` mengecualikan log revisi (`REVISI METER` / `REVISI PEMBAYARAN`), sedangkan ringkasan gabungan `Ringkasan Semua Bulan` menampilkan tanda `—` untuk pemakaian periode hasil rekonstruksi serta menghitung status `LUNAS` / `BELUM LUNAS` dari nilai `tunggakan` yang otoritatif.
2. Klik menu **Ekstensi** > **Apps Script**.
3. Buat 4 file skrip di editor Apps Script sesuai file di root project (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`), atau salin langsung dari menu **Setting > Pengaturan Google Apps Script URL > Alat Setup & Developer > Lihat Kode Apps Script** di dalam aplikasi:
   - **`Setup.gs`** — Inisialisasi otomatis ke-10 sheet (termasuk `USERS`, `AUDIT_LOG`, dan `PENGAJUAN_REVISI`) lengkap dengan proteksi *warning-only* idempoten tanpa menghapus data yang sudah ada, serta helper peningkatan proteksi ketat (`applyRestrictedSheetProtectionDetailed_`, wrapper `applyRestrictedSheetProtection_`, dan `upgradeCoreSheetsToRestrictedProtection(ssOpt)`) dengan verifikasi ulang pasca-mutasi dan kode status eksplisit per sheet.
   - **`Code.gs`** — Menu kustom `💧 AIR System` (dialog pembayaran & revisi meter kini menyimpan `noTransaksi`/`actionId` tertunda di `UserProperties` untuk mencegah duplikasi saat *retry* — `CONC-001` / `CONC-002`), logika operasional Google Sheets, arsip/tutup periode dengan pembersihan salinan gagal, `flushPendingAuditLogsScheduled()`, serta backup harian berstatus & *retry* terbatas (`DR-005` / `DR-006`).
   - **`Api.gs`** — Endpoint `doGet` & `doPost` Web App (API v3) dengan autentikasi login, token sesi *fail-closed* & verifikasi *eviction* (`AUTH-003`), validasi ketat `authVersion`, *rate-limiting* fail-closed (`RATE_LIMIT_UNAVAILABLE`), pembatasan payload berbasis byte UTF-8 (`API-001`), hashing password (**PBKDF2-HMAC-SHA256 RFC 2898**), cache multi-kunci aman UTF-8, `getAuditLogs` bertahap 500 baris (`AUDIT-PERF-001`), `onEdit` terlindung lock (`SYNC-002`), validasi snapshot revisi di server, dan sinkronisasi data.
   - **`Migrasi.gs`** — Skrip migrasi skema V2 (`migrasiV2DryRun` & `migrasiV2`) untuk memperbarui spreadsheet versi lama secara aman sekaligus memastikan proteksi *warning-only* terpasang pada seluruh 10 sheet inti secara idempoten.
4. Di editor Apps Script, pastikan **Locale** spreadsheet sudah **Indonesia**, pilih file `Setup.gs`, pilih fungsi **`setupSemuaSheet`** pada dropdown fungsi di bagian atas, lalu klik **Jalankan** (*Run*) dan berikan izin akses Spreadsheet & Drive. Untuk spreadsheet lama yang sudah terpasang, jalankan **`migrasiV2DryRun`** terlebih dahulu untuk simulasi lalu **`migrasiV2`** untuk menerapkan pembaruan skema & proteksi *warning-only*. *(Catatan `ACCESS-001`: proteksi bawaan bersifat **warning-only** agar pemilik spreadsheet tetap mudah mengoperasikan sheet; jika seluruh 10 sheet inti ingin dikunci ke mode **restricted** yang memblokir editor lain, jalankan fungsi **`upgradeCoreSheetsToRestrictedProtection`** di `Setup.gs` secara manual.)*
5. Klik tombol **Terapkan** (*Deploy*) > **Penerapan baru** (*New deployment*) atau perbarui deployment aktif ke **"New version"** (*Versi baru*):
   - Jenis: **Aplikasi Web** (*Web app*)
   - Jalankan sebagai (*Execute as*): **Saya** (*Me*)
   - Yang memiliki akses (*Who has access*): **Siapa saja** (*Anyone*)
6. Salin **URL Web App** (berakhiran `/exec`), lalu masukkan di aplikasi melalui menu **Setting** > **Pengaturan Google Apps Script URL** > **Simpan URL**.

---

## Kontrak Respons API (API v3)

| Endpoint / Aksi | Format Respons Sukses | Catatan / Field Penting |
| --- | --- | --- |
| `GET ?action=ping` | `{ status: "success", apiVersion: 3, message }` | Tanpa data sensitif; dipakai klien untuk memverifikasi `apiVersion >= 3` sebelum menulis data secara online (`COMPAT-001`). |
| `POST getVersion` | `{ success: true, status: "success", dataVersion, apiVersion: 3 }` | Terautentikasi; dieksekusi sebelum `LockService` agar *polling* ringan tidak menahan transaksi. |
| `POST getAllData` | `{ status, apiVersion: 3, dataVersion, settings, customers, meterRecords, transactions, revisionRequests, activePeriodSummary, hasOlderHistory, includeAllHistory }` | Menyertakan `snapshotUnstable: true` bila seqlock tidak stabil; peran `pencatat` menerima `transactions: []`. |
| `POST` mutasi (mis. `saveMeter`, `addPayment`, dll.) | `{ success: true, ... }` | Klien meneruskan field peringatan opsional `auditWarning`, `auditQueueError`, dan `versionRefreshPending` ke banner/toast non-blokir (`CONTRACT-001`/`002`). |
| Respons gagal / *fail-closed* | `{ success: false, status: "error", message, code?, retryable?, authRequired? }` | `authRequired: true` menghentikan *flush* offline tanpa membuang ke dead-letter; `retryable: false` menandakan mutasi sudah dimulai/tidak aman diulang otomatis; `TOKEN_MISMATCH` menolak request bila `token` dan `sessionToken` keduanya diisi dengan nilai berbeda. |

### Matriks Hak Akses Endpoint (`doGet` & `doPost`)

| Jalur / Aksi | Hak Akses | Pembatasan Data / Catatan |
| --- | --- | --- |
| `GET ?action=ping` | Publik | Hanya status & `apiVersion: 3`; seluruh endpoint data ditolak melalui `GET`. |
| `POST login` / `POST logout` | Pra-autentikasi | `login` memakai *rate-limit* global & per-user *fail-closed* (`RATE_LIMIT_UNAVAILABLE`). |
| `POST getVersion`, `changeOwnPassword`, `saveMeter` | `admin`, `petugas`, `pencatat` | Wajib sesi aktif, role valid, dan `authVersion` cocok. |
| `POST getPhoto` | `admin`, `petugas`, `pencatat` | Non-admin hanya dapat mengakses foto periode aktif (`INPUT METER`); foto arsip (`ARSIP METER *`) khusus `admin`. |
| `POST getAllData`, `getTransactions` | `admin`, `petugas`, `pencatat` | `pencatat` menerima `transactions: []`; non-admin hanya bulan aktif tanpa histori lama & tanpa `totalKasMasuk`. |
| `POST submitRevisionRequest` | `admin`, `petugas`, `pencatat` | `pencatat` dibatasi hanya `REVISI_METER` / `RESET_METER`. |
| `POST processPayment` | `admin`, `petugas` | `pencatat` & role tak dikenal ditolak (`forbidden: true`). |
| `POST getUsers`, `getAuditLogs`, `getArchivedReports`, `addUser`, `updateUser`, `deleteUser`, `forceLogoutUser`, `addCustomer`, `updateCustomer`, `deleteCustomer`, `revisePayment`, `reviseMeter`, `resetMeter`, `cancelPayment`, `reconcileCash`, `updateSettings`, `rolloverPeriod`, `syncAllData`/`syncDatabase`, `resetAllData`, `approveRevisionRequest`, `rejectRevisionRequest` | Khusus `admin` | Diuji menyeluruh terhadap `petugas` & `pencatat` pada Test 33; `ambilDaftarUsers` tidak memotong fallback ID baris ≥ 1000 (`U1000+`). |

### Inventaris Penyimpanan Lokal & Perilaku Logout (`F-02` / `F-03`)

| Kunci Penyimpanan | Jenis Data | Perilaku Saat Logout Normal |
| --- | --- | --- |
| `air_system_current_user_v1` (`sessionStorage` & `localStorage`), `air_system_settings_v5`, `air_system_customers_v6`, `air_system_meters_v6`, `air_system_transactions_v6`, `air_system_period_reports_v6`, `air_system_checkpoint_v6`, `air_system_revision_requests_v1` (+ legacy `*_v5`) | Sesi & data operasional cache | **Dihapus** oleh `performSessionExit()`; efek persistensi tidak menulis ulang saat `currentUser === null`. Cache foto privat di memori juga dibersihkan. |
| `air_system_sync_v5` | URL Web App GAS | **Dipertahankan** agar perangkat tetap terhubung ke endpoint usaha. |
| `air_system_users_v1` | Verifier login offline (`pbkdf2_v1`) | **Dipertahankan** (masa tenggang 7 hari) agar petugas lapangan tetap dapat masuk saat offline. |
| `air_system_offline_queue_v1`, `air_system_offline_dead_v1`, IndexedDB `air_system_offline_media_v1` | Antrean aksi offline, dead-letter & foto bukti lokal | **Dipertahankan** agar pekerjaan offline tidak hilang (peringatan tampil saat logout bila masih ada item). Terisolasi per pemilik akun (`username`); item tanpa pemilik dikarantina. |
| `air_system_lock_lease_v1_*` | Kunci sementara koordinasi multi-tab (fallback tanpa Web Locks) | Dihapus otomatis setelah *flush* selesai jika *owner* masih cocok. |

---

## Pemulihan Akun Pasca-Restore Backup Drive (`DR-007`)

Karena setiap salinan backup Google Drive otomatis menyamarkan kolom password (`C`) pada sheet `USERS` menjadi `[REDACTED]`, **tidak ada akun yang bisa login** memakai file backup hasil *restore* sebelum password di-reset:

1. Pulihkan spreadsheet dari salinan backup Google Drive yang dipilih, lalu pastikan **Locale** tetap **Indonesia**.
2. Buka **Ekstensi > Apps Script** pada spreadsheet hasil *restore*, pastikan file `Setup.gs`, `Code.gs`, `Api.gs`, dan `Migrasi.gs` sesuai versi aplikasi terbaru.
3. Ganti sementara nilai kolom `Password` (kolom `C`) pada akun **Admin** di sheet `USERS` hanya melalui **Apps Script Editor** (mis. menggunakan `hashPasswordGas("<PASSWORD_BARU_MIN_8_KAR>")`) — **jangan** menulis password plaintext langsung ke spreadsheet.
4. Putar ulang deployment Web App (**New version**) bila URL berubah, lalu login sebagai Admin dan segera ganti ulang password seluruh akun **Petugas** & **Pencatat** melalui menu **Setting > Manajemen Pengguna**.
5. Verifikasi *trigger* **`buatBackupHarianOtomatis`** aktif di menu **Triggers** Apps Script dan jalankan satu kali uji ping + cek `AUDIT_LOG`.

---

## Kredensial Login Awal & Keamanan

Tidak ada kredensial bawaan yang disimpan di dalam kode. Saat pertama kali dibuka tanpa URL Web App dan belum ada akun lokal, halaman login akan menyediakan formulir untuk membuat akun **Admin** pertama (password di-hash dengan **Web Crypto PBKDF2-HMAC-SHA256 (`pbkdf2_v1`, 100.000 iterasi dengan salt acak 16-byte)** untuk cache lokal; pada backend GAS password disimpan menggunakan **PBKDF2-HMAC-SHA256 standar RFC 2898 (`pbkdf2_rfc2898_sha256$`, 3.000 iterasi)** dengan *auto-upgrade* dari hash lama saat login/verifikasi, dan setiap salinan backup Google Drive otomatis menyamarkan kolom password `USERS` menjadi `[REDACTED]`) atau memasukkan URL Web App yang sudah aktif.

> **Penting:**
> - Tambahkan akun **Admin**, **Petugas**, dan **Pencatat** tambahan melalui menu **Setting > Manajemen Pengguna** atau langsung pada sheet `USERS` di Google Sheets. Gunakan password unik minimal 8 karakter untuk setiap akun.
> - **Batas Login Offline & Retensi Lokal (`AUTH-001` / `DATA-001`):** Cache verifikasi login offline dipertahankan selama masa tenggang 7 hari agar perangkat lapangan tetap bisa masuk tanpa sinyal. Pencabutan akun di server baru efektif di perangkat offline saat perangkat kembali terhubung. Logout normal **tidak** menghapus antrean offline, dead-letter, maupun foto meter lokal — aplikasi kini menampilkan peringatan bila masih ada data tertunda/dead-letter saat logout.
> - **Batas Pengujian di Dalam Repositori:** Verifikasi otomatis saat ini mencakup unit/integrasi berbasis simulasi GAS. Sebelum rilis produksi penuh, tetap lakukan pengujian runtime langsung di **staging Google Apps Script / Google Sheets** (termasuk benchmark waktu eksekusi PBKDF2 3.000 iterasi sebelum mempertimbangkan kenaikan iterasi, uji stres konkurensi `LockService` paralel nyata, verifikasi trigger backup harian Drive & *retry*, simulasi *restore* penuh sesuai runbook di atas, pemeriksaan header HTTP aktual domain hosting produksi karena `public/_headers` menetapkan `script-src 'self'` dan `style-src 'self' 'unsafe-inline'`), E2E browser (mis. Playwright) lintas peran termasuk multi-tab tanpa Web Locks, serta uji perangkat fisik **Android 9 & Android 14**.
