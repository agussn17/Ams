/// <reference types="node" />
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGasMockRuntime, GasMockEnv } from './gasMockRuntime';
import {
  clearOfflineQueue,
  flushOfflineActions,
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
});
