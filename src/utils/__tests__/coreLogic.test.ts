import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractDriveFileId, formatPeriode, formatTanggal, isSafeMeterPhotoRef, isValidGasWebAppUrl } from '../formatters';
import { hashPasswordLocal, hashPasswordSha256, validateNewPassword, verifyLocalUserPassword } from '../auth';
import { periodNameToKey, reconstructReportForMonthKey, shiftMonthKey } from '../periodReports';
import {
  clearOfflineDeadLetters,
  clearOfflineQueue,
  loadDeadLetters,
  loadOfflineQueue,
  OfflinePhotoWarningDetail,
  OfflineStorageFullDetail,
  sendOrQueueAction,
  setOfflineContext,
  setWritesBlockedByApiVersion
} from '../offlineSync';
import { parseBulkCustomersText, parseIndonesianNumber } from '../bulkParser';
import type { AppUser, Customer, MeterRecord, PaymentTransaction, SystemSettings } from '../../types';

describe('formatters', () => {
  it('formatPeriode converts YYYY-MM to Indonesian month year', () => {
    expect(formatPeriode('2026-12')).toBe('Desember 2026');
  });

  it('formatPeriode converts UTC ISO timestamp using Asia/Jakarta timezone', () => {
    expect(formatPeriode('2026-11-30T17:00:00.000Z')).toBe('Desember 2026');
  });

  it('formatTanggal normalizes DD/MM/YYYY HH:mm to YYYY-MM-DD HH:mm:ss', () => {
    expect(formatTanggal('10/12/2026 21:26')).toBe('2026-12-10 21:26:00');
  });

  it('formatTanggal rejects invalid calendar dates like February 31', () => {
    expect(formatTanggal('2026-02-31')).toBe('');
    expect(formatTanggal('31/02/2026 10:00')).toBe('');
  });
});

describe('auth', () => {
  const baseUser: AppUser = {
    id: 'U001',
    username: 'budi',
    role: 'petugas',
    namaLengkap: 'Budi Santoso'
  };

  it('verifies prefixed sha256: hash accurately', async () => {
    const hash = await hashPasswordSha256('Rahasia123');
    const userWithHash: AppUser = { ...baseUser, passwordHash: hash };

    expect(await verifyLocalUserPassword('Rahasia123', userWithHash)).toBe(true);
    expect(await verifyLocalUserPassword('Salah123', userWithHash)).toBe(false);
  });

  it('verifies bare 64-character hex sha256 hash accurately', async () => {
    const prefixed = await hashPasswordSha256('PasswordKuat88');
    const bareHex = prefixed.replace(/^sha256:/i, '').toUpperCase();
    const userWithBareHex: AppUser = { ...baseUser, passwordHash: bareHex };

    expect(await verifyLocalUserPassword('PasswordKuat88', userWithBareHex)).toBe(true);
    expect(await verifyLocalUserPassword('PasswordSalah', userWithBareHex)).toBe(false);
  });

  it('hashes and verifies pbkdf2_v1 password hash and rejects plaintext passwords', async () => {
    const hash = await hashPasswordLocal('RahasiaPBKDF2!');
    expect(hash.startsWith('pbkdf2_v1$100000$')).toBe(true);
    const userWithPbkdf2: AppUser = { ...baseUser, passwordHash: hash };

    expect(await verifyLocalUserPassword('RahasiaPBKDF2!', userWithPbkdf2)).toBe(true);
    expect(await verifyLocalUserPassword('SalahPassword!', userWithPbkdf2)).toBe(false);

    const userWithPlaintext: AppUser = { ...baseUser, passwordHash: 'RahasiaPBKDF2!' };
    expect(await verifyLocalUserPassword('RahasiaPBKDF2!', userWithPlaintext)).toBe(false);
  });

  it('validateNewPassword rejects short passwords and username matches', () => {
    expect(validateNewPassword('1234567', 'budi').ok).toBe(false);
    expect(validateNewPassword('budisantoso', 'budisantoso').ok).toBe(false);
    expect(validateNewPassword('AmanBanget123', 'budi').ok).toBe(true);
  });
});

