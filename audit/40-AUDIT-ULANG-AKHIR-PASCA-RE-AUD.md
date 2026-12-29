# Audit Ulang Akhir Pasca Perbaikan `RE-AUD-01` s.d. `RE-AUD-05` — AIR Management System (AMS)

- **Tanggal:** 28 Desember 2026
- **Sifat Audit:** *Read-only* (tidak ada perubahan kode sumber selama audit ini).
- **Cakupan Pemeriksaan:** Verifikasi langsung seluruh perbaikan `RE-AUD-01` s.d. `RE-AUD-05` pada `Api.gs`, `Code.gs`, `Setup.gs`, `Migrasi.gs`, interaksi di sekitarnya (`writeChunkedAllDataCache_`, `ambilArchivedReportsApi_`, `bersihkanBackupDriveLama_`, `resetAllDataApi_`), keakuratan `README.md`, serta status build `dist/`.
- **Putusan Kesiapan Produksi:** **BELUM dapat dinyatakan "100% aman" atau "siap produksi penuh tanpa uji lapangan".** Secara kode & verifikasi lokal, **tidak ditemukan bug `KRITIS`, `TINGGI`, atau `SEDANG` baru** dan seluruh `RE-AUD-01` s.d. `RE-AUD-05` telah tertutup. Namun status rilis akhir tetap berada pada **Layak Lanjut ke Staging / Uji Runtime Nyata** karena pengujian langsung pada Google Apps Script/Sheets, header hosting produksi, E2E browser lintas peran, serta perangkat fisik Android 9 & 14 **belum dijalankan**.

---

## 1. Status Verifikasi Perbaikan `RE-AUD-01` s.d. `RE-AUD-05`

| ID | Status Verifikasi | Bukti Langsung dari Kode / Pemeriksaan |
| --- | --- | --- |
| `RE-AUD-01` | **TERTUTUP (Terbukti dari kode & simulasi VM)** | `createSessionToken(userObj, skipScriptLock)` di `Api.gs:1444` melewati `tryLock`/`releaseLock` bila `skipScriptLock === true`; pemanggilan di `changeOwnPasswordApi_` (`Api.gs:2395`) meneruskan `true`. Pemanggilan dari `loginUserApi` tetap memakai default (`false`). |
| `RE-AUD-02` | **TERTUTUP (Terbukti dari kode & simulasi VM)** | `doPost` di `Api.gs:496` dan `Api.gs:505` sama-sama mengecualikan `!res.verified`, sehingga `resetAllData` dengan `verifyOnly: true` tidak menghapus cache, tidak menaikkan `dataVersion`, dan tidak menulis baris audit `resetAllData` palsu. |
| `RE-AUD-03` | **TERTUTUP (Terbukti dari kode & simulasi regex/VM)** | `updateCustomerApi` (`Api.gs:2772–2783`) memanggil `SpreadsheetApp.flush()` sebelum membaca ulang `mCalcVals` dan memanggil `pastikanKalkulasiBarisMeter_`, serta membulatkan biaya & total tagihan dengan `Math.round`. Seluruh 3 pemanggil di `Code.gs` (termasuk cabang pemulihan baris `687–689`) juga memanggil `SpreadsheetApp.flush()` tepat sebelum `pastikanKalkulasiBarisMeter_`. |
| `RE-AUD-04` | **TERTUTUP (Terbukti dari kode & simulasi VM)** | `ALL_DATA_CACHE_CHUNK_BYTES = 90000`, `ALL_DATA_CACHE_MAX_CHUNKS = 7`, pemotongan berbasis byte UTF-8 tanpa membelah *surrogate pair*, parsing `_META` dibungkus `try/catch`, dan rollback `removeChunkedAllDataCache_` bila penulisan gagal (`Api.gs:4869–5005`). |
| `RE-AUD-05` | **TERTUTUP (Terbukti dari kode & simulasi VM)** | `Setup.gs:764` mengembalikan boolean idempoten dari `applyWarningOnlyProtection_`, dan `Migrasi.gs` langkah 6 (`373–424`) menerapkannya pada seluruh 10 sheet inti hanya saat non-dry-run (serta melaporkan daftar sheet belum terproteksi pada `migrasiV2DryRun`). `Migrasi.gs:57–59` juga memanggil `bersihkanBackupDriveLama_()`. |
| `README.md` | **TERVERIFIKASI SELARAS** | Mencantumkan `pbkdf2_rfc2898_sha256$` (3.000 iterasi, auto-upgrade format lama), `pbkdf2_v1` (100.000 iterasi), SW `air-pages-v8`/`air-assets-v8`, cache 90.000 byte UTF-8 x 7 chunk, retensi Drive, `verifyOnly: true`, alur `migrasiV2DryRun` → `migrasiV2`, serta fakta CSS aktual (`:has: 0`, `oklch: 0`, masih ada `color-mix()`, `@layer`, `@property`). |

