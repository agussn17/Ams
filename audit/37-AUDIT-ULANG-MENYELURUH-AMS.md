# Laporan Audit Ulang Menyeluruh — AIR Management System (AMS)

- **Tanggal audit:** 28 Desember 2026
- **Metode:** Audit kode sumber statis (*read-only*, tanpa modifikasi kode aplikasi), pemeriksaan hasil build produksi (`dist/`), pemeriksaan dependensi (`bun audit`), pemeriksaan sintaks Google Apps Script (`vm.Script`), serta eksekusi suite pengujian otomatis (`tsc --noEmit`, `vitest run`, `vite build`).
- **Ruang lingkup:** Bagian A sampai K sesuai permintaan audit.
- **Pernyataan batas jaminan:** Audit ini **tidak** menyatakan aplikasi 100% aman. Aplikasi yang berinteraksi dengan Google Apps Script, Google Sheets, Cloudflare/static hosting, perangkat Android nyata, dan jaringan lapangan tetap memerlukan pengujian runtime serta pemantauan berkelanjutan.

---

## Ringkasan Eksekutif

| Tingkat Risiko | Jumlah Temuan | Ringkasan |
| --- | :---: | --- |
| **KRITIS** | 0 | Tidak ditemukan celah kritis yang langsung membocorkan data atau mem-bypass otorisasi backend pada bagian yang diperiksa. |
| **TINGGI** | 1 | Ketidakcocokan target CSS Tailwind v4 (`@layer`, `color-mix()`, `@property`, `:has()`) terhadap target Android 9 / Chrome 69. |
| **SEDANG** | 10 | Paparan file laporan audit internal di `public/` (ikut masuk `dist/`), skema hash password kustom di backend, rate limiter login global non-atomik & terhubung ke endpoint terautentikasi, race condition pembuatan sesi & fallback senyap `ScriptProperties`, `updateCustomerApi` tidak menyinkronkan ulang kalkulasi/nama statis pada `INPUT METER`, validasi `REVISI_METER` di `submitRevisionRequestApi_` memakai `dataLama` klien & celah `expectedMeterKini: undefined`, `pencatat` melewati scoping cache non-admin, akumulasi backup harian/tutup periode Drive yang tidak dibersihkan, keterbatasan precache offline untuk view chunk dinamis, serta batas cache `ambilSemuaData` 95 KB. |
| **RENDAH** | 9 | Dependensi transitif `uuid@8.3.2` (`exceljs > uuid`), ukuran file monolitik (`App.tsx`, `Api.gs`, `Code.gs`, `SettingView.tsx`), double `lookupSessionByToken_` di endpoint baca cepat, proteksi sheet `setWarningOnly(true)` hanya pada 2 sheet, kunci `AIR_ARCHIVE_OK_*` tertinggal saat reset termasuk arsip, sanitasi nama file Excel tidak seragam dengan PDF, unduhan backup lokal sebelum verifikasi password reset online, penggunaan `any` pada beberapa respons API, serta ukuran chunk besar `vendor-excel`/file `.gs`. |
| **INFORMASI** | 6 | Trade-off penyimpanan verifier PBKDF2 offline (`STORAGE_KEY_USERS`) di perangkat bersama, kontrol positif keamanan/ekspor/offline, serta daftar pengujian runtime/perangkat fisik yang belum dapat dieksekusi di lingkungan audit. |

### Hasil Verifikasi Eksekusi Aktual (Bagian J)

| Pemeriksaan | Perintah / Metode | Hasil Aktual |
| --- | --- | --- |
| TypeScript check | `bun run lint` (`tsc --noEmit`) | **LULUS** (exit 0) |
| Unit & regression test | `bun run test` (`vitest run`) | **LULUS** — 1 file tes (`src/utils/__tests__/coreLogic.test.ts`), **148/148 tes lulus** dalam 1,21 detik |
| Production build | `bun run build` (`vite build`) | **LULUS** — 1.910 modul ditransformasi dalam 1,42 detik; `dist/` **3,5 MB** (peringatan chunk >500 kB pada `vendor-excel`) |
| Sintaks Apps Script | `node` `new vm.Script(...)` | **LULUS** — `Setup.gs` (766 baris), `Code.gs` (3.612 baris), `Api.gs` (5.230 baris), `Migrasi.gs` (425 baris) |
| Audit dependensi | `bun audit` | **1 kerentanan `moderate`** (`uuid@8.3.2` via `exceljs`) |
| Runtime CSS check | Inspeksi `dist/assets/index-B8ghG4RS.css` | `@layer`: 5, `color-mix(`: 328, `@property`: 69, `:has(`: 6, `oklch(`: 0 |
| Runtime live GAS & Sheets | Tidak tersedia di lingkungan audit | **BELUM DAPAT DIVERIFIKASI** |
| Pengujian Android 9 & Android 14 fisik | Tidak tersedia di lingkungan audit | **BELUM DAPAT DIVERIFIKASI** |
| Pengujian E2E browser (role/offline/PWA) | Tidak dieksekusi pada turn audit ini | **PERLU PENGUJIAN RUNTIME** |

---

## Ringkasan Cakupan Bagian A–K

| Bagian | Cakupan | Status Ringkas | Temuan Terkait |
| --- | --- | --- | --- |
| **A** | Struktur repository, konfigurasi, dependensi, duplikat, unused code | Diperiksa | `AUD-A-01`, `AUD-A-02`, `AUD-A-03` |
| **B** | Autentikasi, password, token, sesi, RBAC, rate limit, PWA persistence | Diperiksa | `AUD-B-01`, `AUD-B-02`, `AUD-B-03`, `AUD-B-04`, `AUD-B-05` |
| **C** | Backend Google Apps Script (`Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`) | Diperiksa | `AUD-C-01`, `AUD-C-02`, `AUD-C-03`, `AUD-C-04` |
| **D** | Google Sheets & integritas database | Diperiksa | `AUD-D-01`, `AUD-D-02`, `AUD-D-03` |
| **E** | Seluruh modul bisnis (alur FE → BE → Sheets) | Diperiksa | `AUD-E-01`, `AUD-E-02`, `AUD-E-03` |
| **F** | Offline & sinkronisasi (`offlineSync.ts`, `offlinePhotoStore.ts`, `App.tsx`) | Diperiksa | `AUD-F-01`, `AUD-F-02` |
| **G** | PWA & kompatibilitas Android 9 / Android 14 | Diperiksa | `AUD-G-01`, `AUD-G-02` |
| **H** | Frontend React & TypeScript (hooks, listeners, state, error boundary) | Diperiksa | `AUD-H-01` |
| **I** | Performa & stabilitas (cache, bundle, ukuran penyimpanan) | Diperiksa | `AUD-I-01`, `AUD-I-02` |
| **J** | Pengujian & verifikasi | Diperiksa | `AUD-J-01` |
| **K** | Keamanan & perlindungan data | Diperiksa | Mengacu ke `AUD-A-01`, `AUD-B-01..05`, `AUD-C-03`, `AUD-D-02` |

---

## Temuan Detail (Format Standar 12 Atribut)

### Bagian A — Struktur Repository, Konfigurasi, & Dependensi

#### `AUD-A-01`
- **ID temuan:** `AUD-A-01`
- **Nama modul:** Aset publik / Build pipeline (`public/`)
- **Lokasi file:** `public/assets/aistudio/Laporan-Audit_fdd43548.md` (tersalin ke `dist/assets/aistudio/Laporan-Audit_fdd43548.md`)
- **Nomor baris:** Seluruh file (57.241 byte)
- **Nama fungsi:** Vite static public directory copy
- **Bukti kode:** Output `ls -la dist/assets/aistudio/`:
  `-rw-r--r-- 1 root root 57241 Dec 28 19:49 Laporan-Audit_fdd43548.md`
  Grep referensi di `src/`, `index.html`, `vite.config.ts`, `public/`, `.github/`: tidak ada referensi aplikasi ke file tersebut.