describe('periodReports', () => {
  it('periodNameToKey converts Indonesian period label to YYYY-MM', () => {
    expect(periodNameToKey('Desember 2026')).toBe('2026-12');
  });

  it('shiftMonthKey handles year rollover backwards', () => {
    expect(shiftMonthKey('2026-01', -1)).toBe('2025-12');
  });

  it('reconstructReportForMonthKey recalculates terbayar and sisaTagihan from month transactions', () => {
    const settings: SystemSettings = {
      tarifDefault: 19000,
      namaUsaha: 'Air Bersih Test',
      periodeAktif: 'Januari 2027',
      alamatUsaha: 'Jl. Uji No. 1',
      kontakHp: '08123456789',
      catatanStruk: 'Terima kasih',
      namaBankRek: 'Tunai'
    };

    const customers: Customer[] = [
      { id: 'A001', nama: 'Ani', meterAwal: 120, tunggakan: 50000, status: 'BELUM LUNAS' }
    ];

    const meterRecords: MeterRecord[] = [
      {
        id: 'A001',
        nama: 'Ani',
        meterLalu: 120,
        meterKini: 120,
        pemakaian: 0,
        tarif: 19000,
        biayaAir: 0,
        tunggakanLalu: 50000,
        totalTagihan: 50000,
        status: 'BELUM LUNAS',
        terbayar: 0,
        sisaTagihan: 50000,
        isRecorded: false
      }
    ];

    const transactions: PaymentTransaction[] = [
      {
        noTransaksi: 'TRX-202612-001',
        tanggal: '2026-12-05 10:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Ani',
        totalTagihan: 150000,
        jumlahBayar: 60000,
        sisaTunggakan: 90000,
        statusPembayaran: 'CICILAN',
        keterangan: 'Cicilan 1',
        metode: 'Tunai',
        kasir: 'Petugas'
      },
      {
        noTransaksi: 'TRX-202612-002',
        tanggal: '2026-12-20 14:30:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Ani',
        totalTagihan: 90000,
        jumlahBayar: 40000,
        sisaTunggakan: 50000,
        statusPembayaran: 'CICILAN',
        keterangan: 'Cicilan 2',
        metode: 'Transfer',
        kasir: 'Petugas'
      },
      {
        noTransaksi: 'TRX-202612-003',
        tanggal: '2026-12-22 09:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Ani',
        totalTagihan: 50000,
        jumlahBayar: 20000,
        sisaTunggakan: 30000,
        statusPembayaran: 'CICILAN',
        keterangan: 'Dibatalkan',
        metode: 'Tunai',
        kasir: 'Petugas',
        isCancelled: true
      }
    ];

    const report = reconstructReportForMonthKey('2026-12', settings, customers, meterRecords, transactions, true);
    const meterAni = report.meterRecords.find(m => m.id === 'A001');
    const custAni = report.customers.find(c => c.id === 'A001');

    expect(report.source).toBe('reconstructed');
    expect(report.periode).toBe('Desember 2026');
    expect(meterAni?.terbayar).toBe(100000);
    expect(meterAni?.sisaTagihan).toBe(50000);
    expect(meterAni?.status).toBe('BELUM LUNAS');
    expect(custAni?.tunggakan).toBe(50000);
  });
});

