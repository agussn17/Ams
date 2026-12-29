# Laporan Audit AMS (AIR Management System)

- Tanggal audit: 27 dan 29 Desember 2026
- Sumber: `AMS-MAIN.zip`, SHA-256 `87bf2c4ae2b82e965455ee83f8ea015c231d41bf09479b88c80942021a8baf6c`
- Sifat audit: read-only. Kode asli tidak diubah; tidak ada deploy, commit, atau akses Google Sheets.

## 1. Kesimpulan

**Aplikasi BELUM SIAP dirilis.** Ada 2 temuan kritis dan 9 tinggi yang menyangkut uang dan data. Telaah kode untuk logika utama sudah dilakukan; yang belum adalah pengujian runtime (browser, Android, Google Apps Script asli, build).

| Risiko | Jumlah |
|---|---|
| KRITIS | 2 |
| TINGGI | 9 |
| SEDANG | 16 |
| RENDAH | 10 |
| INFORMASI | 1 |

| Pertanyaan | Jawaban | Rujukan |
|---|---|---|
| Data bisa hilang? | Ya | AMS-03, 04, 07, 08, 14, 20, 36 |
| Transaksi bisa ganda / saldo salah? | ID transaksi ganda sudah dicegah, tetapi saldo tetap bisa salah | AMS-01, 02, 05 |
| Hak akses benar? | Pemeriksaan peran di backend ada pada aksi yang dibaca; ada catatan | AMS-15, 16, 30 |
| Offline dapat diandalkan? | Belum | AMS-05, 06, 07, 10, 13 |
| PWA berjalan baik? | Belum diuji di browser | AMS-10, 29 |
| Android 9 kompatibel? | Bersyarat (Chrome 111+), belum diuji di perangkat | AMS-18 |
| Siap rilis? | Belum | |

**Prioritas sebelum rilis:** AMS-01, 02, 06, 03, 04, 05, 07, lalu 08-11.

## Status perbaikan (29 Desember 2026)

Temuan dan nomor baris di laporan ini merujuk pada kode **asli**. Perbaikan ada di `AMS-diperbaiki.zip`; belum di-deploy.

| ID | Perbaikan | Hasil simulasi |
|---|---|---|
| AMS-01 | Retry pembayaran hanya mengubah saldo jika ada penanda penulisan terputus | Lolos |
| AMS-02 | Saldo/meter awal yang tidak diubah mengikuti server; perubahan dari data lama ditolak | Lolos |
| AMS-03 | Tagihan meter yang terputus dipulihkan saat retry | Lolos |
| AMS-04 | Revisi/reset memeriksa periode dan bacaan meter | Lolos (fungsi pemeriksa) |
| AMS-05 | Rekonsiliasi ditolak bila total kas sudah berubah | Lolos |
| AMS-06 | Item yang gagal 3 kali dipindah ke belakang antrean, tidak dibuang | Lolos |

API_VERSION dan REQUIRED_API_VERSION dinaikkan ke 3. AMS-07 sampai AMS-38 belum diperbaiki.

## 2. Status 17 tahap

| Tahap | Lingkup | Status |
|---|---|---|
| 1 | Inventarisasi | Selesai |
| 2 | Autentikasi & keamanan | Selesai (statis) |
| 3 | Api.gs | Selesai (statis) |
| 4 | Code.gs | Selesai (statis; blok konstanta awal tidak ditelaah) |
| 5 | Setup.gs | Selesai (statis) |
| 6 | Migrasi.gs | Selesai (statis) |
| 7 | Google Sheets & integritas | Selesai dari kode; sheet asli belum diperiksa |
| 8 | Modul bisnis | Selesai untuk logika utama |
| 9 | Frontend React | Logika utama selesai; markup tampilan tidak per baris |
| 10 | Offline & sinkronisasi | Selesai (statis + simulasi) |
| 11 | Foto offline | Selesai (statis) |
| 12 | PWA & Android | Statis saja; uji perangkat belum |
| 13 | Performa & stabilitas | Statis saja; pengukuran belum |
| 14 | Keamanan lanjutan | Statis saja; uji penetrasi belum |
| 15 | Pengujian | Sebagian: test lewat pengganti vitest; type-check dan build belum |
| 16 | Integrasi sistem | Statis + simulasi; end-to-end belum |
| 17 | Laporan final | Selesai untuk audit statis; menunggu hasil uji runtime |

## 3. File yang diperiksa

"Dibaca" berarti baris logika non-komentar ditelaah; markup JSX disaring.

| Status | File |
|---|---|
| Dibaca | Semua file .gs; offlineSync, offlinePhotoStore, auth, periodReports, bulkParser, photoLoader; hooks; sw.js, manifest, init.js, index.html, main.tsx, vite.config, package.json, tsconfig, ci.yml, _headers |
| Logika utama dibaca, sebagian file tidak | App.tsx, formatters, sheetGenerator, pdfGenerator, semua view utama, SyncModal, modal revisi/rekonsiliasi/rollover, coreLogic.test.ts (dijalankan) |
| Hanya disaring per kata kunci | Modal struk/cetak/log/konfirmasi/toast/panduan, Header, Navigation, ThemeContext, ThemeSwitcher, AppsScriptHubView, types, appsScriptCode, README |
| Belum | index.css, bun.lock, ikon dan gambar, sebagian file public |

### Inventaris

| Kelompok | Isi |
|---|---|
| Backend | Api.gs (5.136 baris), Code.gs (3.319), Setup.gs (791), Migrasi.gs (409) |
| Frontend | React + TypeScript; App.tsx 6.884 baris (sangat besar, sulit dirawat) |
| Sheet | SETTING, DATA PELANGGAN, INPUT METER, PEMBAYARAN, RIWAYAT PEMBAYARAN, LAPORAN, DASHBOARD, USERS, AUDIT_LOG, PENGAJUAN_REVISI, ARSIP METER/PELANGGAN/TRANSAKSI |
| Duplikasi fungsi .gs | Tidak ada nama fungsi ganda (pencarian deklarasi tingkat atas) |
| Fungsi tak terpakai, dependensi rentan | Belum diverifikasi |

## 4. Ringkasan temuan