---

## 2. Catatan & Celah Kecil yang Masih Ditemukan

### `FINAL-01` — Pembersihan Kunci Lawan Mode pada Cache Chunk & Batas Karakter pada `ambilArchivedReportsApi_`

- **Nama modul:** Cache Backend & Performa
- **Lokasi file:** `Api.gs`
- **Nomor baris:** `4947–5005`, `5199–5202`
- **Nama fungsi:** `readChunkedAllDataCache_`, `writeChunkedAllDataCache_`, `ambilArchivedReportsApi_`
- **Bukti kode:**
```js
// Api.gs:4949-4950
var single = cache.get(baseKey);
if (single) return single;

// Api.gs:4986-5001 (tidak memanggil cache.remove(baseKey) sebelum menulis chunk)
var chunks = splitUtf8SafeChunks_(serialized, ALL_DATA_CACHE_CHUNK_BYTES);
...
cache.put(baseKey + "_META", JSON.stringify({ chunks: chunks.length }), ttl);

// Api.gs:5199-5202
var serialized = JSON.stringify(reports);
if (serialized.length < 95000) {
  CacheService.getScriptCache().put(cacheKey, serialized, ALL_DATA_CACHE_TTL);
}
```
- **Penjelasan masalah:** (1) Jika pada `dataVersion` yang sama payload pernah tersimpan sebagai satu kunci (`baseKey`) lalu ditulis ulang sebagai multi-chunk (`_P0.._Pn` + `_META`), kunci tunggal lama tidak dihapus sehingga `readChunkedAllDataCache_` akan tetap memprioritaskan kunci tunggal. (2) `ambilArchivedReportsApi_` masih memakai pengecekan `serialized.length < 95000` (karakter UTF-16) alih-alih `utf8ByteLength_`.
- **Penyebab teknis:** Pada kondisi normal `dataVersion` berubah setiap mutasi sehingga benturan jarang terjadi; penulisan cache arsip juga masih memakai batas karakter lama dalam blok `try/catch`.
- **Dampak terhadap aplikasi:** Risiko sangat rendah (cache arsip yang melebihi 100 KB UTF-8 akan tertangkap `try/catch` dan jatuh kembali ke pembacaan Sheets; benturan mode tunggal/chunk hanya mungkin terjadi bila ukuran melintasi 90 KB pada `dataVersion` yang identik).
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Hapus `baseKey` sebelum menulis mode chunk (dan hapus `_META` saat menulis mode tunggal) pada `writeChunkedAllDataCache_`, serta gunakan `utf8ByteLength_(serialized) <= ALL_DATA_CACHE_CHUNK_BYTES` di `ambilArchivedReportsApi_`.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `FINAL-02` — `resetAllDataApi_` Tetap Melakukan *Auto-Upgrade* Hash Password Saat `verifyOnly: true`

- **Nama modul:** Reset Data & Autentikasi Backend
- **Lokasi file:** `Api.gs`
- **Nomor baris:** `2212–2225`
- **Nama fungsi:** `resetAllDataApi_`
- **Bukti kode:**
```js
// Api.gs:2212-2225
var resetHashPrefix = PASSWORD_HASH_PREFIX + PASSWORD_HASH_ITERATIONS + "$";
if (verifiedRow.storedRaw && verifiedRow.storedRaw.indexOf(resetHashPrefix) !== 0) {
  sheetUsers.getRange(verifiedRow.rowNumber, 3).setNumberFormat("@").setValue(hashPasswordGas(adminPassword));
}
if (data && data.verifyOnly === true) {
  return { success: true, status: "success", verified: true, message: "Password Admin terverifikasi." };
}
```
- **Penjelasan masalah:** Meski `doPost` sudah memblokir hapus cache, kenaikan `dataVersion`, dan log audit palsu saat `verifyOnly: true`, fungsi ini tetap meningkatkan hash password lama pada sheet `USERS` sebelum mengembalikan hasil `verified: true`.
- **Penyebab teknis:** Urutan blok *auto-upgrade* berada di atas pengecekan `data.verifyOnly === true`.
- **Dampak terhadap aplikasi:** Tidak menimbulkan risiko keamanan (justru meningkatkan kualitas hash akun lama). Namun secara teknis permintaan `verifyOnly: true` tidak 100% *read-only* pada sheet `USERS` bagi akun yang masih memakai hash lama.
- **Tingkat risiko:** **RENDAH**
- **Rekomendasi perbaikan:** Dapat dipertahankan sebagai peningkatan keamanan yang disengaja, atau pindahkan setelah `if (data && data.verifyOnly === true)` bila mode `verifyOnly` diinginkan murni baca-saja.
- **Status verifikasi:** **TERBUKTI DARI KODE**

