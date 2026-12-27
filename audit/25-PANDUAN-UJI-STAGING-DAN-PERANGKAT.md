# 25 — Panduan Eksekusi Uji Staging GAS & Perangkat Nyata (Android 9 / 14)

**Proyek:** AIR Management System (AMS) — `air-management-system` v2.0.0  
**Dokumen acuan:** `/audit/23-IMPLEMENTASI-WAVE-1C-R1.md`, `/audit/24-AUDIT-ULANG-FINAL-WAVE-1.md`  
**Tujuan:** Panduan operasional langkah demi langkah agar pemilik proyek dapat memverifikasi seluruh perubahan Wave 1 (`1A`–`1C-R1`) di lingkungan nyata sebelum commit/push/deploy ke produksi (`https://banyu-ams.pages.dev/`).

> **Penting:** Seluruh pengujian backend wajib dilakukan pada **salinan Google Sheets staging** (bukan spreadsheet produksi) dengan deployment Apps Script Web App terpisah.

---

## Tahap 1 — Persiapan Lingkungan Staging

1. Duplikasi Google Sheets produksi → beri nama misalnya `AMS-STAGING-WAVE1`.
2. Di Apps Script spreadsheet staging, ganti seluruh isi file `Setup.gs`, `Code.gs`, `Api.gs`, dan `Migrasi.gs` dengan versi workspace saat ini.
3. Jalankan deployment baru (*Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone*) dan simpan URL `/exec` staging.
4. Pada browser pengujian, buka aplikasi build terbaru (gunakan mode Incognito/profil terpisah agar tidak mencampur data produksi).

---

## Tahap 2 — Uji Backend di Google Apps Script Staging

### 2.1 Uji Read-Only Integritas Pembayaran (`T7-01` / `NW-18`)
1. Di editor Apps Script staging, pilih fungsi **`deteksiDivergensiPembayaran`** lalu klik **Run**.
2. Buka **Execution log** dan pastikan fungsi berjalan read-only (tidak mengubah sel apa pun) serta menampilkan ringkasan `idPelangganMismatches`, `invalidAmounts`, dan ketidakkonsistenan status `LUNAS`/`CICILAN`.
- **Hasil diharapkan:** Tidak ada error runtime; setiap anomali tercatat jelas untuk ditinjau manual sebelum deploy produksi.
- **Status:** `[ ] PASS` / `[ ] FAIL`

### 2.2 Uji Tolak Total `replace-master` (`T3-02` / `NW-17` / `NW-19`)
Kirim POST (`Content-Type: text/plain;charset=utf-8`) ke URL `/exec` staging memakai token admin aktif (mis. via DevTools Console atau `curl`):

1. **Tarif invalid (`tarifDefault: 0` atau `"abc"`):**
   ```json
   {
     "action": "syncAllData",
     "token": "<TOKEN_ADMIN_STAGING>",
     "mode": "replace-master",
     "confirmPhrase": "GANTI DATA MASTER",
     "customers": [{ "id": "P001", "nama": "Uji", "meterAwal": 0, "tunggakan": 0 }],
     "meterRecords": [],
     "transactions": [],
     "settings": { "tarifDefault": 0, "periodeAktif": "Desember 2026" }
   }
   ```
   - **Hasil diharapkan:** `success: false`, `code: "INVALID_SETTINGS_DATA"`, tidak ada backup Drive baru dan **tidak ada satu sel pun berubah**.
2. **Meter yatim (`id` meter tidak ada di `customers`):**
   ```json
   {
     "action": "syncAllData",
     "token": "<TOKEN_ADMIN_STAGING>",
     "mode": "replace-master",
     "confirmPhrase": "GANTI DATA MASTER",
     "customers": [{ "id": "P001", "nama": "Uji", "meterAwal": 0, "tunggakan": 0 }],
     "meterRecords": [{ "id": "P999", "meterLalu": 0, "meterKini": 10 }],
     "transactions": [],
     "settings": { "tarifDefault": 19000, "periodeAktif": "Desember 2026" }
   }
   ```
   - **Hasil diharapkan:** `success: false`, `code: "INVALID_METER_DATA"`, tidak ada data sheet berubah.
3. **Field numerik invalid (`meterAwal: true` atau `tunggakan: "   "`):**
   - **Hasil diharapkan:** `success: false`, `code: "INVALID_CUSTOMER_DATA"`, tidak ada data sheet berubah.
- **Status:** `[ ] PASS` / `[ ] FAIL`

### 2.3 Uji Tanggal Transaksi Invalid pada `append-missing` (`NW-04`)
```json
{
  "action": "syncAllData",
  "token": "<TOKEN_ADMIN_STAGING>",
  "mode": "append-missing",
  "customers": [],
  "meterRecords": [],
  "transactions": [
    { "noTransaksi": "TRX-UJI-BADDATE-01", "tanggal": "bukan-tanggal", "metode": "Tunai", "jumlahBayar": 10000, "sisaTunggakan": 0 }
  ],
  "settings": { "periodeAktif": "Desember 2026" }
}
```
- **Hasil diharapkan:** `success: false`, pesan mengandung `"Sinkronisasi dibatalkan: tanggal transaksi 'TRX-UJI-BADDATE-01' kosong atau tidak valid"`, tidak ada baris ditulis.
- **Status:** `[ ] PASS` / `[ ] FAIL`

