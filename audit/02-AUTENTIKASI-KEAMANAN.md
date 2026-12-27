# 02 — AUDIT AUTENTIKASI DAN KEAMANAN (TAHAP 2)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **File yang Diperiksa:**
  - `src/utils/auth.ts` (239 baris — penuh)
  - `src/components/LoginView.tsx` (520 baris — penuh)
  - `src/App.tsx` (bagian autentikasi, TTL sesi, login, logout, `auth-expired`, ganti password, dan event `storage` multi-tab: baris `59–60`, `70–255`, `1830–1895`, `2400–2470`, `2775–2920`, `3140–3185`, `3325–3365`, `3445–3565`)
  - `Api.gs` (bagian `doPost`, dispatcher action, RBAC, `ensureUsersSheet`, cache role/aktivitas, hashing password, rate-limiting, `loginUserApi`, sesi, `requireAuth`, `ambilDaftarUsers`, `tambahUserBaru`, `updateUserApi`, `deleteUserApi`, `forceLogoutUserApi_`, `resetAllDataApi_`, `changeOwnPasswordApi_`, `resetPasswordAdminDarurat`, `normalizeRoleGas_`: baris `70–520`, `725–2270`, `3458–3476`, `4656–4720`)

Ditemukan **11 temuan**: `0 KRITIS`, `1 TINGGI`, `5 SEDANG`, `4 RENDAH`, `1 INFORMASI`.

*(Catatan: Tahap 14 — Audit Keamanan Lanjutan akan melengkapi file ini untuk CSP, sanitasi ekspor/XSS, manipulasi nominal, kebocoran data lintas role di endpoint baca, serta perlindungan backup.)*

---

## 1. Ringkasan Mekanisme Autentikasi & Sesi

| Aspek | Implementasi Aktual | Status Verifikasi |
|---|---|---|
| Login Online | `LoginView.tsx:145–177` → `POST { action: 'login', username, password }` → `Api.gs:88–113, 1156–1223` | TERBUKTI DARI KODE |
| Login Offline | Fallback ke cache hash `localStorage['air_system_users_v1']` dengan batas grace 7 hari sejak `lastOnlineLoginAt` (`LoginView.tsx:57–77, 178–188`) | TERBUKTI DARI KODE |
| Logout | Frontend memanggil `POST { action: 'logout', token }` (fire-and-forget) lalu menghapus `localStorage` sesi, `users`, cache data, & cache foto (`src/App.tsx:2794–2858`); Backend mencabut token & set `LAST_ACTIVE = "Offline"` (`Api.gs:224–235`) | TERBUKTI DARI KODE |
| Hashing Password Backend | Iterated HMAC-SHA256 3.000 putaran dengan salt 16-byte, prefix `pbkdf2_sha256$` (`Api.gs:848–902`); verifikasi juga menerima format legacy `sha256:` (`Api.gs:950–952`) | TERBUKTI DARI KODE *(lihat `T2-02`)* |
| Hashing Password Lokal | Web Crypto PBKDF2-HMAC-SHA256 `100.000` iterasi dengan salt 16-byte, prefix `pbkdf2_v1$` (`src/utils/auth.ts:20–23, 64–93`) | TERBUKTI DARI KODE |
| Token Sesi | UUID v4 dari `Utilities.getUuid()`, disimpan sebagai hash (`AIR_SES_<hash>`) di `CacheService` & `ScriptProperties` (`Api.gs:850, 1233–1235, 1340–1343`) | TERBUKTI DARI KODE |
| TTL Sesi Server & Klien | 24 jam (`SESSION_TTL_SECONDS = 86400`, `Api.gs:22`; `PERSISTED_SESSION_TTL_MS = 86_400_000`, `src/App.tsx:72`); `expiresAt` dipertahankan saat PWA dibuka ulang (`src/App.tsx:177–245, 3329–3354`) | TERBUKTI DARI KODE *(cold-start PWA nyata: PERLU PENGUJIAN RUNTIME)* |
| Batas Sesi per Pengguna | Maksimal 5 sesi aktif (`MAX_SESSIONS_PER_USER = 5`, `Api.gs:1226, 1393–1405`), sesi terlama dicabut FIFO | TERBUKTI DARI KODE *(race login paralel: lihat `T2-03`)* |
| Rate Limiting | Per-user (`5` gagal → lockout bertingkat `30s -> 120s -> 600s`, `Api.gs:25–27, 1067–1091`) + global (`30`/60 detik, `Api.gs:999–1045`) + endpoint sensitif `AIR_RESET_FAIL_` (`Api.gs:2014`) & `AIR_CHGPW_FAIL_` (`Api.gs:2148`) | TERBUKTI DARI KODE *(lihat `T2-03`, `T2-09`)* |
| Re-validasi Role di Backend | `requireAuth()` mengecek `getCurrentUserAuthState_()` (cache 45 detik, `Api.gs:772, 1564–1589`) terhadap sheet `USERS` | TERBUKTI DARI KODE |
| Anti Username Enumeration | Saat username tidak ditemukan, `loginUserApi` tetap menjalankan komputasi hash dummy (`Api.gs:1218–1221`) | TERBUKTI DARI KODE |
| Pemulihan Akun Admin | Hanya via fungsi editor Apps Script `resetPasswordAdminDarurat` (`Api.gs:4656–4702`), tidak terekspos di `doGet`/`doPost` | TERBUKTI DARI KODE |

---

## 2. Matriks Hak Akses (RBAC) Endpoint `doPost` di `Api.gs`

| Action | Baris | Guard Backend | `admin` | `petugas` | `pencatat` |
|---|---|---|---|---|---|
| `login` | `88` | Publik + Rate Limit | Ya | Ya | Ya |
| `logout` | `116, 224` | Token (UUID valid dicabut) | Ya | Ya | Ya |
| `getVersion` | `146` | `requireAuth(token, null, true)` | Ya | Ya | Ya |
| `getPhoto` | `156` | `requireAuth(token, null, true)` + cek pemilik/admin di fungsi | Ya | Sesuai cek | Sesuai cek |
| `getAuditLogs` | `166` | `requireAuth(token, "admin", true)` | Ya | Ditolak | Ditolak |
| `getAllData` | `176` | `requireAuth(token, null, true)` + filter per role (`Api.gs:4348–4349`) | Penuh | Terfilter | Terfilter |
| `getUsers` | `186` | `requireAuth(token, "admin", true)` | Ya | Ditolak | Ditolak |
| `getArchivedReports` | `192` | `requireAuth(token, "admin", true)` | Ya | Ditolak | Ditolak |
| `getTransactions` | `198` | `requireAuth(token, null, true)` + blok `pencatat` (`Api.gs:4069`) | Ya | Ya | Ditolak |
| `changeOwnPassword` | `236` | `requireAuth(token)` + verifikasi password lama | Ya | Ya | Ya |
| `addUser`, `updateUser`, `deleteUser`, `forceLogoutUser` | `240–255` | `requireAuth(token, "admin")` | Ya | Ditolak | Ditolak |
| `addCustomer`, `deleteCustomer`, `updateCustomer` | `256–267` | `requireAuth(token, "admin")` | Ya | Ditolak | Ditolak |
| `saveMeter` | `268` | `requireAuth(token)` + cek periode server | Ya | Ya | Ya |
| `processPayment` | `288–300` | `requireAuth(token)` + blok eksplisit `pencatat` | Ya | Ya | **Ditolak** |
| `revisePayment`, `reviseMeter`, `resetMeter`, `cancelPayment`, `reconcileCash` | `315–369` | `requireAuth(token, "admin")` | Ya | Ditolak | Ditolak |
| `updateSettings`, `rolloverPeriod`, `syncAllData`/`syncDatabase`, `resetAllData` | `370–437` | `requireAuth(token, "admin")` (+ verifikasi ulang password di `resetAllData`) | Ya | Ditolak | Ditolak |
| `submitRevisionRequest` | `438` | `requireAuth(token)` + validasi tipe per role (`Api.gs:3601–3657`) | Ya | Terbatas | Terbatas |
| `approveRevisionRequest`, `rejectRevisionRequest` | `442–449` | `requireAuth(token, "admin")` | Ya | Ditolak | Ditolak |