- **Penjelasan masalah:** File laporan audit internal tersimpan di dalam folder `public/`, sehingga otomatis disalin mentah ke hasil build produksi (`dist/`).
- **Penyebab teknis:** Vite menyalin seluruh isi `public/` apa adanya ke root output `dist/`.
- **Dampak terhadap aplikasi:** Dokumen audit internal (yang memuat peta kelemahan, alur backend, dan catatan keamanan) dapat diakses secara publik lewat URL `/assets/aistudio/Laporan-Audit_fdd43548.md` saat aplikasi di-deploy ke hosting statis.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Pindahkan file laporan audit keluar dari `public/` (misalnya ke `audit/` atau di luar folder yang ikut ter-deploy), lalu bersihkan `dist/` dan build ulang. Pastikan CI menolak file `.md` internal di `dist/`.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-A-02`
- **ID temuan:** `AUD-A-02`
- **Nama modul:** Dependensi npm (`package.json` / `bun.lock`)
- **Lokasi file:** `package.json` (ketergantungan `exceljs` → `uuid@8.3.2`)
- **Nomor baris:** N/A (resolusi lockfile)
- **Nama fungsi:** `uuid` v3/v5/v6 (transitif melalui `exceljs`)
- **Bukti kode:** Output `bun audit`:
  `uuid@8.3.2  exceljs > uuid  moderate: uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided (<11.1.1) - https://github.com/advisories/GHSA-w5hq-g745-h8pq`
- **Penjelasan masalah:** Terdapat 1 kerentanan tingkat *moderate* pada dependensi transitif `uuid@8.3.2` yang ditarik oleh `exceljs`.
- **Penyebab teknis:** `exceljs` masih bergantung pada rentang versi lama `uuid` (< 11.1.1). CI saat ini memblokir `--audit-level=high`, sehingga tingkat *moderate* lolos.
- **Dampak terhadap aplikasi:** Risiko eksploitasi rendah di sisi penggunaan `sheetGenerator.ts` (aplikasi tidak memanggil `uuid` v3/v5/v6 dengan buffer eksternal), tetapi tetap menghasilkan peringatan audit dependensi.
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Pantau pembaruan `exceljs` atau uji `overrides` kompatibel jika tidak mematahkan CommonJS/ESM bundling `exceljs`, dan pastikan suite `vitest` + unduh Excel diuji ulang setelah override.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-A-03`
- **ID temuan:** `AUD-A-03`
- **Nama modul:** Struktur kode / Pemeliharaan file monolitik
- **Lokasi file:** `src/App.tsx`, `Api.gs`, `Code.gs`, `src/components/views/SettingView.tsx`
- **Nomor baris:** `src/App.tsx` (7.046 baris), `Api.gs` (5.230 baris), `Code.gs` (3.612 baris), `SettingView.tsx` (1.983 baris)
- **Nama fungsi:** File root dan handler utama
- **Bukti kode:** Output `wc -l`: `src/App.tsx` 7.046 baris (309.974 byte); `Api.gs` 5.230 baris (201.438 byte); `Code.gs` 3.612 baris (142.908 byte). Pengecekan file tidak terpakai di `src/` hanya menandai `src/types/index.ts` sebagai *false positive* (diimpor melalui `../types`).
- **Penjelasan masalah:** Logika orkestrasi state, sinkronisasi, autentikasi, handler CRUD, dan modal terkumpul dalam satu file besar (`App.tsx`), begitu pula seluruh endpoint & helper di `Api.gs`.
- **Penyebab teknis:** Pertumbuhan fitur iteratif tanpa pemecahan modul domain (hooks/services terpisah).
- **Dampak terhadap aplikasi:** Meningkatkan risiko regresi saat perubahan kecil, memperpanjang waktu *review* kode, serta meningkatkan ukuran chunk utama `index-pJ4BsOP6.js` (236,22 kB / 59,49 kB gzip).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Pecah `src/App.tsx` bertahap menjadi custom hooks per domain (`useAuthSession`, `useOfflineSyncOrchestrator`, `useCustomersMeters`, `usePayments`, `useBackupRestore`) dan pisahkan tab di `SettingView.tsx`.
- **Status verifikasi:** `TERBUKTI DARI KODE`

---

### Bagian B — Autentikasi & Keamanan

#### `AUD-B-01`
- **ID temuan:** `AUD-B-01`
- **Nama modul:** Hashing Password Backend
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 868–918
- **Nama fungsi:** `generateSaltHex_`, `hashPasswordSaltedGas_`
- **Bukti kode:**
  ```javascript
  var PASSWORD_HASH_PREFIX = "pbkdf2_sha256$";
  var PASSWORD_HASH_ITERATIONS = 3000;
  // ...
  var seed = Utilities.getUuid() + ":" + Utilities.getUuid() + ":" + Date.now() + ":" + Math.random();
  // ...
  for (var i = 0; i < iter; i++) {
    var mac = Utilities.computeHmacSha256Signature(state, passwordStr);
    state = bytesToHexLower_(mac);
  }
  return PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + state;
  ```
- **Penjelasan masalah:** Algoritma backend berlabel `pbkdf2_sha256$`, padahal implementasinya adalah rantai HMAC-SHA256 kustom (bukan PBKDF2 RFC 2898 yang standar) dengan hanya 3.000 iterasi. Selain itu, `generateSaltHex_` mencampur `Math.random()` dan `Date.now()` bersama `Utilities.getUuid()`.
- **Penyebab teknis:** Keterbatasan native WebCrypto/PBKDF2 di runtime Google Apps Script sehingga dibuat iterasi HMAC manual dengan biaya CPU terbatas agar tidak terkena timeout GAS.
- **Dampak terhadap aplikasi:** Jika isi sheet `USERS` bocor, biaya *offline brute-force* terhadap hash 3.000 putaran jauh lebih rendah dibandingkan PBKDF2 standar 100.000 iterasi (yang sudah dipakai frontend di `src/utils/auth.ts`). Label `pbkdf2_sha256$` juga berpotensi menyesatkan auditor/pengembang.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Terapkan penamaan skema yang akurat (atau implementasi PBKDF2-HMAC-SHA256 RFC 2898 penuh jika performa GAS memadai, dengan dukungan migrasi bertahap *verify-and-upgrade* saat login). Minimal pertahankan kebijakan panjang/kompleksitas password kuat dan naikkan jumlah iterasi sesuai benchmark waktu eksekusi GAS nyata.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-B-02`
- **ID temuan:** `AUD-B-02`
- **Nama modul:** Rate Limiting Login Global & Endpoint Password Terautentikasi
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 88–113, 1019–1065, 1087–1095, 2049, 2078, 2225
- **Nama fungsi:** `cekRateLimitGlobalLogin_`, `catatGagalRateLimitGlobalLogin_`, `recordLoginFailure_`, `resetAllDataApi_`, `changeOwnPasswordApi_`
- **Bukti kode:**
  ```javascript
  var GLOBAL_LOGIN_RATE_KEY = "AIR_LOGIN_GLOBAL_RATE";
  var GLOBAL_LOGIN_MAX_PER_WINDOW = 30;
  var GLOBAL_LOGIN_WINDOW_SECONDS = 60;
  // ...
  function recordLoginFailure_(cache, failKey) {
    catatGagalRateLimitGlobalLogin_();
  ```
  `Api.gs:2049,2078` (`resetAllDataApi_`) dan `Api.gs:2225` (`changeOwnPasswordApi_`) memanggil `recordLoginFailure_(cache, failKey)`.