| ID | Risiko | Modul | Temuan |
|---|---|---|---|
| AMS-01 | KRITIS | Pembayaran | Kirim ulang pembayaran lama bisa menghapus tagihan baru |
| AMS-02 | KRITIS | Data Pelanggan | Edit pelanggan dari layar lama menimpa hasil pembayaran |
| AMS-03 | TINGGI | Input Meter | Gagal di tengah penyimpanan meter, lalu retry, membuat tagihan tidak masuk |
| AMS-04 | TINGGI | Revisi Meter / Offline | Reset/revisi meter yang tertunda bisa menimpa bacaan baru atau periode baru |
| AMS-05 | TINGGI | Rekonsiliasi Kas / Offline | Rekonsiliasi offline menghitung selisih saat terkirim, bukan saat kas dihitung |
| AMS-06 | TINGGI | Sinkronisasi Offline | Satu aksi bermasalah menahan seluruh antrean selamanya |
| AMS-07 | TINGGI | Dead Letter | Aksi yang ditolak hanya bisa dihapus, dan dibatasi 50 |
| AMS-08 | TINGGI | Tutup Periode / Arsip | Arsip lama dipakai ulang bila tutup periode diulang |
| AMS-09 | TINGGI | Backup dan Restore | Tidak ada backup terjadwal dan tidak ada fungsi restore |
| AMS-10 | TINGGI | Login Offline / PWA | Setelah logout, login offline tidak mungkin |
| AMS-11 | TINGGI | Integritas Database | Banyak penulisan bertahap tanpa rollback |
| AMS-12 | SEDANG | Pembayaran | Kembalian dan nominal dari server diabaikan |
| AMS-13 | SEDANG | Sinkronisasi Offline | Aksi online baru mendahului antrean lama |
| AMS-14 | SEDANG | Foto Meter | Foto lokal dihapus walaupun upload ke Drive gagal |
| AMS-15 | SEDANG | Pengajuan Revisi | Persetujuan tidak memeriksa data sudah berubah; "data lama" berasal dari HP pemohon |
| AMS-16 | SEDANG | Login | Pembatas login bisa dipakai mengunci semua pengguna |
| AMS-17 | SEDANG | Password | Hash password server relatif lemah |
| AMS-18 | SEDANG | Android 9 | Target build JavaScript tidak sejalan dengan syarat CSS Tailwind v4 |
| AMS-19 | SEDANG | Reset (menu Sheet) | Reset total menghapus USERS, AUDIT_LOG, arsip, dan foto arsip |
| AMS-20 | SEDANG | Reset (aplikasi) | Reset menghapus antrean semua akun di perangkat |
| AMS-21 | SEDANG | Migrasi | Migrasi berjalan tanpa LockService |
| AMS-22 | SEDANG | Tutup Periode / Offline | Antrean di HP lain tidak diketahui saat tutup periode |
| AMS-23 | SEDANG | Ganti Data Master | Pemeriksaan versi bersifat opsional dan aksi massal boleh diantrekan |
| AMS-24 | RENDAH | Revisi Pembayaran | Perubahan nama kasir masuk audit log tetapi tidak disimpan |
| AMS-25 | RENDAH | Audit Log | Kegagalan audit diabaikan; login tidak diaudit |
| AMS-26 | RENDAH | Google Sheets | Proteksi sheet hanya peringatan |
| AMS-27 | RENDAH | Sesi | Logout saat offline tidak mencabut token server |
| AMS-28 | RENDAH | Keamanan Klien | Token sesi dan hash password offline disimpan di localStorage |
| AMS-29 | RENDAH | PWA | Aset lama menumpuk, navigasi tanpa batas waktu, PDF/Excel tidak di-precache |
| AMS-30 | RENDAH | Hak Akses Data | Pencatat menerima tunggakan semua pelanggan |
| AMS-31 | RENDAH | Deployment | Header keamanan hanya berlaku pada hosting yang membaca _headers |
| AMS-32 | RENDAH | Input Meter | Meter desimal bisa menghasilkan tagihan pecahan |
| AMS-33 | INFORMASI | Build | Kode backend ikut dalam bundle frontend |
| AMS-34 | SEDANG | Laporan | Laporan bulan lama hasil rekonstruksi bisa menandai penunggak sebagai LUNAS |
| AMS-35 | SEDANG | Backup / Ekspor | Cadangan JSON dan ekspor hanya berisi transaksi sekitar 3 bulan |
| AMS-36 | SEDANG | Reset (aplikasi) | Reset dari aplikasi juga menghapus semua sheet arsip dan foto arsip |
| AMS-37 | RENDAH | Input Meter | Koreksi cepat melewati alasan revisi |
| AMS-38 | SEDANG | Kirim ke Spreadsheet | Perangkat dengan data lama bisa menghidupkan kembali transaksi |

## 5. Detail temuan

### AMS-01 — Kirim ulang pembayaran lama bisa menghapus tagihan baru

| Item | Isi |
|---|---|
| Risiko | **KRITIS** |
| Modul | Pembayaran |
| Lokasi | `Code.gs` baris 1145-1156 |
| Fungsi | prosesPembayaran |
| Masalah | Saat nomor transaksi sudah ada, server menganggap saldo belum dipotong jika saldo = sisa + nominal lama, lalu memotong lagi. |
| Penyebab teknis | Kondisi "penulisan sebagian" ditebak dari kesamaan angka, bukan dari penanda bahwa saldo sudah diperbarui. |
| Dampak | Tagihan baru hilang tanpa jejak di riwayat. Syarat: respons pembayaran hilang atau antre ulang, lalu muncul tagihan yang membuat saldo sama persis. Dengan tarif tetap, angka kembar mudah terjadi. |
| Rekomendasi | Simpan status "saldo sudah diterapkan" per transaksi. Jangan mengubah saldo pada jalur retry berdasarkan kesamaan angka. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S1: bayar 190.000 (saldo 0), catat meter (tagihan 190.000), kirim ulang transaksi yang sama. Saldo menjadi 0.**

**Bukti kode**

```js
 1145          if (existingMethod !== "DIBATALKAN" && existingCustId) {
 1146            var pelRetry = cariPelangganSaldo(ss, existingCustId);
 1147            if (pelRetry) {
 1148              if (pelRetry.saldo === existingRem + existingAmt) {
 1149                sheetPelanggan.getRange(pelRetry.row, 4).setValue(existingRem);
 1150                sheetPelanggan.getRange(pelRetry.row, 5).setValue(existingRem > 0 ? "BELUM LUNAS" : "LUNAS");
 1151                SpreadsheetApp.flush();
 1152              } else {
 1153                var expectedStatusRetry = pelRetry.saldo > 0 ? "BELUM LUNAS" : "LUNAS";
 1154                sheetPelanggan.getRange(pelRetry.row, 5).setValue(expectedStatusRetry);
 1155              }
 1156            }
```

### AMS-02 — Edit pelanggan dari layar lama menimpa hasil pembayaran

| Item | Isi |
|---|---|
| Risiko | **KRITIS** |
| Modul | Data Pelanggan |
| Lokasi | `Api.gs` baris 2525-2526, 2566-2571 |
| Fungsi | updateCustomerApi (dipanggil App.tsx:4379-4383) |
| Masalah | Aplikasi selalu mengirim `tunggakan` (angka saat layar dimuat), walaupun admin hanya mengganti nama. Server menulisnya apa adanya. |
| Penyebab teknis | Tidak ada pemeriksaan versi data pada `updateCustomer`. Aksi ini juga boleh masuk antrean offline. |
| Dampak | Pembayaran yang sudah diterima kembali menjadi tunggakan. Pelanggan ditagih dua kali. |
| Rekomendasi | Kirim hanya field yang benar-benar diubah, wajibkan expectedDataVersion, dan jangan antrekan perubahan saldo. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S3: bayar 100.000 (saldo 0), lalu ganti nama dengan tunggakan lama 100.000. Saldo kembali 100.000.**

**Bukti kode**

```js
 2525        var nextTunggakan = data.tunggakan !== undefined ? Math.max(0, Number(data.tunggakan) || 0) : before.tunggakan;
 2526        var deltaTunggakan = nextTunggakan - before.tunggakan;
   ...
 2566        if (data.tunggakan !== undefined) {
 2567          sheetPelanggan.getRange(row, 4).setValue(nextTunggakan);
 2568          if (sheetInputUpd && hasMeterKini && inputTargetRow !== -1 && deltaTunggakan !== 0) {
 2569            sheetInputUpd.getRange(inputTargetRow, 8).setValue(oldTunggakanLalu + deltaTunggakan);
 2570          }
 2571        }
```

`src/App.tsx`:
```js
 4379      const result = await sendOrQueueActionWithResult(syncConfig.webAppUrl, currentUser?.token, {
 4380        action: 'updateCustomer', id: normalizedCustomer.id, nama: normalizedCustomer.nama,
 4381        meterAwal: normalizedCustomer.meterAwal, tunggakan: normalizedCustomer.tunggakan, status: normalizedCustomer.status,
 4382        alasan: cleanAlasan
 4383      });
```

### AMS-03 — Gagal di tengah penyimpanan meter, lalu retry, membuat tagihan tidak masuk

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Input Meter |
| Lokasi | `Code.gs` baris 638-645, 657-667 |
| Fungsi | catatMeterPelanggan |
| Masalah | Meter ditulis lebih dulu, saldo pelanggan belakangan. Retry melihat meter sudah terisi dan langsung menjawab "sukses" tanpa memperbaiki saldo. |
| Penyebab teknis | Tidak ada rollback dan jalur `alreadyProcessed` tidak memeriksa saldo. |
| Dampak | Pemakaian tercatat tetapi tagihan tidak pernah ditagih. |
| Rekomendasi | Jadikan penulisan meter dan saldo satu operasi yang bisa dipulihkan; pada retry, rekonsiliasi saldo. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S2: tulis saldo dibuat gagal, lalu retry. Jawaban success, meter 110, tunggakan 0.**

**Bukti kode**

