# AIR Management System

Aplikasi web (PWA) manajemen pencatatan meteran air, penagihan bulanan, kasir pembayaran, laporan keuangan multi-bulan (PDF & Excel), dan kwitansi digital yang terintegrasi dengan **Google Sheets, Google Drive, & Google Apps Script**.

Dirancang responsif untuk **Desktop & Perangkat Mobile (HP Android/iOS)** dengan dukungan **Mode Offline (antrean otomatis & Service Worker `v8`)**, **Autentikasi Pengguna (PBKDF2-HMAC-SHA256 standar RFC 2898 di backend GAS & Web Crypto PBKDF2-HMAC-SHA256 `pbkdf2_v1` 100.000 iterasi di cache lokal)**, serta pembagian hak akses berbasis peran (**Admin**, **Petugas**, dan **Pencatat**).

---

## Fitur Utama

1. **Autentikasi, Keamanan & Hak Akses Berbasis Peran (`Admin`, `Petugas`, `Pencatat`)**
   - **Admin**: Akses penuh ke seluruh fitur, termasuk Dashboard keuangan lengkap, Data Pelanggan, Input & Revisi Meter, Pembayaran, Riwayat Transaksi (termasuk void/revisi kas & rekonsiliasi kas), persetujuan pengajuan revisi, Laporan & Arsip Periode, Pengaturan Sistem, Manajemen Pengguna (`USERS`), Reset Data Operasional, serta Kode Google Apps Script.
   - **Petugas**: Fokus pada operasional lapangan (catat meter, pembayaran & kwitansi per pelanggan, ajukan revisi meter/pembayaran, serta melihat Laporan Pemakaian tanpa metrik kas keseluruhan).
   - **Pencatat**: Khusus pencatatan meter lapangan dan pengajuan revisi meter, tanpa akses ke menu kas/pembayaran maupun pembacaan sheet `RIWAYAT PEMBAYARAN` di backend.
   - Password di-hash menggunakan **PBKDF2-HMAC-SHA256 standar RFC 2898 (`pbkdf2_rfc2898_sha256$`, 3.000 iterasi, salt dari `Utilities.getUuid()`)** pada backend GAS — dengan kompatibilitas verifikasi & *auto-upgrade* otomatis dari format lama (`pbkdf2_sha256$` / `sha256:`) saat login atau verifikasi reset — serta **Web Crypto PBKDF2-HMAC-SHA256 (`pbkdf2_v1`, 100.000 iterasi dengan salt acak 16-byte)** untuk cache lokal.
   - Dilengkapi *rate-limiting* login bertingkat (per-user & global, terpisah dari re-autentikasi ganti password/reset), token sesi *fail-closed* dengan *rollback* indeks sesi dan *locking* `LockService` yang tidak melepas lock `doPost` secara prematur, validasi snapshot pengajuan revisi langsung dari server, pencatatan jejak audit (`AUDIT_LOG`), serta penyamaran kolom password `USERS` (`[REDACTED]`) pada setiap salinan backup Google Drive.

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
   - Backend menyediakan cache `getAllData` multi-kunci aman UTF-8 (batas 90.000 byte UTF-8 per chunk, hingga 7 chunk) dengan *rollback* otomatis bila penulisan cache gagal, serta pembersihan retensi backup Google Drive otomatis (`BACKUP_AIR_*`, `BACKUP_HARIAN_AMS_*`, `BACKUP_TUTUP_PERIODE_*`, `BACKUP_AIR_RESET_*`, dan `BACKUP_MIGRASI_V2_*`).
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
Hasil build statis berada di folder `dist/`, siap di-deploy ke **Cloudflare Pages**, **Vercel**, **Netlify**, atau web server statis lainnya.

---

## Panduan Setup & Deploy Backend Google Apps Script

Untuk menghubungkan aplikasi dengan Google Spreadsheet Anda secara online:

1. Buat Google Spreadsheet baru (buka `sheets.new` di browser). **Wajib sebelum menjalankan setup:** buka **File** > **Setelan** (*Settings*) > **Bahasa/Wilayah** (*Locale*) lalu ubah ke **Indonesia** agar seluruh formula Google Sheets yang memakai pemisah argumen `;` (`IFERROR`, `SUMIF`, dsb.) tidak menghasilkan `#ERROR!`.
   - *Catatan tarif:* nilai `tarif = 0` pada data meter/pelanggan akan otomatis memakai `tarifDefault` dari sheet `SETTING` untuk mencegah perhitungan tagihan nol akibat sel kosong atau nilai default awal.