### 2.4 Uji Guard `POSSIBLE_PARTIAL_CANCEL` (`T4-01` / `NW-16`)
1. Pada spreadsheet staging, buat 1 transaksi pembayaran uji normal (`TRX-UJI-01`).
2. Ubah manual status baris `TRX-UJI-01` di sheet `PEMBAYARAN` menjadi `DIBATALKAN`, tetapi biarkan baris di `RIWAYAT PEMBAYARAN` masih aktif.
3. Panggil revisi maupun pembatalan pada `TRX-UJI-01`.
- **Hasil diharapkan:** Kedua aksi ditolak dengan kode `POSSIBLE_PARTIAL_CANCEL` tanpa mengaktifkan ulang transaksi atau mengembalikan tunggakan ganda.
- **Status:** `[ ] PASS` / `[ ] FAIL`

### 2.5 Uji Fail-Closed `approveRevisionRequest` Periode Tertutup (`NW-07` / `NW-24`)
1. Buat pengajuan `REVISI_BAYAR` atau `BATAL_BAYAR` pada transaksi di periode yang sudah ditutup/diarsipkan.
2. Panggil `approveRevisionRequest` tanpa mengirim `allowClosedPeriod: true`.
- **Hasil diharapkan:** Backend menolak perubahan (fail-closed) dan Dashboard tidak menampilkan checkbox override periode tertutup.
- **Status:** `[ ] PASS` / `[ ] FAIL`

---

## Tahap 3 — Uji UI, Timeout, dan Sesi di Browser Staging

1. **Pesan sukses `SyncModal` tidak hilang saat ganti URL (`NW-22`):**
   - Buka modal **Sinkronisasi Google Sheets**.
   - Ubah URL ke URL `/exec` staging baru, lalu langsung klik **Tarik Data dari Sheets**.
   - **Hasil diharapkan:** Pesan sukses tetap tampil (tidak tereset ke kosong).
   - **Status:** `[ ] PASS` / `[ ] FAIL`
2. **Tutup `SyncModal` di tengah request (`NW-05`):**
   - Dengan DevTools Network throttle (*Slow 3G*), klik Pull atau Push lalu segera tutup modal.
   - **Hasil diharapkan:** Request berstatus `(canceled)`, tidak muncul toast terlambat atau perubahan state setelah modal tertutup.
   - **Status:** `[ ] PASS` / `[ ] FAIL`
3. **Timeout header & body JSON (`NW-06` / `NW-21`):**
   - Simulasikan koneksi menggantung/terputus saat memuat `AuditLogView` (`15s`), `getAllData` (`30s`), `resetAllData` (`30s`), dan `getUsers` (`15s`).
   - **Hasil diharapkan:** Spinner berhenti otomatis dan pesan timeout tampil jelas tanpa macet permanen.
   - **Status:** `[ ] PASS` / `[ ] FAIL`
4. **Logout cepat saat proses async berjalan (`NW-06`):**
   - Jalankan **Muat Semua Riwayat** atau **Reset Data** pada koneksi lambat, lalu segera klik **Keluar**.
   - **Hasil diharapkan:** Setelah logout / login akun berbeda, `localStorage`, antrean offline, dan state akun baru tidak terhapus/tertimpa.
   - **Status:** `[ ] PASS` / `[ ] FAIL`

---

## Tahap 4 — Uji Perangkat Nyata Android 9 & Android 14

Lakukan kolom pengujian terpisah untuk masing-masing perangkat fisik:

| Skenario | Hasil Diharapkan | Android 9 | Android 14 |
| :--- | :--- | :---: | :---: |
| Instal/muat PWA online | Service Worker aktif dengan cache `air-pages-v5` & `air-assets-v5` | `[ ] PASS / [ ] FAIL` | `[ ] PASS / [ ] FAIL` |
| **Cold-start offline** (mode pesawat → tutup paksa browser/PWA → buka ulang) | Shell aplikasi tampil normal tanpa layar putih atau gagal muat chunk | `[ ] PASS / [ ] FAIL` | `[ ] PASS / [ ] FAIL` |
| Input meter + foto & pembayaran saat offline | Tersimpan lokal (`air_system_offline_queue_v1`), tidak hilang setelah refresh offline | `[ ] PASS / [ ] FAIL` | `[ ] PASS / [ ] FAIL` |
| Kembali online (termasuk putus-sambung sinyal seluler) | Antrean terkirim utuh tanpa duplikasi dan tidak masuk dead-letter karena timeout sementara | `[ ] PASS / [ ] FAIL` | `[ ] PASS / [ ] FAIL` |
| Buka/tutup `SyncModal` di jaringan lambat | UI tetap responsif, tidak freeze, dan tidak muncul error terlambat | `[ ] PASS / [ ] FAIL` | `[ ] PASS / [ ] FAIL` |

---

## Gerbang Keputusan Go / No-Go Produksi

- **GO untuk commit/push/deploy** hanya jika seluruh poin Tahap 2, Tahap 3, dan Tahap 4 berstatus **PASS** (atau catatan anomali data lama dari `deteksiDivergensiPembayaran()` sudah dipahami dan didokumentasikan).
- Jika ada **FAIL**, catat screenshot/pesan error/Execution log lalu laporkan kembali agar dapat dibuat patch terarah sebelum produksi diubah.
