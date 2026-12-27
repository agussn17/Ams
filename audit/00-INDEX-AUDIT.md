# 00 — INDEX AUDIT MENYELURUH AIR MANAGEMENT SYSTEM (AMS)

- **Nama Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Repository Acuan:** `https://github.com/agussn17/Ams/`
- **Domain Produksi:** `https://banyu-ams.pages.dev/`
- **Lokasi Sumber Aktual:** Root workspace (`/`) — catatan: tidak terdapat subfolder `Ams-main/`, sehingga folder dokumentasi audit ditempatkan di `/audit/` (padanan langsung dari `Ams-main/audit/`).
- **Target Perangkat:** Android 9 Pie, Android 14, Chrome Desktop
- **Mode Audit:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data produksi, Google Sheets, GAS, Git commit/push, maupun deployment).
- **Tanggal Mulai Audit:** 25 Desember 2026

---

## 1. Status dan Progres Seluruh Tahap (1–17)

| Tahap | Nama Tahap | File Dokumentasi | Status | Temuan |
|---|---|---|---|---|
| 1 | Inventarisasi Struktur Repository & Konfigurasi | `audit/01-STRUKTUR-REPOSITORY.md` | **SELESAI** | 7 (0 Kritis, 0 Tinggi, 2 Sedang, 4 Rendah, 1 Info) |
| 2 | Audit Autentikasi dan Keamanan | `audit/02-AUTENTIKASI-KEAMANAN.md` | **SELESAI** | 11 (0 Kritis, 1 Tinggi, 5 Sedang, 4 Rendah, 1 Info) |
| 3 | Audit `Api.gs` | `audit/03-AUDIT-BACKEND.md` | **SELESAI** | 14 (0 Kritis, 3 Tinggi, 5 Sedang, 5 Rendah, 1 Info) |
| 4 | Audit `Code.gs` | `audit/03-AUDIT-BACKEND.md` | **SELESAI** | 12 (0 Kritis, 1 Tinggi, 5 Sedang, 5 Rendah, 1 Info) |
| 5 | Audit `Setup.gs` | `audit/03-AUDIT-BACKEND.md` | **SELESAI** | 10 (0 Kritis, 1 Tinggi, 4 Sedang, 4 Rendah, 1 Info) |
| 6 | Audit `Migrasi.gs` | `audit/03-AUDIT-BACKEND.md` | **SELESAI** | 8 (0 Kritis, 0 Tinggi, 2 Sedang, 5 Rendah, 1 Info) |
| 7 | Audit Google Sheets dan Integritas Database | `audit/04-INTEGRITAS-GOOGLE-SHEETS.md` | **SELESAI** | 8 (0 Kritis, 1 Tinggi, 3 Sedang, 3 Rendah, 1 Info) |
| 8 | Audit Seluruh Modul Bisnis | `audit/05-AUDIT-MODUL-BISNIS.md` | **SELESAI** | 10 (0 Kritis, 0 Tinggi, 5 Sedang, 4 Rendah, 1 Info) |
| 9 | Audit Frontend React & TypeScript | `audit/08-AUDIT-FRONTEND.md` | **SELESAI** | 12 (0 Kritis, 1 Tinggi, 5 Sedang, 5 Rendah, 1 Info) |
| 10 | Audit Offline dan Sinkronisasi | `audit/06-OFFLINE-SINKRONISASI.md` | **SELESAI** | 11 (0 Kritis, 2 Tinggi, 5 Sedang, 3 Rendah, 1 Info) |
| 11 | Audit Penyimpanan Foto Offline | `audit/06-OFFLINE-SINKRONISASI.md` | **SELESAI** | 9 (0 Kritis, 0 Tinggi, 4 Sedang, 4 Rendah, 1 Info) |
| 12 | Audit PWA dan Kompatibilitas Android | `audit/07-PWA-ANDROID.md` | **SELESAI** | 9 (0 Kritis, 2 Tinggi, 3 Sedang, 3 Rendah, 1 Info) |
| 13 | Audit Performa dan Stabilitas | `audit/09-PERFORMA-STABILITAS.md` | **SELESAI** | 8 (0 Kritis, 0 Tinggi, 4 Sedang, 3 Rendah, 1 Info) |
| 14 | Audit Keamanan Lanjutan | `audit/02-AUTENTIKASI-KEAMANAN.md` | **SELESAI** | 9 (0 Kritis, 1 Tinggi, 4 Sedang, 3 Rendah, 1 Info) |
| 15 | Audit Pengujian | `audit/10-PENGUJIAN.md` | **SELESAI** | 8 (0 Kritis, 1 Tinggi, 3 Sedang, 3 Rendah, 1 Info) |
| 16 | Audit Integrasi Seluruh Sistem | `audit/10-PENGUJIAN.md` | **SELESAI** | 7 (0 Kritis, 1 Tinggi, 3 Sedang, 2 Rendah, 1 Info) |
| 17 | Penyusunan Laporan Final | `audit/11-LAPORAN-FINAL.md` | **SELESAI** | Konsolidasi **153 entri** (`0 Kritis, 15 Tinggi, 62 Sedang, 60 Rendah, 16 Info`) |

**Progres Keseluruhan:** `17 / 17` tahap selesai (**100%** — **AUDIT SELESAI**).

---

## 2. Daftar Dokumen Audit yang Tersedia

1. `audit/00-INDEX-AUDIT.md` — Daftar tahap, progres, file diperiksa/belum diperiksa, ringkasan temuan.
2. `audit/01-STRUKTUR-REPOSITORY.md` — Hasil inventarisasi struktur folder, konfigurasi, dependensi, file duplikat, dan hubungan antarfile (Tahap 1).
3. `audit/02-AUTENTIKASI-KEAMANAN.md` — Hasil audit login, logout, password hashing, token, sesi, RBAC, rate limiting, multi-tab, pemulihan akun (Tahap 2), serta keamanan lanjutan: CSP, validasi URL/token, sanitasi ekspor, backup/restore, PII, anti-tampering, dan `bun audit` (Tahap 14).
4. `audit/03-AUDIT-BACKEND.md` — Hasil audit menyeluruh **seluruh 4 file backend GAS**: `Api.gs` (Tahap 3), `Code.gs` (Tahap 4), `Setup.gs` (Tahap 5), dan `Migrasi.gs` (Tahap 6).
5. `audit/04-INTEGRITAS-GOOGLE-SHEETS.md` — Hasil audit skema 10 sheet inti + 3 arsip, integritas relasional, dual-write, `appsScriptCode.ts`, dan `sheetGenerator.ts` (Tahap 7).
6. `audit/05-AUDIT-MODUL-BISNIS.md` — Hasil audit modal bisnis (`CashReconciliation`, `MeterRevision`, `PaymentRevision`, `PeriodeRollover`, `RevisionLog`), `periodReports.ts`, `bulkParser.ts`, dan `formatters.ts` (Tahap 8).
7. `audit/08-AUDIT-FRONTEND.md` — Hasil audit frontend React & TypeScript: 9 views, komponen inti, hooks, modal tersisa, `index.css`, `ThemeContext`, `pdfGenerator.ts`, dan irisan `App.tsx` (Tahap 9).
8. `audit/06-OFFLINE-SINKRONISASI.md` — Hasil audit offline & sinkronisasi (`offlineSync.ts`, Bagian I — Tahap 10) serta penyimpanan foto offline (`offlinePhotoStore.ts`, `photoLoader.ts`, `useResolvedMeterPhoto.ts`, Bagian II — Tahap 11).
9. `audit/07-PWA-ANDROID.md` — Hasil audit PWA, Service Worker, manifest, CSP, polyfill, aset ikon, dan kompatibilitas Android 9/14 (Tahap 12).
10. `audit/09-PERFORMA-STABILITAS.md` — Hasil audit performa, polling API, ukuran storage, memoisasi, listener/timer, code-splitting, dan skalabilitas (Tahap 13).
11. `audit/10-PENGUJIAN.md` — Hasil audit pengujian (`tsc`, `vitest`, `vite build`, bundle size, kompatibilitas CSS Tailwind v4, dan celah cakupan, Bagian I — Tahap 15) serta audit integrasi lintas lapisan (Bagian II — Tahap 16).
12. `audit/11-LAPORAN-FINAL.md` — **Laporan Final** eksekutif & teknis: putusan kesiapan rilis, rekap eksak 153 entri temuan, 15 temuan `TINGGI` (13 akar masalah unik), peta jalan perbaikan Wave 1–3, dan checklist uji runtime (Tahap 17).

