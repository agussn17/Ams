/// <reference types="node" />
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGasMockRuntime, GasMockEnv } from './gasMockRuntime';
import {
  canApplySnapshotResponse,
  clearOfflineQueue,
  flushOfflineActions,
  isSnapshotUnstableResponse,
  loadDeadLetters,
  loadOfflineQueue,
  MAX_RETRYABLE_BEFORE_ROTATE,
  saveOfflineQueue,
  sendOrQueueActionWithResult,
  setOfflineContext,
  setWritesBlockedByApiVersion
} from '../utils/offlineSync';

const VALID_GAS_URL = 'https://script.google.com/macros/s/AKfycbxTestMockDeployment12345/exec';
const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

function seedUsers(env: GasMockEnv) {
  const sheetUsers = env.ss.getSheetByName('USERS')!;
  const adminHash = env.ctx.hashPasswordGas('AdminPass#123');
  const petugasHash = env.ctx.hashPasswordGas('PetugasPass#123');
  const pencatatHash = env.ctx.hashPasswordGas('PencatatPass#123');
  sheetUsers.appendRow(['U001', 'admin', adminHash, 'admin', 'Admin Utama', '']);
  sheetUsers.appendRow(['U002', 'petugas1', petugasHash, 'petugas', 'Petugas Lapangan', '']);
  sheetUsers.appendRow(['U003', 'pencatat1', pencatatHash, 'pencatat', 'Pencatat Meter', '']);
}

function createBootstrappedEnv(): GasMockEnv {
  const env = createGasMockRuntime();
  env.ctx.setupSemuaSheet();
  env.ss.getSheetByName('SETTING')!.getRange('B3').setValue('Desember 2026');
  seedUsers(env);
  return env;
}

