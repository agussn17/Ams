# 36 — Implementasi & Verifikasi Perbaikan `GAP-01` s.d. `GAP-10`

- **Tanggal:** 2026-12-28
- **Sumber Temuan:** `/audit/35-AUDIT-ULANG-PASCA-PERBAIKAN-AMS.md`
- **Status Umum:** **Seluruh 10 gap (`GAP-01` s.d. `GAP-10`) telah diperbaiki dan diverifikasi** (termasuk 1 temuan tambahan saat simulasi: `approveRevisionRequestApi_` sebelumnya memangkas properti `code`/`pemakaian`/`batasLonjakan` pada respons error).

---

## 1. Ringkasan Perbaikan per Item

| ID | Lokasi | Perubahan Utama | Status |
|---|---|---|---|
| `GAP-01` | `Code.gs` (`catatMeterPelanggan`) | Menyimpan snapshot JSON `{ meterKini, tarif, tunggakanLalu, biayaAir, totalTagihan }` di `AIR_MTR_PEND_<target>`. Saat retry, memverifikasi `meterKini`, memulihkan kolom 6 & 8 dari JSON (fallback ke kolom 8 atau `pelRec.saldo`), memanggil `flush()` sebelum menghapus penanda, dan mengembalikan `{ success: false, retryable: true }` tanpa menghapus penanda bila pemulihan gagal. | Selesai & Terverifikasi |
| `GAP-02` | `src/utils/offlineSync.ts` | Menambahkan `hasBlockingOfflineActions()` (mengecek item milik akun aktif dengan `retryableCount < MAX_RETRYABLE_BEFORE_ROTATE`) dan memakainya pada `sendOrQueueActionWithResult` agar item lama yang sudah diputar tidak memaksa aksi online baru masuk antrean. `hasPendingOfflineActions()` tetap utuh untuk pengaman logout/rollover. | Selesai & Terverifikasi |
| `GAP-03` | `src/components/modals/SyncModal.tsx`, `src/App.tsx` | Menambahkan `onDataVersionDetected` + state reaktif `pulledDataVersion` di `SyncModal` dan state `serverDataVersionState` + helper `syncServerDataVersion` di `App.tsx`, sehingga tombol **Ganti Data Master** langsung aktif setelah tarik data tanpa menunggu render ulang lain. | Selesai & Terverifikasi |
| `GAP-04` | `Api.gs` (`approveRevisionRequestApi_`), `src/App.tsx` (`handleApproveRevisionRequest`) | Meneruskan `konfirmasiLonjakan: true` saat disetujui ulang, menampilkan dialog konfirmasi lonjakan di `App.tsx` saat `result.code === 'LONJAKAN'`, dan **perbaikan tambahan di `Api.gs:4382–4392`**: meneruskan `code`, `pemakaian`, serta `batasLonjakan` dari hasil eksekusi agar tidak terpotong sebelum mencapai frontend. | Selesai & Terverifikasi |
| `GAP-05` | `Code.gs` (`prosesPembayaran` retry `[pending-saldo]`) | Memperbarui `INPUT METER` kolom 10 (`STATUS`) sesuai status bacaan meter & sisa tagihan (`LUNAS` / `BELUM LUNAS` / `BELUM INPUT`). | Selesai & Terverifikasi |
| `GAP-06` | `Code.gs` (`prosesPembayaran` retry `[pending-saldo]`) | Mengecek keberadaan `requestedId` di sheet `PEMBAYARAN` dan menambahkan baris yang hilang (dengan `totalTagihan = existingAmt + existingRem`) bila belum tertulis. | Selesai & Terverifikasi |
| `GAP-07` | `Code.gs` (`prosesPembayaran`) | Membersihkan seluruh kemunculan `/\[(pending-saldo|saldo-applied)\]/gi` dari `keterangan` pengguna sebelum disimpan dan pada jalur retry sebelum menambahkan satu `[saldo-applied]`. | Selesai & Terverifikasi |
| `GAP-08` | `Api.gs` (`approveRevisionRequestApi_`) | Meneruskan `periode: existingObj.periode || undefined` ke `revisiMeterPelanggan` (`REVISI_METER`) dan `batalCatatMeter` (`RESET_METER`) agar ajuan dari periode yang sudah ditutup tertahan dengan `PERIOD_CLOSED`. | Selesai & Terverifikasi |
| `GAP-09` | `src/utils/periodReports.ts` | Hanya memasukkan entri ke `reconstructedCustomers` ketika `hasReliableSource` bernilai benar, mencegah munculnya pelanggan berstatus `'LUNAS'` palsu pada bulan lama tanpa arsip/transaksi. | Selesai & Terverifikasi |
| `GAP-10` | `src/utils/offlineSync.ts`, `src/App.tsx` | Memancarkan peringatan `offline-storage-full` ketika daftar dead-letter melewati batas `500` entri dan catatan terlama terhapus otomatis, serta menambahkan tombol **Coba Ulang** pada banner dead-letter di `App.tsx` menggunakan `retryDeadLetterItem` + `flushOfflineActions`. | Selesai & Terverifikasi |