```js
  638    var sudahInput = meterTercatat !== "" && meterTercatat !== null;
  639    if (sudahInput) {
  640      if (Number(meterTercatat) === meterKini) {
  641        var existingPemakaian = Math.max(0, meterKini - meterLalu);
  642        if (saveMeterCache && saveMeterCacheKey) {
  643          try {
  644            saveMeterCache.put(
  645              saveMeterCacheKey,
   ...
  657        return {
  658          success: true,
  659          alreadyProcessed: true,
  660          id: idPelanggan,
  661          nama: nama,
  662          meterLalu: meterLalu,
  663          meterKini: meterKini,
  664          pemakaian: existingPemakaian,
  665          pesan: "Meter " + nama + " sudah tercatat sebelumnya."
  666        };
  667      }
```

### AMS-04 — Reset/revisi meter yang tertunda bisa menimpa bacaan baru atau periode baru

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Revisi Meter / Offline |
| Lokasi | `Api.gs` baris 327-350 |
| Fungsi | doPost: reviseMeter, resetMeter (App.tsx:5103, 5266) |
| Masalah | `resetMeter` tidak punya actionId, periode, atau bacaan yang dituju. `reviseMeter` tidak memeriksa periode, berbeda dengan `saveMeter`. |
| Penyebab teknis | Perintah dijalankan terhadap isi sheet saat diterima, bukan saat dibuat. |
| Dampak | Bacaan baru terhapus dan tagihannya hilang, atau revisi bulan lalu masuk ke bulan baru. |
| Rekomendasi | Sertakan periode, nilai meter yang diharapkan, dan actionId; tolak jika tidak cocok. Jangan antrekan reset. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S5: reset lama dikirim ulang setelah bacaan baru. Tagihan 228.000 menjadi 0.**

**Bukti kode**

```js
  327      } else if (action === "reviseMeter") {
  328        var authRev = requireAuth(token, "admin");
  329        if (!authRev.ok) {
  330          res = authRev.response;
  331        } else {
  332          activeSession = authRev.session;
  333          var targetMeterBaru = data.meterKiniBaru !== undefined ? data.meterKiniBaru : data.meterKini;
  334          res = revisiMeterPelanggan(
  335            data.id,
  336            Number(targetMeterBaru),
  337            data.alasan || data.reason || "",
  338            authRev.session.namaLengkap || data.petugas || "Admin Web",
  339            data.meterLalu,
  340            data.actionId,
  341            data.fotoMeter,
  342            data.konfirmasiLonjakan === true
  343          );
  344        }
  345      } else if (action === "resetMeter") {
  346        var authReset = requireAuth(token, "admin");
  347        activeSession = authReset.ok ? authReset.session : null;
  348        res = authReset.ok
  349          ? batalCatatMeter(data.id, data.alasan || data.reason || "")
  350          : authReset.response;
```

### AMS-05 — Rekonsiliasi offline menghitung selisih saat terkirim, bukan saat kas dihitung

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Rekonsiliasi Kas / Offline |
| Lokasi | `Code.gs` baris 2336-2346 |
| Fungsi | rekonsiliasiKas (App.tsx:6096-6105) |
| Masalah | Yang dikirim hanya target kas. Selisih dihitung server memakai transaksi yang mungkin masuk sesudahnya. |
| Penyebab teknis | Aksi rekonsiliasi boleh masuk antrean offline tanpa snapshot total kas. |
| Dampak | Penyesuaian kas salah dan tidak bisa dibatalkan (entri PENYESUAIAN ditolak saat pembatalan). |
| Rekomendasi | Wajibkan online (allowQueue: false) atau kirim total tercatat yang diharapkan dan tolak bila berbeda. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S4: kas dihitung saat tercatat 100.000; dikirim setelah tercatat 300.000. Selisih -200.000 dicatat.**

**Bukti kode**

```js
 2336    var totalKasTercatat = 0;
 2337    for (var i = 1; i < data.length; i++) {
 2338      var method = String(data[i][6] || "").trim().toUpperCase();
 2339      var txMonthKey = getTxMonthKeySheet(data[i][1], data[i][0]);
 2340      if (method !== "DIBATALKAN" && method !== "REVISI METER" && method !== "REVISI PEMBAYARAN" &&
 2341          (!sumMonthKey || txMonthKey === sumMonthKey)) {
 2342        totalKasTercatat += Number(data[i][4]) || 0;
 2343      }
 2344    }
 2346    var selisih = targetKas - totalKasTercatat;
```

### AMS-06 — Satu aksi bermasalah menahan seluruh antrean selamanya

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Sinkronisasi Offline |
| Lokasi | `src/utils/offlineSync.ts` baris 987-989 |
| Fungsi | flushQueue |
| Masalah | Jawaban `retryable` menghentikan antrean tanpa hitungan percobaan, tanpa backoff, tanpa dead letter. Server memberi `retryable: true` untuk SEMUA exception (Api.gs:521-528). |
| Penyebab teknis | Urutan FIFO tanpa batas percobaan untuk kegagalan level aplikasi. |
| Dampak | Pembayaran dan bacaan meter di belakangnya tidak pernah terkirim. |
| Rekomendasi | Batasi percobaan, pindahkan ke karantina, dan bedakan error sementara dari error permanen di server. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S6: item pertama selalu retryable; 10 kali flush, 3 item tetap di antrean, 0 dead letter.**

**Bukti kode**

```js
  987      if (!data || data.success !== false || data.retryable) {
  988        break; // respons tidak valid / server sibuk: urutan tetap dijaga
  989      }
```

`Api.gs`:
```js
  521    } catch (err) {
  522      console.error(err);
  523      return ContentService.createTextOutput(JSON.stringify({
  524        success: false,
  525        status: "error",
  526        retryable: true,
  527        message: "Terjadi kesalahan internal pada server."
  528      })).setMimeType(ContentService.MimeType.JSON);
```

### AMS-07 — Aksi yang ditolak hanya bisa dihapus, dan dibatasi 50

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Dead Letter |
| Lokasi | `src/utils/offlineSync.ts` baris 430-432 |
| Fungsi | reportRejected; banner App.tsx:6736-6748 |
| Masalah | Tidak ditemukan tombol kirim ulang atau ekspor (kecuali konfirmasi lonjakan). Tombol "Tarik Ulang Data Server" menghapus daftar. Entri ke-51 dan seterusnya dibuang. |
| Penyebab teknis | Dead letter diperlakukan sebagai notifikasi, bukan data transaksi. |
| Dampak | Uang tunai yang sudah diterima atau foto/angka meter bisa hilang dari sistem. |
| Rekomendasi | Sediakan lihat rinci, ekspor, dan kirim ulang; jangan membuang entri otomatis. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S7: 60 pembayaran ditolak; hanya 50 tersisa.**

**Bukti kode**

```js
  430    const combined = [entry, ...loadDeadLetters()];
  431    const dead = combined.slice(0, MAX_DEAD_LETTERS);
  432    const dropped = combined.slice(MAX_DEAD_LETTERS);
```

`src/App.tsx`:
```js
 6739                    requestConfirm(
 6740                      'Konfirmasi Hapus Daftar Aksi Ditolak',
 6741                      `Tindakan ini akan menghapus ${deadItems.length || deadLetterCount} catatan aksi offline yang ditolak (beserta foto yatim terkait) lalu menarik ula...
 6742                      () => {
 6743                        clearOfflineDeadLetters();
 6744                        setDeadLetterCount(getDeadLetterCountForCurrentUser());
 6745                        void pullLatestDataFromCloud({ force: true, silent: false });
 6746                      },
 6747                      'Hapus & Tarik Ulang',
 6748                      true