- **Penjelasan masalah:** (1) Rate limiter global memakai read-modify-write di `CacheService` di luar `LockService` sehingga burst permintaan paralel bisa melampaui batas 30/menit (*race condition*). (2) Karena Google Apps Script Web App tidak mengekspos IP klien, 30 percobaan gagal dalam 1 menit mengunci login untuk **seluruh** pengguna termasuk Admin. (3) Salah ketik password saat ganti password sendiri atau konfirmasi reset data ikut menaikkan counter lockout login global.
- **Penyebab teknis:** Penggunaan `CacheService` tanpa atomicity dan penggabungan helper `recordLoginFailure_` untuk login maupun verifikasi ulang password di endpoint terautentikasi.
- **Dampak terhadap aplikasi:** Pengguna sah (petugas/admin) dapat mengalami gangguan login sementara (DoS ringan) akibat lonjakan gagal login global atau kesalahan ketik password di endpoint lain.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Pisahkan fungsi pencatatan gagal login dari pencatatan gagal verifikasi password endpoint terautentikasi (`recordReauthFailure_` per-user tanpa memicu global login lockout). Untuk counter global, gunakan lock singkat yang aman atau mekanisme *sharded bucket* agar lebih tahan terhadap *race condition* dan tetap membatasi risiko lockout massal.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-B-03`
- **ID temuan:** `AUD-B-03`
- **Nama modul:** Manajemen Sesi Server (`createSessionToken`)
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 88–113, 1425–1456
- **Nama fungsi:** `createSessionToken`
- **Bukti kode:**
  ```javascript
  try {
    props.setProperty(key, serialized);
    props.setProperty(indexKey, JSON.stringify(activeForUser));
  } catch (ePropSet) {
    try {
      cleanupExpiredSessions_();
      props.setProperty(key, serialized);
      props.setProperty(indexKey, JSON.stringify(activeForUser));
    } catch (ePropRetry) {
      console.error("Gagal menyimpan sesi ke ScriptProperties: " + ePropRetry);
    }
  }
  return token;
  ```
- **Penjelasan masalah:** (1) Pembuatan sesi saat login berjalan di luar `LockService`, sehingga dua login bersamaan untuk akun yang sama dapat saling menimpa `AIR_USER_SES_<hash>` (*lost update*). (2) Jika `props.setProperty` tetap gagal setelah `cleanupExpiredSessions_()`, fungsi tetap mengembalikan `token` yang hanya tersimpan di `CacheService` (rentan *eviction*, maks 6 jam) atau gagal sebagian (jika `key` berhasil ditulis tapi `indexKey` gagal, token menjadi tidak terlacak saat `forceLogoutUser`).
- **Penyebab teknis:** Login dipisahkan dari `LockService` untuk menghindari antrean lock, namun penulisan indeks sesi tidak dilindungi lock dan kegagalan persistensi tidak membatalkan penerbitan token.
- **Dampak terhadap aplikasi:** Batas `MAX_SESSIONS_PER_USER` dapat terlampaui, pencabutan sesi (`forceLogoutUser`) berpotensi melewatkan token yatim (*orphaned*), atau pengguna tiba-tiba ter-logout lebih cepat dari TTL sesi bila cache ter-evict.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Lindungi bagian *read-modify-write* indeks sesi dengan `LockService` berdurasi pendek (`tryLock(5000)`) atau struktur kunci terpisah yang aman. Jika `props.setProperty` untuk `key` tetap gagal setelah cleanup, gagalkan login dengan pesan `retryable: true` daripada mengembalikan token yang tidak persisten.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-B-04`
- **ID temuan:** `AUD-B-04`
- **Nama modul:** Penyimpanan Verifier Login Offline di Perangkat
- **Lokasi file:** `src/App.tsx`, `src/components/LoginView.tsx`
- **Nomor baris:** `src/App.tsx:3016–3017`, `src/App.tsx:3671–3680`, `src/components/LoginView.tsx:66–73`
- **Nama fungsi:** `performSessionExit`, `authenticateLocally`
- **Bukti kode:**
  ```typescript
  // AMS-10: pertahankan verifier login offline (STORAGE_KEY_USERS, batas 7 hari di LoginView)
  // saat sesi berakhir atau logout agar petugas di lapangan tetap bisa masuk saat offline.
  ```
- **Penjelasan masalah:** Saat logout atau sesi kedaluwarsa, `STORAGE_KEY_USERS` (berisi `username`, `role`, `namaLengkap`, `passwordHash` PBKDF2-SHA256, dan `lastOnlineLoginAt`) tetap disimpan di `localStorage`.
- **Penyebab teknis:** Keputusan desain disengaja agar petugas lapangan tetap dapat login ulang ketika offline (dibatasi masa tenggang 7 hari sejak login online terakhir di `LoginView.tsx:66–73`).
- **Dampak terhadap aplikasi:** Pada perangkat bersama atau yang berpindah tangan, daftar username/role dan verifier hash PBKDF2 lokal dapat dibaca lewat akses perangkat/DevTools. (Catatan: data pelanggan, meter, dan transaksi tetap dihapus saat logout di `App.tsx:2985–2999`.)
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Pertahankan perilaku ini hanya untuk perangkat kerja terpercaya, dan pertimbangkan opsi eksplisit *"Hapus Akun Offline dari Perangkat"* saat logout di perangkat bersama.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-B-05`
- **ID temuan:** `AUD-B-05`
- **Nama modul:** Kontrol Keamanan Positif (Otorisasi Backend & `doGet`)
- **Lokasi file:** `Api.gs`, `public/_headers`
- **Nomor baris:** `Api.gs:20`, `Api.gs:38–52`, `Api.gs:145–205`, `Api.gs:294–304`, `Api.gs:3602–3616`, `Api.gs:5137–5228`
- **Nama fungsi:** `doGet`, `doPost`, `requireAuth`, `bersihkanSheetUsersPadaBackup_`, `resetPasswordAdminDarurat`
- **Bukti kode:** `API_VERSION = 3` cocok dengan `REQUIRED_API_VERSION = 3` (`src/utils/offlineSync.ts:10`). `doGet` menolak endpoint data dengan token di URL. `resetPasswordAdminDarurat` tidak dipanggil dari dispatcher `doGet`/`doPost`. `bersihkanSheetUsersPadaBackup_` membersihkan kolom password pada backup.
- **Penjelasan masalah:** Tidak ditemukan celah pada kontrol dasar pembatasan `doGet`, kecocokan versi API, proteksi fungsi darurat, dan pembersihan password di file backup.
- **Penyebab teknis:** N/A (kontrol sudah diterapkan).
- **Dampak terhadap aplikasi:** Mengurangi risiko kebocoran token lewat query string/referer dan kebocoran hash password lewat salinan Google Drive.
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Pertahankan pengujian regresi otomatis untuk seluruh rute RBAC (`admin`, `petugas`, `pencatat`).
- **Status verifikasi:** `TIDAK DITEMUKAN MASALAH PADA BAGIAN YANG DIPERIKSA`

---

### Bagian C — Backend Google Apps Script

#### `AUD-C-01`
- **ID temuan:** `AUD-C-01`
- **Nama modul:** Validasi & Sinkronisasi `INPUT METER` pada `updateCustomerApi`
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 2633–2644
- **Nama fungsi:** `updateCustomerApi`
- **Bukti kode:**
  ```javascript
  if (data.nama !== undefined) sheetPelanggan.getRange(row, 2).setValue(safeCell_(nextNama));
  if (effectiveUpdateMeterAwal) sheetPelanggan.getRange(row, 3).setValue(nextMeterAwal);
  if (effectiveUpdateTunggakan) {
    sheetPelanggan.getRange(row, 4).setValue(nextTunggakan);
    if (sheetInputUpd && hasMeterKini && inputTargetRow !== -1 && deltaTunggakan !== 0) {
      sheetInputUpd.getRange(inputTargetRow, 8).setValue(oldTunggakanLalu + deltaTunggakan);
    }
  }
  ```
- **Penjelasan masalah:** Saat `tunggakan` pelanggan berubah dan meter bulan aktif sudah tercatat (`hasMeterKini === true`), kolom 8 (`Tunggakan Lalu`) di `INPUT METER` diperbarui tanpa memanggil `pastikanKalkulasiBarisMeter_` untuk menghitung ulang kolom 9 (`Total Tagihan`) jika sel tersebut berisi nilai statis. Demikian pula perubahan `nama` hanya memperbarui `DATA PELANGGAN` kolom 2, tidak menyinkronkan `INPUT METER` kolom 2 jika kolom itu statis.
- **Penyebab teknis:** Mengasumsikan kolom 2 dan kolom 9 di `INPUT METER` selalu berupa formula aktif Sheets.
- **Dampak terhadap aplikasi:** Jika sheet pernah disunting manual atau diimpor tanpa formula hidup, `Total Tagihan` atau `Nama Pelanggan` di `INPUT METER` dapat menjadi tidak sinkron dengan `DATA PELANGGAN`.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Panggil `pastikanKalkulasiBarisMeter_` setelah memperbarui kolom 8, dan perbarui kolom 2 `INPUT METER` (hanya jika tidak berisi formula) saat `data.nama` berubah.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-C-02`
- **ID temuan:** `AUD-C-02`
- **Nama modul:** Pengajuan & Persetujuan Revisi (`PENGAJUAN_REVISI`)
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 4093–4124, 4181–4185, 4341–4352
- **Nama fungsi:** `submitRevisionRequestApi_`, `approveRevisionRequestApi_`
- **Bukti kode:**
  ```javascript
  var oldMeterKini = dataLama.meterKini !== undefined && dataLama.meterKini !== "" ? Number(dataLama.meterKini) : NaN;
  // ...
  expectedMeterKini: oldDataRev.meterKini !== undefined ? Number(oldDataRev.meterKini) : undefined
  ```
