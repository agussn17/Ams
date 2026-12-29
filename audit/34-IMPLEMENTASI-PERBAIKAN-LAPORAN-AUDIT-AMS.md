# 34 — Laporan Perbaikan Berdasarkan `Laporan-Audit.md` (`AMS-01` s.d. `AMS-38`)

- **Tanggal:** 2026-12-28
- **Sumber Audit:** `/public/assets/aistudio/Laporan-Audit_fdd43548.md`
- **Versi Kontrak API:** `API_VERSION = 3` (`Api.gs`) & `REQUIRED_API_VERSION = 3` (`src/utils/offlineSync.ts`)
- **Status Kesiapan:** Perbaikan kode inti dan uji regresi otomatis selesai. Sebelum rilis produksi penuh, masih wajib dilakukan deployment ulang 4 file Apps Script (`Setup.gs`, `Code.gs`, `Api.gs`, `Migrasi.gs`), penyiapan trigger cadangan harian (`pasangTriggerBackupHarian()`), uji di perangkat Android nyata, serta verifikasi header HTTP di hosting produksi.

---

## 1. Ringkasan Hasil Verifikasi Langsung

| Pemeriksaan | Hasil | Keterangan |
|---|---|---|
| Sintaks Apps Script (`vm.Script`) | **LULUS** | `Setup.gs` (30.139 B), `Code.gs` (137.928 B), `Api.gs` (201.089 B), `Migrasi.gs` (17.025 B) |
| Unit test (`bun run test` / Vitest) | **LULUS (146/146)** | Mencakup 139 tes lama + 7 tes regresi baru (`API v3`, `S6`, `S7`, `S8`, `AMS-12`, `AMS-13`, `AMS-14`) |
| Simulasi backend Node `vm` (`S1`–`S5`) | **LULUS (6/6)** | `S1_PASSED`, `S1b_PASSED`, `S2_PASSED`, `S3_PASSED`, `S4_PASSED`, `S5_PASSED` |
| TypeScript (`tsc --noEmit` / `lint_applet`) | **LULUS** | 0 error |
| Build produksi (`compile_applet`) | **LULUS** | Build sukses |
| Audit dependensi (`bun audit --audit-level=high`) | **LULUS** | 0 kerentanan high/critical (214 paket diperiksa; 1 temuan moderate di bawah ambang batas) |

---

## 2. Status Penanganan Temuan `AMS-01` s.d. `AMS-38`

### A. KRITIS
| ID | Status | Ringkasan Perubahan |
|---|---|---|
| `AMS-01` | **Diperbaiki & Teruji (`S1`, `S1b`)** | `Code.gs` (`prosesPembayaran`) mengganti heuristik numerik saat retry dengan penanda eksplisit `[pending-saldo]` di kolom K saat menulis baris transaksi, lalu menggantinya menjadi `[saldo-applied]` setelah `DATA PELANGGAN` dan `INPUT METER` selesai diperbarui. Retry hanya menerapkan ulang saldo jika penanda `[pending-saldo]` masih ada. |
| `AMS-02` | **Diperbaiki & Teruji (`S3`)** | `Api.gs` (`updateCustomerApi`) mewajibkan `expectedDataVersion` atau pasangan `prevMeterAwal`/`prevTunggakan` ketika saldo/meter awal diubah (`VERSION_CONFLICT` / `VERSION_REQUIRED` / `STALE_CUSTOMER`). `src/App.tsx` (`handleUpdateCustomer`) hanya mengirim field yang berubah beserta `prev*`, `expectedDataVersion`, dan `{ allowQueue: false }`. |