2. Klik menu **Ekstensi** > **Apps Script**.
3. Buat 4 file skrip di editor Apps Script sesuai file di root project (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`), atau salin langsung dari menu **Setting > Pengaturan Google Apps Script URL > Alat Setup & Developer > Lihat Kode Apps Script** di dalam aplikasi:
   - **`Setup.gs`** — Inisialisasi otomatis ke-10 sheet (termasuk `USERS`, `AUDIT_LOG`, dan `PENGAJUAN_REVISI`) lengkap dengan proteksi *warning-only* idempoten tanpa menghapus data yang sudah ada.
   - **`Code.gs`** — Menu kustom `💧 AIR System`, logika operasional Google Sheets, arsip/tutup periode, serta pembersihan retensi backup Drive otomatis.
   - **`Api.gs`** — Endpoint `doGet` & `doPost` Web App dengan autentikasi login, token sesi *fail-closed*, hashing password (**PBKDF2-HMAC-SHA256 RFC 2898**), cache multi-kunci aman UTF-8, validasi snapshot revisi di server, dan sinkronisasi data.
   - **`Migrasi.gs`** — Skrip migrasi skema V2 (`migrasiV2DryRun` & `migrasiV2`) untuk memperbarui spreadsheet versi lama secara aman sekaligus memastikan proteksi *warning-only* terpasang pada seluruh 10 sheet inti secara idempoten.
4. Di editor Apps Script, pastikan **Locale** spreadsheet sudah **Indonesia**, pilih file `Setup.gs`, pilih fungsi **`setupSemuaSheet`** pada dropdown fungsi di bagian atas, lalu klik **Jalankan** (*Run*) dan berikan izin akses Spreadsheet & Drive. Untuk spreadsheet lama yang sudah terpasang, jalankan **`migrasiV2DryRun`** terlebih dahulu untuk simulasi lalu **`migrasiV2`** untuk menerapkan pembaruan skema & proteksi *warning-only*.
5. Klik tombol **Terapkan** (*Deploy*) > **Penerapan baru** (*New deployment*) atau perbarui deployment aktif ke **"New version"** (*Versi baru*):
   - Jenis: **Aplikasi Web** (*Web app*)
   - Jalankan sebagai (*Execute as*): **Saya** (*Me*)
   - Yang memiliki akses (*Who has access*): **Siapa saja** (*Anyone*)
6. Salin **URL Web App** (berakhiran `/exec`), lalu masukkan di aplikasi melalui menu **Setting** > **Pengaturan Google Apps Script URL** > **Simpan URL**.

---

## Kredensial Login Awal & Keamanan

Tidak ada kredensial bawaan yang disimpan di dalam kode. Saat pertama kali dibuka tanpa URL Web App dan belum ada akun lokal, halaman login akan menyediakan formulir untuk membuat akun **Admin** pertama (password di-hash dengan **Web Crypto PBKDF2-HMAC-SHA256 (`pbkdf2_v1`, 100.000 iterasi dengan salt acak 16-byte)** untuk cache lokal; pada backend GAS password disimpan menggunakan **PBKDF2-HMAC-SHA256 standar RFC 2898 (`pbkdf2_rfc2898_sha256$`, 3.000 iterasi)** dengan *auto-upgrade* dari hash lama saat login/verifikasi, dan setiap salinan backup Google Drive otomatis menyamarkan kolom password `USERS` menjadi `[REDACTED]`) atau memasukkan URL Web App yang sudah aktif.

> **Penting:**
> - Tambahkan akun **Admin**, **Petugas**, dan **Pencatat** tambahan melalui menu **Setting > Manajemen Pengguna** atau langsung pada sheet `USERS` di Google Sheets. Gunakan password unik minimal 8 karakter untuk setiap akun.
> - Sebelum rilis produksi penuh, lakukan pengujian runtime langsung di **staging Google Apps Script / Google Sheets** (termasuk waktu eksekusi PBKDF2 3.000 iterasi, konkurensi `LockService`, dan retensi Drive), pemeriksaan header keamanan hosting produksi, E2E browser lintas peran, serta uji perangkat fisik **Android 9 & Android 14**.