- **Penjelasan masalah:** `submitRevisionRequestApi_` memeriksa keberadaan baris dan status tercatat dari sheet `INPUT METER` (baris 4093–4124), tetapi tidak membaca nilai `meterLalu`/`meterKini` aktual dari sheet untuk menggantikan/memvalidasi `dataLama` kiriman klien. Selain itu, jika `dataLama.meterKini` sengaja dikosongkan (`undefined`), `approveRevisionRequestApi_` meneruskan `expectedMeterKini: undefined` (baris 4343 dan 4350), sehingga melewati perlindungan *optimistic concurrency*.
- **Penyebab teknis:** Ketergantungan pada snapshot `dataLama` dari payload klien tanpa *server-side snapshot capture* dari baris sheet saat pengajuan dibuat.
- **Dampak terhadap aplikasi:** Pengajuan `PENDING` dengan `dataLama` tidak akurat dapat dibuat oleh petugas/pencatat dan memblokir ajuan sah lewat pemeriksaan `DUPLICATE_PENDING` sampai ditolak admin. Jika disetujui tanpa `expectedMeterKini`, potensi menimpa pembacaan meter yang sudah berubah di antara waktu ajuan dan persetujuan.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Ambil snapshot `dataLama` langsung dari baris `INPUT METER` (atau `RIWAYAT PEMBAYARAN` untuk `REVISI_BAYAR`/`BATAL_BAYAR`) di server pada saat `submitRevisionRequestApi_` dan wajibkan `expectedMeterKini` bernilai numerik valid saat `approveRevisionRequestApi_` mengeksekusi `REVISI_METER`/`RESET_METER`.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-C-03`
- **ID temuan:** `AUD-C-03`
- **Nama modul:** Scoping Role `pencatat` pada Cache & Pembacaan Transaksi
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 4534–4556, 4879–4888
- **Nama fungsi:** `ambilTransaksiPerBulan`, `ambilSemuaData`
- **Bukti kode:**
  ```javascript
  var isNonAdmin = isPetugasSession_(session); // baris 4537 & 4880
  var effectiveFilter = isNonAdmin ? "" : periodeFilter;
  var effectiveIncludeAll = !isNonAdmin && includeAllHistory === true;
  ```
- **Penjelasan masalah:** Variabel `isNonAdmin` hanya memanggil `isPetugasSession_(session)`, sehingga bernilai `false` untuk role `pencatat`. Akibatnya, `pencatat` yang mengirim `includeAllHistory: true` atau `periodeFilter` tertentu dapat memicu pembacaan seluruh sheet `RIWAYAT PEMBAYARAN` dan menggunakan kunci cache milik admin (walaupun output transaksi tetap dikosongkan menjadi `[]` oleh `finalizeAllDataForSession_` dan baris 4552).
- **Penyebab teknis:** Pemeriksaan role non-admin tidak menyertakan `isPencatatSession_(session)`.
- **Dampak terhadap aplikasi:** Tidak ada kebocoran data transaksi yang terbukti dari kode, namun membuka potensi beban pembacaan sheet berlebih (dan mengisi cache varian periode arbitrary) oleh akun `pencatat`.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Ganti menjadi `var isNonAdmin = isPetugasSession_(session) || isPencatatSession_(session);` di kedua fungsi agar `pencatat` terkunci pada periode aktif dan tidak memicu pembacaan riwayat penuh.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-C-04`
- **ID temuan:** `AUD-C-04`
- **Nama modul:** Efisiensi Jalur Cepat Endpoint Baca (`doPost`)
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 126, 147, 157, 167, 177, 187, 193, 199
- **Nama fungsi:** `doPost`, `lookupSessionByToken_`, `requireAuth`
- **Bukti kode:** `doPost` menjalankan `preSessionLookup = lookupSessionByToken_(token)` pada baris 126, lalu tiap cabang fast-path (`getVersion`, `getPhoto`, `getAuditLogs`, `getAllData`, `getUsers`, `getArchivedReports`, `getTransactions`) memanggil `requireAuth(token, ...)` yang memanggil `lookupSessionByToken_(token)` untuk kedua kalinya.
- **Penjelasan masalah:** Setiap permintaan baca terautentikasi memeriksa sesi dua kali (`CacheService`/`ScriptProperties`).
- **Penyebab teknis:** `requireAuth` belum menerima objek `preSessionLookup` hasil pemeriksaan awal.
- **Dampak terhadap aplikasi:** Tambahan latensi kecil dan konsumsi kuota baca `PropertiesService` dua kali lipat pada jalur baca yang sering dipanggil (seperti polling `getVersion`).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Tambahkan parameter opsional `preloadedLookup` pada `requireAuth` (atau helper internal `authorizeFromLookup_`) untuk menghindari lookup ganda.
- **Status verifikasi:** `TERBUKTI DARI KODE`

---

### Bagian D — Google Sheets & Integritas Database