### B. TINGGI
| ID | Status | Ringkasan Perubahan |
|---|---|---|
| `AMS-03` | **Diperbaiki & Teruji (`S2`)** | `Code.gs` (`catatMeterPelanggan`) memasang penanda `AIR_MTR_PEND_<target>` di `ScriptProperties` sebelum menulis `meterKini`, dan baru menghapusnya setelah sinkronisasi saldo/status pelanggan selesai. Retry dengan angka meter sama akan memulihkan tagihan jika penanda masih ada (`recoveredBilling: true`). |
| `AMS-04` | **Diperbaiki & Teruji (`S5`)** | `Code.gs` (`revisiMeterPelanggan`, `batalCatatMeter`) memeriksa `PERIOD_CLOSED` terhadap `SETTING!B3`, `STALE_METER` terhadap `expectedMeterKini`, dan deduplikasi `AIR_RESET_<requestKey>` pada pembatalan. `Api.gs` meneruskan opsi tersebut dan `src/App.tsx` mengirim `periode`, `expectedMeterKini`, serta `actionId` (dengan `{ allowQueue: false }` pada `resetMeter`). |
| `AMS-05` | **Diperbaiki & Teruji (`S4`)** | `Code.gs` (`rekonsiliasiKas`) menerima `expectedTotalKasTercatat` dan menolak dengan `CASH_CHANGED` jika total server berubah. `Api.gs` meneruskan argumen ke-8 dan `src/App.tsx` mengirim total kas aktif dengan `{ allowQueue: false }`. |
| `AMS-06` | **Diperbaiki & Teruji (`S6`)** | `src/utils/offlineSync.ts` melacak `retryableCount`; setelah 3 kegagalan `retryable` berturut-turut, item diberi backoff dan diputar ke belakang antrean tanpa dihapus agar item sehat di belakangnya tetap dapat tersinkronisasi. |
| `AMS-07` | **Diperbaiki & Teruji (`S7`)** | `MAX_DEAD_LETTERS` dinaikkan dari `50` menjadi `500`, ditambah helper `exportDeadLettersJson()` dan `retryDeadLetterItem()`, serta tombol **Unduh Daftar** di banner aksi ditolak pada `src/App.tsx`. |
| `AMS-08` | **Diperbaiki (kode)** | `Code.gs` (`arsipkanPeriode`) menyimpan penanda selesai `AIR_ARCHIVE_OK_<PERIODE>` di `ScriptProperties`. Jika sheet arsip ditemukan tanpa penanda selesai, arsip dibuat ulang dari data aktif sebelum sheet operasional dikosongkan. |
| `AMS-09` | **Diperbaiki (kode) — Butuh Setup Trigger** | `Code.gs` (`eksekusiTutupPeriode`) membuat cadangan Drive otomatis (`BACKUP_TUTUP_PERIODE_<periode>_<stamp>`) dengan membersihkan sheet `USERS` pada salinan backup sebelum arsip/clear; tutup periode dibatalkan jika backup gagal. Ditambahkan helper `buatBackupHarianOtomatis()` dan `pasangTriggerBackupHarian()` (perlu dijalankan sekali oleh admin di editor Apps Script). |
| `AMS-10` | **Diperbaiki (kode)** | `src/App.tsx` (`performSessionExit`) mempertahankan `STORAGE_KEY_USERS` dan daftar verifier lokal (tetap dibatasi masa berlaku 7 hari `lastOnlineLoginAt` di `LoginView`) agar petugas lapangan tetap dapat masuk secara offline setelah logout/sesi habis, sambil tetap menghapus token sesi dan cache data operasional. |
| `AMS-11` | **Diperbaiki (kode)** | `Api.gs` (`doPost` `catch`) memanggil `clearAllDataCache_()` dan `naikkanDataVersion_()` saat terjadi exception pada aksi mutasi agar perangkat lain menyegarkan data terbaru. |