---

## 3. Rekapitulasi Temuan Utama Sejauh Ini

| ID | Tahap | Modul | Risiko | Ringkasan | Status Verifikasi |
|---|---|---|---|---|---|
| `T1-01` | 1 | Konfigurasi & Lockfile | SEDANG | `bun.lock:6` masih bernama `"react-example"`, tidak sinkron dengan `package.json:2` (`"air-management-system"`). | TERBUKTI DARI KODE |
| `T1-02` | 1 | Kompilasi & Kompatibilitas Target | SEDANG | Mismatch target `tsconfig.json:3,9` (`ES2022`) vs `vite.config.ts:15` (`['es2018', 'chrome69']`). | TERBUKTI DARI KODE |
| `T1-03` | 1 | Dependensi | RENDAH | `autoprefixer` tercantum di `package.json:28` tanpa konfigurasi PostCSS atau pemakaian (Tailwind v4 menggunakan `@tailwindcss/vite`). | TERBUKTI DARI KODE |
| `T1-04` | 1 | Struktur Kode | RENDAH | File monolitik besar: `src/App.tsx` (6.293 baris) dan `src/components/views/SettingView.tsx` (1.972 baris). | TERBUKTI DARI KODE |
| `T1-05` | 1 | Tooling Kualitas Kode | RENDAH | Skrip `lint` (`package.json:11`) hanya menjalankan `tsc --noEmit`; tidak ada konfigurasi ESLint/formatter untuk React Hooks & static analysis. | TERBUKTI DARI KODE |
| `T1-06` | 1 | CI/CD Pipeline | RENDAH | `.github/workflows/ci.yml` tidak menjalankan validasi sintaks/lint otomatis terhadap 4 file Google Apps Script (`*.gs`, 8.668 baris). | TERBUKTI DARI KODE |
| `T1-07` | 1 | Inventarisasi Sumber Aktual | INFORMASI | Tidak ada subfolder `Ams-main/` dan tidak ada `Config.gs`; backend GAS terdiri tepat dari `Api.gs`, `Code.gs`, `Setup.gs`, dan `Migrasi.gs`. Seluruh file `.ts/.tsx` memiliki referensi impor (0 file yatim). | TERBUKTI DARI KODE |
| `T2-01` | 2 | Autentikasi & RBAC | TINGGI | `normalizeRoleGas_` (`Api.gs:3458–3463`) & `normalizeUserRole` (`src/utils/auth.ts:146–151`) *fail-open* ke role `petugas` (punya izin pembayaran), bukan least-privilege `pencatat`. | TERBUKTI DARI KODE |
| `T2-02` | 2 | Kriptografi Backend | SEDANG | Label `pbkdf2_sha256$` backend sebenarnya iterated HMAC-SHA256 (3.000 putaran), bukan PBKDF2 RFC 2898; legacy `sha256:` tanpa salt masih diterima. | TERBUKTI DARI KODE |
| `T2-03` | 2 | Sesi & Rate Limit | SEDANG | Rate limit global login & `createSessionToken` indeks sesi (`AIR_USER_SES_`) berjalan di luar `LockService` — risiko lost update & token yatim saat login paralel. | TERBUKTI DARI KODE |
| `T2-04` | 2 | Sesi Multi-Tab | SEDANG | Event `storage` di `src/App.tsx:3451–3565` tidak menangani `case STORAGE_KEY_CURRENT_USER:` saat `newValue !== null` (ganti akun/rotasi token di tab lain). | TERBUKTI DARI KODE |
| `T2-05` | 2 | Login & Offline Fallback | SEDANG | `fetch` login (`LoginView.tsx:147`) tidak memiliki `AbortController`/timeout, bisa macet di jaringan lambat. | TERBUKTI DARI KODE |
| `T2-06` | 2 | Penyimpanan Token | SEDANG | Token 24 jam di `localStorage` & fallback `CacheService` maks 6 jam saat kuota `ScriptProperties` gagal. | TERBUKTI DARI KODE |
| `T2-07` | 2 | Login Offline | RENDAH | Logout menghapus `STORAGE_KEY_USERS` (mencegah login offline setelah logout) & first-run Admin lokal saat URL remote kosong. | TERBUKTI DARI KODE |
| `T2-08` | 2 | Ganti Password | RENDAH | `handleChangeOwnPassword` (`src/App.tsx:3151–3153`) tidak mengecek ulang `sessionEpochRef` setelah `await fetch`. | TERBUKTI DARI KODE |
| `T2-09` | 2 | Rate Limit Login | RENDAH | Potensi *lockout DoS* sementara hingga 10 menit per 1 kali gagal setelah `tier > 0`. | TERBUKTI DARI KODE |
| `T2-10` | 2 | Utilitas Kriptografi | RENDAH | Fallback `hashPasswordSha256` tanpa salt bila Web Crypto tak tersedia & `Math.random()` dicampur pada `generateSaltHex_`. | TERBUKTI DARI KODE |
| `T2-11` | 2 | Autentikasi & RBAC | INFORMASI | Kontrol baik terbukti: hash token di server, anti timing/enumeration dasar, proteksi Admin terakhir, rotasi token ganti password, verifikasi ulang password di `resetAllData`, TTL sesi PWA tetap. | TERBUKTI DARI KODE |
| `T3-01` | 3 | Sinkronisasi (`append-missing`) | TINGGI | Pemotongan tunggakan `DATA PELANGGAN` dari array `transactions` tanpa cek periode/validasi nominal & risiko *partial write* multi-sheet. | TERBUKTI DARI KODE |
| `T3-02` | 3 | Sinkronisasi (`replace-master`) | TINGGI | `clearContent()` dilakukan sebelum validasi & unggah foto Drive selesai — risiko sheet kosong/rusak bila timeout dan foto lama terhapus. | TERBUKTI DARI KODE |
| `T3-03` | 3 | Persetujuan Revisi | TINGGI | `allowClosedPeriod: combinedReason.length >= 15` selalu `true` karena prefix Admin, plus status `APPROVED` ditulis setelah mutasi utama (*partial write*). | TERBUKTI DARI KODE |
| `T3-04` | 3 | CRUD Pelanggan | SEDANG | Nilai non-numerik `meterAwal`/`tunggakan` diam-diam menjadi `0`, dan `hapusFotoMeterDrive_` dijalankan sebelum `deleteRow`. | TERBUKTI DARI KODE |
| `T3-05` | 3 | Pembacaan Data & Cache | SEDANG | Fallback `||` pada nilai numerik menganggap `0` falsy; cache `getAllData` berhenti total di ≥ 95 KB. | TERBUKTI DARI KODE |
| `T3-06` | 3 | Versi Data & Cache | RENDAH | Terkonfirmasi aman di Tahap 4 (`Code.gs:2073–2078` menaikkan `dataVersion` saat rollover); sisa isu hanya cakupan `clearAllDataCache_`. | TERBUKTI DARI KODE |
| `T3-07` | 3 | Trigger & Cache Role | SEDANG | `onEdit` berebut `ScriptLock` pada tiap edit & tidak menghapus cache `AIR_ROLE_` saat tab `USERS` diedit manual. | TERBUKTI DARI KODE |
| `T3-08` | 3 | Pengajuan Revisi | SEDANG | `dataLama` & `namaPelanggan` dipercaya dari klien; fallback `idAjuan` memakai `Math.random()` 4 char. | TERBUKTI DARI KODE |
| `T3-09` | 3 | Backup Drive | SEDANG | Fallback pencarian global `DriveApp.searchFiles("title contains 'BACKUP_AIR_' ...")` berisiko menghapus backup spreadsheet lain di akun Google yang sama. | TERBUKTI DARI KODE |
| `T3-10` | 3 | Validasi Periode | RENDAH | `cekPeriodeSesuaiServer` fail-open tanpa sheet `SETTING` & cek periode `syncAllData` dilewati jika `settings.periodeAktif` kosong. | TERBUKTI DARI KODE |
| `T3-11` | 3 | Error Handling API | RENDAH | Pesan exception internal GAS (`errExec.toString()`, `errBackup`) dikembalikan langsung ke klien. | TERBUKTI DARI KODE |
| `T3-12` | 3 | Skalabilitas Backend | RENDAH | `ambilAuditLogsApi_` memindai penuh sheet & `ambilFotoMeterApi_` (admin) memindai seluruh sheet `ARSIP METER *` saat cache miss. | TERBUKTI DARI KODE |
| `T3-13` | 3 | Audit & Pemeliharaan | RENDAH | `namaLengkap` non-unik di sheet operasional & helper `jalankanResetAdminDarurat` di file API. | TERBUKTI DARI KODE |
| `T3-14` | 3 | Backend API | INFORMASI | Kontrol baik terbukti: `doGet` terbatas `ping`, fast-path read di luar lock, `LockService` + `finally`, `safeCell_`, pembekuan tarif, filter per role. | TERBUKTI DARI KODE |
| `T4-01` | 4 | Revisi & Batal Bayar | TINGGI | `revisiPembayaranApi` menulis `RIWAYAT` + cache idempotensi & `batalkanPembayaran` menulis `DIBATALKAN` sebelum update `PEMBAYARAN`/`DATA PELANGGAN`/`INPUT METER` (tanpa self-healing retry). | TERBUKTI DARI KODE |
| `T4-02` | 4 | Manajemen Foto Drive | SEDANG | `hapusFotoMeterDrive_` dipanggil sebelum sel kolom K dikosongkan / sheet dihapus di 4 fungsi (`revisiMeterPelanggan`, `batalCatatMeter`, `resetSemuaDataOperasional_`, `bersihkanFotoArsipLama_`). | TERBUKTI DARI KODE |
| `T4-03` | 4 | Rekonsiliasi Kas | SEDANG | `rekonsiliasiKas` menjumlahkan seluruh metode (`Tunai` + `Transfer`), tidak selaras dengan prompt `"uang tunai fisik"` di `dialogRekonsiliasiKas`. | TERBUKTI DARI KODE |
| `T4-04` | 4 | Tutup Periode | SEDANG | `catch` kosong membungkus `pulihkanFormulaTarif_` & `pulihkanFormulaTunggakanLalu` di `eksekusiTutupPeriode` sebelum `SETTING!B3` dimajukan. | TERBUKTI DARI KODE |
| `T4-05` | 4 | Formula Spreadsheet | SEDANG | Pemisah argumen formula `;` di-*hardcode* (`batalCatatMeter:1029`, `pulihkanFormulaTunggakanLalu:2461`) — risiko `#ERROR!` pada locale US/English. | TERBUKTI DARI KODE |
| `T4-06` | 4 | Dialog Menu Sheet | SEDANG | `dialogRevisiPembayaran` hanya membatalkan & menolak periode tertutup; `Number("") === 0`; `.replace(/[^0-9]/g, "")` menghapus minus/desimal; `dialogRekonsiliasiKas` tanpa konfirmasi selisih besar. | TERBUKTI DARI KODE |
| `T4-07` | 4 | Foto Google Drive | RENDAH | `FOTO_ROOT_FOLDER_NAME = "FOTO METER AIR"` global — berisiko bercampur bila produksi & staging berbagi akun Google. | TERBUKTI DARI KODE |
| `T4-08` | 4 | Keandalan Transaksi | RENDAH | Log `REVISI METER` ditulis terakhir di `revisiMeterPelanggan`; retry `prosesPembayaran` tidak menyembuhkan `PEMBAYARAN`/status kolom J `INPUT METER`. | TERBUKTI DARI KODE |
| `T4-09` | 4 | Audit & Cache Dialog | RENDAH | `dialogRevisiMeter`, `dialogBatalCatatMeter`, `dialogRevisiPembayaran` tetap menulis audit & menaikkan `dataVersion` meski `r.alreadyProcessed === true`. | TERBUKTI DARI KODE |
| `T4-10` | 4 | Revisi Meter & Bayar | RENDAH | `batalCatatMeter` tidak cek `meterKini` sudah kosong; `revisiPembayaranApi` memakai `data.kasir` klien untuk `_audit.sesudah.kasir`. | TERBUKTI DARI KODE |
| `T4-11` | 4 | Offline & Resolusi `T3-06` | RENDAH | `T3-06` terkonfirmasi aman di `eksekusiTutupPeriode`; catatan minor: guard periode `prosesPembayaran` offline *fail-open* bila `periodeKlien` & `sourceOfflineMonthKey` kosong. | TERBUKTI DARI KODE |
| `T4-12` | 4 | Backend Inti `Code.gs` | INFORMASI | Kontrol baik terbukti: sanitasi audit, batas backdate 7 hari, cek *magic bytes* foto 400 KB & akses `PRIVATE`, rollback foto baru, cek `PENDING` rollover, `SETTING!B3` terakhir. | TERBUKTI DARI KODE |
| `T5-01` | 5 | Reset & Setup Sistem | TINGGI | `resetTotalDenganKonfirmasi` & `setupSemuaSheetInternal_` berjalan tanpa `LockService` — risiko race dengan trafik web app & *partial reset*. | TERBUKTI DARI KODE |
| `T5-02` | 5 | Formula Spreadsheet | SEDANG | Pemisah formula `;` di-*hardcode* pada `INPUT METER`, `LAPORAN`, `ensureLaporanRowCapacity_`, dan `DASHBOARD` (memperluas `T4-05`). | TERBUKTI DARI KODE |
| `T5-03` | 5 | KPI `DASHBOARD` | SEDANG | `SUMPRODUCT` `Total Kas Masuk` rentan `#VALUE!` tersamar jadi `0` bila ada teks non-numerik di kolom E & memindai rentang penuh. | TERBUKTI DARI KODE |
| `T5-04` | 5 | Reset & Foto Drive | SEDANG | `setupSemuaSheetInternal_(true)` menghapus foto Drive sebelum `deleteSheet(sh)` & menduplikasi logika `Code.gs:2585–2612`. | TERBUKTI DARI KODE |
| `T5-05` | 5 | Proteksi Sheet | SEDANG | Proteksi `USERS` & `AUDIT_LOG` bersifat *warning-only* (`setWarningOnly(true)`); `PENGAJUAN_REVISI` belum diproteksi. | TERBUKTI DARI KODE |
| `T5-06` | 5 | Setting & Backup | RENDAH | Placeholder default `"081234567890"` pada `SETTING!B5` & `makeCopy` backup di root Drive tanpa guard `typeof` pada `bersihkanSheetUsersPadaBackup_`. | TERBUKTI DARI KODE |
| `T5-07` | 5 | Format Sel Sheet | RENDAH | Format `@` / `Rp #,##0` dibatasi `Math.max(100, lastRow)`; `AUDIT_LOG` hanya memformat `A2:A` & `PENGAJUAN_REVISI` melewatkan `G:H`. | TERBUKTI DARI KODE |
| `T5-08` | 5 | Header & `LAPORAN` | RENDAH | Pemulihan header 3 sheet tidak per kolom; `setupSheetLaporan` & `ensureLaporanRowCapacity_` memakai `setValues` alih-alih `setFormulas`. | TERBUKTI DARI KODE |
| `T5-09` | 5 | Kebersihan Kode | RENDAH | *(Dikoreksi Tahap 7)* 4 array `Setup.gs` adalah *injection hook* aktif `appsScriptCode.ts:192–195` (jangan dihapus); sisa isu hanya duplikasi helper periode & `catch (errUi) {}`. | TERBUKTI DARI KODE |
| `T5-10` | 5 | Setup & Reset Sistem | INFORMASI | Kontrol baik terbukti: `setupSemuaSheet` idempoten/aman, migrasi `A8:B9`, frasa `"HAPUS SEMUA DATA"`, backup teredaksi `USERS` sebelum hapus, dan kapasitas `LAPORAN` dinamis. | TERBUKTI DARI KODE |
| `T6-01` | 6 | Migrasi Skema V2 | SEDANG | `migrasiV2(false)` berjalan tanpa `LockService` & membekukan tarif kolom F satu sel per iterasi (bukan batch). | TERBUKTI DARI KODE |
| `T6-02` | 6 | Pembekuan Tarif | SEDANG | Fallback diam-diam ke `SETTING!B1` bila formula tarif bernilai `0`/error & tidak cek `sheetInput.getMaxColumns() >= 6`. | TERBUKTI DARI KODE |
| `T6-03` | 6 | Backup Migrasi Drive | RENDAH | Backup selalu dibuat walau `changedCount === 0`, di root Drive, tanpa guard `typeof` pada `bersihkanSheetUsersPadaBackup_`. | TERBUKTI DARI KODE |
| `T6-04` | 6 | Audit Migrasi | RENDAH | `migrasiV2` tidak mencatat eksekusi migrasi ke `AUDIT_LOG` (hanya `Logger.log`). | TERBUKTI DARI KODE |
| `T6-05` | 6 | Konsistensi Skema | RENDAH | Duplikasi header & `AUDIT_LOG` yang dibuat `Migrasi.gs` tidak diberi proteksi warning-only seperti `Setup.gs`. | TERBUKTI DARI KODE |
| `T6-06` | 6 | Kelengkapan Migrasi | RENDAH | `migrasiV2` belum melengkapi header `INPUT METER!K1` (`LINK FOTO`) & `USERS!F1` (`LAST_ACTIVE`). | TERBUKTI DARI KODE |
| `T6-07` | 6 | Format & Header | RENDAH | Batas format `@` statis (`A2:A1000`, `G:H` dilewati) & cek header `AUDIT_LOG` tidak per kolom. | TERBUKTI DARI KODE |
| `T6-08` | 6 | Migrasi Skema V2 | INFORMASI | Kontrol baik terbukti: mode `dryRun`, backup teredaksi `USERS`, non-destruktif, lindungi nilai kustom `B8:B9`, bump `dataVersion` hanya bila ada perubahan. | TERBUKTI DARI KODE |
| `T7-01` | 7 | Skema Transaksi | TINGGI | Dual-write `PEMBAYARAN` vs `RIWAYAT PEMBAYARAN` (urutan kolom berbeda) tanpa rekonsiliasi otomatis; `Api.gs` hanya membaca `RIWAYAT`; komentar `src/types/index.ts:63–75` usang. | TERBUKTI DARI KODE |
| `T7-02` | 7 | Generator `Setup.gs` | SEDANG | `appsScriptCode.ts` membuang transaksi `DIBATALKAN`/`PENYESUAIAN`, hanya menulis `A:H` (tanpa `I:L`), memakai formula `;`, heuristik `hasMeterInput` rapuh, tanpa sanitasi awalan formula. | TERBUKTI DARI KODE |
| `T7-03` | 7 | Integritas Relasional | SEDANG | Tanpa PK/FK constraint di Sheets: ID duplikat manual menghentikan loop di baris pertama; `INPUT METER` yatim / arsip tanpa `ARSIP PELANGGAN` mengabaikan cicilan. | TERBUKTI DARI KODE |
| `T7-04` | 7 | Ekspor Excel | SEDANG | `appendWorksheet` (`sheetGenerator.ts:38`) melewati format baris 1–4 global; kolom `L` (`KASIR_USERNAME`) diisi nama tampilan & `CLIENT_TS` kosong. | TERBUKTI DARI KODE |
| `T7-05` | 7 | Desain Tabel | RENDAH | `RIWAYAT PEMBAYARAN` mencampur 4 jenis entri (`Tunai`/`Transfer`, `DIBATALKAN`, `PENYESUAIAN`, `REVISI METER`) via kolom G `Metode`. | TERBUKTI DARI KODE |
| `T7-06` | 7 | Preservasi Format ID | RENDAH | `appendRow` `Code.gs` tidak menyetel format `"@"` untuk kolom `A` (`noTransaksi`) & `C` (`idPelanggan`) pada baris > 100. | TERBUKTI DARI KODE |
| `T7-07` | 7 | Kapasitas & Retensi | RENDAH | Sheet transaksi & log tumbuh tanpa batas (tidak dipangkas saat rollover); `ambilSemuaData` memuat penuh sheet sebelum filter 3 bulan. | TERBUKTI DARI KODE |
| `T7-08` | 7 | Integritas Google Sheets | INFORMASI | Konsistensi baik: seluruh 10 sheet inti & 3 arsip identik lintas 5 file, batas panjang tab aman (99/31), sanitasi formula injection aktif. | TERBUKTI DARI KODE |
| `T8-01` | 8 | Rekonsiliasi Kas | SEDANG | `totalKasSistem` (`CashReconciliationModal.tsx:39–42`) & `activeTotal` (`App.tsx:5620–5623`) menjumlahkan `Tunai + Transfer` vs label `"uang fisik"`; `konfirmasiSelisihBesar` diset otomatis (`App.tsx:5682`). | TERBUKTI DARI KODE |
| `T8-02` | 8 | Rekonsiliasi Kas | SEDANG | `CashReconciliationModal.tsx:108–114` menampilkan sukses & menutup modal tanpa menunggu hasil/validasi `handleReconcileCash`; sync latar belakang menimpa input user (`:61–63`). | TERBUKTI DARI KODE |
| `T8-03` | 8 | Validasi Input Bisnis | SEDANG | Pola `Number(input) || 0` mengubah string kosong menjadi `0` valid di `CashReconciliationModal`, `MeterRevisionModal`, & `PaymentRevisionModal`; desimal Rupiah tidak ditolak `Number.isInteger`. | TERBUKTI DARI KODE |
| `T8-04` | 8 | Audit Trail Revisi UI | SEDANG | `RevisionLogModal.tsx:101–142` menyembunyikan entri `DIBATALKAN` bila transaksi pernah direvisi; fallback legacy (`:77, 122`) menyesatkan. | TERBUKTI DARI KODE |
| `T8-05` | 8 | Revisi Meter & Bayar | SEDANG | Modal revisi meter & pembayaran menutup diri sebelum mutasi async selesai; `isRequestMode` tidak mengirim `allowClosedPeriod` (terkait `T3-03`). | TERBUKTI DARI KODE |
| `T8-06` | 8 | Tutup Periode (Rollover) | RENDAH | `PeriodeRolloverModal.tsx:43` fallback ke `"Bulan Baru"` bila format periode tak dikenali; `hasUnsyncedActions` tidak dievaluasi ulang di dalam `handleExecute` (`:56–58`). | TERBUKTI DARI KODE |
| `T8-07` | 8 | Impor Massal Pelanggan | RENDAH | `bulkParser.ts`: regex digit pertama & paksa prefix `A`, CSV koma bertanda kutip tidak didukung, batas ID 10 karakter, ambiguitas `"1.250"` m³. | TERBUKTI DARI KODE |
| `T8-08` | 8 | Rekonstruksi Arsip | RENDAH | `periodReports.ts:224, 299–300` mengisi `tunggakanLalu: totalTagihan` pada laporan rekonstruksi & tidak memiliki tie-breaker sort untuk detik yang sama. | TERBUKTI DARI KODE |
| `T8-09` | 8 | Utilitas & Kebersihan UI | RENDAH | `formatters.ts:154–181` tidak validasi jam/menit/detik; kelas Tailwind non-standar (`bg-slate-850`, `py-0.2`); tombol Void `PaymentRevisionModal:629` tetap aktif pada transaksi batal. | TERBUKTI DARI KODE |
| `T8-10` | 8 | Logika Bisnis Tahap 8 | INFORMASI | Kontrol baik terbukti: tarif beku baris, `maxBayar` hitung cicilan lain, guard anti-overpayment meter, blokir rollover saat antrean/`PENDING`, TZ `Asia/Jakarta`, allowlist URL/foto ketat. | TERBUKTI DARI KODE |
| `T9-01` | 9 | Sinkronisasi & State | TINGGI | `SyncModal` Pull/Push tanpa `AbortController`/timeout (mengunci modal via `isLoading`); `handleApplySyncedData` (`App.tsx:2005–2049`) menimpa state tanpa cek `isSameActiveAsyncSession`. | TERBUKTI DARI KODE |
| `T9-02` | 9 | Konfigurasi Backend UI | SEDANG | `handleSaveUrl` (`SyncModal.tsx:134–146`) melewatkan `isValidGasWebAppUrl` dan langsung menandai `status: 'connected'` tanpa verifikasi. | TERBUKTI DARI KODE |
| `T9-03` | 9 | Ekspor, Skrip & PWA | SEDANG | Dynamic `import()` di `LaporanView.tsx:230–294`, `ReportPrintModal.tsx:49–52`, `SyncModal.tsx:108–132` & `usePwaInstall.ts:96–97` tanpa `try/catch` (*unhandled rejection* saat offline/error). | TERBUKTI DARI KODE |
| `T9-04` | 9 | Transaksi & Riwayat | SEDANG | Tombol Revisi tampil di baris `PENYESUAIAN`; `customerBalance` periode aktif dipakai untuk arsip; tombol Cetak/WA transaksi batal tetap aktif di `PembayaranView.tsx:807–822`. | TERBUKTI DARI KODE |
| `T9-05` | 9 | Umpan Balik Mutasi | SEDANG | Toast sukses palsu tanpa cek hasil di `DataPelangganView.tsx:243–245` (vs `App.tsx:4048–4051` void) & `SettingView.tsx:245–259`; modal batal cepat menutup prematur (`RiwayatPembayaranView:181–187`). | TERBUKTI DARI KODE |
| `T9-06` | 9 | Validasi Form | SEDANG | Tanpa `Number.isInteger` di `PembayaranView:215–228` & `DataPelangganView:198–205`; `SettingView:251–252` fallback diam-diam ke default; `InputMeterView:211, 283–290` koersi kosong & alasan statis. | TERBUKTI DARI KODE |
| `T9-07` | 9 | Konsistensi ID | RENDAH | Lookup `Map`/`.find()` exact-case tanpa `.trim().toUpperCase()` di `DataPelangganView`, `SyncModal`, `InputMeterView`, `PembayaranView`, dan `RiwayatPembayaranView`. | TERBUKTI DARI KODE |
| `T9-08` | 9 | CSS & Tema | RENDAH | Kelas Tailwind tak terdefinisi (`bg-slate-850`, `bg-slate-750`, `py-0.2`); `:has()` tak didukung Android 9 (dimitigasi `body.printing-report`); risiko kontras remap `[data-theme="light"]`. | TERBUKTI DARI KODE |
| `T9-09` | 9 | Timer, Blob & Jaringan | RENDAH | `AppsScriptHubView:143–151` `revokeObjectURL` sinkron tanpa append DOM; `LaporanView:120` `isOnline` non-reaktif; sejumlah `setTimeout` tanpa cleanup unmount. | TERBUKTI DARI KODE |
| `T9-10` | 9 | Aksesibilitas & Mobile | RENDAH | `useModalDialog` tanpa Tab focus trap; toast/beberapa tombol `<X />` kurang ARIA; `<span/div onClick>` & input file hidden; `Navigation.tsx:117, 169–173` nav 6 kolom & offset tetap `65px`. | TERBUKTI DARI KODE |
| `T9-11` | 9 | Higienitas & Panduan | RENDAH | `ConfirmModal:30` tulis ref di render; dependency `useEffect` `InputMeterView` tak lengkap; copy usang `UserGuideModal`; 2 probe URL Drive publik gagal (`useResolvedMeterPhoto:154–164`). | TERBUKTI DARI KODE |
| `T9-12` | 9 | Frontend React & TS | INFORMASI | Kontrol baik terbukti: 0 XSS sink, 0 `alert/confirm/open`, 0 `@ts-ignore`, `ErrorBoundary` chunk recovery, `AuditLogView` `AbortController` + CSV sanitization, `ThemeContext` fallback Android 9, reset double-confirm. | TERBUKTI DARI KODE |
| `T10-01` | 10 | Transport & Dead-Letter | TINGGI | Tanpa `AbortController`/timeout pada `fetch` offline/polling (risiko deadlock Web Lock `'air-offline-flush'`); `res.ok` tak dicek sehingga HTTP 5xx dihitung `NON_JSON_ATTEMPTS` dan memindahkan aksi valid ke `DEAD_KEY`. | TERBUKTI DARI KODE |
| `T10-02` | 10 | Tutup Periode Offline | TINGGI | `handleConfirmRollover` (`App.tsx:5759–5769`) memakai `sendOrQueueActionWithResult` tanpa `allowQueue: false` — bila putus di tengah request, `rolloverPeriod` terantre dan dieksekusi otomatis saat online. | TERBUKTI DARI KODE |
| `T10-03` | 10 | Sinkronisasi Otomatis | SEDANG | `runVersionCheck` (`App.tsx:2684–2688`) tidak memanggil `flushOfflineActions` saat ada antrean pending — antrean tertahan selama tab tetap online hingga `online`/`visibilitychange`/SyncModal. | TERBUKTI DARI KODE |
| `T10-04` | 10 | Dead-Letter & Karantina | SEDANG | Tombol `"Tarik Ulang Data Server"` (`App.tsx:6155–6159`) langsung menghapus dead-letter & foto tanpa pratinjau/konfirmasi; belum ada UI inspektor antrean karantina. | TERBUKTI DARI KODE |
| `T10-05` | 10 | Antrean Multi-Tab | SEDANG | `enqueue()` (`offlineSync.ts:490–536`) tidak memakai Web Lock — risiko lost update lintas tab saat dua tab mengantrekan aksi bersamaan (terutama di sekitar `await saveOfflineMeterPhoto`). | TERBUKTI DARI KODE |
| `T10-06` | 10 | Idempotensi `saveMeter` | SEDANG | `executeSaveMeter` (`App.tsx:4255–4263`) belum menyertakan `actionId` UUID (berbeda dari `reviseMeter:4697`) saat replay setelah respons HTTP terputus. | TERBUKTI DARI KODE |
| `T10-07` | 10 | Sesi & Notifikasi | SEDANG | Penolakan `LONJAKAN` online menyisakan entri `DEAD_KEY` (`App.tsx:2598`); toast `auth-expired` menyesatkan saat `QUEUE_FULL`; antrean akun lain tak terlihat padahal memblokir rollover. | TERBUKTI DARI KODE |
| `T10-08` | 10 | Batas Antrean | RENDAH | `MAX_QUEUE_SIZE = 200` & `MAX_DEAD_LETTERS = 50` global per perangkat (tidak per akun) sehingga satu akun dapat memblokir/memotong kuota akun lain. | TERBUKTI DARI KODE |
| `T10-09` | 10 | Ketahanan Storage | RENDAH | `loadOfflineQueue` & `loadDeadLetters` (`offlineSync.ts:131–139, 183–191`) diam-diam mengembalikan `[]` saat JSON korup tanpa cadangan mentah/peringatan. | TERBUKTI DARI KODE |
| `T10-10` | 10 | URL & Jam Perangkat | RENDAH | Regex `/^https?:\/\//i` (`offlineSync.ts:475, 690`) lebih longgar dari `isValidGasWebAppUrl`; `clientTs` di `stamp()` bergantung pada jam perangkat. | TERBUKTI DARI KODE |
| `T10-11` | 10 | Offline & RBAC | INFORMASI | Kontrol baik terbukti: ownership per akun + fail-closed, Web Lock flush, hapus per item, `isPullApplySafe`, `beforeunload`, rollback optimistik, dan pemisahan peran Admin/Petugas/Pencatat. | TERBUKTI DARI KODE |
| `T11-01` | 11 | Penyimpanan Foto IDB | SEDANG | `saveOfflineMeterPhoto` (`offlinePhotoStore.ts:53–74`) fallback diam-diam ke inline Base64 di `localStorage` saat IndexedDB gagal/diblokir — cepat memicu `QuotaExceededError`. | TERBUKTI DARI KODE |
| `T11-02` | 11 | Pemulihan Foto Server | SEDANG | `fetchPrivateMeterPhoto` (`photoLoader.ts:140–185`) tanpa timeout internal, tanpa cek `res.ok`, tanpa dispatch `'auth-expired'`, dan validasi URL longgar `/^https?:\/\//i`. | TERBUKTI DARI KODE |
| `T11-03` | 11 | Pratinjau Foto Drive | SEDANG | `useResolvedMeterPhoto` (`:152–164, 189–205`) selalu mencoba 2 URL Drive publik gagal sebelum `getPhoto` GAS untuk foto baru berstatus `PRIVATE`. | TERBUKTI DARI KODE |
| `T11-04` | 11 | Pembersihan Foto Yatim | SEDANG | `executeSaveMeter` (`App.tsx:4265–4354`) tidak menjadwalkan `pendingOrphanPhotoCleanupsRef` saat `result.status === 'failed'`/`QUEUE_FULL` (berbeda dari `executeReviseMeter:4727–4737`). | TERBUKTI DARI KODE |
| `T11-05` | 11 | Koneksi IndexedDB | RENDAH | `saveOfflineMeterPhoto:62` (`req.onerror`) tidak memanggil `db.close()` langsung; `getOfflineMeterPhoto:93–108` tanpa `tx.onerror`. | TERBUKTI DARI KODE |
| `T11-06` | 11 | Cache Memori Foto | RENDAH | `photoCache` (`photoLoader.ts:7, 19, 179–183`) menampung hingga 60 × 546 KB (~32 MB+ heap) dengan eviksi FIFO (bukan LRU). | TERBUKTI DARI KODE |
| `T11-07` | 11 | Kompresi Foto | RENDAH | `compressMeterPhoto` (`photoLoader.ts:9, 36–134`) tanpa retry kualitas bertahap bila > 400 KB; risiko rotasi EXIF & HEIC/AVIF pada Android 9 (perlu uji perangkat). | PERLU PENGUJIAN RUNTIME |
| `T11-08` | 11 | Grace Period Foto | RENDAH | `DEFAULT_ORPHAN_PHOTO_GRACE_MS` (10 menit) bergantung pada jam perangkat (`offlinePhotoStore.ts:224–235`); belum ada UI ringkasan ruang foto lokal. | TERBUKTI DARI KODE |
| `T11-09` | 11 | Foto Offline | INFORMASI | Kontrol baik terbukti: pemisahan ke IndexedDB, kompresi 800px/JPEG 0.65/400 KB, tolak SVG, `SAFE_RETURNED_IMAGE_RE`, pembersihan fail-safe, dan `clearPrivatePhotoCache` saat logout. | TERBUKTI DARI KODE |
| `T12-01` | 12 | Service Worker Offline | TINGGI | `public/sw.js:5–13, 30–55` tidak mem-precache `/assets/*` (JS/CSS & chunk lazy) saat `install` dan langsung menghapus cache lama saat `activate` — risiko gagal cold-start/fitur lazy offline pasca deploy. | TERBUKTI DARI KODE |
| `T12-02` | 12 | Pembaruan PWA | SEDANG | Tidak ada `skipWaiting`, `updatefound`, maupun `controllerchange` (`sw.js`, `main.tsx`) — PWA standalone Android berisiko tertahan di versi lama. | TERBUKTI DARI KODE |
| `T12-03` | 12 | Instalasi Service Worker | SEDANG | `cache.add().catch(() => {})` (`sw.js:36, 40`) menelan error pada aset kritis (`/` dan `/init.js`) sehingga SW bisa aktif dalam kondisi cache rusak. | TERBUKTI DARI KODE |
| `T12-04` | 12 | Fallback Navigasi SW | SEDANG | Tanpa `offline.html` saat `PAGE_CACHE` kosong (`sw.js:112–116`); query-string navigasi disimpan terpisah tanpa pruning. | TERBUKTI DARI KODE |
| `T12-05` | 12 | Kompatibilitas Android 9 | TINGGI | `tailwindcss ^4.3.3` menghasilkan `@layer`/`oklch()`/`color-mix()` (Chrome 99–111+) sedangkan target JS `vite.config.ts:15` adalah `chrome69` — risiko tampilan rusak di Chrome bawaan Android 9 (perlu uji build/perangkat). | PERLU PENGUJIAN RUNTIME |
| `T12-06` | 12 | Cache & Manifest | RENDAH | `/init.js` & `/manifest.webmanifest` di-cache-first tanpa `Cache-Control` eksplisit di `_headers`; ikon sama dipakai ulang untuk `any`/`maskable` & screenshot 512×512 persegi. | TERBUKTI DARI KODE |
| `T12-07` | 12 | Persistensi Storage OS | RENDAH | Aplikasi belum memanggil `navigator.storage.persist()` (risiko eviksi IndexedDB/localStorage saat storage Android penuh); `orientation: portrait-primary` & background gelap statis. | TERBUKTI DARI KODE |
| `T12-08` | 12 | Font Non-Blocking | RENDAH | Race kecil antara pengecekan `fontLink.sheet` & event `load` di `public/init.js:61–70`. | TERBUKTI DARI KODE |
| `T12-09` | 12 | PWA & Kompatibilitas | INFORMASI | Kontrol baik terbukti: target JS `es2018/chrome69`, polyfill `globalThis`/`Array.at`, bypass GAS di SW, CSP ketat, 4 ikon PNG valid, feature detection lengkap (`randomUUID`, `locks`, `clipboard`, `matchMedia`). | TERBUKTI DARI KODE |
| `T13-01` | 13 | Polling API GAS | SEDANG | `getVersion` di-poll tiap **8 detik** (`App.tsx:2646`, ~450 req/jam per perangkat) — berpotensi membebani kuota & eksekusi konkuren GAS (backoff error s/d 5 menit sudah baik). | TERBUKTI DARI KODE |
| `T13-02` | 13 | Storage & Skalabilitas | SEDANG | Kegagalan `safeSetLocalStorage` untuk `customers`, `transactions`, `revisionRequests`, `periodReports` (`App.tsx:3377–3424`) diam-diam tanpa peringatan; `JSON.stringify` berisiko berat saat data membesar. | TERBUKTI DARI KODE |
| `T13-03` | 13 | Rendering React | SEDANG | `filterTransactionsByPeriod` dipanggil per periode di dalam `periodOptions.map` (`LaporanView:484–489`) & `overdueCustomers` disortir ulang tanpa `useMemo` (`DashboardView:184–186`). | TERBUKTI DARI KODE |
| `T13-04` | 13 | Performa Media | SEDANG | Double-probe 2 URL Drive gagal (`T11-03`) menambah latensi seluler; `photoCache` 60 × 546 KB (~32 MB+ heap, FIFO, `T11-06`) menekan RAM Android 9. | TERBUKTI DARI KODE |
| `T13-05` | 13 | Skalabilitas Backend | RENDAH | Kontensi `ScriptLock` pada `onEdit` (`T3-07`), `SUMPRODUCT` rentang penuh (`T5-03`), & pemindaian penuh sheet riwayat/audit (`T3-12`, `T7-07`). | TERBUKTI DARI KODE |
| `T13-06` | 13 | Prefetch Chunk | RENDAH | `prefetchViews` (`App.tsx:3261–3307`) mengunduh semua chunk view setelah login tanpa memeriksa `navigator.connection?.saveData` / koneksi `2g`. | TERBUKTI DARI KODE |
| `T13-07` | 13 | Listener & Timer | RENDAH | Keseimbangan `addEventListener`/`removeEventListener` **1:1** di seluruh `src/` (0 bocor), `setInterval` tunggal dibersihkan; sisa isu hanya `setTimeout` pendek tanpa cleanup (`T9-09`). | TERBUKTI DARI KODE |
| `T13-08` | 13 | Bundle & Splitting | INFORMASI | Kontrol baik: `manualChunks` (`vendor-excel`, `vendor-pdf`, `vendor-icons`, `vendor-react`), 9 view + 5 modal `React.lazy`, dynamic import Excel/PDF/`*.gs?raw`. Ukuran `dist/` belum diukur (Tahap 15). | TERBUKTI DARI KODE |
| `T14-01` | 14 | Validasi URL & Token | TINGGI | `SyncModal.handleSaveUrl`, `handleImportJson`, `offlineSync.ts`, `photoLoader.ts`, dan 17 cek `/^https?:\/\//i` di `App.tsx` (termasuk `logout` & `resetAllData` dengan `adminPassword`) belum memakai `isValidGasWebAppUrl` (dimitigasi CSP `connect-src` di produksi). | TERBUKTI DARI KODE |
| `T14-02` | 14 | Dependensi (`bun audit`) | SEDANG | 1 kerentanan *moderate* transitif: `uuid@8.3.2` (`exceljs > uuid`, `GHSA-w5hq-g745-h8pq` — missing buffer bounds check di v3/v5/v6 `<11.1.1`). | TERBUKTI DARI KODE |
| `T14-03` | 14 | Sanitasi Ekspor | SEDANG | `sanitizeExcelCell` (`sheetGenerator.ts:11`) & `sanitizeCsvCell` (`AuditLogView.tsx:119`) hanya cek `/^[=+\-@\t\r]/` (belum antisipasi spasi awal/newline seperti backend `Api.gs:556` & `Code.gs:171`). | TERBUKTI DARI KODE |
| `T14-04` | 14 | Backup & Restore Lokal | SEDANG | `handleImportJson` (`App.tsx:5861–5937`) kurang validasi skema ketat/batas ukuran/angka integer & dapat menyimpan `data.syncConfig.webAppUrl` tanpa `isValidGasWebAppUrl`. | TERBUKTI DARI KODE |
| `T14-05` | 14 | Otorisasi Data & PII | SEDANG | Role `pencatat` tetap menerima `settings` penuh (`namaBankRek`, `batasSelisihRekonsiliasi`), `customers` (tunggakan), & `meterRecords` finansial dari `finalizeAllDataForSession_` (`Api.gs:4362–4370`). | TERBUKTI DARI KODE |
| `T14-06` | 14 | Integritas Request | RENDAH | `submitRevisionRequestApi_` (`Api.gs:3621, 3771`) menerima `periode`/`namaPelanggan` klien; `syncAllData` (`Api.gs:2916–2932`) menerima `kasir`/nominal klien; `deleteUserApi` (`:1883`) default role `"petugas"`. | TERBUKTI DARI KODE |
| `T14-07` | 14 | Header HTTP & CSP | RENDAH | CSP sudah ketat (`script-src 'self'`, `frame-ancestors 'none'`), tetapi dapat ditambah `object-src 'none'`, `upgrade-insecure-requests`, `COOP`, & verifikasi HSTS produksi. | TERBUKTI DARI KODE |
| `T14-08` | 14 | Backup & Perangkat Bersama | RENDAH | `triggerJsonBackupDownload` (`App.tsx:5832–5840`) menyertakan `syncConfig.webAppUrl` di file JSON cadangan; `performSessionExit` menyisakan `STORAGE_KEY_SYNC` & metadata antrean lokal. | TERBUKTI DARI KODE |
| `T14-09` | 14 | Keamanan Lanjutan | INFORMASI | Kontrol baik terbukti: 0 XSS sink, 0 secret/password hardcoded, 0 `window.open`, `rel="noopener noreferrer"`, `doGet` blokir token URL, identitas sesi server, validasi nominal/saldo `prosesPembayaran`, redaksi audit/backup, bypass GAS di SW. | TERBUKTI DARI KODE |
| `T15-01` | 15 | Kompatibilitas CSS Build | TINGGI | Verifikasi empiris `vite build`: CSS `index-AjZu4y2S.css` (`111.77 kB`) memuat **`5 @layer`** (Chrome 99+) & **`320 color-mix(`** (Chrome 111+), `0 oklch(`, vs target JS `chrome69` (`T12-05`). | TERBUKTI DARI KODE |
| `T15-02` | 15 | Pengujian Backend & CI | SEDANG | 0 pengujian otomatis & cek sintaks CI untuk 4 file backend GAS (`8.668` baris) di `.github/workflows/ci.yml`. | TERBUKTI DARI KODE |
| `T15-03` | 15 | Pengujian UI / SW / E2E | SEDANG | Hanya 1 file unit test di repo; 0 test komponen React, 0 E2E browser/mobile, & 0 test Service Worker (`public/sw.js`). | TERBUKTI DARI KODE |
| `T15-04` | 15 | Cakupan Utilitas | SEDANG | `photoLoader.ts`, `sheetGenerator.ts`, `pdfGenerator.ts`, `appsScriptCode.ts`, `useResolvedMeterPhoto.ts`, `usePwaInstall.ts`, `ThemeContext.tsx`, & sebagian besar `offlinePhotoStore.ts` belum tercakup unit test. | TERBUKTI DARI KODE |
| `T15-05` | 15 | Ukuran Bundle | RENDAH | `vendor-excel` `927.54 kB` (gzip `255.90 kB`) > 500 kB; total `assets/` `3.3 MB` (initial load tetap ramping: `767.74 kB` raw / `206.70 kB` gzip). | TERBUKTI DARI KODE |
| `T15-06` | 15 | Coverage & Audit CI | RENDAH | Tidak ada konfigurasi `vitest --coverage`; `ci.yml:24` memakai `bun audit --audit-level=high` sehingga temuan *moderate* (`uuid@8.3.2`) tidak dilaporkan. | TERBUKTI DARI KODE |
| `T15-07` | 15 | Arsitektur Test | RENDAH | 1 file monolitik `coreLogic.test.ts` (`4.118` baris) mengimpor 39 fungsi dari `src/App.tsx` — `87%` durasi (`transform 68%` + `import 19%`) dari `6.09s`. | TERBUKTI DARI KODE |
| `T15-08` | 15 | Hasil Verifikasi | INFORMASI | `tsc --noEmit` lulus (0 error), `vitest run` lulus (**`116/116`**, `542ms`), `vite build` lulus (`3.88s`). | TERBUKTI DARI KODE |
| `T16-01` | 16 | Integrasi Offline/Rollover/PWA | TINGGI | Rantai gabungan `T10-01` + `T10-02` + `T10-03` + `T12-01` berisiko menyebabkan lock hang, karantina 5xx, antrean tertahan, rollover tereksekusi latar, dan blank offline cold-start. | TERBUKTI DARI KODE |
| `T16-02` | 16 | Integrasi Rekonsiliasi Kas | SEDANG | Seluruh lapisan (UI, `App.tsx`, `Code.gs`, dialog Sheet) menjumlah `Tunai + Transfer` vs label `"uang fisik"` dengan `konfirmasiSelisihBesar` otomatis (`T4-03`, `T8-01`, `T8-02`). | TERBUKTI DARI KODE |
| `T16-03` | 16 | Kontrak Error/Auth & API | SEDANG | `photoLoader.ts` & `LoginView.tsx` tidak seragam menangani timeout/`res.ok`/`auth-expired`; route backend `getTransactions` & alias `syncDatabase` tidak dipakai UI. | TERBUKTI DARI KODE |
| `T16-04` | 16 | Kontrak Ekspor & Skema | SEDANG | `appsScriptCode.ts` (`A:H`, buang batal/penyesuaian), `sheetGenerator.ts` (`KASIR_USERNAME`), dan dual-write `PEMBAYARAN`/`RIWAYAT` tidak lossless (`T7-01`, `T7-02`, `T7-04`). | TERBUKTI DARI KODE |
| `T16-05` | 16 | Konsistensi Validasi | RENDAH | Aturan `isValidGasWebAppUrl`, regex formula spasi awal, dan `allowClosedPeriod` belum terpusat lintas frontend & backend (`T3-03`, `T14-01`, `T14-03`). | TERBUKTI DARI KODE |
| `T16-06` | 16 | Sinkronisasi Toolchain | RENDAH | Target `tsconfig` (`ES2022`) vs JS (`chrome69`) vs CSS (`5 @layer`, `320 color-mix(`) vs ketiadaan contract test GAS di CI (`T1-02`, `T15-01`, `T15-02`). | TERBUKTI DARI KODE |
| `T16-07` | 16 | Kontrak API Inti | INFORMASI | 31/31 `action` frontend cocok persis dengan `Api.gs` `doPost`; `API_VERSION = 2 === REQUIRED_API_VERSION = 2`; `dataVersion`/`periodeMismatch`/`konfirmasiLonjakan` selaras. | TERBUKTI DARI KODE |