#### `AUD-D-01`
- **ID temuan:** `AUD-D-01`
- **Nama modul:** Manajemen Backup Google Drive & Retensi
- **Lokasi file:** `Api.gs`, `Code.gs`
- **Nomor baris:** `Api.gs:3550`, `Code.gs:2793–2805`, `Code.gs:3449–3463`
- **Nama fungsi:** `bersihkanBackupDriveLama_`, `eksekusiTutupPeriode`, `buatBackupHarianOtomatis`
- **Bukti kode:**
  ```javascript
  // Api.gs:3550
  var match = String(file.getName() || "").match(/^BACKUP_AIR_(\d{8})-(\d{6})$/);
  ```
  `Code.gs:2796`: `"BACKUP_TUTUP_PERIODE_" + currentPeriod.replace(/\s+/g, "_") + "_" + rolloverStamp`
  `Code.gs:3453`: `"BACKUP_HARIAN_AMS_" + stamp`
- **Penjelasan masalah:** Regex pembersihan backup otomatis hanya cocok dengan pola `BACKUP_AIR_YYYYMMDD-HHMMSS`. Backup harian (`BACKUP_HARIAN_AMS_*`), backup tutup periode (`BACKUP_TUTUP_PERIODE_*`), serta backup lain tidak pernah dibersihkan otomatis, dan `buatBackupHarianOtomatis` / `eksekusiTutupPeriode` tidak memanggil fungsi retensi.
- **Penyebab teknis:** Fungsi pembersihan awal dibuat sebelum penamaan backup harian & tutup periode ditambahkan.
- **Dampak terhadap aplikasi:** Seiring waktu, file salinan spreadsheet menumpuk tanpa batas di Google Drive dan berisiko memenuhi kuota penyimpanan Drive pemilik.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Perluas kebijakan retensi berbasis prefix & masa simpan terpisah (mis. simpan 14 backup harian terakhir, 12 backup tutup periode terakhir, dan 5 backup manual/operasional terakhir) dengan opsi tidak menghapus backup arsip tahunan penting.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-D-02`
- **ID temuan:** `AUD-D-02`
- **Nama modul:** Proteksi Sheet (`Setup.gs`)
- **Lokasi file:** `Setup.gs`
- **Nomor baris:** 628–632, 688–692
- **Nama fungsi:** Setup sheet `USERS` dan `AUDIT_LOG`
- **Bukti kode:**
  ```javascript
  if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
    sheet.protect().setWarningOnly(true);
  }
  ```
- **Penjelasan masalah:** Proteksi `setWarningOnly(true)` hanya dipasang pada `USERS` dan `AUDIT_LOG`, sementara sheet keuangan/master (`DATA PELANGGAN`, `INPUT METER`, `RIWAYAT PEMBAYARAN`, `PEMBAYARAN`, `SETTING`, `PENGAJUAN_REVISI`, dan sheet `ARSIP *`) tidak memiliki proteksi peringatan.
- **Penyebab teknis:** Proteksi ketat berbasis editor dibatasi agar tidak memutus skrip atau akun pemilik tunggal, sehingga hanya 2 sheet sensitif yang diberi peringatan.
- **Dampak terhadap aplikasi:** Suntingan manual tidak sengaja pada spreadsheet (terutama kolom nominal, ID, atau formula) tidak menampilkan peringatan dan dapat merusak konsistensi laporan (`onEdit` di `Api.gs:5122–5133` hanya menghapus cache dan menaikkan `dataVersion`, tidak memvalidasi isi).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Tambahkan minimal `setWarningOnly(true)` pada seluruh sheet inti & arsip, dan pertimbangkan proteksi editor terbatas untuk tim yang memiliki akun Google terpisah.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-D-03`
- **ID temuan:** `AUD-D-03`
- **Nama modul:** Kebersihan `ScriptProperties` Saat Reset Data termasuk Arsip
- **Lokasi file:** `Code.gs`
- **Nomor baris:** 3406–3437
- **Nama fungsi:** `resetSemuaDataOperasional_`
- **Bukti kode:** Ketika `includeArchives === true`, loop menghapus sheet `ARSIP METER *`, `ARSIP PELANGGAN *`, dan `ARSIP TRANSAKSI *`, namun tidak menghapus kunci `AIR_ARCHIVE_OK_*` dari `ScriptProperties`.
- **Penjelasan masalah:** Kunci penanda arsip lama tetap tertinggal di `ScriptProperties` meskipun sheet arsip fisiknya sudah dihapus.
- **Penyebab teknis:** Tidak ada pembersihan property `AIR_ARCHIVE_OK_*` dalam prosedur reset arsip.
- **Dampak terhadap aplikasi:** Dampak rendah karena fungsi `arsipkanPeriode` tetap mengecek keberadaan sheet fisik sebelum melewati arsip, tetapi menyisakan sampah state yang memakan kuota `ScriptProperties` (500 KB).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Hapus kunci berawalan `AIR_ARCHIVE_OK_` dari `ScriptProperties` ketika `includeArchives === true`.
- **Status verifikasi:** `TERBUKTI DARI KODE`

---

### Bagian E — Seluruh Modul Bisnis

#### `AUD-E-01`
- **ID temuan:** `AUD-E-01`
- **Nama modul:** Ekspor Excel vs PDF (Sanitasi Nama File)
- **Lokasi file:** `src/utils/sheetGenerator.ts`, `src/utils/pdfGenerator.ts`
- **Nomor baris:** `src/utils/sheetGenerator.ts:242,413,537` vs `src/utils/pdfGenerator.ts:282–292`
- **Nama fungsi:** `downloadGoogleSheetsTemplate`, `exportLaporanPeriodToExcel`, `exportAllPeriodsToExcel`
- **Bukti kode:**
  - `sheetGenerator.ts:413`: ``Laporan_Air_${displayPeriode.replace(/\s+/g, '_')}.xlsx``
  - `sheetGenerator.ts:537`: ``Laporan_Lengkap_Semua_Bulan_${namaUsaha.replace(/\s+/g, '_')}.xlsx``
  - `pdfGenerator.ts:282–291` menghapus karakter ilegal `[\\/:*?"<>|]`.