*(Detail isi `ambilSemuaData`, `ambilTransaksiPerBulan`, `ambilFotoMeterApi_`, dan `submitRevisionRequestApi_` akan diaudit penuh di Tahap 3.)*

---

## 3. Daftar Temuan Tahap 2

### T2-01 — Normalisasi Role *Fail-Open* ke `petugas` (Bukan Least-Privilege `pencatat`)
1. **ID Temuan:** `T2-01`
2. **Nama Modul:** Autentikasi & RBAC
3. **Lokasi File:** `Api.gs`, `src/utils/auth.ts`
4. **Nomor Baris:** `Api.gs:3458–3463`, `src/utils/auth.ts:146–151`
5. **Nama Fungsi:** `normalizeRoleGas_`, `normalizeUserRole`
6. **Bukti Kode:**
   ```js
   // Api.gs:3458-3463
   function normalizeRoleGas_(roleRaw) {
     var r = String(roleRaw || "").trim().toLowerCase();
     if (r === "admin") return "admin";
     if (r === "pencatat") return "pencatat";
     return "petugas";
   }
   ```
   ```ts
   // src/utils/auth.ts:146-151
   export function normalizeUserRole(role: unknown): UserRole {
     const normalized = String(role || '').trim().toLowerCase();
     if (normalized === 'admin') return 'admin';
     if (normalized === 'pencatat') return 'pencatat';
     return 'petugas';
   }
   ```
7. **Penjelasan Masalah:** Nilai role yang kosong, salah ketik (mis. `"pencatatt"` di sheet `USERS`), atau tidak dikenal otomatis dikonversi menjadi `"petugas"`.
8. **Penyebab Teknis:** Default branch mengembalikan role operasional menengah (`petugas`) alih-alih role paling terbatas (`pencatat`) atau menolak login/request.
9. **Dampak:** Risiko **eskalasi hak akses tidak disengaja** — akun yang dimaksudkan sebagai `pencatat` (atau kolom role kosong/typo) justru memperoleh akses **`processPayment`**, `getTransactions`, dan pengajuan revisi level `petugas`.
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Ubah default ke *least-privilege* (`pencatat`) atau tolak autentikasi di `loginUserApi` & `requireAuth` bila nilai kolom role tidak termasuk `["admin", "petugas", "pencatat"]`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-02 — Label `pbkdf2_sha256$` pada Backend Tidak Sesuai Algoritma (Iterated HMAC-SHA256) & Dukungan Legacy `sha256:`
1. **ID Temuan:** `T2-02`
2. **Nama Modul:** Kriptografi & Hashing Password Backend
3. **Lokasi File:** `Api.gs`, `README.md`
4. **Nomor Baris:** `Api.gs:848–849, 888–898, 950–952`; `README.md:5, 15, 122, 135`
5. **Nama Fungsi:** `hashPasswordSaltedGas_`, `verifyPasswordGas`
6. **Bukti Kode:**
   ```js
   // Api.gs:888-898
   var PASSWORD_HASH_PREFIX = "pbkdf2_sha256$";
   var PASSWORD_HASH_ITERATIONS = 3000;
   function hashPasswordSaltedGas_(rawPassword, saltHex, iterations) {
     ...
     var state = cleanSalt;
     for (var i = 0; i < iter; i++) {
       var mac = Utilities.computeHmacSha256Signature(state, passwordStr);
       state = bytesToHexLower_(mac);
     }
     return PASSWORD_HASH_PREFIX + iter + "$" + cleanSalt + "$" + state;
   }
   ```
   ```js
   // Api.gs:950-952
   if (stored.indexOf("sha256:") === 0) {
     return constantTimeEquals_(sha256PrefixedGas_(candidate), stored.toLowerCase());
   }
   ```
7. **Penjelasan Masalah:**
   - Fungsi backend bukan PBKDF2 standar RFC 2898 (tidak meng-XOR blok `U_1 ^ U_2 ^ ... ^ U_c` dan menggunakan `state` hex sebagai message HMAC), melainkan **rantai HMAC-SHA256 iteratif** sebanyak 3.000 putaran.
   - `verifyPasswordGas` tetap menerima hash legacy `sha256:` tanpa salt (rentan *rainbow table*/brute-force cepat bila sheet `USERS` bocor), meski otomatis di-upgrade saat login berhasil (`Api.gs:1192–1196`).
8. **Penyebab Teknis:** Keterbatasan native Apps Script (tidak memiliki API Web Crypto PBKDF2 bawaan) sehingga dipilih kompromi HMAC berulang dengan prefix yang menyesatkan.
9. **Dampak:** Dokumentasi keamanan tidak akurat dan ketahanan terhadap serangan offline pada kebocoran dump sheet `USERS` lebih lemah dibanding klaim PBKDF2 standar (khususnya untuk akun lama yang masih memakai `sha256:`).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Perbarui dokumentasi agar akurat (sebut *iterated HMAC-SHA256*, bukan PBKDF2 standar), pertimbangkan implementasi PBKDF2 RFC 2898 murni jika kompatibel batas waktu GAS, dan jadwalkan penghentian penerimaan `sha256:` setelah seluruh akun aktif bermigrasi.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-03 — Race Condition Rate Limit Global & Indeks Sesi Pengguna di Luar `LockService`
1. **ID Temuan:** `T2-03`
2. **Nama Modul:** Autentikasi, Rate Limiting & Multi-Device
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:87–113, 1003–1045, 1207, 1339–1436`
5. **Nama Fungsi:** `doPost` (`action === "login"`), `catatGagalRateLimitGlobalLogin_`, `createSessionToken`
6. **Bukti Kode:**
   - `Api.gs:87`: `// Layani login DI LUAR LockService utama dengan rate-limit global & per-user`
   - `Api.gs:1022–1045`: baca `GLOBAL_LOGIN_RATE_KEY` → `nextCount = state.count + 1` → tulis ulang tanpa lock.
   - `Api.gs:1363–1416`: baca `AIR_USER_SES_<hash>` → potong jika `>= MAX_SESSIONS_PER_USER` → tulis ulang `props.setProperty(indexKey, ...)` tanpa lock.
