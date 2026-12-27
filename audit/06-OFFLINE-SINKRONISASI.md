# 06 — AUDIT OFFLINE, SINKRONISASI & FOTO OFFLINE

- **Aplikasi:** AIR Management System (AMS) — `air-management-system` v2.0.0
- **Cakupan Dokumen:**
  - **Bagian I — Tahap 10:** Audit Offline dan Sinkronisasi *(SELESAI)*
  - **Bagian II — Tahap 11:** Audit Penyimpanan Foto Offline *(SELESAI)*
- **Mode:** **STRICT READ-ONLY** (tidak mengubah kode aplikasi, konfigurasi, data, Google Sheets, GAS, Git, maupun deployment)

---

# BAGIAN I — TAHAP 10: AUDIT OFFLINE DAN SINKRONISASI

- **Status:** **SELESAI**
- **Ringkasan Temuan:** **11 temuan** (`0 Kritis`, `2 Tinggi`, `5 Sedang`, `3 Rendah`, `1 Informasi`)

## 1. File yang Diperiksa
- `src/utils/offlineSync.ts` — **100% penuh** (`1–939`)
- `src/App.tsx` — irisan offline, antrean, polling, reconnect, logout, banner, dan aksi tulis (`2100–2260`, `2415–2490`, `2510–2793`, `2794–2895`, `3425–3465`, `4210–4700`, `5410–5480`, `5715–5770`, `6130–6220`)

---

## 2. Daftar Temuan (Format 12 Kolom)

### `T10-01` — Tidak Ada Timeout/`AbortController` pada `fetch` (Risiko Deadlock Web Lock) & HTTP 5xx Dihitung sebagai `NON_JSON_ATTEMPTS`
1. **ID temuan:** `T10-01`
2. **Nama modul:** Transport Sinkronisasi & Retry/Dead-Letter (`offlineSync.ts`)
3. **Lokasi file:** `src/utils/offlineSync.ts` & `src/App.tsx`
4. **Nomor baris:** `offlineSync.ts:16–17, 604–609, 666–682, 739–773`; `App.tsx:2182, 2691, 5723`
5. **Nama fungsi:** `sendOrQueueActionWithResult`, `flushOfflineActions`, `flushQueue`, `pullLatestDataFromCloud`, `runVersionCheck`
6. **Bukti kode:**
   ```ts
   // offlineSync.ts:739–756
   const res = await fetch(url, {
     method: 'POST',
     headers: { 'Content-Type': 'text/plain;charset=utf-8' },
     body: JSON.stringify({ ...requestPayload, offlineQueued: true, token })
   });
   data = await res.json();
   // ...
   if (err instanceof SyntaxError) {
     const attempts = (item.attempts || 0) + 1;
     if (attempts >= MAX_NON_JSON_ATTEMPTS) {
       const saved = reportRejected(item.payload, ..., 'NON_JSON_MAX_RETRIES', itemOwner);
   ```
7. **Penjelasan masalah:**
   - Tidak ada `AbortController`/timeout pada `fetch()` di `sendOrQueueActionWithResult`, `flushQueue`, `pullLatestDataFromCloud`, maupun `runVersionCheck`. Karena `flushOfflineActions` menyimpan `activeFlush` di dalam Web Lock `'air-offline-flush'` (`:675–677`), satu request yang menggantung akan menahan `activeFlush !== null` sehingga seluruh flush berikutnya, `runVersionCheck`, dan `rolloverPeriod` (`hasInflightActions()`) macet sampai tab di-reload.
   - `res.ok` / `res.status` tidak pernah diperiksa sebelum `res.json()`. Halaman error HTML sementara dari Google (HTTP 500/502/503/429) melempar `SyntaxError` dan menaikkan `attempts`. Setelah `MAX_NON_JSON_ATTEMPTS = 5` (~25 menit outage), aksi offline yang **valid** dipindahkan ke `DEAD_KEY` sebagai `NON_JSON_MAX_RETRIES`.