### C. SEDANG & RENDAH (Perubahan Kode Langsung)
| ID | Status | Ringkasan Perubahan |
|---|---|---|
| `AMS-12` | **Diperbaiki & Teruji** | `src/utils/offlineSync.ts` mengembalikan `serverData` (`noTransaksi`, `jumlahBayar`, `diterima`, `kembalian`, `sisaTunggakan`, `statusPembayaran`, `photoWarning`) dan `src/App.tsx` memakainya untuk menyelaraskan transaksi tersinkron dan popup pembayaran/kembalian. |
| `AMS-13` | **Diperbaiki & Teruji** | `sendOrQueueActionWithResult` mengantrekan aksi baru di belakang antrean offline yang sudah ada untuk menjaga urutan FIFO saat `allowQueue !== false`. |
| `AMS-14` | **Diperbaiki & Teruji** | `sendOrQueueActionWithResult` dan `flushQueue` hanya menghapus foto lokal IndexedDB jika server tidak mengembalikan `photoWarning`. |
| `AMS-15` | **Diperbaiki (kode)** | `Api.gs` (`approveRevisionRequestApi_`) meneruskan `expectedMeterKini` dari `dataLama`, `actionId: idAjuan` pada `RESET_METER`, dan tidak lagi memaksa `konfirmasiLonjakan: true`. |
| `AMS-19` | **Diperbaiki (kode)** | `Setup.gs` (`setupSemuaSheetInternal_`) selalu meneruskan `false` ke `setupSheetUsers`, `setupSheetAuditLog`, dan `setupSheetPengajuanRevisi`, serta menghapus penghapusan arsip saat reset paksa. |
| `AMS-20` | **Diperbaiki (kode)** | `src/App.tsx` (`handleResetDefault`) menolak reset sistem jika masih ada antrean offline di perangkat (`hasAnyPendingOfflineActions()`). |
| `AMS-21` | **Diperbaiki (kode)** | `Migrasi.gs` (`migrasiV2`) dilindungi `LockService.getScriptLock().tryLock(25000)` dengan `releaseLock()` pada `finally`. |
| `AMS-22` | **Diperbaiki (kode)** | `src/App.tsx` (`handleConfirmRollover`) dan `src/components/modals/PeriodeRolloverModal.tsx` memblokir tutup periode jika `deadLetterCount > 0`. |
| `AMS-23` | **Diperbaiki (kode)** | `Api.gs` (`sinkronkanSemuaDataDariApp`) mewajibkan `expectedDataVersion` untuk `mode === "replace-master"`. |
| `AMS-24` | **Diperbaiki (kode)** | `Code.gs` (`revisiPembayaranApi`) menyimpan `kasir: oldCashier` dan `direvisiOleh: actorName` pada `_audit.sesudah` (kolom H kasir asli tetap tidak diubah). |
| `AMS-29` | **Diperbaiki (kode)** | `public/sw.js` menaikkan cache ke `air-pages-v7` / `air-assets-v7` dan menambahkan timeout 8 detik (`AbortController`) pada navigasi dokumen sebelum fallback ke cache/`offline.html`. |
| `AMS-32` | **Diperbaiki (kode)** | `Code.gs` (`catatMeterPelanggan`, `revisiMeterPelanggan`) membulatkan `biayaAir` dan `totalTagihan` dengan `Math.round(...)` agar angka meter desimal tidak meninggalkan sisa pecahan rupiah. |
| `AMS-34` | **Diperbaiki & Teruji (`S8`)** | `src/utils/periodReports.ts` (`reconstructReportForMonthKey`) menandai bulan lama tanpa arsip dan tanpa transaksi sebagai `BELUM INPUT` (`isRecorded: false`), bukan `LUNAS`. |
| `AMS-35` | **Diperbaiki (kode)** | `src/App.tsx` (`triggerJsonBackupDownload`, `handleExportJson`) menyertakan `historyScope` & `historyRangeNote` serta menampilkan peringatan jika ekspor hanya mencakup riwayat terbaru (3 bulan terakhir). |
| `AMS-36` | **Diperbaiki (kode)** | `Code.gs` (`resetSemuaDataOperasional_`) mempertahankan sheet `ARSIP *` dan foto arsip kecuali `options.includeArchives === true`. |
| `AMS-37` | **Diperbaiki (kode)** | `src/components/views/InputMeterView.tsx` membuka jendela Revisi Meter (wajib isi alasan koreksi) alih-alih mengisi otomatis `"Koreksi cepat dari Form Catat"`. |
| `AMS-38` | **Diperbaiki (kode)** | `src/components/modals/SyncModal.tsx` menonaktifkan dan menolak `replace-master` bila `expectedDataVersion` dari penarikan server terbaru belum tersedia. |

### D. Catatan Kebijakan / Ditunda / Langkah Operasional Manual
| ID | Status | Keterangan |
|---|---|---|
| `AMS-16`, `AMS-17`, `AMS-25`, `AMS-26`, `AMS-27`, `AMS-28`, `AMS-30`, `AMS-31`, `AMS-33` | **Didokumentasikan / Kebijakan Platform** | Terkait batasan desain Apps Script / Cloudflare / PWA offline (hash HMAC-SHA256 3.000 iterasi di runtime GAS, proteksi sheet peringatan, token/verifier offline di `localStorage` dengan batas 7 hari, scope respons `pencatat`, konfigurasi `_headers` Cloudflare Pages, dan bundling `?raw` file Apps Script). Audit log login dan pemangkasan payload `pencatat` dapat dijadwalkan di iterasi berikutnya bila dibutuhkan. |
| `AMS-18` | **Didokumentasikan** | Output Tailwind menggunakan `@layer` dan `color-mix()` sehingga disarankan menggunakan **Android dengan Chrome 111+** untuk tampilan penuh di perangkat lapangan. |
| Dependensi | **Dipantau** | `bun audit --audit-level=high` bersih (0 high/critical); 1 temuan moderate berada di bawah ambang batas (dependensi `exceljs`). |

---

## 3. Daftar Periksa Sebelum Rilis Produksi (Manual)
1. **Deploy ulang backend Apps Script:** Salin `Setup.gs`, `Code.gs`, `Api.gs`, dan `Migrasi.gs` ke proyek Apps Script, buat deployment Web App baru (`API_VERSION = 3`).
2. **Aktifkan backup harian:** Jalankan fungsi `pasangTriggerBackupHarian()` sekali dari editor Apps Script.
3. **Verifikasi hosting & header HTTP:** Setelah deploy frontend ke Cloudflare Pages, pastikan header keamanan dari `_headers` benar-benar terkirim.
4. **Uji perangkat lapangan:** Uji alur login offline, catat meter dengan foto, bayar cicilan/lunas, serta tutup periode pada Android (Chrome 111+) di lingkungan staging sebelum dipakai operasional harian.