---

## 2. Hasil Verifikasi Nyata (Output Asli)

### A. Pemeriksaan Sintaks 4 File Apps Script (`node` `vm.Script`)
- `SYNTAX_OK Setup.gs`
- `SYNTAX_OK Code.gs`
- `SYNTAX_OK Api.gs`
- `SYNTAX_OK Migrasi.gs`
- (`SYNTAX_OK_ALL_4_GS` dikonfirmasi ulang setelah perbaikan tambahan `Api.gs:4382–4392`.)

### B. Simulasi Node `vm` Kasus Tepi (`GAP1`–`GAP5` & `GAP-08`)
```text
GAP2_EXPECTED_TOTAL: 140000 | GAP2_ACTUAL_CUST_SALDO: 140000 | RECOVERED: true | PEND_LEFT: null
GAP2_FAIL_PATH: success=false retryable=true pendPreserved=true
GAP1_CUST_STATUS: 0 LUNAS | GAP1_METER_COL10: LUNAS
GAP4_PEMBAYARAN_ROWS_AFTER_RETRY: 1 | RETRY_NOTE: "catatan [saldo-applied]"
GAP3_NOTE_WRITTEN: "catatan [saldo-applied]" | SUCCESS: true
GAP5_SPIKE_NO_CONFIRM: {"success":false,"code":"LONJAKAN","pemakaian":100,"batasLonjakan":50}
GAP5_SPIKE_CONFIRMED: {"success":true,"meterAfter":200,"statusAfter":"APPROVED"}
GAP8_OLD_PERIOD_REVISI: {"success":false,"code":"PERIOD_CLOSED"}
GAP8_OLD_PERIOD_RESET: {"success":false,"code":"PERIOD_CLOSED"}
ALL_API_GAP_SIMULATIONS_PASSED
```

### C. Unit Test, Type-Check, & Build Frontend
- **`bun run test` (Vitest v5.1.2):** `1 passed (1)`, **`148 passed (148)`** (termasuk tes regresi baru `GAP-02`, `GAP-09`/`S8`, dan `GAP-10`).
- **`tsc --noEmit` (`lint_applet`):** selesai tanpa error.
- **`compile_applet`:** `Build succeeded - the applet is compiled`.

---

## 3. Catatan Sisa & Langkah Manual Rilis Produksi

1. **Catatan UX kecil yang belum diubah:** `AMS-37` (`src/components/views/InputMeterView.tsx:283–289`) tetap membuka modal revisi tanpa prafill angka/foto baru dari form utama sehingga admin mengetik ulang angka yang ingin direvisi (aman secara data, hanya kenyamanan UI).
2. **Item pihak ketiga / platform yang sebelumnya ditangguhkan:** tetap sama seperti pada laporan `/audit/34` dan `/audit/35` (`uuid@8.3.2` moderate di dalam `exceljs`, dukungan browser Chrome 111+ untuk Tailwind CSS).
3. **Checklist manual sebelum pemakaian lapangan:**
   - Deploy ulang **4 file Apps Script** (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`) sebagai versi terbaru (`API_VERSION = 3`).
   - Jalankan sekali `pasangTriggerBackupHarian()` di editor Apps Script agar backup otomatis harian aktif.
   - Uji lapangan di perangkat Android (Chrome 111+) untuk alur catat meter offline, foto, pembayaran, dan persetujuan revisi lonjakan.
   - Verifikasi header keamanan `_headers` pada hosting Cloudflare.
