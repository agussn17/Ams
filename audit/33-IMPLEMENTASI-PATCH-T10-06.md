# 33 — IMPLEMENTASI PATCH BACKEND `T10-06` (IDEMPOTENSI `actionId` PADA `saveMeter`)

- **Tanggal Implementasi:** 26 Desember 2026
- **Acuan:** `audit/32-AUDIT-ULANG-PASCA-WAVE-1-2-3.md` (Temuan `T10-06` — dedup sisi server untuk `saveMeter`)

---

## 1. Perubahan Kode

| File | Ringkasan Perubahan |
|---|---|
| `Api.gs` | Pada rute `action === "saveMeter"`, meneruskan `data.actionId` sebagai argumen ke-6 ke `catatMeterPelanggan(...)`. |
| `Code.gs` | Menambahkan parameter opsional `actionId` pada `catatMeterPelanggan(idPelanggan, meterKini, petugas, fotoMeter, konfirmasiLonjakan, actionId)` mengikuti pola sanitasi `requestKey` (`[^A-Za-z0-9-]`, maks `80` karakter) dan `CacheService.getScriptCache()` TTL `21600` detik (key `AIR_SAVEMETER_<requestKey>`). |

**Perilaku Keamanan & Kompatibilitas:**
- Cache hit hanya dikembalikan sebagai `alreadyProcessed: true` bila **`cachedSave.id === target && Number(cachedSave.meterKini) === meterKini`** (mencegah *replay* dengan payload berbeda menyamarkan konflik).
- Cache hanya ditulis setelah `SpreadsheetApp.flush()` pada penyimpanan berhasil, sehingga validasi gagal (`LONJAKAN`, foto tidak valid, `meterKini < meterLalu`) tidak pernah meracuni cache idempotensi.
- Saat cache miss namun sheet menunjukkan `sudahInput && Number(meterTercatat) === meterKini`, perilaku `alreadyProcessed: true` tetap berjalan dan cache di-*seed* ulang jika `saveMeterCacheKey` tersedia.
- Panggilan lama tanpa `actionId` (termasuk dialog sheet internal `Code.gs`) tetap berjalan normal tanpa perubahan perilaku.

---

## 2. Hasil Verifikasi Otomatis

| Pemeriksaan | Hasil Aktual |
|---|---|
| `compile_applet` (Vite build) | **PASS** — `Build succeeded - the applet is compiled` |
| `lint_applet` (`tsc --noEmit`) | **PASS** — `Linting completed successfully` (`0` error) |
| `bun run test` (`vitest run` v5.1.2) | **PASS** — **`139/139` tests passed** (`432ms` tes / `1.43s` total) |
| `vm.Script` sintaks `*.gs` | **PASS** — `GS_OK: Api.gs`, `Code.gs`, `Migrasi.gs`, `Setup.gs` |
| Node `vm` smoke test `catatMeterPelanggan` | **PASS (`T10_06_SMOKE_OK`)** — `R1` menulis sekali (`reads=1`, `photoUploads=1`); `R2` retry `actionId`+`id`+`meterKini` sama mengembalikan `alreadyProcessed=true` tanpa baca sheet tambahan (`reads=1`) dan tanpa unggah foto ulang (`photoUploads=1`); `R3` dengan `actionId` sama tetapi `meterKini` berbeda (`115`) ditolak (`success=false`, `"Meter Budi sudah tercatat (110). Minta Admin merevisi."`). |

---

## 3. Catatan Deploy

- Perubahan `Api.gs` dan `Code.gs` belum disalin/dideploy ke Google Apps Script staging atau produksi dari workspace ini.
- Salin `Api.gs`, `Code.gs`, `Setup.gs`, dan `Migrasi.gs` terbaru ke GAS staging, lalu lanjutkan checklist uji runtime dan perangkat fisik pada `audit/25-PANDUAN-UJI-STAGING-DAN-PERANGKAT.md`.
