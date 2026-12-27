# 07 — AUDIT PWA DAN KOMPATIBILITAS ANDROID (TAHAP 12)

- **Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Tahap Audit:** Tahap 12 — Audit PWA dan Kompatibilitas Android (Android 9 Pie, Android 14, Chrome Desktop)
- **Mode:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data, Google Sheets, GAS, Git, maupun deployment)
- **Status:** **SELESAI**
- **Ringkasan Temuan:** **9 temuan** (`0 Kritis`, `2 Tinggi`, `3 Sedang`, `3 Rendah`, `1 Informasi`)

---

## 1. File yang Diperiksa
- `public/sw.js` — **100% penuh** (`1–139`)
- `public/init.js` — **100% penuh** (`1–77`)
- `public/manifest.webmanifest` — **100% penuh** (`1–61`)
- `public/_headers` — **100% penuh** (`1–20`)
- `index.html` — **100% penuh** (`1–34`)
- `vite.config.ts` — **100% penuh** (`1–38`)
- `src/main.tsx` — **100% penuh** (`1–19`)
- `src/hooks/usePwaInstall.ts` — **100% penuh** (`1–117`)
- Verifikasi aset ikon PNG/SVG (`public/favicon.png`, `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`, `public/air-icon.svg`) — dimensi header & ukuran file.
- Pemindaian statis API JS modern & event SW di seluruh `src/` dan `public/`, serta versi toolchain di `package.json`.

---

## 2. Daftar Temuan (Format 12 Kolom)

### `T12-01` — Service Worker Tidak Mem-precache Bundle `/assets/*` & Menghapus Cache Lama Saat `activate`
1. **ID temuan:** `T12-01`
2. **Nama modul:** Service Worker & Kesiapan Offline Cold-Start (`public/sw.js`)
3. **Lokasi file:** `public/sw.js`
4. **Nomor baris:** `5–13, 30–55, 121–137`
5. **Nama fungsi:** `install`, `activate`, `fetch` handler
6. **Bukti kode:**
   ```js
   // public/sw.js:5–13 (tanpa bundle JS/CSS utama maupun chunk lazy)
   const PRECACHE_ASSETS = [
     '/manifest.webmanifest', '/init.js', '/air-icon.svg',
     '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/favicon.png'
   ];
   // public/sw.js:47–53
   keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== PAGE_CACHE && key !== ASSET_CACHE)
     .map((key) => caches.delete(key))
   ```
7. **Penjelasan masalah:** Saat `install`, SW hanya mem-precache aset statis kecil dan `/` (`PAGE_CACHE`). Seluruh bundle JS/CSS ber-hash di `/assets/*` baru disimpan saat runtime pertama kali diminta (`:121–137`). Selain itu, saat `ASSET_CACHE` naik versi, `activate` langsung menghapus cache lama dan memanggil `self.clients.claim()`.
8. **Penyebab teknis:** Tidak ada plugin precache manifest (seperti Workbox `injectManifest`) yang menyuntikkan daftar file build Vite `/assets/*` ke `sw.js`.
9. **Dampak terhadap aplikasi:**
   - Pengguna yang menginstal PWA lalu langsung offline sebelum memuat seluruh chunk malas (ekspor PDF/Excel, kode Apps Script) akan gagal menjalankan fitur tersebut.
   - Tab lama yang masih terbuka tepat setelah deployment baru berisiko gagal memuat chunk lama yang sudah dihapus dari server maupun cache (ditangkap `ErrorBoundary`, tetapi memaksa reload).
10. **Tingkat risiko:** **TINGGI**
11. **Rekomendasi perbaikan:** Terapkan daftar precache hasil build (minimal entry JS/CSS utama) atau Workbox/vite-plugin-pwa untuk app shell offline yang terjamin; tunda penghapusan cache lama atau sertakan notifikasi reload saat versi baru aktif (`T12-02`).
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(skenario cold-start offline penuh: PERLU PENGUJIAN RUNTIME)*

---