8. **Penyebab teknis:** Tidak ada wrapper HTTP dengan timeout dan klasifikasi `res.status` (5xx/429 seharusnya *retryable* tanpa membuang item ke dead-letter).
9. **Dampak terhadap aplikasi:** Risiko kebuntuan sinkronisasi pada jaringan seluler tidak stabil, serta potensi hilangnya transaksi/pencatatan meter valid ke daftar dead-letter saat gangguan layanan Google Apps Script berlangsung lebih dari ~25 menit.
10. **Tingkat risiko:** **TINGGI**
11. **Rekomendasi perbaikan:** Terapkan `AbortController` (mis. timeout 25–45 detik) di seluruh `fetch` offline/polling; periksa `res.ok` dan perlakukan HTTP `429`/`5xx` sebagai error sementara (tanpa menaikkan kuota penghapusan dead-letter); bedakan error parse respons `200` yang benar-benar cacat dari gangguan infrastruktur.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-02` — `rolloverPeriod` Menggunakan `sendOrQueueActionWithResult` (Dapat Terantre Otomatis Jika Koneksi Putus di Tengah Request)
1. **ID temuan:** `T10-02`
2. **Nama modul:** Tutup Periode (Rollover) & Antrean Offline
3. **Lokasi file:** `src/App.tsx` & `src/utils/offlineSync.ts`
4. **Nomor baris:** `App.tsx:5751–5770`; `offlineSync.ts:650–651`
5. **Nama fungsi:** `handleConfirmRollover`, `sendOrQueueActionWithResult`
6. **Bukti kode:**
   ```ts
   // App.tsx:5759–5769
   const rolloverRes = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser.token, {
     action: 'rolloverPeriod',
     periodeSebelum: settings.periodeAktif,
     periodeBaru: cleanNewPeriod
   });
   if (rolloverRes.status !== 'synced') {
     if (!rolloverRes.authRequired) {
       showToast(rolloverRes.message || 'Tutup periode di server belum selesai atau ditolak. Periode lokal belum dimajukan.', 'warning', 'Tutup Periode Tertunda');
     }
   ```
7. **Penjelasan masalah:** Meskipun `handleConfirmRollover` memeriksa `navigator.onLine === false` sebelum mengirim (`:5751`), jika jaringan putus di tengah request atau server mengembalikan error retryable/non-JSON, `sendOrQueueActionWithResult` tetap memasukkan aksi destruktif/struktural `rolloverPeriod` ke `QUEUE_KEY` (`offlineSync.ts:634–635, 650–651`). Ketika koneksi pulih, `flushOfflineActions` akan memutar ulang `rolloverPeriod` secara diam-diam tanpa konfirmasi ulang Admin, sementara UI sebelumnya hanya memberitahu `"Periode lokal belum dimajukan"`.
8. **Penyebab teknis:** Tidak ada opsi `allowQueue: false` pada `sendOrQueueActionWithResult` untuk operasi non-offline seperti `rolloverPeriod`.
9. **Dampak terhadap aplikasi:** Risiko tutup bulan tereksekusi otomatis di latar belakang pada waktu yang tidak diharapkan oleh Admin setelah sempat dianggap tertunda.
10. **Tingkat risiko:** **TINGGI**
11. **Rekomendasi perbaikan:** Tambahkan parameter `allowQueue?: boolean` (default `true`) dan set `allowQueue: false` untuk `rolloverPeriod` (serta aksi sensitif lain yang secara desain wajib online).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-03` — `runVersionCheck` Tidak Pernah Memicu `flushOfflineActions` Selama Perangkat Tetap Online
1. **ID temuan:** `T10-03`
2. **Nama modul:** Sinkronisasi Otomatis & Backoff Retry
3. **Lokasi file:** `src/App.tsx` & `src/utils/offlineSync.ts`
4. **Nomor baris:** `App.tsx:2684–2688, 2743–2766`; `offlineSync.ts:709–715, 796–798`
5. **Nama fungsi:** `runVersionCheck`, `handleOnline`, `handleVisibilityChange`, `flushQueue`
6. **Bukti kode:**
   ```ts
   // App.tsx:2684–2688
   if (hasPendingOfflineActions() || hasInflightActions()) {
     pendingVersionPullRef.current = true;
     scheduleNext(BASE_POLL_MS);
     return;
   }
   ```
7. **Penjelasan masalah:** Saat ada item di antrean offline (mis. karena error `retryable`, packet loss singkat tanpa event `offline`/`online`, atau setelah waktu backoff `nextRetryAt` habis), loop polling 8 detik `runVersionCheck` hanya menyetel `pendingVersionPullRef.current = true` lalu `return` — **tidak pernah memanggil `flushOfflineActions`**. Akibatnya, selama tab tetap terbuka dan perangkat tetap dianggap `online`, antrean tertahan sampai pengguna berpindah tab (`visibilitychange`), kehilangan lalu mendapat ulang sinyal (`online`), atau membuka `SyncModal`.
8. **Penyebab teknis:** Tanggung jawab pemrosesan ulang antrean tidak disambungkan ke scheduler polling maupun timer `nextRetryAt`.
9. **Dampak terhadap aplikasi:** Data lapangan berpotensi tertahan lama di perangkat meski koneksi sebenarnya sudah pulih, meningkatkan risiko lupa sinkronisasi atau konflik periode saat ganti hari/bulan.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Di `runVersionCheck`, bila `hasPendingOfflineActions()` dan `!hasInflightActions()` serta perangkat online (dan `nextRetryAt` item terdepan sudah lewat), jadwalkan pemanggilan `flushOfflineActions` dengan backoff eksponensial yang wajar.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-04` — Tombol `"Tarik Ulang Data Server"` Menghapus Dead-Letter Tanpa Pratinjau/Konfirmasi & Tidak Ada Inspektor Antrean Karantina
1. **ID temuan:** `T10-04`
2. **Nama modul:** Notifikasi Gagal, Dead-Letter & Karantina Antrean
3. **Lokasi file:** `src/App.tsx` & `src/utils/offlineSync.ts`
4. **Nomor baris:** `App.tsx:6140–6183`; `offlineSync.ts:864–899`
5. **Nama fungsi:** banner `deadLetterCount`, banner `unownedQueueCount`, `clearOfflineDeadLetters`
6. **Bukti kode:**
   ```tsx
   // App.tsx:6155–6159
   onClick={() => {
     clearOfflineDeadLetters();
     setDeadLetterCount(getDeadLetterCountForCurrentUser());
     void pullLatestDataFromCloud({ force: true, silent: false });
   }}
   ```
7. **Penjelasan masalah:**
   - Sekali klik pada tombol `"Tarik Ulang Data Server"` di banner peringatan langsung memanggil `clearOfflineDeadLetters()`, menghapus hingga 50 catatan aksi yang ditolak (beserta foto offline yang tak lagi direferensikan di `offlineSync.ts:890–895`) tanpa menampilkan rincian transaksi mana yang gagal, nominal, ID pelanggan, maupun alasan penolakan, dan tanpa konfirmasi.
   - Untuk `unownedQueueCount` (`App.tsx:6168–6183`), UI hanya menampilkan angka dan instruksi `"Hubungi Admin untuk pemeriksaan manual"`, tetapi **tidak tersedia modal/halaman inspektor** untuk melihat isi antrean karantina maupun mengekspornya sebagai JSON penyelamat.
8. **Penyebab teknis:** Fitur inspeksi/ekspor dead-letter dan antrean karantina belum dibangun di frontend.
9. **Dampak terhadap aplikasi:** Risiko Admin/Petugas tidak sengaja menghapus bukti transaksi yang gagal tersimpan tanpa sempat mencatat atau menginput ulang data tersebut.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Ganti tindakan tombol langsung menjadi pembuka modal ringkasan dead-letter/karantina (tampilkan tanggal, aksi, ID pelanggan, nominal, alasan error, opsi ekspor JSON, dan konfirmasi sebelum hapus).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-05` — `enqueue()` Tidak Menggunakan Web Lock (Risiko Lost Update Antrean Antar-Tab)
1. **ID temuan:** `T10-05`
2. **Nama modul:** Penyimpanan Antrean Offline Multi-Tab
3. **Lokasi file:** `src/utils/offlineSync.ts`
4. **Nomor baris:** `490–536, 673–677`
5. **Nama fungsi:** `enqueue` (di dalam `sendOrQueueActionWithResult`), `flushOfflineActions`
6. **Bukti kode:**
   ```ts
   // offlineSync.ts:491, 528–530 (di luar Web Lock 'air-offline-flush')
   const current = loadOfflineQueue();
   // ... await saveOfflineMeterPhoto(...) di baris 513 ...
   current.push(item);
   if (saveOfflineQueue(current, !hasPhoto)) { ... }
   ```
7. **Penjelasan masalah:** Web Lock `'air-offline-flush'` hanya dipakai oleh `flushOfflineActions`, tidak oleh `enqueue()`. Jika dua tab browser (mis. Chrome Desktop) mengantrekan aksi secara bersamaan—terutama saat ada `await saveOfflineMeterPhoto(...)` di baris `513`—tab kedua dapat menimpa array `QUEUE_KEY` yang baru ditulis tab pertama (lost update). Selain itu, `updateQueue` saat flush selesai juga melakukan baca-tulis tanpa lock bersama `enqueue()`.
8. **Penyebab teknis:** Operasi baca-modifikasi-tulis `localStorage` pada `QUEUE_KEY` tidak dilindungi kunci atomik lintas tab maupun di-reload ulang tepat sebelum `push`.
9. **Dampak terhadap aplikasi:** Potensi hilangnya satu aksi offline apabila dua tab menulis hampir bersamaan saat offline. *(Pada perangkat Android 1 tab, risikonya rendah.)*
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Bungkus read-modify-write `QUEUE_KEY` (baik `enqueue` maupun `updateQueue`) dengan Web Lock yang sama (`'air-offline-queue'`) atau minimal muat ulang `loadOfflineQueue()` tepat setelah `await saveOfflineMeterPhoto(...)` sebelum `push`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-06` — `saveMeter` Tidak Mengirim `actionId` Idempotensi (Berbeda dari `reviseMeter`)
1. **ID temuan:** `T10-06`
2. **Nama modul:** Idempotensi & Anti-Duplikasi Transaksi Offline
3. **Lokasi file:** `src/App.tsx`
4. **Nomor baris:** `4255–4263` *(bandingkan `4689–4697`)*
5. **Nama fungsi:** `executeSaveMeter` (vs `executeReviseMeter`)
6. **Bukti kode:**
   ```ts
   // App.tsx:4255–4263 (tanpa actionId)
   const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
     action: 'saveMeter', id, meterKini, periode: settings.periodeAktif,
     petugas: currentUser?.namaLengkap || 'Petugas Web', fotoMeter: resolvedFotoMeter, konfirmasiLonjakan
   });
   // Bandingkan App.tsx:4697:
   // { action: 'reviseMeter', actionId: requestId, ... }
   ```
7. **Penjelasan masalah:** Saat `sendOrQueueActionWithResult` gagal menerima respons HTTP setelah server telanjur menyimpan data, `catch` (`offlineSync.ts:650–651`) mengantrekan ulang request tersebut. `reviseMeter` sudah menyertakan `actionId` UUID untuk idempotensi, sedangkan `saveMeter` belum memilikinya. *(Catatan: `processPayment` memakai `noTransaksi` yang di-generate per transaksi, tetapi `PembayaranView.tsx:238–241` menggunakan suffix acak 4 karakter.)*
8. **Penyebab teknis:** Penerapan `actionId` belum diseragamkan ke `saveMeter`.
9. **Dampak terhadap aplikasi:** Jika koneksi putus tepat setelah server menulis `saveMeter`, pengiriman ulang dapat menulis ulang/menimpa log atau memicu error `"sudah dicatat"` / lonjakan berulang (perlu pengujian runtime terhadap respons server).
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Tambahkan `actionId` UUID pada `saveMeter` (dan pertimbangkan UUID/6+ karakter pada suffix `noTransaksi`), lalu pastikan backend mendeteksi duplikat `actionId`.
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(perilaku replay nyata `saveMeter`: PERLU PENGUJIAN RUNTIME)*

---

### `T10-07` — Anomali Sesi Offline: Antrean Akun Lain Tak Terlihat, `auth-expired` Menyesatkan Saat `QUEUE_FULL`, & Penolakan `LONJAKAN` Online Menyisakan Dead-Letter
1. **ID temuan:** `T10-07`
2. **Nama modul:** Pergantian Akun, Token Kedaluwarsa & Notifikasi Dead-Letter
3. **Lokasi file:** `src/App.tsx` & `src/utils/offlineSync.ts`
4. **Nomor baris:** `App.tsx:2548–2599, 2802–2818, 2879–2887, 5723–5725, 6140–6183`; `offlineSync.ts:624–649`
5. **Nama fungsi:** `handleRejected`, `performSessionExit`, `handleAuthExpired`, `sendOrQueueActionWithResult`
6. **Bukti kode:**
   ```ts
   // App.tsx:2598 (handleRejected tidak menghapus entri LONJAKAN dari DEAD_KEY!)
   requestConfirmRef.current('Konfirmasi Lonjakan Pemakaian', ..., 'Ya, Konfirmasi & Kirim', true);
   return;
   // App.tsx:2882 (menyesatkan bila enqueue gagal karena QUEUE_FULL)
   showToast('Sesi login Anda telah berakhir. Data antrean offline tetap aman di perangkat; silakan login kembali.', 'warning', 'Sesi Habis');
   ```
7. **Penjelasan masalah:**
   - **Penolakan online masuk ke `DEAD_KEY`:** Saat aksi *online* ditolak server (termasuk `LONJAKAN`), `offlineSync.ts:640` memanggil `reportRejected()`. Untuk `LONJAKAN`, meski pengguna kemudian menekan konfirmasi dan data berhasil tersimpan, entri `LONJAKAN` tersebut tetap tertinggal di `DEAD_KEY` sehingga banner `"1 aksi offline ditolak server"` terus muncul.
   - **Pesan `auth-expired` tidak kondisional:** Bila `sendOrQueueActionWithResult` mendapat `authRequired: true` saat `QUEUE_KEY` penuh (`QUEUE_FULL`) atau gagal tulis storage, toast `auth-expired` tetap menyatakan `"Data antrean offline tetap aman di perangkat"`.
   - **Antrean akun lain tidak terlihat:** Saat Petugas A logout offline (perlu dicatat: `STORAGE_KEY_USERS` ikut terhapus sehingga tak bisa login offline kembali — terkait `T2-07`), Petugas B atau Admin tidak melihat indikator bahwa perangkat masih menyimpan antrean akun lain, padahal `handleConfirmRollover` (`App.tsx:5723`) memblokir tutup bulan karenanya.
8. **Penyebab teknis:** Pencampuran alur penolakan online dengan dead-letter offline, serta pemisahan visibilitas antrean per akun tanpa ringkasan hitungan agregat non-sensitif untuk Admin.
9. **Dampak terhadap aplikasi:** Muncul peringatan palsu `"aksi offline ditolak"`, kebingungan Admin saat tutup bulan diblokir tanpa terlihat adanya antrean, dan pesan menyesatkan bila sesi habis saat antrean penuh.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Jangan simpan penolakan `LONJAKAN` sementara/online ke `DEAD_KEY` (atau hapus otomatis setelah konfirmasi sukses); periksa status `queued` sebelum mengklaim data tersimpan saat `auth-expired`; tampilkan hitungan agregat `"N antrean milik akun lain"` bagi Admin tanpa membuka isi payload sensitif.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-08` — Batas `MAX_QUEUE_SIZE = 200` & `MAX_DEAD_LETTERS = 50` Bersifat Global Per Perangkat
1. **ID temuan:** `T10-08`
2. **Nama modul:** Batas Antrean & Dead-Letter
3. **Lokasi file:** `src/utils/offlineSync.ts`
4. **Nomor baris:** `14–15, 375–377, 492–509`
5. **Nama fungsi:** `reportRejected`, `enqueue`
6. **Bukti kode:**
   ```ts
   const MAX_DEAD_LETTERS = 50;
   const MAX_QUEUE_SIZE = 200;
   // offlineSync.ts:375–377
   const combined = [entry, ...loadDeadLetters()];
   const dead = combined.slice(0, MAX_DEAD_LETTERS);
   const dropped = combined.slice(MAX_DEAD_LETTERS);
   ```