- **Penjelasan masalah:** Nama file ekspor Excel hanya mengganti spasi menjadi `_`, belum membersihkan karakter terlarang sistem file seperti `/`, `\`, `:`, `*`, `?`, `"`, `<`, `>`, `|` dari `namaUsaha` atau `displayPeriode`.
- **Penyebab teknis:** Helper sanitasi nama file hanya diterapkan di `pdfGenerator.ts`.
- **Dampak terhadap aplikasi:** Bila `namaUsaha` mengandung `/` atau `:`, perilaku nama file unduhan dapat berubah tergantung browser/OS (meski sebagian browser modern men-sanitasi otomatis).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Ekstrak helper `sanitizeFileNameSegment` ke `src/utils/formatters.ts` dan pakai di `pdfGenerator.ts` maupun `sheetGenerator.ts`.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-E-02`
- **ID temuan:** `AUD-E-02`
- **Nama modul:** Pemulihan / Reset Data Lokal & Server (`handleResetDefault`)
- **Lokasi file:** `src/App.tsx`
- **Nomor baris:** 6633–6645
- **Nama fungsi:** `handleResetDefault`
- **Bukti kode:**
  ```typescript
  // Unduh cadangan JSON SEBELUM permintaan reset menghapus data di server & perangkat
  backupFileName = triggerJsonBackupDownload(formatResetBackupFilename(), false, true);
  try {
    const { ok, status, data: resData } = await fetchJsonWithTimeout<any>(...
  ```
- **Penjelasan masalah:** Pada mode online (terhubung ke Google Sheets), file cadangan JSON selalu diunduh otomatis ke perangkat **sebelum** server memverifikasi password Admin.
- **Penyebab teknis:** Safeguard agar pengguna pasti memiliki backup lokal sebelum perintah hapus dikirim ke server.
- **Dampak terhadap aplikasi:** Setiap percobaan reset yang gagal karena salah password tetap mengunduh salinan penuh data lokal ke folder Downloads perangkat (menumpuk file sensitif dan sedikit membingungkan pengguna).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Pertahankan backup otomatis, atau beri konfirmasi/pengingat atau pindahkan pengunduhan ke dua tahap (verifikasi password/dry-run dulu, baru unduh backup & eksekusi reset dengan token konfirmasi singkat).
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-E-03`
- **ID temuan:** `AUD-E-03`
- **Nama modul:** Formula Injection & Kalkulasi Laporan/Ekspor (Kontrol Positif)
- **Lokasi file:** `src/utils/sheetGenerator.ts`, `src/utils/pdfGenerator.ts`
- **Nomor baris:** `src/utils/sheetGenerator.ts:6–15,75–77`, `src/utils/pdfGenerator.ts:26–33`
- **Nama fungsi:** `sanitizeExcelCell`, `sanitizeExcelRows`, `exportLaporanToPDF`
- **Bukti kode:** Seluruh nilai string Excel melewati `sanitizeSpreadsheetFormulaValue`. Transaksi dibatalkan (`isCancelled`) dan log revisi (`isRevisionLogMethod`) disaring keluar dari total kas masuk di PDF maupun Excel.
- **Penjelasan masalah:** Tidak ditemukan masalah formula injection atau penghitungan ganda transaksi batal/log revisi pada jalur ekspor yang diperiksa.
- **Penyebab teknis:** N/A (kontrol sudah diterapkan).
- **Dampak terhadap aplikasi:** Menjaga akurasi laporan kas serta keamanan pembukaan file `.xlsx` di Excel/Sheets.
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Lanjutkan pengujian regresi pada `coreLogic.test.ts` saat menambah kolom atau sheet baru.
- **Status verifikasi:** `TIDAK DITEMUKAN MASALAH PADA BAGIAN YANG DIPERIKSA`

---

### Bagian F — Offline & Sinkronisasi

#### `AUD-F-01`
- **ID temuan:** `AUD-F-01`
- **Nama modul:** Precache Offline untuk View Chunk Dinamis
- **Lokasi file:** `public/sw.js` (hasil build: `dist/sw.js`)
- **Nomor baris:** `public/sw.js:15–18,139–155`
- **Nama fungsi:** `install` & `fetch` handler Service Worker
- **Bukti kode:** Output inspeksi `dist/sw.js`:
  ```javascript
  CORE_SHELL_ASSETS = ["/assets/index-B8ghG4RS.css","/assets/index-pJ4BsOP6.js","/assets/rolldown-runtime-C_36Fl_j.js","/assets/vendor-icons-DnXuNEHW.js","/assets/vendor-react-DTnkcItd.js","/assets/vite-preload-BIL1PvWf.js"]
  ```
- **Penjelasan masalah:** Chunk halaman hasil lazy-load (`DashboardView`, `InputMeterView`, `PembayaranView`, `DataPelangganView`, `LaporanView`, dll.) tidak masuk dalam `CORE_SHELL_ASSETS` saat instalasi Service Worker; chunk tersebut baru masuk cache saat pernah dibuka sekali ketika online (baris 145–155).
- **Penyebab teknis:** Strategi *lazy code-splitting* untuk menekan ukuran precache awal.
- **Dampak terhadap aplikasi:** Setelah instalasi awal atau setelah update versi aplikasi, jika petugas langsung kehilangan sinyal **sebelum** sempat membuka tab `InputMeterView` atau `PembayaranView`, halaman tersebut gagal dimuat dan menampilkan layar `ErrorBoundary` (*Halaman Gagal Dimuat*).
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Precache minimal chunk operasional lapangan inti (`DashboardView`, `InputMeterView`, `PembayaranView`, `DataPelangganView`) secara *optional/background* pada `sw.js` (tanpa menggagalkan install bila jaringan lambat), sementara chunk berat seperti `vendor-excel`, `vendor-pdf`, `Api.gs`, `Code.gs` tetap *on-demand*.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-F-02`
- **ID temuan:** `AUD-F-02`
- **Nama modul:** Kontrol Offline Queue, Kepemilikan, Retry, & Foto (Kontrol Positif)
- **Lokasi file:** `src/utils/offlineSync.ts`, `src/utils/offlinePhotoStore.ts`
- **Nomor baris:** `offlineSync.ts:63–69,855–1070`
- **Nama fungsi:** `flushOfflineActions`, `flushQueue`
- **Bukti kode:** `MAX_QUEUE_SIZE = 200`, `MAX_DEAD_LETTERS = 500`, backoff bertahap `[15s, 60s, 300s, 900s, 1800s]`, Web Locks (`air-offline-flush`) mencegah flush ganda lintas tab, *fail-closed* bila konteks username kosong, pemisahan antrean per username, rotasi item *retryable* setelah 3 percobaan agar tidak memblokir antrean di belakangnya, dan retensi foto lokal bila server mengirim `photoWarning`.
- **Penjelasan masalah:** Tidak ditemukan masalah logika kehilangan data diam-diam pada mekanisme antrean, backoff, dan kepemilikan yang diperiksa.
- **Penyebab teknis:** N/A (kontrol sudah diterapkan).
- **Dampak terhadap aplikasi:** Antrean offline tetap aman saat pergantian akun, logout, error HTTP 408/429/5xx, atau unggahan foto Drive gagal sementara.
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Uji skenario dua tab bersamaan & batas kuota penyimpanan perangkat pada Android nyata (terutama browser tanpa Web Locks seperti Chrome 69 / Android 9).
- **Status verifikasi:** `PERLU PENGUJIAN RUNTIME`

---

### Bagian G — PWA & Kompatibilitas Android

#### `AUD-G-01`
- **ID temuan:** `AUD-G-01`
- **Nama modul:** Kompatibilitas CSS Tailwind v4 pada Android 9 / Chrome 69
- **Lokasi file:** `src/index.css`, `vite.config.ts`, `dist/assets/index-B8ghG4RS.css`
- **Nomor baris:** `src/index.css:1,197–222`, `vite.config.ts:214`
- **Nama fungsi:** Build CSS Tailwind v4 (`@tailwindcss/vite`)
- **Bukti kode:**
  - `vite.config.ts:214`: `target: ['es2018', 'chrome69']`
  - Hasil inspeksi `dist/assets/index-B8ghG4RS.css` (113,60 kB):
    - `@layer`: **5** kemunculan (butuh Chrome 99+)
    - `color-mix(`: **328** kemunculan (butuh Chrome 111+)
    - `@property`: **69** kemunculan (butuh Chrome 85+)
    - `:has(`: **6** kemunculan (butuh Chrome 105+)
    - `oklch(`: **0** kemunculan
- **Penjelasan masalah:** JavaScript ditargetkan agar berjalan di Chrome 69 (Android 9 WebView lama) lengkap dengan polyfill `public/init.js`, tetapi CSS produksi dari Tailwind v4 menggunakan sintaks modern (`@layer`, `color-mix()`, `@property`, `:has()`) yang tidak didukung Chrome 69–110.
- **Penyebab teknis:** `vite.config.ts` mengatur target JS (`es2018`, `chrome69`), sementara `@tailwindcss/vite` v4 secara desain memancarkan fitur CSS modern untuk browser generasi baru.
- **Dampak terhadap aplikasi:** Pada Android 9 dengan WebView bawaan lama (Chrome 69–98) yang belum pernah di-update dari Play Store, tampilan CSS (warna dengan opacity, spasi/border berbasis `@layer`, dan cetak berbasis `:has()`) dapat rusak parah atau tidak terbaca meskipun JS berjalan.
- **Tingkat risiko:** `TINGGI`
- **Rekomendasi perbaikan:** Tentukan batas dukungan minimum secara realistis dan konsisten: (a) bila tetap wajib mendukung Android 9 tanpa update Chrome, pertimbangkan migrasi styling ke Tailwind v3 / fallback LightningCSS/PostCSS yang menghindari `@layer`/`color-mix()`/`@property` dan hapus `:has()` di `src/index.css:197` dengan class helper JS; atau (b) tetapkan syarat minimum Chrome/WebView 111+ pada panduan instalasi dan deteksi peringatan versi WebView lama di aplikasi.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-G-02`
- **ID temuan:** `AUD-G-02`
- **Nama modul:** Service Worker Update & Fallback `offline.html`
- **Lokasi file:** `public/sw.js`, `public/offline.html`, `src/hooks/usePwaInstall.ts`
- **Nomor baris:** `public/sw.js:1–157`, `src/hooks/usePwaInstall.ts:67–84`
- **Nama fungsi:** Caching SW & lifecycle PWA install
- **Bukti kode:** SW memakai prefix `air-` versi `v7`, mengecualikan domain `script.google.com` & `script.googleusercontent.com`, memakai timeout navigasi 8 detik dengan fallback `cache.match('/')` → `/offline.html`, dan membatasi cache Google Fonts hingga 30 entri. `usePwaInstall.ts` membersihkan seluruh event listener dan menyediakan fallback legacy media query listener.
- **Penjelasan masalah:** Tidak ditemukan masalah arsitektur PWA pada kode yang diperiksa; namun perilaku `beforeinstallprompt`, mode *standalone*, *cold start*, dan pembaruan SW tetap wajib diuji langsung pada perangkat Android.
- **Penyebab teknis:** N/A.
- **Dampak terhadap aplikasi:** Mencegah SW meng-cache respons API GAS atau menahan versi aplikasi lama secara permanen.
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Lakukan uji instalasi dan pembaruan versi PWA langsung pada perangkat Android 14 (Chrome terbaru) dan Android 9 (untuk mengonfirmasi `AUD-G-01`).
- **Status verifikasi:** `PERLU PENGUJIAN RUNTIME`

---

### Bagian H — Frontend React & TypeScript

#### `AUD-H-01`
- **ID temuan:** `AUD-H-01`
- **Nama modul:** Kebersihan Event Listener, Tipe Data, & XSS Sinks
- **Lokasi file:** `src/`
- **Nomor baris:** Hasil grep menyeluruh di `src/` (non-test)
- **Nama fungsi:** Seluruh komponen, hooks, dan utils frontend
- **Bukti kode:**
  - Grep `dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write|eval\(|new Function|window\.open|window\.alert|\balert\(|\bconfirm\(|console\.log\(` di `src/` menghasilkan **0 temuan** di kode aplikasi (hanya muncul di `coreLogic.test.ts` pada string tes `javascript:alert(1)`).
  - Seluruh `addEventListener` di komponen/hooks/utils memiliki pasangan `removeEventListener` di cleanup `useEffect`/`finally` (kecuali listener global satu kali di root `src/main.tsx`).
  - `src/components/ErrorBoundary.tsx` menangani *chunk load error* offline dengan pesan ramah & tombol muat ulang.
  - Ditemukan ~30 pemakaian `: any` / `<any>` pada respons `fetchJsonWithTimeout<any>` dan `catch (err: any)` di `src/App.tsx`, `SyncModal.tsx`, dan `offlineSync.ts`.
- **Penjelasan masalah:** Tidak ditemukan sink injeksi DOM/XSS atau kebocoran event listener utama. Namun penggunaan `any` pada beberapa respons API mengurangi ketajaman validasi tipe statis TypeScript.
- **Penyebab teknis:** Respons JSON dari Apps Script diperlakukan longgar sebagai `any` pada sebagian handler lama.
- **Dampak terhadap aplikasi:** Risiko regresi minor bila struktur respons backend berubah (terutama di jalur non-kritis).
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Ganti `catch (err: any)` dan `<any>` secara bertahap dengan `unknown` + *type guard* / antarmuka respons API terpusat.
- **Status verifikasi:** `TERBUKTI DARI KODE`

---

### Bagian I — Performa & Stabilitas

#### `AUD-I-01`
- **ID temuan:** `AUD-I-01`
- **Nama modul:** Batas Ukuran Cache `ambilSemuaData` (95 KB)
- **Lokasi file:** `Api.gs`
- **Nomor baris:** 5014–5019
- **Nama fungsi:** `ambilSemuaData`
- **Bukti kode:**
  ```javascript
  var serialized = JSON.stringify(payloadResult);
  if (serialized.length < 95000) {
    CacheService.getScriptCache().put(cacheKey, serialized, ALL_DATA_CACHE_TTL);
  }
  ```
- **Penjelasan masalah:** Google Apps Script `CacheService` memiliki batas keras 100 KB per kunci, sehingga `ambilSemuaData` otomatis berhenti menyimpan cache saat ukuran JSON melebihi ~95 KB.
- **Penyebab teknis:** Batas platform `CacheService` dan penyimpanan seluruh payload dalam satu kunci tunggal.
- **Dampak terhadap aplikasi:** Saat jumlah pelanggan/riwayat transaksi bertambah (sekitar beberapa ratus baris), setiap login/pull akan memindai seluruh Google Sheets tanpa cache, meningkatkan latensi dashboard dan waktu tunggu pengguna.
- **Tingkat risiko:** `SEDANG`
- **Rekomendasi perbaikan:** Pisahkan cache per segmen (`customers`, `meters`, `transactions` bulan aktif, `settings`), terapkan chunking multi-kunci (<90 KB per chunk) dengan indeks versi, atau kompresi ringan jika payload membesar.
- **Status verifikasi:** `TERBUKTI DARI KODE`

#### `AUD-I-02`
- **ID temuan:** `AUD-I-02`
- **Nama modul:** Ukuran Bundle Build Produksi
- **Lokasi file:** `dist/assets/`
- **Nomor baris:** Output `vite build`
- **Nama fungsi:** Code splitting Rolldown/Vite
- **Bukti kode:** Total `dist/`: **3,5 MB** (`dist/assets/`: **3,4 MB**). Chunk terbesar:
  - `vendor-excel-DCjFH7Xz.js`: 927,54 kB (255,90 kB gzip) — *lazy*
  - `vendor-pdf-CRRVqzqe.js`: 429,78 kB (138,62 kB gzip) — *lazy*
  - `vendor-react-DTnkcItd.js`: 404,37 kB (122,80 kB gzip) — *core*
  - `index-pJ4BsOP6.js`: 236,22 kB (59,49 kB gzip) — *core*
  - `Api-BmMOmG2I.js`: 201,57 kB (41,84 kB gzip) — *lazy*
  - `html2canvas-BqR1klKu.js`: 199,23 kB (46,52 kB gzip) — *lazy*
  - `index.es-co1dKVMe.js`: 151,38 kB (48,82 kB gzip) — *lazy*
  - `Code-BVWSR9T6.js`: 143,16 kB (30,57 kB gzip) — *lazy*
  - `index-B8ghG4RS.css`: 113,60 kB (16,59 kB gzip) — *core*
- **Penjelasan masalah:** Bundle inti yang dimuat saat awal relatif efisien (~750 kB uncompressed / ~199 kB gzip untuk `vendor-react` + `index` + `index.css`), tetapi `vendor-excel` memicu peringatan Vite (>500 kB) dan file mentah `.gs` (~391 kB total gabungan) ikut dibundel sebagai chunk dinamis untuk `AppsScriptHubView`/`SyncModal`.
- **Penyebab teknis:** Kebutuhan ekspor `.xlsx` di browser (`exceljs`) dan fitur salin/deploy skrip GAS dari dalam aplikasi.
- **Dampak terhadap aplikasi:** Beban unduhan awal tidak terganggu karena chunk besar sudah *lazy-loaded*, namun pengguna yang membuka fitur ekspor Excel atau Hub Skrip di jaringan seluler lambat akan menunggu unduhan cukup besar.
- **Tingkat risiko:** `RENDAH`
- **Rekomendasi perbaikan:** Pertahankan *lazy import* dan verifikasi bahwa `vendor-excel`/`vendor-pdf`/`html2canvas` tidak pernah terimpor secara statis dari jalur awal.
- **Status verifikasi:** `TERBUKTI DARI KODE`

---

### Bagian J — Pengujian & Cakupan Verifikasi

#### `AUD-J-01`
- **ID temuan:** `AUD-J-01`
- **Nama modul:** Cakupan Uji Runtime, Integrasi GAS, & Perangkat Android
- **Lokasi file:** `src/utils/__tests__/coreLogic.test.ts` (148 tes)
- **Nomor baris:** N/A
- **Nama fungsi:** Suite Vitest & verifikasi runtime
- **Bukti kode:**
  - Terbukti lulus di lingkungan audit: `tsc --noEmit`, `vitest run` (148/148), `vite build`, `vm.Script` pada 4 file `.gs`, dan `bun audit`.
  - Tidak dapat dijalankan di lingkungan audit ini: eksekusi nyata pada Google Apps Script + Google Sheets, uji beban `LockService` multi-pengguna serentak, uji header HTTP produksi (`public/_headers` di Cloudflare/hosting), uji E2E browser untuk setiap role (`admin`, `petugas`, `pencatat`), serta uji perangkat fisik **Android 9** dan **Android 14**.
- **Penjelasan masalah:** Suite unit test saat ini kuat untuk logika murni frontend (148 tes), tetapi pengujian integrasi ujung-ke-ujung terhadap deployment Apps Script nyata dan perangkat Android fisik belum tercatat terverifikasi.
- **Penyebab teknis:** Keterbatasan lingkungan audit lokal (tanpa kredensial spreadsheet produksi, hosting publik, dan perangkat fisik).
- **Dampak terhadap aplikasi:** Risiko regresi perilaku nyata (timeout GAS, izin Drive, WebView Android 9, transisi sinyal seluler tidak stabil, kuota `localStorage`/IndexedDB perangkat nyata) tetap belum tertutup sepenuhnya oleh unit test.
- **Tingkat risiko:** `INFORMASI`
- **Rekomendasi perbaikan:** Susun daftar uji staging end-to-end dengan spreadsheet uji terpisah mencakup: login/logout/expired 3 role, input meter + foto offline lalu sinkronisasi ulang, pembayaran paralel & cicilan, tutup periode + verifikasi backup Drive, serta uji instalasi/update PWA di Android 9 & 14.
- **Status verifikasi:** `BELUM DAPAT DIVERIFIKASI`

---

### Bagian K — Ringkasan Keamanan & Perlindungan Data

Semua aspek yang diperiksa pada Bagian K merujuk langsung ke temuan bukti kode di atas:
- **Kebocoran dokumen internal & rahasia:** Tidak ada API key/secret hardcoded yang ditemukan di `src/`, namun dokumen audit internal (`public/assets/aistudio/Laporan-Audit_fdd43548.md`) ikut tersalin ke `dist/` (`AUD-A-01`). Password dihapus pada salinan backup Drive (`bersihkanSheetUsersPadaBackup_`, `AUD-B-05`).
- **Penyimpanan password & sesi:** Hash backend kustom 3.000 putaran (`AUD-B-01`), race condition & fallback senyap `ScriptProperties` (`AUD-B-03`), verifier offline tersimpan di perangkat (`AUD-B-04`).
- **Manipulasi request & pemalsuan snapshot:** `submitRevisionRequestApi_` masih mempercayai `dataLama` dari klien (`AUD-C-02`). Role `pencatat` belum dihitung sebagai `isNonAdmin` di jalur cache `ambilSemuaData`/`ambilTransaksiPerBulan` (`AUD-C-03`).
- **Ketersediaan & lockout:** Rate limiter global login non-atomik dan ikut terpanggil dari endpoint verifikasi ulang password (`AUD-B-02`).
- **Integritas & perlindungan Google Sheets:** Risiko ketidaksinkronan nilai statis di `INPUT METER` saat `updateCustomerApi` (`AUD-C-01`), proteksi sheet baru `setWarningOnly(true)` pada 2 sheet (`AUD-D-02`), dan penumpukan backup harian/tutup periode Drive (`AUD-D-01`).

---

## Prioritas Tindak Lanjut yang Disarankan

1. **Prioritas 1 (Segera sebelum rilis publik):**
   - Pindahkan `public/assets/aistudio/Laporan-Audit_fdd43548.md` keluar dari `public/` agar tidak ter-deploy (`AUD-A-01`).
   - Putuskan dukungan minimum Android 9 / Chrome 69 terhadap output CSS Tailwind v4 (`AUD-G-01`).
2. **Prioritas 2 (Penguatan Keamanan & Integritas):**
   - Ambil snapshot `dataLama` dari sheet di server pada `submitRevisionRequestApi_` & wajibkan `expectedMeterKini` saat approval (`AUD-C-02`).
   - Pisahkan global login lockout dari kegagalan verifikasi ulang password endpoint terautentikasi (`AUD-B-02`).
   - Lindungi penulisan indeks sesi di `createSessionToken` dan jangan kembalikan token bila persistensi gagal (`AUD-B-03`).
   - Sertakan `isPencatatSession_(session)` pada `isNonAdmin` di `ambilSemuaData` dan `ambilTransaksiPerBulan` (`AUD-C-03`).
   - Panggil `pastikanKalkulasiBarisMeter_` dan sinkronkan nama di `updateCustomerApi` (`AUD-C-01`).
   - Perluas `bersihkanBackupDriveLama_` untuk `BACKUP_HARIAN_AMS_*` & `BACKUP_TUTUP_PERIODE_*` (`AUD-D-01`).
3. **Prioritas 3 (Stabilitas, Offline, & Pemeliharaan):**
   - Precache chunk operasional lapangan inti di `sw.js` (`AUD-F-01`).
   - Rencanakan pemecahan cache `ambilSemuaData` bila mendekati 95 KB (`AUD-I-01`).
   - Evaluasi peningkatan skema hash backend ke PBKDF2 standar yang terbenchmark di GAS (`AUD-B-01`).
   - Bersihkan duplikasi lookup sesi (`AUD-C-04`), tambahkan proteksi `setWarningOnly` di seluruh sheet inti (`AUD-D-02`), seragamkan sanitasi nama file ekspor (`AUD-E-01`), dan bersihkan `AIR_ARCHIVE_OK_*` saat reset termasuk arsip (`AUD-D-03`).
   - Jalankan pengujian staging & perangkat Android fisik sesuai daftar pada `AUD-J-01`.