---

## 4. Cakupan File: Sudah Diperiksa vs Belum Diperiksa (Isi Mendalam)

### 4.1 Sudah Diperiksa
- **Tahap 1:** `package.json`, `bun.lock` (header/workspaces), `tsconfig.json`, `vite.config.ts`, `.github/workflows/ci.yml`, `index.html`, `metadata.json`, `.gitignore`, `README.md`, `src/main.tsx`, `public/_headers`, `public/robots.txt`, `public/llms.txt`, `public/.well-known/ard.json`, inventarisasi & pemindaian impor.
- **Tahap 2:** `src/utils/auth.ts` (penuh), `src/components/LoginView.tsx` (penuh), bagian auth/sesi/multi-tab `src/App.tsx`, bagian auth/RBAC/sesi/rate-limit/manajemen user `Api.gs` (`70–520`, `725–2270`, `3458–3476`, `4656–4720`).
- **Tahap 3:** `Api.gs` **100% penuh** (`1–4747`).
- **Tahap 4:** `Code.gs` **100% penuh** (`1–2754`).
- **Tahap 5:** `Setup.gs` **100% penuh** (`1–761`).
- **Tahap 6:** `Migrasi.gs` **100% penuh** (`1–410`). *(Seluruh 4 file backend GAS selesai diperiksa.)*
- **Tahap 7:** `src/types/index.ts` (penuh), `src/utils/sheetGenerator.ts` (penuh), `src/utils/appsScriptCode.ts` (penuh), serta verifikasi silang skema di `Setup.gs`, `Migrasi.gs`, `Code.gs`, `Api.gs`.
- **Tahap 8:** `src/components/modals/CashReconciliationModal.tsx` (penuh), `src/components/modals/MeterRevisionModal.tsx` (penuh), `src/components/modals/PaymentRevisionModal.tsx` (penuh), `src/components/modals/PeriodeRolloverModal.tsx` (penuh), `src/components/modals/RevisionLogModal.tsx` (penuh), `src/utils/periodReports.ts` (penuh), `src/utils/bulkParser.ts` (penuh), `src/utils/formatters.ts` (penuh), serta `handleReconcileCash` (`src/App.tsx:5602–5685`).
- **Tahap 9:** `src/index.css` (penuh), `src/context/ThemeContext.tsx` (penuh), `src/constants/initialData.ts` (penuh), `src/hooks/useModalDialog.ts` (penuh), `src/hooks/usePwaInstall.ts` (penuh), `src/hooks/useResolvedMeterPhoto.ts` (penuh), `src/components/ErrorBoundary.tsx` (penuh), `src/components/Header.tsx` (penuh), `src/components/Navigation.tsx` (penuh), `src/components/ThemeSwitcher.tsx` (penuh), `src/components/modals/ConfirmModal.tsx` (penuh), `src/components/modals/ReceiptModal.tsx` (penuh), `src/components/modals/ReportPrintModal.tsx` (penuh), `src/components/modals/SyncModal.tsx` (penuh), `src/components/modals/ToastNotification.tsx` (penuh), `src/components/modals/UserGuideModal.tsx` (penuh), `src/utils/pdfGenerator.ts` (penuh), **seluruh 9 views** (`AppsScriptHubView`, `AuditLogView`, `DashboardView`, `DataPelangganView`, `InputMeterView`, `LaporanView`, `PembayaranView`, `RiwayatPembayaranView`, `SettingView` — penuh), serta irisan `src/App.tsx` (`2005–2049`, `4035–4085`, `4759–4820`, `6252–6269`).
- **Tahap 10:** `src/utils/offlineSync.ts` **100% penuh** (`1–939`), serta irisan offline/antrean/polling/logout/banner `src/App.tsx` (`2100–2260`, `2415–2490`, `2510–2895`, `3425–3465`, `4210–4700`, `5410–5480`, `5715–5770`, `6130–6220`).
- **Tahap 11:** `src/utils/offlinePhotoStore.ts` **100% penuh** (`1–299`), `src/utils/photoLoader.ts` **100% penuh** (`1–186`), `src/hooks/useResolvedMeterPhoto.ts` **100% penuh** (`1–214`), serta irisan foto offline `src/App.tsx` (`2020–2022`, `2239–2244`, `2481–2508`, `2823`, `3462`, `4165–4205`, `4248–4268`, `4590–4602`, `4692–4738`, `6040–6045`).
- **Tahap 12:** `public/sw.js` (penuh), `public/init.js` (penuh), `public/manifest.webmanifest` (penuh), `public/_headers` (penuh), `index.html` (penuh), `vite.config.ts` (penuh), `src/main.tsx` (penuh), `src/hooks/usePwaInstall.ts` (penuh), validasi header/ukuran aset `public/*.png` & `air-icon.svg`, serta grep API JS modern.
- **Tahap 13:** Tinjauan performa & stabilitas lintas `vite.config.ts`, `src/App.tsx` (`1–60`, `2646–2745`, `3260–3435`), `LaporanView.tsx` (`475–505`), `DashboardView.tsx` (`140–240`), dan pemindaian statis global impor berat, `setInterval`, serta keseimbangan `addEventListener`/`removeEventListener`.