describe('Backend GAS Integration Suite (10 Pengujian Aktual Setup/Migrasi/Api/Code)', () => {
  // Fixture memakai periode Desember 2026, jadi jam tes dikunci agar hasil tidak berubah mengikuti tanggal hari ini.
  // toFake: ['Date'] menjaga timer/promise nyata tetap berjalan; shouldAdvanceTime menjaga TTL dan timeout tetap maju.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-15T12:00:00+07:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('1. Setup 10 Sheet & Rumus (Setup.gs): membuat 10 sheet lengkap tanpa #ERROR!', () => {
    const env = createGasMockRuntime();
    env.ctx.setupSemuaSheet();

    const expectedSheets = [
      'SETTING',
      'DATA PELANGGAN',
      'INPUT METER',
      'PEMBAYARAN',
      'RIWAYAT PEMBAYARAN',
      'LAPORAN',
      'DASHBOARD',
      'USERS',
      'AUDIT_LOG',
      'PENGAJUAN_REVISI'
    ];
    for (const name of expectedSheets) {
      expect(env.ss.getSheetByName(name), `Sheet ${name} harus ada`).not.toBeNull();
    }
    expect(env.ss.getSheets().length).toBe(10);

    // Header checks
    expect(env.ss.getSheetByName('DATA PELANGGAN')!.getRange('A1:E1').getValues()[0]).toEqual([
      'ID', 'Nama Pelanggan', 'Meter Awal', 'Tunggakan', 'Status'
    ]);
    expect(env.ss.getSheetByName('INPUT METER')!.getRange('A1:K1').getValues()[0][10]).toBe('LINK FOTO');
    expect(env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!.getRange('I1:L1').getValues()[0]).toEqual([
      'SERVER_TS', 'CLIENT_TS', 'CATATAN', 'KASIR_USERNAME'
    ]);
    expect(env.ss.getSheetByName('AUDIT_LOG')!.getRange('A1:K1').getValues()[0].length).toBe(11);
    expect(env.ss.getSheetByName('PENGAJUAN_REVISI')!.getRange('A1:P1').getValues()[0].length).toBe(16);

    // Ensure zero formula errors across all sheets
    const errors = env.findFormulaErrors();
    expect(errors).toEqual([]);
  });

  it('2. Migrasi V2 & Proteksi (Migrasi.gs): dryRun lalu migrasiV2 idempoten', () => {
    const env = createGasMockRuntime();
    env.ctx.setupSemuaSheet();

    // Simulasikan spreadsheet versi lama: hapus header I:L, hapus SETTING!B8:B9, dan lepas proteksi
    const riwayat = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    riwayat.getRange('I1:L1').clearContent();
    const setting = env.ss.getSheetByName('SETTING')!;
    setting.getRange('A8:B9').clearContent();
    for (const sh of env.ss.getSheets()) {
      sh.protections = [];
    }

    const dryRes = env.ctx.migrasiV2DryRun();
    expect(dryRes.success).toBe(true);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.changedCount).toBeGreaterThan(0);
    // Dry-run tidak boleh mengubah sheet
    expect(riwayat.getRange('I1').getValue()).toBe('');
    expect(setting.getRange('B8').getValue()).toBe('');

    const runRes = env.ctx.migrasiV2();
    expect(runRes.success).toBe(true);
    expect(runRes.dryRun).toBe(false);
    expect(runRes.backupName).toMatch(/^BACKUP_MIGRASI_V2_/);
    expect(riwayat.getRange('I1:L1').getValues()[0]).toEqual([
      'SERVER_TS', 'CLIENT_TS', 'CATATAN', 'KASIR_USERNAME'
    ]);
    expect(setting.getRange('B8').getValue()).toBe(40);
    expect(setting.getRange('B9').getValue()).toBe(50000);

    for (const name of [
      'SETTING', 'DATA PELANGGAN', 'INPUT METER', 'PEMBAYARAN',
      'RIWAYAT PEMBAYARAN', 'LAPORAN', 'DASHBOARD', 'USERS',
      'AUDIT_LOG', 'PENGAJUAN_REVISI'
    ]) {
      const prots = env.ss.getSheetByName(name)!.getProtections('SHEET');
      expect(prots.length, `Sheet ${name} harus terproteksi`).toBeGreaterThan(0);
      expect(prots[0].isWarningOnly()).toBe(true);
    }

    // Idempoten: jalankan kedua kali tidak mengubah apa pun
    const secondRun = env.ctx.migrasiV2();
    expect(secondRun.success).toBe(true);
    expect(secondRun.changedCount).toBe(0);
  });

  it('3. Login PBKDF2 & Rate-Limit (Api.gs): RFC 2898, auto-upgrade sha256:, dan lockout setelah 5x gagal', () => {
    const env = createBootstrappedEnv();
    const sheetUsers = env.ss.getSheetByName('USERS')!;

    // Verifikasi hash tersimpan adalah PBKDF2 RFC 2898 (3.000 iterasi)
    const storedAdminHash = String(sheetUsers.getRange(2, 3).getValue());
    expect(storedAdminHash).toMatch(/^pbkdf2_rfc2898_sha256\$3000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);

    // Login PBKDF2 berhasil
    const okAdmin = env.loginAs('admin', 'AdminPass#123');
    expect(okAdmin.raw.success).toBe(true);
    expect(typeof okAdmin.token).toBe('string');

    // Auto-upgrade dari hash legacy sha256:
    const legacyPass = 'LegacyPass#99';
    const legacySha = 'sha256:' + crypto.createHash('sha256').update(legacyPass).digest('hex');
    sheetUsers.appendRow(['U004', 'legacyuser', legacySha, 'petugas', 'Legacy User', '']);
    const legacyLogin = env.loginAs('legacyuser', legacyPass);
    expect(legacyLogin.raw.success).toBe(true);
    const upgradedHash = String(sheetUsers.getRange(5, 3).getValue());
    expect(upgradedHash).toMatch(/^pbkdf2_rfc2898_sha256\$3000\$/);

    // Rate limit setelah 5x gagal password
    let lastRes: any = null;
    for (let i = 0; i < 5; i++) {
      lastRes = env.loginAs('petugas1', 'PasswordSalah!').raw;
      expect(lastRes.success).toBe(false);
    }
    expect(lastRes.rateLimited).toBe(true);

    // Percobaan ke-6 meski password BENAR harus tetap terblokir lockout
    const blockedRes = env.loginAs('petugas1', 'PetugasPass#123').raw;
    expect(blockedRes.success).toBe(false);
    expect(blockedRes.rateLimited).toBe(true);
  });

  it('4. Pembekuan Tarif Tengah Bulan (Api.gs & Code.gs): tagihan A tetap tarif lama, B pakai tarif baru', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    // Tambah pelanggan A dan B
    expect(env.invokePost('addCustomer', { id: 'P001', nama: 'Pelanggan A', meterAwal: 100, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'P002', nama: 'Pelanggan B', meterAwal: 50, tunggakan: 0 }, adminToken).success).toBe(true);

    // Catat meter Pelanggan A saat tarif default = 19.000
    const saveA = env.invokePost('saveMeter', {
      id: 'P001',
      meterKini: 110,
      periode: 'Desember 2026',
      actionId: 'MTR-A-00001'
    }, petugasToken);
    expect(saveA.success).toBe(true);
    expect(saveA.tarif).toBe(19000);
    expect(saveA.totalTagihan).toBe(190000);

    // Ubah tarif default ke 25.000 di tengah bulan
    const updSetting = env.invokePost('updateSettings', {
      tarifDefault: 25000,
      alasan: 'Penyesuaian tarif tengah bulan'
    }, adminToken);
    expect(updSetting.success).toBe(true);

    // Catat meter Pelanggan B -> harus memakai tarif baru 25.000
    const saveB = env.invokePost('saveMeter', {
      id: 'P002',
      meterKini: 60,
      periode: 'Desember 2026',
      actionId: 'MTR-B-00001'
    }, petugasToken);
    expect(saveB.success).toBe(true);
    expect(saveB.tarif).toBe(25000);
    expect(saveB.totalTagihan).toBe(250000);

    // Pastikan tagihan Pelanggan A di sheet INPUT METER tetap beku pada tarif 19.000!
    const inputSheet = env.ss.getSheetByName('INPUT METER')!;
    expect(inputSheet.getRange(2, 6).getFormula()).toBe(''); // sudah dibekukan jadi nilai statis
    expect(Number(inputSheet.getRange(2, 6).getValue())).toBe(19000);
    expect(Number(inputSheet.getRange(2, 9).getValue())).toBe(190000);
    expect(Number(inputSheet.getRange(3, 6).getValue())).toBe(25000);
    expect(Number(inputSheet.getRange(3, 9).getValue())).toBe(250000);
  });

  it('5. Upload Foto Drive & Akses Privat (Code.gs & Api.gs): simpan PRIVATE ke folder periode & ambil kembali', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken, user: petugasUser } = env.loginAs('petugas1', 'PetugasPass#123');

    env.invokePost('addCustomer', { id: 'P001', nama: 'Budi Foto', meterAwal: 10, tunggakan: 0 }, adminToken);

    const saveRes = env.invokePost('saveMeter', {
      id: 'P001',
      meterKini: 20,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-FOTO-001'
    }, petugasToken);
    expect(saveRes.success).toBe(true);
    expect(saveRes.fotoUrl).toMatch(/^https:\/\/drive\.google\.com\/file\/d\/FILE_\d+\/view$/);

    // Cek file tersimpan di folder BANYU_DATA / FOTO METER / Desember 2026 dengan akses PRIVATE
    const rootFolder = Array.from(env.driveFolders.values()).find(f => !f.parentId && f.name === 'BANYU_DATA');
    expect(rootFolder).toBeDefined();
    const fotoRootFolder = Array.from(env.driveFolders.values()).find(
      f => f.parentId === rootFolder!.id && f.name === 'FOTO METER'
    );
    expect(fotoRootFolder).toBeDefined();
    const periodFolder = Array.from(env.driveFolders.values()).find(
      f => f.parentId === fotoRootFolder!.id && f.name === 'Desember 2026'
    );
    expect(periodFolder).toBeDefined();
    const uploadedFile = Array.from(env.driveFiles.values()).find(f => f.parentFolderId === periodFolder!.id);
    expect(uploadedFile).toBeDefined();
    expect(uploadedFile!.getSharingAccess()).toBe('PRIVATE');
    expect(uploadedFile!.getSharingPermission()).toBe('NONE');

    // Ambil kembali lewat ambilFotoMeterApi_ (dan via doPost getPhoto)
    const fetched = env.ctx.ambilFotoMeterApi_(saveRes.fotoUrl, petugasUser);
    expect(fetched.success).toBe(true);
    expect(fetched.dataUrl).toBe(VALID_PNG_DATA_URL);

    // File yang tidak terdaftar di INPUT METER harus ditolak
    const unauthRes = env.ctx.ambilFotoMeterApi_('FILE_99999', petugasUser);
    expect(unauthRes.success).toBe(false);
  });

  it('6. Idempotensi & Pemulihan Crash (Code.gs): duplicate TRX, [pending-saldo], dan AIR_MTR_PEND_', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    env.invokePost('addCustomer', { id: 'P001', nama: 'Siti Idem', meterAwal: 0, tunggakan: 100000 }, adminToken);

    // 6a. Idempotensi processPayment
    const pay1 = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 40000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261201-IDEM001',
      periode: 'Desember 2026'
    }, petugasToken);
    expect(pay1.success).toBe(true);
    expect(pay1.sisaTunggakan).toBe(60000);

    const pay2 = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 40000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261201-IDEM001',
      periode: 'Desember 2026'
    }, petugasToken);
    expect(pay2.success).toBe(true);
    expect(pay2.alreadyProcessed).toBe(true);
    expect(Number(env.ss.getSheetByName('DATA PELANGGAN')!.getRange(2, 4).getValue())).toBe(60000);

    // 6b. Simulasi crash tengah pembayaran: baris RIWAYAT PEMBAYARAN punya [pending-saldo],
    // sementara DATA PELANGGAN & PEMBAYARAN belum tersinkron.
    const riwayat = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    riwayat.appendRow([
      'TRX-20261202-CRASH01',
      '2026-12-02 10:00:00',
      'P001',
      'Siti Idem',
      20000,
      40000,
      'Tunai',
      'Petugas Lapangan',
      '2026-12-02 10:00:00',
      '',
      'Cicilan crash [pending-saldo]',
      'petugas1'
    ]);
    const recoverPay = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 20000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261202-CRASH01',
      periode: 'Desember 2026'
    }, petugasToken);
    expect(recoverPay.success).toBe(true);
    expect(recoverPay.alreadyProcessed).toBe(true);
    expect(Number(env.ss.getSheetByName('DATA PELANGGAN')!.getRange(2, 4).getValue())).toBe(40000);
    expect(String(riwayat.getRange(3, 11).getValue())).toContain('[saldo-applied]');
    expect(String(riwayat.getRange(3, 11).getValue())).not.toContain('[pending-saldo]');

    // 6c. Simulasi crash tengah catatMeterPelanggan via AIR_MTR_PEND_
    env.invokePost('addCustomer', { id: 'P002', nama: 'Andi Crash', meterAwal: 10, tunggakan: 0 }, adminToken);
    const inputSheet = env.ss.getSheetByName('INPUT METER')!;
    inputSheet.getRange(3, 4).setValue(25); // Meter Kini tertulis sebelum tagihan & saldo tersimpan
    env.properties.set('AIR_MTR_PEND_P002', JSON.stringify({
      meterKini: 25,
      tarif: 19000,
      tunggakanLalu: 0,
      biayaAir: 285000,
      totalTagihan: 285000
    }));
    const recoverMeter = env.ctx.catatMeterPelanggan('P002', 25, 'Petugas', '', false, 'MTR-CRASH-002');
    expect(recoverMeter.success).toBe(true);
    expect(recoverMeter.alreadyProcessed).toBe(true);
    expect(recoverMeter.recoveredBilling).toBe(true);
    expect(env.properties.has('AIR_MTR_PEND_P002')).toBe(false);
    expect(Number(env.ss.getSheetByName('DATA PELANGGAN')!.getRange(3, 4).getValue())).toBe(285000);
  });

  it('7. Maker-Checker & Perbaikan ACC-01..05 (Api.gs & Code.gs): hak akses, konflik, periode, stale, rumus E/G/I, dan sisa cicilan', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const { token: pencatatToken } = env.loginAs('pencatat1', 'PencatatPass#123');

    env.invokePost('addCustomer', { id: 'P001', nama: 'Wati Uji', meterAwal: 100, tunggakan: 0 }, adminToken);
    env.invokePost('saveMeter', { id: 'P001', meterKini: 110, periode: 'Desember 2026', actionId: 'MTR-WATI-1' }, pencatatToken); // tagihan = 190.000

    // Bayar cicilan 1 = 50.000 (sisa 140.000) dan cicilan 2 = 140.000 (sisa 0)
    const c1 = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 50000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261205-CICIL01',
      periode: 'Desember 2026'
    }, petugasToken);
    expect(c1.success).toBe(true);
    const c2 = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 140000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261206-CICIL02',
      periode: 'Desember 2026'
    }, petugasToken);
    expect(c2.success).toBe(true);

    // 7a. ACC-01: pembayaran online & offline beda periode sama-sama ditolak PERIOD_CLOSED
    const badOnline = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 10000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261101-BADONL1',
      offlineQueued: false,
      periode: 'November 2026'
    }, petugasToken);
    expect(badOnline.success).toBe(false);
    expect(badOnline.code).toBe('PERIOD_CLOSED');

    const badOffline = env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 10000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261101-BADOFF1',
      offlineQueued: true,
      periode: 'November 2026'
    }, petugasToken);
    expect(badOffline.success).toBe(false);
    expect(badOffline.code).toBe('PERIOD_CLOSED');

    // 7b. Pencatat ditolak mengajukan REVISI_BAYAR
    const pencatatPayRev = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_BAYAR',
      targetId: 'TRX-20261205-CICIL01',
      alasan: 'Coba revisi bayar sebagai pencatat',
      dataBaru: { jumlahBayar: 40000, metode: 'Tunai' }
    }, pencatatToken);
    expect(pencatatPayRev.success).toBe(false);
    expect(pencatatPayRev.forbidden).toBe(true);

    // 7c. ACC-04: Konflik PENDING REVISI_METER vs RESET_METER
    const revMeterReq = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'P001',
      periode: 'Desember 2026',
      alasan: 'Koreksi meter Wati sedikit',
      dataBaru: { meterLalu: 100, meterKini: 112 }
    }, pencatatToken);
    expect(revMeterReq.success).toBe(true);
    const conflictResetReq = env.invokePost('submitRevisionRequest', {
      tipe: 'RESET_METER',
      targetId: 'P001',
      periode: 'Desember 2026',
      alasan: 'Reset meter Wati yang sedang diajukan revisi'
    }, pencatatToken);
    expect(conflictResetReq.success).toBe(false);
    expect(conflictResetReq.code).toBe('CONFLICTING_PENDING');
    // Reject agar bersih
    env.invokePost('rejectRevisionRequest', { idAjuan: revMeterReq.request.idAjuan, catatanAdmin: 'Batal uji' }, adminToken);

    // 7d. ACC-02 & ACC-05: Ajukan REVISI_BAYAR pada CICIL01 (50.000 -> 40.000),
    // lalu Admin revisi langsung dulu menjadi 45.000 -> approval lama harus ditolak STALE_PAYMENT!
    const revPayReq = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_BAYAR',
      targetId: 'TRX-20261205-CICIL01',
      alasan: 'Nominal cicilan 1 salah ketik',
      dataBaru: { jumlahBayar: 40000, metode: 'Tunai' }
    }, petugasToken);
    expect(revPayReq.success).toBe(true);

    const directRev = env.invokePost('revisePayment', {
      noTransaksi: 'TRX-20261205-CICIL01',
      jumlahBayarBaru: 45000,
      metode: 'Tunai',
      alasan: 'Admin koreksi cicilan pertama'
    }, adminToken);
    expect(directRev.success).toBe(true);
    // ACC-05: sisaTunggakan historis CICIL01 harus 140.000 - (45.000 - 50.000) = 145.000, sedangkan saldo pelanggan = 5.000
    expect(directRev.sisaTunggakan).toBe(145000);
    expect(directRev.tunggakan).toBe(5000);

    const staleApprove = env.invokePost('approveRevisionRequest', {
      idAjuan: revPayReq.request.idAjuan
    }, adminToken);
    expect(staleApprove.success).toBe(false);
    expect(staleApprove.code).toBe('STALE_PAYMENT');

    // 7e. ACC-03: Reset meter memulihkan formula E, G, I jika sebelumnya tertimpa nilai statis
    env.invokePost('addCustomer', { id: 'P002', nama: 'Dodi Reset', meterAwal: 10, tunggakan: 0 }, adminToken);
    env.invokePost('saveMeter', { id: 'P002', meterKini: 20, periode: 'Desember 2026', actionId: 'MTR-DODI-1' }, pencatatToken);
    const inputSheet = env.ss.getSheetByName('INPUT METER')!;
    inputSheet.getRange(3, 5).setValue(10);
    inputSheet.getRange(3, 7).setValue(190000);
    inputSheet.getRange(3, 9).setValue(190000);
    const resetRes = env.invokePost('resetMeter', {
      id: 'P002',
      actionId: 'RST-DODI-0001',
      alasan: 'Reset salah input pelanggan Dodi',
      periode: 'Desember 2026'
    }, adminToken);
    expect(resetRes.success).toBe(true);
    expect(inputSheet.getRange(3, 5).getFormula()).toContain('IF(D3=');
    expect(inputSheet.getRange(3, 7).getFormula()).toContain('IF(E3=');
    expect(inputSheet.getRange(3, 9).getFormula()).toContain('IF(G3=');
  });

  it('8. Rekonsiliasi Kas (Code.gs): CASH_CHANGED, RECON_LIMIT, dan pencatatan PENYESUAIAN', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    env.invokePost('addCustomer', { id: 'P001', nama: 'Rina Kas', meterAwal: 0, tunggakan: 100000 }, adminToken);
    env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 100000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261210-KAS0001',
      periode: 'Desember 2026'
    }, petugasToken);

    // CASH_CHANGED jika expectedTotalKasTercatat tidak sesuai server (100.000)
    const cashChanged = env.invokePost('reconcileCash', {
      targetKas: 90000,
      kategori: 'Selisih Kembalian',
      alasan: 'Uji perubahan kas tercatat di server',
      expectedTotalKasTercatat: 80000
    }, adminToken);
    expect(cashChanged.success).toBe(false);
    expect(cashChanged.code).toBe('CASH_CHANGED');

    // RECON_LIMIT jika selisih > SETTING!B9 (50.000) tanpa konfirmasiSelisihBesar
    const reconLimit = env.invokePost('reconcileCash', {
      targetKas: 30000,
      kategori: 'Kehilangan',
      alasan: 'Uji batas selisih rekonsiliasi besar',
      expectedTotalKasTercatat: 100000,
      konfirmasiSelisihBesar: false
    }, adminToken);
    expect(reconLimit.success).toBe(false);
    expect(reconLimit.code).toBe('RECON_LIMIT');

    // Berhasil mencatat PENYESUAIAN saat syarat terpenuhi
    const reconOk = env.invokePost('reconcileCash', {
      targetKas: 95000,
      kategori: 'Biaya Operasional',
      alasan: 'Pembelian materai untuk operasional kantor',
      expectedTotalKasTercatat: 100000,
      noTransaksi: 'REKONSILIASI-20261210-001'
    }, adminToken);
    expect(reconOk.success).toBe(true);
    const riwayat = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const rows = riwayat.getDataRange().getValues();
    const adjRow = rows.find((r: any[]) => r[0] === 'REKONSILIASI-20261210-001');
    expect(adjRow).toBeDefined();
    expect(adjRow[6]).toBe('PENYESUAIAN');
    expect(Number(adjRow[4])).toBe(-5000);
  });

  it('9. Tutup Periode & Deteksi Divergensi (Code.gs): blokir PENDING, 3 arsip, rollover meter, & totalIssues=0', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    env.invokePost('addCustomer', { id: 'P001', nama: 'Hendra Periode', meterAwal: 20, tunggakan: 0 }, adminToken);
    env.invokePost('saveMeter', { id: 'P001', meterKini: 30, periode: 'Desember 2026', actionId: 'MTR-HEN-001' }, petugasToken);
    env.invokePost('processPayment', {
      idPelanggan: 'P001',
      jumlahBayar: 190000,
      metode: 'Tunai',
      noTransaksi: 'TRX-20261215-HEN0001',
      periode: 'Desember 2026'
    }, petugasToken);

    // Tambah pengajuan revisi PENDING -> tutup periode wajib ditolak
    const pendingRev = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'P001',
      periode: 'Desember 2026',
      alasan: 'Tunda tutup periode karena revisi',
      dataBaru: { meterLalu: 20, meterKini: 31 }
    }, petugasToken);
    expect(pendingRev.success).toBe(true);

    const blockedRollover = env.invokePost('rolloverPeriod', {
      periodeSebelum: 'Desember 2026',
      periodeBaru: 'Januari 2027'
    }, adminToken);
    expect(blockedRollover.success).toBe(false);
    expect(() => env.ctx.eksekusiTutupPeriode('Desember 2026', 'Januari 2027', true)).toThrow(/PENDING/);

    // Tolak pengajuan agar bisa tutup periode
    env.invokePost('rejectRevisionRequest', { idAjuan: pendingRev.request.idAjuan, catatanAdmin: 'Ditolak' }, adminToken);

    const rolloverOk = env.invokePost('rolloverPeriod', {
      periodeSebelum: 'Desember 2026',
      periodeBaru: 'Januari 2027'
    }, adminToken);
    expect(rolloverOk.success).toBe(true);
    expect(rolloverOk.periodeAktif).toBe('Januari 2027');

    // 3 sheet arsip terbentuk
    expect(env.ss.getSheetByName('ARSIP METER Desember 2026')).not.toBeNull();
    expect(env.ss.getSheetByName('ARSIP PELANGGAN Desember 2026')).not.toBeNull();
    expect(env.ss.getSheetByName('ARSIP TRANSAKSI Desember 2026')).not.toBeNull();

    // Meter Kini (30) pindah menjadi Meter Awal (30), dan INPUT METER dikosongkan
    expect(Number(env.ss.getSheetByName('DATA PELANGGAN')!.getRange(2, 3).getValue())).toBe(30);
    expect(env.ss.getSheetByName('INPUT METER')!.getRange(2, 4).getValue()).toBe('');
    expect(env.ss.getSheetByName('SETTING')!.getRange('B3').getValue()).toBe('Januari 2027');

    // Deteksi divergensi pembayaran bersih
    const divRes = env.ctx.deteksiDivergensiPembayaran();
    expect(divRes.ok).toBe(true);
    expect(divRes.summary.totalIssues).toBe(0);
  });

  it('10. Backup Harian & Redaksi Password (Code.gs & Api.gs): trigger idempoten & password [REDACTED]', () => {
    const env = createBootstrappedEnv();

    const t1 = env.ctx.pasangTriggerBackupHarian();
    expect(t1.success).toBe(true);
    expect(env.triggers.length).toBe(1);
    expect(env.triggers[0].getHandlerFunction()).toBe('buatBackupHarianOtomatis');

    // Pemanggilan kedua bersifat idempoten
    const t2 = env.ctx.pasangTriggerBackupHarian();
    expect(t2.success).toBe(true);
    expect(env.triggers.length).toBe(1);

    const backupRes = env.ctx.buatBackupHarianOtomatis();
    expect(backupRes.success).toBe(true);
    expect(backupRes.backupName).toMatch(/^BACKUP_HARIAN_AMS_/);

    const backupFile = env.driveFiles.get(backupRes.backupId)!;
    // Pastikan backup harian tersimpan rapi di BANYU_DATA / BACKUP / Harian
    const banyuRoot = Array.from(env.driveFolders.values()).find(f => !f.parentId && f.name === 'BANYU_DATA');
    expect(banyuRoot).toBeDefined();
    const backupRoot = Array.from(env.driveFolders.values()).find(f => f.parentId === banyuRoot!.id && f.name === 'BACKUP');
    expect(backupRoot).toBeDefined();
    const harianFolder = Array.from(env.driveFolders.values()).find(f => f.parentId === backupRoot!.id && f.name === 'Harian');
    expect(harianFolder).toBeDefined();
    expect(backupFile.parentFolderId).toBe(harianFolder!.id);

    const backupSs = env.spreadsheets.get(backupFile.spreadsheetId!)!;
    const backupUsers = backupSs.getSheetByName('USERS')!;
    const passCells = backupUsers.getRange(2, 3, backupUsers.getLastRow() - 1, 1).getValues();
    expect(passCells.length).toBe(3);
    for (const [val] of passCells) {
      expect(val).toBe('[REDACTED]');
    }
    // Pastikan password asli pada spreadsheet UTAMA tetap utuh
    expect(String(env.ss.getSheetByName('USERS')!.getRange(2, 3).getValue())).toMatch(/^pbkdf2_rfc2898_sha256\$/);
  });

  it('11. Integritas Cache & Nilai Nol (Api.gs & Code.gs): tarif=0 utuh, cegah torn-read cache, & sinkronkanSemuaData naikkan versi', () => {
    const env = createBootstrappedEnv();
    const adminToken = env.invokePost('login', { username: 'admin', password: 'AdminPass#123' }).token;

    // Tambahkan pelanggan bebas biaya (tarif = 0)
    const addRes = env.invokePost('addCustomer', { id: 'Z001', nama: 'Warga Bebas Biaya', meterAwal: 10, tunggakan: 0 }, adminToken);
    expect(addRes.success).toBe(true);

    const sheetInput = env.ss.getSheetByName('INPUT METER')!;
    const lastRow = sheetInput.getLastRow();
    // Set Meter Kini = 25, Pemakaian = 15, Tarif = 0, Biaya Air = 0, Tunggakan Lalu = 0, Total Tagihan = 0
    sheetInput.getRange(lastRow, 4).setValue(25);
    sheetInput.getRange(lastRow, 5).setValue(15);
    sheetInput.getRange(lastRow, 6).setValue(0);
    sheetInput.getRange(lastRow, 7).setValue(0);
    sheetInput.getRange(lastRow, 8).setValue(0);
    sheetInput.getRange(lastRow, 9).setValue(0);

    const allDataRes = env.invokePost('getAllData', {}, adminToken);
    expect(allDataRes.status).toBe('success');
    const zeroRec = allDataRes.meterRecords.find((m: any) => m.id === 'Z001');
    expect(zeroRec).toBeDefined();
    expect(zeroRec.tarif).toBe(0);
    expect(zeroRec.biayaAir).toBe(0);
    expect(zeroRec.totalTagihan).toBe(0);

    // Simulasikan perubahan dataVersion di tengah pembacaan -> tidak menaruh torn snapshot di cache lama
    const startVer = env.ctx.getDataVersion_();
    const oldCacheKey = env.ctx.getAllDataCacheKey_('', false);
    const cache = env.ctx.CacheService.getScriptCache();
    cache.remove(oldCacheKey);
    cache.remove(oldCacheKey + '_meta');

    let getVerCalls = 0;
    const origGetDataVer = env.ctx.getDataVersion_;
    env.ctx.getDataVersion_ = () => {
      getVerCalls += 1;
      // Call 1: startVersion, Call 2+: endVersion sudah berubah +1
      return getVerCalls >= 2 ? startVer + 1 : startVer;
    };
    const tornTestRes = env.ctx.ambilSemuaData('', { username: 'admin', role: 'admin' }, false, 1);
    expect(tornTestRes.status).toBe('success');
    expect(tornTestRes.dataVersion).toBe(startVer + 1);
    expect(cache.get(oldCacheKey)).toBeNull();
    expect(cache.get(oldCacheKey + '_meta')).toBeNull();
    env.ctx.getDataVersion_ = origGetDataVer;

    // sinkronkanSemuaData() wajib menaikkan dataVersion agar perangkat lain menarik ulang perubahan manual sheet
    const alerts: string[] = [];
    const origGetUi = env.ctx.SpreadsheetApp.getUi;
    env.ctx.SpreadsheetApp.getUi = () => ({
      ButtonSet: { OK: 'OK' },
      alert: (title: string, msg?: string) => {
        alerts.push(`${title}: ${msg || ''}`);
      }
    });
    try {
      const verBefore = env.ctx.getDataVersion_();
      env.ctx.sinkronkanSemuaData();
      const verAfter = env.ctx.getDataVersion_();
      expect(verAfter).toBe(verBefore + 1);
      expect(alerts.some(a => a.includes(`v${verAfter}`))).toBe(true);
    } finally {
      env.ctx.SpreadsheetApp.getUi = origGetUi;
    }
  });

  it('12. Struktur Drive BANYU_DATA, Cache Folder, & Release Lock Sebelum Upload Foto (Code.gs & Api.gs)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken, user: petugasUser } = env.loginAs('petugas1', 'PetugasPass#123');
    env.invokePost('addCustomer', { id: 'D001', nama: 'Warga Drive', meterAwal: 5, tunggakan: 0 }, adminToken);

    // Lacak urutan lock vs upload foto Drive
    const events: string[] = [];
    const origGetScriptLock = env.ctx.LockService.getScriptLock;
    env.ctx.LockService.getScriptLock = () => ({
      waitLock: () => { events.push('waitLock'); },
      tryLock: () => { events.push('tryLock'); return true; },
      releaseLock: () => { events.push('releaseLock'); }
    });
    const origSimpanFoto = env.ctx.simpanFotoMeterKeDrive;
    env.ctx.simpanFotoMeterKeDrive = (...args: any[]) => {
      events.push('uploadDrive');
      return origSimpanFoto(...args);
    };

    const res = env.invokePost('saveMeter', {
      id: 'D001',
      meterKini: 12,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-DRV-LOCK-01'
    }, petugasToken);
    expect(res.success).toBe(true);
    expect(res.fotoUrl).toMatch(/^https:\/\/drive\.google\.com\/file\/d\/FILE_\d+\/view$/);

    // Upload Drive harus terjadi SETELAH releaseLock pertama dan SEBELUM tryLock kedua
    const firstReleaseIdx = events.indexOf('releaseLock');
    const uploadIdx = events.indexOf('uploadDrive');
    const attachTryLockIdx = events.indexOf('tryLock');
    expect(firstReleaseIdx).toBeGreaterThan(-1);
    expect(uploadIdx).toBeGreaterThan(firstReleaseIdx);
    expect(attachTryLockIdx).toBeGreaterThan(uploadIdx);
    expect(events[events.length - 1]).toBe('releaseLock');

    env.ctx.LockService.getScriptLock = origGetScriptLock;
    env.ctx.simpanFotoMeterKeDrive = origSimpanFoto;

    // Verifikasi folder ID tersimpan di PropertiesService (cache lintas eksekusi)
    expect(env.ctx.PropertiesService.getScriptProperties().getProperty('BANYU_DRV_ROOT')).toBeTruthy();
    expect(env.ctx.PropertiesService.getScriptProperties().getProperty('BANYU_DRV_FOTO_ROOT')).toBeTruthy();

    // Simulasikan file lama berantakan: folder legacy FOTO METER AIR/Desember 2026 & backup lepas di folder spreadsheet
    const mainFile = env.driveFiles.get(env.ss.id)!;
    const oldParentFolder = env.ctx.DriveApp.createFolder('MyDriveRoot');
    mainFile.moveTo(oldParentFolder);
    const looseBackup = env.ctx.DriveApp.getFileById(env.ss.id).makeCopy('BACKUP_MIGRASI_V2_20261201-010203', oldParentFolder);
    const legacyFotoRoot = env.ctx.DriveApp.createFolder('FOTO METER AIR');
    const legacyPeriod = legacyFotoRoot.createFolder('Desember 2026');
    const legacyPhotoFile = legacyPeriod.createFile(
      env.ctx.Utilities.newBlob(Array.from(VALID_PNG_BYTES), 'image/png', 'OLD_FOTO.png')
    );
    const oldPhotoId = legacyPhotoFile.getId();

    const rapikanRes = env.ctx.rapikanFolderDriveBanyu();
    expect(rapikanRes.success).toBe(true);
    expect(rapikanRes.movedBackups).toBe(1);
    expect(rapikanRes.movedPhotos).toBe(1);

    const banyuRoot = Array.from(env.driveFolders.values()).find(f => !f.parentId && f.name === 'BANYU_DATA')!;
    const backupRoot = Array.from(env.driveFolders.values()).find(f => f.parentId === banyuRoot.id && f.name === 'BACKUP')!;
    const migrasiFolder = Array.from(env.driveFolders.values()).find(f => f.parentId === backupRoot.id && f.name === 'Migrasi')!;
    const fotoRoot = Array.from(env.driveFolders.values()).find(f => f.parentId === banyuRoot.id && f.name === 'FOTO METER')!;
    const newPeriodFolder = Array.from(env.driveFolders.values()).find(f => f.parentId === fotoRoot.id && f.name === 'Desember 2026')!;

    expect(looseBackup.parentFolderId).toBe(migrasiFolder.id);
    expect(legacyPhotoFile.getId()).toBe(oldPhotoId);
    expect(legacyPhotoFile.parentFolderId).toBe(newPeriodFolder.id);
    expect(legacyFotoRoot.isTrashed()).toBe(true);

    // Pastikan foto baru tetap bisa diambil lewat ambilFotoMeterApi_
    const fetched = env.ctx.ambilFotoMeterApi_(res.fotoUrl, petugasUser);
    expect(fetched.success).toBe(true);
    expect(fetched.dataUrl).toBe(VALID_PNG_DATA_URL);
  });

  it('13. Akurasi Data: revisi tarif=0, audit hasPhoto tertunda, divergensi menyeluruh, & laporan skip append-missing', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    // 1. revisiMeterPelanggan mempertahankan tarif = 0 (tidak ditimpa tarif default)
    env.invokePost('addCustomer', { id: 'Z010', nama: 'Fasilitas Umum', meterAwal: 10, tunggakan: 0 }, adminToken);
    const sheetInput = env.ss.getSheetByName('INPUT METER')!;
    const zRow = sheetInput.getLastRow();
    sheetInput.getRange(zRow, 4).setValue(15);
    sheetInput.getRange(zRow, 5).setValue(5);
    sheetInput.getRange(zRow, 6).setValue(0);
    sheetInput.getRange(zRow, 7).setValue(0);
    sheetInput.getRange(zRow, 8).setValue(0);
    sheetInput.getRange(zRow, 9).setValue(0);

    const revZero = env.ctx.revisiMeterPelanggan('Z010', 25, 'Koreksi angka meter nol', 'Admin', undefined, 'ACT-Z010-REV', undefined, false, { periode: 'Desember 2026' });
    expect(revZero.success).toBe(true);
    expect(revZero.tarif).toBe(0);
    expect(Number(sheetInput.getRange(zRow, 6).getValue())).toBe(0);
    expect(Number(sheetInput.getRange(zRow, 7).getValue())).toBe(0);
    expect(Number(sheetInput.getRange(zRow, 9).getValue())).toBe(0);

    // Sel tarif kosong tetap fallback ke tarif default (bukan dianggap 0)
    env.invokePost('addCustomer', { id: 'Z011', nama: 'Tarif Kosong', meterAwal: 0, tunggakan: 0 }, adminToken);
    const blankRow = sheetInput.getLastRow();
    sheetInput.getRange(blankRow, 6).setValue('');
    const revBlank = env.ctx.revisiMeterPelanggan('Z011', 5, 'Koreksi tarif kosong', 'Admin', undefined, 'ACT-Z011-REV', undefined, false, { periode: 'Desember 2026' });
    expect(revBlank.success).toBe(true);
    expect(revBlank.tarif).toBeGreaterThan(0);

    // 2. AUDIT_LOG saveMeter mencatat hasPhoto: true saat upload foto tertunda berhasil,
    //    dan hasPhoto: false + photoWarning saat upload gagal
    env.invokePost('addCustomer', { id: 'A001', nama: 'Warga Audit Ok', meterAwal: 0, tunggakan: 0 }, adminToken);
    const saveOk = env.invokePost('saveMeter', {
      id: 'A001',
      meterKini: 10,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-AUD-OK-1'
    }, petugasToken);
    expect(saveOk.success).toBe(true);
    expect(saveOk.fotoUrl).toBeTruthy();

    env.invokePost('addCustomer', { id: 'A002', nama: 'Warga Audit Fail', meterAwal: 0, tunggakan: 0 }, adminToken);
    const origSimpanFoto = env.ctx.simpanFotoMeterKeDrive;
    env.ctx.simpanFotoMeterKeDrive = () => '';
    const saveFail = env.invokePost('saveMeter', {
      id: 'A002',
      meterKini: 10,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-AUD-FAIL-1'
    }, petugasToken);
    env.ctx.simpanFotoMeterKeDrive = origSimpanFoto;
    expect(saveFail.success).toBe(true);
    expect(saveFail.photoWarning).toBeTruthy();

    const auditSheet = env.ss.getSheetByName('AUDIT_LOG')!;
    const auditRows = auditSheet.getDataRange().getValues();
    const okAuditRow = auditRows.find((r: any[]) => r[4] === 'saveMeter' && r[6] === 'A001');
    const failAuditRow = auditRows.find((r: any[]) => r[4] === 'saveMeter' && r[6] === 'A002');
    expect(okAuditRow).toBeDefined();
    expect(JSON.parse(String(okAuditRow![10])).hasPhoto).toBe(true);
    expect(failAuditRow).toBeDefined();
    expect(JSON.parse(String(failAuditRow![10])).hasPhoto).toBe(false);
    expect(JSON.parse(String(failAuditRow![10])).photoWarning).toBeTruthy();

    // 3. append-missing melaporkan transaksi tidak valid yang dilewati (tidak diam-diam hilang)
    const syncRes = env.invokePost('syncAllData', {
      mode: 'append-missing',
      settings: { periodeAktif: 'Desember 2026', tarifDefault: 19000 },
      customers: [],
      meterRecords: [],
      transactions: [
        {
          noTransaksi: 'TRX-BAD-METHOD-1',
          tanggal: '2026-12-10 10:00:00',
          idPelanggan: 'A001',
          namaPelanggan: 'Warga Audit Ok',
          jumlahBayar: 10000,
          sisaTunggakan: 0,
          metode: 'CRYPTO'
        },
        {
          noTransaksi: 'TRX-BAD-AMT-1',
          tanggal: '2026-12-10 10:05:00',
          idPelanggan: 'A001',
          namaPelanggan: 'Warga Audit Ok',
          jumlahBayar: -500,
          sisaTunggakan: 0,
          metode: 'Tunai'
        }
      ]
    }, adminToken);
    expect(syncRes.success).toBe(true);
    expect(syncRes.counts.transactionsAdded).toBe(0);
    expect(syncRes.counts.transactionsSkipped).toBe(2);
    expect(syncRes.skippedTransactions.length).toBe(2);
    expect(syncRes.message).toContain('2 transaksi dilewati');

    // 4. deteksiDivergensiPembayaran mendeteksi duplikat pelanggan, baris yatim, formula error, dan selisih hitung/status
    const sheetPelanggan = env.ss.getSheetByName('DATA PELANGGAN')!;
    sheetPelanggan.appendRow(['A001', 'Duplikat A001', 0, 5000, 'LUNAS']);
    sheetPelanggan.appendRow(['NO_MTR_1', 'Tanpa Meter', 0, 10000, 'LUNAS']);
    sheetInput.appendRow(['ORPHAN_1', 'Yatim', 0, 10, 99, 1000, 500, 0, '#REF!', 'BELUM INPUT', '']);

    const divRes = env.ctx.deteksiDivergensiPembayaran();
    expect(divRes.readOnly).toBe(true);
    expect(divRes.ok).toBe(false);
    expect(divRes.summary.duplicateCustomerIds).toBeGreaterThanOrEqual(1);
    expect(divRes.summary.missingInInputMeter).toBeGreaterThanOrEqual(1);
    expect(divRes.summary.orphanInputMeterRows).toBeGreaterThanOrEqual(1);
    expect(divRes.summary.formulaErrors).toBeGreaterThanOrEqual(1);
    expect(divRes.summary.balanceMismatches).toBeGreaterThanOrEqual(2);
  });

  it('14. PENGAJUAN_REVISI & AUDIT_LOG: perbaikan header, format tanggal Date, batas MAX_METER_READING, guard meterLalu null, & cari Meta', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');

    // 1. ensureRevisionRequestsSheet_ melengkapi header kosong meski sheet sudah berisi baris
    const revSheet = env.ss.getSheetByName('PENGAJUAN_REVISI')!;
    revSheet.getRange(1, 16).setValue('');
    revSheet.appendRow(['REV-DUMMY-1', '2026-12-10 08:00:00', 'REVISI_METER', 'P001', 'Dummy', 'Desember 2026', '{}', '{}', 'dummy reason', 'petugas1', 'Petugas 1', 'petugas', 'REJECTED', 'Admin', '2026-12-10 09:00:00', 'ok']);
    env.ctx.ensureRevisionRequestsSheet_(env.ss);
    expect(String(revSheet.getRange(1, 16).getValue())).toBe('CATATAN_ADMIN');

    // 2. formatRevisionRequestRow_ memformat objek Date pada TIMESTAMP & ADMIN_TIMESTAMP
    const formatted = env.ctx.formatRevisionRequestRow_([
      'REV-DATE-1', new Date(2026, 11, 15, 10, 30, 0), 'REVISI_METER', 'P001', 'Dummy', 'Desember 2026',
      '{}', '{}', 'tes tanggal', 'petugas1', 'Petugas 1', 'petugas', 'APPROVED', 'Admin', new Date(2026, 11, 15, 11, 0, 0), 'ok'
    ]);
    expect(formatted.timestamp).toMatch(/^2026-12-15 \d{2}:\d{2}:\d{2}$/);
    expect(formatted.adminTimestamp).toMatch(/^2026-12-15 \d{2}:\d{2}:\d{2}$/);

    // 3. submitRevisionRequest menolak meterKini > MAX_METER_READING sebelum masuk PENDING
    env.invokePost('addCustomer', { id: 'R001', nama: 'Warga Revisi', meterAwal: 50, tunggakan: 0 }, adminToken);
    env.invokePost('saveMeter', { id: 'R001', meterKini: 60, periode: 'Desember 2026', actionId: 'MTR-R001-1' }, petugasToken);

    const overMax = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'R001',
      periode: 'Desember 2026',
      dataBaru: { meterKini: 999999999 },
      alasan: 'Uji batas maksimum meter'
    }, petugasToken);
    expect(overMax.success).toBe(false);

    // 4. approveRevisionRequest dengan meterLalu: null tidak boleh mereset meterLalu ke 0
    const submitOk = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'R001',
      periode: 'Desember 2026',
      dataBaru: { meterLalu: null, meterKini: 65 },
      alasan: 'Koreksi angka kini tanpa ubah meter lalu'
    }, petugasToken);
    expect(submitOk.success).toBe(true);
    const approveOk = env.invokePost('approveRevisionRequest', {
      idAjuan: submitOk.request.idAjuan,
      catatanAdmin: 'Setujui koreksi'
    }, adminToken);
    expect(approveOk.success).toBe(true);

    const sheetInput = env.ss.getSheetByName('INPUT METER')!;
    const rRow = sheetInput.getLastRow();
    expect(Number(sheetInput.getRange(rRow, 3).getValue())).toBe(50);
    expect(Number(sheetInput.getRange(rRow, 4).getValue())).toBe(65);

    // 5. getAuditLogs dapat mencari kata kunci dari kolom Meta
    const auditSearch = env.invokePost('getAuditLogs', { search: 'hasPhoto' }, adminToken);
    expect(auditSearch.success).toBe(true);
    expect(auditSearch.logs.length).toBeGreaterThanOrEqual(1);
    expect(String(auditSearch.logs[0].meta)).toContain('hasPhoto');
  });

  it('15. Penguatan 10 Sheet (Setup.gs & Code.gs): format teks @, proteksi LAPORAN, tambal header/rumus, & getTarifDefault=0', () => {
    const env = createBootstrappedEnv();

    // 1. Format @ pada SETTING!B5, PEMBAYARAN A2:C, RIWAYAT PEMBAYARAN A2:C, AUDIT_LOG A2:B & G2:G
    expect(env.ss.getSheetByName('SETTING')!.getRange('B5').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('PEMBAYARAN')!.getRange('A2').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('PEMBAYARAN')!.getRange('C2').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!.getRange('A2').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!.getRange('C2').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('AUDIT_LOG')!.getRange('B2').getNumberFormat()).toBe('@');
    expect(env.ss.getSheetByName('AUDIT_LOG')!.getRange('G2').getNumberFormat()).toBe('@');

    // 2. Proteksi warning-only aktif pada sheet LAPORAN langsung setelah setup
    const lapSheet = env.ss.getSheetByName('LAPORAN')!;
    expect(lapSheet.getProtections(env.ctx.SpreadsheetApp.ProtectionType.SHEET).length).toBeGreaterThanOrEqual(1);

    // 3. Pemulihan header parsial pada DATA PELANGGAN, INPUT METER, PEMBAYARAN, dan LAPORAN
    const custSheet = env.ss.getSheetByName('DATA PELANGGAN')!;
    custSheet.appendRow(['001', 'Pelanggan Nol', 0, 0, 'LUNAS']);
    custSheet.getRange('E1').setValue('');
    const inpSheet = env.ss.getSheetByName('INPUT METER')!;
    inpSheet.appendRow(['001', 'Pelanggan Nol', 0, '', '', '', '', '', '', 'BELUM INPUT', '']);
    inpSheet.getRange('F1').setValue('');
    const paySheet = env.ss.getSheetByName('PEMBAYARAN')!;
    paySheet.appendRow(['TRX-001', '2026-12-01 10:00:00', '001', 'Pelanggan Nol', 0, 0, 0, 'LUNAS', 'tes']);
    paySheet.getRange('C1').setValue('');
    lapSheet.getRange('G4').setValue('');

    // 4. Pemulihan rumus KPI DASHBOARD yang terhapus
    const dashSheet = env.ss.getSheetByName('DASHBOARD')!;
    dashSheet.getRange('A14').setValue('');

    env.ctx.setupSemuaSheetInternal_(false);

    expect(String(custSheet.getRange('E1').getValue())).toBe('Status');
    expect(String(inpSheet.getRange('F1').getValue())).toBe('Tarif');
    expect(String(paySheet.getRange('C1').getValue())).toBe('ID Pelanggan');
    expect(String(lapSheet.getRange('G4').getValue())).toBe('Status');
    expect(String(dashSheet.getRange('A14').getFormula())).toContain('SUMPRODUCT');

    // 5. getTarifDefault mempertahankan 0 yang disengaja, fallback 19000 jika kosong
    const settingSheet = env.ss.getSheetByName('SETTING')!;
    settingSheet.getRange('B1').setValue(0);
    expect(env.ctx.getTarifDefault()).toBe(0);
    settingSheet.getRange('B1').setValue('');
    expect(env.ctx.getTarifDefault()).toBe(19000);
  });

  it('16. Hardening Audit Tahap 1-8: strict number/role, authVersion, idempotency conflict, foto fail-closed, reset jaga foto, append-missing, MAX_METER_READING, redaksi audit, & onEdit', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const activePeriode = String(env.ss.getSheetByName('SETTING')!.getRange('B3').getValue());

    // 1. parseStrictRoleGas_: addUser & updateUser menolak role invalid/typo
    const badRoleAdd = env.invokePost('addUser', {
      username: 'petugas_typo',
      password: 'PasswordKuat123!',
      namaLengkap: 'Petugas Typo',
      role: 'admn'
    }, adminToken);
    expect(badRoleAdd.success).toBe(false);

    const goodUser = env.invokePost('addUser', {
      username: 'kasir_audit',
      password: 'PasswordKuat123!',
      namaLengkap: 'Kasir Audit',
      role: 'petugas'
    }, adminToken);
    expect(goodUser.success).toBe(true);

    const badRoleUpd = env.invokePost('updateUser', {
      username: 'kasir_audit',
      role: 'superadmin'
    }, adminToken);
    expect(badRoleUpd.success).toBe(false);

    // 2. authVersion memutus sesi lama seketika walau deleteProperty gagal saat revokeSessionsForUsername
    const { token: kasirToken } = env.loginAs('kasir_audit', 'PasswordKuat123!');
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    env.ctx.PropertiesService.getScriptProperties = () => {
      const realProps = origGetProps();
      return {
        ...realProps,
        deleteProperty: () => {
          throw new Error('Simulasi deleteProperty gagal');
        }
      };
    };
    const revokeRes = env.ctx.revokeSessionsForUsername('kasir_audit');
    expect(revokeRes.authVersion).toBeGreaterThanOrEqual(1);
    expect(revokeRes.ok).toBe(false);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;

    const staleAuth = env.invokePost('getAllData', { periode: activePeriode }, kasirToken);
    expect(staleAuth.success).toBe(false);
    expect(staleAuth.authRequired).toBe(true);

    // 3. parseStrictNumberInput_: saveMeter & processPayment menolak boolean/object/null
    const addCust = env.invokePost('addCustomer', {
      id: 'A001',
      nama: 'Budi Audit',
      meterAwal: 100,
      tunggakan: 50000
    }, adminToken);
    expect(addCust.success).toBe(true);

    const boolMeter = env.invokePost('saveMeter', {
      id: 'A001',
      meterKini: true,
      periode: activePeriode
    }, adminToken);
    expect(boolMeter.success).toBe(false);

    const boolPay = env.invokePost('processPayment', {
      idPelanggan: 'A001',
      jumlahBayar: true,
      metode: 'Tunai',
      periode: activePeriode,
      noTransaksi: 'TRX-BOOL-000001'
    }, adminToken);
    expect(boolPay.success).toBe(false);

    // 4. MAX_METER_READING ditegakkan pada addCustomer & updateCustomer
    const overAdd = env.invokePost('addCustomer', {
      id: 'A999',
      nama: 'Over Meter',
      meterAwal: 10_000_000,
      tunggakan: 0
    }, adminToken);
    expect(overAdd.success).toBe(false);

    const overUpd = env.invokePost('updateCustomer', {
      id: 'A001',
      meterAwal: 10_000_000,
      alasan: 'Tes batas maksimum meter awal'
    }, adminToken);
    expect(overUpd.success).toBe(false);

    // 5. prosesPembayaran: tolak IDEMPOTENCY_CONFLICT jika rincian berbeda, & tolak offlineQueued beda bulan walau periodeKlien cocok
    const payOk = env.invokePost('processPayment', {
      idPelanggan: 'A001',
      jumlahBayar: 20000,
      metode: 'Tunai',
      periode: activePeriode,
      noTransaksi: 'TRX-IDEMP-00001'
    }, adminToken);
    expect(payOk.success).toBe(true);

    const payConflict = env.invokePost('processPayment', {
      idPelanggan: 'A001',
      jumlahBayar: 30000,
      metode: 'Tunai',
      periode: activePeriode,
      noTransaksi: 'TRX-IDEMP-00001'
    }, adminToken);
    expect(payConflict.success).toBe(false);
    expect(payConflict.code).toBe('IDEMPOTENCY_CONFLICT');

    // Simulasikan pembayaran offline tanggal bulan lalu (dalam batas 7 hari saat akhir bulan / atau paksa setting bulan depan)
    env.ss.getSheetByName('SETTING')!.getRange('B3').setValue('Januari 2027');
    const prevMonthIso = '2026-12-29T10:00:00+07:00';
    const crossMonthOffline = env.invokePost('processPayment', {
      idPelanggan: 'A001',
      jumlahBayar: 10000,
      metode: 'Tunai',
      periode: 'Januari 2027',
      offlineQueued: true,
      clientTs: prevMonthIso,
      noTransaksi: 'TRX-OFF-CROSS-001'
    }, adminToken);
    expect(crossMonthOffline.success).toBe(false);
    expect(crossMonthOffline.code).toBe('PERIOD_CLOSED');
    env.ss.getSheetByName('SETTING')!.getRange('B3').setValue(activePeriode);

    // 6. simpanFotoMeterKeDrive membuang file & mengembalikan "" jika setSharing gagal
    const origGetFolder = env.ctx.getBanyuPhotoFolder_;
    let trashedOnShareFail = false;
    env.ctx.getBanyuPhotoFolder_ = () => ({
      createFile: () => ({
        getId: () => 'file-share-fail',
        setSharing: () => {
          throw new Error('Drive ACL denied');
        },
        setTrashed: (flag: boolean) => {
          trashedOnShareFail = flag;
        }
      })
    });
    const fakeJpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03];
    const failedFotoUrl = env.ctx.simpanFotoMeterKeDrive('A001', 'Budi', activePeriode, '', {
      ok: true,
      bytes: fakeJpegBytes,
      mimeType: 'image/jpeg',
      ext: 'jpg'
    });
    expect(failedFotoUrl).toBe('');
    expect(trashedOnShareFail).toBe(true);
    env.ctx.getBanyuPhotoFolder_ = origGetFolder;

    // 7. sanitizeAuditPayload_ menyensor token Bearer & hash di string bebas
    const sanitized = env.ctx.sanitizeAuditPayload_(
      'Error Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 dan pbkdf2_rfc2898_sha256$3000$0011223344556677$aabbccdd'
    );
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('[HASH_REDACTED]');
    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');

    // 8. append-missing melewati pelanggan invalid & transaksi Tunai Rp0, serta mengurangi saldo pelanggan baru dalam batch yang sama
    const syncRes = env.invokePost('syncAllData', {
      mode: 'append-missing',
      settings: { periodeAktif: activePeriode, tarifDefault: 19000 },
      customers: [
        { id: 'B001', nama: '', meterAwal: 0, tunggakan: 0 },
        { id: 'B002', nama: 'Negatif Meter', meterAwal: -5, tunggakan: 0 },
        { id: 'B003', nama: 'Batch Baru', meterAwal: 10, tunggakan: 40000 }
      ],
      meterRecords: [],
      transactions: [
        {
          noTransaksi: 'TRX-ZERO-000001',
          tanggal: '2026-12-20 09:00:00',
          idPelanggan: 'B003',
          namaPelanggan: 'Batch Baru',
          jumlahBayar: 0,
          sisaTunggakan: 40000,
          metode: 'Tunai'
        },
        {
          noTransaksi: 'TRX-BATCH-00001',
          tanggal: '2026-12-20 10:00:00',
          idPelanggan: 'B003',
          namaPelanggan: 'Batch Baru',
          jumlahBayar: 15000,
          sisaTunggakan: 25000,
          metode: 'Tunai'
        }
      ]
    }, adminToken);
    expect(syncRes.success).toBe(true);
    expect(syncRes.counts.customersSkipped).toBe(2);
    expect(syncRes.counts.customersAdded).toBe(1);
    expect(syncRes.counts.transactionsSkipped).toBe(1);
    expect(syncRes.counts.transactionsAdded).toBe(1);
    expect(syncRes.skippedCustomers.length).toBe(2);
    const custSheet = env.ss.getSheetByName('DATA PELANGGAN')!;
    const custRows = custSheet.getDataRange().getValues();
    const b003Row = custRows.find((r: unknown[]) => String(r[0]) === 'B003');
    expect(Number(b003Row![3])).toBe(25000);

    // 9. SYNC-002: onEdit tidak membersihkan cache & menaikkan dataVersion secara non-atomik bila tryLock mengembalikan false
    const verBefore = env.ctx.getDataVersion_();
    const lockSvc = env.ctx.LockService;
    const origGetScriptLock = lockSvc.getScriptLock;
    lockSvc.getScriptLock = () => ({
      waitLock: () => {},
      tryLock: () => false,
      releaseLock: () => {}
    });
    env.ctx.onEdit({});
    lockSvc.getScriptLock = origGetScriptLock;
    expect(env.ctx.getDataVersion_()).toBe(verBefore);

    // 10. doPost mengembalikan retryable: false saat exception terjadi setelah mutasi dimulai
    const origAddCust = env.ctx.addCustomerApi;
    env.ctx.addCustomerApi = () => {
      throw new Error('Crash tengah mutasi');
    };
    const crashRes = env.invokePost('addCustomer', {
      id: 'C999',
      nama: 'Crash Test',
      meterAwal: 0,
      tunggakan: 0
    }, adminToken);
    env.ctx.addCustomerApi = origAddCust;
    expect(crashRes.success).toBe(false);
    expect(crashRes.retryable).toBe(false);

    // 11. resetSemuaDataOperasional_ tidak menghapus file foto Drive secara default
    let deletedPhotoCalls = 0;
    const origDeletePhoto = env.ctx.hapusFotoMeterDrive_;
    env.ctx.hapusFotoMeterDrive_ = () => {
      deletedPhotoCalls++;
    };
    env.ss.getSheetByName('INPUT METER')!.appendRow([
      'A001', 'Budi Audit', 100, 105, 5, 19000, 95000, 0, 95000, 'BELUM LUNAS',
      'https://drive.google.com/file/d/keep-me-123/view'
    ]);
    env.ctx.resetSemuaDataOperasional_(env.ss);
    expect(deletedPhotoCalls).toBe(0);
    env.ss.getSheetByName('INPUT METER')!.appendRow([
      'A001', 'Budi Audit', 100, 105, 5, 19000, 95000, 0, 95000, 'BELUM LUNAS',
      'https://drive.google.com/file/d/delete-me-123/view'
    ]);
    env.ctx.resetSemuaDataOperasional_(env.ss, { deletePhotos: true });
    expect(deletedPhotoCalls).toBe(1);
    env.ctx.hapusFotoMeterDrive_ = origDeletePhoto;
  });

  it('17. Hardening Lanjutan Audit v9: cancelPayment, REV-01, AUTH-RACE-01, API-14-01/02, 9.1/9.2, 10.1/10.3, 11.3, F6-01/02/03, 7.1-7.5, F-05-02', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';

    // API-14-02 & API-RESOURCE-01: null/array JSON body & oversized payload
    const nullBodyRes = JSON.parse(
      env.ctx.doPost({ postData: { contents: 'null' } }).getContent()
    );
    expect(nullBodyRes.success).toBe(false);
    expect(nullBodyRes.code).toBe('INVALID_REQUEST_BODY');

    const arrBodyRes = JSON.parse(
      env.ctx.doPost({ postData: { contents: '[1,2,3]' } }).getContent()
    );
    expect(arrBodyRes.success).toBe(false);
    expect(arrBodyRes.code).toBe('INVALID_REQUEST_BODY');

    const hugeBodyRes = JSON.parse(
      env.ctx.doPost({ postData: { contents: 'x'.repeat(8 * 1024 * 1024 + 5) } }).getContent()
    );
    expect(hugeBodyRes.success).toBe(false);
    expect(hugeBodyRes.code).toBe('PAYLOAD_TOO_LARGE');

    // Seed customer A001 & meter
    expect(
      env.invokePost('addCustomer', { id: 'A001', nama: 'Pelanggan V9', meterAwal: 100, tunggakan: 50000 }, adminToken).success
    ).toBe(true);

    // 9.1: partial retry addCustomer membuat ulang baris INPUT METER jika hilang
    const shInput = env.ss.getSheetByName('INPUT METER')!;
    shInput.deleteRow(2);
    expect(shInput.getLastRow()).toBe(1);
    const repairCustRes = env.invokePost('addCustomer', { id: 'A001', nama: 'Pelanggan V9', meterAwal: 100, tunggakan: 50000 }, adminToken);
    expect(repairCustRes.success).toBe(true);
    expect(repairCustRes.alreadyProcessed).toBe(true);
    expect(shInput.getLastRow()).toBe(2);

    // 10.1: catatMeterPelanggan fail-closed bila setProperty AIR_MTR_PEND_ gagal
    const origGetScriptProps = env.ctx.PropertiesService.getScriptProperties;
    env.ctx.PropertiesService.getScriptProperties = () => {
      const real = origGetScriptProps();
      return {
        getProperty: (k: string) => real.getProperty(k),
        getProperties: () => real.getProperties(),
        setProperty: (k: string, v: string) => {
          if (k.startsWith('AIR_MTR_PEND_')) throw new Error('Quota props');
          return real.setProperty(k, v);
        },
        deleteProperty: (k: string) => real.deleteProperty(k)
      };
    };
    const mtrFailClosed = env.invokePost('saveMeter', { id: 'A001', meterKini: 105, periode: activePeriode }, petugasToken);
    env.ctx.PropertiesService.getScriptProperties = origGetScriptProps;
    expect(mtrFailClosed.success).toBe(false);
    expect(mtrFailClosed.code).toBe('RECOVERY_MARKER_FAILED');
    expect(String(shInput.getRange(2, 4).getValue() || '')).toBe('');

    // Catat meter normal agar bisa menguji REV-01, API-14-01, dan 11.3
    expect(env.invokePost('saveMeter', { id: 'A001', meterKini: 105, periode: activePeriode }, petugasToken).success).toBe(true);

    // REV-01: idAjuan sama dari user berbeda ditolak tanpa membocorkan data
    const revSubOk = env.invokePost('submitRevisionRequest', {
      idAjuan: 'REV-V9-OWN-001',
      tipe: 'REVISI_METER',
      targetId: 'A001',
      periode: activePeriode,
      dataBaru: { meterLalu: 100, meterKini: 106 },
      alasan: 'Koreksi angka meter uji coba'
    }, petugasToken);
    expect(revSubOk.success).toBe(true);

    const revSubReplaySame = env.invokePost('submitRevisionRequest', {
      idAjuan: 'REV-V9-OWN-001',
      tipe: 'REVISI_METER',
      targetId: 'A001',
      periode: activePeriode,
      dataBaru: { meterLalu: 100, meterKini: 106 },
      alasan: 'Koreksi angka meter uji coba'
    }, petugasToken);
    expect(revSubReplaySame.success).toBe(true);
    expect(revSubReplaySame.alreadyProcessed).toBe(true);

    const revSubHijack = env.invokePost('submitRevisionRequest', {
      idAjuan: 'REV-V9-OWN-001',
      tipe: 'REVISI_METER',
      targetId: 'A001',
      periode: activePeriode,
      dataBaru: { meterLalu: 100, meterKini: 106 },
      alasan: 'Mencoba mengambil alih id ajuan orang lain'
    }, adminToken);
    expect(revSubHijack.success).toBe(false);
    expect(revSubHijack.code).toBe('SUBMISSION_ID_CONFLICT');
    expect(revSubHijack.request).toBeUndefined();

    // API-14-01: rolloverPeriod saat masih ada PENDING mengembalikan kode spesifik & non-retryable
    const rollBlocked = env.invokePost('rolloverPeriod', {
      periodeSebelum: activePeriode,
      periodeBaru: 'Januari 2027'
    }, adminToken);
    expect(rollBlocked.success).toBe(false);
    expect(rollBlocked.retryable).toBe(false);
    expect(rollBlocked.code).toBe('PENDING_REVISION_EXISTS');
    expect(String(rollBlocked.message)).toContain('PENDING');

    // 9.2: deleteCustomer partial retry tetap membersihkan pengajuan PENDING tersisa
    const shPel = env.ss.getSheetByName('DATA PELANGGAN')!;
    const shRev = env.ss.getSheetByName('PENGAJUAN_REVISI')!;
    expect(String(shRev.getRange(2, 13).getValue())).toBe('PENDING');
    shPel.deleteRow(2);
    shInput.deleteRow(2);
    const delRetry = env.invokePost('deleteCustomer', { id: 'A001', force: true, alasan: 'Uji pembersihan pengajuan tertinggal' }, adminToken);
    expect(delRetry.success).toBe(true);
    expect(delRetry.alreadyProcessed).toBe(true);
    expect(String(shRev.getRange(2, 13).getValue())).toBe('REJECTED');

    // Re-add A002 dan A003 untuk T13-01 cancelPayment, F6-01, F6-02, F6-03/12.2, 11.3
    expect(env.invokePost('addCustomer', { id: 'A002', nama: 'Pelanggan Bayar', meterAwal: 10, tunggakan: 100000 }, adminToken).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'A003', nama: 'Pelanggan Reset', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);

    // 10.3: doPost tetap sukses dan memberi versionRefreshPending saat naikkanDataVersion_ gagal pasca-commit
    const origBumpVer = env.ctx.naikkanDataVersion_;
    env.ctx.naikkanDataVersion_ = () => {
      throw new Error('Props busy');
    };
    const mtrBumpWarn = env.invokePost('saveMeter', { id: 'A003', meterKini: 12, periode: activePeriode }, petugasToken);
    env.ctx.naikkanDataVersion_ = origBumpVer;
    expect(mtrBumpWarn.success).toBe(true);
    expect(mtrBumpWarn.versionRefreshPending).toBe(true);

    // 11.3: resetMeter actionId diikat ke ID pelanggan
    const resetOk = env.invokePost('resetMeter', { id: 'A003', actionId: 'RST-BIND-0001', alasan: 'Uji pembatalan meter valid' }, adminToken);
    expect(resetOk.success).toBe(true);
    const resetConflict = env.invokePost('resetMeter', { id: 'A002', actionId: 'RST-BIND-0001', alasan: 'Uji reuse actionId beda pelanggan' }, adminToken);
    expect(resetConflict.success).toBe(false);
    expect(resetConflict.code).toBe('IDEMPOTENCY_CONFLICT');

    // T13-01: processPayment lalu cancelPayment end-to-end
    const payRes = env.invokePost('processPayment', {
      noTransaksi: 'TRX-V9-CAN-0001',
      idPelanggan: 'A002',
      jumlahBayar: 40000,
      metode: 'Tunai',
      keterangan: 'Cicilan pertama'
    }, petugasToken);
    expect(payRes.success).toBe(true);
    expect(Number(shPel.getRange(2, 4).getValue())).toBe(60000);

    const cancelRes = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-V9-CAN-0001',
      alasan: 'Salah nominal input kasir lapangan'
    }, adminToken);
    expect(cancelRes.success).toBe(true);
    expect(Number(shPel.getRange(2, 4).getValue())).toBe(100000);
    const shRiw = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const shPemb = env.ss.getSheetByName('PEMBAYARAN')!;
    const canRiwRow = shRiw.getDataRange().getValues().find((r: any[]) => String(r[0]) === 'TRX-V9-CAN-0001');
    expect(String(canRiwRow?.[6])).toBe('DIBATALKAN');
    expect(String(shPemb.getRange(2, 8).getValue())).toBe('DIBATALKAN');

    // F6-01 (legacy superseded): bila baris lama [pending-saldo] sudah terlanjur didahului transaksi lebih baru,
    // retry transaksi lama tidak boleh menimpa saldo terbaru (F-02 kini juga mencegah transaksi baru saat masih pending).
    expect(env.invokePost('processPayment', {
      noTransaksi: 'TRX-V9-PEND-001',
      idPelanggan: 'A002',
      jumlahBayar: 30000,
      metode: 'Tunai'
    }, petugasToken).success).toBe(true);
    expect(env.invokePost('processPayment', {
      noTransaksi: 'TRX-V9-NEWER-01',
      idPelanggan: 'A002',
      jumlahBayar: 20000,
      metode: 'Tunai'
    }, petugasToken).success).toBe(true);
    // Suntik penanda [pending-saldo] historis pada TRX-V9-PEND-001
    const pendRiwRowNum = shRiw.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'TRX-V9-PEND-001') + 1;
    expect(pendRiwRowNum).toBeGreaterThan(1);
    shRiw.getRange(pendRiwRowNum, 11).setValue('Uji crash [pending-saldo]');
    const retrySuperseded = env.invokePost('processPayment', {
      noTransaksi: 'TRX-V9-PEND-001',
      idPelanggan: 'A002',
      jumlahBayar: 30000,
      metode: 'Tunai'
    }, petugasToken);
    expect(retrySuperseded.success).toBe(false);
    expect(retrySuperseded.code).toBe('PENDING_SALDO_SUPERSEDED');
    expect(Number(shPel.getRange(2, 4).getValue())).toBe(50000);

    // F6-02: revisi/batal ditolak bila baris PEMBAYARAN hilang
    shPemb.deleteRow(4);
    const revMissingPemb = env.invokePost('revisePayment', {
      noTransaksi: 'TRX-V9-NEWER-01',
      jumlahBayarBaru: 25000,
      alasan: 'Koreksi uji baris hilang'
    }, adminToken);
    expect(revMissingPemb.success).toBe(false);
    expect(revMissingPemb.code).toBe('MISSING_PAYMENT_ROW');

    const canMissingPemb = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-V9-NEWER-01',
      alasan: 'Pembatalan uji baris hilang'
    }, adminToken);
    expect(canMissingPemb.success).toBe(false);
    expect(canMissingPemb.code).toBe('MISSING_PAYMENT_ROW');

    // F6-03 / 12.1 / 12.2: deteksiDivergensiPembayaran mendeteksi nominal negatif Tunai & mismatch totalTagihan
    shRiw.appendRow(['TRX-V9-NEG-0001', '2026-12-22 10:00:00', 'A002', 'Pelanggan Bayar', -5000, 55000, 'Tunai', 'Kasir', '2026-12-22 10:00:00', '', '', 'petugas1']);
    shPemb.appendRow(['TRX-V9-NEG-0001', '2026-12-22 10:00:00', 'A002', 'Pelanggan Bayar', 99999, -5000, 55000, 'CICILAN', 'Test']);
    const diagRes = env.ctx.deteksiDivergensiPembayaran();
    expect(diagRes.ok).toBe(false);
    expect(diagRes.invalidAmounts.some((x: any) => x.noTransaksi === 'TRX-V9-NEG-0001' && x.reason === 'NEGATIVE_PAYMENT')).toBe(true);
    expect(diagRes.balanceMismatches.some((x: any) => x.noTransaksi === 'TRX-V9-NEG-0001' && x.issue === 'TOTAL_VS_PAID_PLUS_REMAINING')).toBe(true);

    // AUTH-RACE-01: createSessionToken membatalkan pembuatan sesi jika authVersion berubah bersamaan
    const curVer = env.ctx.getUserAuthVersion_('petugas1');
    env.ctx.bumpUserAuthVersion_('petugas1');
    const abortedToken = env.ctx.createSessionToken({
      id: 'U002',
      username: 'petugas1',
      role: 'petugas',
      namaLengkap: 'Petugas Lapangan'
    }, false, curVer);
    expect(abortedToken).toBeNull();

    // 7.5: buildInputMeterSyncRow_ menolak URL eksternal non-Drive
    const builtRowExternal = env.ctx.buildInputMeterSyncRow_(
      2,
      { id: 'A002', nama: 'Test', meterLalu: 10, fotoUrl: 'https://evil.example.com/tracker.png' },
      19000,
      activePeriode,
      {},
      {}
    );
    expect(builtRowExternal[10]).toBe('');
    const builtRowDrive = env.ctx.buildInputMeterSyncRow_(
      2,
      { id: 'A002', nama: 'Test', meterLalu: 10, fotoUrl: 'drive:1AbCdEfGhIjKlMnOpQrStUvWxYz' },
      19000,
      activePeriode,
      {},
      {}
    );
    expect(builtRowDrive[10]).toBe('drive:1AbCdEfGhIjKlMnOpQrStUvWxYz');

    // 7.2 & 7.3: hapusFotoMeterDrive_ membersihkan kedua cache key & bersihkanFotoArsipLama_ menjaga foto bersama
    const sharedId = '1SharedPhotoId1234567890';
    const trashOnlyId = '1TrashOnlyId123456789012';
    const cache = env.ctx.CacheService.getScriptCache();
    cache.put('AIR_PHOTO_AUTH_' + trashOnlyId, '1', 300);
    cache.put('AIR_PHOTO_AUTH_ADMIN_' + trashOnlyId, '1', 300);
    const oldArchive = env.ss.insertSheet('ARSIP METER Januari 2020');
    oldArchive.appendRow(['ID', 'Nama', 'Lalu', 'Kini', 'Pakai', 'Tarif', 'Biaya', 'Tunggakan', 'Total', 'Status', 'LINK FOTO']);
    oldArchive.appendRow(['A002', 'Pelanggan Bayar', 0, 1, 1, 1000, 1000, 0, 1000, 'LUNAS', 'drive:' + sharedId]);
    oldArchive.appendRow(['A003', 'Pelanggan Reset', 0, 1, 1, 1000, 1000, 0, 1000, 'LUNAS', 'drive:' + trashOnlyId]);
    shInput.getRange(2, 11).setValue('drive:' + sharedId);
    const origGetFileById = env.ctx.DriveApp.getFileById;
    const trashedIds: string[] = [];
    env.ctx.DriveApp.getFileById = (fid: string) => ({
      setTrashed: () => { trashedIds.push(fid); },
      isTrashed: () => false
    });
    const retentionRes = env.ctx.bersihkanFotoArsipLama_(12);
    env.ctx.DriveApp.getFileById = origGetFileById;
    expect(retentionRes.success).toBe(true);
    expect(retentionRes.deletedPhotos).toBe(1);
    expect(retentionRes.skippedSharedPhotos).toBe(1);
    expect(trashedIds).toEqual([trashOnlyId]);
    expect(cache.get('AIR_PHOTO_AUTH_' + trashOnlyId)).toBeNull();
    expect(cache.get('AIR_PHOTO_AUTH_ADMIN_' + trashOnlyId)).toBeNull();
    expect(String(oldArchive.getRange(2, 11).getValue())).toBe('drive:' + sharedId);
    expect(String(oldArchive.getRange(3, 11).getValue())).toBe('');

    // F-05-02: updateCustomerApi & cariPelangganSaldo mendeteksi ID duplikat
    shPel.appendRow(['A002', 'Duplikat A002', 10, 0, 'LUNAS']);
    const dupUpdateRes = env.invokePost('updateCustomer', { id: 'A002', nama: 'Coba Ubah', alasan: 'Uji duplikat pelanggan' }, adminToken);
    expect(dupUpdateRes.success).toBe(false);
    expect(dupUpdateRes.code).toBe('DUPLICATE_CUSTOMER_ID');
    expect(() => env.ctx.cariPelangganSaldo(env.ss, 'A002')).toThrow(/duplikat/i);

    // API-RESOURCE-02: sinkronkanSemuaDataDariApp menolak array melebihi batas aman
    const bigCustomers = Array.from({ length: 5001 }, (_, idx) => ({ id: 'X' + idx, nama: 'N', meterAwal: 0, tunggakan: 0 }));
    const overSyncRes = env.invokePost('syncAllData', {
      mode: 'append-missing',
      settings: { periodeAktif: activePeriode, tarifDefault: 19000 },
      customers: bigCustomers,
      meterRecords: [],
      transactions: []
    }, adminToken);
    expect(overSyncRes.success).toBe(false);
    expect(overSyncRes.code).toBe('SYNC_LIMIT_EXCEEDED');
  });

  it('18. Fault-Injection & Recovery Alur Inti (F-01 s.d. F-06): rollback revisi/reset/tambah pelanggan, blokir pending-saldo, idempotensi permanen RST-MTR, kebijakan pelanggan terhapus, & kontrak foto revisi', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken, user: adminUser } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken, user: petugasUser } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';

    const shPel = env.ss.getSheetByName('DATA PELANGGAN')!;
    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const shRiw = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;

    // Seed pelanggan F001 dengan foto Drive & meter awal 10 -> kini 20 (tagihan 190.000)
    expect(env.invokePost('addCustomer', { id: 'F001', nama: 'Warga Core 1', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);
    const saveF001 = env.invokePost('saveMeter', {
      id: 'F001',
      meterKini: 20,
      periode: activePeriode,
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-F001-INIT'
    }, petugasToken);
    expect(saveF001.success).toBe(true);
    expect(saveF001.fotoUrl).toBeTruthy();
    const oldFotoUrl = saveF001.fotoUrl;

    // ------------------------------------------------------------------
    // F-01: revisiMeterPelanggan gagal saat append RIWAYAT PEMBAYARAN
    // -> INPUT METER, DATA PELANGGAN, & foto lama wajib utuh (tidak ditrash!)
    // ------------------------------------------------------------------
    const trashedDuringF01: string[] = [];
    const origHapusFoto = env.ctx.hapusFotoMeterDrive_;
    env.ctx.hapusFotoMeterDrive_ = (u: string) => {
      trashedDuringF01.push(String(u));
    };
    const origRiwAppend = shRiw.appendRow.bind(shRiw);
    let failNextRiwAppend = true;
    shRiw.appendRow = (row: any[]) => {
      if (failNextRiwAppend) {
        throw new Error('Simulasi gagal tulis RIWAYAT PEMBAYARAN');
      }
      return origRiwAppend(row);
    };

    const revFail = env.ctx.revisiMeterPelanggan(
      'F001',
      25,
      'Uji rollback revisi meter saat riwayat gagal',
      'Admin',
      12,
      'ACT-F01-FAIL',
      '', // coba hapus foto lama
      false,
      { periode: activePeriode, expectedMeterKini: 20 }
    );
    failNextRiwAppend = false;
    shRiw.appendRow = origRiwAppend;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(revFail.success).toBe(false);
    expect(revFail.code).toBe('REVISE_METER_FAILED');
    expect(revFail.rollbackSucceeded).toBe(true);
    expect(Number(shPel.getRange(2, 3).getValue())).toBe(10); // meterAwal dipulihkan
    expect(Number(shPel.getRange(2, 4).getValue())).toBe(190000); // tunggakan dipulihkan
    expect(Number(shInput.getRange(2, 4).getValue())).toBe(20); // meterKini dipulihkan
    expect(String(shInput.getRange(2, 11).getValue())).toBe(oldFotoUrl); // foto lama dipulihkan
    expect(trashedDuringF01).toEqual([]); // foto lama TIDAK dihapus saat rollback

    // Verifikasi idempotensi target ID pada REV-MTR-
    expect(env.ctx.revisiMeterPelanggan(
      'F001', 22, 'Revisi valid F001 setelah rollback', 'Admin', undefined, 'ACT-F01-BIND', undefined, false, { periode: activePeriode }
    ).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'F002', nama: 'Warga Core 2', meterAwal: 5, tunggakan: 100000 }, adminToken).success).toBe(true);
    const revConflict = env.ctx.revisiMeterPelanggan(
      'F002', 8, 'Coba pakai actionId sama pada F002', 'Admin', undefined, 'ACT-F01-BIND', undefined, false, { periode: activePeriode }
    );
    expect(revConflict.success).toBe(false);
    expect(revConflict.code).toBe('IDEMPOTENCY_CONFLICT');

    // ------------------------------------------------------------------
    // F-02: Pembayaran baru B untuk pelanggan dengan [pending-saldo] A
    // harus DIBLOKIR (PENDING_SALDO_EXISTS), lalu pulih saat A diretry
    // ------------------------------------------------------------------
    shRiw.appendRow([
      'TRX-20261228-PEND001',
      '2026-12-28 09:00:00',
      'F002',
      'Warga Core 2',
      40000,
      60000,
      'Tunai',
      'Petugas Lapangan',
      '2026-12-28 09:00:00',
      '',
      'Cicilan A crash [pending-saldo]',
      'petugas1'
    ]);
    const payBBlocked = env.invokePost('processPayment', {
      noTransaksi: 'TRX-20261228-NEWB001',
      idPelanggan: 'F002',
      jumlahBayar: 20000,
      metode: 'Tunai',
      periode: activePeriode
    }, petugasToken);
    expect(payBBlocked.success).toBe(false);
    expect(payBBlocked.code).toBe('PENDING_SALDO_EXISTS');
    expect(payBBlocked.pendingNoTransaksi).toBe('TRX-20261228-PEND001');
    expect(Number(shPel.getRange(3, 4).getValue())).toBe(100000);

    // Retry transaksi A yang tertahan -> saldo tersinkron menjadi 60.000 & penanda berubah [saldo-applied]
    const payARecover = env.invokePost('processPayment', {
      noTransaksi: 'TRX-20261228-PEND001',
      idPelanggan: 'F002',
      jumlahBayar: 40000,
      metode: 'Tunai',
      periode: activePeriode
    }, petugasToken);
    expect(payARecover.success).toBe(true);
    expect(payARecover.alreadyProcessed).toBe(true);
    expect(Number(shPel.getRange(3, 4).getValue())).toBe(60000);

    // Sekarang pembayaran B berjalan lancar!
    const payBOk = env.invokePost('processPayment', {
      noTransaksi: 'TRX-20261228-NEWB001',
      idPelanggan: 'F002',
      jumlahBayar: 20000,
      metode: 'Tunai',
      periode: activePeriode
    }, petugasToken);
    expect(payBOk.success).toBe(true);
    expect(Number(shPel.getRange(3, 4).getValue())).toBe(40000);

    // ------------------------------------------------------------------
    // F-03: (a) batalCatatMeter rollback saat RIWAYAT gagal (foto lama utuh!)
    //       (b) approveRevisionRequest RESET_METER tetap idempoten walau cache 6 jam hilang!
    // ------------------------------------------------------------------
    const trashedDuringF03: string[] = [];
    env.ctx.hapusFotoMeterDrive_ = (u: string) => { trashedDuringF03.push(String(u)); };
    shRiw.appendRow = () => { throw new Error('Simulasi gagal tulis RST-MTR'); };
    const resetFailRb = env.ctx.batalCatatMeter('F001', 'Uji rollback batal catat meter', {
      actionId: 'RST-F03-RB',
      periode: activePeriode,
      expectedMeterKini: 22
    });
    shRiw.appendRow = origRiwAppend;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(resetFailRb.success).toBe(false);
    expect(resetFailRb.code).toBe('RESET_METER_FAILED');
    expect(resetFailRb.rollbackSucceeded).toBe(true);
    expect(Number(shInput.getRange(2, 4).getValue())).toBe(22);
    expect(String(shInput.getRange(2, 11).getValue())).toBe(oldFotoUrl);
    expect(trashedDuringF03).toEqual([]);

    // Buat pengajuan RESET_METER, simulasikan gagal tulis status APPROVED setelah reset berhasil,
    // lalu hapus ScriptCache (simulasi > 6 jam), lalu retry approve -> wajib sukses via RST-MTR- permanen!
    const submitResetReq = env.invokePost('submitRevisionRequest', {
      idAjuan: 'REV-RST-PERM-001',
      tipe: 'RESET_METER',
      targetId: 'F001',
      periode: activePeriode,
      alasan: 'Reset salah catat meter F001'
    }, petugasToken);
    expect(submitResetReq.success).toBe(true);

    const shRev = env.ss.getSheetByName('PENGAJUAN_REVISI')!;
    const origRevGetRange = shRev.getRange.bind(shRev);
    let failApproveWrite = true;
    shRev.getRange = (r: number, c: number, nr?: number, nc?: number) => {
      const rangeObj = origRevGetRange(r, c, nr, nc);
      if (failApproveWrite && c === 13 && nc === 4) {
        const patched: any = {
          ...rangeObj,
          setNumberFormat: () => patched,
          setValues: () => { throw new Error('Simulasi gagal tulis APPROVED'); }
        };
        return patched;
      }
      return rangeObj;
    };
    const approveFirstFail = env.invokePost('approveRevisionRequest', {
      idAjuan: 'REV-RST-PERM-001',
      catatanAdmin: 'Setujui reset pertama'
    }, adminToken);
    failApproveWrite = false;
    shRev.getRange = origRevGetRange;
    expect(approveFirstFail.success).toBe(false);
    // Meter sudah tereset & penanda permanen RST-MTR- sudah tertulis
    expect(String(shInput.getRange(2, 4).getValue() || '')).toBe('');
    expect(shRiw.getDataRange().getValues().some((r: any[]) => String(r[0]) === 'RST-MTR-REV-RST-PERM-001')).toBe(true);

    // Simulasikan cache 6 jam kedaluwarsa (hapus key AIR_RESET_)
    env.ctx.CacheService.getScriptCache().remove('AIR_RESET_REVRSTPERM001');
    env.ctx.CacheService.getScriptCache().remove('AIR_RESET_REV-RST-PERM-001');

    // Retry approve -> harus sukses (bukan STALE_METER!) dan menandai APPROVED
    const approveRetryOk = env.invokePost('approveRevisionRequest', {
      idAjuan: 'REV-RST-PERM-001',
      catatanAdmin: 'Retry setujui setelah cache habis'
    }, adminToken);
    expect(approveRetryOk.success).toBe(true);
    expect(approveRetryOk.executionResult.alreadyProcessed).toBe(true);
    expect(String(shRev.getRange(2, 13).getValue())).toBe('APPROVED');

    // ------------------------------------------------------------------
    // F-04: addCustomerApi gagal saat menulis INPUT METER -> rollback DATA PELANGGAN
    // ------------------------------------------------------------------
    const custCountBefore = shPel.getLastRow();
    const inpCountBefore = shInput.getLastRow();
    const origInpGetRange = shInput.getRange.bind(shInput);
    shInput.getRange = (r: number, c: number, nr?: number, nc?: number) => {
      const rangeObj = origInpGetRange(r, c, nr, nc);
      if (r === inpCountBefore + 1 && c === 1 && nc === 10) {
        return {
          ...rangeObj,
          setValues: () => { throw new Error('Simulasi gagal tulis INPUT METER'); }
        };
      }
      return rangeObj;
    };
    const addFail = env.invokePost('addCustomer', {
      id: 'F004',
      nama: 'Gagal Input Meter',
      meterAwal: 0,
      tunggakan: 0
    }, adminToken);
    shInput.getRange = origInpGetRange;

    expect(addFail.success).toBe(false);
    expect(addFail.code).toBe('ADD_CUSTOMER_FAILED');
    expect(addFail.rollbackSucceeded).toBe(true);
    expect(shPel.getLastRow()).toBe(custCountBefore); // 0 baris yatim!
    expect(shInput.getLastRow()).toBe(inpCountBefore);

    // F-04b: Jalur retry-repair saat master sudah ada tetapi INPUT METER hilang:
    // jika ensureLaporanRowCapacity_ gagal, baris repair INPUT METER wajib di-rollback bersih,
    // lalu retry berikutnya berhasil memulihkan pasangan baris.
    shPel.appendRow(['F004R', 'Retry Repair', 5, 0, 'LUNAS']);
    const inpBeforeRepairFail = shInput.getLastRow();
    const origEnsureCap = env.ctx.ensureLaporanRowCapacity_;
    env.ctx.ensureLaporanRowCapacity_ = () => {
      throw new Error('Simulasi gagal expand kapasitas LAPORAN saat retry');
    };
    const repairFail = env.invokePost('addCustomer', {
      id: 'F004R',
      nama: 'Retry Repair',
      meterAwal: 5,
      tunggakan: 0
    }, adminToken);
    env.ctx.ensureLaporanRowCapacity_ = origEnsureCap;
    expect(repairFail.success).toBe(false);
    expect(repairFail.code).toBe('ADD_CUSTOMER_REPAIR_FAILED');
    expect(repairFail.rollbackSucceeded).toBe(true);
    expect(shInput.getLastRow()).toBe(inpBeforeRepairFail); // tidak ada baris repair setengah jadi

    const repairRetryOk = env.invokePost('addCustomer', {
      id: 'F004R',
      nama: 'Retry Repair',
      meterAwal: 5,
      tunggakan: 0
    }, adminToken);
    expect(repairRetryOk.success).toBe(true);
    expect(repairRetryOk.alreadyProcessed).toBe(true);
    expect(shInput.getLastRow()).toBe(inpBeforeRepairFail + 1);

    // ------------------------------------------------------------------
    // F-05: Transaksi pelanggan yang sudah dihapus -> non-Admin ditolak,
    // Admin diizinkan dengan missingCustomerWarning & _audit.meta.customerMissing
    // ------------------------------------------------------------------
    // Hapus baris pelanggan F002 di master agar TRX-20261228-NEWB001 menjadi yatim master
    const f002RowIdx = shPel.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'F002') + 1;
    expect(f002RowIdx).toBeGreaterThan(1);
    shPel.deleteRow(f002RowIdx);

    const nonAdminCancelOrphan = env.ctx.batalkanPembayaran(
      'TRX-20261228-NEWB001',
      'Coba batal oleh petugas',
      petugasUser,
      false
    );
    expect(nonAdminCancelOrphan.success).toBe(false);

    const adminCancelOrphan = env.ctx.batalkanPembayaran(
      'TRX-20261228-NEWB001',
      'Koreksi admin histori pelanggan terhapus',
      adminUser,
      false
    );
    expect(adminCancelOrphan.success).toBe(true);
    expect(adminCancelOrphan.missingCustomerWarning).toBe(true);
    expect(adminCancelOrphan._audit.meta.customerMissing).toBe(true);

    // ------------------------------------------------------------------
    // F-06: submitRevisionRequest REVISI_METER menolak perubahan fotoUrl/fotoMeter secara independen
    // ------------------------------------------------------------------
    expect(env.invokePost('addCustomer', { id: 'F006', nama: 'Warga Foto Rev', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);
    const saveF006 = env.invokePost('saveMeter', {
      id: 'F006',
      meterKini: 20,
      periode: activePeriode,
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-F006-1'
    }, petugasToken);
    expect(saveF006.success).toBe(true);
    const f006FotoUrl = saveF006.fotoUrl;
    expect(f006FotoUrl).toBeTruthy();

    const photoRevDataUrl = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoMeter: VALID_PNG_DATA_URL },
      alasan: 'Coba ubah foto meter lewat ajuan revisi'
    }, petugasToken);
    expect(photoRevDataUrl.success).toBe(false);
    expect(photoRevDataUrl.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    const photoRevUrl = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoUrl: 'https://drive.google.com/file/d/FAKE123/view' },
      alasan: 'Coba ubah URL foto lewat ajuan revisi'
    }, petugasToken);
    expect(photoRevUrl.success).toBe(false);
    expect(photoRevUrl.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    // Kombinasi dua properti: fotoUrl sama dengan foto lama, tetapi fotoMeter berisi gambar baru -> wajib DITOLAK
    const dualComboNewFotoMeter = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoUrl: f006FotoUrl, fotoMeter: VALID_PNG_DATA_URL },
      alasan: 'Uji bypass fotoUrl lama dengan fotoMeter baru'
    }, petugasToken);
    expect(dualComboNewFotoMeter.success).toBe(false);
    expect(dualComboNewFotoMeter.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    // Kombinasi dua properti: fotoUrl sama, tetapi fotoMeter kosong (upaya hapus foto) -> wajib DITOLAK
    const dualComboClearFotoMeter = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoUrl: f006FotoUrl, fotoMeter: '' },
      alasan: 'Uji bypass hapus foto lewat fotoMeter kosong'
    }, petugasToken);
    expect(dualComboClearFotoMeter.success).toBe(false);
    expect(dualComboClearFotoMeter.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    // Kombinasi sebaliknya: fotoMeter sama, tetapi fotoUrl berbeda -> wajib DITOLAK
    const dualComboNewFotoUrl = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoMeter: f006FotoUrl, fotoUrl: 'https://drive.google.com/file/d/FAKE999/view' },
      alasan: 'Uji bypass fotoMeter lama dengan fotoUrl baru'
    }, petugasToken);
    expect(dualComboNewFotoUrl.success).toBe(false);
    expect(dualComboNewFotoUrl.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    // Nilai non-string (array berisi URL lama) -> wajib DITOLAK
    const arrayFotoTrick = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoUrl: [f006FotoUrl] },
      alasan: 'Uji bypass koersi array pada fotoUrl'
    }, petugasToken);
    expect(arrayFotoTrick.success).toBe(false);
    expect(arrayFotoTrick.code).toBe('PHOTO_REVISION_UNSUPPORTED');

    // Tanpa perubahan meter dan tanpa mengirim properti foto -> tetap ditolak sebagai data identik
    const noOpWithPhoto = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 20 },
      alasan: 'Uji ajuan identik pada pelanggan berfoto'
    }, petugasToken);
    expect(noOpWithPhoto.success).toBe(false);
    expect(String(noOpWithPhoto.message)).toContain('identik');

    // Kedua properti sama dengan foto lama dan meter berubah -> DIIZINKAN
    const validDualSameFoto = env.invokePost('submitRevisionRequest', {
      tipe: 'REVISI_METER',
      targetId: 'F006',
      periode: activePeriode,
      dataBaru: { meterLalu: 10, meterKini: 22, fotoUrl: f006FotoUrl, fotoMeter: f006FotoUrl },
      alasan: 'Koreksi meter valid dengan referensi foto lama utuh'
    }, petugasToken);
    expect(validDualSameFoto.success).toBe(true);

    // F-03 wajib actionId pada endpoint API resetMeter (cegah reset ganda dari klien eksternal)
    const resetMissingActionId = env.invokePost('resetMeter', {
      id: 'F006',
      periode: activePeriode,
      expectedMeterKini: 20,
      alasan: 'Coba reset tanpa actionId'
    }, adminToken);
    expect(resetMissingActionId.success).toBe(false);
    expect(resetMissingActionId.code).toBe('MISSING_ACTION_ID');

    const resetBlankActionId = env.invokePost('resetMeter', {
      id: 'F006',
      actionId: '   ',
      periode: activePeriode,
      expectedMeterKini: 20,
      alasan: 'Coba reset dengan actionId spasi'
    }, adminToken);
    expect(resetBlankActionId.success).toBe(false);
    expect(resetBlankActionId.code).toBe('MISSING_ACTION_ID');

    const resetInvalidActionId = env.invokePost('resetMeter', {
      id: 'F006',
      actionId: 'ab',
      periode: activePeriode,
      expectedMeterKini: 20,
      alasan: 'Coba reset dengan actionId terlalu pendek'
    }, adminToken);
    expect(resetInvalidActionId.success).toBe(false);
    expect(resetInvalidActionId.code).toBe('MISSING_ACTION_ID');

    // F-03 atribusi petugas pada resetMeter langsung oleh Admin (dengan actionId valid)
    const directResetRes = env.invokePost('resetMeter', {
      id: 'F006',
      actionId: 'RST-DIR-ADMIN-01',
      periode: activePeriode,
      expectedMeterKini: 20,
      alasan: 'Reset langsung oleh Admin untuk uji atribusi'
    }, adminToken);
    expect(directResetRes.success).toBe(true);
    const rstDirectRow = shRiw.getDataRange().getValues().find((r: any[]) => String(r[0]) === 'RST-MTR-RST-DIR-ADMIN-01');
    expect(rstDirectRow).toBeDefined();
    expect(String(rstDirectRow[7])).toBe('Admin Utama');

    // Verifikasi akhir: deteksiDivergensiPembayaran bersih pada baris valid & tanpa error rumus baru
    expect(env.findFormulaErrors()).toEqual([]);
  });

  it('19. Audit Gabungan Jalur Inti (CASH-01, PAY-CANCEL-01..03, RESET-01..02, DELETE-01..02, AUDIT-01/03/05)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';

    const shPel = env.ss.getSheetByName('DATA PELANGGAN')!;
    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const shPemb = env.ss.getSheetByName('PEMBAYARAN')!;
    const shRiw = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const shAudit = env.ss.getSheetByName('AUDIT_LOG')!;
    const props = env.ctx.PropertiesService.getScriptProperties();

    // Seed pelanggan G001 (foto + meter + bayar) dan G002 (foto + meter untuk reset & hapus)
    expect(env.invokePost('addCustomer', { id: 'G001', nama: 'Warga Kas 1', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'G002', nama: 'Warga Foto 2', meterAwal: 20, tunggakan: 0 }, adminToken).success).toBe(true);
    const saveG001 = env.invokePost('saveMeter', { id: 'G001', meterKini: 20, periode: activePeriode, actionId: 'MTR-G001-1' }, petugasToken);
    const saveG002 = env.invokePost('saveMeter', { id: 'G002', meterKini: 25, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-G002-1' }, petugasToken);
    expect(saveG001.success).toBe(true);
    expect(saveG002.success).toBe(true);

    const payG001 = env.invokePost('processPayment', {
      idPelanggan: 'G001',
      jumlahBayar: 100000,
      metode: 'Tunai',
      kasir: 'Petugas 1',
      noTransaksi: 'TRX-G001-0001',
      periodeKlien: activePeriode
    }, petugasToken);
    expect(payG001.success).toBe(true);

    // Revise payment (AUDIT-05)
    const revPay = env.invokePost('revisePayment', {
      noTransaksi: 'TRX-G001-0001',
      jumlahBayarBaru: 120000,
      metode: 'Transfer',
      alasan: 'Koreksi nominal pembayaran warga G001'
    }, adminToken);
    expect(revPay.success).toBe(true);

    // PAY-CANCEL-03: Tolak pembatalan jika expectedJumlahBayar atau expectedMetode sudah basi
    const staleAmtCancel = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-G001-0001',
      alasan: 'Coba batal dengan nominal lama',
      expectedJumlahBayar: 100000,
      expectedMetode: 'Transfer'
    }, adminToken);
    expect(staleAmtCancel.success).toBe(false);
    expect(staleAmtCancel.code).toBe('STALE_PAYMENT');

    const staleMethodCancel = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-G001-0001',
      alasan: 'Coba batal dengan metode lama',
      expectedJumlahBayar: 120000,
      expectedMetode: 'Tunai'
    }, adminToken);
    expect(staleMethodCancel.success).toBe(false);
    expect(staleMethodCancel.code).toBe('STALE_PAYMENT');

    // PAY-CANCEL-01: Sheet PEMBAYARAN hilang -> tolak sebelum mutasi
    const origGetSheetByName = env.ss.getSheetByName.bind(env.ss);
    env.ss.getSheetByName = (name: string) => (name === 'PEMBAYARAN' ? null : origGetSheetByName(name));
    const cancelNoPembSheet = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-G001-0001',
      alasan: 'Coba batal tanpa sheet PEMBAYARAN',
      expectedJumlahBayar: 120000,
      expectedMetode: 'Transfer'
    }, adminToken);
    // CASH-01: rekonsiliasiKas juga gagal saat PEMBAYARAN hilang
    const reconNoPembSheet = env.invokePost('reconcileCash', {
      targetKas: 150000,
      kategori: 'Selisih Kembalian',
      alasan: 'Rekonsiliasi saat sheet PEMBAYARAN hilang'
    }, adminToken);
    expect(() => env.ctx.ensureReconciliationPaymentRow(env.ss, 'REKONSILIASI-TEST-0001', '2026-12-30 10:00:00', 1000, 'test', false)).toThrow(/PEMBAYARAN/);
    env.ss.getSheetByName = origGetSheetByName;

    expect(cancelNoPembSheet.success).toBe(false);
    expect(cancelNoPembSheet.code).toBe('MISSING_PAYMENT_SHEET');
    expect(reconNoPembSheet.success).toBe(false);
    expect(reconNoPembSheet.code).toBe('MISSING_PAYMENT_SHEET');

    // CASH-01: ensureReconciliationPaymentRow gagal setelah RIWAYAT PEMBAYARAN di-append -> rollback baris RIWAYAT
    const riwRowsBeforeReconFail = shRiw.getLastRow();
    const origEnsureReconPemb = env.ctx.ensureReconciliationPaymentRow;
    env.ctx.ensureReconciliationPaymentRow = () => {
      throw new Error('Simulasi gagal tulis PEMBAYARAN rekonsiliasi');
    };
    const reconFailRb = env.invokePost('reconcileCash', {
      targetKas: 130000,
      kategori: 'Selisih Kembalian',
      alasan: 'Uji rollback rekonsiliasi kas gagal',
      noTransaksi: 'REKONSILIASI-RB-TEST-01'
    }, adminToken);
    env.ctx.ensureReconciliationPaymentRow = origEnsureReconPemb;

    expect(reconFailRb.success).toBe(false);
    expect(reconFailRb.code).toBe('RECON_FAILED');
    expect(reconFailRb.rollbackSucceeded).toBe(true);
    expect(shRiw.getLastRow()).toBe(riwRowsBeforeReconFail);

    // Rekonsiliasi sukses (AUDIT-05)
    const reconOk = env.invokePost('reconcileCash', {
      targetKas: 130000,
      kategori: 'Selisih Kembalian',
      alasan: 'Penyesuaian selisih kas kecil terverifikasi',
      noTransaksi: 'REKONSILIASI-OK-TEST-01'
    }, adminToken);
    expect(reconOk.success).toBe(true);

    // Cancel payment valid (AUDIT-05)
    const cancelOk = env.invokePost('cancelPayment', {
      noTransaksi: 'TRX-G001-0001',
      alasan: 'Pembatalan valid dengan nominal dan metode cocok',
      expectedJumlahBayar: 120000,
      expectedMetode: 'Transfer'
    }, adminToken);
    expect(cancelOk.success).toBe(true);

    // PAY-CANCEL-02: Retry saat PEMBAYARAN belum sinkron -> LEDGER_MISMATCH
    const pembG001Row = shPemb.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'TRX-G001-0001') + 1;
    expect(pembG001Row).toBeGreaterThan(1);
    shPemb.getRange(pembG001Row, 8).setValue('CICILAN');
    const retryMismatch = env.ctx.batalkanPembayaran('TRX-G001-0001', 'Retry pembatalan cek ledger', { username: 'admin', role: 'admin' }, false);
    expect(retryMismatch.success).toBe(false);
    expect(retryMismatch.code).toBe('LEDGER_MISMATCH');

    // Pulihkan status PEMBAYARAN ke DIBATALKAN -> retry sukses alreadyProcessed
    shPemb.getRange(pembG001Row, 8).setValue('DIBATALKAN');
    const retryMatch = env.ctx.batalkanPembayaran('TRX-G001-0001', 'Retry pembatalan ledger cocok', { username: 'admin', role: 'admin' }, false);
    expect(retryMatch.success).toBe(true);
    expect(retryMatch.alreadyProcessed).toBe(true);

    // RESET-01: RIWAYAT PEMBAYARAN hilang -> tolak reset meter
    env.ss.getSheetByName = (name: string) => (name === 'RIWAYAT PEMBAYARAN' ? null : origGetSheetByName(name));
    const resetNoRiw = env.invokePost('resetMeter', {
      id: 'G002',
      actionId: 'RST-G002-NORIW',
      periode: activePeriode,
      expectedMeterKini: 25,
      alasan: 'Coba reset tanpa sheet RIWAYAT PEMBAYARAN'
    }, adminToken);
    env.ss.getSheetByName = origGetSheetByName;
    expect(resetNoRiw.success).toBe(false);
    expect(resetNoRiw.code).toBe('MISSING_RIWAYAT_SHEET');

    // RESET-02: hapusFotoMeterDrive_ gagal ({ ok: false }) -> photoDeleteWarning & antrean chunked AIR_PHOTO_CLEANUP_*
    env.ctx.writePhotoCleanupChunks_(props, []);
    const origHapusFoto = env.ctx.hapusFotoMeterDrive_;
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: false, fileId: 'mock', error: 'Drive timeout reset' });
    const resetPhotoFail = env.invokePost('resetMeter', {
      id: 'G002',
      actionId: 'RST-G002-PHOTOFAIL',
      periode: activePeriode,
      expectedMeterKini: 25,
      alasan: 'Reset valid namun hapus foto gagal di Drive'
    }, adminToken);
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(resetPhotoFail.success).toBe(true);
    expect(resetPhotoFail.photoDeleteWarning).toBeTruthy();
    const qAfterReset = env.ctx.readPhotoCleanupQueue_(props);
    expect(qAfterReset.some((item: any) => item.source === 'resetMeter' && item.customerId === 'G002')).toBe(true);

    // DELETE-02: deleteCustomerApi gagal saat menghapus INPUT METER -> rollback DATA PELANGGAN & foto tidak dihapus
    expect(env.invokePost('saveMeter', { id: 'G002', meterKini: 28, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-G002-2' }, petugasToken).success).toBe(true);
    const custRowsBeforeDelFail = shPel.getLastRow();
    const trashedBeforeCommit: string[] = [];
    env.ctx.hapusFotoMeterDrive_ = (u: string) => {
      trashedBeforeCommit.push(String(u));
      return { ok: true, fileId: 'mock', error: '' };
    };
    const origInpDeleteRow = shInput.deleteRow.bind(shInput);
    shInput.deleteRow = () => {
      throw new Error('Simulasi gagal hapus baris INPUT METER');
    };
    const delFailRb = env.invokePost('deleteCustomer', {
      id: 'G002',
      force: true,
      alasan: 'Hapus paksa pelanggan G002 uji rollback gagal meter'
    }, adminToken);
    shInput.deleteRow = origInpDeleteRow;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(delFailRb.success).toBe(false);
    expect(delFailRb.code).toBe('DELETE_CUSTOMER_FAILED');
    expect(delFailRb.rollbackSucceeded).toBe(true);
    expect(shPel.getLastRow()).toBe(custRowsBeforeDelFail);
    expect(trashedBeforeCommit).toEqual([]);

    // DELETE-01: deleteCustomerApi sukses tetapi hapusFotoMeterDrive_ mengembalikan { ok: false }
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: false, fileId: 'mock', error: 'Drive permission denied' });
    const delPhotoFail = env.invokePost('deleteCustomer', {
      id: 'G002',
      force: true,
      alasan: 'Hapus paksa pelanggan G002 dengan gagal hapus foto'
    }, adminToken);
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(delPhotoFail.success).toBe(true);
    expect(delPhotoFail.photoDeleteWarning).toBeTruthy();
    const qAfterDel = env.ctx.readPhotoCleanupQueue_(props);
    expect(qAfterDel.some((item: any) => item.source === 'deleteCustomer' && item.customerId === 'G002')).toBe(true);

    // Tutup periode (AUDIT-05)
    const rolloverOk = env.invokePost('rolloverPeriod', {
      periodeSebelum: activePeriode,
      periodeBaru: 'Januari 2027'
    }, adminToken);
    expect(rolloverOk.success).toBe(true);

    // AUDIT-05: verifikasi seluruh aksi kritis tercatat di AUDIT_LOG
    const auditActionsLogged = new Set(
      shAudit.getDataRange().getValues().slice(1).map((r: any[]) => String(r[4]).replace(/^'/, ''))
    );
    for (const expectedAction of ['deleteCustomer', 'cancelPayment', 'resetMeter', 'revisePayment', 'reconcileCash', 'rolloverPeriod']) {
      expect(auditActionsLogged.has(expectedAction)).toBe(true);
    }

    // AUDIT-01: gagal tulis AUDIT_LOG -> auditWarning + antrean chunked AIR_AUDIT_RETRY_* + auto-flush saat tulis berikutnya
    env.ctx.writePendingAuditChunks_(props, []);
    const origAuditAppend = shAudit.appendRow.bind(shAudit);
    shAudit.appendRow = () => {
      throw new Error('Simulasi gangguan sementara AUDIT_LOG');
    };
    const addWhileAuditDown = env.invokePost('addCustomer', {
      id: 'G003',
      nama: 'Warga Retry Audit',
      meterAwal: 0,
      tunggakan: 0
    }, adminToken);
    shAudit.appendRow = origAuditAppend;
    expect(addWhileAuditDown.success).toBe(true);
    expect(addWhileAuditDown.auditWarning).toBeTruthy();
    const pendingAuditQ = env.ctx.readPendingAuditLogs_(props);
    expect(pendingAuditQ.length).toBe(1);
    expect(pendingAuditQ[0].entityId).toBe('G003');

    // Tulis audit berikutnya harus mem-flush entri G003 dan mengosongkan antrean
    const flushedWriteOk = env.ctx.tulisAudit_({
      requestId: 'REQ-FLUSH-AUDIT-1',
      username: 'admin',
      role: 'admin',
      aksi: 'updateSettings',
      entityType: 'SETTINGS',
      entityId: 'SETTING'
    });
    expect(flushedWriteOk).toBe(true);
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(0);
    expect(props.getProperty('AIR_AUDIT_RETRY_INDEX')).toBeNull();
    const auditAfterFlush = shAudit.getDataRange().getValues().slice(1).map((r: any[]) => String(r[6]).replace(/^'/, ''));
    expect(auditAfterFlush).toContain('G003');

    // AUDIT-03: paginasi offset & hasMore di getAuditLogs
    for (let idx = 0; idx < 25; idx++) {
      env.ctx.tulisAudit_({
        requestId: `REQ-PAGE-${idx}`,
        username: 'admin',
        role: 'admin',
        aksi: 'updateSettings',
        entityType: 'SETTINGS',
        entityId: `PAG-${idx}`
      });
    }
    const page1 = env.invokePost('getAuditLogs', { limit: 20, offset: 0 }, adminToken);
    const page2 = env.invokePost('getAuditLogs', { limit: 20, offset: 20 }, adminToken);
    expect(page1.success).toBe(true);
    expect(page1.logs.length).toBe(20);
    expect(page1.hasMore).toBe(true);
    expect(page1.offset).toBe(0);
    expect(page2.success).toBe(true);
    expect(page2.offset).toBe(20);
    expect(page2.logs.length).toBeGreaterThan(0);
    expect(page1.logs[0].requestId).not.toBe(page2.logs[0].requestId);

    // AUDIT-05: resetSemuaDataOperasional_ mempertahankan AUDIT_LOG
    const auditCountBeforeReset = shAudit.getLastRow();
    env.ctx.resetSemuaDataOperasional_(env.ss, { includeArchives: false, deletePhotos: false });
    expect(shAudit.getLastRow()).toBe(auditCountBeforeReset);
  });

  it('20. Fault-Injection Tindak Lanjut Commit 4de3f3fd (AUDIT-RETRY-01..03, CASH-01 Dual-Ledger, DELETE-02 Posisi/Format/Revisi)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';

    const shPel = env.ss.getSheetByName('DATA PELANGGAN')!;
    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const shPemb = env.ss.getSheetByName('PEMBAYARAN')!;
    const shRiw = env.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const shRev = env.ss.getSheetByName('PENGAJUAN_REVISI')!;
    const shAudit = env.ss.getSheetByName('AUDIT_LOG')!;
    const props = env.ctx.PropertiesService.getScriptProperties();

    // ------------------------------------------------------------------
    // AUDIT-RETRY-01: Worker retry antrean foto (sukses dihapus, gagal dipertahankan + attempts naik, dipanggil backup harian)
    // ------------------------------------------------------------------
    env.ctx.writePhotoCleanupChunks_(props, []);
    expect(env.ctx.enqueueFailedPhotoCleanup_('https://drive.google.com/file/d/FILE_OK_1/view', 'C001', 'deleteCustomer', 'Timeout')).toBe(true);
    expect(env.ctx.enqueueFailedPhotoCleanup_('https://drive.google.com/file/d/FILE_FAIL_2/view', 'C002', 'resetMeter', 'Permission denied')).toBe(true);

    const origHapusFoto = env.ctx.hapusFotoMeterDrive_;
    env.ctx.hapusFotoMeterDrive_ = (ref: string) => {
      if (String(ref).includes('FILE_OK_1')) return { ok: true, fileId: 'FILE_OK_1', error: '' };
      return { ok: false, fileId: 'FILE_FAIL_2', error: 'Still denied' };
    };
    const retrySummary = env.ctx.processFailedPhotoCleanupQueue_(10);
    expect(retrySummary.processed).toBe(2);
    expect(retrySummary.deletedCount).toBe(1);
    expect(retrySummary.remainingCount).toBe(1);

    const remainingPhotos = env.ctx.readPhotoCleanupQueue_(props);
    expect(remainingPhotos.length).toBe(1);
    expect(remainingPhotos[0].customerId).toBe('C002');
    expect(remainingPhotos[0].attempts).toBe(1);
    expect(remainingPhotos[0].error).toBe('Still denied');
    expect(remainingPhotos[0].lastTriedAt).toBeTruthy();

    // Backup harian otomatis ikut memproses antrean foto dan mengosongkannya saat Drive pulih
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: true, fileId: 'FILE_FAIL_2', error: '' });
    const dailyRes = env.ctx.buatBackupHarianOtomatis();
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(dailyRes.success).toBe(true);
    expect(dailyRes.photoCleanup.deletedCount).toBe(1);
    expect(dailyRes.photoCleanup.remainingCount).toBe(0);
    expect(props.getProperty('AIR_PHOTO_CLEANUP_INDEX')).toBeNull();
    expect(props.getProperty('AIR_PHOTO_CLEANUP_QUEUE')).toBeNull();

    // ------------------------------------------------------------------
    // AUDIT-RETRY-02: Chunking aman <7000 byte & overflow/error penyimpanan terlihat tanpa buang item lama
    // ------------------------------------------------------------------
    env.ctx.writePendingAuditChunks_(props, []);
    props.deleteProperty('AIR_AUDIT_RETRY_OVERFLOW');
    const padStr = 'X'.repeat(300);
    for (let i = 0; i < 12; i++) {
      const ok = env.ctx.enqueueFailedAuditLog_({
        requestId: `REQ-CHUNK-${i}`,
        username: 'admin',
        role: 'admin',
        aksi: 'updateCustomer',
        entityType: 'CUSTOMER',
        entityId: `CH-${i}`,
        sebelum: padStr,
        sesudah: padStr,
        alasan: 'Uji chunking antrean audit log agar tidak melebihi 9KB',
        meta: padStr
      }, '2026-12-30 10:00:00');
      expect(ok).toBe(true);
    }
    const chunkKeys: string[] = JSON.parse(String(props.getProperty('AIR_AUDIT_RETRY_INDEX') || '[]'));
    expect(chunkKeys.length).toBeGreaterThanOrEqual(2);
    for (const k of chunkKeys) {
      const rawVal = String(props.getProperty(k) || '');
      expect(Buffer.byteLength(rawVal, 'utf8')).toBeLessThanOrEqual(7000);
    }
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(12);

    // Simulasi setProperty gagal saat enqueue dari doPost -> auditQueueError & warning jelas, chunk lama tidak terhapus
    const origAuditAppend = shAudit.appendRow.bind(shAudit);
    const origGetScriptProps = env.ctx.PropertiesService.getScriptProperties;
    shAudit.appendRow = () => { throw new Error('Sheet audit sibuk'); };
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetScriptProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k.startsWith('AIR_AUDIT_RETRY_C_') || k === 'AIR_AUDIT_RETRY_INDEX') {
            throw new Error('Quota ScriptProperties habis');
          }
          return p.setProperty(k, v);
        }
      };
    };
    const addAuditQueueFail = env.invokePost('addCustomer', {
      id: 'OVF1',
      nama: 'Warga Overflow Audit',
      meterAwal: 0,
      tunggakan: 0
    }, adminToken);
    shAudit.appendRow = origAuditAppend;
    env.ctx.PropertiesService.getScriptProperties = origGetScriptProps;

    expect(addAuditQueueFail.success).toBe(true);
    expect(addAuditQueueFail.auditQueueError).toBe(true);
    expect(String(addAuditQueueFail.auditWarning)).toContain('gagal masuk antrean retry');
    // 12 item lama tetap utuh (tidak terbuang diam-diam)
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(12);
    const ovInfo = JSON.parse(String(props.getProperty('AIR_AUDIT_RETRY_OVERFLOW') || '{}'));
    expect(ovInfo.count).toBe(1);
    expect(ovInfo.reason).toBe('STORAGE_ERROR');

    // Flush harus memasukkan seluruh 12 item dan membersihkan index + chunk
    expect(env.ctx.flushPendingAuditLogs_(shAudit)).toBe(12);
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(0);
    expect(props.getProperty('AIR_AUDIT_RETRY_INDEX')).toBeNull();

    // ------------------------------------------------------------------
    // AUDIT-RETRY-03: Kegagalan format timestamp pasca-append TIDAK menggandakan baris & dedup requestId saat flush
    // ------------------------------------------------------------------
    const origAuditGetRange = shAudit.getRange.bind(shAudit);
    shAudit.getRange = (r: number, c: number, nr?: number, nc?: number) => {
      const rangeObj = origAuditGetRange(r, c, nr, nc);
      if (c === 1 && (!nr || nr === 1) && (!nc || nc === 1)) {
        return {
          ...rangeObj,
          setNumberFormat: () => { throw new Error('Simulasi timeout format timestamp pasca-append'); }
        };
      }
      return rangeObj;
    };
    const partialAppendOk = env.ctx.tulisAudit_({
      requestId: 'REQ-PARTIAL-APPEND-01',
      username: 'admin',
      role: 'admin',
      aksi: 'updateSettings',
      entityType: 'SETTINGS',
      entityId: 'SETTING'
    });
    shAudit.getRange = origAuditGetRange;
    expect(partialAppendOk).toBe(true);
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(0);
    const partialMatches = shAudit.getDataRange().getValues().slice(1).filter((r: any[]) => String(r[1]).replace(/^'/, '') === 'REQ-PARTIAL-APPEND-01');
    expect(partialMatches.length).toBe(1);

    // Paksa antrean memuat requestId yang sudah ada di AUDIT_LOG -> flush wajib deduplikasi
    expect(env.ctx.enqueueFailedAuditLog_({
      requestId: 'REQ-PARTIAL-APPEND-01',
      username: 'admin',
      role: 'admin',
      aksi: 'updateSettings',
      entityType: 'SETTINGS',
      entityId: 'SETTING'
    }, '2026-12-30 10:05:00')).toBe(true);
    expect(env.ctx.flushPendingAuditLogs_(shAudit)).toBe(0);
    expect(env.ctx.readPendingAuditLogs_(props).length).toBe(0);
    const afterDedupMatches = shAudit.getDataRange().getValues().slice(1).filter((r: any[]) => String(r[1]).replace(/^'/, '') === 'REQ-PARTIAL-APPEND-01');
    expect(afterDedupMatches.length).toBe(1);

    // ------------------------------------------------------------------
    // CASH-01: Fault-injection setelah KEDUA ledger (RIWAYAT PEMBAYARAN & PEMBAYARAN) berubah -> keduanya pulih!
    // ------------------------------------------------------------------
    const riwBeforeDualRb = shRiw.getLastRow();
    const pembBeforeDualRb = shPemb.getLastRow();
    const origFlush = env.ctx.SpreadsheetApp.flush;
    let throwOnFirstFlush = true;
    env.ctx.SpreadsheetApp.flush = () => {
      if (throwOnFirstFlush) {
        throwOnFirstFlush = false;
        throw new Error('Simulasi crash flush setelah kedua ledger rekonsiliasi tertulis');
      }
      return origFlush();
    };
    const reconDualRb = env.invokePost('reconcileCash', {
      targetKas: 25000,
      kategori: 'Selisih Kembalian',
      alasan: 'Uji rollback dua ledger rekonsiliasi kas',
      noTransaksi: 'REKONSILIASI-DUAL-RB-01'
    }, adminToken);
    env.ctx.SpreadsheetApp.flush = origFlush;

    expect(reconDualRb.success).toBe(false);
    expect(reconDualRb.code).toBe('RECON_FAILED');
    expect(reconDualRb.rollbackSucceeded).toBe(true);
    expect(shRiw.getLastRow()).toBe(riwBeforeDualRb);
    expect(shPemb.getLastRow()).toBe(pembBeforeDualRb);
    expect(shRiw.getDataRange().getValues().some((r: any[]) => String(r[0]).trim() === 'REKONSILIASI-DUAL-RB-01')).toBe(false);
    expect(shPemb.getDataRange().getValues().some((r: any[]) => String(r[0]).trim() === 'REKONSILIASI-DUAL-RB-01')).toBe(false);

    // ------------------------------------------------------------------
    // DELETE-02: Fault-injection setelah DATA PELANGGAN, INPUT METER, & PENGAJUAN_REVISI berubah
    // -> posisi baris asli, format angka kustom, & status PENDING pengajuan revisi pulih penuh!
    // ------------------------------------------------------------------
    expect(env.invokePost('addCustomer', { id: 'D001', nama: 'Warga Atas', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'D002', nama: 'Warga Tengah', meterAwal: 20, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('addCustomer', { id: 'D003', nama: 'Warga Bawah', meterAwal: 30, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('saveMeter', { id: 'D002', meterKini: 25, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-D002-1' }, petugasToken).success).toBe(true);

    const d002CustRowBefore = shPel.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'D002') + 1;
    const d002MeterRowBefore = shInput.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'D002') + 1;
    expect(d002CustRowBefore).toBeGreaterThan(1);
    expect(d002MeterRowBefore).toBeGreaterThan(1);

    // Set format kustom agar rollback terbukti memulihkan format asli
    shPel.getRange(d002CustRowBefore, 4).setNumberFormat('#,##0');
    shInput.getRange(d002MeterRowBefore, 7).setNumberFormat('Rp #,##0');

    // Ajukan revisi PENDING untuk D002
    const submitRevD002 = env.invokePost('submitRevisionRequest', {
      idAjuan: 'REV-D002-RB-01',
      tipe: 'REVISI_METER',
      targetId: 'D002',
      periode: activePeriode,
      dataBaru: { meterLalu: 20, meterKini: 26 },
      alasan: 'Koreksi meter D002 untuk uji rollback hapus pelanggan'
    }, petugasToken);
    expect(submitRevD002.success).toBe(true);
    const revRowD002 = shRev.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'REV-D002-RB-01') + 1;
    expect(revRowD002).toBeGreaterThan(1);
    expect(String(shRev.getRange(revRowD002, 13).getValue())).toBe('PENDING');

    const trashedOnRollback: string[] = [];
    env.ctx.hapusFotoMeterDrive_ = (u: string) => {
      trashedOnRollback.push(String(u));
      return { ok: true, fileId: 'mock', error: '' };
    };
    throwOnFirstFlush = true;
    env.ctx.SpreadsheetApp.flush = () => {
      if (throwOnFirstFlush) {
        throwOnFirstFlush = false;
        throw new Error('Simulasi crash flush setelah hapus 2 sheet dan ubah PENGAJUAN_REVISI');
      }
      return origFlush();
    };
    const delMidRb = env.invokePost('deleteCustomer', {
      id: 'D002',
      force: true,
      alasan: 'Uji rollback posisi baris, format, dan pengajuan revisi'
    }, adminToken);
    env.ctx.SpreadsheetApp.flush = origFlush;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(delMidRb.success).toBe(false);
    expect(delMidRb.code).toBe('DELETE_CUSTOMER_FAILED');
    expect(delMidRb.rollbackSucceeded).toBe(true);

    // Posisi baris asli pulih persis di antara D001 dan D003
    const d002CustRowAfter = shPel.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'D002') + 1;
    const d002MeterRowAfter = shInput.getDataRange().getValues().findIndex((r: any[]) => String(r[0]) === 'D002') + 1;
    expect(d002CustRowAfter).toBe(d002CustRowBefore);
    expect(d002MeterRowAfter).toBe(d002MeterRowBefore);

    // Format angka kustom pulih
    expect(shPel.getRange(d002CustRowAfter, 4).getNumberFormat()).toBe('#,##0');
    expect(shInput.getRange(d002MeterRowAfter, 7).getNumberFormat()).toBe('Rp #,##0');

    // Status PENGAJUAN_REVISI kembali PENDING (tidak tertinggal REJECTED)
    expect(String(shRev.getRange(revRowD002, 13).getValue())).toBe('PENDING');

    // Foto tidak dihapus saat rollback
    expect(trashedOnRollback).toEqual([]);
  });

  it('21. Fault-Injection Commit b74e5e92 (PHOTO-QUEUE-01 Chunked Outbox & Overflow, PHOTO-QUEUE-02 Karantina, Warning Jujur)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';
    const props = env.ctx.PropertiesService.getScriptProperties();

    env.ctx.writePhotoCleanupChunks_(props, []);
    props.deleteProperty('AIR_PHOTO_CLEANUP_OVERFLOW');
    props.deleteProperty('AIR_PHOTO_CLEANUP_QUARANTINE');

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-01a: Chunking melewati 7000 byte & 50 item tanpa kehilangan fotoRef
    // ------------------------------------------------------------------
    const totalChunkItems = 60;
    for (let i = 0; i < totalChunkItems; i++) {
      const ref = `https://drive.google.com/file/d/PHOTO_CHUNK_ITEM_${String(i).padStart(3, '0')}/view`;
      const ok = env.ctx.enqueueFailedPhotoCleanup_(ref, `P${i}`, 'deleteCustomer', 'Drive timeout simulasi ukuran panjang ' + 'X'.repeat(60));
      expect(ok).toBe(true);
    }
    const photoChunkKeys: string[] = JSON.parse(String(props.getProperty('AIR_PHOTO_CLEANUP_INDEX') || '[]'));
    expect(photoChunkKeys.length).toBeGreaterThanOrEqual(2);
    for (const k of photoChunkKeys) {
      expect(Buffer.byteLength(String(props.getProperty(k) || ''), 'utf8')).toBeLessThanOrEqual(7000);
    }
    expect(env.ctx.readPhotoCleanupQueue_(props).length).toBe(totalChunkItems);

    // Duplikat fotoRef yang sama tidak menambah baris baru
    expect(env.ctx.enqueueFailedPhotoCleanup_('https://drive.google.com/file/d/PHOTO_CHUNK_ITEM_000/view', 'P0', 'deleteCustomer', 'Dup')).toBe(true);
    expect(env.ctx.readPhotoCleanupQueue_(props).length).toBe(totalChunkItems);

    // Copy-on-write: jika setProperty gagal saat enqueue baru, seluruh 60 item lama tetap utuh & overflow menyimpan lastFotoRef
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k.startsWith('AIR_PHOTO_CLEANUP_C_') || k === 'AIR_PHOTO_CLEANUP_INDEX') {
            throw new Error('Quota chunk foto habis');
          }
          return p.setProperty(k, v);
        }
      };
    };
    const failEnqueueRef = 'https://drive.google.com/file/d/PHOTO_STORAGE_FAIL_999/view';
    const failEnqueueOk = env.ctx.enqueueFailedPhotoCleanup_(failEnqueueRef, 'P999', 'deleteCustomer', 'Drive down');
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    expect(failEnqueueOk).toBe(false);
    expect(env.ctx.readPhotoCleanupQueue_(props).length).toBe(totalChunkItems);

    const ovAfterFail = env.ctx.readPhotoCleanupOverflow_(props);
    expect(ovAfterFail).toBeTruthy();
    expect(ovAfterFail.count).toBe(1);
    expect(ovAfterFail.reason).toBe('STORAGE_ERROR');
    expect(ovAfterFail.lastFotoRef).toBe(failEnqueueRef);
    expect(Array.isArray(ovAfterFail.refs)).toBe(true);
    expect(ovAfterFail.refs[0].fotoRef).toBe(failEnqueueRef);

    // Proses seluruh 60 item sampai habis -> AIR_PHOTO_CLEANUP_OVERFLOW TIDAK BOLEH terhapus otomatis!
    const deletedRefs: string[] = [];
    const origHapusFoto = env.ctx.hapusFotoMeterDrive_;
    env.ctx.hapusFotoMeterDrive_ = (ref: string) => {
      deletedRefs.push(String(ref));
      return { ok: true, fileId: String(ref), error: '' };
    };
    const drain1 = env.ctx.processFailedPhotoCleanupQueue_(50);
    expect(drain1.deletedCount).toBe(50);
    expect(drain1.remainingCount).toBe(10);
    const drain2 = env.ctx.processFailedPhotoCleanupQueue_(50);
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(drain2.deletedCount).toBe(10);
    expect(drain2.remainingCount).toBe(0);
    expect(deletedRefs.length).toBe(totalChunkItems);
    expect(props.getProperty('AIR_PHOTO_CLEANUP_INDEX')).toBeNull();
    expect(drain2.overflowCount).toBe(1);
    expect(props.getProperty('AIR_PHOTO_CLEANUP_OVERFLOW')).not.toBeNull();
    expect(env.ctx.readPhotoCleanupOverflow_(props).lastFotoRef).toBe(failEnqueueRef);

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-01b: Caller deleteCustomer & resetMeter jujur saat enqueue gagal
    // ------------------------------------------------------------------
    expect(env.invokePost('addCustomer', { id: 'PQ01', nama: 'Warga Foto Overflow', meterAwal: 10, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('saveMeter', { id: 'PQ01', meterKini: 20, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-PQ01-1' }, petugasToken).success).toBe(true);

    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: false, fileId: 'PQ01', error: 'Drive offline' });
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k.startsWith('AIR_PHOTO_CLEANUP_C_') || k === 'AIR_PHOTO_CLEANUP_INDEX') {
            throw new Error('Quota ScriptProperties penuh');
          }
          return p.setProperty(k, v);
        }
      };
    };
    const rstQueueFail = env.invokePost('resetMeter', {
      id: 'PQ01',
      actionId: 'RST-PQ01-QFAIL',
      periode: activePeriode,
      expectedMeterKini: 20,
      alasan: 'Uji warning jujur reset meter saat antrean foto gagal'
    }, adminToken);
    expect(rstQueueFail.success).toBe(true);
    expect(rstQueueFail.photoQueueError).toBe(true);
    expect(String(rstQueueFail.photoDeleteWarning)).toContain('gagal masuk antrean pembersihan');
    expect(String(rstQueueFail.photoDeleteWarning)).not.toContain('telah masuk antrean');

    expect(env.invokePost('saveMeter', { id: 'PQ01', meterKini: 22, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-PQ01-2' }, petugasToken).success).toBe(true);
    const delQueueFail = env.invokePost('deleteCustomer', {
      id: 'PQ01',
      force: true,
      alasan: 'Uji warning jujur hapus pelanggan saat antrean foto gagal'
    }, adminToken);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(delQueueFail.success).toBe(true);
    expect(delQueueFail.photoQueueError).toBe(true);
    expect(String(delQueueFail.photoDeleteWarning)).toContain('gagal masuk antrean pembersihan');
    expect(String(delQueueFail.photoDeleteWarning)).not.toContain('telah masuk antrean');

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-02: Item invalid tanpa fotoRef & null dikarantina (tidak dibuang diam-diam)
    // ------------------------------------------------------------------
    env.ctx.writePhotoCleanupChunks_(props, []);
    props.deleteProperty('AIR_PHOTO_CLEANUP_QUARANTINE');
    props.setProperty('AIR_PHOTO_CLEANUP_QUEUE', JSON.stringify([
      { fotoRef: 'https://drive.google.com/file/d/VALID_MIX_1/view', customerId: 'MIX1', source: 'resetMeter', attempts: 0 },
      { customerId: 'BAD_NO_REF', source: 'deleteCustomer', error: 'Rusak tanpa fotoRef' },
      null
    ]));
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: true, fileId: 'VALID_MIX_1', error: '' });
    const mixSummary = env.ctx.processFailedPhotoCleanupQueue_(10);
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(mixSummary.processed).toBe(1);
    expect(mixSummary.deletedCount).toBe(1);
    expect(mixSummary.remainingCount).toBe(0);
    expect(mixSummary.quarantinedCount).toBe(2);
    expect(mixSummary.errors.some((e: string) => e.includes('dikarantina'))).toBe(true);

    const quarantined = env.ctx.readPhotoCleanupQuarantine_(props);
    expect(quarantined.length).toBe(2);
    expect(quarantined[0].reason).toBe('MISSING_FOTO_REF');
    expect(quarantined[1].reason).toBe('MISSING_FOTO_REF');
    // Karantina & overflow tetap bertahan walau antrean utama sudah kosong
    expect(props.getProperty('AIR_PHOTO_CLEANUP_QUARANTINE')).not.toBeNull();
    expect(props.getProperty('AIR_PHOTO_CLEANUP_OVERFLOW')).not.toBeNull();

    // Wrapper menu prosesAntreanFotoGagalHapus melaporkan karantina & overflow
    const menuRes = env.ctx.prosesAntreanFotoGagalHapus();
    expect(menuRes.quarantinedCount).toBe(2);
    expect(menuRes.overflowCount).toBeGreaterThanOrEqual(3);
    expect(String(menuRes.message)).toContain('dikarantina: 2');
    expect(String(menuRes.message)).toContain('overflow perlu ditinjau');
  });

  it('22. Fault-Injection Teliti Commit 4c6ff1ed (PHOTO-QUEUE-03..05, Requeue Overflow, Revisi Foto, & Paritas Audit Chunk)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petugasToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const activePeriode = 'Desember 2026';
    const props = env.ctx.PropertiesService.getScriptProperties();
    const shAudit = env.ss.getSheetByName('AUDIT_LOG')!;
    const origHapusFoto = env.ctx.hapusFotoMeterDrive_;
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    const origGetUi = env.ctx.SpreadsheetApp.getUi;

    const clearPhotoState = () => {
      for (const k of props.getKeys()) {
        if (k.startsWith('AIR_PHOTO_CLEANUP_')) props.deleteProperty(k);
      }
    };
    const clearAuditState = () => {
      for (const k of props.getKeys()) {
        if (k.startsWith('AIR_AUDIT_RETRY_')) props.deleteProperty(k);
      }
    };

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-03: Index rusak JSON -> terdeteksi, chunk yatim dipulihkan, enqueue tidak menimpa index rusak
    // ------------------------------------------------------------------
    clearPhotoState();
    const orphanRef = 'https://drive.google.com/file/d/ORPHAN_CHUNK_PHOTO_1/view';
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', '{corrupt-index-json');
    props.setProperty('AIR_PHOTO_CLEANUP_C_ORPHAN_1', JSON.stringify([
      { fotoRef: orphanRef, customerId: 'ORP1', source: 'deleteCustomer', error: 'Timeout', attempts: 0 }
    ]));

    // Enqueue baru saat index rusak TIDAK boleh menimpa index rusak dan mengalihkan ke overflow
    const newWhileCorruptRef = 'https://drive.google.com/file/d/NEW_WHILE_INDEX_BAD/view';
    expect(env.ctx.enqueueFailedPhotoCleanup_(newWhileCorruptRef, 'ORP2', 'resetMeter', 'Drive err')).toBe(false);
    expect(props.getProperty('AIR_PHOTO_CLEANUP_INDEX')).toBe('{corrupt-index-json');
    const ovIdxBad = env.ctx.readPhotoCleanupOverflow_(props);
    expect(ovIdxBad.reason).toBe('INDEX_CORRUPT');
    expect(ovIdxBad.lastFotoRef).toBe(newWhileCorruptRef);

    // Worker memulihkan chunk yatim, mengkarantina index rusak, dan TIDAK melaporkan bersih/sukses penuh
    const deletedOrphan: string[] = [];
    env.ctx.hapusFotoMeterDrive_ = (u: string) => {
      deletedOrphan.push(String(u));
      return { ok: true, fileId: 'ORPHAN_CHUNK_PHOTO_1', error: '' };
    };
    const resIdxBad = env.ctx.prosesAntreanFotoGagalHapus();
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(resIdxBad.success).toBe(false);
    expect(resIdxBad.partialSuccess).toBe(true);
    expect(resIdxBad.deletedCount).toBe(1);
    expect(deletedOrphan).toEqual([orphanRef]);
    expect(resIdxBad.corruptChunkCount).toBe(1);
    expect(resIdxBad.quarantinedCount).toBe(1);
    expect(env.ctx.readPhotoCleanupQuarantine_(props)[0].reason).toBe('CORRUPT_INDEX_JSON');
    expect(props.getProperty('AIR_PHOTO_CLEANUP_INDEX')).toBeNull();

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-04: Key chunk terdaftar di index tetapi hilang -> error terlihat & bukan antrean bersih
    // ------------------------------------------------------------------
    clearPhotoState();
    const realRef = 'https://drive.google.com/file/d/REAL_CHUNK_PHOTO_4/view';
    props.setProperty('AIR_PHOTO_CLEANUP_C_REAL_4', JSON.stringify([
      { fotoRef: realRef, customerId: 'MISS1', source: 'deleteCustomer', error: 'Timeout', attempts: 0 }
    ]));
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', JSON.stringify([
      'AIR_PHOTO_CLEANUP_C_REAL_4',
      'AIR_PHOTO_CLEANUP_C_MISSING_4'
    ]));
    let lastAlertTitle = '';
    let lastAlertBody = '';
    env.ctx.SpreadsheetApp.getUi = () => ({
      ButtonSet: { OK: 'OK' },
      alert: (title: string, body: string) => {
        lastAlertTitle = title;
        lastAlertBody = body;
        return 'OK';
      }
    });
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: true, fileId: 'REAL_CHUNK_PHOTO_4', error: '' });
    env.ctx.dialogProsesAntreanFotoGagalHapus();
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    env.ctx.SpreadsheetApp.getUi = origGetUi;

    expect(lastAlertTitle).not.toContain('Antrean Foto Bersih');
    expect(lastAlertBody).toContain('chunk/index bermasalah: 1');
    const qMissing = env.ctx.readPhotoCleanupQuarantine_(props);
    expect(qMissing.some((item: any) => item.reason === 'MISSING_CHUNK_KEY')).toBe(true);

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-05a: Karantina penuh -> rawPreview & sourceKey ikut tersimpan ke overflow
    // ------------------------------------------------------------------
    clearPhotoState();
    const fillerEntries = Array.from({ length: 22 }, (_, i) => ({
      rawItem: 'X'.repeat(250) + '_' + i,
      reason: 'FILLER',
      quarantinedAt: '2026-12-31 00:00:00'
    }));
    props.setProperty('AIR_PHOTO_CLEANUP_QUARANTINE', JSON.stringify(fillerEntries));
    props.setProperty('AIR_PHOTO_CLEANUP_C_BAD_OVF', '{broken-chunk-payload-abc');
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', JSON.stringify(['AIR_PHOTO_CLEANUP_C_BAD_OVF']));

    const resQuarFull = env.ctx.processFailedPhotoCleanupQueue_(10);
    expect(resQuarFull.corruptChunkCount).toBe(1);
    expect(resQuarFull.unsecuredCorruptCount).toBe(0);
    const ovQuarFull = env.ctx.readPhotoCleanupOverflow_(props);
    expect(ovQuarFull).toBeTruthy();
    expect(ovQuarFull.reason).toBe('QUARANTINE_FULL');
    expect(ovQuarFull.refs.some((r: any) => r.sourceKey === 'AIR_PHOTO_CLEANUP_C_BAD_OVF' && String(r.rawPreview).includes('broken-chunk-payload-abc'))).toBe(true);

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-05b: Karantina & overflow SAMA-SAMA gagal -> chunk rusak TIDAK dihapus & tetap di index
    // ------------------------------------------------------------------
    clearPhotoState();
    const validKeepRef = 'https://drive.google.com/file/d/VALID_WITH_UNSECURED/view';
    props.setProperty('AIR_PHOTO_CLEANUP_C_VALID_5B', JSON.stringify([
      { fotoRef: validKeepRef, customerId: 'KEEP1', source: 'resetMeter', error: 'Err', attempts: 0 }
    ]));
    props.setProperty('AIR_PHOTO_CLEANUP_C_CORRUPT_5B', '{unsecured-corrupt-raw-5b');
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', JSON.stringify([
      'AIR_PHOTO_CLEANUP_C_VALID_5B',
      'AIR_PHOTO_CLEANUP_C_CORRUPT_5B'
    ]));
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k === 'AIR_PHOTO_CLEANUP_QUARANTINE' || k === 'AIR_PHOTO_CLEANUP_OVERFLOW') {
            throw new Error('Quota dead-letter penuh');
          }
          return p.setProperty(k, v);
        }
      };
    };
    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: true, fileId: 'VALID_WITH_UNSECURED', error: '' });
    const resUnsecured = env.ctx.processFailedPhotoCleanupQueue_(10);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;

    expect(resUnsecured.deletedCount).toBe(1);
    expect(resUnsecured.corruptChunkCount).toBe(1);
    expect(resUnsecured.unsecuredCorruptCount).toBe(1);
    // Chunk rusak & entri index-nya TIDAK BOLEH hilang!
    expect(props.getProperty('AIR_PHOTO_CLEANUP_C_CORRUPT_5B')).toBe('{unsecured-corrupt-raw-5b');
    expect(props.getProperty('AIR_PHOTO_CLEANUP_C_VALID_5B')).toBeNull();
    const keptIdx = JSON.parse(String(props.getProperty('AIR_PHOTO_CLEANUP_INDEX') || '[]'));
    expect(keptIdx).toEqual(['AIR_PHOTO_CLEANUP_C_CORRUPT_5B']);

    // ------------------------------------------------------------------
    // PHOTO-QUEUE-05c: Index rusak & karantina/overflow gagal -> STOP tanpa menghapus apa pun
    // ------------------------------------------------------------------
    clearPhotoState();
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', '{corrupt-held-index');
    props.setProperty('AIR_PHOTO_CLEANUP_C_HELD_5C', JSON.stringify([
      { fotoRef: 'https://drive.google.com/file/d/HELD_5C/view', customerId: 'H5C', source: 'deleteCustomer', error: 'Err', attempts: 0 }
    ]));
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k === 'AIR_PHOTO_CLEANUP_QUARANTINE' || k === 'AIR_PHOTO_CLEANUP_OVERFLOW') {
            throw new Error('Dead-letter mati');
          }
          return p.setProperty(k, v);
        }
      };
    };
    const resIndexHeld = env.ctx.processFailedPhotoCleanupQueue_(10);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    expect(resIndexHeld.deletedCount).toBe(0);
    expect(resIndexHeld.unsecuredCorruptCount).toBe(1);
    expect(props.getProperty('AIR_PHOTO_CLEANUP_INDEX')).toBe('{corrupt-held-index');
    expect(props.getProperty('AIR_PHOTO_CLEANUP_C_HELD_5C')).not.toBeNull();

    // ------------------------------------------------------------------
    // Requeue Overflow tanpa duplikasi saat gagal & tanpa menghapus corrupt dead-letter
    // ------------------------------------------------------------------
    clearPhotoState();
    const rqRetryRef = 'https://drive.google.com/file/d/RETRYABLE_OVERFLOW_1/view';
    props.setProperty('AIR_PHOTO_CLEANUP_OVERFLOW', JSON.stringify({
      count: 2,
      truncatedCount: 0,
      reason: 'STORAGE_ERROR',
      lastFotoRef: rqRetryRef,
      refs: [
        { fotoRef: rqRetryRef, customerId: 'RQ1', source: 'deleteCustomer', error: 'Quota', ts: '2026-12-31 01:00:00' },
        { fotoRef: '', sourceKey: 'AIR_PHOTO_CLEANUP_C_DEAD', rawPreview: '{dead', error: 'CORRUPT_CHUNK_JSON', ts: '2026-12-31 01:00:00' }
      ]
    }));
    // Jika index rusak, requeue gagal tanpa menggandakan entry overflow / menaikkan count
    props.setProperty('AIR_PHOTO_CLEANUP_INDEX', '{bad-idx');
    const rqFail = env.ctx.requeuePhotoCleanupOverflow_(10);
    expect(rqFail.requeuedCount).toBe(0);
    expect(rqFail.failedCount).toBe(1);
    expect(rqFail.skippedNonRetryable).toBe(1);
    const ovAfterRqFail = env.ctx.readPhotoCleanupOverflow_(props);
    expect(ovAfterRqFail.count).toBe(2);
    expect(ovAfterRqFail.refs.length).toBe(2);

    // Setelah index pulih, requeue memindahkan item retryable & menyimpan dead-letter corrupt
    props.deleteProperty('AIR_PHOTO_CLEANUP_INDEX');
    const rqOk = env.ctx.requeuePhotoCleanupOverflow_(10);
    expect(rqOk.requeuedCount).toBe(1);
    expect(rqOk.skippedNonRetryable).toBe(1);
    expect(rqOk.remainingOverflowCount).toBe(1);
    expect(env.ctx.readPhotoCleanupQueue_(props).some((it: any) => it.fotoRef === rqRetryRef)).toBe(true);
    expect(env.ctx.readPhotoCleanupOverflow_(props).refs.length).toBe(1);
    expect(env.ctx.readPhotoCleanupOverflow_(props).refs[0].sourceKey).toBe('AIR_PHOTO_CLEANUP_C_DEAD');

    // Dialog menampilkan jumlah overflow, truncatedCount, dan sampel refs
    props.setProperty('AIR_PHOTO_CLEANUP_OVERFLOW', JSON.stringify({
      count: 5,
      truncatedCount: 3,
      reason: 'QUEUE_FULL',
      lastFotoRef: rqRetryRef,
      refs: [
        { fotoRef: 'https://drive.google.com/file/d/SAMPLE_A/view', error: 'Full' },
        { fotoRef: '', sourceKey: 'AIR_PHOTO_CLEANUP_C_DEAD', error: 'CORRUPT_CHUNK_JSON' }
      ]
    }));
    env.ctx.SpreadsheetApp.getUi = () => ({
      ButtonSet: { OK: 'OK' },
      alert: (title: string, body: string) => {
        lastAlertTitle = title;
        lastAlertBody = body;
        return 'OK';
      }
    });
    env.ctx.dialogProsesAntreanFotoGagalHapus();
    env.ctx.SpreadsheetApp.getUi = origGetUi;
    expect(lastAlertTitle).not.toContain('Antrean Foto Bersih');
    expect(lastAlertBody).toContain('terpangkas 3');
    expect(lastAlertBody).toContain('SAMPLE_A');
    expect(lastAlertBody).toContain('AIR_PHOTO_CLEANUP_C_DEAD');

    // ------------------------------------------------------------------
    // revisiMeterPelanggan: cek { ok: false } & enqueue gagal -> photoDeleteWarning & photoQueueError jujur
    // ------------------------------------------------------------------
    clearPhotoState();
    expect(env.invokePost('addCustomer', { id: 'RVF1', nama: 'Warga Revisi Foto', meterAwal: 5, tunggakan: 0 }, adminToken).success).toBe(true);
    expect(env.invokePost('saveMeter', { id: 'RVF1', meterKini: 10, periode: activePeriode, fotoMeter: VALID_PNG_DATA_URL, actionId: 'MTR-RVF1-1' }, petugasToken).success).toBe(true);

    env.ctx.hapusFotoMeterDrive_ = () => ({ ok: false, fileId: 'OLD_RVF1', error: 'Drive timeout revisi' });
    const revPhotoQueued = env.invokePost('reviseMeter', {
      id: 'RVF1',
      meterKiniBaru: 12,
      expectedMeterKini: 10,
      periode: activePeriode,
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'REV-RVF1-1',
      alasan: 'Revisi dengan ganti foto dan hapus foto lama gagal'
    }, adminToken);
    expect(revPhotoQueued.success).toBe(true);
    expect(String(revPhotoQueued.photoDeleteWarning)).toContain('telah masuk antrean pembersihan');
    expect(revPhotoQueued.photoQueueError).toBeUndefined();
    expect(env.ctx.readPhotoCleanupQueue_(props).some((it: any) => it.source === 'reviseMeter' && it.customerId === 'RVF1')).toBe(true);

    // Enqueue juga gagal saat revisi berikutnya -> photoQueueError: true & warning jujur
    env.ctx.PropertiesService.getScriptProperties = () => {
      const p = origGetProps();
      return {
        ...p,
        setProperty: (k: string, v: string) => {
          if (k.startsWith('AIR_PHOTO_CLEANUP_C_') || k === 'AIR_PHOTO_CLEANUP_INDEX') {
            throw new Error('Quota revisi penuh');
          }
          return p.setProperty(k, v);
        }
      };
    };
    const revPhotoQFail = env.invokePost('reviseMeter', {
      id: 'RVF1',
      meterKiniBaru: 14,
      expectedMeterKini: 12,
      periode: activePeriode,
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'REV-RVF1-2',
      alasan: 'Revisi kedua saat antrean foto gagal ditulis'
    }, adminToken);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    env.ctx.hapusFotoMeterDrive_ = origHapusFoto;
    expect(revPhotoQFail.success).toBe(true);
    expect(revPhotoQFail.photoQueueError).toBe(true);
    expect(String(revPhotoQFail.photoDeleteWarning)).toContain('gagal masuk antrean pembersihan');
    expect(String(revPhotoQFail.photoDeleteWarning)).not.toContain('telah masuk antrean');

    // ------------------------------------------------------------------
    // Paritas AUDIT_RETRY: index rusak + orphan recovery + enqueue tidak menimpa index rusak
    // ------------------------------------------------------------------
    clearAuditState();
    props.setProperty('AIR_AUDIT_RETRY_INDEX', '{audit-corrupt-idx');
    props.setProperty('AIR_AUDIT_RETRY_C_ORPHAN_A1', JSON.stringify([{
      ts: '2026-12-31 01:05:00',
      requestId: 'REQ-AUDIT-ORPHAN-1',
      username: 'admin',
      role: 'admin',
      aksi: 'updateSettings',
      entityType: 'SETTINGS',
      entityId: 'ORPHAN-AUD-1',
      sebelum: '',
      sesudah: '',
      alasan: 'Uji recovery orphan chunk audit',
      meta: ''
    }]));
    expect(env.ctx.enqueueFailedAuditLog_({ requestId: 'REQ-AUDIT-BLOCKED', aksi: 'updateCustomer' }, '2026-12-31 01:06:00')).toBe(false);
    expect(props.getProperty('AIR_AUDIT_RETRY_INDEX')).toBe('{audit-corrupt-idx');
    const flushedOrphanCount = env.ctx.flushPendingAuditLogs_(shAudit);
    expect(flushedOrphanCount).toBe(1);
    expect(props.getProperty('AIR_AUDIT_RETRY_INDEX')).toBeNull();
    expect(props.getProperty('AIR_AUDIT_RETRY_C_ORPHAN_A1')).toBeNull();
    const auditOv = JSON.parse(String(props.getProperty('AIR_AUDIT_RETRY_OVERFLOW') || '{}'));
    expect(auditOv.corruptRefs.some((r: any) => r.sourceKey === 'AIR_AUDIT_RETRY_INDEX' && String(r.rawPreview).includes('audit-corrupt-idx'))).toBe(true);
    const allAuditReqIds = shAudit.getDataRange().getValues().slice(1).map((r: any[]) => String(r[1]).replace(/^'/, ''));
    expect(allAuditReqIds).toContain('REQ-AUDIT-ORPHAN-1');
  });

  it('23. Perbaikan Validasi Pembayaran, Nilai Nol Arsip, & Status Kolom J INPUT METER', () => {
    // 1. prosesPembayaran wajib menolak bila sheet PEMBAYARAN hilang (jalur normal & retry [pending-saldo])
    const envPay = createBootstrappedEnv();
    const { token: adminPayToken } = envPay.loginAs('admin', 'AdminPass#123');
    expect(envPay.invokePost('addCustomer', { id: 'P101', nama: 'Warga Uji Bayar', meterAwal: 10, tunggakan: 50000 }, adminPayToken).success).toBe(true);
    const shPelPay = envPay.ss.getSheetByName('DATA PELANGGAN')!;
    const shRiwPay = envPay.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const shInputPay = envPay.ss.getSheetByName('INPUT METER')!;
    const shPembPay = envPay.ss.getSheetByName('PEMBAYARAN')!;
    const riwRowsBefore = shRiwPay.getLastRow();
    envPay.ss.deleteSheet(shPembPay);

    const normalMissingRes = envPay.ctx.prosesPembayaran('P101', 50000, 'Tunai', 'Kasir', 'Uji sheet hilang', 'TRX-MISS-0001', '', false, 'admin');
    expect(normalMissingRes.success).toBe(false);
    expect(normalMissingRes.code).toBe('MISSING_PAYMENT_SHEET');
    expect(normalMissingRes.retryable).toBe(false);
    expect(shRiwPay.getLastRow()).toBe(riwRowsBefore);
    expect(Number(shPelPay.getRange(2, 4).getValue())).toBe(50000);
    expect(String(shInputPay.getRange(2, 10).getValue())).toBe('BELUM LUNAS');

    // Suntik transaksi [pending-saldo] saat PEMBAYARAN tidak ada -> retry wajib ditolak & penanda tetap [pending-saldo]
    shRiwPay.appendRow(['TRX-PEND-MISS1', '2026-12-20 10:00:00', 'P101', 'Warga Uji Bayar', 20000, 30000, 'Tunai', 'Kasir', '2026-12-20 10:00:00', '', 'Uji retry [pending-saldo]', 'admin']);
    const pendingRowNum = shRiwPay.getLastRow();
    const retryMissingRes = envPay.ctx.prosesPembayaran('P101', 20000, 'Tunai', 'Kasir', 'Uji retry', 'TRX-PEND-MISS1', '', false, 'admin');
    expect(retryMissingRes.success).toBe(false);
    expect(retryMissingRes.code).toBe('MISSING_PAYMENT_SHEET');
    expect(retryMissingRes.retryable).toBe(false);
    expect(String(shRiwPay.getRange(pendingRowNum, 11).getValue())).toContain('[pending-saldo]');
    expect(String(shRiwPay.getRange(pendingRowNum, 11).getValue())).not.toContain('[saldo-applied]');
    expect(Number(shPelPay.getRange(2, 4).getValue())).toBe(50000);

    // 2. ambilArchivedReportsApi_ menjaga angka 0 sah dan hanya fallback untuk sel kosong/whitespace/non-numerik
    const envArch = createBootstrappedEnv();
    const { token: adminArchToken } = envArch.loginAs('admin', 'AdminPass#123');
    const shSettingArch = envArch.ss.getSheetByName('SETTING')!;
    const fallbackTarif = Number(shSettingArch.getRange('B1').getValue());
    expect(fallbackTarif).toBeGreaterThan(0);
    const shArchMeter = envArch.ss.insertSheet('ARSIP METER November 2026');
    shArchMeter.appendRow(['ID', 'Nama', 'Lalu', 'Kini', 'Pakai', 'Tarif', 'Biaya', 'Tunggakan', 'Total', 'Status', 'Foto']);
    shArchMeter.appendRow(['Z001', 'Warga Nol Eksplisit', 10, 15, 0, 0, 0, 0, 0, 'LUNAS', '']);
    shArchMeter.appendRow(['Z002', 'Warga Kosong Fallback', 10, 15, '', '   ', null, '', undefined, 'BELUM LUNAS', '']);
    const archRes = envArch.invokePost('getArchivedReports', {}, adminArchToken);
    expect(archRes.success).toBe(true);
    const novReport = archRes.archivedReports.find((r: any) => String(r.periode).includes('November 2026'));
    expect(novReport).toBeTruthy();
    const z001 = novReport.meterRecords.find((m: any) => m.id === 'Z001');
    const z002 = novReport.meterRecords.find((m: any) => m.id === 'Z002');
    expect(z001.pemakaian).toBe(0);
    expect(z001.tarif).toBe(0);
    expect(z001.biayaAir).toBe(0);
    expect(z001.tunggakanLalu).toBe(0);
    expect(z001.totalTagihan).toBe(0);
    expect(z002.pemakaian).toBe(5);
    expect(z002.tarif).toBe(fallbackTarif);
    expect(z002.biayaAir).toBe(5 * fallbackTarif);
    expect(z002.tunggakanLalu).toBe(0);
    expect(z002.totalTagihan).toBe(5 * fallbackTarif);

    // 3. deteksiDivergensiPembayaran memvalidasi status kolom J INPUT METER
    const envDiv = createBootstrappedEnv();
    const shPelDiv = envDiv.ss.getSheetByName('DATA PELANGGAN')!;
    const shInDiv = envDiv.ss.getSheetByName('INPUT METER')!;
    shPelDiv.appendRow(['S001', 'Valid Lunas', 10, 0, 'LUNAS']);
    shInDiv.appendRow(['S001', 'Valid Lunas', 10, 20, 10, 1000, 10000, 0, 10000, 'LUNAS', '']);
    shPelDiv.appendRow(['S002', 'Salah Belum Input', 10, 0, 'LUNAS']);
    shInDiv.appendRow(['S002', 'Salah Belum Input', 10, '', 0, 1000, 0, 0, 0, 'LUNAS', '']);
    shPelDiv.appendRow(['S003', 'Salah Lunas Berutang', 10, 50000, 'BELUM LUNAS']);
    shInDiv.appendRow(['S003', 'Salah Lunas Berutang', 10, 25, 15, 1000, 15000, 35000, 50000, 'LUNAS', '']);
    shPelDiv.appendRow(['S004', 'Salah Belum Input Berutang', 10, 25000, 'BELUM LUNAS']);
    shInDiv.appendRow(['S004', 'Salah Belum Input Berutang', 10, '', 0, 1000, 0, 25000, 25000, 'BELUM INPUT', '']);

    const divRes = envDiv.ctx.deteksiDivergensiPembayaran();
    expect(divRes.ok).toBe(false);
    const statusIssues = divRes.balanceMismatches.filter((x: any) => x.sheet === 'INPUT METER' && x.issue === 'INPUT_METER_STATUS_MISMATCH');
    expect(statusIssues.some((x: any) => x.idPelanggan === 'S001')).toBe(false);
    expect(statusIssues.find((x: any) => x.idPelanggan === 'S002')).toMatchObject({ recorded: 'LUNAS', expected: 'BELUM INPUT' });
    expect(statusIssues.find((x: any) => x.idPelanggan === 'S003')).toMatchObject({ recorded: 'LUNAS', expected: 'BELUM LUNAS' });
    expect(statusIssues.find((x: any) => x.idPelanggan === 'S004')).toMatchObject({ recorded: 'BELUM INPUT', expected: 'BELUM LUNAS' });
  });

  it('24. Tindak Lanjut Audit 7a0191c (F-01 tarif=0 sync, F-02 seqlock getAllData, F-03 revokasi sesi otoritatif, F-04 cap PBKDF2, F-05 proteksi sheet)', () => {
    // F-01: syncAllData mode append-missing mempertahankan tarif eksplisit 0
    const envF1 = createBootstrappedEnv();
    const { token: adminF1 } = envF1.loginAs('admin', 'AdminPass#123');
    const syncZeroRes = envF1.invokePost('syncAllData', {
      mode: 'append-missing',
      settings: { periodeAktif: 'Desember 2026', tarifDefault: 19000 },
      customers: [{ id: 'T001', nama: 'Gratis Tarif Nol', meterAwal: 10, tunggakan: 0, status: 'LUNAS' }],
      meterRecords: [{
        id: 'T001',
        nama: 'Gratis Tarif Nol',
        meterLalu: 10,
        meterKini: 15,
        pemakaian: 5,
        tarif: 0,
        biayaAir: 0,
        tunggakanLalu: 0,
        totalTagihan: 0,
        terbayar: 0,
        sisaTagihan: 0,
        status: 'LUNAS',
        isRecorded: true
      }],
      transactions: []
    }, adminF1);
    expect(syncZeroRes.success).toBe(true);
    const shInF1 = envF1.ss.getSheetByName('INPUT METER')!;
    const f1Row = shInF1.getDataRange().getValues().find((r: any[]) => String(r[0]).trim() === 'T001');
    expect(f1Row).toBeTruthy();
    expect(Number(f1Row[5])).toBe(0); // Kolom F tetap 0, bukan defaultTarif 19000
    expect(Number(f1Row[6])).toBe(0); // Biaya air tetap 0
    expect(Number(f1Row[8])).toBe(0); // Total tagihan tetap 0

    // F-02: Interleaving getAllData di tengah mutasi multi-sheet terdeteksi oleh seqlock dan tidak di-cache
    const envF2 = createBootstrappedEnv();
    const { token: adminF2 } = envF2.loginAs('admin', 'AdminPass#123');
    expect(envF2.invokePost('addCustomer', { id: 'R001', nama: 'Warga Seqlock', meterAwal: 10, tunggakan: 100000 }, adminF2).success).toBe(true);
    const shRiwF2 = envF2.ss.getSheetByName('RIWAYAT PEMBAYARAN')!;
    const cacheF2 = envF2.ctx.CacheService.getScriptCache();
    const origAppendF2 = shRiwF2.appendRow.bind(shRiwF2);
    let midReadRes: any = null;
    let midSeqState: any = null;
    shRiwF2.appendRow = (row: any[]) => {
      const ret = origAppendF2(row);
      if (!midReadRes) {
        midSeqState = envF2.ctx.getDataWriteSeqState_();
        midReadRes = envF2.invokePost('getAllData', {}, adminF2);
      }
      return ret;
    };
    const payF2 = envF2.invokePost('processPayment', {
      noTransaksi: 'TRX-SEQ-0001',
      idPelanggan: 'R001',
      jumlahBayar: 40000,
      metode: 'Tunai'
    }, adminF2);
    shRiwF2.appendRow = origAppendF2;
    expect(payF2.success).toBe(true);
    expect(midSeqState.inProgress).toBe(true);
    expect(midSeqState.seq % 2).toBe(1);
    expect(midReadRes.success).toBe(false);
    expect(midReadRes.status).toBe('error');
    expect(midReadRes.retryable).toBe(true);
    expect(midReadRes.code).toBe('SNAPSHOT_UNSTABLE');
    expect(midReadRes.customers).toBeUndefined();
    expect(midReadRes.meterRecords).toBeUndefined();
    expect(midReadRes.transactions).toBeUndefined();
    expect(midReadRes.settings).toBeUndefined();
    const verAfterF2 = envF2.ctx.getDataVersion_();
    expect(envF2.ctx.getDataWriteSeqState_().inProgress).toBe(false);
    expect(envF2.ctx.getDataWriteSeqState_().seq % 2).toBe(0);
    // Pastikan snapshot campuran saat mutasi tidak disimpan ke cache versi sebelumnya
    const prevCacheKey = envF2.ctx.getAllDataCacheKey_('', false, Math.max(0, verAfterF2 - 1));
    expect(cacheF2.get(prevCacheKey)).toBeNull();
    const postReadF2 = envF2.invokePost('getAllData', {}, adminF2);
    expect(postReadF2.snapshotUnstable).toBeUndefined();
    const r001After = postReadF2.customers.find((c: any) => c.id === 'R001');
    expect(r001After.tunggakan).toBe(60000);

    // F-03a: cache.remove gagal saat logout sementara ScriptProperties.deleteProperty berhasil -> token TETAP langsung ditolak
    const envF3 = createBootstrappedEnv();
    const { token: adminF3 } = envF3.loginAs('admin', 'AdminPass#123');
    const { token: petF3 } = envF3.loginAs('petugas1', 'PetugasPass#123');
    const origGetCacheF3 = envF3.ctx.CacheService.getScriptCache;
    envF3.ctx.CacheService.getScriptCache = () => {
      const base = origGetCacheF3();
      return {
        ...base,
        remove: () => { throw new Error('Simulasi cache.remove gagal'); }
      };
    };
    const logoutCacheErrRes = envF3.invokePost('logout', {}, petF3);
    expect(logoutCacheErrRes.success).toBe(true);
    expect(logoutCacheErrRes.cacheWarning).toBe(true);
    expect(logoutCacheErrRes.revocationErrors).toContain('cache-remove');
    // Permintaan berikutnya memakai token yang sama wajib ditolak walau entri cache lama masih hidup
    const afterLogoutRes = envF3.invokePost('getAllData', {}, petF3);
    expect(afterLogoutRes.success).toBe(false);
    expect(afterLogoutRes.authRequired).toBe(true);
    envF3.ctx.CacheService.getScriptCache = origGetCacheF3;

    // F-03b: ScriptProperties.deleteProperty gagal saat logout -> jujur gagal (LOGOUT_REVOCATION_FAILED)
    const { token: petF3b } = envF3.loginAs('petugas1', 'PetugasPass#123');
    const origGetPropsF3 = envF3.ctx.PropertiesService.getScriptProperties;
    envF3.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetPropsF3();
      return {
        ...base,
        deleteProperty: () => { throw new Error('Simulasi deleteProperty gagal'); }
      };
    };
    const logoutPropErrRes = envF3.invokePost('logout', {}, petF3b);
    envF3.ctx.PropertiesService.getScriptProperties = origGetPropsF3;
    expect(logoutPropErrRes.success).toBe(false);
    expect(logoutPropErrRes.code).toBe('LOGOUT_REVOCATION_FAILED');
    expect(logoutPropErrRes.retryable).toBe(true);

    // F-03c: authVersion gagal naik bersamaan dengan kegagalan pembersihan pada forceLogoutUser & updateUser
    envF3.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetPropsF3();
      return {
        ...base,
        setProperty: () => { throw new Error('Simulasi setProperty authVersion gagal'); }
      };
    };
    envF3.ctx.CacheService.getScriptCache = () => {
      const base = origGetCacheF3();
      return {
        ...base,
        remove: () => { throw new Error('Simulasi cache.remove gagal'); }
      };
    };
    const forceFailRes = envF3.invokePost('forceLogoutUser', { username: 'petugas1' }, adminF3);
    expect(forceFailRes.success).toBe(false);
    expect(forceFailRes.code).toBe('SESSION_REVOCATION_FAILED');
    expect(forceFailRes.retryable).toBe(true);
    const updateWarnRes = envF3.invokePost('updateUser', { username: 'petugas1', role: 'pencatat' }, adminF3);
    envF3.ctx.PropertiesService.getScriptProperties = origGetPropsF3;
    envF3.ctx.CacheService.getScriptCache = origGetCacheF3;
    expect(updateWarnRes.success).toBe(true);
    expect(updateWarnRes.sessionRevocationFailed).toBe(true);
    expect(updateWarnRes.sessionRevocationWarning).toBeTruthy();

    // F-04: Parser PBKDF2 menerima iterasi di atas 50.000 hingga 600.000 dan menolak > 600.000
    expect(envF1.ctx.PASSWORD_HASH_MAX_ACCEPTED_ITERATIONS).toBe(600000);
    const fakeOverLimit = 'pbkdf2_rfc2898_sha256$600001$0123456789abcdef0123456789abcdef$' + 'a'.repeat(64);
    expect(envF1.ctx.verifyPasswordGas('Password#123', fakeOverLimit)).toBe(false);
    const saltF4 = '0123456789abcdef0123456789abcdef';
    const hash50001 = envF1.ctx.hashPasswordSaltedGas_('BenchPass#123', saltF4, 50001);
    expect(envF1.ctx.verifyPasswordGas('BenchPass#123', hash50001)).toBe(true);
    expect(envF1.ctx.verifyPasswordGas('SalahPass#123', hash50001)).toBe(false);

    // F-05: applyRestrictedSheetProtection_ memanggil restriksi editor bila tersedia (fallback ke warningOnly bila tidak)
    let restrictedCalled = false;
    let domainEditCleared = false;
    let fakeEditors: any[] = [{ email: 'other@example.com' }];
    let fakeDomainEdit = true;
    const fakeProtList: any[] = [];
    const fakeProt = {
      addEditor: () => { restrictedCalled = true; },
      removeEditors: (arr: any[]) => { fakeEditors = fakeEditors.filter(e => !arr.includes(e)); },
      getEditors: () => fakeEditors.slice(),
      canDomainEdit: () => fakeDomainEdit,
      setDomainEdit: (v: boolean) => { fakeDomainEdit = v; if (!v) domainEditCleared = true; },
      setWarningOnly: () => {}
    };
    const fakeSheetProt = {
      getProtections: () => fakeProtList.slice(),
      protect: () => { fakeProtList.push(fakeProt); return fakeProt; }
    };
    const origSession = envF1.ctx.Session;
    envF1.ctx.Session = { getEffectiveUser: () => ({ email: 'owner@example.com' }) };
    expect(envF1.ctx.applyRestrictedSheetProtection_(fakeSheetProt)).toBe(true);
    envF1.ctx.Session = origSession;
    expect(restrictedCalled).toBe(true);
    expect(domainEditCleared).toBe(true);
  });

  it('25. Tindak Lanjut Audit 6424329 (F-02 seqlock fail-closed & stale >6m, F-05 migrasi proteksi warningOnly)', () => {
    // F-02a: beginDataMutation_ gagal menulis ScriptProperties -> doPost membatalkan mutasi (SNAPSHOT_LOCK_UNAVAILABLE) & rollback TS bila SEQ gagal
    const envF2 = createBootstrappedEnv();
    const { token: adminF2 } = envF2.loginAs('admin', 'AdminPass#123');
    const origGetPropsF2 = envF2.ctx.PropertiesService.getScriptProperties;
    let failSeqOnly = true;
    envF2.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetPropsF2();
      return {
        ...base,
        setProperty: (key: string, val: string) => {
          if (failSeqOnly && key === 'AIR_DATA_WRITE_SEQ') {
            throw new Error('Simulasi gagal menulis AIR_DATA_WRITE_SEQ');
          }
          return base.setProperty(key, val);
        }
      };
    };
    const abortRes = envF2.invokePost('addCustomer', {
      id: 'FAIL01',
      nama: 'Tidak Boleh Masuk',
      meterAwal: 10,
      tunggakan: 0
    }, adminF2);
    envF2.ctx.PropertiesService.getScriptProperties = origGetPropsF2;
    expect(abortRes.success).toBe(false);
    expect(abortRes.code).toBe('SNAPSHOT_LOCK_UNAVAILABLE');
    expect(abortRes.retryable).toBe(true);
    const propsCheck = origGetPropsF2();
    expect(propsCheck.getProperty('AIR_DATA_WRITE_TS')).toBeNull();
    const custRowsAfterAbort = envF2.ss.getSheetByName('DATA PELANGGAN')!.getDataRange().getValues();
    expect(custRowsAfterAbort.some((r: any[]) => String(r[0]).trim() === 'FAIL01')).toBe(false);

    // F-02b: getDataWriteSeqState_ gagal membaca ScriptProperties -> fail-closed (inProgress: true, error: true) & getAllData tidak memakai/menulis cache
    const cacheF2 = envF2.ctx.CacheService.getScriptCache();
    expect(envF2.invokePost('getAllData', {}, adminF2).snapshotUnstable).toBeUndefined();
    const verF2 = envF2.ctx.getDataVersion_();
    const stableCacheKey = envF2.ctx.getAllDataCacheKey_('', false, verF2);
    expect(cacheF2.get(stableCacheKey)).toBeTruthy();
    envF2.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetPropsF2();
      return {
        ...base,
        getProperty: (key: string) => {
          if (key === 'AIR_DATA_WRITE_SEQ') {
            throw new Error('Simulasi gagal membaca AIR_DATA_WRITE_SEQ');
          }
          return base.getProperty(key);
        }
      };
    };
    const errSeqState = envF2.ctx.getDataWriteSeqState_();
    expect(errSeqState.error).toBe(true);
    expect(errSeqState.inProgress).toBe(true);
    expect(errSeqState.seq).toBe(-1);
    expect(envF2.ctx.beginDataMutation_()).toBe(-1);
    const readOnSeqErr = envF2.invokePost('getAllData', {}, adminF2);
    envF2.ctx.PropertiesService.getScriptProperties = origGetPropsF2;
    expect(readOnSeqErr.success).toBe(false);
    expect(readOnSeqErr.status).toBe('error');
    expect(readOnSeqErr.retryable).toBe(true);
    expect(readOnSeqErr.code).toBe('SNAPSHOT_UNSTABLE');
    expect(readOnSeqErr.customers).toBeUndefined();
    expect(readOnSeqErr.meterRecords).toBeUndefined();
    expect(readOnSeqErr.transactions).toBeUndefined();
    expect(readOnSeqErr.settings).toBeUndefined();

    // F-02c: Mutasi aktif 120 detik (>60s lama) TETAP inProgress; mutasi >390 detik dianggap stale dan pulih di beginDataMutation_ berikutnya
    expect(envF2.ctx.DATA_WRITE_STALE_MS).toBeGreaterThanOrEqual(360000);
    const pStale = origGetPropsF2();
    pStale.setProperty('AIR_DATA_WRITE_SEQ', '7');
    pStale.setProperty('AIR_DATA_WRITE_TS', String(Date.now() - 120000));
    const state120s = envF2.ctx.getDataWriteSeqState_();
    expect(state120s.inProgress).toBe(true);
    expect(state120s.stale).toBe(false);
    pStale.setProperty('AIR_DATA_WRITE_TS', String(Date.now() - 400000));
    const state400s = envF2.ctx.getDataWriteSeqState_();
    expect(state400s.stale).toBe(true);
    expect(state400s.inProgress).toBe(false);
    const recoveredOdd = envF2.ctx.beginDataMutation_();
    expect(recoveredOdd).toBe(9);
    expect(envF2.ctx.endDataMutation_(recoveredOdd)).toBe(10);

    // F-02d: Deferred photo attach membatalkan penulisan link bila seqlock kedua gagal dan menghapus foto Drive yatim
    expect(envF2.invokePost('addCustomer', {
      id: 'PHT01',
      nama: 'Pelanggan Foto Guard',
      meterAwal: 10,
      tunggakan: 0
    }, adminF2).success).toBe(true);
    let seqWriteCount = 0;
    let deletedOrphanUrl = '';
    const origDeleteDrive = envF2.ctx.hapusFotoMeterDrive_;
    const origUploadDrive = envF2.ctx.simpanFotoMeterKeDrive;
    envF2.ctx.simpanFotoMeterKeDrive = () => 'https://drive.google.com/file/d/FAKE_ORPHAN_ID/view';
    envF2.ctx.hapusFotoMeterDrive_ = (u: string) => { deletedOrphanUrl = u; return true; };
    envF2.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetPropsF2();
      return {
        ...base,
        setProperty: (key: string, val: string) => {
          if (key === 'AIR_DATA_WRITE_SEQ' && (parseInt(val, 10) % 2 === 1)) {
            seqWriteCount++;
            if (seqWriteCount === 2) {
              throw new Error('Simulasi seqlock gagal pada deferred attach');
            }
          }
          return base.setProperty(key, val);
        }
      };
    };
    const saveMeterGuardRes = envF2.invokePost('saveMeter', {
      id: 'PHT01',
      meterKini: 15,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-SEQ-GUARD-01'
    }, adminF2);
    envF2.ctx.PropertiesService.getScriptProperties = origGetPropsF2;
    envF2.ctx.hapusFotoMeterDrive_ = origDeleteDrive;
    envF2.ctx.simpanFotoMeterKeDrive = origUploadDrive;
    expect(saveMeterGuardRes.success).toBe(true);
    expect(saveMeterGuardRes.fotoUrl || '').toBe('');
    expect(saveMeterGuardRes.photoWarning).toContain('kunci konsistensi');
    expect(deletedOrphanUrl).toBe('https://drive.google.com/file/d/FAKE_ORPHAN_ID/view');
    const phtRow = envF2.ss.getSheetByName('INPUT METER')!.getDataRange().getValues().find((r: any[]) => String(r[0]).trim() === 'PHT01');
    expect(String(phtRow?.[10] || '').trim()).toBe('');

    // F-05a: Upgrade proteksi warningOnly yang sudah ada menjadi restricted (mempertahankan owner, menghapus editor lain, mematikan domainEdit)
    const ownerUser = { getEmail: () => 'Owner@Example.com' };
    const otherUser = { getEmail: () => 'staff@example.com' };
    let warningOnlyFlag = true;
    let domainEditFlag = true;
    let removedEditorsList: any[] = [];
    let addedEditorsList: any[] = [];
    let warnEditorsList: any[] = [ownerUser, otherUser];
    const existingWarnProt = {
      isWarningOnly: () => warningOnlyFlag,
      setWarningOnly: (v: boolean) => { warningOnlyFlag = v; },
      addEditor: (u: any) => { addedEditorsList.push(u); },
      getEditors: () => warnEditorsList.slice(),
      removeEditors: (arr: any[]) => {
        removedEditorsList = arr;
        warnEditorsList = warnEditorsList.filter(e => !arr.includes(e));
      },
      canDomainEdit: () => domainEditFlag,
      setDomainEdit: (v: boolean) => { domainEditFlag = v; }
    };
    let protectCalledOnExisting = false;
    const sheetWithExistingWarn = {
      getProtections: () => [existingWarnProt],
      protect: () => { protectCalledOnExisting = true; return existingWarnProt; }
    };
    const origSession = envF2.ctx.Session;
    envF2.ctx.Session = { getEffectiveUser: () => ownerUser };
    expect(envF2.ctx.applyRestrictedSheetProtection_(sheetWithExistingWarn)).toBe(true);
    expect(protectCalledOnExisting).toBe(false);
    expect(warningOnlyFlag).toBe(false);
    expect(domainEditFlag).toBe(false);
    expect(addedEditorsList.length).toBe(1);
    expect(removedEditorsList).toEqual([otherUser]);

    // F-05b: Bila restriksi editor gagal pada proteksi warningOnly yang sudah ada -> warningOnly dipulihkan dan mengembalikan false
    let warnRestored = true;
    const failingExistingProt = {
      isWarningOnly: () => warnRestored,
      setWarningOnly: (v: boolean) => { warnRestored = v; },
      addEditor: () => { throw new Error('Akses pemilik ditolak'); },
      getEditors: () => [otherUser],
      removeEditors: () => {},
      canDomainEdit: () => false,
      setDomainEdit: () => {}
    };
    expect(envF2.ctx.applyRestrictedSheetProtection_({
      getProtections: () => [failingExistingProt],
      protect: () => failingExistingProt
    })).toBe(false);
    expect(warnRestored).toBe(true);

    // F-05c: Sheet baru tanpa Session.getEffectiveUser -> fallback ke warningOnly dan jujur mengembalikan false
    let newWarnFlag = false;
    const newFallbackProt = {
      isWarningOnly: () => newWarnFlag,
      setWarningOnly: (v: boolean) => { newWarnFlag = v; }
    };
    envF2.ctx.Session = undefined;
    expect(envF2.ctx.applyRestrictedSheetProtection_({
      getProtections: () => [],
      protect: () => newFallbackProt
    })).toBe(false);
    expect(newWarnFlag).toBe(true);
    envF2.ctx.Session = origSession;
  });

  it('26. Tindak Lanjut Audit fe52774 (F-02-R1 rollback TS ganjil/stale, F-02-R2 urutan monoton saveMeter+foto, F-05 email kosong & owner)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;

    // F-02-R1: Sequence lama ganjil/stale (7, oldTs) + gagal menulis SEQ baru (9) -> TS lama dipulihkan (tidak dihapus!)
    const propsR1 = origGetProps();
    const oldTs = Date.now() - 400000;
    propsR1.setProperty('AIR_DATA_WRITE_SEQ', '7');
    propsR1.setProperty('AIR_DATA_WRITE_TS', String(oldTs));
    env.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetProps();
      return {
        ...base,
        setProperty: (key: string, val: string) => {
          if (key === 'AIR_DATA_WRITE_SEQ') {
            throw new Error('Simulasi gagal menulis AIR_DATA_WRITE_SEQ saat pemulihan stale');
          }
          return base.setProperty(key, val);
        }
      };
    };
    const r1Abort = env.invokePost('addCustomer', {
      id: 'R1FAIL',
      nama: 'Gagal Recover Stale',
      meterAwal: 10,
      tunggakan: 0
    }, adminToken);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    expect(r1Abort.success).toBe(false);
    expect(r1Abort.code).toBe('SNAPSHOT_LOCK_UNAVAILABLE');
    expect(origGetProps().getProperty('AIR_DATA_WRITE_SEQ')).toBe('7');
    expect(origGetProps().getProperty('AIR_DATA_WRITE_TS')).toBe(String(oldTs));
    const afterR1State = env.ctx.getDataWriteSeqState_();
    expect(afterR1State.seq).toBe(7);
    expect(afterR1State.stale).toBe(true);
    expect(afterR1State.inProgress).toBe(false);
    // Setelah ScriptProperties pulih, mutasi berikutnya berhasil pulih ke seq 9 -> 10
    expect(env.invokePost('addCustomer', {
      id: 'R1OK01',
      nama: 'Pulih Dari Stale',
      meterAwal: 10,
      tunggakan: 0
    }, adminToken).success).toBe(true);
    expect(env.ctx.getDataWriteSeqState_().seq).toBe(10);
    expect(env.ctx.getDataWriteSeqState_().inProgress).toBe(false);

    // F-02-R2: Jalur sukses saveMeter dengan foto mencatat transisi sequence monoton (tidak turun kembali dari 4 ke 2)
    origGetProps().deleteProperty('AIR_DATA_WRITE_SEQ');
    origGetProps().deleteProperty('AIR_DATA_WRITE_TS');
    expect(env.invokePost('addCustomer', {
      id: 'R2PHT1',
      nama: 'Foto Monoton',
      meterAwal: 10,
      tunggakan: 0
    }, adminToken).success).toBe(true);
    // Setelah addCustomer di atas, sequence berada di 2 (genap)
    expect(env.ctx.getDataWriteSeqState_().seq).toBe(2);
    const seqWrites: number[] = [];
    const origUpload = env.ctx.simpanFotoMeterKeDrive;
    env.ctx.simpanFotoMeterKeDrive = () => 'https://drive.google.com/file/d/VALID_MONO_PHOTO/view';
    env.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetProps();
      return {
        ...base,
        setProperty: (key: string, val: string) => {
          if (key === 'AIR_DATA_WRITE_SEQ') {
            seqWrites.push(parseInt(val, 10));
          }
          return base.setProperty(key, val);
        }
      };
    };
    const monoRes = env.invokePost('saveMeter', {
      id: 'R2PHT1',
      meterKini: 18,
      periode: 'Desember 2026',
      fotoMeter: VALID_PNG_DATA_URL,
      actionId: 'MTR-MONO-001'
    }, adminToken);
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    env.ctx.simpanFotoMeterKeDrive = origUpload;
    expect(monoRes.success).toBe(true);
    expect(monoRes.fotoUrl).toBe('https://drive.google.com/file/d/VALID_MONO_PHOTO/view');
    expect(seqWrites).toEqual([3, 4, 5, 6]);
    expect(env.ctx.getDataWriteSeqState_().seq).toBe(6);
    expect(env.ctx.getDataWriteSeqState_().inProgress).toBe(false);
    expect(origGetProps().getProperty('AIR_DATA_WRITE_TS')).toBeNull();
    const r2Row = env.ss.getSheetByName('INPUT METER')!.getDataRange().getValues().find((r: any[]) => String(r[0]).trim() === 'R2PHT1');
    expect(String(r2Row?.[10] || '').trim()).toBe('https://drive.google.com/file/d/VALID_MONO_PHOTO/view');

    // F-05a (email effective user kosong): tidak memanggil removeEditors secara membabi buta, warningOnly dipulihkan, return false
    const origSession = env.ctx.Session;
    let warnEmpty = true;
    let removeCalledWhenEmpty = false;
    const emptyEmailProt = {
      isWarningOnly: () => warnEmpty,
      setWarningOnly: (v: boolean) => { warnEmpty = v; },
      addEditor: () => {},
      getEditors: () => [{ getEmail: () => 'staff@example.com' }],
      removeEditors: () => { removeCalledWhenEmpty = true; },
      canDomainEdit: () => false,
      setDomainEdit: () => {}
    };
    env.ctx.Session = { getEffectiveUser: () => ({ getEmail: () => '' }) };
    expect(env.ctx.applyRestrictedSheetProtection_({
      getProtections: () => [emptyEmailProt],
      protect: () => emptyEmailProt
    })).toBe(false);
    expect(removeCalledWhenEmpty).toBe(false);
    expect(warnEmpty).toBe(true);

    // F-05b (owner spreadsheet berbeda dari effective user): owner dan effective user sama-sama dikecualikan dari removeEditors
    const adminMe = { getEmail: () => 'admin@example.com' };
    const ssOwner = { getEmail: () => 'Owner@Example.com' };
    const extraEditor = { getEmail: () => 'petugas@example.com' };
    let warnOwnerTest = true;
    let removedOwnerTest: any[] = [];
    let domainOwnerTest = true;
    let ownerEditorsList: any[] = [adminMe, ssOwner, extraEditor];
    const ownerProt = {
      isWarningOnly: () => warnOwnerTest,
      setWarningOnly: (v: boolean) => { warnOwnerTest = v; },
      addEditor: () => {},
      getEditors: () => ownerEditorsList.slice(),
      removeEditors: (arr: any[]) => {
        removedOwnerTest = arr;
        ownerEditorsList = ownerEditorsList.filter(e => !arr.includes(e));
      },
      canDomainEdit: () => domainOwnerTest,
      setDomainEdit: (v: boolean) => { domainOwnerTest = v; }
    };
    env.ctx.Session = { getEffectiveUser: () => adminMe };
    expect(env.ctx.applyRestrictedSheetProtection_({
      getParent: () => ({ getOwner: () => ssOwner }),
      getProtections: () => [ownerProt],
      protect: () => ownerProt
    })).toBe(true);
    env.ctx.Session = origSession;
    expect(warnOwnerTest).toBe(false);
    expect(domainOwnerTest).toBe(false);
    expect(removedOwnerTest).toEqual([extraEditor]);
  });

  it('27. Tindak Lanjut Audit f652341 (P1-A authVersion fail-closed, P1-B SNAPSHOT_UNSTABLE, P2 laporan upgrade restricted per sheet)', () => {
    const env = createBootstrappedEnv();
    const { token: stalePetToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    const petVerKey = env.ctx.getUserAuthVersionKey_('petugas1');

    // Naikkan versi aktual petugas1 menjadi 1 (token lama masih memegang authVersion 0)
    expect(env.ctx.bumpUserAuthVersion_('petugas1')).toBe(1);

    // Simulasikan pembacaan key AIR_AUTH_VER_* melempar error
    let setCallsDuringErr: Array<{ key: string; val: string }> = [];
    env.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetProps();
      return {
        ...base,
        getProperty: (key: string) => {
          if (key === petVerKey) {
            throw new Error('Simulasi ScriptProperties authVersion gagal dibaca');
          }
          return base.getProperty(key);
        },
        setProperty: (key: string, val: string) => {
          setCallsDuringErr.push({ key, val });
          return base.setProperty(key, val);
        }
      };
    };

    // 1. Request terautentikasi gagal fail-closed (retryable, tanpa data, tidak menghapus token)
    const authErrRes = env.invokePost('getAllData', {}, stalePetToken);
    expect(authErrRes.success).toBe(false);
    expect(authErrRes.retryable).toBe(true);
    expect(authErrRes.code).toBe('AUTH_VERSION_UNAVAILABLE');
    expect(authErrRes.customers).toBeUndefined();
    expect(authErrRes.meterRecords).toBeUndefined();
    expect(authErrRes.transactions).toBeUndefined();

    // 2. Login saat authVersion tidak tersedia -> retryable & tidak membuat token
    const loginErrRes = env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' });
    expect(loginErrRes.success).toBe(false);
    expect(loginErrRes.retryable).toBe(true);
    expect(loginErrRes.code).toBe('AUTH_VERSION_UNAVAILABLE');
    expect(loginErrRes.token).toBeUndefined();

    // 3. createSessionToken langsung -> null
    expect(env.ctx.createSessionToken({ id: 'U002', username: 'petugas1', role: 'petugas', namaLengkap: 'Petugas' }, true)).toBeNull();

    // 4. bumpUserAuthVersion_ saat baca lama gagal -> -1 dan TIDAK menulis versi hasil fallback 0+1=1
    setCallsDuringErr = [];
    expect(env.ctx.bumpUserAuthVersion_('petugas1')).toBe(-1);
    expect(setCallsDuringErr.some(c => c.key === petVerKey)).toBe(false);

    // 5. Pulihkan ScriptProperties -> token lama wajib ditolak authRequired karena versi aktual 1 != 0
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    const afterRestoreRes = env.invokePost('getAllData', {}, stalePetToken);
    expect(afterRestoreRes.success).toBe(false);
    expect(afterRestoreRes.authRequired).toBe(true);
    expect(origGetProps().getProperty(petVerKey)).toBe('1');

    // 6. Nilai authVersion korup (non-numerik) wajib dianggap AUTH_VERSION_UNAVAILABLE, bukan 0
    origGetProps().setProperty(petVerKey, 'rusak');
    expect(() => env.ctx.getUserAuthVersion_('petugas1')).toThrow('AUTH_VERSION_UNAVAILABLE');
    expect(env.ctx.bumpUserAuthVersion_('petugas1')).toBe(-1);
    origGetProps().setProperty(petVerKey, '1');

    // 7. P2: upgradeCoreSheetsToRestrictedProtection melaporkan status akurat per sheet (tidak mengklaim warning-only sebagai restricted)
    const origSession = env.ctx.Session;
    const makeSheetStub = (mode: 'restricted' | 'warning-only' | 'failed') => {
      if (mode === 'failed') {
        return {
          getProtections: () => { throw new Error('Akses sheet ditolak'); },
          protect: () => { throw new Error('Protect gagal'); }
        };
      }
      let warnOnly = mode === 'warning-only';
      const prot = {
        isWarningOnly: () => warnOnly,
        setWarningOnly: (v: boolean) => { warnOnly = v; },
        addEditor: () => {
          if (mode === 'warning-only') throw new Error('Restriksi gagal');
        },
        getEditors: () => [],
        removeEditors: () => {},
        canDomainEdit: () => false,
        setDomainEdit: () => {}
      };
      const protList: any[] = mode === 'warning-only' ? [prot] : [];
      return {
        getProtections: () => protList.slice(),
        protect: () => { protList.push(prot); return prot; }
      };
    };
    const fakeSsMap: Record<string, any> = {
      SETTING: makeSheetStub('restricted'),
      'DATA PELANGGAN': makeSheetStub('warning-only'),
      'INPUT METER': makeSheetStub('failed')
    };
    env.ctx.Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) };
    const upgRes = env.ctx.upgradeCoreSheetsToRestrictedProtection({
      getSheetByName: (name: string) => fakeSsMap[name] || null
    });
    env.ctx.Session = origSession;
    expect(upgRes.success).toBe(false);
    expect(upgRes.restrictedCount).toBe(1);
    expect(upgRes.warningOnlyCount).toBe(1);
    expect(upgRes.failedCount).toBe(1);
    expect(upgRes.missingCount).toBe(7);
    expect(upgRes.sheets.find((s: any) => s.sheet === 'SETTING')?.status).toBe('restricted');
    expect(upgRes.sheets.find((s: any) => s.sheet === 'DATA PELANGGAN')?.status).toBe('warning-only');
    expect(upgRes.sheets.find((s: any) => s.sheet === 'INPUT METER')?.status).toBe('failed');
  });

  it('28. Tindak Lanjut Review 1d277227 (P1-A authVersion kosong/whitespace/unsafe-int & lock-reread, P2 upgrade log/try-catch, P2 CacheService rate-limit fail-closed)', () => {
    const env = createBootstrappedEnv();
    const { token: petToken } = env.loginAs('petugas1', 'PetugasPass#123');
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    const origGetCache = env.ctx.CacheService.getScriptCache;
    const props = origGetProps();
    const petVerKey = env.ctx.getUserAuthVersionKey_('petugas1');

    // P1-A1: Properti belum ada (null) -> 0 sah
    props.deleteProperty(petVerKey);
    expect(props.getProperty(petVerKey)).toBeNull();
    expect(env.ctx.getUserAuthVersion_('petugas1')).toBe(0);

    // P1-A2: Properti ada bernilai "" (string kosong) -> AUTH_VERSION_UNAVAILABLE (bukan 0!)
    props.setProperty(petVerKey, '');
    expect(() => env.ctx.getUserAuthVersion_('petugas1')).toThrow('AUTH_VERSION_UNAVAILABLE');
    expect(env.ctx.bumpUserAuthVersion_('petugas1')).toBe(-1);
    const emptyVerReq = env.invokePost('getAllData', {}, petToken);
    expect(emptyVerReq.success).toBe(false);
    expect(emptyVerReq.retryable).toBe(true);
    expect(emptyVerReq.code).toBe('AUTH_VERSION_UNAVAILABLE');
    expect(emptyVerReq.customers).toBeUndefined();

    // P1-A3: Whitespace & integer di luar safe integer (> 9007199254740991) -> AUTH_VERSION_UNAVAILABLE
    props.setProperty(petVerKey, '   ');
    expect(() => env.ctx.getUserAuthVersion_('petugas1')).toThrow('AUTH_VERSION_UNAVAILABLE');
    props.setProperty(petVerKey, '9007199254740992');
    expect(() => env.ctx.getUserAuthVersion_('petugas1')).toThrow('AUTH_VERSION_UNAVAILABLE');
    props.deleteProperty(petVerKey);

    // P1-A4: createSessionToken() pembacaan awal berhasil (0), tetapi pembacaan kedua di dalam lock gagal -> return null
    let verReadCount = 0;
    env.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetProps();
      return {
        ...base,
        getProperty: (key: string) => {
          if (key === petVerKey) {
            verReadCount++;
            if (verReadCount === 2) {
              throw new Error('Simulasi gagal baca authVersion di dalam lock');
            }
            return '0';
          }
          return base.getProperty(key);
        }
      };
    };
    const tokLockFail = env.ctx.createSessionToken(
      { id: 'U002', username: 'petugas1', role: 'petugas', namaLengkap: 'Petugas' },
      false,
      0
    );
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    expect(verReadCount).toBe(2);
    expect(tokLockFail).toBeNull();

    // P2-Sheet: ss.getSheetByName('PEMBAYARAN') melempar error -> tetap lanjut ke seluruh 10 sheet dan mencetak ringkasan Logger.log
    const origLogger = env.ctx.Logger;
    const origSession = env.ctx.Session;
    const loggedLines: string[] = [];
    env.ctx.Logger = { log: (msg: string) => { loggedLines.push(String(msg)); } };
    env.ctx.Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) };
    const makeOkSheet = () => {
      let w = false;
      const prot = {
        isWarningOnly: () => w,
        setWarningOnly: (v: boolean) => { w = v; },
        addEditor: () => {},
        getEditors: () => [],
        removeEditors: () => {},
        canDomainEdit: () => false,
        setDomainEdit: () => {}
      };
      const protList: any[] = [];
      return { getProtections: () => protList.slice(), protect: () => { protList.push(prot); return prot; } };
    };
    const upgErrRes = env.ctx.upgradeCoreSheetsToRestrictedProtection({
      getSheetByName: (name: string) => {
        if (name === 'PEMBAYARAN') throw new Error('Sheet service timeout');
        return makeOkSheet();
      }
    });
    env.ctx.Logger = origLogger;
    env.ctx.Session = origSession;
    expect(upgErrRes.success).toBe(false);
    expect(upgErrRes.restrictedCount).toBe(9);
    expect(upgErrRes.failedCount).toBe(1);
    expect(upgErrRes.sheets.length).toBe(10);
    const pembStatus = upgErrRes.sheets.find((s: any) => s.sheet === 'PEMBAYARAN');
    expect(pembStatus?.status).toBe('failed');
    expect(pembStatus?.error).toContain('Sheet service timeout');
    expect(loggedLines.length).toBe(1);
    expect(loggedLines[0]).toContain('PEMBAYARAN');

    // P2-RateLimit-1: CacheService.get() melempar error saat cek rate-limit global -> login fail-closed (RATE_LIMIT_UNAVAILABLE)
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (key === 'AIR_LOGIN_GLOBAL_RATE') throw new Error('Cache global mati');
          return base.get(key);
        }
      };
    };
    const globalErrLogin = env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' });
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(globalErrLogin.success).toBe(false);
    expect(globalErrLogin.retryable).toBe(true);
    expect(globalErrLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // P2-RateLimit-2: CacheService.get() melempar error saat cek rate-limit per-user -> login fail-closed (RATE_LIMIT_UNAVAILABLE)
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (String(key).indexOf('AIR_LOGIN_FAIL_') === 0) throw new Error('Cache user mati');
          return base.get(key);
        }
      };
    };
    const userErrLogin = env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' });
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(userErrLogin.success).toBe(false);
    expect(userErrLogin.retryable).toBe(true);
    expect(userErrLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // P2-RateLimit-3: JSON korup pada global/per-user rate-limit tidak dianggap counter 0 dan recordReauthFailure_ tidak menimpa cache korup
    const cacheObj = origGetCache();
    cacheObj.put('AIR_LOGIN_GLOBAL_RATE', '{korup', 60);
    const corruptGlobal = env.ctx.cekRateLimitGlobalLogin_();
    expect(corruptGlobal.limited).toBe(true);
    expect(corruptGlobal.transient).toBe(true);
    cacheObj.remove('AIR_LOGIN_GLOBAL_RATE');

    cacheObj.put('AIR_LOGIN_FAIL_CORRUPT_TEST', '{korup', 60);
    const corruptFail = env.ctx.getLoginFailState_(cacheObj, 'AIR_LOGIN_FAIL_CORRUPT_TEST');
    expect(corruptFail.error).toBe(true);
    const recErr = env.ctx.recordReauthFailure_(cacheObj, 'AIR_LOGIN_FAIL_CORRUPT_TEST');
    expect(recErr.transient).toBe(true);
    expect(cacheObj.get('AIR_LOGIN_FAIL_CORRUPT_TEST')).toBe('{korup');
    cacheObj.remove('AIR_LOGIN_FAIL_CORRUPT_TEST');

    // P2-RateLimit-4: changeOwnPassword saat cache AIR_CHGPW_FAIL_* gagal dibaca -> retryable RATE_LIMIT_UNAVAILABLE
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (String(key).indexOf('AIR_CHGPW_FAIL_') === 0) throw new Error('Cache chgpw mati');
          return base.get(key);
        }
      };
    };
    const chgpwErr = env.invokePost('changeOwnPassword', {
      currentPassword: 'PetugasPass#123',
      newPassword: 'NewPetugasPass#456'
    }, petToken);
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(chgpwErr.success).toBe(false);
    expect(chgpwErr.retryable).toBe(true);
    expect(chgpwErr.code).toBe('RATE_LIMIT_UNAVAILABLE');
  });

  it('29. Follow-up Audit 2b0e8f0 (A: session.authVersion ketat, B: batas safe-integer bumpUserAuthVersion_, C1: cache "" & skema ketat, C2: fail-closed tulis rate-limit global)', () => {
    const env = createBootstrappedEnv();
    const props = env.ctx.PropertiesService.getScriptProperties();
    const origGetProps = env.ctx.PropertiesService.getScriptProperties;
    const origGetCache = env.ctx.CacheService.getScriptCache;
    const origGetLock = env.ctx.LockService.getScriptLock;
    const petVerKey = env.ctx.getUserAuthVersionKey_('petugas1');
    const cacheObj = origGetCache();

    // ------------------------------------------------------------------
    // A: requireAuth() menolak session.authVersion eksplisit yang korup meski currentAuthVersion === 0
    //    dan tetap menerima sesi legacy tanpa authVersion (undefined/null)
    // ------------------------------------------------------------------
    props.deleteProperty(petVerKey);
    expect(env.ctx.getUserAuthVersion_('petugas1')).toBe(0);

    const mutateSessionAuthVersion = (token: string, mode: 'omit' | 'set', value?: any) => {
      const storageKey = env.ctx.getSessionStorageKey_(token);
      const rawProp = props.getProperty(storageKey);
      expect(rawProp).toBeTruthy();
      const parsed = JSON.parse(String(rawProp));
      if (mode === 'omit') {
        delete parsed.authVersion;
      } else {
        parsed.authVersion = value;
      }
      const nextRaw = JSON.stringify(parsed);
      props.setProperty(storageKey, nextRaw);
      cacheObj.put(storageKey, nextRaw, 300);
      return storageKey;
    };

    // Legacy field tidak ada + eksplisit valid (0 dan "0") -> diterima
    const { token: tokOmit } = env.loginAs('petugas1', 'PetugasPass#123');
    mutateSessionAuthVersion(tokOmit, 'omit');
    expect(env.ctx.requireAuth(tokOmit, '', true).ok).toBe(true);

    // Explicit null wajib DITOLAK & token dicabut termasuk jalur cepat skipActivityWrite=true
    const { token: tokNull } = env.loginAs('petugas1', 'PetugasPass#123');
    const nullStorageKey = mutateSessionAuthVersion(tokNull, 'set', null);
    const nullAuthRes = env.ctx.requireAuth(tokNull, '', true);
    expect(nullAuthRes.ok).toBe(false);
    expect(nullAuthRes.response.authRequired).toBe(true);
    expect(nullAuthRes.response.code).toBe('SESSION_AUTH_VERSION_INVALID');
    expect(props.getProperty(nullStorageKey)).toBeNull();
    expect(cacheObj.get(nullStorageKey)).toBeNull();

    const { token: tokZeroNum } = env.loginAs('petugas1', 'PetugasPass#123');
    mutateSessionAuthVersion(tokZeroNum, 'set', 0);
    expect(env.ctx.requireAuth(tokZeroNum, '', true).ok).toBe(true);

    const { token: tokZeroStr } = env.loginAs('petugas1', 'PetugasPass#123');
    mutateSessionAuthVersion(tokZeroStr, 'set', '0');
    expect(env.ctx.requireAuth(tokZeroStr, '', true).ok).toBe(true);

    // Nilai eksplisit korup -> ditolak SESSION_AUTH_VERSION_INVALID + authRequired: true + token dicabut
    const badSessionVersions: any[] = [
      '',
      '   ',
      ' 0 ',
      'rusak',
      -1,
      1.5,
      9007199254740992,
      '9007199254740992',
      true,
      {}
    ];
    for (const badVer of badSessionVersions) {
      const { token: badTok } = env.loginAs('petugas1', 'PetugasPass#123');
      const storageKey = mutateSessionAuthVersion(badTok, 'set', badVer);
      const authRes = env.ctx.requireAuth(badTok, '', false);
      expect(authRes.ok).toBe(false);
      expect(authRes.response.authRequired).toBe(true);
      expect(authRes.response.code).toBe('SESSION_AUTH_VERSION_INVALID');
      expect(props.getProperty(storageKey)).toBeNull();
    }

    // ------------------------------------------------------------------
    // B: bumpUserAuthVersion_() menolak overflow melewati Number.MAX_SAFE_INTEGER tanpa setProperty
    // ------------------------------------------------------------------
    props.setProperty(petVerKey, '9007199254740991');
    let verSetCount = 0;
    env.ctx.PropertiesService.getScriptProperties = () => {
      const base = origGetProps();
      return {
        ...base,
        setProperty: (k: string, v: string) => {
          if (k === petVerKey) verSetCount++;
          return base.setProperty(k, v);
        }
      };
    };
    const bumpOverflowRes = env.ctx.bumpUserAuthVersion_('petugas1');
    env.ctx.PropertiesService.getScriptProperties = origGetProps;
    expect(bumpOverflowRes).toBe(-1);
    expect(verSetCount).toBe(0);
    expect(props.getProperty(petVerKey)).toBe('9007199254740991');
    expect(env.ctx.getUserAuthVersion_('petugas1')).toBe(9007199254740991);
    props.deleteProperty(petVerKey);

    // ------------------------------------------------------------------
    // C1: String kosong "" dan JSON skema tidak valid ditolak fail-closed pada cache per-user & global
    // ------------------------------------------------------------------
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (key === 'AIR_LOGIN_GLOBAL_RATE' || String(key).indexOf('AIR_LOGIN_FAIL_') === 0) {
            return '';
          }
          return base.get(key);
        }
      };
    };
    expect(env.ctx.cekRateLimitGlobalLogin_().transient).toBe(true);
    expect(env.ctx.getLoginFailState_(env.ctx.CacheService.getScriptCache(), 'AIR_LOGIN_FAIL_EMPTY').error).toBe(true);
    const emptyCacheLogin = env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' });
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(emptyCacheLogin.success).toBe(false);
    expect(emptyCacheLogin.retryable).toBe(true);
    expect(emptyCacheLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    const badPerUserPayloads = [
      '{}',
      '[]',
      '{"count":"5","tier":0,"lockedUntil":0}',
      '{"count":-1,"tier":0,"lockedUntil":0}',
      '{"count":0,"tier":-1,"lockedUntil":0}',
      '{"count":0,"tier":99,"lockedUntil":0}',
      '{"count":0,"tier":0,"lockedUntil":1.5}',
      '{"count":0,"tier":0}'
    ];
    for (const badPayload of badPerUserPayloads) {
      cacheObj.put('AIR_LOGIN_FAIL_SCHEMA_BAD', badPayload, 60);
      expect(env.ctx.getLoginFailState_(cacheObj, 'AIR_LOGIN_FAIL_SCHEMA_BAD').error).toBe(true);
      const recRes = env.ctx.recordReauthFailure_(cacheObj, 'AIR_LOGIN_FAIL_SCHEMA_BAD');
      expect(recRes.transient).toBe(true);
      expect(cacheObj.get('AIR_LOGIN_FAIL_SCHEMA_BAD')).toBe(badPayload);
    }
    cacheObj.remove('AIR_LOGIN_FAIL_SCHEMA_BAD');

    const futureReset = Date.now() + 60000;
    const badGlobalPayloads = [
      '{}',
      '[]',
      JSON.stringify({ count: '1', resetAt: futureReset }),
      JSON.stringify({ count: 1 }),
      JSON.stringify({ count: -1, resetAt: futureReset }),
      JSON.stringify({ count: 1, resetAt: 0 }),
      JSON.stringify({ count: 1.5, resetAt: futureReset }),
      JSON.stringify({ count: 9007199254740992, resetAt: futureReset })
    ];
    for (const badPayload of badGlobalPayloads) {
      cacheObj.put('AIR_LOGIN_GLOBAL_RATE', badPayload, 60);
      const gRes = env.ctx.cekRateLimitGlobalLogin_();
      expect(gRes.limited).toBe(true);
      expect(gRes.transient).toBe(true);
      const gLogin = env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' });
      expect(gLogin.success).toBe(false);
      expect(gLogin.retryable).toBe(true);
      expect(gLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');
    }
    cacheObj.remove('AIR_LOGIN_GLOBAL_RATE');

    // ------------------------------------------------------------------
    // C2: catatGagalRateLimitGlobalLogin_() & recordLoginFailure_() fail-closed
    // ------------------------------------------------------------------
    // Lock busy (tryLock -> false) saat login gagal
    env.ctx.LockService.getScriptLock = () => ({
      tryLock: () => false,
      waitLock: () => { throw new Error('busy'); },
      releaseLock: () => {},
      hasLock: () => false
    });
    const lockFailLogin = env.invokePost('login', { username: 'petugas1', password: 'SalahPassword#1' });
    env.ctx.LockService.getScriptLock = origGetLock;
    expect(lockFailLogin.success).toBe(false);
    expect(lockFailLogin.retryable).toBe(true);
    expect(lockFailLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // Lock throws saat login gagal
    env.ctx.LockService.getScriptLock = () => ({
      tryLock: () => { throw new Error('Lock service error'); },
      waitLock: () => { throw new Error('Lock service error'); },
      releaseLock: () => {},
      hasLock: () => false
    });
    const lockThrowLogin = env.invokePost('login', { username: 'petugas1', password: 'SalahPassword#2' });
    env.ctx.LockService.getScriptLock = origGetLock;
    expect(lockThrowLogin.success).toBe(false);
    expect(lockThrowLogin.retryable).toBe(true);
    expect(lockThrowLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // cache.put global gagal saat login gagal
    cacheObj.remove('AIR_LOGIN_GLOBAL_RATE');
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        put: (key: string, val: string, ttl?: number) => {
          if (key === 'AIR_LOGIN_GLOBAL_RATE') {
            throw new Error('Simulasi cache.put global gagal');
          }
          return base.put(key, val, ttl);
        }
      };
    };
    const putFailLogin = env.invokePost('login', { username: 'petugas1', password: 'SalahPassword#3' });
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(putFailLogin.success).toBe(false);
    expect(putFailLogin.retryable).toBe(true);
    expect(putFailLogin.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // State global korup saat penulisan -> { ok: false, transient: true } dan tidak menimpa cache
    cacheObj.put('AIR_LOGIN_GLOBAL_RATE', '{"count":"rusak"}', 60);
    const corruptWriteRes = env.ctx.catatGagalRateLimitGlobalLogin_();
    expect(corruptWriteRes.ok).toBe(false);
    expect(corruptWriteRes.transient).toBe(true);
    expect(cacheObj.get('AIR_LOGIN_GLOBAL_RATE')).toBe('{"count":"rusak"}');

    // Counter global di batas MAX_SAFE_INTEGER -> tidak menimpa dengan 9007199254740992
    const satPayload = JSON.stringify({ count: 9007199254740991, resetAt: Date.now() + 60000 });
    cacheObj.put('AIR_LOGIN_GLOBAL_RATE', satPayload, 60);
    const satWriteRes = env.ctx.catatGagalRateLimitGlobalLogin_();
    expect(satWriteRes.ok).toBe(false);
    expect(satWriteRes.transient).toBe(true);
    expect(cacheObj.get('AIR_LOGIN_GLOBAL_RATE')).toBe(satPayload);

    // State global sehat -> { ok: true, transient: false } dan menulis count: 1
    cacheObj.remove('AIR_LOGIN_GLOBAL_RATE');
    const okWriteRes = env.ctx.catatGagalRateLimitGlobalLogin_();
    expect(okWriteRes.ok).toBe(true);
    expect(okWriteRes.transient).toBe(false);
    const storedGlobal = JSON.parse(String(cacheObj.get('AIR_LOGIN_GLOBAL_RATE') || '{}'));
    expect(storedGlobal.count).toBe(1);
    expect(storedGlobal.resetAt).toBeGreaterThan(Date.now());
  });

  it('30. Follow-up Review 16e1c897 (P1 null di jalur cepat, P2 transient resetAllDataApi_/changeOwnPasswordApi_, D batas semantik cache)', () => {
    const env = createBootstrappedEnv();
    const props = env.ctx.PropertiesService.getScriptProperties();
    const origGetCache = env.ctx.CacheService.getScriptCache;
    const cacheObj = origGetCache();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const { token: petToken } = env.loginAs('petugas1', 'PetugasPass#123');

    // Tambahkan pelanggan agar terbukti reset tidak pernah berjalan saat error
    expect(env.invokePost('addCustomer', {
      id: 'SAFE01',
      nama: 'Warga Aman Uji Reset',
      meterAwal: 10,
      tunggakan: 25000
    }, adminToken).success).toBe(true);
    const shPel = env.ss.getSheetByName('DATA PELANGGAN')!;
    const custCountBefore = shPel.getLastRow();

    // ------------------------------------------------------------------
    // P1: session.authVersion: null ditolak & dicabut pada jalur cepat getAllData (skipActivityWrite=true)
    // ------------------------------------------------------------------
    const { token: nullFastTok } = env.loginAs('petugas1', 'PetugasPass#123');
    const nullFastKey = env.ctx.getSessionStorageKey_(nullFastTok);
    const parsedFastSess = JSON.parse(String(props.getProperty(nullFastKey)));
    parsedFastSess.authVersion = null;
    const nullFastRaw = JSON.stringify(parsedFastSess);
    props.setProperty(nullFastKey, nullFastRaw);
    cacheObj.put(nullFastKey, nullFastRaw, 300);

    const fastGetAllRes = env.invokePost('getAllData', {}, nullFastTok);
    expect(fastGetAllRes.success).toBe(false);
    expect(fastGetAllRes.authRequired).toBe(true);
    expect(fastGetAllRes.code).toBe('SESSION_AUTH_VERSION_INVALID');
    expect(props.getProperty(nullFastKey)).toBeNull();
    expect(cacheObj.get(nullFastKey)).toBeNull();

    // Pastikan pesan kredensial normal pada reset & ganti password tidak berubah
    const normalResetMismatch = env.invokePost('resetAllData', {
      adminUsername: 'bukanadmin',
      adminPassword: 'SalahPassword#1'
    }, adminToken);
    expect(normalResetMismatch.success).toBe(false);
    expect(normalResetMismatch.code).toBeUndefined();
    expect(normalResetMismatch.message).toBe('Verifikasi gagal: Password Admin salah atau akses ditolak.');

    const normalChgpwWrong = env.invokePost('changeOwnPassword', {
      currentPassword: 'PasswordSaatIniSalah#1',
      newPassword: 'NewPetugasPass#456'
    }, petToken);
    expect(normalChgpwWrong.success).toBe(false);
    expect(normalChgpwWrong.code).toBeUndefined();
    expect(normalChgpwWrong.message).toBe('Password saat ini salah.');

    // Bersihkan counter gagal normal sebelum simulasi transient
    const adminResetFailKey = 'AIR_RESET_FAIL_' + env.ctx.cacheKeyHash_('admin');
    const petChgpwFailKey = 'AIR_CHGPW_FAIL_' + env.ctx.cacheKeyHash_('petugas1');
    cacheObj.remove(adminResetFailKey);
    cacheObj.remove(petChgpwFailKey);

    // ------------------------------------------------------------------
    // P2a: resetAllDataApi_() — cache.get awal sukses, cache.put gagal (cabang username mismatch & password salah)
    // ------------------------------------------------------------------
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        put: (key: string, val: string, ttl?: number) => {
          if (key === adminResetFailKey) {
            throw new Error('Simulasi cache.put reset gagal');
          }
          return base.put(key, val, ttl);
        }
      };
    };
    const resetMismatchPutFail = env.invokePost('resetAllData', {
      adminUsername: 'bukanadmin',
      adminPassword: 'SalahPassword#2'
    }, adminToken);
    expect(resetMismatchPutFail.success).toBe(false);
    expect(resetMismatchPutFail.retryable).toBe(true);
    expect(resetMismatchPutFail.code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(shPel.getLastRow()).toBe(custCountBefore);

    const resetWrongPwPutFail = env.invokePost('resetAllData', {
      adminUsername: 'admin',
      adminPassword: 'SalahPassword#3'
    }, adminToken);
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(resetWrongPwPutFail.success).toBe(false);
    expect(resetWrongPwPutFail.retryable).toBe(true);
    expect(resetWrongPwPutFail.code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(shPel.getLastRow()).toBe(custCountBefore);

    // ------------------------------------------------------------------
    // P2b: resetAllDataApi_() — cache.get awal sukses, cache.get ke-2 di dalam recordReauthFailure_ gagal
    // ------------------------------------------------------------------
    let resetGetCount = 0;
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (key === adminResetFailKey) {
            resetGetCount++;
            if (resetGetCount === 2) {
              throw new Error('Simulasi cache.get ke-2 reset gagal');
            }
          }
          return base.get(key);
        }
      };
    };
    const resetWrongPwGet2Fail = env.invokePost('resetAllData', {
      adminUsername: 'admin',
      adminPassword: 'SalahPassword#4'
    }, adminToken);
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(resetGetCount).toBe(2);
    expect(resetWrongPwGet2Fail.success).toBe(false);
    expect(resetWrongPwGet2Fail.retryable).toBe(true);
    expect(resetWrongPwGet2Fail.code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(shPel.getLastRow()).toBe(custCountBefore);

    // ------------------------------------------------------------------
    // P2c: changeOwnPasswordApi_() — cache.get awal sukses, cache.put & cache.get ke-2 gagal
    // ------------------------------------------------------------------
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        put: (key: string, val: string, ttl?: number) => {
          if (key === petChgpwFailKey) {
            throw new Error('Simulasi cache.put chgpw gagal');
          }
          return base.put(key, val, ttl);
        }
      };
    };
    const chgpwPutFail = env.invokePost('changeOwnPassword', {
      currentPassword: 'PasswordSaatIniSalah#2',
      newPassword: 'NewPetugasPass#789'
    }, petToken);
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(chgpwPutFail.success).toBe(false);
    expect(chgpwPutFail.retryable).toBe(true);
    expect(chgpwPutFail.code).toBe('RATE_LIMIT_UNAVAILABLE');

    let chgpwGetCount = 0;
    env.ctx.CacheService.getScriptCache = () => {
      const base = origGetCache();
      return {
        ...base,
        get: (key: string) => {
          if (key === petChgpwFailKey) {
            chgpwGetCount++;
            if (chgpwGetCount === 2) {
              throw new Error('Simulasi cache.get ke-2 chgpw gagal');
            }
          }
          return base.get(key);
        }
      };
    };
    const chgpwGet2Fail = env.invokePost('changeOwnPassword', {
      currentPassword: 'PasswordSaatIniSalah#3',
      newPassword: 'NewPetugasPass#999'
    }, petToken);
    env.ctx.CacheService.getScriptCache = origGetCache;
    expect(chgpwGetCount).toBe(2);
    expect(chgpwGet2Fail.success).toBe(false);
    expect(chgpwGet2Fail.retryable).toBe(true);
    expect(chgpwGet2Fail.code).toBe('RATE_LIMIT_UNAVAILABLE');

    // Password lama petugas1 tetap berlaku dan password baru ditolak
    expect(env.invokePost('login', { username: 'petugas1', password: 'NewPetugasPass#789' }).success).toBe(false);
    expect(env.invokePost('login', { username: 'petugas1', password: 'PetugasPass#123' }).success).toBe(true);

    // ------------------------------------------------------------------
    // P2d: Cabang username mismatch resetAllDataApi_ ikut terkunci setelah mencapai ambang percobaan
    // ------------------------------------------------------------------
    cacheObj.remove(adminResetFailKey);
    let lastMismatchRes: any = null;
    for (let i = 0; i < 5; i++) {
      lastMismatchRes = env.invokePost('resetAllData', {
        adminUsername: 'bukanadmin',
        adminPassword: 'SalahPassword#Loop'
      }, adminToken);
    }
    expect(lastMismatchRes.success).toBe(false);
    expect(lastMismatchRes.rateLimited).toBe(true);
    expect(lastMismatchRes.retryAfterSeconds).toBeGreaterThan(0);
    cacheObj.remove(adminResetFailKey);

    // ------------------------------------------------------------------
    // D: Validasi semantik parseLoginFailStateJson_ & parseGlobalLoginRateState_
    // ------------------------------------------------------------------
    const nowMs = Date.now();
    // Cache miss null/undefined tetap valid sebagai state belum ada
    expect(env.ctx.parseLoginFailStateJson_(null, nowMs)).toMatchObject({ missing: true, error: false, count: 0, tier: 0, lockedUntil: 0 });
    expect(env.ctx.parseLoginFailStateJson_(undefined, nowMs)).toMatchObject({ missing: true, error: false, count: 0, tier: 0, lockedUntil: 0 });
    expect(env.ctx.parseGlobalLoginRateState_(null, nowMs)).toMatchObject({ missing: true, error: false, state: null });
    expect(env.ctx.parseGlobalLoginRateState_(undefined, nowMs)).toMatchObject({ missing: true, error: false, state: null });

    // State sah yang dihasilkan writer sendiri wajib diterima
    expect(env.ctx.parseLoginFailStateJson_(JSON.stringify({ count: 1, tier: 0, lockedUntil: 0 }), nowMs).error).toBe(false);
    expect(env.ctx.parseLoginFailStateJson_(JSON.stringify({ count: 4, tier: 0, lockedUntil: 0 }), nowMs).error).toBe(false);
    expect(env.ctx.parseLoginFailStateJson_(JSON.stringify({ count: 0, tier: 1, lockedUntil: nowMs + 30000 }), nowMs).error).toBe(false);
    expect(env.ctx.parseLoginFailStateJson_(JSON.stringify({ count: 0, tier: 2, lockedUntil: nowMs + 600000 }), nowMs).error).toBe(false);
    expect(env.ctx.parseLoginFailStateJson_(JSON.stringify({ count: 0, tier: 1, lockedUntil: nowMs - 1000 }), nowMs).error).toBe(false);

    // State tidak masuk akal secara semantik wajib ditolak (termasuk tier=0,count=0,lockedUntil=0)
    const absurdFailStates = [
      { count: 0, tier: 0, lockedUntil: 0 },
      { count: 5, tier: 0, lockedUntil: 0 },
      { count: 99, tier: 0, lockedUntil: 0 },
      { count: 0, tier: 0, lockedUntil: nowMs + 30000 },
      { count: 1, tier: 1, lockedUntil: nowMs + 30000 },
      { count: 0, tier: 1, lockedUntil: 0 },
      { count: 0, tier: 2, lockedUntil: nowMs + 86400000 }
    ];
    for (const s of absurdFailStates) {
      expect(env.ctx.parseLoginFailStateJson_(JSON.stringify(s), nowMs).error).toBe(true);
    }

    // Global state sah diterima (termasuk count > 30 yang dapat terjadi akibat request berulang)
    expect(env.ctx.parseGlobalLoginRateState_(JSON.stringify({ count: 1, resetAt: nowMs + 60000 }), nowMs).error).toBe(false);
    expect(env.ctx.parseGlobalLoginRateState_(JSON.stringify({ count: 35, resetAt: nowMs + 30000 }), nowMs).error).toBe(false);

    // Global count=0 tersimpan & resetAt terlalu jauh di masa depan wajib ditolak
    const absurdGlobalStates = [
      { count: 0, resetAt: nowMs + 60000 },
      { count: 1, resetAt: nowMs + 120000 },
      { count: 1, resetAt: nowMs + 86400000 },
      { count: 1, resetAt: 9999999999999 }
    ];
    for (const s of absurdGlobalStates) {
      expect(env.ctx.parseGlobalLoginRateState_(JSON.stringify(s), nowMs).error).toBe(true);
    }
  });

  it('31. Proteksi Sheet Restricted Menyeluruh (verifikasi ulang, proteksi ganda, unprotected ranges, gagal edit, missing, & idempotensi)', () => {
    const env = createBootstrappedEnv();
    const origSession = env.ctx.Session;
    const origLogger = env.ctx.Logger;
    const logs: string[] = [];
    env.ctx.Logger = { log: (m: string) => { logs.push(String(m)); } };

    const ownerUser = { getEmail: () => 'owner@example.com' };
    const adminUser = { getEmail: () => 'admin@example.com' };
    const staffUser = { getEmail: () => 'staff@example.com' };
    env.ctx.Session = { getEffectiveUser: () => adminUser };

    const makeProt = (opts: {
      warningOnly?: boolean;
      domainEdit?: boolean;
      editors?: any[];
      unprotectedRanges?: string[];
      stickyWarning?: boolean;
      ignoreRemoveEditors?: boolean;
      throwOnAddEditor?: string;
    } = {}) => {
      let warningOnly = opts.warningOnly === true;
      let domainEdit = opts.domainEdit === true;
      let editors = (opts.editors || []).slice();
      const unprotected = (opts.unprotectedRanges || []).slice();
      return {
        isWarningOnly: () => warningOnly,
        setWarningOnly: (v: boolean) => { if (!opts.stickyWarning) warningOnly = v; },
        addEditor: (u: any) => {
          if (opts.throwOnAddEditor) throw new Error(opts.throwOnAddEditor);
          if (!editors.includes(u)) editors.push(u);
        },
        getEditors: () => editors.slice(),
        removeEditors: (arr: any[]) => {
          if (opts.ignoreRemoveEditors) return;
          editors = editors.filter(e => !arr.includes(e));
        },
        canDomainEdit: () => domainEdit,
        setDomainEdit: (v: boolean) => { domainEdit = v; },
        getUnprotectedRanges: () => unprotected.slice(),
        _state: () => ({ warningOnly, domainEdit, editors: editors.slice(), unprotected: unprotected.slice() })
      };
    };

    const makeSheet = (initialProts: any[]) => {
      const prots = initialProts.slice();
      let protectCalls = 0;
      return {
        getParent: () => ({ getOwner: () => ownerUser }),
        getProtections: () => prots.slice(),
        protect: () => {
          protectCalls++;
          const p = makeProt({ editors: [ownerUser] });
          prots.push(p);
          return p;
        },
        _protectCalls: () => protectCalls,
        _prots: () => prots
      };
    };

    // 1. Sheet tanpa proteksi -> membuat 1 proteksi restricted
    const shEmpty = makeSheet([]);
    const resEmpty = env.ctx.applyRestrictedSheetProtectionDetailed_(shEmpty);
    expect(resEmpty.ok).toBe(true);
    expect(resEmpty.status).toBe('restricted');
    expect(resEmpty.protectionCount).toBe(1);
    expect(shEmpty._protectCalls()).toBe(1);

    // 2. Sheet dengan proteksi warning-only -> upgrade in-place tanpa duplikat, jaga owner+admin, hapus staff
    const warnProt = makeProt({ warningOnly: true, domainEdit: true, editors: [ownerUser, staffUser], unprotectedRanges: ['A2:B10'] });
    const shWarn = makeSheet([warnProt]);
    const resWarn = env.ctx.applyRestrictedSheetProtectionDetailed_(shWarn);
    expect(resWarn.ok).toBe(true);
    expect(shWarn._protectCalls()).toBe(0);
    expect(warnProt._state().warningOnly).toBe(false);
    expect(warnProt._state().domainEdit).toBe(false);
    expect(warnProt._state().editors).toEqual([ownerUser, adminUser]);
    expect(warnProt._state().unprotected).toEqual(['A2:B10']);

    // 3. Sheet sudah restricted + unprotected ranges -> idempotent, unprotected ranges tidak tersentuh
    const alreadyProt = makeProt({ warningOnly: false, domainEdit: false, editors: [ownerUser, adminUser], unprotectedRanges: ['C2:D20'] });
    const shRestricted = makeSheet([alreadyProt]);
    const resRestricted = env.ctx.applyRestrictedSheetProtectionDetailed_(shRestricted);
    expect(resRestricted.ok).toBe(true);
    expect(shRestricted._protectCalls()).toBe(0);
    expect(alreadyProt._state().unprotected).toEqual(['C2:D20']);

    // 4. Proteksi ganda: keduanya direkonsiliasi tanpa membuat proteksi ke-3
    const dup1 = makeProt({ warningOnly: true, editors: [ownerUser, staffUser] });
    const dup2 = makeProt({ warningOnly: true, domainEdit: true, editors: [staffUser] });
    const shDupOk = makeSheet([dup1, dup2]);
    const resDupOk = env.ctx.applyRestrictedSheetProtectionDetailed_(shDupOk);
    expect(resDupOk.ok).toBe(true);
    expect(resDupOk.protectionCount).toBe(2);
    expect(shDupOk._protectCalls()).toBe(0);
    expect(dup1._state().warningOnly).toBe(false);
    expect(dup2._state().warningOnly).toBe(false);

    // 5. Proteksi ganda dengan salah satu tetap warning-only -> gagal jujur warning-only
    const dupBad1 = makeProt({ warningOnly: false, editors: [ownerUser, adminUser] });
    const dupBad2 = makeProt({ warningOnly: true, stickyWarning: true, editors: [ownerUser] });
    const shDupBad = makeSheet([dupBad1, dupBad2]);
    const resDupBad = env.ctx.applyRestrictedSheetProtectionDetailed_(shDupBad);
    expect(resDupBad.ok).toBe(false);
    expect(resDupBad.status).toBe('warning-only');
    expect(resDupBad.reason).toBe('STILL_WARNING_ONLY');

    // 6. Editor tidak dapat dihapus diam-diam -> tertangkap oleh verifikasi ulang sebagai UNEXPECTED_EDITORS
    const stickyEdProt = makeProt({ warningOnly: false, editors: [ownerUser, staffUser], ignoreRemoveEditors: true });
    const shStickyEd = makeSheet([stickyEdProt]);
    const resStickyEd = env.ctx.applyRestrictedSheetProtectionDetailed_(shStickyEd);
    expect(resStickyEd.ok).toBe(false);
    expect(resStickyEd.status).toBe('failed');
    expect(resStickyEd.reason).toBe('UNEXPECTED_EDITORS');
    expect(resStickyEd.error).toContain('staff@example.com');

    // 7. Error izin saat addEditor -> status failed dengan reason & error spesifik
    const permErrProt = makeProt({ warningOnly: false, editors: [ownerUser], throwOnAddEditor: 'Permission denied' });
    const shPermErr = makeSheet([permErrProt]);
    const resPermErr = env.ctx.applyRestrictedSheetProtectionDetailed_(shPermErr);
    expect(resPermErr.ok).toBe(false);
    expect(resPermErr.status).toBe('failed');
    expect(resPermErr.reason).toBe('INSUFFICIENT_PERMISSION_OR_ERROR');
    expect(resPermErr.error).toContain('Permission denied');

    // 8. upgradeCoreSheetsToRestrictedProtection(): failedCount=0 + warningOnlyCount>0 wajib success=false & sheet hilang ber-reason
    const coreNames = [
      'SETTING', 'DATA PELANGGAN', 'INPUT METER', 'PEMBAYARAN', 'RIWAYAT PEMBAYARAN',
      'LAPORAN', 'DASHBOARD', 'USERS', 'AUDIT_LOG', 'PENGAJUAN_REVISI'
    ];
    const mixedMap: Record<string, any> = {};
    for (const nm of coreNames) {
      mixedMap[nm] = nm === 'AUDIT_LOG'
        ? makeSheet([makeProt({ warningOnly: true, stickyWarning: true, editors: [ownerUser] })])
        : (nm === 'PENGAJUAN_REVISI' ? null : makeSheet([makeProt({ warningOnly: true, editors: [ownerUser, staffUser] })]));
    }
    const mixedSummary = env.ctx.upgradeCoreSheetsToRestrictedProtection({ getSheetByName: (n: string) => mixedMap[n] || null });
    expect(mixedSummary.success).toBe(false);
    expect(mixedSummary.failedCount).toBe(0);
    expect(mixedSummary.warningOnlyCount).toBe(1);
    expect(mixedSummary.missingCount).toBe(1);
    expect(mixedSummary.restrictedCount).toBe(8);
    expect(mixedSummary.sheets.find((s: any) => s.sheet === 'AUDIT_LOG')).toMatchObject({ status: 'warning-only', reason: 'STILL_WARNING_ONLY' });
    expect(mixedSummary.sheets.find((s: any) => s.sheet === 'PENGAJUAN_REVISI')).toMatchObject({ status: 'missing', reason: 'SHEET_NOT_FOUND' });

    // 9. Idempotensi penuh: 10 sheet sehat dijalankan 2x -> keduanya success=true & protect() hanya dipanggil pada run pertama
    const idempMap: Record<string, any> = {};
    for (const nm of coreNames) {
      idempMap[nm] = makeSheet([]);
    }
    const run1 = env.ctx.upgradeCoreSheetsToRestrictedProtection({ getSheetByName: (n: string) => idempMap[n] || null });
    const run2 = env.ctx.upgradeCoreSheetsToRestrictedProtection({ getSheetByName: (n: string) => idempMap[n] || null });
    expect(run1.success).toBe(true);
    expect(run1.restrictedCount).toBe(10);
    expect(run2.success).toBe(true);
    expect(run2.restrictedCount).toBe(10);
    expect(run2.warningOnlyCount).toBe(0);
    expect(run2.failedCount).toBe(0);
    expect(run2.missingCount).toBe(0);
    for (const nm of coreNames) {
      expect(idempMap[nm]._protectCalls()).toBe(1);
    }

    env.ctx.Session = origSession;
    env.ctx.Logger = origLogger;
  });

  it('32. Tindak Lanjut 7 Laporan Audit (API-001, USER-001, AUTH-003, DR-005/006, AUDIT-002, AUDIT-PERF-001, SYNC-002, PHOTO-001)', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');

    // API-001: payload UTF-8 > 8 MiB ditolak walau String.length < 8 MiB
    const bigCjk = JSON.stringify({ action: 'ping', pad: 'あ'.repeat(3_000_000) });
    expect(bigCjk.length).toBeLessThan(8 * 1024 * 1024);
    expect(Buffer.byteLength(bigCjk, 'utf8')).toBeGreaterThan(8 * 1024 * 1024);
    const overByteRes = JSON.parse(env.ctx.doPost({ postData: { contents: bigCjk } }).getContent());
    expect(overByteRes.success).toBe(false);
    expect(overByteRes.code).toBe('PAYLOAD_TOO_LARGE');

    // USER-001: setelah U999 menjadi U1000 (bukan U000)
    const shUsers = env.ss.getSheetByName('USERS')!;
    shUsers.appendRow(['U999', 'batas999', env.ctx.hashPasswordGas('BatasPass#123'), 'petugas', 'Batas 999', '']);
    const addedUser = env.invokePost('addUser', {
      username: 'user1000',
      password: 'User1000#Pass',
      namaLengkap: 'User Seribu',
      role: 'petugas'
    }, adminToken);
    expect(addedUser.success).toBe(true);
    expect(addedUser.user.id).toBe('U1000');

    // AUTH-003: jika deleteProperty gagal saat eviction (> 5 sesi), penerbitan sesi baru dibatalkan dan indeks tidak kehilangan sesi lama
    const origPropsSvc = env.ctx.PropertiesService;
    const realScriptProps = origPropsSvc.getScriptProperties();
    const targetUser = { id: 'U999', username: 'batas999', role: 'petugas', namaLengkap: 'Batas 999' };
    const createdTokens: string[] = [];
    for (let i = 0; i < 5; i++) {
      const t = env.ctx.createSessionToken(targetUser, true, 0);
      expect(typeof t).toBe('string');
      expect(t.length).toBeGreaterThan(0);
      createdTokens.push(t);
    }
    const indexKey = env.ctx.getUserSessionIndexKey_('batas999');
    const idxBefore = JSON.parse(realScriptProps.getProperty(indexKey) || '[]');
    expect(idxBefore.length).toBe(5);
    const origGetScriptProps = origPropsSvc.getScriptProperties;
    let sixthToken: string | null = null;
    try {
      origPropsSvc.getScriptProperties = () => {
        const p = origGetScriptProps();
        return {
          ...p,
          deleteProperty: () => {
            throw new Error('Simulasi deleteProperty gagal saat eviction');
          }
        };
      };
      sixthToken = env.ctx.createSessionToken(targetUser, true, 0);
    } finally {
      origPropsSvc.getScriptProperties = origGetScriptProps;
    }
    expect(sixthToken).toBe('');
    const idxAfter = JSON.parse(origPropsSvc.getScriptProperties().getProperty(indexKey) || '[]');
    expect(idxAfter.length).toBe(5);

    // DR-005: bersihkanSheetUsersPadaBackup_ memverifikasi ulang seluruh kolom password adalah [REDACTED]
    const origOpenById = env.ctx.SpreadsheetApp.openById;
    env.ctx.SpreadsheetApp.openById = () => ({
      getSheetByName: (name: string) => {
        if (name !== 'USERS') return null;
        return {
          getLastRow: () => 2,
          getRange: () => ({
            setValues: () => {},
            getValues: () => [['hash_masih_bocor']]
          })
        };
      }
    });
    expect(() => env.ctx.bersihkanSheetUsersPadaBackup_({ getId: () => 'FAKE_BK_1' })).toThrow(/Verifikasi redaksi/);
    env.ctx.SpreadsheetApp.openById = origOpenById;

    // DR-005 (harian): backup copy ditrash jika redaksi gagal
    let dailyTrashed = false;
    const origMakeBackup = env.ctx.buatBackupSpreadsheet_;
    const origRedactBackup = env.ctx.bersihkanSheetUsersPadaBackup_;
    env.ctx.buatBackupSpreadsheet_ = () => ({
      getId: () => 'DAILY_FAIL_COPY',
      setTrashed: (v: boolean) => { dailyTrashed = v; }
    });
    env.ctx.bersihkanSheetUsersPadaBackup_ = () => {
      throw new Error('Simulasi redaksi backup harian gagal');
    };
    expect(() => env.ctx.buatBackupHarianOtomatis()).toThrow(/redaksi backup harian gagal/);
    expect(dailyTrashed).toBe(true);
    env.ctx.buatBackupSpreadsheet_ = origMakeBackup;
    env.ctx.bersihkanSheetUsersPadaBackup_ = origRedactBackup;

    // DR-006: saat lock sibuk, status SKIPPED_LOCK_BUSY dicatat dan retry dijadwalkan
    const origGetScriptLock = env.ctx.LockService.getScriptLock;
    const origScriptApp = env.ctx.ScriptApp;
    let retryTriggerCreated = false;
    env.ctx.LockService.getScriptLock = () => ({
      tryLock: () => false,
      waitLock: () => { throw new Error('busy'); },
      releaseLock: () => {}
    });
    env.ctx.ScriptApp = {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: (fnName: string) => ({
        timeBased: () => ({
          after: () => ({
            create: () => {
              if (fnName === 'retryBackupHarianOtomatis') retryTriggerCreated = true;
            }
          })
        })
      })
    };
    const busyBackupRes = env.ctx.buatBackupHarianOtomatis();
    expect(busyBackupRes.success).toBe(false);
    expect(busyBackupRes.retryScheduled).toBe(true);
    expect(retryTriggerCreated).toBe(true);
    const bkStatus = JSON.parse(env.properties.get('AIR_DAILY_BACKUP_STATUS_V1') || '{}');
    expect(bkStatus.lastStatus).toBe('SKIPPED_LOCK_BUSY');

    // SYNC-002: onEdit tidak menaikkan dataVersion saat ScriptLock sibuk
    const verBeforeBusyEdit = env.ctx.getDataVersion_();
    env.ctx.onEdit({});
    expect(env.ctx.getDataVersion_()).toBe(verBeforeBusyEdit);

    env.ctx.LockService.getScriptLock = origGetScriptLock;
    env.ctx.ScriptApp = origScriptApp;

    // AUDIT-002: flushPendingAuditLogsScheduled menguras antrean audit tanpa aksi tulis baru
    const shAudit = env.ss.getSheetByName('AUDIT_LOG')!;
    const rowsBeforeSchedFlush = shAudit.getLastRow();
    env.ctx.enqueueFailedAuditLog_({
      requestId: 'REQ-SCHED-AUDIT-1',
      username: 'admin',
      role: 'admin',
      aksi: 'testScheduled',
      entityType: 'SYSTEM',
      entityId: 'SYS-1',
      alasan: 'uji flush terjadwal'
    }, '2026-12-15 12:00:00');
    const schedRes = env.ctx.flushPendingAuditLogsScheduled();
    expect(schedRes.success).toBe(true);
    expect(schedRes.flushed).toBeGreaterThanOrEqual(1);
    expect(shAudit.getLastRow()).toBe(rowsBeforeSchedFlush + 1);

    // AUDIT-PERF-001: pembacaan chunked mengembalikan totalCount, offset, hasMore, dan availableActions akurat
    const auditLogsRes = env.invokePost('getAuditLogs', { limit: 20, offset: 0 }, adminToken);
    expect(auditLogsRes.success).toBe(true);
    expect(auditLogsRes.totalCount).toBeGreaterThanOrEqual(1);
    expect(auditLogsRes.availableActions).toContain('testScheduled');

    // PHOTO-001: penempelan foto tertunda ditolak bila periode aktif telah berubah
    env.invokePost('addCustomer', { id: 'P777', nama: 'Foto Periode', meterAwal: 10, tunggakan: 0 }, adminToken);
    env.invokePost('saveMeter', { id: 'P777', meterKini: 20, periode: 'Desember 2026', actionId: 'MTR-P777-1' }, adminToken);
    const wrongPeriodAttach = env.ctx.simpanLinkFotoMeterDeferred_(
      'P777',
      2,
      20,
      'https://drive.google.com/file/d/FAKE_PERIOD_PHOTO/view',
      'AIR_SAVEMETER_MTR-P777-1',
      'November 2026',
      'MTR-P777-1'
    );
    expect(wrongPeriodAttach.ok).toBe(false);
    expect(wrongPeriodAttach.reason).toBe('PERIOD_CHANGED');
  });

  it('33. Matriks Otorisasi Penuh doPost (F-05/F-06), TOKEN_MISMATCH, & Fallback ID ambilDaftarUsers', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');

    env.invokePost('addUser', {
      username: 'petugas_mtx',
      password: 'Petugas#Pass123',
      namaLengkap: 'Petugas Matrix',
      role: 'petugas'
    }, adminToken);
    env.invokePost('addUser', {
      username: 'pencatat_mtx',
      password: 'Pencatat#Pass123',
      namaLengkap: 'Pencatat Matrix',
      role: 'pencatat'
    }, adminToken);
    const { token: petugasToken } = env.loginAs('petugas_mtx', 'Petugas#Pass123');
    const { token: pencatatToken } = env.loginAs('pencatat_mtx', 'Pencatat#Pass123');

    // TOKEN_MISMATCH: dua field token berbeda harus ditolak sebelum dispatch
    const mismatchRes = JSON.parse(env.ctx.doPost({
      postData: {
        contents: JSON.stringify({
          action: 'getVersion',
          token: adminToken,
          sessionToken: petugasToken
        })
      }
    }).getContent());
    expect(mismatchRes.success).toBe(false);
    expect(mismatchRes.code).toBe('TOKEN_MISMATCH');

    // Semua action khusus Admin wajib ditolak untuk petugas maupun pencatat
    const adminOnlyActions: Array<{ action: string; payload?: Record<string, unknown> }> = [
      { action: 'getUsers' },
      { action: 'getAuditLogs' },
      { action: 'getArchivedReports' },
      { action: 'addUser', payload: { username: 'x', password: 'Password#123', namaLengkap: 'X', role: 'petugas' } },
      { action: 'updateUser', payload: { id: 'U001', namaLengkap: 'Ubah' } },
      { action: 'deleteUser', payload: { id: 'U002' } },
      { action: 'forceLogoutUser', payload: { username: 'admin' } },
      { action: 'addCustomer', payload: { id: 'M001', nama: 'Test', meterAwal: 0, tunggakan: 0 } },
      { action: 'updateCustomer', payload: { id: 'M001', nama: 'Ubah' } },
      { action: 'deleteCustomer', payload: { id: 'M001' } },
      { action: 'revisePayment', payload: { noTransaksi: 'TRX-1', jumlahBayar: 1000, alasan: 'uji matrix' } },
      { action: 'reviseMeter', payload: { id: 'M001', meterKiniBaru: 5, alasan: 'uji matrix' } },
      { action: 'resetMeter', payload: { id: 'M001', actionId: 'RST-MTX-123', alasan: 'uji matrix' } },
      { action: 'cancelPayment', payload: { noTransaksi: 'TRX-1', alasan: 'uji matrix' } },
      { action: 'reconcileCash', payload: { targetKas: 0, alasan: 'uji matrix' } },
      { action: 'updateSettings', payload: { settings: { tarifDefault: 3000 } } },
      { action: 'rolloverPeriod', payload: { periodeSebelum: 'Desember 2026', periodeBaru: 'Januari 2027' } },
      { action: 'syncAllData', payload: { customers: [], meterRecords: [], transactions: [] } },
      { action: 'resetAllData', payload: { password: 'AdminPass#123', verifyOnly: true } },
      { action: 'approveRevisionRequest', payload: { idAjuan: 'AJ-1' } },
      { action: 'rejectRevisionRequest', payload: { idAjuan: 'AJ-1', alasan: 'uji matrix' } }
    ];

    for (const item of adminOnlyActions) {
      const petRes = env.invokePost(item.action, item.payload || {}, petugasToken);
      expect(petRes.success, `petugas harus ditolak pada ${item.action}`).toBe(false);
      expect(petRes.forbidden, `petugas forbidden pada ${item.action}`).toBe(true);

      const penRes = env.invokePost(item.action, item.payload || {}, pencatatToken);
      expect(penRes.success, `pencatat harus ditolak pada ${item.action}`).toBe(false);
      expect(penRes.forbidden, `pencatat forbidden pada ${item.action}`).toBe(true);
    }

    // Pencatat ditolak pada pembayaran & pengajuan revisi pembayaran, serta transaksi kosong
    const penPay = env.invokePost('processPayment', { idPelanggan: 'A001', jumlahBayar: 1000, metode: 'Tunai' }, pencatatToken);
    expect(penPay.success).toBe(false);
    expect(penPay.forbidden).toBe(true);

    for (const deniedType of ['BATAL_BAYAR', 'REVISI_BAYAR']) {
      const penSubRevPay = env.invokePost('submitRevisionRequest', {
        tipe: deniedType,
        targetId: 'TRX-1',
        alasan: 'uji pencatat ditolak'
      }, pencatatToken);
      expect(penSubRevPay.success, `pencatat harus ditolak pada ${deniedType}`).toBe(false);
      expect(penSubRevPay.forbidden, `pencatat forbidden pada ${deniedType}`).toBe(true);
    }

    const penTx = env.invokePost('getTransactions', {}, pencatatToken);
    expect(penTx.transactions).toEqual([]);

    // Fallback ID ambilDaftarUsers tidak memotong baris >= 1000 menjadi U000
    const origEnsureUsers = env.ctx.ensureUsersSheet;
    const fakeRows: unknown[][] = [['ID', 'Username', 'Password', 'Role', 'Nama Lengkap', 'LAST_ACTIVE']];
    for (let i = 1; i < 1000; i++) {
      fakeRows.push(['', '', '', '', '', '']);
    }
    fakeRows.push(['', 'user_row_1000', 'x', 'petugas', 'Baris 1000', '']);
    env.ctx.ensureUsersSheet = () => ({
      getDataRange: () => ({ getValues: () => fakeRows })
    });
    const listRes = env.ctx.ambilDaftarUsers();
    env.ctx.ensureUsersSheet = origEnsureUsers;
    expect(listRes.users).toHaveLength(1);
    expect(listRes.users[0].id).toBe('U1000');
  });

  it('34. Audit 5 Pilar: updateCustomer pertahankan tarif beku 0 & amanSel_/safeCell_ netralkan newline formula', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');

    // Security: leading newline + formula trigger wajib diberi apostrof
    expect(env.ctx.amanSel_('\n=SUM(A1:A2)')).toBe("'\n=SUM(A1:A2)");
    expect(env.ctx.safeCell_('\r\n+1+1')).toBe("'\r\n+1+1");
    expect(env.ctx.safeCell_('Nama Normal')).toBe('Nama Normal');

    // Logic: saat baris INPUT METER memiliki tarif beku 0, ubah tunggakan via updateCustomer tidak boleh mengganti tarif menjadi tarifDefault
    env.invokePost('addCustomer', {
      id: 'T000',
      nama: 'Pelanggan Gratis',
      meterAwal: 10,
      tunggakan: 5000
    }, adminToken);
    env.invokePost('saveMeter', {
      id: 'T000',
      meterKini: 20,
      periode: 'Desember 2026',
      actionId: 'MTR-T000-1'
    }, adminToken);

    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const rowsBefore = shInput.getDataRange().getValues();
    const rowIdx = rowsBefore.findIndex((r: unknown[]) => String(r[0]) === 'T000');
    expect(rowIdx).toBeGreaterThanOrEqual(1);
    // Bekukan kondisi pelanggan yang dicatat saat tarif = 0: biayaAir = 0, tunggakanLalu = 5000, totalTagihan = 5000
    const shCust = env.ss.getSheetByName('DATA PELANGGAN')!;
    const custRows = shCust.getDataRange().getValues();
    const custIdx = custRows.findIndex((r: unknown[]) => String(r[0]) === 'T000');
    expect(custIdx).toBeGreaterThanOrEqual(1);
    shCust.getRange(custIdx + 1, 4).setValue(5000);
    shInput.getRange(rowIdx + 1, 6).setValue(0);
    shInput.getRange(rowIdx + 1, 7).setValue(0);
    shInput.getRange(rowIdx + 1, 9).setValue(5000);

    const verBefore = env.ctx.getDataVersion_();
    const updRes = env.invokePost('updateCustomer', {
      id: 'T000',
      tunggakan: 8000,
      prevTunggakan: 5000,
      expectedDataVersion: verBefore,
      alasan: 'Koreksi saldo tunggakan pelanggan gratis'
    }, adminToken);
    expect(updRes.success).toBe(true);

    const updatedRow = shInput.getRange(rowIdx + 1, 1, 1, 9).getValues()[0];
    expect(Number(updatedRow[5])).toBe(0); // tarif tetap 0
    expect(Number(updatedRow[6])).toBe(0); // biayaAir tetap 0 (bukan 10 * tarifDefault)
    expect(Number(updatedRow[7])).toBe(8000); // tunggakanLalu diperbarui +3000
    expect(Number(updatedRow[8])).toBe(8000); // totalTagihan = 0 + 8000
  });

  it('35. Audit Mendalam Putaran 2: pemulihan catatMeterPelanggan & batalCatatMeter mempertahankan tarif beku 0', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');

    env.invokePost('addCustomer', {
      id: 'Z000',
      nama: 'Pelanggan Bebas Biaya',
      meterAwal: 10,
      tunggakan: 5000
    }, adminToken);
    env.invokePost('saveMeter', {
      id: 'Z000',
      meterKini: 20,
      periode: 'Desember 2026',
      actionId: 'MTR-Z000-1'
    }, adminToken);

    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const shCust = env.ss.getSheetByName('DATA PELANGGAN')!;
    const inputRows = shInput.getDataRange().getValues();
    const mIdx = inputRows.findIndex((r: unknown[]) => String(r[0]) === 'Z000');
    const custRows = shCust.getDataRange().getValues();
    const cIdx = custRows.findIndex((r: unknown[]) => String(r[0]) === 'Z000');
    expect(mIdx).toBeGreaterThanOrEqual(1);
    expect(cIdx).toBeGreaterThanOrEqual(1);

    // Simulasikan tarif beku 0 dengan marker pemulihan tertunda AIR_MTR_PEND_Z000
    shCust.getRange(cIdx + 1, 4).setValue(5000);
    shInput.getRange(mIdx + 1, 6).setValue(0);
    shInput.getRange(mIdx + 1, 7).setValue(0);
    shInput.getRange(mIdx + 1, 9).setValue(5000);
    env.ctx.PropertiesService.getScriptProperties().setProperty('AIR_MTR_PEND_Z000', JSON.stringify({
      meterKini: 20,
      tarif: 0,
      tunggakanLalu: 5000,
      biayaAir: 0,
      totalTagihan: 5000
    }));

    const recRes = env.ctx.catatMeterPelanggan('Z000', 20, 'Admin', '', false, 'MTR-Z000-REC');
    expect(recRes.success).toBe(true);
    expect(recRes.recoveredBilling).toBe(true);
    const afterRecRow = shInput.getRange(mIdx + 1, 1, 1, 9).getValues()[0];
    expect(Number(afterRecRow[5])).toBe(0);
    expect(Number(afterRecRow[6])).toBe(0);
    expect(Number(afterRecRow[8])).toBe(5000);

    // Pastikan batalCatatMeter memakai tarif beku 0 (bukan fallback getTarifDefault) saat totalTagihan = 0
    shCust.getRange(cIdx + 1, 4).setValue(0);
    shInput.getRange(mIdx + 1, 6).setValue(0);
    shInput.getRange(mIdx + 1, 7).setValue(0);
    shInput.getRange(mIdx + 1, 8).setValue(0);
    shInput.getRange(mIdx + 1, 9).setValue(0);
    const rstRes = env.invokePost('resetMeter', {
      id: 'Z000',
      periode: 'Desember 2026',
      actionId: 'RST-Z000-1',
      alasan: 'Koreksi pencatatan meter gratis'
    }, adminToken);
    expect(rstRes.success).toBe(true);
    expect(shInput.getRange(mIdx + 1, 4).getValue()).toBe('');
  });

  it('36. Audit Mendalam Putaran 3: bekukanTarifBarisTercatat_ & migrasiV2 pertahankan tarif 0 eksplisit tanpa menimpa sel kosong/boolean', () => {
    const env = createBootstrappedEnv();
    const { token: adminToken } = env.loginAs('admin', 'AdminPass#123');
    const shInput = env.ss.getSheetByName('INPUT METER')!;
    const shSetting = env.ss.getSheetByName('SETTING')!;

    // Set tarifDefault awal ke 19000
    shSetting.getRange('B1').setValue(19000);

    // Tambah 4 pelanggan tercatat dengan kondisi kolom F berbeda
    const ids = ['T001', 'T002', 'T003', 'T004'];
    ids.forEach((id, idx) => {
      env.invokePost('addCustomer', {
        id,
        nama: `Pelanggan Uji ${idx + 1}`,
        meterAwal: 10,
        tunggakan: 0
      }, adminToken);
      env.invokePost('saveMeter', {
        id,
        meterKini: 20,
        periode: 'Desember 2026',
        actionId: `MTR-${id}-1`
      }, adminToken);
    });

    const getRowById = (id: string) =>
      shInput.getDataRange().getValues().findIndex((r: unknown[]) => String(r[0]) === id) + 1;

    const rZero = getRowById('T001');
    const rValid = getRowById('T002');
    const rBlank = getRowById('T003');
    const rBool = getRowById('T004');

    shInput.getRange(rZero, 6).setValue(0);
    shInput.getRange(rValid, 6).setValue(18500);
    shInput.getRange(rBlank, 6).setValue('');
    shInput.getRange(rBool, 6).setValue(false);

    // Ubah tarifDefault lewat updateSettings (memicu bekukanTarifBarisTercatat_)
    const updRes = env.invokePost('updateSettings', {
      settings: { tarifDefault: 22000 },
      alasan: 'Uji pembekuan tarif putaran 3'
    }, adminToken);
    expect(updRes.success).toBe(true);

    expect(shInput.getRange(rZero, 6).getValue()).toBe(0);
    expect(shInput.getRange(rValid, 6).getValue()).toBe(18500);
    expect(shInput.getRange(rBlank, 6).getValue()).toBe(19000);
    expect(shInput.getRange(rBool, 6).getValue()).toBe(19000);

    // Uji migrasiV2 saat kolom F masih berbentuk formula yang mengevaluasi ke 0 vs kosong
    shSetting.getRange('B1').setValue(19000);
    shInput.getRange(rZero, 6).setFormula('=IF(TRUE;0;19000)');
    shInput.getRange(rZero, 6).setValue(0);
    shInput.getRange(rBlank, 6).setFormula('=IF(TRUE;"";19000)');
    shInput.getRange(rBlank, 6).setValue('');
    // Pastikan migrasiV2 menganggap formula tetap ada pada mock sheet jika setFormula tidak menimpa value
    shInput.getRange(rZero, 6).setFormula('=0');
    shInput.getRange(rBlank, 6).setFormula('=""');
    const migRes = env.ctx.migrasiV2(false);
    expect(migRes.success).toBe(true);
    expect(shInput.getRange(rZero, 6).getValue()).toBe(0);
    expect(shInput.getRange(rBlank, 6).getValue()).toBe(19000);
  });
});

