# AIR Management System

Aplikasi web manajemen pencatatan meteran air, penagihan bulanan, kasir pembayaran, laporan keuangan multi-bulan (PDF & Excel), dan kwitansi digital yang terintegrasi dengan **Google Sheets & Google Apps Script**.

Dirancang responsif untuk **Desktop & Perangkat Mobile (HP)** dengan sistem **Autentikasi Pengguna (Username & Password)** serta pembagian hak akses berbasis peran (**Admin** dan **Petugas**).

---

## Fitur Utama

1. **Autentikasi & Hak Akses Berbasis Peran (`Admin` vs `Petugas`)**
   - **Admin**: Akses penuh ke seluruh fitur, termasuk Dashboard keuangan lengkap, Data Pelanggan, Input & Revisi Meter, Pembayaran, Riwayat Transaksi (termasuk void/revisi kas & rekonsiliasi kas), Laporan & Arsip Periode, Pengaturan Sistem, Manajemen Pengguna (`USERS`), serta Kode Google Apps Script.
   - **Petugas**: Fokus pada operasional lapangan (Dashboard tugas ringkas tanpa metrik kas keseluruhan, Data Pelanggan, Input Meter Cepat, Catat Pembayaran & Kwitansi per pelanggan, serta Laporan Pemakaian).

2. **Pencatatan Meteran & Deteksi Anomali**
   - Input angka meter bulanan dengan kalkulasi otomatis pemakaian ($m^3$), biaya air, akumulasi tunggakan sebelumnya, dan total tagihan.
   - Peringatan otomatis apabila angka meter lebih kecil dari meter lalu atau lonjakan pemakaian tidak wajar.
   - Dukungan revisi/reset catatan meter (khusus Admin) lengkap dengan jejak log audit.

3. **Kasir Pembayaran, Cicilan & Kwitansi**
   - Mendukung pembayaran lunas maupun cicilan melalui Tunai atau Transfer.
   - Penerbitan struk/kwitansi cetak (58mm / 80mm), ekspor PDF kwitansi, dan kirim rincian tagihan/kwitansi via WhatsApp.
   - Fitur revisi nominal dan pembatalan transaksi (void) yang otomatis mengembalikan saldo tagihan pelanggan.

4. **Laporan Multi-Bulan & Tutup Periode**
   - Rekapitulasi periode berjalan dan arsip/rekonstruksi periode sebelumnya.
   - Ekspor laporan ke **PDF** maupun **Excel (`.xlsx`)** per periode atau gabungan seluruh bulan.
   - Tutup periode bulanan (rollover) otomatis memindahkan Meter Kini menjadi Meter Awal bulan berikutnya dan membawa sisa tunggakan.

5. **Integrasi Google Sheets & Cadangan Data (Backup JSON)**
   - Terhubung langsung ke Google Spreadsheet melalui REST API (`Api.gs`) dengan autentikasi token sesi dan hashing password (`SHA-256`).
   - Fitur ekspor/impor cadangan data JSON, titik pulih lokal, dan unduh template Excel multi-sheet.

---

## Struktur Google Sheets (8 Sheet Terintegrasi)

1. **`DASHBOARD`** — Ringkasan KPI tarif, periode aktif, total pelanggan, pemakaian air, tagihan berjalan, kas masuk (formula tunggal yang mengecualikan transaksi batal/revisi), dan sisa tunggakan.
2. **`DATA PELANGGAN`** — Master data pelanggan (`ID`, `Nama Pelanggan`, `Meter Awal`, `Tunggakan`, `Status`).
3. **`INPUT METER`** — Pencatatan meter periode aktif dengan kalkulasi otomatis pemakaian dan tagihan.
4. **`PEMBAYARAN`** — Log transaksi pembayaran dan status pelunasan per tagihan.
5. **`RIWAYAT PEMBAYARAN`** — Jurnal kas masuk, revisi meter, penyesuaian rekonsiliasi, dan transaksi dibatalkan.
6. **`LAPORAN`** — Rekapitulasi tagihan dan pemakaian air hingga 500 pelanggan.
7. **`SETTING`** — Konfigurasi sistem (`Tarif Default`, `Nama Usaha`, `Periode Aktif`, `Alamat Usaha`, `Kontak`, `Catatan Struk`, `Rekening Kasir`).
8. **`USERS`** — Daftar akun login, hak akses, dan aktivitas terakhir (`ID`, `Username`, `Password`, `Role`, `Nama Lengkap`, `LAST_ACTIVE`); template unduhan menyediakan header tanpa mengekspor password.

---

## Panduan Pemilik (Workflow No-Code / Low-Code)