7. **Penjelasan Masalah:** Dua atau lebih permintaan login bersamaan dapat saling menimpa (*lost update*) pada counter `GLOBAL_LOGIN_RATE_KEY` maupun indeks sesi `AIR_USER_SES_<hash>`.
8. **Penyebab Teknis:** Sengaja dipindahkan ke luar `LockService` utama demi menghindari antrean dengan aksi tulis sheet, tanpa memakai lock ringan terpisah khusus indeks/rate-limit.
9. **Dampak:**
   - Batas rate limit global (`30`/menit) dapat dilewati sebagian saat serangan paralel.
   - Pada login multi-device bersamaan untuk akun yang sama, daftar token di `AIR_USER_SES_<hash>` bisa kehilangan salah satu entri — akibatnya **token tersebut menjadi yatim dan gagal dicabut** saat `revokeSessionsForUsername` (ganti password, downgrade role, atau `forceLogoutUser`) dijalankan. *(Mitigasi parsial: `requireAuth` tetap mengecek eksistensi & role akun di sheet `USERS`, tetapi token yatim tetap valid jika password diubah tanpa mengubah role!)*
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Gunakan `LockService.getScriptLock()` berdurasi singkat khusus pembaruan indeks `AIR_USER_SES_` (atau simpan `passwordVersion`/`sessionEpoch` per user di `ScriptProperties` / kolom `USERS` yang dibandingkan setiap `requireAuth`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(frekuensi terjadi di trafik produksi: PERLU PENGUJIAN RUNTIME)*.

---

### T2-04 — Event `storage` Multi-Tab Tidak Menangani Pergantian Akun atau Rotasi Token
1. **ID Temuan:** `T2-04`
2. **Nama Modul:** Manajemen Sesi Multi-Tab
3. **Lokasi File:** `src/App.tsx`
4. **Nomor Baris:** `src/App.tsx:3451–3565`
5. **Nama Fungsi:** Handler event `window.addEventListener('storage', ...)`
6. **Bukti Kode:** Baris `3452` hanya menangani `event.key === STORAGE_KEY_CURRENT_USER && event.newValue === null`. Blok `switch (event.key)` di `3497–3565` memiliki case untuk `SETTINGS`, `CUSTOMERS`, `METERS`, `TRANSACTIONS`, `REVISION_REQUESTS`, `PERIOD_REPORTS`, `USERS`, `SYNC`, dan `CHECKPOINT`, **tetapi tidak memiliki `case STORAGE_KEY_CURRENT_USER:`**.
7. **Penjelasan Masalah:** Bila Tab A berganti akun (User A → User B) atau mengganti password sehingga token dirotasi (`localStorage` terisi `newValue` baru, bukan `null`), Tab B tidak menyinkronkan `currentUser`.
8. **Penyebab Teknis:** Branch `newValue !== null` untuk `STORAGE_KEY_CURRENT_USER` belum diimplementasikan.
9. **Dampak:** Tab B tetap menampilkan identitas/hak akses User A (sementara `customers`/`meters`/`transactions` ikut tersinkron ke data User B lewat event `storage` lain!), hingga Tab B mengirim request dan ditolak server (`authRequired`).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan penanganan `STORAGE_KEY_CURRENT_USER` saat `newValue !== null` untuk memuat ulang sesi baru (atau mereset state & memicu reload/re-init konteks offline) ketika `username` atau `token` berubah.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-05 — Permintaan Login di `LoginView.tsx` Tidak Memiliki Timeout (`AbortController`)
1. **ID Temuan:** `T2-05`
2. **Nama Modul:** Login Online & Fallback Offline
3. **Lokasi File:** `src/components/LoginView.tsx`
4. **Nomor Baris:** `src/components/LoginView.tsx:147–188`
5. **Nama Fungsi:** `handleSubmit`
6. **Bukti Kode:** `const res = await fetch(normalizedUrl, { method: 'POST', ... });` tanpa `signal` / `AbortController`.
7. **Penjelasan Masalah:** Tidak ada batas waktu tunggu saat request login menggantung di jaringan seluler lemah/lossy (kondisi umum lapangan Android 9).
8. **Penyebab Teknis:** `fetch` dipanggil langsung tanpa wrapper timeout.
9. **Dampak:** Tombol login macet pada status `"Memverifikasi..."` sampai OS/browser melakukan timeout (bisa puluhan detik hingga menit), menghambat petugas beralih ke fallback login offline 7 hari (`LoginView.tsx:179–187`).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Bungkus `fetch` login dengan `AbortController` + timeout wajar (mis. 10–15 detik) agar segera masuk ke jalur fallback offline bila server tidak merespons.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(durasi timeout browser nyata: PERLU PENGUJIAN RUNTIME)*.

---

### T2-06 — Penyimpanan Token di `localStorage` & Fallback `CacheService` 6 Jam Saat Quota `ScriptProperties` Penuh
1. **ID Temuan:** `T2-06`
2. **Nama Modul:** Penyimpanan & Persistensi Token Sesi
3. **Lokasi File:** `src/App.tsx`, `Api.gs`
4. **Nomor Baris:** `src/App.tsx:59, 3348`; `Api.gs:1408–1433`
5. **Nama Fungsi:** `useEffect([currentUser])`, `createSessionToken`
6. **Bukti Kode:**
   - `src/App.tsx:3348`: `safeSetLocalStorage(STORAGE_KEY_CURRENT_USER, persisted.serialized);` (memuat `user.token`).
   - `Api.gs:1426–1431`: bila `PropertiesService.getScriptProperties()` gagal, fallback ke `cache.put(key, serialized, Math.min(21600, SESSION_TTL_SECONDS))`.
7. **Penjelasan Masalah:**
   - Token autentikasi berada di `localStorage` (bisa diakses JS di origin yang sama jika terjadi XSS — tidak bisa memakai cookie `HttpOnly` karena frontend di Cloudflare Pages berbeda origin dari GAS Web App).
   - Bila kuota `ScriptProperties` penuh dan pembersihan sesi gagal membebaskan ruang, sesi hanya disimpan di `CacheService` yang TTL maksimumnya 6 jam (dan bisa di-*evict* sewaktu-waktu oleh Google), berbeda dari TTL 24 jam yang dijanjikan klien.
8. **Penyebab Teknis:** Batasan arsitektur SPA statis lintas-domain dengan GAS Web App.
9. **Dampak:** Risiko dampak XSS tinggi (pencurian token 24 jam), dan risiko logout tiba-tiba pada kondisi kuota `ScriptProperties` padat.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Pertahankan CSP ketat tanpa `unsafe-inline` di `script-src` (`public/_headers` akan diperiksa penuh di Tahap 14), jalankan pembersihan sesi kedaluwarsa secara berkala di `createSessionToken`, dan pantau ukuran `ScriptProperties`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-07 — Logout Menghapus Cache Kredensial Offline (`STORAGE_KEY_USERS`) & First-Run Admin Lokal
1. **ID Temuan:** `T2-07`
2. **Nama Modul:** Login Offline & First-Run Setup
3. **Lokasi File:** `src/App.tsx`, `src/components/LoginView.tsx`
4. **Nomor Baris:** `src/App.tsx:2804`; `src/components/LoginView.tsx:44, 91–132`
5. **Nama Fungsi:** `performSessionExit`, `handleFirstRunSetup`
6. **Bukti Kode:** `performSessionExit` menghapus `STORAGE_KEY_USERS` (`src/App.tsx:2804`). `LoginView.tsx:44`: `const needsFirstRunSetup = !hasValidRemote && localUsers.length === 0;`.
7. **Penjelasan Masalah:** Setelah logout, cache hash pengguna lokal ikut terhapus sehingga pengguna **tidak dapat login kembali secara offline** sampai online. Selain itu, jika URL remote hilang/tidak valid saat `localUsers.length === 0`, layar login beralih ke pembuatan akun Admin lokal baru (tanpa token server, sehingga tidak membobol backend GAS).
8. **Penyebab Teknis:** Desain pembersihan data lokal menyeluruh saat logout untuk mencegah kebocoran data pada perangkat bersama.
9. **Dampak:** Risiko UX di lapangan: petugas yang tidak sengaja logout di area tanpa sinyal tidak bisa login ulang (tetapi antrean offline tetap aman).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Dokumentasikan perilaku ini dengan jelas pada panduan petugas atau tambahkan peringatan khusus di dialog logout saat `navigator.onLine === false`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-08 — `handleChangeOwnPassword` Tidak Mengecek Ulang `sessionEpochRef` Setelah `await fetch`
1. **ID Temuan:** `T2-08`
2. **Nama Modul:** Ganti Password & Sesi
3. **Lokasi File:** `src/App.tsx`
4. **Nomor Baris:** `src/App.tsx:3133–3153`
5. **Nama Fungsi:** `handleChangeOwnPassword`
6. **Bukti Kode:** Baris `3151–3153`: `if (typeof resData.token === 'string' && resData.token) { setCurrentUser(prev => (prev ? { ...prev, token: resData.token } : prev)); }` tanpa pemeriksaan `sessionEpochRef.current === sessionEpochBefore`.
7. **Penjelasan Masalah:** Jika pengguna logout lalu login sebagai akun lain sementara request `changeOwnPassword` belum selesai, token baru akun lama dapat menimpa sesi akun baru.
8. **Penyebab Teknis:** Tidak menerapkan guard `isSameActiveAsyncSession` seperti pada alur pull/mutasi lain.
9. **Dampak:** *Cross-account token mix-up* pada skenario race condition ekstrem.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Tangkap `sessionEpochBefore` & `username` sebelum `await fetch`, dan validasi ulang sebelum `setCurrentUser` maupun `setUsers`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-09 — Risiko *Account Lockout DoS* Sementara pada Rate Limit Login Per-Username
1. **ID Temuan:** `T2-09`
2. **Nama Modul:** Rate Limiting Login
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:25–26, 1077–1086`
5. **Nama Fungsi:** `recordLoginFailure_`
6. **Bukti Kode:** `if (state.tier > 0 || nextCount >= LOGIN_MAX_FAILED_ATTEMPTS)` → `waitSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[stepIdx]` (`30, 120, 600`), `nextCount = 0`.
7. **Penjelasan Masalah:** Setelah lockout pertama tercapai (`tier > 0`), **1 percobaan gagal** dari pihak mana pun yang mengetahui username akan langsung mengunci akun hingga 10 menit (600 detik), dan TTL cache lockout bertahan hingga 30 menit (`LOGIN_FAIL_WINDOW_SECONDS = 1800`).
8. **Penyebab Teknis:** Tidak ada pembedaan perangkat/klien (keterbatasan GAS `doPost` yang tidak menyediakan IP address klien).
9. **Dampak:** Pihak tidak berwenang yang tahu username Admin/Petugas dapat berulang kali mengunci akun tersebut sehingga mengganggu operasional.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Pertimbangkan menampilkan pesan operasional & mekanisme reset lockout melalui akun Admin/Apps Script, atau menjaga username tidak mudah ditebak (hindari username default seperti `admin`).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-10 — Fallback `hashPasswordSha256` Tanpa Salt & Pencampuran `Math.random()` pada Salt Generator
1. **ID Temuan:** `T2-10`
2. **Nama Modul:** Utilitas Kriptografi
3. **Lokasi File:** `src/utils/auth.ts`, `Api.gs`
4. **Nomor Baris:** `src/utils/auth.ts:51–62, 92`; `Api.gs:870–886`
5. **Nama Fungsi:** `hashPasswordLocal`, `hashPasswordSha256`, `generateSaltHex_`
6. **Bukti Kode:**
   - `src/utils/auth.ts:92`: jika `crypto.subtle` / `crypto.getRandomValues` tidak tersedia, `hashPasswordLocal` jatuh ke `hashPasswordSha256` (SHA-256 tunggal tanpa salt).
   - `Api.gs:872`: `var seed = Utilities.getUuid() + ":" + Utilities.getUuid() + ":" + Date.now() + ":" + Math.random();`
7. **Penjelasan Masalah:** Fallback lokal tanpa Web Crypto menyimpan SHA-256 tanpa salt (hanya terjadi di konteks non-HTTPS/browser sangat lawas). Di backend, `Math.random()` tidak kriptografis, meski entropi utama sudah berasal dari 2x `Utilities.getUuid()`.
8. **Penyebab Teknis:** Kompatibilitas konteks non-secure / test environment.
9. **Dampak:** Rendah di produksi HTTPS (`banyu-ams.pages.dev` & Android 9+ Chrome/WebView mendukung Web Crypto).
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Nonaktifkan fallback SHA-256 tanpa salt di build produksi (tolak jika Web Crypto tidak tersedia di HTTPS) dan hilangkan klaim ketergantungan pada `Math.random()`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

### T2-11 — Kontrol Autentikasi & Keamanan yang Sudah Terbukti Baik
1. **ID Temuan:** `T2-11`
2. **Nama Modul:** Autentikasi & RBAC
3. **Lokasi File:** `Api.gs`, `src/App.tsx`
4. **Nomor Baris:** `Api.gs:125–143, 292, 1218–1221, 1341, 1564–1589, 1802–1820, 1907–1924, 1995–2104, 2248–2257, 4656–4702`; `src/App.tsx:177–245, 2402–2422, 3329–3354`
5. **Nama Fungsi:** `doPost`, `loginUserApi`, `requireAuth`, `updateUserApi`, `deleteUserApi`, `resetAllDataApi_`, `changeOwnPasswordApi_`, `resetPasswordAdminDarurat`, `persistSessionEnvelopeForUser`
6. **Bukti Kode:** Ringkasan kontrol yang sudah terbukti di kode:
   - Validasi sesi UUID dilakukan sebelum `LockService`.
   - Token disimpan sebagai hash (`AIR_SES_<hash>`) di server.
   - Proteksi anti-timing & anti-username-enumeration dasar pada login.
   - Proteksi tidak boleh hapus/downgrade Admin terakhir dan tidak boleh ubah/hapus akun sendiri.
   - `changeOwnPassword` mencabut seluruh sesi lama dan merotasi token.
   - `resetAllData` memverifikasi ulang password Admin + rate-limit + backup Drive tersamar (`[REDACTED]`).
   - `expiresAt` sesi lokal PWA tidak diperpanjang saat aplikasi dibuka ulang.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan yang perlu dipertahankan saat melakukan perbaikan.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Mengurangi risiko serangan autentikasi dasar secara signifikan.
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan seluruh kontrol ini pada perubahan mendatang.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(pengujian penetrasi & runtime: PERLU PENGUJIAN RUNTIME)*.

---

## 4. BAGIAN II — Audit Keamanan Lanjutan (Tahap 14)

- **Tanggal:** 25 Desember 2026
- **Status Tahap:** SELESAI (Read-Only)
- **File & Sumber yang Diperiksa:**
  - `public/_headers` (1–20 penuh), `index.html` (1–34 penuh), `.env.example` (1–3 penuh), `package.json` (1–39 penuh), `public/sw.js` (1–139 penuh)
  - `src/utils/pdfGenerator.ts` (1–295 penuh), `src/utils/sheetGenerator.ts` (1–542 penuh), `src/utils/formatters.ts` (`335–514`)
  - `src/components/views/AuditLogView.tsx` (`65–120`, `260–315`), `src/components/modals/SyncModal.tsx` (`130–165`)
  - `src/utils/offlineSync.ts` (`585–620`), `src/utils/photoLoader.ts` (`140–175`)
  - `src/App.tsx` (`2790–2865`, `2888–2935`, `5825–5940`, `5980–6005`) + pemindaian global `fetch(`, URL checks, sink XSS, rahasia hardcoded, dan tautan eksternal
  - `Api.gs` (`1–125`, `200–575`, `595–725`, `1600–1635`, `1855–1900`, `2910–2960`, `3115–3215`, `3350–3455`, `3530–3795`, `4050–4660`)
  - `Code.gs` (`160–260`, `680–820`, `1055–1210`)
  - Audit dependensi *read-only*: `bun audit` (`bun audit v1.4.5`)

Ditemukan **9 temuan tambahan pada Tahap 14**: `0 KRITIS`, `1 TINGGI`, `4 SEDANG`, `3 RENDAH`, `1 INFORMASI`.
*(Catatan: tidak ada aplikasi web yang dapat dinyatakan 100% aman. Hasil di bawah ini merupakan audit statis kode sumber dan hasil `bun audit`; uji penetrasi dinamis dan verifikasi header produksi tetap memerlukan pengujian runtime.)*

---

### 4.1 Matriks Cakupan Audit Keamanan Lanjutan

| Area Keamanan | Status Hasil | Catatan Bukti Utama |
|---|---|---|
| Kebocoran rahasia / API key di repo | **BAIK** | 0 literal API key, secret, password default, maupun URL GAS produksi di repo; `.env.example` hanya memuat placeholder kosong `VITE_GAS_WEBAPP_URL=`. |
| XSS & unsafe DOM sinks | **BAIK** | 0 kemunculan `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, `new Function`, atau `javascript:`. |
| External links (`target="_blank"`) | **BAIK** | Seluruh 4 titik (`MeterRevisionModal.tsx:580–581`, `InputMeterView.tsx:703–704, 1198–1199`, `formatters.ts:357–361`) memakai `rel="noopener noreferrer"`. |
| Validasi URL Web App GAS & kebocoran token | **PERLU PERBAIKAN** | `SyncModal.tsx:134–140`, `App.tsx:5918–5926`, dan 17 titik cek `/^https?:\/\//i` di `App.tsx` belum memakai `isValidGasWebAppUrl` (`T14-01`). CSP `connect-src` di produksi menjadi lapis pertahanan kedua. |
| Sanitasi injeksi formula (Sheets/Excel/CSV) | **PERLU PERBAIKAN** | Backend (`Api.gs:556`, `Code.gs:171`) memblokir spasi/tab/CR di depan formula; `sheetGenerator.ts:11` & `AuditLogView.tsx:119` belum mengantisipasi spasi awal (`T14-03`). |
| Manipulasi nominal & identitas petugas | **BAIK (API utama)** | `saveMeter`, `processPayment`, `reviseMeter`, `reconcileCash`, `submitRevisionRequest` mengambil identitas dari sesi server; `prosesPembayaran` menghitung ulang saldo & menolak non-integer/`<= 0` (`Code.gs:1110–1170`). Sisa isu minor di `submitRevisionRequestApi_` & `syncAllData` (`T14-06`). |
| Akses data lintas role / IDOR & PII | **PERLU PERBAIKAN** | `getUsers`, `getAuditLogs`, `getArchivedReports` khusus Admin; `getTransactions` & `transactions` di `getAllData` memblokir `pencatat`; foto arsip khusus Admin (`Api.gs:659–682`). Namun `pencatat` masih menerima `settings` & data finansial pelanggan penuh (`T14-05`). |
| Header keamanan & CSP | **BAIK (ada hardening minor)** | `public/_headers` menetapkan `script-src 'self'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`. Saran hardening tambahan di `T14-07`. |
| Backup, pemulihan & sisa data logout | **PERLU PERBAIKAN** | `resetAllData` memverifikasi ulang password Admin & meredaksi `USERS` pada backup Drive (`Api.gs:3160–3174`); namun `handleImportJson` kurang validasi skema (`T14-04`) dan `triggerJsonBackupDownload` menyertakan `syncConfig` (`T14-08`). |
| Supply chain / dependensi (`bun audit`) | **PERLU PERBAIKAN** | 1 kerentanan *moderate* transitif: `uuid@8.3.2` via `exceljs` (`T14-02`). |

---

### 4.2 Daftar Temuan Tahap 14

#### T14-01 — Validasi URL Web App GAS Lemah (`/^https?:\/\//i`) di 17 Call-Site `App.tsx`, `SyncModal`, `offlineSync`, & `photoLoader`
1. **ID Temuan:** `T14-01`
2. **Nama Modul:** Transport API & Pencegahan Kebocoran Kredensial/Token
3. **Lokasi File:** `src/App.tsx`, `src/components/modals/SyncModal.tsx`, `src/utils/offlineSync.ts`, `src/utils/photoLoader.ts`
4. **Nomor Baris:** `src/App.tsx:2112, 2134, 2259, 2268, 2349, 2540, 2644, 2797, 2921, 2977, 3011, 3042, 3083, 3123, 5507, 5559, 5949` (termasuk `resetAllData` di `5994–6002`, `logout` di `2798`, `getUsers` di `2897`), `src/components/modals/SyncModal.tsx:134–140`, `src/utils/offlineSync.ts:475, 690`, `src/utils/photoLoader.ts:157`
5. **Nama Fungsi:** `handleSaveUrl`, `performSessionExit`, `handleResetDefault`, `handleImportJson`, `sendOrQueueActionWithResult`, `flushOfflineActions`, `fetchPrivateMeterPhoto`
6. **Bukti Kode:**
   ```ts
   // src/components/modals/SyncModal.tsx:134-140
   const handleSaveUrl = () => {
     const trimmed = urlInput.trim();
     onUpdateSyncConfig({
       ...syncConfig,
       webAppUrl: trimmed,
       status: trimmed ? 'connected' : 'disconnected'
     });
   ```
   ```ts
   // src/App.tsx:2797-2798
   if (activeUrl && /^https?:\/\//i.test(activeUrl) && activeToken) {
     void fetch(activeUrl, { method: 'POST', ... body: JSON.stringify({ action: 'logout', token: activeToken }) })
   ```
   ```ts
   // src/App.tsx:5994-6002
   const res = await fetch(activeUrl, {
     method: 'POST',
     ...
     body: JSON.stringify({ action: 'resetAllData', sessionToken, adminUsername: currentUser.username, adminPassword })
   });
   ```
   *(Catatan: `src/App.tsx` sama sekali tidak mengimpor atau memanggil `isValidGasWebAppUrl`.)*
7. **Penjelasan Masalah:** Aplikasi telah memiliki helper ketat `isValidGasWebAppUrl` (`src/utils/formatters.ts:497–512`), tetapi tidak digunakan di `App.tsx`, `SyncModal.handleSaveUrl`, `offlineSync.ts`, maupun `photoLoader.ts`. Pola `/^https?:\/\//i` menerima host sembarang dan bahkan skema plaintext `http://`.
8. **Penyebab Teknis:** Validasi URL hanya diterapkan pada sebagian tampilan (`LoginView`, `SettingView`, `AuditLogView`, `SyncModal` pull/push), bukan terpusat pada lapisan transport maupun saat menyimpan konfigurasi/impor JSON.
9. **Dampak:** Di produksi Cloudflare Pages, CSP `connect-src` (`public/_headers:7`) memblokir pengiriman ke host selain `script.google.com`/`script.googleusercontent.com`. Namun pada lingkungan tanpa header CSP tersebut (mis. preview lokal, proxy salah konfigurasi, atau WebView wrapper), URL salah/berbahaya yang tersimpan lewat `SyncModal` atau impor JSON akan menerima `sessionToken` aktif, aksi operasional, bahkan `adminPassword` (saat `resetAllData`).
10. **Tingkat Risiko:** **TINGGI**
11. **Rekomendasi Perbaikan:** Terapkan `isValidGasWebAppUrl` di seluruh titik simpan URL (`SyncModal.handleSaveUrl`, `handleImportJson`) dan buat satu wrapper `assertGasUrl`/helper `fetch` terpusat untuk `App.tsx`, `offlineSync.ts`, dan `photoLoader.ts` yang menolak URL non-HTTPS atau di luar domain `script.google.com`. Pertimbangkan pula memperketat host input pengguna ke `script.google.com` dengan path `/macros/s/.../exec`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-02 — Kerentanan Dependensi Transitif `uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`)
1. **ID Temuan:** `T14-02`
2. **Nama Modul:** Dependensi & Supply Chain
3. **Lokasi File:** `package.json`, `bun.lock`
4. **Nomor Baris:** `package.json:15` (`"exceljs": "^4.4.0"`), `package.json:34–37` (`overrides`)
5. **Nama Fungsi:** N/A (dependensi transitif `exceljs > uuid`)
6. **Bukti Kode:** Hasil eksekusi read-only `bun audit v1.4.5`:
   ```text
   uuid@8.3.2  exceljs > uuid
   moderate: uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided (<11.1.1) - https://github.com/advisories/GHSA-w5hq-g745-h8pq
   1 vulnerability (1 moderate)
   ```
7. **Penjelasan Masalah:** Paket transitif `uuid@8.3.2` yang ditarik oleh `exceljs` memiliki kelemahan pemeriksaan batas buffer (*missing buffer bounds check*) pada fungsi `v3`/`v5`/`v6` ketika parameter `buf` diberikan.
8. **Penyebab Teknis:** `exceljs@4.4.0` belum memperbarui rentang dependensi `uuid` ke `>= 11.1.1` (dan `package.json` baru menambahkan `overrides` untuk `dompurify` dan `unzipper`).
9. **Dampak:** Risiko **moderate** dari perspektif pemindaian dependensi; dampak eksploitasi langsung di aplikasi ini rendah karena kode aplikasi tidak memanggil `uuid.v3/v5/v6` dengan buffer input pengguna secara langsung, namun tetap perlu dijaga dalam pembaruan dependensi rutin.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Pantau rilis terbaru `exceljs` atau uji kompatibilitas `overrides` untuk menaikkan `uuid` ke versi yang sudah ditambal (`>= 11.1.1`) di branch staging (pastikan seluruh tes ekspor Excel tetap lulus, karena lompatan major `uuid` v8 → v11 dapat memiliki perubahan API/ESM).
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(output aktual `bun audit v1.4.5`; dampak runtime di bundle akhir perlu pengujian)*.

---

#### T14-03 — Sanitasi Formula Injection Belum Seragam untuk Spasi Awal pada Ekspor Excel & CSV
1. **ID Temuan:** `T14-03`
2. **Nama Modul:** Sanitasi Ekspor Data (Excel / CSV)
3. **Lokasi File:** `src/utils/sheetGenerator.ts`, `src/components/views/AuditLogView.tsx`
4. **Nomor Baris:** `src/utils/sheetGenerator.ts:6–15`, `src/components/views/AuditLogView.tsx:117–120` *(bandingkan `Api.gs:556` & `Code.gs:171`)*
5. **Nama Fungsi:** `sanitizeExcelCell`, `sanitizeCsvCell`
6. **Bukti Kode:**
   ```ts
   // src/utils/sheetGenerator.ts:11
   if (/^[=+\-@\t\r]/.test(str)) {
     return `'${str}`;
   }
   ```
   ```ts
   // src/components/views/AuditLogView.tsx:119
   const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
   ```
   *(Sementara `Api.gs:556` dan `Code.gs:171` sudah memakai `/^[\t\r ]*[=+\-@]/`.)*
7. **Penjelasan Masalah:** Pola regex pada ekspor Excel dan CSV di sisi klien hanya memeriksa karakter pertama (`=`, `+`, `-`, `@`, `\t`, `\r`), sehingga nilai yang diawali spasi sebelum simbol formula (atau newline `\n`) tidak dinetralkan dengan prefix apostrof `'`.
8. **Penyebab Teknis:** Perbedaan regex sanitasi antara backend GAS dan utilitas ekspor frontend.
9. **Dampak:** Sebagian perangkat lunak spreadsheet atau CSV parser yang melakukan trim spasi awal berisiko menafsirkan sel teks tersebut sebagai formula aktif saat file ekspor dibuka oleh Admin. *(Melengkapi `T7-02` yang mencatat `appsScriptCode.ts` belum memiliki sanitasi awalan formula.)*
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Selaraskan regex frontend ke `/^[\t\r\n ]*[=+\-@]/` di `sanitizeExcelCell` dan `sanitizeCsvCell` (serta tambahkan di `appsScriptCode.ts` sesuai `T7-02`), dan pertimbangkan mengekstrak helper bersama.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-04 — Impor Cadangan JSON Kurang Validasi Skema Ketat & Dapat Memasukkan URL Tidak Valid
1. **ID Temuan:** `T14-04`
2. **Nama Modul:** Backup & Restore Lokal (Admin)
3. **Lokasi File:** `src/App.tsx`
4. **Nomor Baris:** `src/App.tsx:5861–5937`
5. **Nama Fungsi:** `handleImportJson`
6. **Bukti Kode:**
   ```ts
   // src/App.tsx:5868
   const normalizedSettings: SystemSettings = { ...INITIAL_SETTINGS, ...data.settings, ... };
   // src/App.tsx:5918-5926
   if (data.syncConfig && typeof data.syncConfig === 'object') {
     const currentActiveUrl = (syncConfig.webAppUrl || '').trim();
     const restoredSyncConfig = {
       ...data.syncConfig,
       webAppUrl: currentActiveUrl ? syncConfig.webAppUrl : (data.syncConfig.webAppUrl || '')
     };
   ```