- **Tahap 14:** `public/_headers` (penuh), `index.html` (penuh), `.env.example` (penuh), `package.json` (penuh), `public/sw.js` (penuh), `src/utils/pdfGenerator.ts` (penuh), `src/utils/sheetGenerator.ts` (penuh), `src/utils/formatters.ts` (`335–514`), `AuditLogView.tsx` (`65–120`, `260–315`), `SyncModal.tsx` (`130–165`), `offlineSync.ts` (`585–620`), `photoLoader.ts` (`140–175`), `src/App.tsx` (`2790–2865`, `2888–2935`, `5825–5940`, `5980–6005`), `Api.gs` (`1–125`, `200–575`, `595–725`, `1600–1635`, `1855–1900`, `2910–2960`, `3115–3215`, `3350–3455`, `3530–3795`, `4050–4660`), `Code.gs` (`160–260`, `680–820`, `1055–1210`), pemindaian global keamanan, serta `bun audit v1.4.5` (*read-only*).

- **Tahap 15:** `src/utils/__tests__/coreLogic.test.ts` (4.118 baris — impor, 24 `describe`, 116 test), `.github/workflows/ci.yml` (penuh), serta eksekusi *read-only* `bun run lint` (`tsc --noEmit`), `bun run test` (`vitest run`), dan `bun run build -- --outDir /tmp/ams-audit-dist` + cek pola CSS & ukuran chunk.

- **Tahap 16:** Verifikasi silang kontrak 31 `action` frontend vs `Api.gs`, `API_VERSION`, flag `authRequired`/`periodeMismatch`/`retryable`/`alreadyProcessed`/`konfirmasiLonjakan`/`konfirmasiSelisihBesar`/`allowClosedPeriod`, serta pemetaan integrasi 8 alur bisnis utama.

- **Tahap 17:** Penyusunan laporan final terpadu `audit/11-LAPORAN-FINAL.md` dengan rekonsiliasi matematis eksak seluruh 153 entri temuan (`0 Kritis, 15 Tinggi, 62 Sedang, 60 Rendah, 16 Info`).

### 4.2 Belum Diperiksa Secara Mendalam
- Tidak ada tahap audit kode yang tersisa (**17 / 17 selesai**). Langkah selanjutnya yang disarankan berada di luar audit statis: eksekusi perbaikan **Wave 1** dan **Checklist Pengujian Runtime** pada Android 9 Pie, Android 14, Chrome Desktop, serta Staging GAS (`audit/11-LAPORAN-FINAL.md` Bagian 5–6).