describe('URL & Drive photo validation', () => {
  it('isValidGasWebAppUrl allows only HTTPS GAS /exec URLs', () => {
    expect(isValidGasWebAppUrl('https://script.google.com/macros/s/AKfycb123456/exec')).toBe(true);
    expect(isValidGasWebAppUrl('https://script.googleusercontent.com/macros/echo/exec')).toBe(true);
    expect(isValidGasWebAppUrl('http://script.google.com/macros/s/AKfycb123456/exec')).toBe(false);
    expect(isValidGasWebAppUrl('https://example.com/macros/s/AKfycb123456/exec')).toBe(false);
    expect(isValidGasWebAppUrl('https://script.google.com/macros/s/AKfycb123456/dev')).toBe(false);
  });

  it('extractDriveFileId extracts IDs from Drive URLs and legacy drive: prefix', () => {
    expect(extractDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view')).toBe('1AbCdEfGhIjKlMnOpQrSt');
    expect(extractDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrSt')).toBe('1AbCdEfGhIjKlMnOpQrSt');
    expect(extractDriveFileId('drive:1AbCdEfGhIjKlMnOpQrSt')).toBe('1AbCdEfGhIjKlMnOpQrSt');
    expect(extractDriveFileId('https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view')).toBeUndefined();
  });

  it('isSafeMeterPhotoRef allows safe photo references and blocks javascript:/SVG data URLs', () => {
    expect(isSafeMeterPhotoRef('drive:1AbCdEfGhIjKlMnOpQrSt')).toBe('drive:1AbCdEfGhIjKlMnOpQrSt');
    expect(isSafeMeterPhotoRef('idb:A001-1734790000000-abc123')).toBe('idb:A001-1734790000000-abc123');
    expect(isSafeMeterPhotoRef('idb:bad key with spaces')).toBeUndefined();
    expect(isSafeMeterPhotoRef('idb:ab')).toBeUndefined();
    expect(isSafeMeterPhotoRef('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    expect(isSafeMeterPhotoRef('javascript:alert(1)')).toBeUndefined();
    expect(isSafeMeterPhotoRef('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeUndefined();
  });
});

describe('offlineSync', () => {
  const TEST_URL = 'https://script.google.com/macros/s/AKfycbTest123/exec';
  let store: Map<string, string>;
  let eventTarget: EventTarget;
  let throwQuotaOnLargeQueue: boolean;

  beforeEach(() => {
    store = new Map<string, string>();
    eventTarget = new EventTarget();
    throwQuotaOnLargeQueue = false;

    const mockLocalStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        if (throwQuotaOnLargeQueue && key === 'air_system_offline_queue_v1' && value.includes('fotoMeter')) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      }
    };

    const mockWindow = {
      addEventListener: eventTarget.addEventListener.bind(eventTarget),
      removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
      dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget)
    };

    vi.stubGlobal('localStorage', mockLocalStorage);
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('navigator', { onLine: true });

    setWritesBlockedByApiVersion(false);
    setOfflineContext({ username: 'petugas1', periode: 'Desember 2026' });
    clearOfflineQueue(false);
    clearOfflineDeadLetters();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('drops fotoMeter and dispatches offline-storage-full on QuotaExceededError', async () => {
    throwQuotaOnLargeQueue = true;
    vi.stubGlobal('navigator', { onLine: false });

    const events: OfflineStorageFullDetail[] = [];
    eventTarget.addEventListener('offline-storage-full', (e) => {
      events.push((e as CustomEvent<OfflineStorageFullDetail>).detail);
    });

    const ok = await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'A001',
      meterKini: 120,
      fotoMeter: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    });

    const queue = loadOfflineQueue();
    expect(ok).toBe(false);
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.fotoMeter).toBeUndefined();
    expect(events).toHaveLength(1);
    expect(events[0].droppedPhotoCustomerId).toBe('A001');
    expect(events[0].action).toBe('saveMeter');
  });

  it('moves permanently rejected actions into dead-letter storage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        success: false,
        code: 'OVERPAYMENT',
        message: 'Nominal melebihi tagihan.'
      })
    }));

    const ok = await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'processPayment',
      idPelanggan: 'A001',
      jumlahBayar: 999999
    });

    const dead = loadDeadLetters();
    expect(ok).toBe(false);
    expect(loadOfflineQueue()).toHaveLength(0);
    expect(dead).toHaveLength(1);
    expect(dead[0].action).toBe('processPayment');
    expect(dead[0].code).toBe('OVERPAYMENT');
    expect(dead[0].message).toBe('Nominal melebihi tagihan.');
  });

  it('dispatches offline-photo-warning when server response includes photoWarning', async () => {
    const warnings: OfflinePhotoWarningDetail[] = [];
    eventTarget.addEventListener('offline-photo-warning', (e) => {
      warnings.push((e as CustomEvent<OfflinePhotoWarningDetail>).detail);
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        success: true,
        photoWarning: 'Data meter tersimpan, tetapi foto gagal diunggah ke Google Drive.'
      })
    }));

    const ok = await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'A002',
      meterKini: 150
    });

    expect(ok).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].action).toBe('saveMeter');
    expect(warnings[0].id).toBe('A002');
    expect(warnings[0].message).toContain('foto gagal diunggah');
  });
});