7. **Penjelasan Masalah:** Saat memulihkan file JSON cadangan:
   - `data.settings`, `data.transactions`, `data.revisionRequests`, dan `data.periodReports` diterima dengan spread/filter minimal tanpa validasi tipe/batas numerik (mis. `tarifDefault` negatif/non-numerik, `jumlahBayar` desimal, atau field tak terduga).
   - `data.syncConfig.webAppUrl` tidak diverifikasi dengan `isValidGasWebAppUrl` jika `currentActiveUrl` sedang kosong.
   - Tidak ada pengecekan batas ukuran payload / jumlah baris sebelum di-`JSON.parse` dan disimpan ke `localStorage`.
8. **Penyebab Teknis:** Fokus implementasi pada kemudahan pemulihan lokal tanpa lapisan validator skema runtime.
9. **Dampak:** File JSON yang korup, dimodifikasi, atau berasal dari sumber tidak tepercaya dapat mencemari state lokal, memicu `QuotaExceededError`, memasukkan URL backend tidak valid (terkait `T14-01`), atau menyebabkan data tidak valid terdorong saat Admin menekan `"Kirim ke Spreadsheet"`.
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Tambahkan validasi skema eksplisit (allowlist field `settings`/`syncConfig`, tipe & batas angka integer untuk nominal/meter, validasi `isValidGasWebAppUrl` sebelum menerima `webAppUrl` dari backup, dan batas ukuran file JSON).
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-05 — Prinsip *Least-Privilege*: Role `pencatat` Tetap Menerima Konfigurasi & Data Finansial Pelanggan Penuh
1. **ID Temuan:** `T14-05`
2. **Nama Modul:** Otorisasi Data & Perlindungan PII Pelanggan
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:4346–4380` (`finalizeAllDataForSession_`), `Api.gs:4413–4504` (`ambilSemuaData`)
5. **Nama Fungsi:** `finalizeAllDataForSession_`
6. **Bukti Kode:**
   ```js
   // Api.gs:4362-4370
   return {
     ...
     settings: payloadResult.settings,
     customers: payloadResult.customers,
     meterRecords: payloadResult.meterRecords,
     transactions: isPencatat ? [] : stripInternalTxFields_(scopedTx),
     revisionRequests: scopedRequests,
   ```
7. **Penjelasan Masalah:** Walaupun server sudah baik dengan mengosongkan `transactions` bagi `pencatat` dan mem-filter `revisionRequests` hanya milik pemohon sendiri (`scopeRevisionRequestsForSession_`, `Api.gs:3576–3594`), payload `getAllData` untuk role `pencatat` tetap memuat:
   - `settings` penuh (termasuk `namaBankRek`, `kontakHp`, `alamatUsaha`, dan `batasSelisihRekonsiliasi`).
   - `customers` penuh (termasuk total `tunggakan` dan status bayar seluruh warga).
   - `meterRecords` penuh (termasuk `biayaAir`, `tunggakanLalu`, `totalTagihan`, `terbayar`, `sisaTagihan`).
8. **Penyebab Teknis:** `finalizeAllDataForSession_` membagikan objek `settings`, `customers`, dan `meterRecords` yang sama untuk ketiga role tanpa proyeksi field per role.
9. **Dampak:** Paparan data finansial dan konfigurasi usaha yang sebenarnya tidak dibutuhkan untuk tugas pencatatan angka meter lapangan oleh akun `pencatat` (pelanggaran ringan prinsip *data minimization* / *least privilege*).
10. **Tingkat Risiko:** **SEDANG**
11. **Rekomendasi Perbaikan:** Bila tampilan `pencatat` tidak memerlukan data rekening atau rincian tunggakan/nominal, redaksi field `namaBankRek`, `batasSelisihRekonsiliasi`, serta nilai finansial yang tidak relevan pada respons `getAllData` khusus role `pencatat`. Pastikan kebutuhan UI `InputMeterView` tetap terpenuhi sebelum memotong field.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-06 — Parameter `periode`, `namaPelanggan`, dan Field `syncAllData` Masih Sebagian Mempercayai Payload Klien
1. **ID Temuan:** `T14-06`
2. **Nama Modul:** Integritas Request Backend
3. **Lokasi File:** `Api.gs`
4. **Nomor Baris:** `Api.gs:3621, 3771` (`submitRevisionRequestApi_`); `Api.gs:2916–2932` (`sinkronkanSemuaDataDariApp`); `Api.gs:1883` (`deleteUserApi`)
5. **Nama Fungsi:** `submitRevisionRequestApi_`, `sinkronkanSemuaDataDariApp`, `deleteUserApi`
6. **Bukti Kode:**
   - `Api.gs:3621`: `var periodeAktif = String((data && data.periode) || (settingRes.settings && settingRes.settings.periodeAktif) || "").trim();`
   - `Api.gs:3771`: `var namaPelanggan = String((data && data.namaPelanggan) || "").trim();`
   - `Api.gs:2928, 2932`: `safeCell_(t.kasir || "Admin Air")`, `safeCell_(String(t.kasirUsername || t.kasir || ""))` (khusus aksi `admin` `syncAllData`)
   - `Api.gs:1883`: `var rowRole = String(rows[i][3] || "petugas").trim().toLowerCase();` *(pola default serupa `T2-01`)*
7. **Penjelasan Masalah:** Pada pengajuan revisi, klien dapat mengirim string `periode` dan `namaPelanggan` arbitrer yang disimpan langsung ke sheet `PENGAJUAN_REVISI` (melengkapi `T3-08`). Pada `syncAllData` (khusus Admin), nominal `bayarVal`/`sisaVal` serta identitas `kasir`/`kasirUsername` diterima langsung dari payload klien tanpa verifikasi ulang. Di `deleteUserApi`, kolom role kosong masih dinormalisasi ke `"petugas"`.
8. **Penyebab Teknis:** Sebagian jalur sekunder (`submitRevisionRequestApi_` dan `syncAllData` impor massal) belum sepenuhnya mengambil snapshot referensi langsung dari sheet server seperti `processPayment`/`saveMeter`.
9. **Dampak:** Potensi kebingungan data saat Admin meninjau `PENGAJUAN_REVISI` (nama/periode tidak sesuai data asli di sheet) atau saat mengimpor riwayat dari file JSON yang telah dimodifikasi.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Ambil `periodeAktif` dan `namaPelanggan` dari sheet `SETTING`/`INPUT METER`/`RIWAYAT PEMBAYARAN` di `submitRevisionRequestApi_`, validasi nominal integer `>= 0` di `syncAllData` (`T3-01`), dan gunakan `normalizeRoleGas_` (setelah `T2-01` diperbaiki ke least-privilege) di `deleteUserApi`.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-07 — Peluang Hardening Tambahan pada Header HTTP & CSP (`public/_headers`)
1. **ID Temuan:** `T14-07`
2. **Nama Modul:** Konfigurasi Keamanan Edge / Header HTTP
3. **Lokasi File:** `public/_headers`
4. **Nomor Baris:** `public/_headers:1–7`
5. **Nama Fungsi:** N/A (konfigurasi statis Cloudflare Pages)
6. **Bukti Kode:**
   ```text
   X-Content-Type-Options: nosniff
   X-Frame-Options: DENY
   Referrer-Policy: no-referrer
   Permissions-Policy: camera=(self)
   X-Robots-Tag: noindex, nofollow
   Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; ...
   ```
7. **Penjelasan Masalah:** Konfigurasi header sudah sangat baik (khususnya `script-src 'self'` tanpa `'unsafe-inline'`/`'unsafe-eval'` dan `frame-ancestors 'none'`). Namun belum tercantum header eksplisit `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, maupun direktif CSP `upgrade-insecure-requests` / `object-src 'none'`. Selain itu `style-src` masih mengizinkan `'unsafe-inline'` (lazim untuk utilitas CSS/komponen React tertentu).
8. **Penyebab Teknis:** Konfigurasi awal mengandalkan default TLS platform hosting (Cloudflare Pages).
9. **Dampak:** Risiko kecil sebagai lapisan pertahanan tambahan (*defense-in-depth*), namun tetap layak diverifikasi pada header respons produksi nyata.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Tambahkan `object-src 'none'` dan `upgrade-insecure-requests` pada CSP, pertimbangkan `Cross-Origin-Opener-Policy: same-origin` (uji tidak mengganggu `wa.me`/link Drive `target="_blank"`), dan pastikan HSTS aktif di Cloudflare Pages.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(header aktual di `https://banyu-ams.pages.dev/`: PERLU PENGUJIAN RUNTIME)*.

---

#### T14-08 — File Cadangan JSON Menyertakan `syncConfig.webAppUrl` & Logout Tidak Menghapus URL/Foto Antrean
1. **ID Temuan:** `T14-08`
2. **Nama Modul:** Perlindungan Data Backup & Perangkat Bersama
3. **Lokasi File:** `src/App.tsx`
4. **Nomor Baris:** `src/App.tsx:2794–2824` (`performSessionExit`), `src/App.tsx:5827–5843` (`triggerJsonBackupDownload`)
5. **Nama Fungsi:** `performSessionExit`, `triggerJsonBackupDownload`
6. **Bukti Kode:**
   ```ts
   // src/App.tsx:5832-5840
   const backupData = {
     settings: latestSnapshot.settings,
     customers: latestSnapshot.customers,
     meterRecords: latestSnapshot.meterRecords,
     transactions: latestSnapshot.transactions,
     periodReports: latestSnapshot.periodReports,
     syncConfig: latestSnapshot.syncConfig,
     exportedAt: latestSnapshot.savedAt
   };
   ```
7. **Penjelasan Masalah:**
   - File backup JSON menyertakan `syncConfig` (berisi URL Web App GAS `/exec`). Walau tidak berisi token atau password, URL `/exec` adalah endpoint publik aplikasi yang seharusnya tidak ikut tersebar saat file backup dibagikan.
   - `performSessionExit` sudah membersihkan seluruh kunci sesi/data/pengguna dan `photoCache` memori, tetapi sengaja mempertahankan `STORAGE_KEY_SYNC` dan data antrean/foto IndexedDB milik akun (agar sinkronisasi offline tidak hilang). Pada perangkat bersama yang berpindah tangan, URL endpoint dan metadata antrean tetap tersisa di browser.
8. **Penyebab Teknis:** Kemudahan pemulihan koneksi & perlindungan data offline belum tersinkron.
9. **Dampak:** Risiko kebocoran URL endpoint API bila file backup diunggah ke media penyimpanan publik, serta risiko eksposur sisa metadata lokal di perangkat bersama.
10. **Tingkat Risiko:** **RENDAH**
11. **Rekomendasi Perbaikan:** Opsional kecualikan `syncConfig.webAppUrl` dari ekspor backup JSON (atau berikan opsi centang "Sertakan URL Sinkronisasi") dan tambahkan catatan keamanan operasional untuk perangkat bersama agar tidak menyimpan file backup pelanggan (PII) di lokasi publik.
12. **Status Verifikasi:** **TERBUKTI DARI KODE**.

---

#### T14-09 — Ringkasan Kontrol Keamanan Lanjutan yang Sudah Terbukti Baik
1. **ID Temuan:** `T14-09`
2. **Nama Modul:** Postur Keamanan Keseluruhan
3. **Lokasi File:** `Api.gs`, `Code.gs`, `public/_headers`, `public/sw.js`, `src/`
4. **Nomor Baris:** `Api.gs:38–52, 282, 306–311, 332, 363–366, 619–718, 1607–1630, 3160–3174, 3576–3594, 3772–3773`; `Code.gs:168–242, 1107–1170`; `public/_headers:1–7`; `public/sw.js:66–71`; `src/utils/formatters.ts:352–369, 402–418, 497–512`
5. **Nama Fungsi:** `doGet`, `doPost`, `ambilFotoMeterApi_`, `ambilDaftarUsers`, `bersihkanSheetUsersPadaBackup_`, `scopeRevisionRequestsForSession_`, `amanSel_`, `sanitizeAuditPayload_`, `prosesPembayaran`, `safeOpenWhatsApp`, `isSafeImageSrc`, `isValidGasWebAppUrl`
6. **Bukti Kode:** Seluruh kontrol berikut terverifikasi langsung dari kode:
   - **0 sink XSS** dan **0 rahasia/password hardcoded** di repositori.
   - **0 `window.open`**, seluruh link eksternal `target="_blank"` memakai `rel="noopener noreferrer"`.
   - **`doGet` menolak token & aksi pembacaan data via URL** (`Api.gs:38–52`).
   - **Identitas petugas/kasir berasal dari sesi server** pada `saveMeter`, `processPayment`, `reviseMeter`, `reconcileCash`, dan `submitRevisionRequest`.
   - **Validasi finansial & anti-tampering kuat** di `prosesPembayaran` (`Code.gs:1107–1170`): allowlist metode, nominal integer `> 0`, batas backdate offline 7 hari, cek periode aktif, perhitungan ulang saldo/kembalian dari sheet `DATA PELANGGAN`, tolak jika `tunggakanAwal <= 0`.
   - **Tidak ada kebocoran hash password** di `ambilDaftarUsers` (`Api.gs:1607–1630`), log audit (`sanitizeAuditPayload_`, `Code.gs:210`), maupun backup Drive (`bersihkanSheetUsersPadaBackup_`, `Api.gs:3160–3174`).
   - **Proteksi foto meter privat**: `ambilFotoMeterApi_` memeriksa referensi file ID di `INPUT METER` (atau `ARSIP METER *` khusus Admin), magic bytes, dan batas 512 KB.
   - **Isolasi Service Worker**: `public/sw.js:66–71` mem-bypass seluruh host GAS sehingga respons API berdata pribadi tidak di-cache.
7. **Penjelasan Masalah:** Bukan masalah — dicatat sebagai kekuatan yang wajib dipertahankan saat remediasi.
8. **Penyebab Teknis:** N/A
9. **Dampak:** Menurunkan risiko berbagai kelas serangan umum secara nyata (tanpa menyatakan sistem 100% bebas risiko).
10. **Tingkat Risiko:** **INFORMASI**
11. **Rekomendasi Perbaikan:** Pertahankan seluruh kontrol ini dan jadikan *regression checklist* pada pengujian keamanan berkala.
12. **Status Verifikasi:** **TERBUKTI DARI KODE** *(pengujian penetrasi dinamis & verifikasi header produksi: PERLU PENGUJIAN RUNTIME)*.

---

## 5. Transisi ke Tahap Berikutnya

- **Tahap Selesai:** Tahap 2 (Autentikasi & Keamanan Dasar) dan **Tahap 14 (Audit Keamanan Lanjutan)**
- **Tahap Berikutnya:** **Tahap 15 — Audit Pengujian** (`audit/10-PENGUJIAN.md` Bagian I — meninjau `src/utils/__tests__/coreLogic.test.ts`, menjalankan `tsc --noEmit` & `vitest run` secara *read-only*, serta memverifikasi output build & kompatibilitas CSS Tailwind v4).