7. **Penjelasan masalah:** Kedua batas tersebut dibagi oleh seluruh akun yang memakai perangkat yang sama. Jika satu akun meninggalkan banyak item macet/karantina atau memicu 50 penolakan, akun lain dapat terblokir (`QUEUE_FULL`) atau kehilangan catatan dead-letter miliknya karena terpotong.
8. **Penyebab teknis:** Penyimpanan terpadu di satu key `localStorage` dengan pemotongan indeks global.
9. **Dampak terhadap aplikasi:** Rendah pada penggunaan tunggal, namun berisiko pada perangkat bersama di lapangan.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Terapkan peringatan dini saat antrean mencapai 80% (`>= 160`) dan pisahkan kuota/retensi dead-letter per akun.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-09` — JSON Korup di `QUEUE_KEY` / `DEAD_KEY` Diam-Diam Dianggap Kosong (`[]`)
1. **ID temuan:** `T10-09`
2. **Nama modul:** Ketahanan Penyimpanan Lokal (`localStorage`)
3. **Lokasi file:** `src/utils/offlineSync.ts`
4. **Nomor baris:** `131–139, 183–191`
5. **Nama fungsi:** `loadOfflineQueue`, `loadDeadLetters`
6. **Bukti kode:**
   ```ts
   export function loadOfflineQueue(): OfflineActionItem[] {
     try {
       const raw = localStorage.getItem(QUEUE_KEY);
       const parsed = raw ? JSON.parse(raw) : [];
       return Array.isArray(parsed) ? parsed : [];
     } catch {
       return [];
     }
   }
   ```
7. **Penjelasan masalah:** Berbeda dari `readJsonArraySafe` (`:193–203`) yang mengembalikan `{ ok: false }` (fail-safe untuk proteksi foto), `loadOfflineQueue` dan `loadDeadLetters` diam-diam mengembalikan `[]` bila JSON korup. Panggilan `enqueue()` berikutnya akan menimpa key tersebut tanpa mencadangkan string mentah maupun memberi peringatan.
8. **Penyebab teknis:** Fallback `catch` menyamakan kondisi kosong dengan kondisi korup.
9. **Dampak terhadap aplikasi:** Jika penyimpanan korup (jarang terjadi, mis. kegagalan tulis mendadak pada perangkat lawas), data antrean lama bisa hilang tanpa jejak.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Sebelum menimpa data yang gagal di-parse, salin nilai mentah ke key cadangan (mis. `air_system_offline_queue_corrupt_backup`) dan tampilkan peringatan ke pengguna.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-10` — Validasi URL di `offlineSync.ts` Lebih Longgar (`http://`) & Ketergantungan Jam Perangkat
1. **ID temuan:** `T10-10`
2. **Nama modul:** Keamanan Transport & Timestamp Klien
3. **Lokasi file:** `src/utils/offlineSync.ts`
4. **Nomor baris:** `421–427, 475, 690`
5. **Nama fungsi:** `stamp`, `sendOrQueueActionWithResult`, `flushQueue`
6. **Bukti kode:**
   ```ts
   if (!url || !/^https?:\/\//i.test(url)) { ... }
   // stamp():
   periode: payload.periode ?? context.periode,
   clientTs: payload.clientTs ?? new Date().toISOString()
   ```