---

### `FINAL-03` — Status Proteksi Sheet & Sinkronisasi Deployment Backend

- **Nama modul:** Operasional Google Sheets & Deployment
- **Lokasi file:** `Setup.gs`, `Migrasi.gs`, `Api.gs`, `Code.gs`
- **Nomor baris:** `Setup.gs:764–771`, `Migrasi.gs:373–424`
- **Nama fungsi:** `applyWarningOnlyProtection_`, `migrasiV2`
- **Bukti kode:** Seluruh proteksi memakai `setWarningOnly(true)` (peringatan konfirmasi sebelum mengedit, bukan kunci keras).
- **Penjelasan masalah:** Kode backend tidak otomatis terpasang ke Google Apps Script produksi hanya dengan mengubah repositori frontend.
- **Penyebab teknis:** Frontend (Vite/Cloudflare Pages) dan backend (Google Apps Script) di-deploy terpisah.
- **Dampak terhadap aplikasi:** Perbaikan backend baru aktif setelah keempat file `.gs` disalin dan di-deploy sebagai **"New version"** di editor Apps Script, lalu `migrasiV2DryRun` → `migrasiV2` dijalankan untuk spreadsheet lama.
- **Tingkat risiko:** **INFORMASI**
- **Rekomendasi perbaikan:** Wajib jalankan checklist deployment backend dan pengujian staging sebelum rilis produksi.
- **Status verifikasi:** **PERLU PENGUJIAN RUNTIME**

---

## 3. Hasil Inspeksi Build & Aset Aktual

- `package.json` versi: `2.0.0`
- `dist/index.html`: ada (`true`)
- `dist/sw.js`: memuat `air-pages-v8` (`true`)
- File `.md` di `public/` dan `dist/`: `[]` (bersih)
- CSS produksi `dist/assets/index-x46G7Ynt.css` (`112833` byte): `oklch(: 0`, `:has(: 0`, `color-mix(: 328`, `@layer: 5`, `@property: 69`
- Verifikasi yang lulus dari putaran perbaikan sebelumnya (kode tidak diubah sejak itu): `compile_applet`, `lint_applet` (`tsc --noEmit`), `bun run test` (148/148), sintaks `vm.Script` 4 file `.gs`, serta simulasi Node `vm` untuk `RE-AUD-01` s.d. `RE-AUD-05`.

---

## 4. Checklist Wajib Sebelum Dinyatakan Siap Produksi Penuh

Aplikasi **belum** diuji secara nyata pada hal-hal berikut:

1. **Google Apps Script & Google Sheets staging/produksi:** Deploy ulang versi baru (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`), ukur waktu eksekusi PBKDF2 3.000 iterasi di GAS saat login, uji konkurensi nyata `LockService` (termasuk ganti password paralel), verifikasi formula hidup `INPUT METER` saat edit tunggakan pelanggan, dan uji retensi Drive pada folder produksi.
2. **Keamanan hosting produksi:** Verifikasi header HTTP (mis. `_headers` Cloudflare Pages) pada domain rilis nyata.
3. **Uji browser E2E lintas peran:** `admin`, `petugas`, dan `pencatat`, termasuk alur offline/sinkronisasi, foto offline, ganti password (`reloginRequired`), dan reset data (`verifyOnly: true`).
4. **Perangkat fisik Android 9 & Android 14:** Instalasi PWA, cold start offline, persistensi sesi, dan tampilan CSS pada WebView Android 9 lama maupun yang telah diperbarui.