### `T12-02` — Tidak Ada Mekanisme Update Service Worker Terkendali (`skipWaiting`, `updatefound`, `controllerchange`)
1. **ID temuan:** `T12-02`
2. **Nama modul:** Siklus Hidup & Pembaruan PWA (`sw.js`, `src/main.tsx`)
3. **Lokasi file:** `public/sw.js` & `src/main.tsx`
4. **Nomor baris:** `sw.js:30–55`; `main.tsx:6–12`
5. **Nama fungsi:** registrasi SW & lifecycle event
6. **Bukti kode:**
   ```ts
   // src/main.tsx:6–12 (tanpa updatefound / controllerchange / reg.update())
   if (import.meta.env.PROD && 'serviceWorker' in navigator) {
     window.addEventListener('load', () => {
       navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
         console.error('Unable to register the service worker.', error);
       });
     });
   }
   ```
   *(Pemindaian statis seluruh `src/` & `public/`: **0** kemunculan `skipWaiting`, `updatefound`, dan `controllerchange`.)*
7. **Penjelasan masalah:** `sw.js` tidak memiliki `self.skipWaiting()` maupun listener `message` untuk aktivasi manual, dan aplikasi frontend tidak memantau pembaruan SW maupun memberi tahu pengguna saat versi baru tersedia.
8. **Penyebab teknis:** Registrasi SW masih menggunakan bentuk minimal tanpa alur prompt update aplikasi.
9. **Dampak terhadap aplikasi:** Pada mode PWA standalone Android (yang sering tetap hidup di latar belakang berhari-hari), SW baru dapat tertahan di status `waiting`, membuat petugas terus menjalankan frontend versi lama terhadap backend GAS terbaru.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Tambahkan listener `updatefound`/`statechange`/`controllerchange` di `main.tsx`/`App.tsx`, jadwalkan `registration.update()` saat `visibilitychange`, dan tampilkan banner `"Versi baru tersedia — Muat Ulang"` yang mengirim pesan `SKIP_WAITING` ke SW baru.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T12-03` — Error `cache.add()` Saat `install` Service Worker Ditelan Diam-Diam
1. **ID temuan:** `T12-03`
2. **Nama modul:** Keandalan Instalasi Service Worker (`public/sw.js`)
3. **Lokasi file:** `public/sw.js`
4. **Nomor baris:** `30–43`
5. **Nama fungsi:** `install` listener
6. **Bukti kode:**
   ```js
   // public/sw.js:35–41
   Promise.all(PRECACHE_ASSETS.map((asset) => cache.add(asset).catch(() => {}))),
   caches.open(PAGE_CACHE).then((cache) => cache.add('/').catch(() => {}))
   ```
7. **Penjelasan masalah:** Semua kegagalan unduh pada saat instalasi SW (termasuk halaman utama `/` dan `/init.js`) ditelan dengan `.catch(() => {})`, sehingga SW tetap dianggap sukses terinstal meski cache kritis kosong.
8. **Penyebab teknis:** Penanganan toleransi kegagalan dibuat terlalu longgar sehingga tidak membedakan aset ikon opsional dari aset kritis (`/` dan `/init.js`).
9. **Dampak terhadap aplikasi:** Bila sinyal Android lemah saat pertama kali membuka aplikasi setelah deploy, SW aktif dalam keadaan tidak siap offline tanpa memicu install ulang otomatis.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Jadikan `cache.add('/')` dan `'/init.js'` wajib berhasil (biarkan `install` gagal agar browser mengulang pada kunjungan berikutnya), dan gunakan `.catch(() => {})` hanya untuk aset dekoratif/opsional.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T12-04` — Tidak Ada Fallback `offline.html` & Cache Navigasi Tanpa Pruning Query-String
1. **ID temuan:** `T12-04`
2. **Nama modul:** Strategi Cache Navigasi (`public/sw.js`)
3. **Lokasi file:** `public/sw.js`
4. **Nomor baris:** `97–119`
5. **Nama fungsi:** `fetch` handler (mode `navigate`)
6. **Bukti kode:**
   ```js
   // public/sw.js:104–116
   event.waitUntil(Promise.all([
     cache.put(request, response.clone()),
     cache.put('/', response.clone())
   ]));
   // ...
   const cached = await cache.match(request) || await cache.match('/');
   if (cached) return cached;
   throw error;
   ```