7. **Penjelasan masalah:** Regex `/^https?:\/\//i` mengizinkan skema `http://` jika nilai URL tidak divalidasi oleh `isValidGasWebAppUrl` (terkait `T9-02`). Selain itu, `clientTs` bergantung pada jam perangkat; bila tanggal HP meleset jauh, validasi backdate 7 hari di server (`Code.gs`) dapat menolak aksi.
8. **Penyebab teknis:** Duplikasi pengecekan URL sederhana alih-alih memakai helper bersama `isValidGasWebAppUrl`.
9. **Dampak terhadap aplikasi:** Risiko kecil URL non-HTTPS lolos di lapisan utilitas, dan potensi penolakan aksi offline bila jam Android tidak otomatis.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Gunakan `isValidGasWebAppUrl` di `offlineSync.ts` dan beri peringatan bila selisih jam perangkat terhadap timestamp server terlalu besar saat sync.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T10-11` — Kontrol Positif Offline & Pemisahan Peran (Admin, Petugas, Pencatat)
1. **ID temuan:** `T10-11`
2. **Nama modul:** Arsitektur Offline & RBAC Lintas Peran
3. **Lokasi file:** `src/utils/offlineSync.ts` & `src/App.tsx`
4. **Nomor baris:** `offlineSync.ts:37–46, 673–677, 693–700, 779, 868–870, 906–908`; `App.tsx:2150–2161, 2782–2792, 4298–4342, 4412–4458, 5723`
5. **Nama fungsi:** `classifyOfflineOwner`, `flushOfflineActions`, `isPullApplySafe`, `handleLogout`, `rollbackOptimisticPayment`, `applySafeSaveMeterRollback`
6. **Bukti kode:**
   - **Kepemilikan & fail-closed:** `classifyOfflineOwner` (`:37–46`) hanya mengirim/menghapus antrean milik `current` user; bila `context.username` kosong, `flushQueue`, `hasPendingOfflineActions`, `clearOfflineQueue`, dan `clearOfflineDeadLetters` semuanya *fail-closed*.
   - **Anti double-flush antar-tab:** Web Locks `'air-offline-flush'` (`:675–677`).
   - **Simpan per item:** `updateQueue(new Set([item.id]))` (`:779`) mencegah pengulangan item yang sudah sukses bila tab tertutup di tengah flush.
   - **Perlindungan state lokal:** `isPullApplySafe` (`App.tsx:2150–2161`) mencegah pull latar belakang menimpa draft/pembayaran optimistik/flush aktif; `beforeunload` aktif saat `pendingSyncCount > 0` (`App.tsx:2782–2792`).
   - **Alur per peran (terverifikasi dari kode):**
     - **Pencatat:** dapat mencatat meter (`saveMeter`) dan mengajukan revisi (`submitRevisionRequest`) secara offline; diblokir dari pembayaran (`App.tsx:4563–4565`).
     - **Petugas:** dapat mencatat meter, memproses pembayaran (`processPayment` dengan rollback optimistik yang aman), dan mengajukan revisi secara offline; diblokir dari aksi Admin.
     - **Admin:** seluruh mutasi operasional didukung, dan `handleConfirmRollover` (`App.tsx:5723`) memblokir tutup periode bila masih ada antrean milik akun mana pun atau antrean karantina.
7. **Penjelasan masalah:** Tidak ada masalah — mendokumentasikan kontrol positif yang terbukti dari kode.
8. **Penyebab teknis:** Desain pertahanan berlapis pada modul sinkronisasi offline.
9. **Dampak terhadap aplikasi:** Menurunkan risiko pencampuran identitas petugas, kehilangan progres saat tab ditutup, serta penimpaan data lokal oleh sinkronisasi cloud. *(Perilaku nyata multi-perangkat dan Android 9 tetap memerlukan pengujian runtime di Tahap 15–16.)*
10. **Tingkat risiko:** **INFORMASI**
11. **Rekomendasi perbaikan:** Pertahankan kontrol ini sembari memperbaiki `T10-01` hingga `T10-10`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

# BAGIAN II — TAHAP 11: AUDIT PENYIMPANAN FOTO OFFLINE

- **Status:** **SELESAI**
- **Ringkasan Temuan:** **9 temuan** (`0 Kritis`, `0 Tinggi`, `4 Sedang`, `4 Rendah`, `1 Informasi`)

## 1. File yang Diperiksa
- `src/utils/offlinePhotoStore.ts` — **100% penuh** (`1–299`)
- `src/utils/photoLoader.ts` — **100% penuh** (`1–186`)
- `src/hooks/useResolvedMeterPhoto.ts` — **100% penuh** (`1–214`)
- `src/App.tsx` — irisan siklus hidup foto offline (`2020–2022`, `2239–2244`, `2481–2508`, `2823`, `3462`, `4165–4205`, `4248–4268`, `4590–4602`, `4692–4738`, `6040–6045`)
- Verifikasi integrasi kompresi foto via grep di `InputMeterView.tsx:239` dan `MeterRevisionModal.tsx:159`.

---

## 2. Daftar Temuan (Format 12 Kolom)

### `T11-01` — Fallback Diam-Diam ke Inline Base64 di `localStorage` Saat IndexedDB Gagal/Diblokir
1. **ID temuan:** `T11-01`
2. **Nama modul:** Penyimpanan Media Offline (`offlinePhotoStore.ts`)
3. **Lokasi file:** `src/utils/offlinePhotoStore.ts`
4. **Nomor baris:** `16–37, 48–82`
5. **Nama fungsi:** `openPhotoDb`, `saveOfflineMeterPhoto`
6. **Bukti kode:**
   ```ts
   // offlinePhotoStore.ts:53–54, 62–74
   const db = await openPhotoDb();
   if (!db) return cleanDataUrl;
   // ...
   req.onerror = () => resolve(cleanDataUrl);
   tx.onerror = () => { db.close(); resolve(cleanDataUrl); };
   tx.onabort = () => { db.close(); resolve(cleanDataUrl); };
   ```
7. **Penjelasan masalah:** Ketika IndexedDB tidak tersedia, diblokir (`onblocked`), atau gagal transaksi (mis. mode privat/incognito WebView atau ruang penuh), `saveOfflineMeterPhoto` diam-diam mengembalikan `cleanDataUrl` mentah (hingga ~546 KB karakter base64 per foto). Data tersebut lalu ditulis ke `localStorage` (`QUEUE_KEY` dan `METERS_STORAGE_KEY`). Selain itu, `openPhotoDb()` membuka koneksi DB baru pada setiap operasi tanpa pooling/retry saat `onblocked`.
8. **Penyebab teknis:** Strategi fallback defensif memilih menyimpan base64 langsung ke `localStorage` alih-alih memberi peringatan penyimpanan media offline gagal.
9. **Dampak terhadap aplikasi:** Kuota `localStorage` (~5 MB di Chrome) dapat cepat habis hanya setelah ~7–9 foto offline, memicu `QuotaExceededError` dan berpotensi menyebabkan `PHOTO_DROPPED` atau kegagalan simpan cache data meter.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Beri tahu pengguna bila IndexedDB tidak tersedia/penuh (termasuk membedakan status penyimpanan IDB vs fallback inline), batasi jumlah foto inline fallback di `localStorage`, dan pertimbangkan reuse koneksi DB tunggal.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-02` — `fetchPrivateMeterPhoto` Tanpa Timeout Internal, Tanpa Cek `res.ok`, & Tanpa Penanganan `authRequired`
1. **ID temuan:** `T11-02`
2. **Nama modul:** Pemulihan Foto Server (`photoLoader.ts`)
3. **Lokasi file:** `src/utils/photoLoader.ts`
4. **Nomor baris:** `140–185`
5. **Nama fungsi:** `fetchPrivateMeterPhoto`
6. **Bukti kode:**
   ```ts
   // photoLoader.ts:157, 164–173
   if (!url || !/^https?:\/\//i.test(url)) { ... }
   const res = await fetch(url, {
     method: 'POST',
     headers: { 'Content-Type': 'text/plain;charset=utf-8' },
     body: JSON.stringify({ action: 'getPhoto', token, fileId }),
     signal
   });
   const data = await res.json();
   if (!data || data.success === false) {
     throw new Error(data?.message || 'Gagal memuat foto meter dari server.');
   }
   ```