```

### AMS-08 — Arsip lama dipakai ulang bila tutup periode diulang

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Tutup Periode / Arsip |
| Lokasi | `Code.gs` baris 2475-2479, 2489, 2554 |
| Fungsi | arsipkanPeriode, eksekusiTutupPeriode |
| Masalah | Jika sheet arsip sudah ada (misalnya dari percobaan yang gagal), arsip dilewati, lalu data berjalan tetap dikosongkan. Tidak ada backup Drive sebelum tutup periode. |
| Penyebab teknis | Keberadaan sheet dianggap sama dengan arsip yang lengkap. |
| Dampak | Transaksi/bacaan yang masuk setelah percobaan gagal tidak ada di arsip; referensi foto hilang. |
| Rekomendasi | Buat backup sebelum tutup periode; tulis ulang/verifikasi arsip; beri penanda selesai. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2475    for (var p = 0; p < pairs.length; p++) {
 2476      var src = ss.getSheetByName(pairs[p][0]);
 2477      var arsipName = pairs[p][1].slice(0, 99);
 2478      if (!src || ss.getSheetByName(arsipName)) continue;
 2479      var copy = src.copyTo(ss);
   ...
 2489    if (srcRiwayat && !ss.getSheetByName(arsipTxName) && srcRiwayat.getLastRow() >= 1) {
   ...
 2554    arsipkanPeriode(ss, currentPeriod);
```