7. **Penjelasan masalah:** Jika perangkat offline dan `PAGE_CACHE` belum menyimpan `request` maupun `'/'`, handler langsung melakukan `throw error` sehingga browser menampilkan layar error jaringan bawaan. Selain itu, setiap variasi URL query-string disimpan terpisah di `PAGE_CACHE` tanpa batas entri/pemangkasan.
8. **Penyebab teknis:** Tidak ada respons HTML offline cadangan maupun normalisasi kunci cache ke `'/'` untuk rute SPA.
9. **Dampak terhadap aplikasi:** Pengalaman cold-start offline gagal tidak menampilkan pesan yang ramah bagi petugas; potensi penumpukan minor entri duplikat HTML bila URL diakses dengan berbagai query parameter.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Normalisasi penyimpanan navigasi SPA ke satu kunci `'/'` (kecuali rute khusus), dan kembalikan respons HTML offline sederhana bila cache kosong.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T12-05` — Risiko Kompatibilitas CSS Tailwind v4 (`@layer`, `oklch()`, `color-mix()`) & `:has()` pada Android 9 Pie (Chrome 69–74)
1. **ID temuan:** `T12-05`
2. **Nama modul:** Kompatibilitas CSS & Build Target Android 9
3. **Lokasi file:** `package.json`, `vite.config.ts`, `src/index.css`
4. **Nomor baris:** `package.json` (`tailwindcss: ^4.3.3`, `@tailwindcss/vite: ^4.3.3`); `vite.config.ts:15` (`target: ['es2018', 'chrome69']`); `src/index.css:197–222` (`:has()`)
5. **Nama fungsi:** kompilasi CSS Tailwind v4 & CSS cetak
6. **Bukti kode:**
   - `package.json`: `"tailwindcss": "^4.3.3"` dan `"@tailwindcss/vite": "^4.3.3"`.
   - `vite.config.ts:15`: `target: ['es2018', 'chrome69']` *(mengatur transpilasi JS, bukan polyfill CSS Tailwind v4)*.
   - `src/index.css:197–222`: selektor `:has()` (didukung mulai Chrome 105; sudah dimitigasi fallback `body.printing-report` di baris `248–276`).
7. **Penjelasan masalah:** Meskipun target JavaScript di `vite.config.ts` sudah ramah Chrome 69 (`es2018`, `chrome69`, `modulePreload: false`), Tailwind CSS v4.x secara arsitektural menghasilkan sintaks CSS modern (`@layer` [Chrome 99+], `oklch()` [Chrome 111+], dan `color-mix()` [Chrome 111+]). Pada Chrome bawaan Android 9 Pie (Chrome 69–74, bila pengguna belum memperbarui Chrome dari Play Store), aturan warna/opacity/layer tersebut dapat **diabaikan total oleh engine browser**.
8. **Penyebab teknis:** Ketidaksesuaian target browser minimum antara konfigurasi transpilasi JS (`chrome69`) dan output CSS default Tailwind v4 (baseline modern Chrome 111+).
9. **Dampak terhadap aplikasi:** Risiko tampilan rusak/transparan/tanpa warna pada perangkat Android 9 dengan versi Chrome lawas (Chrome 69–98). *Catatan: pada Android 9 yang sudah memperbarui Chrome terbaru, CSS Tailwind v4 tetap berjalan normal.*
10. **Tingkat risiko:** **TINGGI** *(khusus untuk skenario target Android 9 dengan Chrome lawas)*
11. **Rekomendasi perbaikan:** Periksa output CSS hasil build `dist/assets/*.css` (di Tahap 15) terhadap keberadaan `@layer`/`oklch`/`color-mix`; dokumentasikan versi minimum Chrome aktual yang didukung **atau** tambahkan transformasi CSS kompatibilitas (mis. LightningCSS target/fallback) dan uji langsung di Android 9.
12. **Status verifikasi:** **PERLU PENGUJIAN RUNTIME** *(penggunaan `tailwindcss ^4.3.3` & target JS `chrome69` terbukti dari kode; rendering aktual di Android 9 belum diuji)*

---

### `T12-06` — `init.js` & `manifest.webmanifest` Cache-First Selamanya + Penggunaan Ulang Ikon `any`/`maskable` & Screenshot Persegi
1. **ID temuan:** `T12-06`
2. **Nama modul:** Manifest PWA & Header Caching (`public/_headers`, `public/manifest.webmanifest`, `public/sw.js`)
3. **Lokasi file:** `public/_headers`, `public/manifest.webmanifest`, `public/sw.js`
4. **Nomor baris:** `_headers:9–20`; `manifest.webmanifest:20–52`; `sw.js:5–13, 124–137`
5. **Nama fungsi:** aturan cache aset non-hash & metadata manifest
6. **Bukti kode:**
   - `_headers`: tidak mengatur `Cache-Control` untuk `/init.js` maupun `/manifest.webmanifest`.
   - `sw.js:124–137`: `PRECACHE_ASSETS` disajikan dengan strategi **cache-first** tanpa revalidasi hingga `ASSET_CACHE` diganti nama manual.
   - `manifest.webmanifest:20–27`: `"screenshots"` menggunakan `/icon-512.png` (512×512 persegi) dengan `"form_factor": "narrow"`.
   - `manifest.webmanifest:29–52`: `/icon-192.png` dan `/icon-512.png` dipakai ulang untuk `"purpose": "any"` sekaligus `"purpose": "maskable"`.
7. **Penjelasan masalah:** Perubahan pada `init.js` atau `manifest.webmanifest` tidak otomatis diterima pengguna bila lupa menaikkan `ASSET_CACHE`. Selain itu, ikon yang sama untuk `any` dan `maskable` berisiko terpotong pada *adaptive icon* Android 14 (kecuali artwork sudah memiliki safe-zone padding 20%), dan screenshot kotak 512×512 kurang optimal untuk UI install banner modern.
8. **Penyebab teknis:** Strategi cache-first yang disamakan antara aset ber-hash (`/assets/*`) dengan file non-hash (`init.js`, `manifest.webmanifest`), serta penggunaan ulang aset ikon.
9. **Dampak terhadap aplikasi:** Rendah — risiko polyfill/manifest basi setelah update dan tampilan ikon/preview instalasi kurang rapi di Android 14.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Gunakan *stale-while-revalidate* untuk aset non-hash di `PRECACHE_ASSETS`, tambahkan `Cache-Control: no-cache` untuk `/manifest.webmanifest` dan `/init.js`, sediakan file ikon `maskable` terpisah dengan safe-zone, dan gunakan tangkapan layar UI aplikasi asli untuk `"screenshots"`.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(tampilan masking ikon di Android 14: PERLU PENGUJIAN RUNTIME)*

---

### `T12-07` — Tidak Ada `navigator.storage.persist()`, Orientasi Terkunci Portrait, & Warna Background Gelap Statis
1. **ID temuan:** `T12-07`
2. **Nama modul:** Persistensi Penyimpanan Android & Konfigurasi Tampilan Standalone
3. **Lokasi file:** `public/manifest.webmanifest`, `index.html`, seluruh `src/`
4. **Nomor baris:** `manifest.webmanifest:11, 19`; `index.html:11`; grep `storage.persist`: **0 hasil**
5. **Nama fungsi:** metadata manifest & API StorageManager
6. **Bukti kode:**
   - `"orientation": "portrait-primary"` (`manifest.webmanifest:11`)
   - `"background_color": "#0f172a"` (`manifest.webmanifest:19`)
   - Pemindaian `storage.persist` di seluruh `src/` dan `public/`: **0** kemunculan.
7. **Penjelasan masalah:** Tanpa permintaan `navigator.storage.persist()`, penyimpanan origin (IndexedDB `air_system_offline_media_v1` dan `localStorage` antrean offline) tetap berstatus *best-effort* — berisiko dibersihkan oleh Chrome/OS Android saat memori internal perangkat hampir penuh. Selain itu, orientasi terkunci portrait di perangkat tablet/foldable Android, dan splash background statis gelap meskipun pengguna memilih Tema Terang.
8. **Penyebab teknis:** API `StorageManager.persist()` belum dipanggil saat inisialisasi sesi.
9. **Dampak terhadap aplikasi:** Pada HP Android ber-storage kecil yang penuh, data antrean offline atau foto meter berisiko terhapus oleh mekanisme eviksi browser.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Panggil `navigator.storage?.persist?.()` secara sopan setelah login/instalasi (dan catat bila ditolak pada ruang kritis); pertimbangkan `"orientation": "any"` bila tablet digunakan.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T12-08` — Edge Case Listener `load` Font Non-Blocking di `public/init.js`
1. **ID temuan:** `T12-08`
2. **Nama modul:** Inisialisasi Font (`public/init.js`, `index.html`)
3. **Lokasi file:** `public/init.js` & `index.html`
4. **Nomor baris:** `init.js:61–70`; `index.html:23–26`
5. **Nama fungsi:** inisialisasi `<link id="google-fonts-stylesheet">`
6. **Bukti kode:**
   ```js
   if (fontLink && fontLink.media !== 'all') {
     if (fontLink.sheet) { fontLink.media = 'all'; }
     else { fontLink.addEventListener('load', function () { fontLink.media = 'all'; }); }
   }
   ```
7. **Penjelasan masalah:** Terdapat jendela race condition kecil jika stylesheet selesai dimuat tepat di antara pengecekan `fontLink.sheet` dan pemasangan event listener `load`, serta font tidak memiliki fallback error offline eksplisit (browser aman jatuh ke system sans-serif).
8. **Penyebab teknis:** Pola async-CSS klasik tanpa fallback timeout/pengecekan ulang.
9. **Dampak terhadap aplikasi:** Sangat rendah — hanya berpotensi tetap memakai font sistem sementara sampai reload berikutnya.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Cek ulang `if (fontLink.sheet) fontLink.media = 'all'` setelah memasang listener `load` (atau pertimbangkan self-host font bila konsistensi offline penuh diperlukan).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T12-09` — Kontrol Positif PWA, CSP & Kompatibilitas JS Android 9/14
1. **ID temuan:** `T12-09`
2. **Nama modul:** Infrastruktur PWA, Security Headers & Polyfill
3. **Lokasi file:** `vite.config.ts`, `public/init.js`, `public/sw.js`, `public/_headers`, `public/manifest.webmanifest`, `src/hooks/usePwaInstall.ts`, `src/context/ThemeContext.tsx`
4. **Nomor baris:** `vite.config.ts:15–16`; `init.js:1–76`; `sw.js:66–71`; `_headers:1–20`
5. **Nama fungsi:** konfigurasi build, SW bypass API, CSP, polyfill & feature detection
6. **Bukti kode:**
   - **Target JS & Polyfill:** `vite.config.ts:15–16` (`target: ['es2018', 'chrome69']`, `modulePreload: false`); `public/init.js` mem-polyfill `globalThis` (Chrome 71+) dan `Array.prototype.at` (Chrome 92+).
   - **Feature detection 100% terkonfirmasi di `src/`:** seluruh pemakaian `crypto.randomUUID`, `navigator.clipboard`, `navigator.locks`, dan `matchMedia` (`addListener` fallback) sudah diberi guard aman.
   - **Bypass API GAS di SW:** `public/sw.js:66–71` melewati `script.google.com` dan `script.googleusercontent.com` sehingga respons API tidak pernah salah ter-cache oleh SW.
   - **Security Headers kuat (`public/_headers`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`, CSP ketat `script-src 'self'` (selaras dengan `/init.js` eksternal), `no-cache` pada `/sw.js`, `/index.html`, `/`, dan `immutable` pada `/assets/*`.
   - **Aset ikon valid:** `favicon.png` (64×64, 563 B), `apple-touch-icon.png` (180×180, 1.151 B), `icon-192.png` (192×192, 1.218 B), `icon-512.png` (512×512, 4.075 B), dan `air-icon.svg` (325 B) tersedia dengan ukuran file & dimensi header PNG yang cocok.
   - **Alur instalasi PWA:** `init.js:73–76` menangkap `beforeinstallprompt` lebih awal, dan `usePwaInstall.ts` + `SettingView.tsx` menyediakan prompt instalasi maupun panduan manual Android/iOS.
7. **Penjelasan masalah:** Tidak ada masalah — mendokumentasikan kontrol positif yang terbukti dari kode.
8. **Penyebab teknis:** Konfigurasi PWA dan keamanan header sudah dirancang secara sadar.
9. **Dampak terhadap aplikasi:** Fondasi keamanan browser dan instalabilitas PWA sudah baik. *(Instalasi, cold-start offline, standalone mode, dan kompatibilitas Android 9/14 tetap harus diuji pada perangkat nyata.)*
10. **Tingkat risiko:** **INFORMASI**
11. **Rekomendasi perbaikan:** Pertahankan kontrol ini sembari menindaklanjuti `T12-01` hingga `T12-08`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**