7. **Penjelasan masalah:**
   - Walaupun menerima `signal` opsional, tidak ada timeout internal jika pemanggil tidak menyediakan timeout (di `useResolvedMeterPhoto.ts:63`, abort hanya terjadi saat unmount/pergantian ref).
   - `res.ok` tidak diperiksa sebelum `res.json()`.
   - `data.authRequired` tidak dideteksi untuk memancarkan event `'auth-expired'`, sehingga pengguna hanya melihat pesan error umum ketika token kedaluwarsa saat membuka foto.
   - Validasi URL memakai `/^https?:\/\//i` alih-alih `isValidGasWebAppUrl`.
8. **Penyebab teknis:** Tidak ada helper fetch standar ber-timeout & handler auth bersama untuk permintaan GAS.
9. **Dampak terhadap aplikasi:** Preview foto dapat berputar (`isLoading`) lama pada koneksi seluler macet, dan sesi kedaluwarsa tidak langsung mengarahkan pengguna ke login ulang.
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Tambahkan timeout `AbortController` (mis. 20 detik), cek `res.ok`, picu `'auth-expired'` bila `data?.authRequired`, dan gunakan `isValidGasWebAppUrl`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-03` — Double-Probe URL Google Drive Publik Sebelum `getPhoto` untuk Foto `PRIVATE`
1. **ID temuan:** `T11-03`
2. **Nama modul:** Resolver Pratinjau Foto (`useResolvedMeterPhoto.ts`)
3. **Lokasi file:** `src/hooks/useResolvedMeterPhoto.ts`
4. **Nomor baris:** `23–29, 152–164, 189–205`
5. **Nama fungsi:** `useResolvedMeterPhoto`, `handleImageError`
6. **Bukti kode:**
   ```ts
   // useResolvedMeterPhoto.ts:152–164
   if (isLegacy) {
     fetchViaServer(cleanRef, true);
   } else {
     const thumb = getDriveThumbnailUrl(cleanRef, 1000);
     if (thumb) {
       phaseRef.current = 'direct0';
       setSrc(thumb);
   ```
7. **Penjelasan masalah:** Backend `Code.gs` menyimpan foto meter baru dengan akses `PRIVATE` (lihat `T4-12`). Namun untuk URL Drive penuh, `useResolvedMeterPhoto` selalu mencoba memuat 2 URL publik (`thumbnail` → `lh3`) terlebih dahulu sebelum jatuh ke endpoint terautentikasi `getPhoto`.
8. **Penyebab teknis:** Prioritas resolusi masih dioptimalkan untuk foto Drive publik lama.
9. **Dampak terhadap aplikasi:** Setiap foto Drive baru yang belum masuk `photoCache` memicu 2 request `<img>` gagal (403/404/redirect login Google) sebelum foto tampil — memperlambat pemuatan pada jaringan seluler dan menghasilkan noise error jaringan. *(Rujukan silang `T9-11`, dibahas dampaknya di Tahap 13.)*
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Utamakan `fetchViaServer` (`getPhoto`) secara langsung untuk foto Drive ketika `webAppUrl` dan `authToken` tersedia (dan hanya fallback ke URL publik jika memang ada foto publik lama).
12. **Status verifikasi:** **TERBUKTI DARI KODE** *(performa latensi aktual: PERLU PENGUJIAN RUNTIME)*

---

### `T11-04` — Pembersihan Foto Yatim Pada `executeSaveMeter` Gagal/Penuh Tertunda (Berbeda dari `executeReviseMeter`)
1. **ID temuan:** `T11-04`
2. **Nama modul:** Pembersihan Foto Offline (`App.tsx`)
3. **Lokasi file:** `src/App.tsx`
4. **Nomor baris:** `4175–4192, 4255–4268, 4298–4354, 4727–4737, 6040–6045`
5. **Nama fungsi:** `executeSaveMeter` (vs `executeReviseMeter`), `handleResetDefault`
6. **Bukti kode:**
   ```ts
   // executeSaveMeter:4265–4267 (hanya membersihkan oldFotoRef saat synced)
   if (result.status === 'synced' && shouldCleanOldPhoto && oldFotoRef && !isOfflinePhotoRefReferenced(oldFotoRef)) {
     void deleteOfflineMeterPhoto(oldFotoRef);
   }
   // Tidak ada pendingOrphanPhotoCleanupsRef.set(...) saat result.status === 'failed'
   // Bandingkan executeReviseMeter:4727–4737 yang menjadwalkan pembersihan saat 'failed'.
   ```
7. **Penjelasan masalah:** Berbeda dari `executeReviseMeter` yang mendaftarkan `resolvedFotoMeter` ke `pendingOrphanPhotoCleanupsRef` saat `result.status === 'failed'`, `executeSaveMeter` tidak langsung menghapus foto IDB baru ketika aksi gagal atau `QUEUE_FULL`. Foto tersebut tertahan di IndexedDB hingga `cleanupOrphanOfflinePhotos` dijalankan pada pull cloud berikutnya (dan telah melewati grace period 10 menit). *(Catatan minor: `clearAllOfflineMeterPhotos()` di `handleResetDefault:6044` juga dipanggil fire-and-forget tanpa `await`.)*
8. **Penyebab teknis:** Mekanisme `pendingOrphanPhotoCleanupsRef` baru diterapkan pada `executeReviseMeter`, belum di `executeSaveMeter`.
9. **Dampak terhadap aplikasi:** Penumpukan sementara file foto tak terpakai di IndexedDB bila pencatatan meter gagal berulang kali (terutama saat perangkat hampir penuh).
10. **Tingkat risiko:** **SEDANG**
11. **Rekomendasi perbaikan:** Terapkan penjadwalan `pendingOrphanPhotoCleanupsRef` yang sama pada `executeSaveMeter` untuk `result.status === 'failed'` (dan pertahankan pengecualian untuk `'rejected'` / `LONJAKAN` agar dead-letter tetap memiliki foto).
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-05` — Penutupan Koneksi IndexedDB Tidak Seragam Pada Error Handler
1. **ID temuan:** `T11-05`
2. **Nama modul:** Penyimpanan Media Offline (`offlinePhotoStore.ts`)
3. **Lokasi file:** `src/utils/offlinePhotoStore.ts`
4. **Nomor baris:** `62, 93–108`
5. **Nama fungsi:** `saveOfflineMeterPhoto`, `getOfflineMeterPhoto`
6. **Bukti kode:**
   ```ts
   // offlinePhotoStore.ts:62 (tidak memanggil db.close() langsung)
   req.onerror = () => resolve(cleanDataUrl);
   // offlinePhotoStore.ts:93–108 (tidak ada tx.onerror di getOfflineMeterPhoto)
   ```
7. **Penjelasan masalah:** `req.onerror` pada `saveOfflineMeterPhoto` me-resolve promise tanpa menutup `db` secara eksplisit (bergantung pada `tx.onerror` yang biasanya menyusul), sementara `getOfflineMeterPhoto` tidak memasang `tx.onerror` (hanya `req.onerror` dan `tx.onabort`).
8. **Penyebab teknis:** Penanganan event transaksi IndexedDB tidak seragam antar helper (berbeda dari `listOfflinePhotoKeys` yang memakai guard `settled` + `finish`).
9. **Dampak terhadap aplikasi:** Risiko kecil kebocoran handle koneksi DB atau promise menggantung pada edge-case error transaksi browser lawas.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Gunakan pola `finish()` tunggal dengan guard `settled` dan `db.close()` pada seluruh helper IndexedDB.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-06` — `photoCache` Memori Berpotensi Menahan Puluhan MB & Menggunakan Eviksi FIFO
1. **ID temuan:** `T11-06`
2. **Nama modul:** Cache Memori Foto (`photoLoader.ts`)
3. **Lokasi file:** `src/utils/photoLoader.ts`
4. **Nomor baris:** `7, 19, 150–154, 179–183`
5. **Nama fungsi:** `fetchPrivateMeterPhoto`
6. **Bukti kode:**
   ```ts
   const MAX_CACHE_ENTRIES = 60;
   // ...
   const cached = photoCache.get(cacheKey);
   if (cached) return cached; // tidak menyegarkan urutan LRU
   // ...
   if (photoCache.size >= MAX_CACHE_ENTRIES) {
     const oldestKey = photoCache.keys().next().value;
     if (oldestKey) photoCache.delete(oldestKey);
   }
   ```
7. **Penjelasan masalah:** 60 entri × hingga ~546 KB base64 dapat menahan sekitar **~32 MB** teks base64 di heap JavaScript (bahkan lebih besar untuk string UTF-16 di V8 pada kasus tertentu). Selain itu, mekanisme eviksi bersifat FIFO (bukan LRU), sehingga foto yang sering dibuka tetap tergusur jika usianya paling awal.
8. **Penyebab teknis:** `Map` dipakai tanpa batas byte total dan tanpa `delete` + `set` ulang saat cache hit.
9. **Dampak terhadap aplikasi:** Tekanan memori lebih tinggi pada perangkat Android 9 ber-RAM kecil (2–3 GB) saat Admin memeriksa banyak foto meter dalam satu sesi.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Turunkan `MAX_CACHE_ENTRIES` (mis. 20–30) atau batasi berdasarkan total ukuran byte, dan segarkan posisi entri saat cache hit untuk perilaku LRU sejati.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-07` — Kompresi Foto: Orientasi EXIF Android 9, Tidak Ada Fallback Kualitas Bertahap, & Ekstensi HEIC/AVIF
1. **ID temuan:** `T11-07`
2. **Nama modul:** Kompresi Foto Klien (`photoLoader.ts`)
3. **Lokasi file:** `src/utils/photoLoader.ts`
4. **Nomor baris:** `9, 36–134`
5. **Nama fungsi:** `compressMeterPhoto`
6. **Bukti kode:**
   ```ts
   const RASTER_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;
   // ...
   const dataUrl = canvas.toDataURL('image/jpeg', quality);
   // Jika > 400 KB langsung reject tanpa mencoba kualitas/resolusi lebih kecil.
   ```
7. **Penjelasan masalah:**
   - Pada Chrome 69–74 (Android 9 Pie, sebelum `image-orientation: from-image` aktif default di Chrome 81+), foto portrait dari kamera berpotensi tergambar miring di `<canvas>`.
   - Bila hasil kompresi `800px` / `quality 0.65` tetap > 400 KB, fungsi langsung menolak alih-alih menurunkan kualitas/resolusi secara bertahap (mis. `0.50` / `640px`).
   - Regex ekstensi mencantumkan `heic|heif|avif`, namun browser lawas (Android 9) tidak dapat mendekode format tersebut secara native lewat `<img>`.
8. **Penyebab teknis:** Satu kali encode canvas tanpa penyesuaian EXIF manual atau loop downscale adaptif.
9. **Dampak terhadap aplikasi:** Pengalaman unggah foto di Android 9 berisiko menampilkan foto terputar atau gagal pada foto kamera berdetail tinggi.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Uji rotasi foto kamera langsung di perangkat Android 9; tambahkan retry kompresi bertahap bila hasil > 400 KB; perjelas pesan error bila format HEIC/AVIF gagal didekode browser.
12. **Status verifikasi:** **PERLU PENGUJIAN RUNTIME** *(untuk orientasi EXIF & dukungan HEIC/AVIF di Android 9; batas tunggal 400 KB terbukti dari kode)*

---

### `T11-08` — Grace Period Foto Yatim Bergantung Jam Perangkat & Belum Ada Info Pemakaian Ruang Foto
1. **ID temuan:** `T11-08`
2. **Nama modul:** Pemeliharaan Foto Offline (`offlinePhotoStore.ts`)
3. **Lokasi file:** `src/utils/offlinePhotoStore.ts`
4. **Nomor baris:** `151–158, 224–235`
5. **Nama fungsi:** `parsePhotoKeyTimestamp`, `cleanupOrphanOfflineMeterPhotos`
6. **Bukti kode:**
   ```ts
   export const DEFAULT_ORPHAN_PHOTO_GRACE_MS = 10 * 60 * 1000;
   // ...
   const createdAt = parsePhotoKeyTimestamp(key);
   if (createdAt === null || now - createdAt < safeGrace) {
     return false;
   }
   ```
7. **Penjelasan masalah:** Perhitungan `now - createdAt < safeGrace` memakai jam perangkat (`Date.now()`). Bila jam meleset mundur, foto yatim tidak akan pernah terhapus sampai jam kembali maju; bila meleset maju > 10 menit, grace period efektif menjadi `0` (masih aman karena dijaga `hasInflightActions()` dan pengecekan 4 sumber referensi). Selain itu, tidak ada indikator di UI yang menampilkan jumlah/ukuran foto offline tersimpan di perangkat.
8. **Penyebab teknis:** Tidak ada sumber waktu monotonik lintas sesi serta belum ada ringkasan statistik penyimpanan media di halaman Pengaturan.
9. **Dampak terhadap aplikasi:** Rendah — hanya memengaruhi jadwal pembersihan foto yatim saat jam perangkat tidak stabil dan visibilitas penyimpanan lokal.
10. **Tingkat risiko:** **RENDAH**
11. **Rekomendasi perbaikan:** Tambahkan ringkasan jumlah/estimasi ukuran foto offline (dan tombol pembersihan yatim aman) di menu Pengaturan untuk memudahkan diagnosis di lapangan.
12. **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `T11-09` — Kontrol Positif Penyimpanan Foto Offline
1. **ID temuan:** `T11-09`
2. **Nama modul:** Arsitektur Media Offline & Keamanan Gambar
3. **Lokasi file:** `src/utils/offlinePhotoStore.ts`, `src/utils/photoLoader.ts`, `src/utils/offlineSync.ts`, `src/App.tsx`
4. **Nomor baris:** `photoLoader.ts:8, 48, 97–99, 175`; `offlineSync.ts:205–243, 303–338, 547–566, 597–600, 730–733`; `App.tsx:2481, 2484–2508, 2823, 3462`
5. **Nama fungsi:** `compressMeterPhoto`, `tryGetAllReferencedOfflinePhotoRefs`, `cleanupOrphanOfflinePhotos`, `clearPrivatePhotoCache`
6. **Bukti kode:**
   - Pemisahan biner/dataURL foto ke **IndexedDB** (`air_system_offline_media_v1`) agar `localStorage` antrean tetap ringan.
   - Kompresi klien (`800px`, JPEG `0.65`, batas keras `400 KB` / `546.140` karakter base64), menolak `image/svg+xml`, dan mengisi latar `#ffffff` untuk transparansi.
   - Regex ketat `SAFE_RETURNED_IMAGE_RE` (`photoLoader.ts:8, 175`) memvalidasi dataURL dari server sebelum disimpan/dirender.
   - Pembersihan foto yatim **fail-safe**: menolak menghapus saat `hasInflightActions()` aktif, saat JSON `localStorage` korup (`readJsonArraySafe` mengembalikan `null`), atau bila masih dirujuk di `QUEUE_KEY`, `DEAD_KEY`, `METERS_STORAGE_KEY`, atau `context.getActivePhotoRefs()`.
   - Cache foto privat memori dibersihkan saat logout (`App.tsx:2823`), logout lintas tab (`:3462`), dan saat tanpa token (`:2481`).
   - Notifikasi jelas bila foto hilang saat sinkronisasi (`offlineSync.ts:597–600, 730–733`) atau dilepas karena penyimpanan penuh (`PHOTO_DROPPED`).
7. **Penjelasan masalah:** Tidak ada masalah — mendokumentasikan kontrol positif yang terbukti dari kode.
8. **Penyebab teknis:** Desain defensif dan fail-safe pada pengelolaan media lokal.
9. **Dampak terhadap aplikasi:** Mengurangi risiko hilangnya bukti foto meter secara tak sengaja dan melindungi UI dari respons gambar tak valid. *(Pengujian kehilangan foto, kuota penuh, dan rotasi kamera tetap memerlukan pengujian runtime pada perangkat target.)*
10. **Tingkat risiko:** **INFORMASI**
11. **Rekomendasi perbaikan:** Pertahankan kontrol ini sembari menindaklanjuti `T11-01` hingga `T11-08`.
12. **Status verifikasi:** **TERBUKTI DARI KODE**