### AMS-09 — Tidak ada backup terjadwal dan tidak ada fungsi restore

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Backup dan Restore |
| Lokasi | `Code.gs` baris 2517-2525 |
| Fungsi | eksekusiTutupPeriode (juga seluruh *.gs) |
| Masalah | Backup hanya dibuat saat reset, ganti data master, dan migrasi. Pencarian `ScriptApp`, `newTrigger`, dan fungsi restore umum tidak menemukan apa pun. |
| Penyebab teknis | Pemulihan sepenuhnya manual dan belum didokumentasikan sebagai prosedur. |
| Dampak | Kerusakan data harian sulit dipulihkan. |
| Rekomendasi | Pasang backup harian terjadwal dan uji prosedur restore sebelum rilis. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2517  function eksekusiTutupPeriode(expectedPeriod, requestedPeriod, fromApi) {
 2518    var ss = SpreadsheetApp.getActiveSpreadsheet();
 2519    var sheetPelanggan = ss.getSheetByName("DATA PELANGGAN");
 2520    var sheetInput = ss.getSheetByName("INPUT METER");
 2521    var sheetSetting = ss.getSheetByName("SETTING");
 2523    if (!sheetPelanggan || !sheetInput || !sheetSetting) {
 2524      throw new Error("Sheet SETTING, DATA PELANGGAN, atau INPUT METER tidak ditemukan!");
 2525    }
```

### AMS-10 — Setelah logout, login offline tidak mungkin

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Login Offline / PWA |
| Lokasi | `src/App.tsx` baris 2980-2983, 2995, 3012 |
| Fungsi | performSessionExit |
| Masalah | Daftar pengguna lokal (beserta hash) ikut dihapus, padahal login offline membaca daftar itu (LoginView.tsx:62-75). Sesi 24 jam habis (auth-expired) juga lewat jalur ini. |
| Penyebab teknis | Pembersihan data sesi menghapus kredensial offline. |
| Dampak | Petugas lapangan tanpa sinyal tidak bisa bekerja setelah logout. |
| Rekomendasi | Putuskan kebijakannya: pertahankan verifier offline (maks 7 hari) atau hapus fitur dan informasikan petugas. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2980        [
 2981          STORAGE_KEY_CURRENT_USER,
 2982          STORAGE_KEY_USERS,
 2983          STORAGE_KEY_CUSTOMERS,
   ...
 2995        ].forEach(key => localStorage.removeItem(key));
   ...
 3012      setUsers([]);
```

`src/components/LoginView.tsx`:
```js
   62      const target = localUsers.find(
   63        (u) => u.username.trim().toLowerCase() === cleanUser.toLowerCase()
   64      );
   65      if (!target) return null;
   66      if (enforceOnlineGrace) {
   67        const lastOnlineRaw = typeof target.lastOnlineLoginAt === 'string' ? target.lastOnlineLoginAt.trim() : '';
   68        const lastOnlineTime = lastOnlineRaw ? new Date(lastOnlineRaw).getTime() : NaN;
   69        const maxGraceMs = 7 * 24 * 60 * 60 * 1000;
   70        if (!Number.isFinite(lastOnlineTime) || Date.now() - lastOnlineTime > maxGraceMs) {
   71          return null;
   72        }
   73      }
   74      const isMatch = await verifyLocalUserPassword(rawPass, target);
   75      if (!isMatch) return null;
```

### AMS-11 — Banyak penulisan bertahap tanpa rollback

| Item | Isi |
|---|---|
| Risiko | **TINGGI** |
| Modul | Integritas Database |
| Lokasi | `Code.gs` baris 1252-1268, 1272, 1287 |
| Fungsi | prosesPembayaran (juga catatMeter, revisiMeter, add/deleteCustomer, rekonsiliasi, rollover) |
| Masalah | Rollback hanya ada di revisi bayar, batal bayar, dan ganti data master. Pembayaran menulis RIWAYAT, PEMBAYARAN, lalu saldo. Bila exception, dataVersion juga tidak dinaikkan (Api.gs:487-492). |
| Penyebab teknis | Google Sheets tidak transaksional dan tidak ada jurnal operasi. |
| Dampak | Transaksi tercatat sebagian; perangkat lain tidak menarik data. |
| Rekomendasi | Tulis jurnal status per operasi, pulihkan otomatis, dan naikkan versi juga saat gagal. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 1252    sheetRiwayat.appendRow([
 1253      amanSel_(noTransaksi),
 1254      tanggalFormat,
 1255      amanSel_(idPelanggan),
 1256      amanSel_(nama),
 1257      diterapkan,
 1258      sisaTunggakan,
 1259      metodeValid,
 1260      amanSel_(kasirNama),
 1261      serverTs,
 1262      clientTsStr,
 1263      amanSel_(catatanCol),
 1264      amanSel_(String(kasirUsername || ""))
 1265    ]);
 1266    var lastRiwayatRow = sheetRiwayat.getLastRow();
 1267    sheetRiwayat.getRange(lastRiwayatRow, 2).setNumberFormat("@").setValue(tanggalFormat);
 1268    sheetRiwayat.getRange(lastRiwayatRow, 9, 1, 2).setNumberFormat("@").setValues([[serverTs, clientTsStr]]);
   ...
 1272      sheetPembayaran.appendRow([
   ...
 1287    sheetPelanggan.getRange(pRow, 4, 1, 2).setValues([[sisaTunggakan, nextCustStatus]]);
```

### AMS-12 — Kembalian dan nominal dari server diabaikan

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Pembayaran |
| Lokasi | `src/utils/offlineSync.ts` baris 743-755 |
| Fungsi | sendOrQueueActionWithResult |
| Masalah | Server memotong maksimal sebesar saldo dan mengirim `kembalian` (Code.gs:1233-1235), tetapi klien hanya membaca status. Struk memakai angka layar. |
| Penyebab teknis | Hasil fungsi hanya berisi status. |
| Dampak | Jika saldo di server lebih kecil (sudah dibayar sebagian di HP lain), kas fisik dan struk berbeda dari catatan. |
| Rekomendasi | Teruskan jumlahBayar/kembalian/sisa dari server ke UI dan struk. (Struk antrean sudah diberi label STRUK SEMENTARA.) |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  743      if (data && data.success === true) {
  744        if (sentOfflinePhotoRef) {
  745          deleteUnreferencedPhotos([sentOfflinePhotoRef]);
  746        }
  747        if (typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion)) {
  748          context.onDataVersion?.(data.dataVersion);
  749        }
  750        dispatchPhotoWarning(stamped, data.photoWarning);
  751        return {
  752          status: 'synced',
  753          ok: true,
  754          queued: false
  755        };
```

`Code.gs`:
```js
 1233    var diterapkan = Math.min(diterima, tunggakanAwal);
 1234    var kembalian = diterima - diterapkan;
 1235    var sisaTunggakan = tunggakanAwal - diterapkan;
```

### AMS-13 — Aksi online baru mendahului antrean lama

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Sinkronisasi Offline |
| Lokasi | `src/utils/offlineSync.ts` baris 697-701 |
| Fungsi | sendOrQueueActionWithResult |
| Masalah | Selama online, aksi langsung dikirim walaupun antrean masih berisi aksi sebelumnya. |
| Penyebab teknis | Urutan FIFO hanya berlaku di dalam flush. |
| Dampak | Pembayaran bisa diproses sebelum bacaan meter yang membentuk tagihannya. |
| Rekomendasi | Kuras antrean dulu, atau antrekan aksi baru di belakang. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
  697    if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) {
  698      return enqueue();
  699    }
  701    inflightActionCount++;
```

### AMS-14 — Foto lokal dihapus walaupun upload ke Drive gagal

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Foto Meter |
| Lokasi | `src/utils/offlineSync.ts` baris 968-973, 977 |
| Fungsi | flushQueue (juga 743-750) |
| Masalah | Server menjawab success + `photoWarning` saat Drive gagal (Code.gs:749-751); klien tetap menghapus foto. |
| Penyebab teknis | Penghapusan hanya melihat `success`. |
| Dampak | Bukti foto hilang permanen. |
| Rekomendasi | Jangan hapus foto bila ada photoWarning; sediakan upload ulang. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  968      if (data && data.success === true) {
  969        synced++;
  970        updateQueue(new Set([item.id])); // simpan per item agar aman bila tab tertutup di tengah jalan
  971        if (sentOfflinePhotoRef) {
  972          deleteUnreferencedPhotos([sentOfflinePhotoRef]);
  973        }
   ...
  977        dispatchPhotoWarning(item.payload, data.photoWarning);
```

### AMS-15 — Persetujuan tidak memeriksa data sudah berubah; "data lama" berasal dari HP pemohon

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Pengajuan Revisi |
| Lokasi | `Api.gs` baris 4249-4261, 4086-4087 |
| Fungsi | approveRevisionRequestApi_, submitRevisionRequestApi_ |
| Masalah | Persetujuan langsung menerapkan dataBaru. dataLama tidak dibaca ulang dari sheet, dan konfirmasi lonjakan dipaksa true. |
| Penyebab teknis | Tidak ada perbandingan dengan kondisi terkini. |
| Dampak | Koreksi terbaru tertimpa; log "sebelum" bisa dipalsukan. |
| Rekomendasi | Server menyimpan snapshot sendiri dan menolak bila sudah berubah. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 4249      if (existingObj.tipe === "REVISI_METER") {
 4250        var targetMeter = newData.meterKini !== undefined ? Number(newData.meterKini) : Number(newData.meterKiniBaru);
 4251        var targetMeterLalu = newData.meterLalu !== undefined ? Number(newData.meterLalu) : undefined;
 4252        execRes = revisiMeterPelanggan(
 4253          existingObj.targetId,
 4254          targetMeter,
 4255          combinedReason,
 4256          adminName,
 4257          targetMeterLalu,
 4258          idAjuan,
 4259          undefined,
 4260          true
 4261        );
   ...
 4086    var dataLama = stripDataImages_(safeParseJsonObj_(data && data.dataLama));
 4087    var dataBaru = stripDataImages_(safeParseJsonObj_(data && data.dataBaru));
```

### AMS-16 — Pembatas login bisa dipakai mengunci semua pengguna

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Login |
| Lokasi | `Api.gs` baris 1005-1007, 1083-1089 |
| Fungsi | cekRateLimitGlobalLogin_, recordLoginFailure_ |
| Masalah | 30 kegagalan per menit dari siapa pun memblokir login seluruh pengguna; 5 kegagalan mengunci satu username. Penghitung tidak dikunci (login di luar LockService). |
| Penyebab teknis | Kunci berbasis kuota global dan username saja. |
| Dampak | Penyerang yang tahu URL /exec bisa mencegah admin masuk; percobaan paralel bisa lolos hitungan. |
| Rekomendasi | Perketat penguncian penghitung, pantau lonjakan, rahasiakan URL. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
 1005  var GLOBAL_LOGIN_RATE_KEY = "AIR_LOGIN_GLOBAL_RATE";
 1006  var GLOBAL_LOGIN_MAX_PER_WINDOW = 30;
 1007  var GLOBAL_LOGIN_WINDOW_SECONDS = 60;
   ...
 1083      if (state.tier > 0 || nextCount >= LOGIN_MAX_FAILED_ATTEMPTS) {
 1084        var stepIdx = Math.min(state.tier, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
 1085        waitSeconds = LOGIN_LOCKOUT_STEPS_SECONDS[stepIdx];
 1086        lockedUntil = nowMs + waitSeconds * 1000;
 1087        nextTier = Math.min(state.tier + 1, LOGIN_LOCKOUT_STEPS_SECONDS.length - 1);
 1088        nextCount = 0;
 1089      }
```

### AMS-17 — Hash password server relatif lemah

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Password |
| Lokasi | `Api.gs` baris 854-855, 899-902, 956-958 |
| Fungsi | hashPasswordSaltedGas_, verifyPasswordGas |
| Masalah | HMAC-SHA256 berulang 3.000 kali (berlabel pbkdf2 tetapi bukan PBKDF2 standar); format lama SHA-256 tanpa salt masih diterima. Minimal hanya 8 karakter. |
| Penyebab teknis | Batas waktu eksekusi GAS. |
| Dampak | Jika sheet USERS bocor, password lebih mudah ditebak. |
| Rekomendasi | Wajibkan password kuat, migrasikan hash lama, batasi akses spreadsheet. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  854  var PASSWORD_HASH_PREFIX = "pbkdf2_sha256$";
  855  var PASSWORD_HASH_ITERATIONS = 3000;
   ...
  899    for (var i = 0; i < iter; i++) {
  900      var mac = Utilities.computeHmacSha256Signature(state, passwordStr);
  901      state = bytesToHexLower_(mac);
  902    }
   ...
  956    if (stored.indexOf("sha256:") === 0) {
  957      return constantTimeEquals_(sha256PrefixedGas_(candidate), stored.toLowerCase());
  958    }
```

### AMS-18 — Target build JavaScript tidak sejalan dengan syarat CSS Tailwind v4

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Android 9 |
| Lokasi | `vite.config.ts` baris 214; `package.json` (tailwindcss ^4.3.3) |
| Fungsi | build.target |
| Masalah | JavaScript ditargetkan chrome69, tetapi Tailwind v4 butuh Chrome 111+. Chrome terakhir untuk Android 9 adalah 138, jadi HP yang Chrome-nya diperbarui memenuhi syarat; yang tidak diperbarui atau memakai browser lama tidak. |
| Penyebab teknis | Versi Tailwind di package.json ^4.3.3. |
| Dampak | Tampilan rusak pada HP Android 9 dengan Chrome lama. |
| Rekomendasi | Tetapkan minimal Chrome 111, cek di tiap HP petugas, tampilkan peringatan. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |
| Sumber eksternal | [Kompatibilitas Tailwind](https://tailwindcss.com/docs/compatibility), [Chrome untuk Android 9](https://groups.google.com/a/chromium.org/g/chromium-dev/c/vEZz0721rUY) |

**Bukti kode**

```ts
  214        target: ['es2018', 'chrome69'],
```

### AMS-19 — Reset total menghapus USERS, AUDIT_LOG, arsip, dan foto arsip

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Reset (menu Sheet) |
| Lokasi | `Setup.gs` baris 41-43, 58-67 |
| Fungsi | setupSemuaSheetInternal_(true) |
| Masalah | Jejak audit dan akun ikut hilang. Password di backup berstatus [REDACTED] sehingga akun harus dibuat ulang. |
| Penyebab teknis | Reset menu tidak membedakan data operasional dan data audit. |
| Dampak | Riwayat hilang dari file aktif; pemulihan sulit. |
| Rekomendasi | Pertahankan AUDIT_LOG dan arsip; batasi editor spreadsheet. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
   41    setupSheetUsers(ss, isForce);
   42    setupSheetAuditLog(ss, isForce);
   43    setupSheetPengajuanRevisi(ss, isForce);
   ...
   58        if (shName.indexOf("ARSIP METER ") === 0 && sh.getLastRow() >= 2 && sh.getMaxColumns() >= 11 && sh.getLastColumn() >= 11) {
   59          var arsipPhotoVals = sh.getRange(2, 11, sh.getLastRow() - 1, 1).getValues();
   60          for (var apIdx = 0; apIdx < arsipPhotoVals.length; apIdx++) {
   61            if (arsipPhotoVals[apIdx][0] && typeof hapusFotoMeterDrive_ === "function") {
   62              hapusFotoMeterDrive_(arsipPhotoVals[apIdx][0]);
   63            }
   64          }
   65        }
   66        if (ss.getSheets().length > 1) {
   67          ss.deleteSheet(sh);
```

### AMS-20 — Reset menghapus antrean semua akun di perangkat

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Reset (aplikasi) |
| Lokasi | `src/App.tsx` baris 6588-6592 |
| Fungsi | handleResetDefault |
| Masalah | `clearOfflineQueue(false)` dan penghapusan semua foto offline. |
| Penyebab teknis | Pembersihan tidak dibatasi pemilik. |
| Dampak | Data petugas lain yang belum terkirim hilang. |
| Rekomendasi | Blokir reset bila ada antrean akun lain. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 6588      clearOfflineQueue(false);
 6589      clearOfflineDeadLetters(false);
 6590      setDeadLetterCount(0);
 6591      clearPrivatePhotoCache();
 6592      void clearAllOfflineMeterPhotos();
```

### AMS-21 — Migrasi berjalan tanpa LockService

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Migrasi |
| Lokasi | `Migrasi.gs` baris 27-29, 289-292 |
| Fungsi | migrasiV2 |
| Masalah | Fungsi menulis sheet tanpa kunci; dijalankan tanpa argumen langsung mengubah data (bukan simulasi). |
| Penyebab teknis | Tidak ada lock atau konfirmasi. |
| Dampak | Bisa bertabrakan dengan transaksi aplikasi. |
| Rekomendasi | Tambahkan lock dan konfirmasi; jalankan DryRun dulu. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
   27  function migrasiV2(dryRun) {
   28    var isDryRun = dryRun === true;
   29    var ss = SpreadsheetApp.getActiveSpreadsheet();
   ...
  289        for (var fIdx = 0; fIdx < rowsToFreeze.length; fIdx++) {
  290          sheetInput.getRange(rowsToFreeze[fIdx].row, 6)
  291            .setValue(rowsToFreeze[fIdx].value)
  292            .setNumberFormat("Rp #,##0");
```

### AMS-22 — Antrean di HP lain tidak diketahui saat tutup periode

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Tutup Periode / Offline |
| Lokasi | `src/App.tsx` baris 6157-6160 |
| Fungsi | handleConfirmRollover |
| Masalah | Hanya antrean perangkat admin yang diperiksa. Pesan menyebut karantina, tetapi dead letter tidak diperiksa di kondisi ini. |
| Penyebab teknis | Server tidak tahu antrean perangkat. |
| Dampak | Bacaan/pembayaran offline ditolak karena periode berbeda, lalu masuk dead letter (lihat AMS-07). |
| Rekomendasi | Prosedur wajib: semua HP sinkron sebelum tutup periode; sediakan input susulan. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 6157      if (pendingSyncCount > 0 || isAutoSyncing || hasAnyPendingOfflineActions() || hasInflightActions()) {
 6158        showToast('Tutup periode dibatalkan karena masih ada antrean offline (termasuk antrean akun lain atau karantina) atau proses sinkronisasi yang sedang berjalan.',...
 6159        return;
 6160      }
```

### AMS-23 — Pemeriksaan versi bersifat opsional dan aksi massal boleh diantrekan

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Ganti Data Master |
| Lokasi | `Api.gs` baris 2679-2682 |
| Fungsi | sinkronkanSemuaDataDariApp (App.tsx:4141-4164) |
| Masalah | Jika klien tidak punya versi, server tidak memeriksa. |
| Penyebab teknis | expectedDataVersion tidak wajib. |
| Dampak | Saldo seluruh pelanggan bisa ditimpa data lama. |
| Rekomendasi | Wajibkan versi untuk replace-master dan allowQueue: false. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2679    if (req.expectedDataVersion !== undefined && req.expectedDataVersion !== null && req.expectedDataVersion !== "") {
 2680      var currentServerVersion = getDataVersion_();
 2681      if (Number(req.expectedDataVersion) !== Number(currentServerVersion)) {
 2682        return {
```

### AMS-24 — Perubahan nama kasir masuk audit log tetapi tidak disimpan

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Revisi Pembayaran |
| Lokasi | `Code.gs` baris 1520, 1607-1608, 1684 |
| Fungsi | revisiPembayaranApi |
| Masalah | Yang ditulis hanya kolom E:G dan K. |
| Penyebab teknis | Kolom H tidak diperbarui. |
| Dampak | Audit log berbeda dengan sheet. |
| Rekomendasi | Tulis kolom H atau hapus input kasir. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 1520    var newCashier = String(data.kasir || (session && session.namaLengkap) || oldCashier || "Admin");
   ...
 1607      sheetRiwayat.getRange(rowRiwayat, 5, 1, 3).setValues([[jumlahBaru, newRemaining, newMethod]]);
 1608      sheetRiwayat.getRange(rowRiwayat, 11).setValue(amanSel_(nextCatatan));
   ...
 1684          kasir: newCashier,
```

### AMS-25 — Kegagalan audit diabaikan; login tidak diaudit

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Audit Log |
| Lokasi | `Code.gs` baris 264-270 |
| Fungsi | tulisAudit_ |
| Masalah | Transaksi tetap sukses walau log gagal. `login` tidak ada di auditActions (Api.gs:480-486). |
| Penyebab teknis | Audit bersifat best-effort. |
| Dampak | Jejak bisa tidak lengkap. |
| Rekomendasi | Catat login gagal/sukses; beri peringatan bila audit gagal. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  264      sheet.appendRow(row);
  265      sheet.getRange(sheet.getLastRow(), 1).setNumberFormat("@").setValue(ts);
  266      return true;
  267    } catch (errAudit) {
  268      console.error("Gagal menulis AUDIT_LOG: " + errAudit);
  269      return false;
  270    }
```

### AMS-26 — Proteksi sheet hanya peringatan

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Google Sheets |
| Lokasi | `Setup.gs` baris 655-656, 715-716 |
| Fungsi | setupSheetUsers, setupSheetAuditLog |
| Masalah | USERS dan AUDIT_LOG warning-only; sheet lain tidak diproteksi di setup. |
| Penyebab teknis | setWarningOnly(true). |
| Dampak | Editor bisa mengubah data tanpa jejak. |
| Rekomendasi | Batasi akses editor dan proteksi penuh. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  655      if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
  656        sheet.protect().setWarningOnly(true);
   ...
  715      if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
  716        sheet.protect().setWarningOnly(true);
```

### AMS-27 — Logout saat offline tidak mencabut token server

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Sesi |
| Lokasi | `src/App.tsx` baris 2967-2976 |
| Fungsi | performSessionExit |
| Masalah | Kegagalan diabaikan; token berlaku sampai 24 jam. |
| Penyebab teknis | Fire-and-forget. |
| Dampak | Risiko bila token sudah disalin. |
| Rekomendasi | Gunakan Logout Paksa untuk HP hilang. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2967      if (isValidGasWebAppUrl(activeUrl) && activeToken) {
 2968        void fetchWithTimeout(
 2969          activeUrl,
 2970          {
 2971            method: 'POST',
 2972            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
 2973            body: JSON.stringify({ action: 'logout', token: activeToken })
 2974          },
 2975          FETCH_TIMEOUT_MS.logout
 2976        ).catch(() => {});
```

### AMS-28 — Token sesi dan hash password offline disimpan di localStorage

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Keamanan Klien |
| Lokasi | `src/App.tsx` baris 2581-2584, 3670 |
| Fungsi | handleLoginSuccess |
| Masalah | Terbaca oleh script yang berhasil berjalan di halaman, atau pemegang perangkat. |
| Penyebab teknis | Kebutuhan sesi PWA. |
| Dampak | Pengambilalihan akun. |
| Rekomendasi | Pertahankan CSP; wajibkan kunci layar. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 2581      safeSetLocalStorage(
 2582        STORAGE_KEY_CURRENT_USER,
 2583        serializePersistedSession(cleanUser, loginNowMs, { savedAt: loginNowMs, expiresAt: loginExpiresAt })
 2584      );
   ...
 3670        if (!safeSetLocalStorage(STORAGE_KEY_USERS, JSON.stringify(users))) {
```

### AMS-29 — Aset lama menumpuk, navigasi tanpa batas waktu, PDF/Excel tidak di-precache

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | PWA |
| Lokasi | `public/sw.js` baris 1-2, 125-126 |
| Fungsi | activate, fetch |
| Masalah | Nama cache tetap v6 sehingga aset lama tidak dibersihkan. Modul Excel/PDF dikecualikan (vite.config.ts:6-12). |
| Penyebab teknis | Strategi cache. |
| Dampak | Penyimpanan membengkak; ekspor gagal offline bila belum pernah dibuka; lambat saat sinyal buruk. |
| Rekomendasi | Versikan cache per build, beri timeout navigasi. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
    1  const PAGE_CACHE = 'air-pages-v6';
    2  const ASSET_CACHE = 'air-assets-v6';
   ...
  125          const assetCache = await caches.open(ASSET_CACHE);
  126          const offlineFallback = await assetCache.match('/offline.html');
```

### AMS-30 — Pencatat menerima tunggakan semua pelanggan

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Hak Akses Data |
| Lokasi | `Api.gs` baris 4752-4759 |
| Fungsi | finalizeAllDataForSession_ |
| Masalah | Transaksi disembunyikan, tetapi `customers` lengkap. |
| Penyebab teknis | Payload tidak disaring per field. |
| Dampak | Data keuangan terlihat oleh peran pencatat. |
| Rekomendasi | Saring field bila tidak diperlukan. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 4752      return {
 4753        status: payloadResult.status,
 4754        apiVersion: payloadResult.apiVersion,
 4755        dataVersion: payloadResult.dataVersion,
 4756        settings: payloadResult.settings,
 4757        customers: payloadResult.customers,
 4758        meterRecords: payloadResult.meterRecords,
 4759        transactions: isPencatat ? [] : stripInternalTxFields_(scopedTx),
```

### AMS-31 — Header keamanan hanya berlaku pada hosting yang membaca _headers

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Deployment |
| Lokasi | `public/_headers` baris 1-8 |
| Fungsi | - |
| Masalah | README menyebut Vercel/server statis lain, yang tidak membaca file ini. |
| Penyebab teknis | Konfigurasi khusus hosting. |
| Dampak | CSP hilang bila salah hosting. |
| Rekomendasi | Cek header di situs produksi. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
    1  /*
    2    X-Content-Type-Options: nosniff
    3    X-Frame-Options: DENY
    4    Referrer-Policy: no-referrer
    5    Permissions-Policy: camera=(self)
    6    X-Robots-Tag: noindex, nofollow
    7    Cross-Origin-Opener-Policy: same-origin
    8    Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic....
```

### AMS-32 — Meter desimal bisa menghasilkan tagihan pecahan

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Input Meter |
| Lokasi | `Code.gs` baris 582, 1186 |
| Fungsi | catatMeterPelanggan, prosesPembayaran |
| Masalah | Meter boleh desimal; pembayaran wajib bilangan bulat. |
| Penyebab teknis | Tidak ada pembulatan. |
| Dampak | Sisa pecahan tidak bisa dilunasi (tergantung tarif dan jumlah desimal). |
| Rekomendasi | Batasi desimal atau bulatkan tagihan. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
  582    if (!isFinite(meterKini) || meterKini < 0 || meterKini > MAX_METER_READING) {
   ...
 1186    if (!isFinite(diterima) || diterima <= 0 || Math.floor(diterima) !== diterima) {
```

### AMS-33 — Kode backend ikut dalam bundle frontend

| Item | Isi |
|---|---|
| Risiko | **INFORMASI** |
| Modul | Build |
| Lokasi | `src/utils/appsScriptCode.ts` baris 5-23 |
| Fungsi | load*GsCode |
| Masalah | File .gs diimpor `?raw`. |
| Penyebab teknis | Fitur Apps Script Hub. |
| Dampak | Siapa pun yang bisa membuka situs bisa mempelajari logika server (tidak ditemukan rahasia pada bagian yang dibaca). |
| Rekomendasi | Pertimbangkan menghapusnya dari build publik. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
    5  export async function loadSetupGsCode(): Promise<string> {
    6    const mod = await import('../../Setup.gs?raw');
    7    return mod.default;
    8  }
   10  export async function loadCodeGsCode(): Promise<string> {
   11    const mod = await import('../../Code.gs?raw');
   12    return mod.default;
   13  }
   15  export async function loadApiGsCode(): Promise<string> {
   16    const mod = await import('../../Api.gs?raw');
   17    return mod.default;
   18  }
   20  export async function loadMigrasiGsCode(): Promise<string> {
   21    const mod = await import('../../Migrasi.gs?raw');
   22    return mod.default;
   23  }
```

### AMS-34 — Laporan bulan lama hasil rekonstruksi bisa menandai penunggak sebagai LUNAS

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Laporan |
| Lokasi | `src/utils/periodReports.ts` baris 278-289 |
| Fungsi | reconstructReportForMonthKey |
| Masalah | Untuk bulan tanpa arsip dan tanpa transaksi (selain bulan tepat sebelumnya), sisa tagihan diisi 0 dan status LUNAS. |
| Penyebab teknis | Tidak ada data, tetapi diperlakukan sebagai tidak berutang. |
| Dampak | Laporan dan ekspor bisa menyesatkan penagihan. |
| Rekomendasi | Tampilkan "tidak ada data" dan keluarkan dari hitungan lunas. |
| Verifikasi | TERBUKTI DARI KODE + direproduksi simulasi |

**Simulasi S8: pelanggan menunggak 300.000 tampil LUNAS di laporan Oktober.**

**Bukti kode**

```js
  278      } else if (isImmediatePrevious && curMeter) {
  279        // Unpaid balance carried forward from immediate previous month
  280        sisaTagihan = Math.max(0, curMeter.tunggakanLalu || 0);
  281        totalTagihan = sisaTagihan;
  282      } else if (isImmediatePrevious && cust) {
  283        sisaTagihan = Math.max(0, cust.tunggakan || 0);
  284        totalTagihan = sisaTagihan;
  285      }
  287      const meterKini = isImmediatePrevious && curMeter ? curMeter.meterLalu : 0;
  288      const meterLalu = meterKini;
  289      const status = sisaTagihan <= 0 ? 'LUNAS' : 'BELUM LUNAS';
```

### AMS-35 — Cadangan JSON dan ekspor hanya berisi transaksi sekitar 3 bulan

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Backup / Ekspor |
| Lokasi | `Api.gs` baris 4824-4829 |
| Fungsi | ambilSemuaData (App.tsx:6286-6292, 6524) |
| Masalah | Secara bawaan server hanya mengirim 3 bulan terakhir. Cadangan JSON (termasuk yang otomatis sebelum reset) dan ekspor memakai data di perangkat tanpa memuat semua riwayat dulu. |
| Penyebab teknis | Ekspor memakai state lokal. |
| Dampak | Pengguna mengira cadangannya lengkap. |
| Rekomendasi | Muat semua riwayat sebelum ekspor, atau beri label rentang data pada file. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 4824      var cutoffMonthKey = shiftMonthKeySheet_(activePeriodKey, -2);
 4825      returnedTransactions = allTransactions.filter(function(t) {
 4826        var mk = getTxMonthKeySheet(t.tanggal, t.noTransaksi);
 4827        return !mk || mk >= cutoffMonthKey;
 4828      });
 4829      hasOlderHistory = returnedTransactions.length < allTransactions.length;
```

### AMS-36 — Reset dari aplikasi juga menghapus semua sheet arsip dan foto arsip

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Reset (aplikasi) |
| Lokasi | `Code.gs` baris 3151-3152, 3165-3175 |
| Fungsi | resetSemuaDataOperasional_ (dipanggil Api.gs:2110) |
| Masalah | Seluruh ARSIP METER/PELANGGAN/TRANSAKSI dihapus dan fotonya dibuang. Server membuat backup spreadsheet lebih dulu, tetapi foto tidak ikut disalin. |
| Penyebab teknis | Reset menganggap arsip sebagai data operasional. |
| Dampak | Riwayat hilang dari file aktif; foto hanya bisa dipulihkan selama masih di Trash Drive. |
| Rekomendasi | Pertahankan arsip atau minta konfirmasi terpisah. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
 3151    var archivePrefixes = ["ARSIP METER ", "ARSIP PELANGGAN ", "ARSIP TRANSAKSI "];
 3152    var allSheetsReset = targetSs.getSheets();
   ...
 3165      if (shName.indexOf("ARSIP METER ") === 0 && sh.getLastRow() >= 2 && sh.getMaxColumns() >= 11 && sh.getLastColumn() >= 11) {
 3166        var arsipPhotoVals = sh.getRange(2, 11, sh.getLastRow() - 1, 1).getValues();
 3167        for (var apIdx = 0; apIdx < arsipPhotoVals.length; apIdx++) {
 3168          if (arsipPhotoVals[apIdx][0] && typeof hapusFotoMeterDrive_ === "function") {
 3169            hapusFotoMeterDrive_(arsipPhotoVals[apIdx][0]);
 3170          }
 3171        }
 3172      }
 3173      if (targetSs.getSheets().length > 1) {
 3174        targetSs.deleteSheet(sh);
 3175        clearedSheets.push(shName);
```

### AMS-37 — Koreksi cepat melewati alasan revisi

| Item | Isi |
|---|---|
| Risiko | **RENDAH** |
| Modul | Input Meter |
| Lokasi | `src/components/views/InputMeterView.tsx` baris 283-290 |
| Fungsi | handleSave (koreksi cepat) |
| Masalah | Alasan diisi otomatis "Koreksi cepat dari Form Catat". |
| Penyebab teknis | Teks alasan dibuat oleh aplikasi. |
| Dampak | Audit log tidak menjelaskan mengapa angka diubah. |
| Rekomendasi | Wajibkan admin mengisi alasan. |
| Verifikasi | TERBUKTI DARI KODE |

**Bukti kode**

```js
  283        onReviseMeter(
  284          selectedCustomerId,
  285          numMeterKini,
  286          meterLalu,
  287          'Koreksi cepat dari Form Catat',
  288          photoRemoved ? '' : fotoMeter,
  289          currentUserName
  290        );
```

### AMS-38 — Perangkat dengan data lama bisa menghidupkan kembali transaksi

| Item | Isi |
|---|---|
| Risiko | **SEDANG** |
| Modul | Kirim ke Spreadsheet |
| Lokasi | `src/components/modals/SyncModal.tsx` baris 476-484 |
| Fungsi | handlePushToSheets (server: Api.gs:3148-3193) |
| Masalah | Mode append-missing mengirim semua transaksi lokal; yang tidak ada di server ditambahkan dan bisa memotong saldo. Versi data hanya dikirim bila diketahui. |
| Penyebab teknis | Server mempercayai transaksi dari klien. |
| Dampak | Transaksi yang sudah tidak ada di server muncul lagi. |
| Rekomendasi | Jangan terima transaksi baru lewat sinkron massal; wajibkan versi data. |
| Verifikasi | PERLU PENGUJIAN RUNTIME |

**Bukti kode**

```js
  476      const payload = {
  477        action: 'syncAllData',
  478        token: authToken,
  479        mode: pushMode,
  480        ...(pushMode === 'replace-master' ? { confirmPhrase: confirmPhrase.trim() } : {}),
  481        ...(expectedDataVersion !== null && expectedDataVersion !== undefined ? { expectedDataVersion } : {}),
  482        customers: normalizedCustomers,
  483        meterRecords: normalizedMeterRecords,
  484        transactions: normalizedTransactions,
```

## 6. Bagian yang sudah benar (pada bagian yang diperiksa)

Ini bukan jaminan aman.

| Area | Bukti |
|---|---|
| Peran diperiksa di server untuk tiap aksi tulis | Api.gs:236-455 |
| GET dengan token ditolak | Api.gs:38-52 |
| Nama petugas/kasir diambil dari sesi, bukan dari klien | Api.gs:282, 311 |
| Sesi 24 jam, maks 5 per pengguna, kunci disimpan sebagai hash | Api.gs:1232, 1345-1442 |
| Perubahan role/password/hapus akun mencabut sesi | Api.gs:1844-1846, 1936 |
| Akun sendiri dan admin terakhir tidak bisa dihapus | Api.gs:1913-1930 |
| Pencegahan injeksi formula | Api.gs:558-563; Code.gs:168-175 |
| Foto: cek isi file, ukuran, dan dibuat privat | Code.gs:443-532 |
| Rollback pada revisi bayar, batal bayar, ganti data master | Code.gs:1574-1649, 1860-1925; Api.gs:3305-3413 |
| Antrean offline dipisah per akun | offlineSync.ts:92-101, 831-840 |
| Backup menyamarkan password | Api.gs:3523-3537 |
| Tutup periode wajib online dan ditolak bila ada revisi PENDING | App.tsx:6193-6202; Code.gs:2539-2551 |

## 7. Pengujian

| Pengujian | Hasil |
|---|---|
| Sintaks 4 file .gs (Node vm) | Lolos |
| Sintaks 44 file TS/TSX (transpile) | 0 error. **Bukan** type-check |
| Simulasi S1-S5 (file .gs asli + spreadsheet tiruan; formula tidak dihitung) | Masalah berhasil direproduksi |
| Simulasi S6-S7 (offlineSync.ts asli + localStorage tiruan) | Masalah berhasil direproduksi |
| Unit test coreLogic.test.ts | 139 lolos, 0 gagal. **Dijalankan dengan pengganti vitest buatan auditor** (tsx + tiruan lucide-react), bukan vitest asli. Ulangi dengan `bun run test` |
| Simulasi S8 (periodReports.ts asli) | Masalah berhasil direproduksi |
| Type-check dan build | **Belum dijalankan**: dependensi tidak bisa dipasang tanpa jaringan |
| Ukuran bundle, performa | Belum diukur |
| Browser, PWA, Android 9/14, Google Apps Script asli | **Belum diuji** |

### Catatan performa (dari kode, perlu pengukuran)

- Semua aksi tulis antre pada satu kunci global, tunggu maks 25 detik (Api.gs:207-209), sedangkan batas kirim antrean klien 20 detik (offlineSync.ts:11). Klien bisa menganggap gagal padahal server memproses.
- Hampir semua operasi membaca seluruh sheet; akan melambat seiring data bertambah.
- Cache getAllData hanya dipakai bila ukurannya di bawah 95.000 karakter (Api.gs:4923).
- Cek versi server tiap 20 detik per perangkat (App.tsx, BASE_POLL_MS); perhatikan kuota GAS.

### Belum dapat diverifikasi

Pengaturan deployment Web App (tidak ada appsscript.json), izin berbagi spreadsheet/Drive, header hosting, isi data dan formula sheet produksi, serta kesesuaian versi GAS yang terpasang dengan file ini.

### Uji runtime yang disarankan (pada salinan spreadsheet, bukan produksi)

1. Ulangi S1-S5 pada deployment uji. Test bawaan yang lolos tidak menangkap temuan S1-S8, jadi tambahkan test untuk kasus itu.
2. Role test Admin, Petugas, Pencatat, termasuk request langsung ke /exec.
3. Offline: putus jaringan saat simpan, token kedaluwarsa, ganti akun, penyimpanan penuh.
4. Android 9 (Chrome 138) dan Android 14: instal, cold start offline, kamera, update aplikasi.
5. `bun install --frozen-lockfile`, `bun run lint`, `bun run test`, `bun run build`, `bun audit`.

## 8. Langkah berikutnya

1. Putuskan perbaikan untuk 2 temuan kritis dan temuan tinggi (audit ini tidak mengubah kode).
2. Jalankan type-check, test, build, dan uji runtime di bagian 7.
3. Audit ulang bagian yang diperbaiki.