describe('bulkParser', () => {
  it('parseIndonesianNumber parses Indonesian thousands, decimals, Rp prefix, negatives, and invalid values', () => {
    expect(parseIndonesianNumber('1.500.000', true)).toBe(1500000);
    expect(parseIndonesianNumber('Rp 50.000,-', true)).toBe(50000);
    expect(parseIndonesianNumber('125,5', false)).toBe(125.5);
    expect(parseIndonesianNumber('125.5 m³', false)).toBe(125.5);
    expect(parseIndonesianNumber('50,000', true)).toBe(50000);
    expect(parseIndonesianNumber('1.500.000,50', true)).toBe(1500000.5);
    expect(parseIndonesianNumber('-25.000', true)).toBe(-25000);
    expect(parseIndonesianNumber('abc', false)).toBeNull();
    expect(parseIndonesianNumber('12.34.56', false)).toBeNull();
    expect(parseIndonesianNumber('', true)).toBeNull();
  });

  it('parseBulkCustomersText supports Tab/pipe/semicolon separators, header skipping, duplicate ID detection, and replaceAll', () => {
    const existing: Customer[] = [
      { id: 'A001', nama: 'Pelanggan Lama', meterAwal: 100, tunggakan: 0, status: 'LUNAS' }
    ];

    const mixedInput = [
      'ID\tNama\tMeter Awal\tTunggakan',
      'A005\tBudi\t120,5\tRp 50.000',
      'Siti | 250 | -',
      'Joko; 300; 75.000',
      'A005\tDuplikat Budi\t10\t0',
      'A001\tBentrok Lama\t20\t0'
    ].join('\n');

    const normalRes = parseBulkCustomersText(mixedInput, existing, false);
    expect(normalRes.parsed).toEqual([
      {
        id: 'A005',
        nama: 'Budi',
        meterAwal: 120.5,
        tunggakan: 50000,
        status: 'BELUM LUNAS'
      },
      {
        id: 'A002',
        nama: 'Siti',
        meterAwal: 250,
        tunggakan: 0,
        status: 'LUNAS'
      },
      {
        id: 'A003',
        nama: 'Joko',
        meterAwal: 300,
        tunggakan: 75000,
        status: 'BELUM LUNAS'
      }
    ]);
    expect(normalRes.errors).toHaveLength(2);
    expect(normalRes.errors[0].message).toContain('duplikat');
    expect(normalRes.errors[1].message).toContain('sudah terdaftar');

    const replaceInput = [
      'Nama | Meter | Tunggakan',
      'Rina | 10 | 0',
      'A001 | Dedi | 50 | 10.000'
    ].join('\n');

    const replaceRes = parseBulkCustomersText(replaceInput, existing, true);
    expect(replaceRes.errors).toHaveLength(1);
    expect(replaceRes.errors[0].message).toContain('duplikat');
    expect(replaceRes.parsed).toEqual([
      { id: 'A001', nama: 'Rina', meterAwal: 10, tunggakan: 0, status: 'LUNAS' }
    ]);
  });
});