Panduan ini ditujukan bagi pemilik atau pengelola usaha yang ingin memperbarui dan mengelola aplikasi **tanpa perlu membuka terminal, Command Prompt, atau VS Code**.

### 1. Arsitektur Sistem (No-Code / Low-Code)
- **Frontend (Antarmuka Aplikasi):** Diedit langsung melalui **Google AI Studio**, disimpan di repositori **GitHub**, dan di-hosting otomatis oleh **Cloudflare Pages**.
- **Backend & Database:** Menggunakan **Google Sheets** sebagai basis data dan **Google Apps Script (GAS)** sebagai server API.

### 2. Cara Update Tampilan (Frontend)
1. Buka project aplikasi Anda di **Google AI Studio**.
2. Lakukan perubahan tampilan atau fitur melalui kolom chat **AI Studio**.
3. Setelah perubahan selesai dan sesuai, buka menu **GitHub** di AI Studio lalu klik **"Push / Sync"**.
4. **Cloudflare Pages** akan otomatis mendeteksi pembaruan di GitHub, melakukan proses *build*, dan merilis versi terbaru ke alamat web Anda.

### 3. Cara Update Server / Database (Backend)
1. Buka aplikasi, login sebagai **Admin**, lalu masuk ke menu **Setting > Pengaturan Google Apps Script URL > Alat Setup & Developer > Lihat Kode Apps Script** (atau langsung lihat file di root project AI Studio).
2. Salin (*Copy*) kode terbaru pada masing-masing file di root project: `Setup.gs`, `Code.gs`, dan `Api.gs`.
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
- [Node.js](https://nodejs.org/) versi 18 atau lebih baru.
- `npm` (atau package manager yang kompatibel).

### Menjalankan Secara Lokal
```bash
# 1. Clone atau unduh repositori proyek
git clone <URL_REPOSITORI_ANDA>
cd <NAMA_FOLDER_PROYEK>

# 2. Instal dependensi
npm install

# 3. Jalankan server pengembangan (default port 3000)
npm run dev
```

Buka browser dan akses `http://localhost:3000`.

### Build & Deploy Produksi
```bash
npm run build
```
Hasil build statis berada di folder `dist/`, siap di-deploy ke **Vercel**, **Netlify**, **Cloudflare Pages**, atau web server statis lainnya.

---

## Panduan Setup & Deploy Backend Google Apps Script

Untuk menghubungkan aplikasi dengan Google Spreadsheet Anda secara online:

1. Buat Google Spreadsheet baru (buka `sheets.new` di browser).
2. Klik menu **Ekstensi** > **Apps Script**.
3. Buat 3 file skrip di editor Apps Script sesuai file di root project (`Setup.gs`, `Code.gs`, `Api.gs`), atau salin langsung dari menu **Pengaturan > Pengaturan Google Apps Script URL > Alat Setup & Developer > Lihat Kode Apps Script** di dalam aplikasi:
   - **`Setup.gs`** — Inisialisasi otomatis ke-8 sheet termasuk sheet `USERS`.
   - **`Code.gs`** — Menu kustom `💧 AIR System` dan seluruh logika operasional Google Sheets.
   - **`Api.gs`** — Endpoint `doGet` & `doPost` Web App dengan autentikasi login, token sesi, hashing password, dan sinkronisasi data.
4. Di editor Apps Script, pilih file `Setup.gs`, pilih fungsi **`setupSemuaSheet`** pada dropdown fungsi di bagian atas, lalu klik **Jalankan** (*Run*) dan berikan izin akses Spreadsheet.
5. Klik tombol **Terapkan** (*Deploy*) > **Penerapan baru** (*New deployment*):
   - Jenis: **Aplikasi Web** (*Web app*)
   - Jalankan sebagai (*Execute as*): **Saya** (*Me*)
   - Yang memiliki akses (*Who has access*): **Siapa saja** (*Anyone*)
6. Salin **URL Web App** (berakhiran `/exec`), lalu masukkan di aplikasi melalui menu **Setting** > **Pengaturan Google Apps Script URL** > **Simpan URL**.

---

## Kredensial Login Awal & Keamanan

Tidak ada kredensial bawaan yang disimpan di dalam kode. Saat pertama kali dibuka tanpa URL Web App dan belum ada akun lokal, halaman login akan menyediakan formulir untuk membuat akun **Admin** pertama (password langsung di-hash dengan `SHA-256`) atau memasukkan URL Web App yang sudah aktif.

> **Penting:** Tambahkan akun Admin dan Petugas tambahan melalui menu **Setting > Manajemen Pengguna** atau langsung pada sheet `USERS` di Google Sheets. Gunakan password unik yang kuat untuk setiap akun.