describe('Offline Sync Concurrency & Resilience Suite (8 Pengujian A-H)', () => {
  let storageData: Map<string, string>;
  let throwQuotaOnSave = false;
  let dispatchedEvents: string[];
  let onlineFlag = true;

  beforeEach(() => {
    storageData = new Map();
    throwQuotaOnSave = false;
    dispatchedEvents = [];
    onlineFlag = true;
    setWritesBlockedByApiVersion(false);
    setOfflineContext({ username: 'petugas1', periode: 'Desember 2026' });

    const localStorageMock = {
      getItem: (key: string) => (storageData.has(key) ? storageData.get(key)! : null),
      setItem: (key: string, value: string) => {
        if (throwQuotaOnSave && key === 'air_system_offline_queue_v1' && value.includes('data:image/')) {
          const err = new Error('QuotaExceededError');
          (err as any).name = 'QuotaExceededError';
          throw err;
        }
        storageData.set(key, String(value));
      },
      removeItem: (key: string) => {
        storageData.delete(key);
      },
      clear: () => storageData.clear()
    };

    const windowMock = {
      dispatchEvent: (evt: Event) => {
        dispatchedEvents.push(evt.type);
        return true;
      },
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    vi.stubGlobal('localStorage', localStorageMock);
    vi.stubGlobal('window', windowMock);
    vi.stubGlobal('navigator', {
      get onLine() {
        return onlineFlag;
      }
    });
  });

  afterEach(() => {
    clearOfflineQueue(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function installMockWebLocks() {
    const chains = new Map<string, Promise<unknown>>();
    let maxConcurrent = 0;
    let activeCount = 0;
    const request = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      const prev = chains.get(name) || Promise.resolve();
      let release!: () => void;
      const current = new Promise<void>(resolve => {
        release = resolve;
      });
      chains.set(name, prev.then(() => current));
      await prev;
      activeCount++;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      try {
        return await fn();
      } finally {
        activeCount--;
        release();
      }
    };
    vi.stubGlobal('navigator', {
      get onLine() {
        return onlineFlag;
      },
      locks: { request }
    });
    return { getMaxConcurrent: () => maxConcurrent };
  }

  it('A — Web Locks mutual exclusion: 2 flushOfflineActions paralel tidak melakukan fetch ganda', async () => {
    const lockStats = installMockWebLocks();
    saveOfflineQueue([
      { id: 'q-a1', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'saveMeter', id: 'P001', meterKini: 12 } }
    ]);

    let fetchCount = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      fetchCount++;
      await new Promise(r => setTimeout(r, 25));
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }));

    const [r1, r2] = await Promise.all([
      flushOfflineActions(VALID_GAS_URL, 'tok-a'),
      flushOfflineActions(VALID_GAS_URL, 'tok-a')
    ]);
    expect(fetchCount).toBe(1);
    expect(r1 + r2).toBe(2); // keduanya menunggu promise activeFlush yang sama (nilai return = 1)
    expect(lockStats.getMaxConcurrent()).toBe(1);
    expect(loadOfflineQueue().length).toBe(0);
  });

  it('B — Concurrent enqueue: 2 sendOrQueueActionWithResult offline paralel menyimpan keduanya tanpa lost update', async () => {
    installMockWebLocks();
    onlineFlag = false;

    const [res1, res2] = await Promise.all([
      sendOrQueueActionWithResult(VALID_GAS_URL, 'tok-b', { action: 'processPayment', idPelanggan: 'P001', jumlahBayar: 10000, noTransaksi: 'TRX-B-00001' }),
      sendOrQueueActionWithResult(VALID_GAS_URL, 'tok-b', { action: 'processPayment', idPelanggan: 'P002', jumlahBayar: 20000, noTransaksi: 'TRX-B-00002' })
    ]);

    expect(res1.status).toBe('queued');
    expect(res2.status).toBe('queued');
    const q = loadOfflineQueue();
    expect(q.length).toBe(2);
    expect(q.map(i => i.payload.noTransaksi).sort()).toEqual(['TRX-B-00001', 'TRX-B-00002']);
  });

  it('C — Enqueue saat flush berlangsung: item baru tidak hilang saat flush lama selesai', async () => {
    installMockWebLocks();
    saveOfflineQueue([
      { id: 'q-c1', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-C-00001' } }
    ]);

    let releaseFetch!: () => void;
    let fetchStarted!: () => void;
    const startedPromise = new Promise<void>(r => { fetchStarted = r; });

    vi.stubGlobal('fetch', vi.fn(async () => {
      fetchStarted();
      await new Promise<void>(r => { releaseFetch = r; });
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }));

    const flushPromise = flushOfflineActions(VALID_GAS_URL, 'tok-c');
    await startedPromise;

    // Enqueue item baru di tengah fetch flush
    onlineFlag = false;
    const enqRes = await sendOrQueueActionWithResult(VALID_GAS_URL, 'tok-c', {
      action: 'processPayment',
      noTransaksi: 'TRX-C-00002'
    });
    expect(enqRes.status).toBe('queued');

    onlineFlag = true;
    releaseFetch();
    const synced = await flushPromise;
    expect(synced).toBe(1);

    const remaining = loadOfflineQueue();
    expect(remaining.length).toBe(1);
    expect(remaining[0].payload.noTransaksi).toBe('TRX-C-00002');
  });

  it('D — Clear saat flush berlangsung: clearOfflineQueue() bersih tanpa error atau menghidupkan ulang item terhapus', async () => {
    saveOfflineQueue([
      { id: 'q-d1', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-D-00001' } },
      { id: 'q-d2', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-D-00002' } }
    ]);

    let releaseFetch!: () => void;
    let fetchStarted!: () => void;
    const startedPromise = new Promise<void>(r => { fetchStarted = r; });

    vi.stubGlobal('fetch', vi.fn(async () => {
      fetchStarted();
      await new Promise<void>(r => { releaseFetch = r; });
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }));

    const flushPromise = flushOfflineActions(VALID_GAS_URL, 'tok-d');
    await startedPromise;

    clearOfflineQueue(true);
    expect(loadOfflineQueue().length).toBe(0);

    releaseFetch();
    await expect(flushPromise).resolves.toBeGreaterThanOrEqual(0);
    // Item kedua sudah dihapus dan tidak boleh dihidupkan ulang
    const after = loadOfflineQueue();
    expect(after.length).toBe(0);
  });

  it('E — Ganti akun saat flush berlangsung: menghentikan sisa antrean user lama', async () => {
    saveOfflineQueue([
      { id: 'q-e1', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-E-00001' } },
      { id: 'q-e2', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-E-00002' } }
    ]);

    let fetchCount = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      fetchCount++;
      // Simulasikan ganti akun tepat saat respons item pertama datang
      setOfflineContext({ username: 'petugas2' });
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }));

    const synced = await flushOfflineActions(VALID_GAS_URL, 'tok-e');
    expect(synced).toBe(1);
    expect(fetchCount).toBe(1);
    const remaining = loadOfflineQueue();
    expect(remaining.length).toBe(1);
    expect(remaining[0].id).toBe('q-e2');
  });

  it('F — Token kedaluwarsa (authRequired) saat flush berlangsung: stop loop, simpan antrean, tanpa dead-letter', async () => {
    saveOfflineQueue([
      { id: 'q-f1', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-F-00001' } },
      { id: 'q-f2', createdAt: new Date().toISOString(), username: 'petugas1', payload: { action: 'processPayment', noTransaksi: 'TRX-F-00002' } }
    ]);

    let fetchCount = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      fetchCount++;
      return { ok: true, status: 200, json: async () => ({ success: false, authRequired: true, message: 'Token expired' }) } as Response;
    }));

    const synced = await flushOfflineActions(VALID_GAS_URL, 'tok-expired');
    expect(synced).toBe(0);
    expect(fetchCount).toBe(1);
    expect(loadOfflineQueue().length).toBe(2);
    expect(loadDeadLetters().length).toBe(0);
    expect(dispatchedEvents).toContain('auth-expired');
  });

  it('G — Rotasi item bermasalah saat flush: gagal retryable 3x diputar ke belakang sehingga item sehat terkirim', async () => {
    saveOfflineQueue([
      {
        id: 'q-g-bad',
        createdAt: new Date().toISOString(),
        username: 'petugas1',
        retryableCount: MAX_RETRYABLE_BEFORE_ROTATE - 1,
        payload: { action: 'processPayment', noTransaksi: 'TRX-G-BAD001' }
      },
      {
        id: 'q-g-good',
        createdAt: new Date().toISOString(),
        username: 'petugas1',
        payload: { action: 'processPayment', noTransaksi: 'TRX-G-GOOD01' }
      }
    ]);

    const sentIds: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      sentIds.push(parsed.noTransaksi);
      if (parsed.noTransaksi === 'TRX-G-BAD001') {
        return { ok: true, status: 200, json: async () => ({ success: false, retryable: true, message: 'Lock timeout' }) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }));

    const synced = await flushOfflineActions(VALID_GAS_URL, 'tok-g');
    expect(synced).toBe(1);
    expect(sentIds).toEqual(['TRX-G-BAD001', 'TRX-G-GOOD01']);

    const remaining = loadOfflineQueue();
    expect(remaining.length).toBe(1);
    expect(remaining[0].id).toBe('q-g-bad');
    expect(remaining[0].retryableCount).toBe(MAX_RETRYABLE_BEFORE_ROTATE);
  });

  it('H — QuotaExceededError saat enqueue foto: melepas foto dan tetap menyimpan payload meter ke antrean', async () => {
    onlineFlag = false;
    throwQuotaOnSave = true;

    const res = await sendOrQueueActionWithResult(VALID_GAS_URL, 'tok-h', {
      action: 'saveMeter',
      id: 'P009',
      meterKini: 123,
      fotoMeter: VALID_PNG_DATA_URL
    });

    expect(res.status).toBe('queued');
    expect(res.queued).toBe(true);
    expect(res.photoDropped).toBe(true);
    expect(res.code).toBe('PHOTO_DROPPED');

    const q = loadOfflineQueue();
    expect(q.length).toBe(1);
    expect(q[0].payload.id).toBe('P009');
    expect(q[0].payload.meterKini).toBe(123);
    expect(q[0].payload.fotoMeter).toBeUndefined();
    expect(dispatchedEvents).toContain('offline-storage-full');
  });

  it('I — Guard snapshot frontend: menolak snapshotUnstable:true dan code SNAPSHOT_UNSTABLE, menerima snapshot stabil', () => {
    expect(isSnapshotUnstableResponse({ status: 'success', dataVersion: 5, customers: [] })).toBe(false);
    expect(canApplySnapshotResponse({ status: 'success', dataVersion: 5, customers: [] })).toBe(true);

    expect(isSnapshotUnstableResponse({ status: 'success', snapshotUnstable: true, dataVersion: 6, customers: [{ id: 'X' }] })).toBe(true);
    expect(canApplySnapshotResponse({ status: 'success', snapshotUnstable: true, dataVersion: 6, customers: [{ id: 'X' }] })).toBe(false);

    expect(isSnapshotUnstableResponse({ status: 'error', success: false, retryable: true, code: 'SNAPSHOT_UNSTABLE' })).toBe(true);
    expect(canApplySnapshotResponse({ status: 'error', success: false, retryable: true, code: 'SNAPSHOT_UNSTABLE' })).toBe(false);

    expect(isSnapshotUnstableResponse({ status: 'error', message: 'Network error' })).toBe(false);
    expect(canApplySnapshotResponse({ status: 'error', message: 'Network error' })).toBe(false);
    expect(canApplySnapshotResponse(null)).toBe(false);
    expect(canApplySnapshotResponse(undefined)).toBe(false);
  });
});
