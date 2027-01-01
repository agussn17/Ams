import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractDriveFileId, formatPeriode, formatTanggal, generateWhatsAppMessage, isFrozenMeterTarif, isSafeImageSrc, isSafeMeterPhotoRef, isValidGasWebAppUrl, resolveMeterTarif, sanitizeSpreadsheetFormulaValue } from '../formatters';
import { generateSetupGsCode } from '../appsScriptCode';
import { hashPasswordLocal, hashPasswordSha256, normalizeUserRole, validateNewPassword, verifyLocalUserPassword } from '../auth';
import { parseCashReconciliationInput, summarizeCashBreakdown } from '../../components/modals/CashReconciliationModal';
import { periodNameToKey, reconstructReportForMonthKey, shiftMonthKey } from '../periodReports';
import { buildAllPeriodsSummaryRows, buildTemplatePembayaranRows } from '../sheetGenerator';
import { isReconstructedSubtitle, resolvePrintRemainingBalance } from '../../components/modals/ReportPrintModal';
import { collectPaymentRevisionEntries, getMeterRevisionTypeMeta } from '../../components/modals/RevisionLogModal';
import { validateCustomerFormInput } from '../../components/views/DataPelangganView';
import { resolveReceiptMeterContext } from '../../components/views/RiwayatPembayaranView';
import { validateMeterReadingInput } from '../../components/views/InputMeterView';
import { validatePaymentAmount } from '../../components/views/PembayaranView';
import { validateSystemSettingsInput } from '../../components/views/SettingView';
import {
  classifyOfflineOwner,
  clearOfflineDeadLetters,
  clearOfflineQueue,
  exportDeadLettersJson,
  flushOfflineActions,
  formatDeadLetterSummary,
  getDeadLetterCountForCurrentUser,
  getDeadLettersForCurrentUser,
  getPendingOfflineCountForCurrentUser,
  getReferencedOfflinePhotoRefs,
  getUnownedOfflineQueueCount,
  hasAnyPendingOfflineActions,
  hasBlockingOfflineActions,
  hasPendingOfflineActions,
  isOfflinePhotoRefReferenced,
  HTTP_RETRY_BACKOFF_MS,
  loadDeadLetters,
  loadOfflineQueue,
  MAX_HTTP_4XX_ATTEMPTS,
  MAX_NON_JSON_ATTEMPTS,
  MAX_RETRYABLE_BEFORE_ROTATE,
  NON_JSON_BACKOFF_MS,
  OfflinePhotoWarningDetail,
  OfflineStorageFullDetail,
  readQueueAndDeadLetterPhotoRefsSafe,
  REQUIRED_API_VERSION,
  retryDeadLetterItem,
  saveOfflineQueue,
  sendOrQueueAction,
  sendOrQueueActionWithResult,
  setOfflineContext,
  setWritesBlockedByApiVersion
} from '../offlineSync';
import { cleanupOrphanOfflineMeterPhotos } from '../offlinePhotoStore';
import { clearPrivatePhotoCache, fetchPrivateMeterPhoto } from '../photoLoader';
import { parseBulkCustomersText, parseIndonesianNumber } from '../bulkParser';
import {
  applyAtomicPaymentMutationRollback,
  applySafeSaveMeterRollback,
  applySequentialMeterReset,
  applySequentialMeterRevision,
  applySequentialPaymentCancel,
  applySequentialPaymentRevision,
  BalanceDraftState,
  canSafePullAfterSkippedRollback,
  captureBalanceMutationSignature,
  computeRevisedMeterBilling,
  computeRevisedPaymentBalances,
  evaluateReplaceMasterRollbackAllowed,
  getUncommittedPaidDeltaForCustomer,
  isPaymentTxInFlight,
  isPullApplySafe,
  isSameActiveAsyncSession,
  mergeBulkAppendIntoDraft,
  parsePersistedSession,
  PendingOptimisticPayment,
  PERSISTED_SESSION_TTL_MS,
  persistSessionEnvelopeForUser,
  reconcileBalancesByCustomerAuthority,
  registerInFlightPayment,
  releaseInFlightPayment,
  releasePendingOptimisticPayment,
  removeAddedRecordsById,
  removeOptimisticTransactionById,
  resolveAdminWriteFeedback,
  resolveSaveMeterCommitAllowed,
  resolveTargetedRollbackStatus,
  restoreSingleEntityInList,
  restoreTransactionSnapshotInList,
  restoreUnrecordedTariffSnapshots,
  rollbackCustomerPaymentDelta,
  rollbackCustomerPaymentDeltaClamped,
  rollbackMeterRecordPaymentDelta,
  serializePersistedSession,
  shouldDeleteOrphanPhotoAfterRollback,
  shouldRollbackOptimisticPayment
} from '../../App';
import { resolveReportRecordRemainingBalance } from '../../components/views/LaporanView';
import type {
  AppUser,
  Customer,
  MeterRecord,
  MeterRevisionLog,
  PaymentRevisionLog,
  PaymentTransaction,
  SystemSettings
} from '../../types';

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

  it('hashPasswordLocal rejects instead of falling back to unsalted SHA-256 when Web Crypto is unavailable', async () => {
    const origCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
      writable: true
    });
    try {
      await expect(hashPasswordLocal('RahasiaTanpaCrypto!')).rejects.toThrow(/Web Crypto/i);
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: origCrypto,
        configurable: true,
        writable: true
      });
    }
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
    setOfflineContext({ username: 'petugas1', periode: 'Desember 2026', getActivePhotoRefs: undefined });
    clearOfflineQueue(false);
    clearOfflineDeadLetters(false);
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

  it('classifies queue ownership strictly and preserves other and unowned items on partial clear', () => {
    expect(classifyOfflineOwner('petugas1', 'petugas1')).toBe('current');
    expect(classifyOfflineOwner('PETUGAS1', ' petugas1 ')).toBe('current');
    expect(classifyOfflineOwner('petugas1', 'admin1')).toBe('other');
    expect(classifyOfflineOwner('petugas1', '')).toBe('other');
    expect(classifyOfflineOwner(undefined, 'petugas1')).toBe('unowned');
    expect(classifyOfflineOwner('   ', 'petugas1')).toBe('unowned');
    expect(classifyOfflineOwner('', '')).toBe('unowned');

    saveOfflineQueue([
      { id: 'q1', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A001' } },
      { id: 'q2', createdAt: '2026-12-01T00:01:00Z', username: 'admin1', payload: { action: 'saveMeter', id: 'A002' } },
      { id: 'q3', createdAt: '2026-12-01T00:02:00Z', payload: { action: 'saveMeter', id: 'A003' } }
    ]);

    expect(getPendingOfflineCountForCurrentUser()).toBe(1);
    expect(getUnownedOfflineQueueCount()).toBe(1);
    expect(hasPendingOfflineActions()).toBe(true);
    expect(hasAnyPendingOfflineActions()).toBe(true);

    setOfflineContext({ username: undefined });
    expect(getPendingOfflineCountForCurrentUser()).toBe(0);
    expect(hasPendingOfflineActions()).toBe(false);
    expect(hasAnyPendingOfflineActions()).toBe(true);
    clearOfflineQueue(true);
    expect(loadOfflineQueue()).toHaveLength(3);

    setOfflineContext({ username: 'petugas1' });
    clearOfflineQueue(true);
    expect(loadOfflineQueue().map(i => i.id)).toEqual(['q2', 'q3']);
  });

  it('does not send unowned or other-account queue items during flushOfflineActions', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ success: true })
    });
    vi.stubGlobal('fetch', fetchMock);

    saveOfflineQueue([
      { id: 'q-other', createdAt: '2026-12-01T00:00:00Z', username: 'admin1', payload: { action: 'saveMeter', id: 'A001' } },
      { id: 'q-unowned', createdAt: '2026-12-01T00:01:00Z', payload: { action: 'saveMeter', id: 'A002' } },
      { id: 'q-mine', createdAt: '2026-12-01T00:02:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A003' } }
    ]);

    const synced = await flushOfflineActions(TEST_URL, 'tok-petugas1');
    expect(synced).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const bodySent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(bodySent.id).toBe('A003');
    expect(loadOfflineQueue().map(i => i.id)).toEqual(['q-other', 'q-unowned']);
  });

  it('applies backoff and moves SyntaxError items to dead-letter after max retries to unblock FIFO queue', async () => {
    vi.useFakeTimers();
    const baseTime = new Date('2026-12-22T12:00:00.000Z').getTime();
    vi.setSystemTime(baseTime);

    try {
      const fetchMock = vi.fn().mockImplementation(async (_url: string, init: any) => {
        const body = JSON.parse(init.body);
        if (body.id === 'BAD') {
          return {
            json: async () => {
              throw new SyntaxError('Unexpected token < in JSON');
            }
          };
        }
        return { json: async () => ({ success: true }) };
      });
      vi.stubGlobal('fetch', fetchMock);

      saveOfflineQueue([
        { id: 'q-bad', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'BAD' }, attempts: 0 },
        { id: 'q-good', createdAt: '2026-12-01T00:01:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'GOOD' }, attempts: 0 }
      ]);

      let now = baseTime;
      for (let attempt = 1; attempt < MAX_NON_JSON_ATTEMPTS; attempt++) {
        await flushOfflineActions(TEST_URL, 'tok-123');
        const badItem = loadOfflineQueue().find(i => i.id === 'q-bad');
        expect(badItem?.attempts).toBe(attempt);
        expect(badItem?.nextRetryAt).toBeDefined();

        // Calling again before backoff expires should NOT call fetch
        const callsBefore = fetchMock.mock.calls.length;
        await flushOfflineActions(TEST_URL, 'tok-123');
        expect(fetchMock.mock.calls.length).toBe(callsBefore);

        now += NON_JSON_BACKOFF_MS[Math.min(attempt - 1, NON_JSON_BACKOFF_MS.length - 1)] + 1000;
        vi.setSystemTime(now);
      }

      const synced = await flushOfflineActions(TEST_URL, 'tok-123');
      expect(synced).toBe(1);
      expect(loadOfflineQueue()).toHaveLength(0);
      const dead = loadDeadLetters();
      expect(dead).toHaveLength(1);
      expect(dead[0].code).toBe('NON_JSON_MAX_RETRIES');
      expect(dead[0].username).toBe('petugas1');
      expect(dead[0].payload.id).toBe('BAD');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never increments attempts or moves network errors into dead-letter', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    saveOfflineQueue([
      { id: 'q-net', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'processPayment', idPelanggan: 'A001' }, attempts: 0 }
    ]);

    const synced = await flushOfflineActions(TEST_URL, 'tok-123');
    expect(synced).toBe(0);
    expect(loadDeadLetters()).toHaveLength(0);
    const remaining = loadOfflineQueue();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].attempts).toBe(0);
    expect(remaining[0].nextRetryAt).toBeUndefined();
  });

  it('preserves original item.username in dead-letter even if context changes mid-fetch and filters counts per user', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      // Simulate user switching account while request is in-flight
      setOfflineContext({ username: 'admin1' });
      return {
        json: async () => ({
          success: false,
          code: 'INVALID_METER',
          message: 'Meter tidak valid.'
        })
      };
    }));

    saveOfflineQueue([
      { id: 'q-p1', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A001' } }
    ]);

    await flushOfflineActions(TEST_URL, 'tok-p1');
    const dead = loadDeadLetters();
    expect(dead).toHaveLength(1);
    expect(dead[0].username).toBe('petugas1');

    // Currently switched to admin1
    expect(getDeadLetterCountForCurrentUser()).toBe(0);
    setOfflineContext({ username: 'petugas1' });
    expect(getDeadLetterCountForCurrentUser()).toBe(1);

    // Clearing as admin1 must NOT remove petugas1's dead-letter
    setOfflineContext({ username: 'admin1' });
    clearOfflineDeadLetters(true);
    expect(loadDeadLetters()).toHaveLength(1);

    // Clearing as petugas1 removes only petugas1's dead-letter
    setOfflineContext({ username: 'petugas1' });
    clearOfflineDeadLetters(true);
    expect(loadDeadLetters()).toHaveLength(0);
  });

  it('keeps item in QUEUE_KEY and halts FIFO if dead-letter cannot be persisted on QuotaExceededError', async () => {
    const quotaEvents: OfflineStorageFullDetail[] = [];
    eventTarget.addEventListener('offline-storage-full', (e) => {
      quotaEvents.push((e as CustomEvent<OfflineStorageFullDetail>).detail);
    });

    const failingStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        if (key === 'air_system_offline_dead_v1') {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); }
    };
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.id === 'A009') {
        return { json: async () => ({ success: false, code: 'PERM_ERR', message: 'Ditolak permanen.' }) };
      }
      return { json: async () => ({ success: true }) };
    });
    vi.stubGlobal('localStorage', failingStorage);
    vi.stubGlobal('fetch', fetchMock);

    saveOfflineQueue([
      { id: 'q-dead-fail', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A009', meterKini: 222 } },
      { id: 'q-after', createdAt: '2026-12-01T00:01:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A010', meterKini: 333 } }
    ]);

    const synced = await flushOfflineActions(TEST_URL, 'tok-123');
    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const remaining = loadOfflineQueue();
    expect(remaining.map(i => i.id)).toEqual(['q-dead-fail', 'q-after']);
    expect(remaining[0].username).toBe('petugas1');
    expect(remaining[0].payload.meterKini).toBe(222);
    expect(quotaEvents.length).toBeGreaterThanOrEqual(1);
    expect(quotaEvents[0].message).toContain('gagal disimpan');
  });

  it('keeps NON_JSON_MAX_RETRIES item in QUEUE_KEY and halts FIFO if dead-letter save fails', async () => {
    const quotaEvents: OfflineStorageFullDetail[] = [];
    eventTarget.addEventListener('offline-storage-full', (e) => {
      quotaEvents.push((e as CustomEvent<OfflineStorageFullDetail>).detail);
    });

    const failingStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        if (key === 'air_system_offline_dead_v1') {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); }
    };
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.id === 'BAD-HTML') {
        return {
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          }
        };
      }
      return { json: async () => ({ success: true }) };
    });
    vi.stubGlobal('localStorage', failingStorage);
    vi.stubGlobal('fetch', fetchMock);

    saveOfflineQueue([
      {
        id: 'q-bad-html',
        createdAt: '2026-12-01T00:00:00Z',
        username: 'petugas1',
        attempts: MAX_NON_JSON_ATTEMPTS - 1,
        payload: { action: 'saveMeter', id: 'BAD-HTML', meterKini: 145 }
      },
      {
        id: 'q-next',
        createdAt: '2026-12-01T00:01:00Z',
        username: 'petugas1',
        attempts: 0,
        payload: { action: 'saveMeter', id: 'GOOD-NEXT', meterKini: 155 }
      }
    ]);

    const synced = await flushOfflineActions(TEST_URL, 'tok-123');
    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const remaining = loadOfflineQueue();
    expect(remaining.map(i => i.id)).toEqual(['q-bad-html', 'q-next']);
    expect(remaining[0].username).toBe('petugas1');
    expect(remaining[0].payload.meterKini).toBe(145);
    expect(quotaEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('clears dead-letters across all accounts on global reset clear and deletes only unreferenced photos', async () => {
    const deletedKeys: string[] = [];
    const mockIndexedDB = {
      open: () => {
        const openReq: any = {};
        queueMicrotask(() => {
          openReq.result = {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const tx: any = {
                objectStore: () => ({
                  delete: (k: string) => { deletedKeys.push(k); }
                })
              };
              queueMicrotask(() => { tx.oncomplete?.(); });
              return tx;
            }
          };
          openReq.onsuccess?.();
        });
        return openReq;
      }
    };
    vi.stubGlobal('indexedDB', mockIndexedDB);

    const refOrphanAdmin = 'A010-1734790000000-admin';
    const refSharedQueue = 'A011-1734790000000-shared';
    const refOrphanUnowned = 'A012-1734790000000-unowned';

    saveOfflineQueue([
      { id: 'q-keep', createdAt: '2026-12-01T00:00:00Z', username: 'kasir1', payload: { action: 'saveMeter', id: 'A011', fotoMeter: `idb:${refSharedQueue}` } }
    ]);
    store.set('air_system_offline_dead_v1', JSON.stringify([
      { action: 'saveMeter', message: 'Err 1', at: '2026-12-01T00:01:00Z', username: 'admin1', payload: { id: 'A010', fotoMeter: `idb:${refOrphanAdmin}` } },
      { action: 'saveMeter', message: 'Err 2', at: '2026-12-01T00:02:00Z', username: 'kasir1', payload: { id: 'A011', fotoMeter: `idb:${refSharedQueue}` } },
      { action: 'saveMeter', message: 'Err 3', at: '2026-12-01T00:03:00Z', payload: { id: 'A012', fotoMeter: `idb:${refOrphanUnowned}` } }
    ]));

    // Petugas biasa (default onlyCurrentUser = true) tidak boleh menghapus dead-letter akun lain / unowned.
    setOfflineContext({ username: 'petugas1' });
    clearOfflineDeadLetters(true);
    expect(loadDeadLetters()).toHaveLength(3);

    // Reset admin (onlyCurrentUser = false) menghapus seluruh dead-letter lintas akun & unowned.
    clearOfflineDeadLetters(false);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(loadDeadLetters()).toHaveLength(0);
    expect(deletedKeys).toContain(refOrphanAdmin);
    expect(deletedKeys).toContain(refOrphanUnowned);
    expect(deletedKeys).not.toContain(refSharedQueue);

    // Saat antrean global juga dibersihkan, referensi bersama pun ikut dihapus.
    clearOfflineQueue(false);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(loadOfflineQueue()).toHaveLength(0);
    expect(deletedKeys).toContain(refSharedQueue);
  });

  it('cleans up unreferenced external idb: photo on failed enqueue while preserving referenced or uncertain photos', async () => {
    const deletedKeys: string[] = [];
    const mockIndexedDB = {
      open: () => {
        const openReq: any = {};
        queueMicrotask(() => {
          openReq.result = {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const tx: any = {
                objectStore: () => ({
                  delete: (k: string) => { deletedKeys.push(k); }
                })
              };
              queueMicrotask(() => { tx.oncomplete?.(); });
              return tx;
            }
          };
          openReq.onsuccess?.();
        });
        return openReq;
      }
    };
    vi.stubGlobal('indexedDB', mockIndexedDB);
    vi.stubGlobal('navigator', { onLine: false });

    const quotaStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        if (key === 'air_system_offline_queue_v1') {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); }
    };
    vi.stubGlobal('localStorage', quotaStorage);

    const orphanKey = 'B001-1734790000000-orphan';
    const queueRefKey = 'B002-1734790000000-queue';
    const meterRefKey = 'B003-1734790000000-meter';
    const uncertainKey = 'B004-1734790000000-uncertain';

    // 1. Foto eksternal idb: tanpa referensi -> dihapus saat enqueue gagal.
    await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'B001',
      meterKini: 110,
      fotoMeter: `idb:${orphanKey}`
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(deletedKeys).toContain(orphanKey);

    // 2. Foto eksternal idb: yang masih direferensikan antrean akun lain -> tetap dipertahankan.
    store.set('air_system_offline_queue_v1', JSON.stringify([
      { id: 'q-other-photo', createdAt: '2026-12-01T00:00:00Z', username: 'admin1', payload: { action: 'saveMeter', id: 'B002', fotoMeter: `idb:${queueRefKey}` } }
    ]));
    await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'B002',
      meterKini: 120,
      fotoMeter: `idb:${queueRefKey}`
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(deletedKeys).not.toContain(queueRefKey);

    // 3. Foto eksternal idb: yang masih aktif di data meter (getActivePhotoRefs) -> tetap dipertahankan.
    setOfflineContext({
      username: 'petugas1',
      getActivePhotoRefs: () => [`idb:${meterRefKey}`]
    });
    await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'B003',
      meterKini: 130,
      fotoMeter: `idb:${meterRefKey}`
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(deletedKeys).not.toContain(meterRefKey);

    // 4. Status referensi tidak pasti (dead-letter korup) -> wajib dipertahankan.
    setOfflineContext({ username: 'petugas1', getActivePhotoRefs: undefined });
    store.set('air_system_offline_dead_v1', '{invalid-json');
    expect(isOfflinePhotoRefReferenced(`idb:${uncertainKey}`)).toBe(true);
    await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'B004',
      meterKini: 140,
      fotoMeter: `idb:${uncertainKey}`
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(deletedKeys).not.toContain(uncertainKey);
  });

  it('tracks referenced offline photo refs across queue and dead-letter for all accounts', () => {
    saveOfflineQueue([
      { id: 'q-p1', createdAt: '2026-12-01T00:00:00Z', username: 'petugas1', payload: { action: 'saveMeter', id: 'A001', fotoMeter: 'idb:A001-1734790000000-aaa' } },
      { id: 'q-un', createdAt: '2026-12-01T00:01:00Z', payload: { action: 'saveMeter', id: 'A002', fotoMeter: 'idb:A002-1734790000000-bbb' } }
    ]);
    store.set('air_system_offline_dead_v1', JSON.stringify([
      { action: 'saveMeter', message: 'Lonjakan', code: 'LONJAKAN', at: '2026-12-01T00:02:00Z', username: 'admin1', payload: { id: 'A003', fotoMeter: 'idb:A003-1734790000000-ccc' } }
    ]));

    const refs = getReferencedOfflinePhotoRefs();
    expect(refs.has('idb:A001-1734790000000-aaa')).toBe(true);
    expect(refs.has('idb:A002-1734790000000-bbb')).toBe(true);
    expect(refs.has('idb:A003-1734790000000-ccc')).toBe(true);
    expect(isOfflinePhotoRefReferenced('idb:A003-1734790000000-ccc')).toBe(true);
    expect(isOfflinePhotoRefReferenced('idb:A999-1734790000000-zzz')).toBe(false);
  });

  it('sendOrQueueActionWithResult returns synced on server success and keeps sendOrQueueAction true', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ success: true, dataVersion: 12 })
    }));

    const res = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-SYNC-1',
      idPelanggan: 'A001',
      jumlahBayar: 50000
    });
    expect(res).toEqual({ status: 'synced', ok: true, queued: false });

    const legacyOk = await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-SYNC-2',
      idPelanggan: 'A001',
      jumlahBayar: 50000
    });
    expect(legacyOk).toBe(true);
  });

  it('sendOrQueueActionWithResult returns queued when offline or connection drops mid-request', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const offlineRes = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-OFF-1',
      idPelanggan: 'A001',
      jumlahBayar: 40000
    });
    expect(offlineRes.status).toBe('queued');
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.queued).toBe(true);
    expect(loadOfflineQueue()).toHaveLength(1);
    expect(loadOfflineQueue()[0].payload.noTransaksi).toBe('TRX-OFF-1');

    // Online initially, fetch rejects mid-request -> queued and legacy returns false
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const dropRes = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-DROP-1',
      idPelanggan: 'A002',
      jumlahBayar: 30000
    });
    expect(dropRes.status).toBe('queued');
    expect(dropRes.queued).toBe(true);
    expect(dropRes.ok).toBe(false);

    const legacyDrop = await sendOrQueueAction(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-DROP-2',
      idPelanggan: 'A002',
      jumlahBayar: 30000
    });
    expect(legacyDrop).toBe(false);
    expect(loadOfflineQueue().map(i => i.payload.noTransaksi)).toEqual(['TRX-OFF-1', 'TRX-DROP-1', 'TRX-DROP-2']);
  });

  it('sendOrQueueActionWithResult reports queued with photoDropped when quota forces dropping fotoMeter', async () => {
    throwQuotaOnLargeQueue = true;
    vi.stubGlobal('navigator', { onLine: false });

    const res = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'A010',
      meterKini: 200,
      fotoMeter: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    });

    expect(res.status).toBe('queued');
    expect(res.ok).toBe(false);
    expect(res.queued).toBe(true);
    expect(res.photoDropped).toBe(true);
    expect(res.code).toBe('PHOTO_DROPPED');
    expect(loadOfflineQueue()).toHaveLength(1);
    expect(loadOfflineQueue()[0].payload.fotoMeter).toBeUndefined();
  });

  it('sendOrQueueActionWithResult returns rejected on permanent server rejection and records dead-letter', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        success: false,
        code: 'PERIOD_CLOSED',
        message: 'Periode sudah ditutup.'
      })
    }));

    const res = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-REJ-1',
      idPelanggan: 'A001',
      jumlahBayar: 50000
    });

    expect(res.status).toBe('rejected');
    expect(res.ok).toBe(false);
    expect(res.queued).toBe(false);
    expect(res.code).toBe('PERIOD_CLOSED');
    expect(res.message).toBe('Periode sudah ditutup.');
    expect(loadOfflineQueue()).toHaveLength(0);
    expect(loadDeadLetters()).toHaveLength(1);
    expect(loadDeadLetters()[0].payload.noTransaksi).toBe('TRX-REJ-1');
  });

  it('sendOrQueueActionWithResult returns failed with QUEUE_FULL when MAX_QUEUE_SIZE is reached', async () => {
    const events: OfflineStorageFullDetail[] = [];
    eventTarget.addEventListener('offline-storage-full', (e) => {
      events.push((e as CustomEvent<OfflineStorageFullDetail>).detail);
    });

    const fullQueue = Array.from({ length: 200 }, (_, i) => ({
      id: `q-full-${i}`,
      createdAt: '2026-12-01T00:00:00Z',
      username: 'petugas1',
      payload: { action: 'saveMeter', id: `C${i}` }
    }));
    saveOfflineQueue(fullQueue);
    vi.stubGlobal('navigator', { onLine: false });

    const res = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-FULL-1',
      idPelanggan: 'A001',
      jumlahBayar: 20000
    });

    expect(res.status).toBe('failed');
    expect(res.ok).toBe(false);
    expect(res.queued).toBe(false);
    expect(res.code).toBe('QUEUE_FULL');
    expect(loadOfflineQueue()).toHaveLength(200);
    expect(events).toHaveLength(1);
  });

  it('sendOrQueueActionWithResult returns failed on QuotaExceededError and non-quota storage errors', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const quotaEvents: OfflineStorageFullDetail[] = [];
    eventTarget.addEventListener('offline-storage-full', (e) => {
      quotaEvents.push((e as CustomEvent<OfflineStorageFullDetail>).detail);
    });

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string) => {
        if (key === 'air_system_offline_queue_v1') {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
      },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); }
    });

    const quotaRes = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-QUOTA-1',
      idPelanggan: 'A001',
      jumlahBayar: 25000
    });
    expect(quotaRes.status).toBe('failed');
    expect(quotaRes.queued).toBe(false);
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.code).toBe('STORAGE_WRITE_FAILED');
    expect(quotaEvents).toHaveLength(1);

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string) => {
        if (key === 'air_system_offline_queue_v1') {
          const err = new Error('Storage denied');
          err.name = 'SecurityError';
          throw err;
        }
      },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); }
    });

    const secRes = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'processPayment',
      noTransaksi: 'TRX-SEC-1',
      idPelanggan: 'A001',
      jumlahBayar: 25000
    });
    expect(secRes.status).toBe('failed');
    expect(secRes.queued).toBe(false);
    expect(secRes.ok).toBe(false);
    expect(secRes.code).toBe('STORAGE_WRITE_FAILED');
  });

  it('enqueues action BEFORE dispatching auth-expired on authRequired response', async () => {
    let queueLenAtAuthExpired = -1;
    eventTarget.addEventListener('auth-expired', () => {
      queueLenAtAuthExpired = loadOfflineQueue().length;
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        success: false,
        authRequired: true,
        message: 'Sesi telah kedaluwarsa.'
      })
    }));

    const res = await sendOrQueueActionWithResult(TEST_URL, 'tok-expired', {
      action: 'processPayment',
      noTransaksi: 'TRX-AUTH-1',
      idPelanggan: 'A001',
      jumlahBayar: 60000
    });

    expect(queueLenAtAuthExpired).toBe(1);
    expect(res.status).toBe('queued');
    expect(res.queued).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.authRequired).toBe(true);
    expect(loadOfflineQueue()[0].username).toBe('petugas1');
    expect(loadOfflineQueue()[0].payload.noTransaksi).toBe('TRX-AUTH-1');
  });

  it('returns failed for outdated backend API version and invalid URL without queuing', async () => {
    setWritesBlockedByApiVersion(true);
    const outdatedRes = await sendOrQueueActionWithResult(TEST_URL, 'tok-123', {
      action: 'saveMeter',
      id: 'A001',
      meterKini: 120
    });
    expect(outdatedRes.status).toBe('failed');
    expect(outdatedRes.code).toBe('API_VERSION_OUTDATED');
    expect(loadOfflineQueue()).toHaveLength(0);

    setWritesBlockedByApiVersion(false);
    const urlRes = await sendOrQueueActionWithResult('not-a-url', 'tok-123', {
      action: 'saveMeter',
      id: 'A001',
      meterKini: 120
    });
    expect(urlRes.status).toBe('failed');
    expect(urlRes.code).toBe('INVALID_URL');
    expect(loadOfflineQueue()).toHaveLength(0);
  });
});

describe('offlinePhotoStore cleanupOrphanOfflineMeterPhotos', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('deletes only old unreferenced photos while preserving active, recent, and legacy unparseable keys', async () => {
    const now = new Date('2026-12-22T12:30:00.000Z').getTime();
    vi.useFakeTimers();
    vi.setSystemTime(now);

    try {
      const oldTs = now - 60 * 60 * 1000; // 1 hour ago
      const recentTs = now - 2 * 60 * 1000; // 2 minutes ago (< 10 min grace)
      const data = new Map<string, string>([
        [`A001-${oldTs}-active`, 'data:image/jpeg;base64,a'],
        [`A002-${oldTs}-orphan`, 'data:image/jpeg;base64,b'],
        [`A003-${recentTs}-fresh`, 'data:image/jpeg;base64,c'],
        ['legacy-unparseable-key', 'data:image/jpeg;base64,d']
      ]);

      const mockIndexedDB = {
        open: () => {
          const openReq: any = {};
          queueMicrotask(() => {
            openReq.result = {
              objectStoreNames: { contains: () => true },
              close: () => {},
              transaction: () => {
                const tx: any = {
                  objectStore: () => ({
                    getAllKeys: () => {
                      const req: any = {};
                      queueMicrotask(() => {
                        req.result = Array.from(data.keys());
                        req.onsuccess?.();
                        tx.oncomplete?.();
                      });
                      return req;
                    },
                    delete: (k: string) => {
                      data.delete(k);
                    }
                  })
                };
                queueMicrotask(() => {
                  tx.oncomplete?.();
                });
                return tx;
              }
            };
            openReq.onsuccess?.();
          });
          return openReq;
        }
      };

      vi.stubGlobal('indexedDB', mockIndexedDB);

      const deleted = await cleanupOrphanOfflineMeterPhotos([`idb:A001-${oldTs}-active`]);
      expect(deleted).toBe(1);
      expect(data.has(`A002-${oldTs}-orphan`)).toBe(false);
      expect(data.has(`A001-${oldTs}-active`)).toBe(true);
      expect(data.has(`A003-${recentTs}-fresh`)).toBe(true);
      expect(data.has('legacy-unparseable-key')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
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

  it('rejects meterAwal exceeding 9.999.999 matching server MAX_METER_READING', () => {
    const res = parseBulkCustomersText('P900 | Terlalu Besar | 10000000 | 0', [], false);
    expect(res.parsed).toHaveLength(0);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].message).toContain('9.999.999');
  });
});

describe('B1-V03 optimistic payment rollback guards and delta helpers', () => {
  const baseCustomer: Customer = {
    id: 'A001',
    nama: 'Budi',
    meterAwal: 100,
    tunggakan: 50000,
    status: 'BELUM LUNAS'
  };

  const otherCustomer: Customer = {
    id: 'A002',
    nama: 'Siti',
    meterAwal: 200,
    tunggakan: 40000,
    status: 'BELUM LUNAS'
  };

  const baseMeter: MeterRecord = {
    id: 'A001',
    nama: 'Budi',
    meterLalu: 100,
    meterKini: 110,
    pemakaian: 10,
    tarif: 5000,
    biayaAir: 50000,
    tunggakanLalu: 0,
    totalTagihan: 50000,
    terbayar: 0,
    sisaTagihan: 50000,
    status: 'BELUM LUNAS',
    isRecorded: true,
    tanggalInput: '2026-12-23'
  };

  const makeTx = (overrides: Partial<PaymentTransaction> = {}): PaymentTransaction => ({
    noTransaksi: 'TRX-A',
    tanggal: '2026-12-23 10:00:00',
    idPelanggan: 'A001',
    namaPelanggan: 'Budi',
    totalTagihan: 50000,
    jumlahBayar: 30000,
    sisaTunggakan: 20000,
    keterangan: '',
    metode: 'TUNAI',
    kasir: 'Kasir 1',
    statusPembayaran: 'CICILAN',
    ...overrides
  });

  const makeEntry = (overrides: Partial<PendingOptimisticPayment> = {}): PendingOptimisticPayment => ({
    username: 'kasir1',
    applySeq: 3,
    targetUpper: 'A001',
    bayar: 30000,
    customerDelta: 30000,
    seenCommitted: false,
    ...overrides
  });

  it('allows rollback during microtask race when transactionsRef has not committed yet', () => {
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-MICROTASK',
        tracked: makeEntry({ seenCommitted: false }),
        activeUsername: 'Kasir1',
        currentApplySeq: 3,
        hasTxInCommittedState: false,
        isAlreadyRolledBack: false
      })
    ).toBe(true);
  });

  it('allows rollback after React commit when failed tx is still present, and skips if already removed or replaced', () => {
    // Committed and still present -> rollback allowed (e.g. server rejected after network wait)
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-NET-FAIL',
        tracked: makeEntry({ seenCommitted: true }),
        activeUsername: 'kasir1',
        currentApplySeq: 3,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: false
      })
    ).toBe(true);

    // Committed earlier, then removed/replaced by another operation -> skip rollback
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-REMOVED',
        tracked: makeEntry({ seenCommitted: true }),
        activeUsername: 'kasir1',
        currentApplySeq: 3,
        hasTxInCommittedState: false,
        isAlreadyRolledBack: false
      })
    ).toBe(false);

    // Already rolled back -> prevent double rollback
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-DUP',
        tracked: makeEntry({ seenCommitted: false }),
        activeUsername: 'kasir1',
        currentApplySeq: 3,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: true
      })
    ).toBe(false);
  });

  it('blocks rollback across account switch, logout, or server pull sync', () => {
    // Account switched
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-ACC',
        tracked: makeEntry({ username: 'kasir1' }),
        activeUsername: 'kasir2',
        currentApplySeq: 3,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: false
      })
    ).toBe(false);

    // Logged out
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-LOGOUT',
        tracked: makeEntry({ username: 'kasir1' }),
        activeUsername: '',
        currentApplySeq: 3,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: false
      })
    ).toBe(false);

    // Cleared on session exit / backup restore
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-CLEARED',
        tracked: undefined,
        activeUsername: 'kasir1',
        currentApplySeq: 3,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: false
      })
    ).toBe(false);

    // Server sync replaced state
    expect(
      shouldRollbackOptimisticPayment({
        txNo: 'TRX-SYNC',
        tracked: makeEntry({ applySeq: 3 }),
        activeUsername: 'kasir1',
        currentApplySeq: 4,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: false
      })
    ).toBe(false);
  });

  it('removes only the failed transaction and preserves concurrent newer payments via delta rollback', () => {
    const txExisting = makeTx({ noTransaksi: 'TRX-EXISTING', idPelanggan: 'A002', jumlahBayar: 10000 });
    const txFailA = makeTx({ noTransaksi: 'TRX-FAIL-A', idPelanggan: 'A001', jumlahBayar: 30000, sisaTunggakan: 20000 });
    const txNewerB = makeTx({ noTransaksi: 'TRX-NEWER-B', idPelanggan: 'A001', jumlahBayar: 20000, sisaTunggakan: 0, statusPembayaran: 'LUNAS' });

    // State after A (30k) and newer B (20k) were both applied
    const txsAfterBoth = [txNewerB, txFailA, txExisting];
    const metersAfterBoth: MeterRecord[] = [
      { ...baseMeter, terbayar: 50000, sisaTagihan: 0, status: 'LUNAS' },
      { ...baseMeter, id: 'A002', nama: 'Siti', totalTagihan: 40000, biayaAir: 40000, terbayar: 0, sisaTagihan: 40000, status: 'BELUM LUNAS' }
    ];
    const customersAfterBoth: Customer[] = [
      { ...baseCustomer, tunggakan: 0, status: 'LUNAS' },
      otherCustomer
    ];

    // Roll back ONLY failed tx A (delta 30k)
    const nextTxs = removeOptimisticTransactionById(txsAfterBoth, 'TRX-FAIL-A');
    const nextMeters = rollbackMeterRecordPaymentDelta(metersAfterBoth, 'A001', 30000);
    const nextCustomers = rollbackCustomerPaymentDelta(customersAfterBoth, 'A001', 30000);

    expect(nextTxs.map(t => t.noTransaksi)).toEqual(['TRX-NEWER-B', 'TRX-EXISTING']);
    expect(nextMeters[0]).toMatchObject({ id: 'A001', terbayar: 20000, sisaTagihan: 30000, status: 'BELUM LUNAS' });
    expect(nextMeters[1]).toEqual(metersAfterBoth[1]);
    expect(nextCustomers[0]).toMatchObject({ id: 'A001', tunggakan: 30000, status: 'BELUM LUNAS' });
    expect(nextCustomers[1]).toEqual(otherCustomer);
  });

  it('caps customer rollback accurately when an overpayment fails', () => {
    // Tagihan 50k, bayar 60k -> prevSisa 50k, computedSisa 0 -> customerDelta 50k (not 60k)
    const meterAfterOverpay: MeterRecord[] = [{ ...baseMeter, terbayar: 60000, sisaTagihan: 0, status: 'LUNAS' }];
    const customerAfterOverpay: Customer[] = [{ ...baseCustomer, tunggakan: 0, status: 'LUNAS' }];

    const nextMeters = rollbackMeterRecordPaymentDelta(meterAfterOverpay, 'A001', 60000);
    const nextCustomers = rollbackCustomerPaymentDelta(customerAfterOverpay, 'A001', 50000);

    expect(nextMeters[0]).toMatchObject({ terbayar: 0, sisaTagihan: 50000, status: 'BELUM LUNAS' });
    expect(nextCustomers[0]).toMatchObject({ tunggakan: 50000, status: 'BELUM LUNAS' });
  });

  it('simulates executeProcessPayment lifecycle across synced, queued, rejected, failed, exception, and account switch', async () => {
    const runLifecycle = async (params: {
      txNo: string;
      bayar: number;
      outcome: () => Promise<{ status: 'synced' | 'queued' | 'rejected' | 'failed'; authRequired?: boolean; code?: string }>;
      commitBeforeResolve?: boolean;
      switchToUserDuringAwait?: string;
    }) => {
      let currentUsername = 'kasir1';
      let applySeq = 1;
      let transactions: PaymentTransaction[] = [makeTx({ noTransaksi: 'TRX-KEEP', idPelanggan: 'A002', jumlahBayar: 15000 })];
      let committedTransactionsRef = transactions;
      let meters: MeterRecord[] = [baseMeter];
      let customers: Customer[] = [baseCustomer];
      let lastConfirmedPayment: PaymentTransaction | null = null;
      const inFlight = new Set<string>();
      const pendingMap = new Map<string, PendingOptimisticPayment>();
      const rolledBack = new Set<string>();

      const txQueue: Array<(p: PaymentTransaction[]) => PaymentTransaction[]> = [];
      const meterQueue: Array<(p: MeterRecord[]) => MeterRecord[]> = [];
      const custQueue: Array<(p: Customer[]) => Customer[]> = [];

      const flushReact = () => {
        while (txQueue.length) transactions = txQueue.shift()!(transactions);
        while (meterQueue.length) meters = meterQueue.shift()!(meters);
        while (custQueue.length) customers = custQueue.shift()!(customers);
        committedTransactionsRef = transactions;
        pendingMap.forEach((entry, id) => {
          if (!entry.seenCommitted && committedTransactionsRef.some(t => t.noTransaksi === id)) {
            entry.seenCommitted = true;
          }
        });
      };

      const tx = makeTx({ noTransaksi: params.txNo, jumlahBayar: params.bayar });
      const prevSisa = 50000;
      const computedSisa = Math.max(0, prevSisa - params.bayar);
      const customerDelta = Math.max(0, prevSisa - computedSisa);
      const entry: PendingOptimisticPayment = {
        username: currentUsername,
        applySeq,
        targetUpper: 'A001',
        bayar: params.bayar,
        customerDelta,
        seenCommitted: false
      };

      // Registered synchronously BEFORE state updates and await
      inFlight.add(params.txNo);
      pendingMap.set(params.txNo, entry);
      const trackedBeforeAwait = pendingMap.has(params.txNo);

      txQueue.push(prev => [tx, ...prev]);
      custQueue.push(prev => prev.map(c => c.id === 'A001' ? { ...c, tunggakan: computedSisa, status: computedSisa > 0 ? 'BELUM LUNAS' : 'LUNAS' } : c));
      meterQueue.push(prev => prev.map(m => m.id === 'A001' ? { ...m, terbayar: m.terbayar + params.bayar, sisaTagihan: computedSisa, status: computedSisa > 0 ? 'BELUM LUNAS' : 'LUNAS' } : m));

      if (params.commitBeforeResolve) flushReact();
      if (params.switchToUserDuringAwait) {
        currentUsername = params.switchToUserDuringAwait;
        inFlight.clear();
        pendingMap.clear();
        rolledBack.clear();
      }

      const doRollback = () => {
        const tracked = pendingMap.get(params.txNo);
        if (tracked !== entry) return;
        const ok = shouldRollbackOptimisticPayment({
          txNo: params.txNo,
          tracked,
          activeUsername: currentUsername,
          currentApplySeq: applySeq,
          hasTxInCommittedState: committedTransactionsRef.some(t => t.noTransaksi === params.txNo),
          isAlreadyRolledBack: rolledBack.has(params.txNo)
        });
        if (!ok) return;
        rolledBack.add(params.txNo);
        txQueue.push(prev => removeOptimisticTransactionById(prev, params.txNo));
        meterQueue.push(prev => rollbackMeterRecordPaymentDelta(prev, 'A001', params.bayar));
        custQueue.push(prev => rollbackCustomerPaymentDelta(prev, 'A001', customerDelta));
      };

      try {
        const res = await params.outcome();
        if (currentUsername !== 'kasir1') return { trackedBeforeAwait, lastConfirmedPayment, transactions, meters, customers, inFlight, pendingMap };
        if (res.status === 'synced') {
          lastConfirmedPayment = { ...tx, isOfflineCreated: false };
          return { trackedBeforeAwait, lastConfirmedPayment, transactions, meters, customers, inFlight, pendingMap };
        }
        if (res.status === 'queued') {
          if (!res.authRequired) lastConfirmedPayment = { ...tx, isOfflineCreated: true };
          return { trackedBeforeAwait, lastConfirmedPayment, transactions, meters, customers, inFlight, pendingMap };
        }
        const currentPreview = lastConfirmedPayment as PaymentTransaction | null;
        lastConfirmedPayment = currentPreview?.noTransaksi === params.txNo ? null : currentPreview;
        doRollback();
      } catch {
        if (currentUsername === 'kasir1') {
          const currentPreview = lastConfirmedPayment as PaymentTransaction | null;
          lastConfirmedPayment = currentPreview?.noTransaksi === params.txNo ? null : currentPreview;
          doRollback();
        }
      } finally {
        if (pendingMap.get(params.txNo) === entry) {
          pendingMap.delete(params.txNo);
          inFlight.delete(params.txNo);
        }
      }

      flushReact();
      return { trackedBeforeAwait, lastConfirmedPayment, transactions, meters, customers, inFlight, pendingMap };
    };

    // 1. Synchronous local failures (QUEUE_FULL, STORAGE_WRITE_FAILED, API_VERSION_OUTDATED, INVALID_URL) without React commit
    for (const code of ['QUEUE_FULL', 'STORAGE_WRITE_FAILED', 'API_VERSION_OUTDATED', 'INVALID_URL']) {
      const r = await runLifecycle({
        txNo: `TRX-${code}`,
        bayar: 30000,
        commitBeforeResolve: false,
        outcome: async () => ({ status: 'failed', code })
      });
      expect(r.trackedBeforeAwait).toBe(true);
      expect(r.lastConfirmedPayment).toBeNull();
      expect(r.transactions.map(t => t.noTransaksi)).toEqual(['TRX-KEEP']);
      expect(r.meters[0].terbayar).toBe(0);
      expect(r.customers[0].tunggakan).toBe(50000);
      expect(r.pendingMap.size).toBe(0);
      expect(r.inFlight.size).toBe(0);
    }

    // 2. Permanent server rejection after commit
    const rejectedRes = await runLifecycle({
      txNo: 'TRX-REJ',
      bayar: 30000,
      commitBeforeResolve: true,
      outcome: async () => ({ status: 'rejected', code: 'DUPLICATE_TX' })
    });
    expect(rejectedRes.lastConfirmedPayment).toBeNull();
    expect(rejectedRes.transactions.map(t => t.noTransaksi)).toEqual(['TRX-KEEP']);
    expect(rejectedRes.customers[0].tunggakan).toBe(50000);
    expect(rejectedRes.pendingMap.size).toBe(0);

    // 3. Unexpected exception rolls back AND leaves zero dangling IDs
    const errRes = await runLifecycle({
      txNo: 'TRX-ERR',
      bayar: 30000,
      commitBeforeResolve: false,
      outcome: async () => { throw new Error('boom'); }
    });
    expect(errRes.lastConfirmedPayment).toBeNull();
    expect(errRes.transactions.map(t => t.noTransaksi)).toEqual(['TRX-KEEP']);
    expect(errRes.meters[0].terbayar).toBe(0);
    expect(errRes.customers[0].tunggakan).toBe(50000);
    expect(errRes.pendingMap.size).toBe(0);
    expect(errRes.inFlight.size).toBe(0);

    // 4. Synced and queued do NOT roll back and DO set preview (N-02)
    const syncedRes = await runLifecycle({
      txNo: 'TRX-OK',
      bayar: 30000,
      commitBeforeResolve: false,
      outcome: async () => ({ status: 'synced' })
    });
    expect(syncedRes.lastConfirmedPayment?.noTransaksi).toBe('TRX-OK');
    expect(syncedRes.lastConfirmedPayment?.isOfflineCreated).toBe(false);
    expect(syncedRes.pendingMap.size).toBe(0);

    const queuedRes = await runLifecycle({
      txNo: 'TRX-Q',
      bayar: 30000,
      commitBeforeResolve: false,
      outcome: async () => ({ status: 'queued' })
    });
    expect(queuedRes.lastConfirmedPayment?.noTransaksi).toBe('TRX-Q');
    expect(queuedRes.lastConfirmedPayment?.isOfflineCreated).toBe(true);
    expect(queuedRes.pendingMap.size).toBe(0);

    // 5. queued + authRequired does NOT set preview (N-02) and keeps queued tx
    const authQRes = await runLifecycle({
      txNo: 'TRX-AUTH-Q',
      bayar: 30000,
      commitBeforeResolve: false,
      outcome: async () => ({ status: 'queued', authRequired: true })
    });
    expect(authQRes.lastConfirmedPayment).toBeNull();
    expect(authQRes.pendingMap.size).toBe(0);

    // 6. Account switch during await never rolls back or leaks into new user session
    const switchRes = await runLifecycle({
      txNo: 'TRX-SWITCH',
      bayar: 30000,
      commitBeforeResolve: false,
      switchToUserDuringAwait: 'kasir2',
      outcome: async () => ({ status: 'failed', code: 'QUEUE_FULL' })
    });
    expect(switchRes.lastConfirmedPayment).toBeNull();
    expect(switchRes.pendingMap.size).toBe(0);
    expect(switchRes.inFlight.size).toBe(0);
  });
});

describe('B1-V03-R06 identity-tokened inFlightPaymentsRef lifecycle', () => {
  const makeEntry = (overrides: Partial<PendingOptimisticPayment> = {}): PendingOptimisticPayment => ({
    username: 'kasir1',
    applySeq: 1,
    targetUpper: 'A001',
    bayar: 25000,
    customerDelta: 25000,
    seenCommitted: false,
    ...overrides
  });

  const createDeferred = <T,>() => {
    let resolve!: (val: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('(a) restore backup JSON during in-flight payment cancels rollback but keeps lock until request finishes', async () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    const rolledBack = new Set<string>();
    let isSubmittingPayment = false;
    let rollbackRan = false;
    const req = createDeferred<{ status: 'failed' }>();

    const txNo = 'TRX-RESTORE-1';
    const token = Symbol(txNo);
    const entry = makeEntry();

    expect(registerInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    pendingMap.set(txNo, entry);
    isSubmittingPayment = true;

    const task = (async () => {
      try {
        await req.promise;
        const tracked = pendingMap.get(txNo);
        if (
          tracked === entry &&
          shouldRollbackOptimisticPayment({
            txNo,
            tracked,
            activeUsername: 'kasir1',
            currentApplySeq: 1,
            hasTxInCommittedState: false,
            isAlreadyRolledBack: rolledBack.has(txNo)
          })
        ) {
          rollbackRan = true;
          rolledBack.add(txNo);
        }
      } finally {
        releasePendingOptimisticPayment(pendingMap, txNo, entry);
        const removedInFlight = releaseInFlightPayment(inFlightMap, txNo, token);
        if (removedInFlight) {
          isSubmittingPayment = inFlightMap.size > 0;
        }
      }
    })();

    // Restore backup JSON clears pending optimistic rollback tracking ONLY
    pendingMap.clear();
    expect(inFlightMap.has(txNo)).toBe(true);
    expect(isSubmittingPayment).toBe(true);
    // Duplicate attempt while request is still in-flight is rejected
    expect(registerInFlightPayment(inFlightMap, txNo, Symbol(txNo))).toBe(false);

    // Once the in-flight request completes, lock releases cleanly without rolling back restored state
    req.resolve({ status: 'failed' });
    await task;

    expect(rollbackRan).toBe(false);
    expect(inFlightMap.size).toBe(0);
    expect(pendingMap.size).toBe(0);
    expect(isSubmittingPayment).toBe(false);
  });

  it('(b) cross-tab STORAGE_KEY_TRANSACTIONS overwrite during in-flight payment does not permanently lock isSubmittingPayment', async () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    let isSubmittingPayment = false;
    const req = createDeferred<void>();

    const txNo = 'TRX-XTAB-1';
    const token = Symbol(txNo);
    const entry = makeEntry();

    registerInFlightPayment(inFlightMap, txNo, token);
    pendingMap.set(txNo, entry);
    isSubmittingPayment = true;

    const task = (async () => {
      try {
        await req.promise;
        throw new Error('network error');
      } catch {
        // Error ignored here; focus is finally cleanup
      } finally {
        releasePendingOptimisticPayment(pendingMap, txNo, entry);
        const removedInFlight = releaseInFlightPayment(inFlightMap, txNo, token);
        if (removedInFlight) {
          isSubmittingPayment = inFlightMap.size > 0;
        }
      }
    })();

    // Cross-tab STORAGE_KEY_TRANSACTIONS clears pendingMap while request is active
    pendingMap.clear();
    expect(isSubmittingPayment).toBe(true);
    expect(inFlightMap.size).toBe(1);

    req.resolve();
    await task;

    expect(inFlightMap.size).toBe(0);
    expect(isSubmittingPayment).toBe(false);
  });

  it('(c) & (e) keeps isSubmittingPayment true while any overlapping payment request remains active', async () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    let isSubmittingPayment = false;

    const req1 = createDeferred<void>();
    const req2 = createDeferred<void>();

    const startPayment = (txNo: string, deferred: ReturnType<typeof createDeferred<void>>) => {
      const token = Symbol(txNo);
      const entry = makeEntry();
      expect(registerInFlightPayment(inFlightMap, txNo, token)).toBe(true);
      pendingMap.set(txNo, entry);
      isSubmittingPayment = true;
      return (async () => {
        try {
          await deferred.promise;
        } finally {
          releasePendingOptimisticPayment(pendingMap, txNo, entry);
          const removed = releaseInFlightPayment(inFlightMap, txNo, token);
          if (removed) {
            isSubmittingPayment = inFlightMap.size > 0;
          }
        }
      })();
    };

    const p1 = startPayment('TRX-OLD', req1);
    const p2 = startPayment('TRX-NEW', req2);
    expect(inFlightMap.size).toBe(2);
    expect(isSubmittingPayment).toBe(true);

    // Old request finishes while new request is still active
    req1.resolve();
    await p1;
    expect(inFlightMap.has('TRX-OLD')).toBe(false);
    expect(inFlightMap.has('TRX-NEW')).toBe(true);
    expect(inFlightMap.size).toBe(1);
    expect(isSubmittingPayment).toBe(true);

    // New request finishes -> now unlocked
    req2.resolve();
    await p2;
    expect(inFlightMap.size).toBe(0);
    expect(pendingMap.size).toBe(0);
    expect(isSubmittingPayment).toBe(false);
  });

  it('(d) finally of superseded old request with same txNo cannot delete new request Symbol token', () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    let isSubmittingPayment = false;

    const txNo = 'TRX-SAME';
    const oldToken = Symbol(txNo);
    const oldEntry = makeEntry({ applySeq: 1 });
    expect(registerInFlightPayment(inFlightMap, txNo, oldToken)).toBe(true);
    pendingMap.set(txNo, oldEntry);
    isSubmittingPayment = true;

    // Simulate logout/reset clearing active maps before a fresh request starts with same txNo
    inFlightMap.clear();
    pendingMap.clear();
    isSubmittingPayment = false;

    const newToken = Symbol(txNo);
    const newEntry = makeEntry({ applySeq: 2 });
    expect(registerInFlightPayment(inFlightMap, txNo, newToken)).toBe(true);
    pendingMap.set(txNo, newEntry);
    isSubmittingPayment = true;

    // Superseded old request runs finally
    const removedOldPending = releasePendingOptimisticPayment(pendingMap, txNo, oldEntry);
    const removedOldInFlight = releaseInFlightPayment(inFlightMap, txNo, oldToken);
    if (removedOldInFlight) {
      isSubmittingPayment = inFlightMap.size > 0;
    }

    expect(removedOldPending).toBe(false);
    expect(removedOldInFlight).toBe(false);
    expect(pendingMap.get(txNo)).toBe(newEntry);
    expect(inFlightMap.get(txNo)).toBe(newToken);
    expect(isSubmittingPayment).toBe(true);

    // New request finishes cleanly
    expect(releasePendingOptimisticPayment(pendingMap, txNo, newEntry)).toBe(true);
    const removedNewInFlight = releaseInFlightPayment(inFlightMap, txNo, newToken);
    expect(removedNewInFlight).toBe(true);
    if (removedNewInFlight) {
      isSubmittingPayment = inFlightMap.size > 0;
    }
    expect(inFlightMap.size).toBe(0);
    expect(pendingMap.size).toBe(0);
    expect(isSubmittingPayment).toBe(false);
  });

  it('(f) prevents duplicate payment registration while lock is held and rejects empty txNo', () => {
    const inFlightMap = new Map<string, symbol>();
    const token1 = Symbol('TRX-DUP-LOCK');
    const token2 = Symbol('TRX-DUP-LOCK');

    expect(registerInFlightPayment(inFlightMap, '', Symbol('EMPTY'))).toBe(false);
    expect(registerInFlightPayment(inFlightMap, 'TRX-DUP-LOCK', token1)).toBe(true);
    expect(registerInFlightPayment(inFlightMap, 'TRX-DUP-LOCK', token2)).toBe(false);
    expect(inFlightMap.get('TRX-DUP-LOCK')).toBe(token1);
    expect(inFlightMap.size).toBe(1);

    // Release with wrong token is rejected
    expect(releaseInFlightPayment(inFlightMap, 'TRX-DUP-LOCK', token2)).toBe(false);
    expect(inFlightMap.size).toBe(1);

    // Release with matching token succeeds and allows future legitimate registration
    expect(releaseInFlightPayment(inFlightMap, 'TRX-DUP-LOCK', token1)).toBe(true);
    expect(inFlightMap.size).toBe(0);
    expect(registerInFlightPayment(inFlightMap, 'TRX-DUP-LOCK', token2)).toBe(true);
  });
});

describe('B1-V03-R02 balance consistency across rollback, revision, cancel, laporan, and cross-tab', () => {
  const baseCustomer: Customer = {
    id: 'A001',
    nama: 'Budi',
    meterAwal: 100,
    tunggakan: 50000,
    status: 'BELUM LUNAS'
  };

  const baseMeter: MeterRecord = {
    id: 'A001',
    nama: 'Budi',
    meterLalu: 100,
    meterKini: 110,
    pemakaian: 10,
    tarif: 5000,
    biayaAir: 50000,
    tunggakanLalu: 0,
    totalTagihan: 50000,
    terbayar: 0,
    sisaTagihan: 50000,
    status: 'BELUM LUNAS',
    isRecorded: true,
    tanggalInput: '2026-12-23'
  };

  const makeEntry = (overrides: Partial<PendingOptimisticPayment> = {}): PendingOptimisticPayment => ({
    username: 'kasir1',
    applySeq: 1,
    targetUpper: 'A001',
    bayar: 30000,
    customerDelta: 30000,
    seenCommitted: true,
    ...overrides
  });

  it('1. keeps customer and meter balances consistent when A (30k) fails after B (20k) succeeds on 50k balance', () => {
    const meterAfterBoth: MeterRecord[] = [
      { ...baseMeter, terbayar: 50000, sisaTagihan: 0, status: 'LUNAS' }
    ];
    const customerAfterBoth: Customer[] = [
      { ...baseCustomer, tunggakan: 0, status: 'LUNAS' }
    ];

    const rolledBackMeters = rollbackMeterRecordPaymentDelta(meterAfterBoth, 'A001', 30000);
    const maxAllowedSisa = rolledBackMeters[0].sisaTagihan;
    const rolledBackCustomers = rollbackCustomerPaymentDeltaClamped(
      customerAfterBoth,
      'A001',
      30000,
      maxAllowedSisa
    );

    expect(rolledBackMeters[0]).toMatchObject({ terbayar: 20000, sisaTagihan: 30000, status: 'BELUM LUNAS' });
    expect(rolledBackCustomers[0]).toMatchObject({ tunggakan: 30000, status: 'BELUM LUNAS' });
    expect(rolledBackCustomers[0].tunggakan).toBe(rolledBackMeters[0].sisaTagihan);
  });

  it('2. prevents cumulative overpayment drift (A 30k + B 30k on 50k, then A rolls back)', () => {
    const meterAfterBoth: MeterRecord[] = [
      { ...baseMeter, terbayar: 60000, sisaTagihan: 0, status: 'LUNAS' }
    ];
    const customerAfterBoth: Customer[] = [
      { ...baseCustomer, tunggakan: 0, status: 'LUNAS' }
    ];

    const rolledBackMeters = rollbackMeterRecordPaymentDelta(meterAfterBoth, 'A001', 30000);
    const maxAllowedSisa = rolledBackMeters[0].sisaTagihan;
    const rolledBackCustomers = rollbackCustomerPaymentDeltaClamped(
      customerAfterBoth,
      'A001',
      30000,
      maxAllowedSisa
    );

    expect(rolledBackMeters[0]).toMatchObject({ terbayar: 30000, sisaTagihan: 20000, status: 'BELUM LUNAS' });
    expect(rolledBackCustomers[0]).toMatchObject({ tunggakan: 20000, status: 'BELUM LUNAS' });
    expect(rolledBackCustomers[0].tunggakan).toBe(rolledBackMeters[0].sisaTagihan);
    expect(rolledBackMeters[0].sisaTagihan).toBeGreaterThanOrEqual(0);
    expect(rolledBackCustomers[0].tunggakan).toBeGreaterThanOrEqual(0);
  });

  it('3. blocks cancelling a payment while it is in-flight or pending optimistic without releasing token', () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    const token = Symbol('TRX-LOCKED');
    const entry = makeEntry({ seenCommitted: false });

    expect(registerInFlightPayment(inFlightMap, 'TRX-LOCKED', token)).toBe(true);
    pendingMap.set('TRX-LOCKED', entry);

    expect(isPaymentTxInFlight(' TRX-LOCKED ', inFlightMap, pendingMap)).toBe(true);
    // Still blocked even if pendingMap cleared while network request is active
    pendingMap.clear();
    expect(isPaymentTxInFlight('TRX-LOCKED', inFlightMap, pendingMap)).toBe(true);
    // Token stays active
    expect(inFlightMap.get('TRX-LOCKED')).toBe(token);

    // Allowed after token released
    expect(releaseInFlightPayment(inFlightMap, 'TRX-LOCKED', token)).toBe(true);
    expect(isPaymentTxInFlight('TRX-LOCKED', inFlightMap, pendingMap)).toBe(false);
    expect(isPaymentTxInFlight('', inFlightMap, pendingMap)).toBe(false);
  });

  it('4. keeps revised meter values and accounts for uncommitted payment delta during meter revision', () => {
    const pendingMap = new Map<string, PendingOptimisticPayment>([
      ['TRX-UNCOMMITTED', makeEntry({ targetUpper: 'A001', bayar: 30000, seenCommitted: false })],
      ['TRX-COMMITTED', makeEntry({ targetUpper: 'A001', bayar: 10000, seenCommitted: true })],
      ['TRX-OTHER', makeEntry({ targetUpper: 'A002', bayar: 20000, seenCommitted: false })]
    ]);
    const committedMeter: MeterRecord = { ...baseMeter, terbayar: 10000, sisaTagihan: 40000 };
    const uncommittedDelta = getUncommittedPaidDeltaForCustomer(pendingMap, 'A001');
    expect(uncommittedDelta).toBe(30000);

    // Revise meter from 110 -> 120 (pemakaian 20 * 5000 = 100.000), terbayar = 10k committed + 30k uncommitted = 40k
    const revised = computeRevisedMeterBilling({
      meter: committedMeter,
      fallbackTunggakan: 40000,
      newMeterKini: 120,
      newMeterLalu: 100,
      defaultTarif: 5000,
      uncommittedPaidDelta: uncommittedDelta
    });
    expect(revised).toMatchObject({
      newPemakaian: 20,
      newBiayaAir: 100000,
      newTotalTagihan: 100000,
      terbayar: 40000,
      newSisaTagihan: 60000,
      newStatus: 'BELUM LUNAS'
    });

    // If uncommitted payment (30k) fails and rolls back, revised meter values remain intact
    const meterAfterBoth = [{
      ...committedMeter,
      meterKini: 120,
      pemakaian: 20,
      biayaAir: 100000,
      totalTagihan: 100000,
      terbayar: 40000,
      sisaTagihan: 60000
    }];
    const rolledBackMeter = rollbackMeterRecordPaymentDelta(meterAfterBoth, 'A001', 30000);
    expect(rolledBackMeter[0]).toMatchObject({
      meterKini: 120,
      pemakaian: 20,
      totalTagihan: 100000,
      terbayar: 10000,
      sisaTagihan: 90000,
      status: 'BELUM LUNAS'
    });
  });

  it('5. computes payment revision balance consistently for customers and meterRecords without negative values', () => {
    const meter: MeterRecord = { ...baseMeter, totalTagihan: 50000, terbayar: 30000, sisaTagihan: 20000 };
    const staleCustomer: Customer = { ...baseCustomer, tunggakan: 50000 }; // intentionally stale closure value

    // Increase payment by +15.000 (30k -> 45k)
    const increased = computeRevisedPaymentBalances({ meter, customer: staleCustomer, diff: 15000 });
    expect(increased).toMatchObject({
      totalTagihan: 50000,
      newTerbayar: 45000,
      newSisa: 5000,
      newCustomerStatus: 'BELUM LUNAS',
      newMeterStatus: 'BELUM LUNAS'
    });

    // Decrease payment by -20.000 (30k -> 10k)
    const decreased = computeRevisedPaymentBalances({ meter, customer: staleCustomer, diff: -20000 });
    expect(decreased).toMatchObject({
      newTerbayar: 10000,
      newSisa: 40000,
      newCustomerStatus: 'BELUM LUNAS'
    });

    // Lower bound clamps cleanly to >= 0
    const overReduction = computeRevisedPaymentBalances({ meter, customer: staleCustomer, diff: -99999 });
    expect(overReduction?.newTerbayar).toBe(0);
    expect(overReduction?.newSisa).toBe(50000);
  });

  it('6. aligns LaporanView active balance priority with customers.tunggakan while preserving archived snapshot priority', () => {
    const driftedMeter: MeterRecord = { ...baseMeter, sisaTagihan: 20000, totalTagihan: 50000 };
    const driftedCustomer: Customer = { ...baseCustomer, tunggakan: 30000 };

    // Active period: customers.tunggakan is the single authoritative source (matches Api.gs & export/print)
    expect(resolveReportRecordRemainingBalance(driftedMeter, driftedCustomer, true)).toBe(30000);
    // Active period fallback when customer record is absent or tunggakan is not finite
    expect(resolveReportRecordRemainingBalance(driftedMeter, undefined, true)).toBe(20000);
    expect(
      resolveReportRecordRemainingBalance(
        driftedMeter,
        { ...driftedCustomer, tunggakan: Number.NaN },
        true
      )
    ).toBe(20000);
    // Fallback to totalTagihan when both customer tunggakan and meter sisaTagihan are unavailable
    const noSisaMeter = { ...baseMeter, sisaTagihan: undefined as unknown as number, totalTagihan: 50000 };
    expect(resolveReportRecordRemainingBalance(noSisaMeter, undefined, true)).toBe(50000);
    // Archived period: keeps archived customer priority untouched
    expect(resolveReportRecordRemainingBalance(driftedMeter, driftedCustomer, false)).toBe(30000);
    expect(resolveReportRecordRemainingBalance(driftedMeter, undefined, false)).toBe(20000);
  });

  it('7. clears only pending optimistic tracking on cross-tab customer/meter overwrite while keeping in-flight Symbol token safe', () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    const rolledBack = new Set<string>();
    const txNo = 'TRX-XTAB-CUST';
    const token = Symbol(txNo);
    const entry = makeEntry({ seenCommitted: true });

    expect(registerInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    pendingMap.set(txNo, entry);

    // Cross-tab STORAGE_KEY_CUSTOMERS / STORAGE_KEY_METERS clears pendingMap only
    pendingMap.clear();
    expect(
      shouldRollbackOptimisticPayment({
        txNo,
        tracked: pendingMap.get(txNo),
        activeUsername: 'kasir1',
        currentApplySeq: 1,
        hasTxInCommittedState: true,
        isAlreadyRolledBack: rolledBack.has(txNo)
      })
    ).toBe(false);
    expect(inFlightMap.get(txNo)).toBe(token);
    expect(releaseInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    expect(inFlightMap.size).toBe(0);
  });
});

describe('B1-V03-R02 follow-up (V02 sequential same-tick consistency & V03 in-flight revision guard)', () => {
  const baseCustomer: Customer = {
    id: 'A001',
    nama: 'Budi',
    meterAwal: 100,
    tunggakan: 50000,
    status: 'BELUM LUNAS'
  };

  const baseMeter: MeterRecord = {
    id: 'A001',
    nama: 'Budi',
    meterLalu: 100,
    meterKini: 110,
    pemakaian: 10,
    tarif: 5000,
    biayaAir: 50000,
    tunggakanLalu: 0,
    totalTagihan: 50000,
    terbayar: 0,
    sisaTagihan: 50000,
    status: 'BELUM LUNAS',
    isRecorded: true,
    tanggalInput: '2026-12-23'
  };

  const makeTx = (overrides: Partial<PaymentTransaction> = {}): PaymentTransaction => ({
    noTransaksi: 'TRX-202612-001',
    tanggal: '2026-12-23 10:00:00',
    idPelanggan: 'A001',
    namaPelanggan: 'Budi',
    totalTagihan: 50000,
    jumlahBayar: 20000,
    sisaTunggakan: 30000,
    statusPembayaran: 'CICILAN',
    metode: 'Tunai',
    kasir: 'Admin',
    keterangan: '',
    ...overrides
  });

  const makeMeterLog = (overrides: Partial<MeterRevisionLog> = {}): MeterRevisionLog => ({
    id: 'REV-M-1',
    timestamp: '2026-12-23 10:05:00',
    meterKiniSebelum: 110,
    meterKiniSesudah: 120,
    meterLaluSebelum: 100,
    meterLaluSesudah: 100,
    pemakaianSebelum: 10,
    pemakaianSesudah: 20,
    alasan: 'Koreksi angka meter',
    petugas: 'Admin',
    tipe: 'REVISI_ANGKA',
    ...overrides
  });

  const makePaymentLog = (overrides: Partial<PaymentRevisionLog> = {}): PaymentRevisionLog => ({
    id: 'REV-TX-1',
    timestamp: '2026-12-23 10:06:00',
    jumlahBayarSebelum: 20000,
    jumlahBayarSesudah: 35000,
    metodeSebelum: 'Tunai',
    metodeSesudah: 'Tunai',
    alasan: 'Koreksi nominal bayar',
    petugas: 'Admin',
    tipe: 'REVISI_NOMINAL',
    ...overrides
  });

  it('1. keeps customers and meterRecords consistent across two consecutive meter revisions before render', () => {
    const initialDraft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx()]
    };

    // Revision 1: 110 -> 120 (total 100k, terbayar 20k, sisa 80k)
    const step1 = applySequentialMeterRevision({
      draft: initialDraft,
      targetUpper: 'A001',
      newMeterKini: 120,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 30000,
      logEntry: makeMeterLog({ id: 'REV-M-1', meterKiniSesudah: 120 }),
      dateStr: '2026-12-23 10:05:00',
      reason: 'Koreksi pertama'
    });

    // Revision 2 (same tick, before React render): 120 -> 125 (total 125k, terbayar 20k, sisa 105k)
    const step2 = applySequentialMeterRevision({
      draft: step1.nextDraft,
      targetUpper: 'A001',
      newMeterKini: 125,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 30000,
      logEntry: makeMeterLog({ id: 'REV-M-2', meterKiniSesudah: 125 }),
      dateStr: '2026-12-23 10:05:01',
      reason: 'Koreksi kedua'
    });

    expect(step2.nextDraft.meterRecords[0]).toMatchObject({
      meterKini: 125,
      pemakaian: 25,
      totalTagihan: 125000,
      terbayar: 20000,
      sisaTagihan: 105000,
      revisionCount: 2,
      status: 'BELUM LUNAS'
    });
    expect(step2.nextDraft.customers[0]).toMatchObject({
      tunggakan: 105000,
      status: 'BELUM LUNAS'
    });
    expect(step2.nextDraft.customers[0].tunggakan).toBe(step2.nextDraft.meterRecords[0].sisaTagihan);
  });

  it('2. keeps customers and meterRecords consistent when meter revision is followed by payment revision before render', () => {
    const initialDraft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx({ jumlahBayar: 20000, sisaTunggakan: 30000 })]
    };

    // Meter revision: 110 -> 120 (total 100k, terbayar 20k, sisa 80k)
    const afterMeterRev = applySequentialMeterRevision({
      draft: initialDraft,
      targetUpper: 'A001',
      newMeterKini: 120,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 30000,
      logEntry: makeMeterLog(),
      dateStr: '2026-12-23 10:05:00',
      reason: 'Koreksi angka meter'
    });

    // Payment revision (same tick): 20k -> 35k (+15k) -> terbayar 35k, sisa 65k
    const afterPayRev = applySequentialPaymentRevision({
      draft: afterMeterRev.nextDraft,
      noTransaksi: 'TRX-202612-001',
      newJumlahBayar: 35000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Koreksi nominal bayar',
      isClosedPeriod: false,
      logEntry: makePaymentLog(),
      dateStr: '2026-12-23 10:05:01'
    });

    expect(afterPayRev.applied).toBe(true);
    expect(afterPayRev.nextDraft.meterRecords[0]).toMatchObject({
      meterKini: 120,
      totalTagihan: 100000,
      terbayar: 35000,
      sisaTagihan: 65000,
      status: 'BELUM LUNAS'
    });
    expect(afterPayRev.nextDraft.customers[0]).toMatchObject({
      tunggakan: 65000,
      status: 'BELUM LUNAS'
    });
    expect(afterPayRev.nextDraft.transactions[0]).toMatchObject({
      jumlahBayar: 35000,
      sisaTunggakan: 65000,
      statusPembayaran: 'CICILAN'
    });
  });

  it('3. handles multiple distinct balance mutations in one tick without losing uncommitted pending payment', () => {
    const initialDraft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 10000 }],
      meterRecords: [{ ...baseMeter, terbayar: 40000, sisaTagihan: 10000 }],
      transactions: [
        makeTx({ noTransaksi: 'TRX-1', jumlahBayar: 20000, sisaTunggakan: 30000 }),
        makeTx({ noTransaksi: 'TRX-2', jumlahBayar: 20000, sisaTunggakan: 10000 })
      ]
    };
    const pendingUncommitted = 10000; // third payment in-flight, not yet committed into initialDraft.meterRecords

    // 1) Revise meter 110 -> 120 (total 100k; draft meter terbayar 40k, effective customer terbayar 50k -> sisa 50k)
    const s1 = applySequentialMeterRevision({
      draft: initialDraft,
      targetUpper: 'A001',
      newMeterKini: 120,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 10000,
      uncommittedPaidDelta: pendingUncommitted,
      logEntry: makeMeterLog(),
      dateStr: '2026-12-23 10:05:00',
      reason: 'Koreksi meter'
    });

    // 2) Revise TRX-1 from 20k -> 30k (+10k): draft meter terbayar 50k, effective customer terbayar 60k -> sisa 40k
    const s2 = applySequentialPaymentRevision({
      draft: s1.nextDraft,
      noTransaksi: 'TRX-1',
      newJumlahBayar: 30000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Tambah nominal TRX-1',
      isClosedPeriod: false,
      uncommittedPaidDelta: pendingUncommitted,
      logEntry: makePaymentLog({ jumlahBayarSebelum: 20000, jumlahBayarSesudah: 30000 }),
      dateStr: '2026-12-23 10:05:01'
    });

    // 3) Cancel TRX-2 (20k): draft meter terbayar 30k, effective customer terbayar 40k -> sisa 60k
    const s3 = applySequentialPaymentCancel({
      draft: s2.nextDraft,
      noTransaksi: 'TRX-2',
      cleanReason: 'Batalkan TRX-2',
      uncommittedPaidDelta: pendingUncommitted,
      logEntry: makePaymentLog({ id: 'REV-VOID-2', jumlahBayarSebelum: 20000, jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 10:05:02'
    });

    // When React commits on top of queued uncommitted payment (+10k), meter terbayar = 30k + 10k = 40k -> sisa = 60k
    const meterAfterReactCommit = s3.nextDraft.meterRecords[0].terbayar + pendingUncommitted;
    const meterSisaAfterCommit = Math.max(0, s3.nextDraft.meterRecords[0].totalTagihan - meterAfterReactCommit);
    expect(s3.nextDraft.meterRecords[0].totalTagihan).toBe(100000);
    expect(s3.nextDraft.meterRecords[0].terbayar).toBe(30000);
    expect(meterSisaAfterCommit).toBe(60000);
    expect(s3.nextDraft.customers[0].tunggakan).toBe(meterSisaAfterCommit);
  });

  it('4. prevents double balance changes when cancel and revise target the same transaction in one tick', () => {
    const initialDraft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx({ noTransaksi: 'TRX-SAME', jumlahBayar: 20000, sisaTunggakan: 30000 })]
    };

    // Case A: Cancel first, then revise same tx -> revise is rejected cleanly
    const cancelled = applySequentialPaymentCancel({
      draft: initialDraft,
      noTransaksi: 'TRX-SAME',
      cleanReason: 'Salah input transaksi',
      logEntry: makePaymentLog({ id: 'REV-VOID', jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 10:05:00'
    });
    const reviseAfterCancel = applySequentialPaymentRevision({
      draft: cancelled.nextDraft,
      noTransaksi: 'TRX-SAME',
      newJumlahBayar: 40000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Revisi terlambat',
      isClosedPeriod: false,
      logEntry: makePaymentLog(),
      dateStr: '2026-12-23 10:05:01'
    });
    expect(reviseAfterCancel.applied).toBe(false);
    expect(reviseAfterCancel.nextDraft.meterRecords[0]).toMatchObject({ terbayar: 0, sisaTagihan: 50000 });
    expect(reviseAfterCancel.nextDraft.customers[0].tunggakan).toBe(50000);

    // Case B: Revise first (20k -> 35k), then cancel same tx -> reverts revised 35k, not stale 20k
    const revised = applySequentialPaymentRevision({
      draft: initialDraft,
      noTransaksi: 'TRX-SAME',
      newJumlahBayar: 35000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Ubah nominal dulu',
      isClosedPeriod: false,
      logEntry: makePaymentLog({ jumlahBayarSebelum: 20000, jumlahBayarSesudah: 35000 }),
      dateStr: '2026-12-23 10:05:02'
    });
    const cancelAfterRevise = applySequentialPaymentCancel({
      draft: revised.nextDraft,
      noTransaksi: 'TRX-SAME',
      cleanReason: 'Lalu batalkan',
      logEntry: makePaymentLog({ id: 'REV-VOID-2', jumlahBayarSebelum: 35000, jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 10:05:03'
    });
    expect(cancelAfterRevise.applied).toBe(true);
    expect(cancelAfterRevise.bayarToRevert).toBe(35000);
    expect(cancelAfterRevise.nextDraft.meterRecords[0]).toMatchObject({ terbayar: 0, sisaTagihan: 50000 });
    expect(cancelAfterRevise.nextDraft.customers[0].tunggakan).toBe(50000);
  });

  it('5. blocks revising an in-flight or pending optimistic payment without mutating state or Symbol token', () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    const txNo = 'TRX-REV-LOCKED';
    const token = Symbol(txNo);
    const entry: PendingOptimisticPayment = {
      username: 'kasir1',
      applySeq: 1,
      targetUpper: 'A001',
      bayar: 20000,
      customerDelta: 20000,
      seenCommitted: false
    };
    const draft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx({ noTransaksi: txNo, jumlahBayar: 20000, sisaTunggakan: 30000 })]
    };

    expect(registerInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    pendingMap.set(txNo, entry);

    const attemptRevise = (rawId: string) => {
      const key = String(rawId || '').trim();
      if (isPaymentTxInFlight(key, inFlightMap, pendingMap)) {
        return { blocked: true, nextDraft: draft };
      }
      const res = applySequentialPaymentRevision({
        draft,
        noTransaksi: key,
        newJumlahBayar: 35000,
        newMetode: 'Tunai',
        newKasir: 'Admin',
        newKeterangan: '',
        cleanReason: 'Revisi saat proses',
        isClosedPeriod: false,
        logEntry: makePaymentLog(),
        dateStr: '2026-12-23 10:06:00'
      });
      return { blocked: false, nextDraft: res.nextDraft };
    };

    // Blocked with leading/trailing spaces while both maps active
    const blocked1 = attemptRevise(` ${txNo} `);
    expect(blocked1.blocked).toBe(true);
    expect(blocked1.nextDraft).toBe(draft);
    expect(inFlightMap.get(txNo)).toBe(token);

    // Still blocked if pendingMap cleared while network request still holds Symbol token
    pendingMap.clear();
    const blocked2 = attemptRevise(txNo);
    expect(blocked2.blocked).toBe(true);
    expect(inFlightMap.get(txNo)).toBe(token);
  });

  it('6. allows normal payment revision once in-flight token is released and keeps balances synced', () => {
    const inFlightMap = new Map<string, symbol>();
    const pendingMap = new Map<string, PendingOptimisticPayment>();
    const txNo = 'TRX-REV-OK';
    const token = Symbol(txNo);
    expect(registerInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    expect(releaseInFlightPayment(inFlightMap, txNo, token)).toBe(true);
    expect(isPaymentTxInFlight(txNo, inFlightMap, pendingMap)).toBe(false);

    const draft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx({ noTransaksi: txNo, jumlahBayar: 20000, sisaTunggakan: 30000 })]
    };

    const revised = applySequentialPaymentRevision({
      draft,
      noTransaksi: ` ${txNo} `,
      newJumlahBayar: 50000,
      newMetode: 'Transfer',
      newKasir: 'Admin',
      newKeterangan: 'Pelunasan',
      cleanReason: 'Pelunasan penuh',
      isClosedPeriod: false,
      logEntry: makePaymentLog({ jumlahBayarSebelum: 20000, jumlahBayarSesudah: 50000 }),
      dateStr: '2026-12-23 10:07:00'
    });

    expect(revised.applied).toBe(true);
    expect(revised.txKey).toBe(txNo);
    expect(revised.nextDraft.transactions[0]).toMatchObject({
      noTransaksi: txNo,
      jumlahBayar: 50000,
      sisaTunggakan: 0,
      statusPembayaran: 'LUNAS',
      metode: 'Transfer'
    });
    expect(revised.nextDraft.meterRecords[0]).toMatchObject({ terbayar: 50000, sisaTagihan: 0, status: 'LUNAS' });
    expect(revised.nextDraft.customers[0]).toMatchObject({ tunggakan: 0, status: 'LUNAS' });
  });

  it('7. maintains customer/meter balance invariant and non-negativity across chained revisions and cancellations', () => {
    let draft: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 50000 }],
      meterRecords: [{ ...baseMeter, terbayar: 0, sisaTagihan: 50000 }],
      transactions: [
        makeTx({ noTransaksi: 'TRX-A', jumlahBayar: 10000, sisaTunggakan: 40000 }),
        makeTx({ noTransaksi: 'TRX-B', jumlahBayar: 20000, sisaTunggakan: 20000 })
      ]
    };
    draft.meterRecords[0] = { ...draft.meterRecords[0], terbayar: 30000, sisaTagihan: 20000 };
    draft.customers[0] = { ...draft.customers[0], tunggakan: 20000 };

    draft = applySequentialPaymentRevision({
      draft,
      noTransaksi: 'TRX-A',
      newJumlahBayar: 25000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Naikkan TRX-A',
      isClosedPeriod: false,
      logEntry: makePaymentLog({ jumlahBayarSebelum: 10000, jumlahBayarSesudah: 25000 }),
      dateStr: '2026-12-23 10:08:00'
    }).nextDraft;
    expect(draft.customers[0].tunggakan).toBe(draft.meterRecords[0].sisaTagihan);
    expect(draft.customers[0].tunggakan).toBe(5000);

    draft = applySequentialMeterRevision({
      draft,
      targetUpper: 'A001',
      newMeterKini: 118,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 5000,
      logEntry: makeMeterLog({ meterKiniSesudah: 118, pemakaianSesudah: 18 }),
      dateStr: '2026-12-23 10:08:01',
      reason: 'Koreksi 118'
    }).nextDraft;
    expect(draft.customers[0].tunggakan).toBe(draft.meterRecords[0].sisaTagihan);
    expect(draft.customers[0].tunggakan).toBe(45000);

    draft = applySequentialPaymentCancel({
      draft,
      noTransaksi: 'TRX-B',
      cleanReason: 'Batalkan TRX-B',
      logEntry: makePaymentLog({ id: 'REV-VOID-B', jumlahBayarSebelum: 20000, jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 10:08:02'
    }).nextDraft;
    expect(draft.customers[0].tunggakan).toBe(draft.meterRecords[0].sisaTagihan);
    expect(draft.customers[0].tunggakan).toBe(65000);
    expect(draft.meterRecords[0].terbayar).toBe(25000);
    expect(draft.customers[0].tunggakan).toBeGreaterThanOrEqual(0);
    expect(draft.meterRecords[0].sisaTagihan).toBeGreaterThanOrEqual(0);
  });
});

describe('Integrated fix: B1-V02 safe rollback + authoritative reconciliation + sequential reset meter', () => {
  const baseCustomer: Customer = {
    id: 'A001',
    nama: 'Budi',
    meterAwal: 100,
    tunggakan: 50000,
    status: 'BELUM LUNAS'
  };

  const baseMeter: MeterRecord = {
    id: 'A001',
    nama: 'Budi',
    meterLalu: 100,
    meterKini: 110,
    pemakaian: 10,
    tarif: 5000,
    biayaAir: 50000,
    tunggakanLalu: 0,
    totalTagihan: 50000,
    terbayar: 0,
    sisaTagihan: 50000,
    status: 'BELUM LUNAS',
    isRecorded: true,
    tanggalInput: '2026-12-23'
  };

  const makeTx = (overrides: Partial<PaymentTransaction> = {}): PaymentTransaction => ({
    noTransaksi: 'TRX-202612-101',
    tanggal: '2026-12-23 11:00:00',
    idPelanggan: 'A001',
    namaPelanggan: 'Budi',
    totalTagihan: 100000,
    jumlahBayar: 20000,
    sisaTunggakan: 80000,
    statusPembayaran: 'CICILAN',
    metode: 'Tunai',
    kasir: 'Admin',
    keterangan: '',
    ...overrides
  });

  const makeMeterLog = (overrides: Partial<MeterRevisionLog> = {}): MeterRevisionLog => ({
    id: 'REV-M-101',
    timestamp: '2026-12-23 11:05:00',
    meterKiniSebelum: 110,
    meterKiniSesudah: 120,
    meterLaluSebelum: 100,
    meterLaluSesudah: 100,
    pemakaianSebelum: 10,
    pemakaianSesudah: 20,
    alasan: 'Koreksi meter',
    petugas: 'Admin',
    tipe: 'REVISI_ANGKA',
    ...overrides
  });

  const makePaymentLog = (overrides: Partial<PaymentRevisionLog> = {}): PaymentRevisionLog => ({
    id: 'REV-TX-101',
    timestamp: '2026-12-23 11:06:00',
    jumlahBayarSebelum: 20000,
    jumlahBayarSesudah: 30000,
    metodeSebelum: 'Tunai',
    metodeSesudah: 'Transfer',
    alasan: 'Koreksi bayar',
    petugas: 'Admin',
    tipe: 'REVISI_NOMINAL',
    ...overrides
  });

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() { return store.size; }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('1. rolls back only reading fields when saveMeter fails after a new payment succeeds, and keeps latest state on overpayment', () => {
    const existingMeter: MeterRecord = { ...baseMeter, meterKini: 110, pemakaian: 10, biayaAir: 50000, totalTagihan: 50000, terbayar: 0, sisaTagihan: 50000 };
    const optimisticAfterSaveAndPay: MeterRecord = {
      ...baseMeter,
      meterKini: 120,
      pemakaian: 20,
      biayaAir: 100000,
      totalTagihan: 100000,
      terbayar: 30000,
      sisaTagihan: 70000,
      status: 'BELUM LUNAS'
    };
    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-1',
      latestOpId: 'OP-1',
      applySeqBefore: 2,
      currentApplySeq: 2,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 2,
      existingMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [optimisticAfterSaveAndPay],
      currentCustomers: [{ ...baseCustomer, tunggakan: 70000, status: 'BELUM LUNAS' }]
    });

    expect(res.action).toBe('rolled_back_reading_only');
    expect(res.nextMeters[0]).toMatchObject({
      meterKini: 110,
      pemakaian: 10,
      biayaAir: 50000,
      totalTagihan: 50000,
      terbayar: 30000,
      sisaTagihan: 20000,
      status: 'BELUM LUNAS'
    });
    expect(res.nextCustomers[0]).toMatchObject({ tunggakan: 20000, status: 'BELUM LUNAS' });

    // Overpayment relative to pre-saveMeter bill -> keep latest state to prevent lost payment/drift
    const overpaid = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-2',
      latestOpId: 'OP-2',
      applySeqBefore: 2,
      currentApplySeq: 2,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 2,
      existingMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [{ ...optimisticAfterSaveAndPay, terbayar: 80000, sisaTagihan: 20000 }],
      currentCustomers: [{ ...baseCustomer, tunggakan: 20000, status: 'BELUM LUNAS' }]
    });

    expect(overpaid.action).toBe('skipped_conflict_keep_latest');
    expect(overpaid.nextMeters[0].terbayar).toBe(80000);
    expect(overpaid.nextCustomers[0].tunggakan).toBe(20000);
  });

  it('2. skips saveMeter rollback when a meter revision occurred while save was awaiting', () => {
    const revisedMeter: MeterRecord = {
      ...baseMeter,
      meterKini: 125,
      pemakaian: 25,
      biayaAir: 125000,
      totalTagihan: 125000,
      sisaTagihan: 125000,
      isRevised: true,
      revisionCount: 1,
      revisionHistory: [makeMeterLog({ meterKiniSesudah: 125, pemakaianSesudah: 25 })]
    };
    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-REV',
      latestOpId: 'OP-REV',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 2, // bumped by executeReviseMeter
      paymentVersionBefore: 1,
      currentPaymentVersion: 1,
      existingMeter: baseMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [revisedMeter],
      currentCustomers: [{ ...baseCustomer, tunggakan: 125000, status: 'BELUM LUNAS' }]
    });

    expect(res.action).toBe('skipped_conflict_keep_latest');
    expect(res.nextMeters[0]).toBe(revisedMeter);
    expect(res.nextMeters[0].revisionHistory).toHaveLength(1);
    expect(res.nextCustomers[0].tunggakan).toBe(125000);
  });

  it('3. skips saveMeter rollback when a restore/sync advanced applySeq', () => {
    const restoredMeter: MeterRecord = { ...baseMeter, meterKini: 130, totalTagihan: 150000, sisaTagihan: 150000 };
    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-SYNC',
      latestOpId: 'OP-SYNC',
      applySeqBefore: 3,
      currentApplySeq: 4, // bumped by restore or cloud sync
      sessionEpochBefore: 2,
      currentSessionEpoch: 2,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 1,
      existingMeter: baseMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [restoredMeter],
      currentCustomers: [{ ...baseCustomer, tunggakan: 150000, status: 'BELUM LUNAS' }]
    });

    expect(res.action).toBe('skipped_superseded_sync');
    expect(res.nextMeters[0]).toBe(restoredMeter);
    expect(res.nextCustomers[0].tunggakan).toBe(150000);
  });

  it('4. prevents an older saveMeter operation rollback from overwriting a newer meter save', () => {
    const newerMeter: MeterRecord = { ...baseMeter, meterKini: 140, pemakaian: 40, biayaAir: 200000, totalTagihan: 200000, sisaTagihan: 200000 };
    const commitAllowed = resolveSaveMeterCommitAllowed({
      opId: 'OP-OLD',
      latestOpId: 'OP-NEW',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true
    });
    expect(commitAllowed).toBe(false);

    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-OLD',
      latestOpId: 'OP-NEW',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 1,
      existingMeter: baseMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [newerMeter],
      currentCustomers: [{ ...baseCustomer, tunggakan: 200000, status: 'BELUM LUNAS' }]
    });

    expect(res.action).toBe('skipped_superseded_meter_op');
    expect(res.nextMeters[0]).toBe(newerMeter);
    expect(res.nextCustomers[0].tunggakan).toBe(200000);
  });

  it('5. reconciles meter sisaTagihan and terbayar using customers.tunggakan as sole authority', () => {
    const result = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, tunggakan: 35000, status: 'BELUM LUNAS' }],
      meterRecords: [{ ...baseMeter, totalTagihan: 50000, biayaAir: 50000, terbayar: 0, sisaTagihan: 50000, status: 'BELUM LUNAS' }],
      defaultTarif: 5000
    });

    expect(result.customers[0]).toMatchObject({ tunggakan: 35000, status: 'BELUM LUNAS' });
    expect(result.meterRecords[0]).toMatchObject({ totalTagihan: 50000, sisaTagihan: 35000, terbayar: 15000, status: 'BELUM LUNAS' });
  });

  it('6. ensures legacy LUNAS status never zeroes out positive authoritative tunggakan', () => {
    const result = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, tunggakan: 50000, status: 'LUNAS' }],
      meterRecords: [{ ...baseMeter, totalTagihan: 50000, sisaTagihan: 0, terbayar: 50000, status: 'LUNAS' }],
      defaultTarif: 5000
    });

    expect(result.customers[0]).toMatchObject({ tunggakan: 50000, status: 'BELUM LUNAS' });
    expect(result.meterRecords[0]).toMatchObject({ totalTagihan: 50000, sisaTagihan: 50000, terbayar: 0, status: 'BELUM LUNAS' });
  });

  it('7. ensures legacy BELUM LUNAS status never invents tunggakan when authoritative balance is zero', () => {
    const result = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, tunggakan: 0, status: 'BELUM LUNAS' }],
      meterRecords: [{ ...baseMeter, totalTagihan: 50000, sisaTagihan: 50000, terbayar: 0, status: 'BELUM LUNAS', isRecorded: true }],
      defaultTarif: 5000
    });

    expect(result.customers[0]).toMatchObject({ tunggakan: 0, status: 'LUNAS' });
    expect(result.meterRecords[0]).toMatchObject({ totalTagihan: 50000, sisaTagihan: 0, terbayar: 50000, status: 'LUNAS' });

    const unrecorded = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, tunggakan: 0, status: 'BELUM LUNAS' }],
      meterRecords: [{ ...baseMeter, totalTagihan: 0, biayaAir: 0, meterKini: 100, pemakaian: 0, sisaTagihan: 25000, status: 'BELUM LUNAS', isRecorded: false }],
      defaultTarif: 5000
    });
    expect(unrecorded.meterRecords[0]).toMatchObject({ sisaTagihan: 0, status: 'BELUM INPUT' });
  });

  it('8. lifts totalTagihan when raw totalTagihan is zero but authoritative tunggakan is positive', () => {
    const result = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, tunggakan: 50000, status: 'BELUM LUNAS' }],
      meterRecords: [{ ...baseMeter, meterKini: 100, pemakaian: 0, biayaAir: 0, tunggakanLalu: 0, totalTagihan: 0, terbayar: 0, sisaTagihan: 0, status: 'LUNAS', isRecorded: false }],
      defaultTarif: 5000
    });

    expect(result.meterRecords[0]).toMatchObject({
      totalTagihan: 50000,
      sisaTagihan: 50000,
      terbayar: 0,
      status: 'BELUM LUNAS'
    });
  });

  it('9. produces identical balances for cloud sync and JSON restore, and creates missing meter stubs only when requested', () => {
    const customers: Customer[] = [
      { ...baseCustomer, id: 'A001', tunggakan: 40000, status: 'LUNAS' },
      { id: 'A002', nama: 'Siti', meterAwal: 20, tunggakan: 25000, status: 'BELUM LUNAS' }
    ];
    const meters: MeterRecord[] = [
      { ...baseMeter, id: 'A001', totalTagihan: 60000, sisaTagihan: 10000, terbayar: 50000, status: 'LUNAS' }
    ];

    const synced = reconcileBalancesByCustomerAuthority({ customers, meterRecords: meters, defaultTarif: 5000 });
    const restored = reconcileBalancesByCustomerAuthority({ customers, meterRecords: meters, defaultTarif: 5000, createMissingMeters: true });

    expect(restored.customers).toEqual(synced.customers);
    expect(restored.meterRecords.find(m => m.id === 'A001')).toEqual(synced.meterRecords.find(m => m.id === 'A001'));
    expect(restored.meterRecords.find(m => m.id === 'A002')).toMatchObject({
      id: 'A002',
      meterLalu: 20,
      meterKini: 20,
      tunggakanLalu: 25000,
      totalTagihan: 25000,
      sisaTagihan: 25000,
      terbayar: 0,
      status: 'BELUM LUNAS',
      isRecorded: false
    });
  });

  it('10. handles null and undefined sisaTagihan for both matched customers and orphan meters', () => {
    const result = reconcileBalancesByCustomerAuthority({
      customers: [{ ...baseCustomer, id: 'A001', tunggakan: 15000, status: 'BELUM LUNAS' }],
      meterRecords: [
        { ...baseMeter, id: 'A001', totalTagihan: 50000, sisaTagihan: null as unknown as number, terbayar: 0 },
        { ...baseMeter, id: 'ORPHAN-1', meterKini: 108, pemakaian: 8, biayaAir: 40000, totalTagihan: 40000, sisaTagihan: undefined as unknown as number, terbayar: 12000 }
      ],
      defaultTarif: 5000
    });

    expect(result.meterRecords.find(m => m.id === 'A001')).toMatchObject({ sisaTagihan: 15000, terbayar: 35000, status: 'BELUM LUNAS' });
    expect(result.meterRecords.find(m => m.id === 'ORPHAN-1')).toMatchObject({ sisaTagihan: 28000, terbayar: 12000, status: 'BELUM LUNAS' });
  });

  it('11. chains Reset Meter cleanly after a meter revision on the same draft', () => {
    const initial: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 70000 }],
      meterRecords: [{ ...baseMeter, tunggakanLalu: 20000, biayaAir: 50000, totalTagihan: 70000, terbayar: 0, sisaTagihan: 70000 }],
      transactions: []
    };

    const revised = applySequentialMeterRevision({
      draft: initial,
      targetUpper: 'A001',
      newMeterKini: 120,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 70000,
      logEntry: makeMeterLog({ meterKiniSesudah: 120, pemakaianSesudah: 20 }),
      dateStr: '2026-12-23 11:05:00',
      reason: 'Revisi angka'
    });
    expect(revised.nextDraft.customers[0].tunggakan).toBe(120000);

    const reset = applySequentialMeterReset({
      draft: revised.nextDraft,
      targetUpper: 'A001',
      defaultTarif: 5000,
      logEntry: makeMeterLog({ id: 'REV-RESET-1', tipe: 'BATAL_CATAT' }),
      dateStr: '2026-12-23 11:05:01',
      reason: 'Salah rumah'
    });

    expect(reset.applied).toBe(true);
    expect(reset.nextDraft.meterRecords[0]).toMatchObject({
      meterKini: 100,
      pemakaian: 0,
      biayaAir: 0,
      totalTagihan: 20000,
      terbayar: 0,
      sisaTagihan: 20000,
      isRecorded: false,
      status: 'BELUM LUNAS'
    });
    expect(reset.nextDraft.customers[0]).toMatchObject({ tunggakan: 20000, status: 'BELUM LUNAS' });
    expect(reset.nextDraft.meterRecords[0].revisionHistory).toHaveLength(2);
  });

  it('12. chains Reset Meter cleanly after a payment revision on the same draft', () => {
    const initial: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 60000 }],
      meterRecords: [{ ...baseMeter, tunggakanLalu: 30000, biayaAir: 50000, totalTagihan: 80000, terbayar: 20000, sisaTagihan: 60000 }],
      transactions: [makeTx({ totalTagihan: 80000, jumlahBayar: 20000, sisaTunggakan: 60000 })]
    };

    const payRev = applySequentialPaymentRevision({
      draft: initial,
      noTransaksi: 'TRX-202612-101',
      newJumlahBayar: 25000,
      newMetode: 'Transfer',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Naikkan nominal',
      isClosedPeriod: false,
      logEntry: makePaymentLog({ jumlahBayarSebelum: 20000, jumlahBayarSesudah: 25000 }),
      dateStr: '2026-12-23 11:06:00'
    });
    expect(payRev.nextDraft.meterRecords[0].terbayar).toBe(25000);

    const reset = applySequentialMeterReset({
      draft: payRev.nextDraft,
      targetUpper: 'A001',
      defaultTarif: 5000,
      logEntry: makeMeterLog({ id: 'REV-RESET-2', tipe: 'BATAL_CATAT' }),
      dateStr: '2026-12-23 11:06:01',
      reason: 'Reset setelah revisi bayar'
    });

    expect(reset.applied).toBe(true);
    expect(reset.nextDraft.meterRecords[0]).toMatchObject({ totalTagihan: 30000, terbayar: 25000, sisaTagihan: 5000, isRecorded: false });
    expect(reset.nextDraft.customers[0]).toMatchObject({ tunggakan: 5000, status: 'BELUM LUNAS' });
  });

  it('13. chains Reset Meter cleanly after a payment cancellation on the same draft', () => {
    const initial: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 50000 }],
      meterRecords: [{ ...baseMeter, tunggakanLalu: 20000, biayaAir: 50000, totalTagihan: 70000, terbayar: 20000, sisaTagihan: 50000 }],
      transactions: [makeTx({ totalTagihan: 70000, jumlahBayar: 20000, sisaTunggakan: 50000 })]
    };

    const cancelled = applySequentialPaymentCancel({
      draft: initial,
      noTransaksi: 'TRX-202612-101',
      cleanReason: 'Dobel input',
      logEntry: makePaymentLog({ id: 'REV-VOID-1', jumlahBayarSebelum: 20000, jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 11:07:00'
    });
    expect(cancelled.nextDraft.meterRecords[0].terbayar).toBe(0);

    const reset = applySequentialMeterReset({
      draft: cancelled.nextDraft,
      targetUpper: 'A001',
      defaultTarif: 5000,
      logEntry: makeMeterLog({ id: 'REV-RESET-3', tipe: 'BATAL_CATAT' }),
      dateStr: '2026-12-23 11:07:01',
      reason: 'Reset setelah batal bayar'
    });

    expect(reset.nextDraft.meterRecords[0]).toMatchObject({ totalTagihan: 20000, terbayar: 0, sisaTagihan: 20000, status: 'BELUM LUNAS' });
    expect(reset.nextDraft.customers[0]).toMatchObject({ tunggakan: 20000, status: 'BELUM LUNAS' });
  });

  it('14. preserves customer edit draft updates when Reset Meter runs afterward', () => {
    // Simulates handleUpdateCustomer updating name/address/tunggakan inside the shared draft before reset
    const editedDraft: BalanceDraftState = {
      customers: [{ ...baseCustomer, nama: 'Budi Santoso', tunggakan: 55000, status: 'BELUM LUNAS' }],
      meterRecords: [{ ...baseMeter, nama: 'Budi Santoso', tunggakanLalu: 15000, biayaAir: 50000, totalTagihan: 65000, terbayar: 10000, sisaTagihan: 55000 }],
      transactions: []
    };

    const reset = applySequentialMeterReset({
      draft: editedDraft,
      targetUpper: 'A001',
      defaultTarif: 5000,
      logEntry: makeMeterLog({ id: 'REV-RESET-4', tipe: 'BATAL_CATAT' }),
      dateStr: '2026-12-23 11:08:00',
      reason: 'Reset setelah edit pelanggan'
    });

    expect(reset.nextDraft.customers[0]).toMatchObject({ nama: 'Budi Santoso', tunggakan: 5000, status: 'BELUM LUNAS' });
    expect(reset.nextDraft.meterRecords[0]).toMatchObject({ nama: 'Budi Santoso', totalTagihan: 15000, terbayar: 10000, sisaTagihan: 5000 });
  });

  it('15. retains every preceding mutation across chained balance draft operations in a single tick', () => {
    // Chain A: reviseMeter -> rollbackOptimisticPayment -> reviseMeter
    let draftA: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 30000 }],
      meterRecords: [{ ...baseMeter, tunggakanLalu: 0, biayaAir: 50000, totalTagihan: 50000, terbayar: 20000, sisaTagihan: 30000 }],
      transactions: [makeTx({ noTransaksi: 'TRX-OPT', totalTagihan: 50000, jumlahBayar: 20000, sisaTunggakan: 30000 })]
    };

    draftA = applySequentialMeterRevision({
      draft: draftA,
      targetUpper: 'A001',
      newMeterKini: 114,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 30000,
      logEntry: makeMeterLog({ meterKiniSesudah: 114, pemakaianSesudah: 14 }),
      dateStr: '2026-12-23 11:09:00',
      reason: 'Revisi 1'
    }).nextDraft;
    // total=70k, terbayar=20k, sisa=50k
    expect(draftA.customers[0].tunggakan).toBe(50000);

    // Simulate rollbackOptimisticPayment on shared draft
    draftA = {
      customers: rollbackCustomerPaymentDeltaClamped(draftA.customers, 'A001', 20000, draftA.meterRecords[0].totalTagihan),
      meterRecords: rollbackMeterRecordPaymentDelta(draftA.meterRecords, 'A001', 20000),
      transactions: removeOptimisticTransactionById(draftA.transactions, 'TRX-OPT')
    };
    // total=70k, terbayar=0, sisa=70k
    expect(draftA.customers[0].tunggakan).toBe(70000);
    expect(draftA.meterRecords[0]).toMatchObject({ terbayar: 0, sisaTagihan: 70000 });

    draftA = applySequentialMeterRevision({
      draft: draftA,
      targetUpper: 'A001',
      newMeterKini: 116,
      newMeterLalu: 100,
      defaultTarif: 5000,
      fallbackTunggakan: 70000,
      logEntry: makeMeterLog({ id: 'REV-M-102', meterKiniSesudah: 116, pemakaianSesudah: 16 }),
      dateStr: '2026-12-23 11:09:01',
      reason: 'Revisi 2'
    }).nextDraft;
    expect(draftA.customers[0].tunggakan).toBe(80000);
    expect(draftA.meterRecords[0]).toMatchObject({ totalTagihan: 80000, terbayar: 0, sisaTagihan: 80000 });

    // Chain B: cancelPayment -> resetMeter -> revisePayment
    let draftB: BalanceDraftState = {
      customers: [{ ...baseCustomer, tunggakan: 20000 }],
      meterRecords: [{ ...baseMeter, tunggakanLalu: 30000, biayaAir: 50000, totalTagihan: 80000, terbayar: 60000, sisaTagihan: 20000 }],
      transactions: [
        makeTx({ noTransaksi: 'TRX-1', totalTagihan: 80000, jumlahBayar: 40000, sisaTunggakan: 40000 }),
        makeTx({ noTransaksi: 'TRX-2', totalTagihan: 80000, jumlahBayar: 20000, sisaTunggakan: 20000 })
      ]
    };
    draftB = applySequentialPaymentCancel({
      draft: draftB,
      noTransaksi: 'TRX-2',
      cleanReason: 'Batal TRX-2',
      logEntry: makePaymentLog({ id: 'REV-V2', jumlahBayarSebelum: 20000, jumlahBayarSesudah: 0, tipe: 'BATAL_TRANSAKSI' }),
      dateStr: '2026-12-23 11:09:02'
    }).nextDraft;
    draftB = applySequentialMeterReset({
      draft: draftB,
      targetUpper: 'A001',
      defaultTarif: 5000,
      logEntry: makeMeterLog({ id: 'REV-RST', tipe: 'BATAL_CATAT' }),
      dateStr: '2026-12-23 11:09:03',
      reason: 'Reset'
    }).nextDraft;
    draftB = applySequentialPaymentRevision({
      draft: draftB,
      noTransaksi: 'TRX-1',
      newJumlahBayar: 25000,
      newMetode: 'Tunai',
      newKasir: 'Admin',
      newKeterangan: '',
      cleanReason: 'Sesuaikan TRX-1',
      isClosedPeriod: false,
      logEntry: makePaymentLog({ id: 'REV-P1', jumlahBayarSebelum: 40000, jumlahBayarSesudah: 25000 }),
      dateStr: '2026-12-23 11:09:04'
    }).nextDraft;

    expect(draftB.meterRecords[0]).toMatchObject({ totalTagihan: 30000, terbayar: 25000, sisaTagihan: 5000 });
    expect(draftB.customers[0]).toMatchObject({ tunggakan: 5000, status: 'BELUM LUNAS' });
  });

  it('16. keeps payment transactions intact after saveMeter rollback', () => {
    const txs: PaymentTransaction[] = [makeTx({ noTransaksi: 'TRX-KEEP', jumlahBayar: 20000, sisaTunggakan: 30000 })];
    const snapshotBefore = JSON.stringify(txs);

    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-TX',
      latestOpId: 'OP-TX',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 2,
      existingMeter: { ...baseMeter, totalTagihan: 50000, terbayar: 0, sisaTagihan: 50000 },
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [{ ...baseMeter, meterKini: 115, totalTagihan: 75000, terbayar: 20000, sisaTagihan: 55000 }],
      currentCustomers: [{ ...baseCustomer, tunggakan: 55000 }]
    });

    expect(res.action).toBe('rolled_back_reading_only');
    expect(JSON.stringify(txs)).toBe(snapshotBefore);
  });

  it('17. keeps the offline action queue untouched after saveMeter rollback', () => {
    setOfflineContext({ username: 'kasir1', periode: 'Desember 2026' });
    saveOfflineQueue([
      {
        id: 'OFF-1',
        createdAt: '2026-12-23T04:00:00.000Z',
        payload: { action: 'savePayment', noTransaksi: 'TRX-OFF-1' },
        username: 'kasir1',
        attempts: 0
      }
    ]);

    const res = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-OFF',
      latestOpId: 'OP-OFF',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 1,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 1,
      existingMeter: baseMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [{ ...baseMeter, meterKini: 115 }],
      currentCustomers: [baseCustomer]
    });

    expect(res.action).toBe('rolled_back_full');
    expect(loadOfflineQueue()).toHaveLength(1);
    expect(loadOfflineQueue()[0].id).toBe('OFF-1');
  });

  it('18. blocks stale async saveMeter commits and rollbacks across logout/login even with the same username', () => {
    const allowed = resolveSaveMeterCommitAllowed({
      opId: 'OP-S1',
      latestOpId: 'OP-S1',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 2, // user logged out and back in with identical username
      isSameActiveSession: true
    });
    expect(allowed).toBe(false);

    const newSessionMeter: MeterRecord = { ...baseMeter, meterKini: 150, totalTagihan: 250000, sisaTagihan: 250000 };
    const rollback = applySafeSaveMeterRollback({
      targetUpper: 'A001',
      opId: 'OP-S1',
      latestOpId: 'OP-S1',
      applySeqBefore: 1,
      currentApplySeq: 1,
      sessionEpochBefore: 1,
      currentSessionEpoch: 2,
      isSameActiveSession: true,
      meterVersionBefore: 1,
      currentMeterVersion: 1,
      paymentVersionBefore: 1,
      currentPaymentVersion: 1,
      existingMeter: baseMeter,
      prevCustomerBilling: { tunggakan: 50000, status: 'BELUM LUNAS' },
      currentMeters: [newSessionMeter],
      currentCustomers: [{ ...baseCustomer, tunggakan: 250000 }]
    });

    expect(rollback.action).toBe('skipped_stale_session');
    expect(rollback.nextMeters[0]).toBe(newSessionMeter);
    expect(rollback.nextCustomers[0].tunggakan).toBe(250000);
  });
});

describe('F-01 persistent PWA session helpers', () => {
  const sampleUser = {
    id: 'U001',
    username: 'admin',
    role: 'admin' as const,
    namaLengkap: 'Administrator',
    token: 'tok-abc-123'
  };

  it('round-trips a valid session envelope within 24h TTL', () => {
    const t0 = 1_700_000_000_000;
    const raw = serializePersistedSession(sampleUser, t0);
    const parsed = parsePersistedSession(raw, t0 + PERSISTED_SESSION_TTL_MS - 1);
    expect(parsed).not.toBeNull();
    expect(parsed?.expired).toBe(false);
    expect(parsed?.user).toEqual(sampleUser);
  });

  it('marks session as expired once TTL passes', () => {
    const t0 = 1_700_000_000_000;
    const raw = serializePersistedSession(sampleUser, t0);
    const parsed = parsePersistedSession(raw, t0 + PERSISTED_SESSION_TTL_MS);
    expect(parsed).not.toBeNull();
    expect(parsed?.expired).toBe(true);
  });

  it('migrates legacy sessionStorage user objects safely and rejects invalid JSON', () => {
    const legacy = JSON.stringify({
      id: 'U002',
      username: 'petugas1',
      role: 'PETUGAS',
      namaLengkap: 'Petugas Satu',
      token: 'tok-leg'
    });
    const migrated = parsePersistedSession(legacy, 1_700_000_000_000);
    expect(migrated).not.toBeNull();
    expect(migrated?.expired).toBe(false);
    expect(migrated?.user.role).toBe('petugas');
    expect(parsePersistedSession('{broken-json')).toBeNull();
    expect(parsePersistedSession(JSON.stringify({ id: 'U003' }))).toBeNull();
  });
});

describe('F-04 / F-10 Admin write feedback resolver', () => {
  const labels = {
    syncedTitle: 'Revisi Meter Berhasil',
    syncedMessage: 'Budi • Meter Kini menjadi 120 m³',
    queuedMessage: 'Budi • Revisi meter disimpan di antrean offline menunggu sinkronisasi.'
  };

  it('returns green success popup only when status is synced', () => {
    const fb = resolveAdminWriteFeedback({ status: 'synced', ok: true, queued: false }, labels);
    expect(fb.popup?.variant).toBe('success');
    expect(fb.popup?.title).toBe(labels.syncedTitle);
    expect(fb.toast).toBeUndefined();
  });

  it('returns amber queued popup when queued (and appends note if photo dropped)', () => {
    const fb = resolveAdminWriteFeedback(
      { status: 'queued', ok: false, queued: true, photoDropped: true },
      labels
    );
    expect(fb.popup?.variant).toBe('queued');
    expect(fb.popup?.message).toContain('foto tidak ikut tersimpan');
    expect(fb.toast).toBeUndefined();
  });

  it('returns empty feedback when authRequired so auth-expired flow takes over', () => {
    const fb = resolveAdminWriteFeedback(
      { status: 'queued', ok: false, queued: true, authRequired: true },
      labels
    );
    expect(fb.popup).toBeUndefined();
    expect(fb.toast).toBeUndefined();
  });

  it('returns error toast (and no success popup) on rejected or failed writes', () => {
    const rej = resolveAdminWriteFeedback(
      { status: 'rejected', ok: false, queued: false, message: 'Ditolak karena OVERPAYMENT' },
      labels
    );
    expect(rej.popup).toBeUndefined();
    expect(rej.toast?.type).toBe('error');
    expect(rej.toast?.message).toContain('OVERPAYMENT');

    const fail = resolveAdminWriteFeedback(
      { status: 'failed', ok: false, queued: false, code: 'QUEUE_FULL', message: 'Antrean penuh.' },
      labels
    );
    expect(fail.popup).toBeUndefined();
    expect(fail.toast?.type).toBe('error');
  });
});

describe('M-01 fixed 24h session TTL persistence', () => {
  const adminUser = {
    id: 'U001',
    username: 'admin',
    role: 'admin' as const,
    namaLengkap: 'Administrator',
    token: 'tok-fixed-1'
  };

  it('preserves original login expiresAt when PWA reopens before TTL ends', () => {
    const tLogin = 1_700_000_000_000;
    const initial = persistSessionEnvelopeForUser(null, adminUser, tLogin);
    expect(initial.expired).toBe(false);
    expect(initial.expiresAt).toBe(tLogin + PERSISTED_SESSION_TTL_MS);

    // Reopen app 20 hours later — expiresAt MUST stay anchored to login time
    const tReopen = tLogin + 20 * 60 * 60 * 1000;
    const reopened = persistSessionEnvelopeForUser(initial.serialized, adminUser, tReopen);
    expect(reopened.expired).toBe(false);
    expect(reopened.savedAt).toBe(tLogin);
    expect(reopened.expiresAt).toBe(tLogin + PERSISTED_SESSION_TTL_MS);

    const parsed = parsePersistedSession(reopened.serialized, tReopen);
    expect(parsed?.expired).toBe(false);
    expect(parsed?.expiresAt).toBe(tLogin + PERSISTED_SESSION_TTL_MS);
  });

  it('does not resurrect session once fixed 24h TTL has elapsed', () => {
    const tLogin = 1_700_000_000_000;
    const initial = persistSessionEnvelopeForUser(null, adminUser, tLogin);
    const tExpired = tLogin + PERSISTED_SESSION_TTL_MS + 1000;
    const afterExpiry = persistSessionEnvelopeForUser(initial.serialized, adminUser, tExpired);
    expect(afterExpiry.expired).toBe(true);
    expect(afterExpiry.serialized).toBe('');
  });

  it('issues fresh 24h TTL on account switch or new token, and preserves fallback bounds if storage was cleared', () => {
    const tLogin = 1_700_000_000_000;
    const initial = persistSessionEnvelopeForUser(null, adminUser, tLogin);
    const tLater = tLogin + 5 * 60 * 60 * 1000;

    // Fallback bounds preserve expiresAt even when raw localStorage entry is temporarily absent
    const fromFallback = persistSessionEnvelopeForUser(null, adminUser, tLater, {
      savedAt: initial.savedAt,
      expiresAt: initial.expiresAt
    });
    expect(fromFallback.expired).toBe(false);
    expect(fromFallback.expiresAt).toBe(initial.expiresAt);

    // New token starts a fresh session
    const renewed = persistSessionEnvelopeForUser(initial.serialized, { ...adminUser, token: 'tok-fixed-2' }, tLater);
    expect(renewed.expired).toBe(false);
    expect(renewed.expiresAt).toBe(tLater + PERSISTED_SESSION_TTL_MS);

    // Different account starts a fresh session
    const switched = persistSessionEnvelopeForUser(
      initial.serialized,
      { ...adminUser, id: 'U002', username: 'petugas', role: 'petugas', token: 'tok-petugas' },
      tLater
    );
    expect(switched.expired).toBe(false);
    expect(switched.expiresAt).toBe(tLater + PERSISTED_SESSION_TTL_MS);
  });

  it('migrates legacy unversioned session with a single fixed 24h TTL from migration moment', () => {
    const tMigrate = 1_700_000_000_000;
    const legacyRaw = JSON.stringify({
      id: 'U002',
      username: 'petugas1',
      role: 'petugas',
      namaLengkap: 'Petugas Satu',
      token: 'tok-leg'
    });
    const migrated = persistSessionEnvelopeForUser(legacyRaw, {
      id: 'U002',
      username: 'petugas1',
      role: 'petugas',
      namaLengkap: 'Petugas Satu',
      token: 'tok-leg'
    }, tMigrate);
    expect(migrated.expired).toBe(false);
    expect(migrated.expiresAt).toBe(tMigrate + PERSISTED_SESSION_TTL_MS);

    const nextLaunch = persistSessionEnvelopeForUser(migrated.serialized, {
      id: 'U002',
      username: 'petugas1',
      role: 'petugas',
      namaLengkap: 'Petugas Satu',
      token: 'tok-leg'
    }, tMigrate + 10 * 60 * 60 * 1000);
    expect(nextLaunch.expiresAt).toBe(tMigrate + PERSISTED_SESSION_TTL_MS);
  });
});

describe('M-02 targeted rollback helpers on failed writes', () => {
  it('blocks rollback when session, sync seq, opId, paymentVersion, or meterVersion changed', () => {
    const base = {
      isSameSession: true,
      applySeqBefore: 3,
      currentApplySeq: 3,
      expectedOpId: 'op-1',
      currentOpId: 'op-1',
      expectedPaymentVersion: 2,
      currentPaymentVersion: 2,
      expectedMeterVersion: 5,
      currentMeterVersion: 5
    };
    expect(resolveTargetedRollbackStatus(base)).toBe('ok');
    expect(resolveTargetedRollbackStatus({ ...base, isSameSession: false })).toBe('skipped_stale_session');
    expect(resolveTargetedRollbackStatus({ ...base, currentApplySeq: 4 })).toBe('skipped_stale_sync');
    expect(resolveTargetedRollbackStatus({ ...base, currentOpId: 'op-2' })).toBe('skipped_newer_op');
    expect(resolveTargetedRollbackStatus({ ...base, currentPaymentVersion: 3 })).toBe('skipped_newer_payment');
    expect(resolveTargetedRollbackStatus({ ...base, currentMeterVersion: 6 })).toBe('skipped_newer_meter');
  });

  it('restores unrecorded tariff snapshots without overwriting recorded meters', () => {
    const meters: MeterRecord[] = [
      { id: 'P001', nama: 'A', meterLalu: 10, meterKini: 10, pemakaian: 0, tarif: 4000, biayaAir: 0, tunggakanLalu: 5000, totalTagihan: 5000, terbayar: 0, sisaTagihan: 5000, status: 'BELUM LUNAS', isRecorded: false, tanggalInput: '2026-12-01' },
      { id: 'P002', nama: 'B', meterLalu: 10, meterKini: 15, pemakaian: 5, tarif: 3000, biayaAir: 15000, tunggakanLalu: 0, totalTagihan: 15000, terbayar: 0, sisaTagihan: 15000, status: 'BELUM LUNAS', isRecorded: true, tanggalInput: '2026-12-01' }
    ];
    const snaps = new Map([
      ['P001', { tarif: 3000, biayaAir: 0, totalTagihan: 5000, sisaTagihan: 5000, status: 'BELUM LUNAS' as const }],
      ['P002', { tarif: 2500, biayaAir: 12500, totalTagihan: 12500, sisaTagihan: 12500, status: 'BELUM LUNAS' as const }]
    ]);
    const restored = restoreUnrecordedTariffSnapshots(meters, 4000, snaps);
    expect(restored[0].tarif).toBe(3000);
    expect(restored[1].tarif).toBe(3000); // recorded row untouched
  });

  it('restores deleted/updated entities and removes only added unrecorded rows', () => {
    const prevCust: Customer = { id: 'P001', nama: 'Budi', meterAwal: 10, tunggakan: 50000, status: 'BELUM LUNAS' };
    const otherCust: Customer = { id: 'P002', nama: 'Siti', meterAwal: 5, tunggakan: 0, status: 'LUNAS' };
    expect(restoreSingleEntityInList([otherCust], 'P001', prevCust)).toHaveLength(2);
    expect(restoreSingleEntityInList([{ ...prevCust, nama: 'Budi Edit' }, otherCust], 'P001', prevCust)[0].nama).toBe('Budi');

    const addedIds = new Set(['P003', 'P004']);
    const meters: MeterRecord[] = [
      { id: 'P002', nama: 'Siti', meterLalu: 5, meterKini: 5, pemakaian: 0, tarif: 3000, biayaAir: 0, tunggakanLalu: 0, totalTagihan: 0, terbayar: 0, sisaTagihan: 0, status: 'BELUM INPUT', isRecorded: false, tanggalInput: '2026-12-01' },
      { id: 'P003', nama: 'Baru', meterLalu: 0, meterKini: 0, pemakaian: 0, tarif: 3000, biayaAir: 0, tunggakanLalu: 0, totalTagihan: 0, terbayar: 0, sisaTagihan: 0, status: 'BELUM INPUT', isRecorded: false, tanggalInput: '2026-12-01' },
      { id: 'P004', nama: 'Sudah Catat', meterLalu: 0, meterKini: 5, pemakaian: 5, tarif: 3000, biayaAir: 15000, tunggakanLalu: 0, totalTagihan: 15000, terbayar: 0, sisaTagihan: 15000, status: 'BELUM LUNAS', isRecorded: true, tanggalInput: '2026-12-01' }
    ];
    const cleaned = removeAddedRecordsById(meters, addedIds, m => Boolean(m.isRecorded));
    expect(cleaned.map(m => m.id)).toEqual(['P002', 'P004']);
  });

  it('restores transaction snapshot only when latest revision log matches the failed action', () => {
    const prevTx: PaymentTransaction = {
      noTransaksi: 'TX-100',
      tanggal: '2026-12-10 10:00:00',
      idPelanggan: 'P001',
      namaPelanggan: 'Budi',
      totalTagihan: 50000,
      jumlahBayar: 20000,
      sisaTunggakan: 30000,
      statusPembayaran: 'CICILAN',
      keterangan: 'Bayar',
      metode: 'Tunai',
      kasir: 'Admin',
      revisionHistory: []
    };
    const revisedFailedTx: PaymentTransaction = {
      ...prevTx,
      jumlahBayar: 30000,
      revisionHistory: [{ id: 'REV-TX-1', timestamp: '2026-12-10 10:05:00', jumlahBayarSebelum: 20000, jumlahBayarSesudah: 30000, metodeSebelum: 'Tunai', metodeSesudah: 'Tunai', alasan: 'Ubah', petugas: 'Admin', tipe: 'REVISI_NOMINAL' }]
    };
    const supersededTx: PaymentTransaction = {
      ...prevTx,
      jumlahBayar: 40000,
      revisionHistory: [{ id: 'REV-TX-2', timestamp: '2026-12-10 10:06:00', jumlahBayarSebelum: 30000, jumlahBayarSesudah: 40000, metodeSebelum: 'Tunai', metodeSesudah: 'Tunai', alasan: 'Baru', petugas: 'Admin', tipe: 'REVISI_NOMINAL' }]
    };
    expect(restoreTransactionSnapshotInList([revisedFailedTx], 'TX-100', prevTx, 'REV-TX-1')[0].jumlahBayar).toBe(20000);
    expect(restoreTransactionSnapshotInList([supersededTx], 'TX-100', prevTx, 'REV-TX-1')[0].jumlahBayar).toBe(40000);
  });
});

describe('L-01 cross-account async callback guard', () => {
  it('allows callback only when sessionEpoch and username match case-insensitively', () => {
    expect(isSameActiveAsyncSession(3, 'admin', 3, 'Admin')).toBe(true);
    expect(isSameActiveAsyncSession(3, 'admin', 4, 'admin')).toBe(false);
    expect(isSameActiveAsyncSession(3, 'admin', 3, 'petugas1')).toBe(false);
    expect(isSameActiveAsyncSession(3, 'admin', 3, undefined)).toBe(false);
    expect(isSameActiveAsyncSession(3, '', 3, '')).toBe(false);
  });
});

describe('R-01 atomic payment rollback and safe pull guard', () => {
  const prevCustomer: Customer = {
    id: 'P001',
    nama: 'Budi',
    meterAwal: 10,
    tunggakan: 30000,
    status: 'BELUM LUNAS'
  };
  const optimisticCustomer: Customer = {
    ...prevCustomer,
    tunggakan: 20000
  };
  const prevMeter: MeterRecord = {
    id: 'P001',
    nama: 'Budi',
    meterLalu: 10,
    meterKini: 20,
    pemakaian: 10,
    tarif: 5000,
    biayaAir: 50000,
    tunggakanLalu: 0,
    totalTagihan: 50000,
    status: 'BELUM LUNAS',
    terbayar: 20000,
    sisaTagihan: 30000,
    tanggalInput: '10 Des 2026',
    isRecorded: true
  };
  const optimisticMeter: MeterRecord = {
    ...prevMeter,
    terbayar: 30000,
    sisaTagihan: 20000
  };
  const prevTx: PaymentTransaction = {
    noTransaksi: 'TX-200',
    tanggal: '2026-12-10 10:00:00',
    idPelanggan: 'P001',
    namaPelanggan: 'Budi',
    totalTagihan: 50000,
    jumlahBayar: 20000,
    sisaTunggakan: 30000,
    statusPembayaran: 'CICILAN',
    keterangan: 'Bayar awal',
    metode: 'Tunai',
    kasir: 'Admin',
    revisionHistory: []
  };
  const optimisticTx: PaymentTransaction = {
    ...prevTx,
    jumlahBayar: 30000,
    sisaTunggakan: 20000,
    revisionHistory: [
      {
        id: 'REV-TX-200',
        timestamp: '2026-12-10 10:05:00',
        jumlahBayarSebelum: 20000,
        jumlahBayarSesudah: 30000,
        metodeSebelum: 'Tunai',
        metodeSesudah: 'Tunai',
        alasan: 'Koreksi',
        petugas: 'Admin',
        tipe: 'REVISI_NOMINAL'
      }
    ]
  };

  it('restores transaction, customer, meter, and draft atomically only when rollbackStatus is ok', () => {
    const draft: BalanceDraftState = {
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter]
    };
    const res = applyAtomicPaymentMutationRollback({
      rollbackStatus: 'ok',
      draft,
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter],
      txKey: 'TX-200',
      previousTx: prevTx,
      expectedRevisionLogId: 'REV-TX-200',
      targetCustomerUpper: 'P001',
      previousCustomer: prevCustomer,
      previousMeter: prevMeter
    });
    expect(res.applied).toBe(true);
    expect(res.transactions[0].jumlahBayar).toBe(20000);
    expect(res.customers[0].tunggakan).toBe(30000);
    expect(res.meterRecords[0].terbayar).toBe(20000);
    expect(res.draft?.transactions[0].jumlahBayar).toBe(20000);
    expect(res.draft?.customers[0].tunggakan).toBe(30000);
    expect(res.draft?.meterRecords[0].terbayar).toBe(20000);
  });

  it('skips transaction, customer, meter, and draft rollback on skipped_newer_payment without partial revert', () => {
    const draft: BalanceDraftState = {
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter]
    };
    const res = applyAtomicPaymentMutationRollback({
      rollbackStatus: 'skipped_newer_payment',
      draft,
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter],
      txKey: 'TX-200',
      previousTx: prevTx,
      expectedRevisionLogId: 'REV-TX-200',
      targetCustomerUpper: 'P001',
      previousCustomer: prevCustomer,
      previousMeter: prevMeter
    });
    expect(res.applied).toBe(false);
    expect(res.transactions).toEqual([optimisticTx]);
    expect(res.customers).toEqual([optimisticCustomer]);
    expect(res.meterRecords).toEqual([optimisticMeter]);
    expect(res.draft).toEqual(draft);
  });

  it('skips rollback on skipped_newer_meter and blocks safe pull when queue, inflight, or optimistic payments are active', () => {
    const draft: BalanceDraftState = {
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter]
    };
    const res = applyAtomicPaymentMutationRollback({
      rollbackStatus: 'skipped_newer_meter',
      draft,
      transactions: [optimisticTx],
      customers: [optimisticCustomer],
      meterRecords: [optimisticMeter],
      txKey: 'TX-200',
      previousTx: prevTx,
      expectedRevisionLogId: 'REV-TX-200',
      targetCustomerUpper: 'P001',
      previousCustomer: prevCustomer,
      previousMeter: prevMeter
    });
    expect(res.applied).toBe(false);
    expect(res.transactions[0].jumlahBayar).toBe(30000);
    expect(res.customers[0].tunggakan).toBe(20000);
    expect(res.meterRecords[0].terbayar).toBe(30000);

    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: false,
        hasInflight: false,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        rollbackStatus: 'skipped_newer_meter'
      })
    ).toBe(true);
    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: true,
        hasInflight: false,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        rollbackStatus: 'skipped_newer_meter'
      })
    ).toBe(false);
    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: false,
        hasInflight: true,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        rollbackStatus: 'skipped_newer_payment'
      })
    ).toBe(false);
    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: false,
        hasInflight: false,
        inFlightPaymentCount: 1,
        pendingOptimisticPaymentCount: 0,
        rollbackStatus: 'skipped_newer_payment'
      })
    ).toBe(false);
    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: false,
        hasInflight: false,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 1,
        rollbackStatus: 'skipped_newer_payment'
      })
    ).toBe(false);
    expect(
      canSafePullAfterSkippedRollback({
        sameSession: true,
        hasPendingOffline: false,
        hasInflight: false,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        rollbackStatus: 'skipped_stale_sync'
      })
    ).toBe(false);
  });
});

describe('R-02 safe bulk replace-master and append-missing rollback', () => {
  const existingCustomer: Customer = {
    id: 'P001',
    nama: 'Lama',
    meterAwal: 10,
    tunggakan: 10000,
    status: 'BELUM LUNAS'
  };
  const existingMeter: MeterRecord = {
    id: 'P001',
    nama: 'Lama',
    meterLalu: 10,
    meterKini: 12,
    pemakaian: 2,
    tarif: 5000,
    biayaAir: 10000,
    tunggakanLalu: 0,
    totalTagihan: 10000,
    status: 'BELUM LUNAS',
    terbayar: 0,
    sisaTagihan: 10000,
    tanggalInput: '10 Des 2026',
    isRecorded: true
  };

  it('blocks replace-master rollback when mutation signature changes or active payments exist', () => {
    const sigBefore = captureBalanceMutationSignature(
      new Map([['P001', 1]]),
      new Map([['P001', 2]])
    );
    const sigAfterMeter = captureBalanceMutationSignature(
      new Map([['P001', 2]]),
      new Map([['P001', 2]])
    );
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 5,
        currentApplySeq: 5,
        expectedOpId: 'bulk-1',
        currentOpId: 'bulk-1',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigBefore,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0
      })
    ).toBe('ok');
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 5,
        currentApplySeq: 5,
        expectedOpId: 'bulk-1',
        currentOpId: 'bulk-1',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigAfterMeter,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0
      })
    ).toBe('skipped_mutation_changed');
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 5,
        currentApplySeq: 5,
        expectedOpId: 'bulk-1',
        currentOpId: 'bulk-1',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigBefore,
        inFlightPaymentCount: 1,
        pendingOptimisticPaymentCount: 0
      })
    ).toBe('skipped_active_payment');
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 5,
        currentApplySeq: 5,
        expectedOpId: 'bulk-1',
        currentOpId: 'bulk-1',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigBefore,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 1
      })
    ).toBe('skipped_active_payment');
  });

  it('prevents replace-master rollback from clearing a draft that received newer mutations', () => {
    const sigBefore = captureBalanceMutationSignature(new Map(), new Map());
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 1,
        currentApplySeq: 1,
        expectedOpId: 'bulk-2',
        currentOpId: 'bulk-2',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigBefore,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        draftUnchanged: false
      })
    ).toBe('skipped_mutation_changed');
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 1,
        currentApplySeq: 1,
        expectedOpId: 'bulk-2',
        currentOpId: 'bulk-3',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigBefore,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        draftUnchanged: true
      })
    ).toBe('skipped_newer_op');
  });

  it('merges append-missing records into an active draft without duplicating IDs case-insensitively', () => {
    const draft: BalanceDraftState = {
      customers: [existingCustomer],
      meterRecords: [existingMeter],
      transactions: []
    };
    const duplicateCustomer: Customer = { ...existingCustomer, id: 'p001', nama: 'Duplikat' };
    const newCustomer: Customer = { ...existingCustomer, id: 'P002', nama: 'Baru' };
    const duplicateMeter: MeterRecord = { ...existingMeter, id: 'p001', isRecorded: false };
    const newMeter: MeterRecord = { ...existingMeter, id: 'P002', nama: 'Baru', isRecorded: false };

    const merged = mergeBulkAppendIntoDraft(
      draft,
      [duplicateCustomer, newCustomer],
      [duplicateMeter, newMeter]
    );
    expect(merged.customers.map(c => c.id)).toEqual(['P001', 'P002']);
    expect(merged.meterRecords.map(m => m.id)).toEqual(['P001', 'P002']);
  });

  it('removes only added IDs on append-missing failure while preserving existing and isRecorded rows', () => {
    const addedCustomer: Customer = { ...existingCustomer, id: 'P002', nama: 'Baru' };
    const addedRecordedCustomer: Customer = { ...existingCustomer, id: 'P003', nama: 'Tercatat' };
    const addedUnrecordedMeter: MeterRecord = { ...existingMeter, id: 'P002', isRecorded: false };
    const addedRecordedMeter: MeterRecord = { ...existingMeter, id: 'P003', isRecorded: true };
    const addedIds = new Set(['P002', 'P003']);

    const remainingCustomers = removeAddedRecordsById(
      [existingCustomer, addedCustomer, addedRecordedCustomer],
      addedIds
    );
    const remainingMeters = removeAddedRecordsById(
      [existingMeter, addedUnrecordedMeter, addedRecordedMeter],
      addedIds,
      m => Boolean(m.isRecorded)
    );
    expect(remainingCustomers.map(c => c.id)).toEqual(['P001']);
    expect(remainingMeters.map(m => m.id)).toEqual(['P001', 'P003']);
  });
});

describe('R-03 post-commit orphan offline photo cleanup', () => {
  it('deletes a newly created unreferenced offline photo when status is failed', () => {
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [{ fotoMeter: 'idb:old-photo-1' }],
        queueFotoRefs: [],
        deadLetterFotoRefs: []
      })
    ).toBe(true);
  });

  it('protects oldFotoRef, rejected status, active post-rollback meters, queued items, and dead-letters', () => {
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:old-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [],
        queueFotoRefs: [],
        deadLetterFotoRefs: []
      })
    ).toBe(false);
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'rejected',
        postRollbackMeters: [],
        queueFotoRefs: [],
        deadLetterFotoRefs: []
      })
    ).toBe(false);
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [{ fotoMeter: 'idb:new-photo-1' }],
        queueFotoRefs: [],
        deadLetterFotoRefs: []
      })
    ).toBe(false);
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [],
        queueFotoRefs: ['idb:new-photo-1'],
        deadLetterFotoRefs: []
      })
    ).toBe(false);
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [],
        queueFotoRefs: [],
        deadLetterFotoRefs: ['idb:new-photo-1']
      })
    ).toBe(false);
  });
});

describe('V-01 safe-pull post-await session and mutation guard', () => {
  const baseSafeParams = {
    sessionEpochBefore: 2,
    currentSessionEpoch: 2,
    actionUsername: 'admin',
    currentUsername: 'Admin',
    hasPendingOffline: false,
    hasInflight: false,
    inFlightPaymentCount: 0,
    pendingOptimisticPaymentCount: 0,
    hasNewPendingDraft: false
  };

  it('cancels safe-pull apply when sessionEpoch changes after await', () => {
    expect(isPullApplySafe({ ...baseSafeParams, currentSessionEpoch: 3 })).toBe(false);
  });

  it('cancels safe-pull apply when username changes after await', () => {
    expect(isPullApplySafe({ ...baseSafeParams, currentUsername: 'petugas1' })).toBe(false);
  });

  it('cancels safe-pull apply when a new payment or pending draft appears after await', () => {
    expect(isPullApplySafe({ ...baseSafeParams, inFlightPaymentCount: 1 })).toBe(false);
    expect(isPullApplySafe({ ...baseSafeParams, pendingOptimisticPaymentCount: 1 })).toBe(false);
    expect(isPullApplySafe({ ...baseSafeParams, hasNewPendingDraft: true })).toBe(false);
  });

  it('allows safe-pull apply when session, queue, inflight, and payment guards are all clean', () => {
    expect(isPullApplySafe(baseSafeParams)).toBe(true);
  });
});

describe('V-02 replace-master mutation signature covers addCustomer and saveMeter', () => {
  it('detects addCustomer and saveMeter operations via latestMeterOpRef in signature', () => {
    const baseSig = captureBalanceMutationSignature(new Map(), new Map(), new Map());
    const afterAddCustomer = captureBalanceMutationSignature(
      new Map(),
      new Map(),
      new Map([['P010', 'add-123']])
    );
    const afterSaveMeter = captureBalanceMutationSignature(
      new Map(),
      new Map(),
      new Map([['P001', 'm-456']])
    );
    expect(afterAddCustomer).not.toBe(baseSig);
    expect(afterSaveMeter).not.toBe(baseSig);
    expect(afterSaveMeter).not.toBe(afterAddCustomer);
  });

  it('blocks replace-master rollback when signature changes due to addCustomer or saveMeter', () => {
    const sigBefore = captureBalanceMutationSignature(new Map(), new Map(), new Map());
    const sigAfterSave = captureBalanceMutationSignature(
      new Map(),
      new Map(),
      new Map([['P001', 'm-456']])
    );
    expect(
      evaluateReplaceMasterRollbackAllowed({
        isSameSession: true,
        applySeqBefore: 3,
        currentApplySeq: 3,
        expectedOpId: 'bulk-10',
        currentOpId: 'bulk-10',
        mutationSigBefore: sigBefore,
        currentMutationSig: sigAfterSave,
        inFlightPaymentCount: 0,
        pendingOptimisticPaymentCount: 0,
        draftUnchanged: true
      })
    ).toBe('skipped_mutation_changed');
  });
});

describe('V-03 append-missing initializes draft from null and deduplicates sequential appends', () => {
  const baseCustomer: Customer = {
    id: 'P001',
    nama: 'Lama',
    meterAwal: 10,
    tunggakan: 0,
    status: 'LUNAS'
  };
  const baseMeter: MeterRecord = {
    id: 'P001',
    nama: 'Lama',
    meterLalu: 10,
    meterKini: 10,
    pemakaian: 0,
    tarif: 5000,
    biayaAir: 0,
    tunggakanLalu: 0,
    totalTagihan: 0,
    status: 'BELUM INPUT',
    terbayar: 0,
    sisaTagihan: 0,
    tanggalInput: '10 Des 2026',
    isRecorded: false
  };

  it('initializes a fresh draft from committed base state when pending draft was null', () => {
    const draftFromNull: BalanceDraftState = {
      customers: [baseCustomer],
      meterRecords: [baseMeter],
      transactions: []
    };
    const nextDraft = mergeBulkAppendIntoDraft(
      draftFromNull,
      [{ ...baseCustomer, id: 'P002', nama: 'Baru' }],
      [{ ...baseMeter, id: 'P002', nama: 'Baru' }]
    );
    expect(nextDraft).not.toBe(draftFromNull);
    expect(nextDraft.customers.map(c => c.id)).toEqual(['P001', 'P002']);
    expect(nextDraft.meterRecords.map(m => m.id)).toEqual(['P001', 'P002']);
  });

  it('does not produce duplicate IDs across two back-to-back append-missing merges', () => {
    const initialDraft: BalanceDraftState = {
      customers: [baseCustomer],
      meterRecords: [baseMeter],
      transactions: []
    };
    const afterFirst = mergeBulkAppendIntoDraft(
      initialDraft,
      [{ ...baseCustomer, id: 'P002', nama: 'Dua' }],
      [{ ...baseMeter, id: 'P002', nama: 'Dua' }]
    );
    const afterSecond = mergeBulkAppendIntoDraft(
      afterFirst,
      [
        { ...baseCustomer, id: 'p002', nama: 'Duplikat Dua' },
        { ...baseCustomer, id: 'P003', nama: 'Tiga' }
      ],
      [
        { ...baseMeter, id: 'p002', nama: 'Duplikat Dua' },
        { ...baseMeter, id: 'P003', nama: 'Tiga' }
      ]
    );
    expect(afterSecond.customers.map(c => c.id)).toEqual(['P001', 'P002', 'P003']);
    expect(afterSecond.meterRecords.map(m => m.id)).toEqual(['P001', 'P002', 'P003']);
  });
});

describe('V-04 fail-safe offline queue/dead-letter reading and inflight guard for photo cleanup', () => {
  it('cancels photo cleanup when queue or dead-letter storage is corrupted or unreadable', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: () => null,
      get length() { return store.size; }
    });
    try {
      store.set('air_system_offline_queue_v1', '{invalid-json');
      expect(readQueueAndDeadLetterPhotoRefsSafe()).toBeNull();
      store.delete('air_system_offline_queue_v1');

      store.set('air_system_offline_dead_v1', '{invalid-json');
      expect(readQueueAndDeadLetterPhotoRefsSafe()).toBeNull();
      store.delete('air_system_offline_dead_v1');

      vi.stubGlobal('localStorage', {
        getItem: () => { throw new Error('storage read failed'); },
        setItem: () => {},
        removeItem: () => {},
        clear: () => {},
        key: () => null,
        length: 0
      });
      expect(readQueueAndDeadLetterPhotoRefsSafe()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [],
        queueFotoRefs: [],
        deadLetterFotoRefs: [],
        queueReadOk: false
      })
    ).toBe(false);
  });

  it('does not delete orphan photo when an inflight action is still running', () => {
    expect(
      shouldDeleteOrphanPhotoAfterRollback({
        candidateRef: 'idb:new-photo-1',
        oldFotoRef: 'idb:old-photo-1',
        status: 'failed',
        postRollbackMeters: [],
        queueFotoRefs: [],
        deadLetterFotoRefs: [],
        hasInflight: true,
        queueReadOk: true
      })
    ).toBe(false);
  });
});

describe('Wave 1 hardening regressions', () => {
  const GAS_URL = 'https://script.google.com/macros/s/AKfycbWave1Test/exec';

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); }
    });
    vi.stubGlobal('window', {
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    });
    vi.stubGlobal('navigator', { onLine: true });
    setWritesBlockedByApiVersion(false);
    clearOfflineQueue();
    clearOfflineDeadLetters();
    setOfflineContext({ username: 'admin1', periode: 'Desember 2026' });
  });

  afterEach(() => {
    clearOfflineQueue();
    clearOfflineDeadLetters();
    vi.unstubAllGlobals();
  });

  it('normalizeUserRole defaults unknown or empty roles to least-privilege pencatat', () => {
    expect(normalizeUserRole('admin')).toBe('admin');
    expect(normalizeUserRole('petugas')).toBe('petugas');
    expect(normalizeUserRole('pencatat')).toBe('pencatat');
    expect(normalizeUserRole('')).toBe('pencatat');
    expect(normalizeUserRole('unknown-role')).toBe('pencatat');
    expect(normalizeUserRole(null)).toBe('pencatat');
  });

  it('rejects non-GAS URLs in sendOrQueueActionWithResult', async () => {
    const res = await sendOrQueueActionWithResult('https://example.com/macros/s/abc/exec', 'tok-1', {
      action: 'saveMeter',
      id: 'A001'
    });
    expect(res.status).toBe('failed');
    expect(res.code).toBe('INVALID_URL');
    expect(loadOfflineQueue()).toHaveLength(0);
  });

  it('does not queue actions when allowQueue is false (e.g. rolloverPeriod)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => { throw new SyntaxError('Unexpected token <'); }
    }));

    const res = await sendOrQueueActionWithResult(
      GAS_URL,
      'tok-1',
      { action: 'rolloverPeriod', periodeSebelum: 'November 2026', periodeBaru: 'Desember 2026' },
      { allowQueue: false }
    );
    expect(res.status).toBe('failed');
    expect(res.queued).toBe(false);
    expect(res.code).toBe('QUEUE_DISALLOWED');
    expect(loadOfflineQueue()).toHaveLength(0);
  });

  it('treats HTTP 502/429 responses as retryable during flushOfflineActions without dead-lettering', async () => {
    vi.useFakeTimers();
    try {
      const baseTime = new Date('2026-12-25T10:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      saveOfflineQueue([
        {
          id: 'q-http-err',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'A001', meterKini: 120 },
          attempts: 0
        }
      ]);
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => { throw new SyntaxError('Unexpected token <'); }
      });
      vi.stubGlobal('fetch', fetchMock);

      const synced = await flushOfflineActions(GAS_URL, 'tok-1');
      expect(synced).toBe(0);
      const remaining = loadOfflineQueue();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].attempts || 0).toBe(0);
      expect(remaining[0].nextRetryAt).toBe(baseTime + HTTP_RETRY_BACKOFF_MS[0]);
      expect(loadDeadLetters()).toHaveLength(0);

      // Panggilan ulang sebelum nextRetryAt tidak boleh memicu fetch
      await flushOfflineActions(GAS_URL, 'tok-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies escalating exponential backoff for HTTP 429 and never dead-letters valid items', async () => {
    vi.useFakeTimers();
    try {
      let now = new Date('2026-12-25T11:00:00Z').getTime();
      vi.setSystemTime(now);

      saveOfflineQueue([
        {
          id: 'q-429',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'processPayment', idPelanggan: 'A001', jumlahBayar: 50000 },
          attempts: 0
        }
      ]);
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ message: 'Too Many Requests' })
      });
      vi.stubGlobal('fetch', fetchMock);

      for (let i = 0; i < 6; i++) {
        await flushOfflineActions(GAS_URL, 'tok-1');
        const expectedDelay = HTTP_RETRY_BACKOFF_MS[Math.min(i, HTTP_RETRY_BACKOFF_MS.length - 1)];
        const remaining = loadOfflineQueue();
        expect(remaining).toHaveLength(1);
        expect(remaining[0].attempts || 0).toBe(0);
        expect(remaining[0].nextRetryAt).toBe(now + expectedDelay);
        expect(loadDeadLetters()).toHaveLength(0);

        const callsBefore = fetchMock.mock.calls.length;
        await flushOfflineActions(GAS_URL, 'tok-1');
        expect(fetchMock.mock.calls.length).toBe(callsBefore);

        now += expectedDelay + 1000;
        vi.setSystemTime(now);
      }
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(loadDeadLetters()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies backoff to HTTP 503 and does not poison permanent 4xx attempt budget', async () => {
    vi.useFakeTimers();
    try {
      let now = new Date('2026-12-25T12:00:00Z').getTime();
      vi.setSystemTime(now);

      saveOfflineQueue([
        {
          id: 'q-503-then-400',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'A002', meterKini: 130 },
          attempts: 0
        }
      ]);
      let statusCode = 503;
      vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => ({
        ok: false,
        status: statusCode,
        json: async () => ({ message: statusCode === 503 ? 'Service Unavailable' : 'Bad Request' })
      })));

      // 4x gangguan 503 tidak boleh menghabiskan kuota 5 percobaan HTTP 4xx permanen
      for (let i = 0; i < 4; i++) {
        await flushOfflineActions(GAS_URL, 'tok-1');
        const item = loadOfflineQueue()[0];
        expect(item.attempts || 0).toBe(0);
        expect(loadDeadLetters()).toHaveLength(0);
        now += HTTP_RETRY_BACKOFF_MS[Math.min(i, HTTP_RETRY_BACKOFF_MS.length - 1)] + 1000;
        vi.setSystemTime(now);
      }

      // Setelah itu HTTP 400 tetap mendapatkan kuota penuh 5 percobaan sebelum masuk dead-letter
      statusCode = 400;
      for (let attempt = 1; attempt < MAX_HTTP_4XX_ATTEMPTS; attempt++) {
        await flushOfflineActions(GAS_URL, 'tok-1');
        const item = loadOfflineQueue()[0];
        expect(item.attempts).toBe(attempt);
        expect(loadDeadLetters()).toHaveLength(0);
        now += HTTP_RETRY_BACKOFF_MS[Math.min(attempt - 1, HTTP_RETRY_BACKOFF_MS.length - 1)] + 1000;
        vi.setSystemTime(now);
      }

      await flushOfflineActions(GAS_URL, 'tok-1');
      expect(loadOfflineQueue()).toHaveLength(0);
      const dead = loadDeadLetters();
      expect(dead).toHaveLength(1);
      expect(dead[0].code).toBe('HTTP_4XX_REJECTED');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([400, 404, 413, 422])(
    'moves permanent HTTP %i items to dead-letter with HTTP_4XX_REJECTED after 5 attempts and unblocks FIFO',
    async (status) => {
      vi.useFakeTimers();
      try {
        let now = new Date('2026-12-25T13:00:00Z').getTime();
        vi.setSystemTime(now);

        saveOfflineQueue([
          {
            id: `q-perm-${status}`,
            createdAt: '2026-12-25T00:00:00Z',
            username: 'petugas1',
            payload: { action: 'saveMeter', id: 'BAD-4XX', meterKini: 10 },
            attempts: 0
          },
          {
            id: `q-after-${status}`,
            createdAt: '2026-12-25T00:01:00Z',
            username: 'petugas1',
            payload: { action: 'saveMeter', id: 'GOOD-NEXT', meterKini: 20 },
            attempts: 0
          }
        ]);
        setOfflineContext({ username: 'petugas1', periode: 'Desember 2026' });

        const callOrder: string[] = [];
        vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body));
          callOrder.push(body.id);
          if (body.id === 'BAD-4XX') {
            return {
              ok: false,
              status,
              json: async () => ({ message: `Rejected ${status}` })
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ success: true })
          };
        }));

        for (let attempt = 1; attempt < MAX_HTTP_4XX_ATTEMPTS; attempt++) {
          const synced = await flushOfflineActions(GAS_URL, 'tok-p1');
          expect(synced).toBe(0);
          const q = loadOfflineQueue();
          expect(q).toHaveLength(2);
          expect(q[0].attempts).toBe(attempt);
          expect(q[0].nextRetryAt).toBe(now + HTTP_RETRY_BACKOFF_MS[attempt - 1]);
          expect(loadDeadLetters()).toHaveLength(0);

          // Pastikan item kedua tidak melompati FIFO saat item pertama gagal
          expect(callOrder.every((id) => id === 'BAD-4XX')).toBe(true);

          now += HTTP_RETRY_BACKOFF_MS[attempt - 1] + 1000;
          vi.setSystemTime(now);
        }

        const finalSynced = await flushOfflineActions(GAS_URL, 'tok-p1');
        expect(finalSynced).toBe(1);
        expect(callOrder[callOrder.length - 1]).toBe('GOOD-NEXT');
        expect(loadOfflineQueue()).toHaveLength(0);
        const dead = loadDeadLetters();
        expect(dead).toHaveLength(1);
        expect(dead[0].code).toBe('HTTP_4XX_REJECTED');
        expect(dead[0].username).toBe('petugas1');
        expect(dead[0].message).toContain(`HTTP ${status}`);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('handles HTTP 401/403 with authRequired by firing auth-expired without dead-lettering', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', {
      dispatchEvent,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    });

    for (const status of [401, 403]) {
      dispatchEvent.mockClear();
      clearOfflineQueue(false);
      clearOfflineDeadLetters(false);
      saveOfflineQueue([
        {
          id: `q-auth-${status}`,
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'A003', meterKini: 99 },
          attempts: 0
        }
      ]);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: false,
        status,
        json: async () => ({ success: false, authRequired: true, message: 'Sesi habis' })
      }));

      const synced = await flushOfflineActions(GAS_URL, 'tok-exp');
      expect(synced).toBe(0);
      const authExpiredCalls = dispatchEvent.mock.calls.filter(
        (call) => (call[0] as Event)?.type === 'auth-expired'
      );
      expect(authExpiredCalls).toHaveLength(1);
      expect(loadOfflineQueue()).toHaveLength(1);
      expect(loadOfflineQueue()[0].attempts || 0).toBe(0);
      expect(loadDeadLetters()).toHaveLength(0);
    }
  });

  it('treats HTML/non-JSON HTTP 401/403 proxy errors as retryable with backoff and never drops queue', async () => {
    vi.useFakeTimers();
    try {
      const dispatchEvent = vi.fn();
      vi.stubGlobal('window', {
        dispatchEvent,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      });

      for (const status of [401, 403]) {
        const baseTime = new Date('2026-12-25T14:00:00Z').getTime();
        vi.setSystemTime(baseTime);
        dispatchEvent.mockClear();
        clearOfflineQueue(false);
        clearOfflineDeadLetters(false);

        saveOfflineQueue([
          {
            id: `q-proxy-${status}`,
            createdAt: '2026-12-25T00:00:00Z',
            username: 'admin1',
            payload: { action: 'processPayment', idPelanggan: 'A004', jumlahBayar: 25000 },
            attempts: 0
          }
        ]);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => { throw new SyntaxError('Unexpected token <'); }
        }));

        const synced = await flushOfflineActions(GAS_URL, 'tok-1');
        expect(synced).toBe(0);
        expect(dispatchEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'auth-expired' }));
        const remaining = loadOfflineQueue();
        expect(remaining).toHaveLength(1);
        expect(remaining[0].attempts || 0).toBe(0);
        expect(remaining[0].nextRetryAt).toBe(baseTime + HTTP_RETRY_BACKOFF_MS[0]);
        expect(loadDeadLetters()).toHaveLength(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats AbortError timeout as retryable with backoff without dead-lettering', async () => {
    vi.useFakeTimers();
    try {
      const baseTime = new Date('2026-12-25T15:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      const fetchMock = vi.fn().mockRejectedValue(abortErr);
      vi.stubGlobal('fetch', fetchMock);

      saveOfflineQueue([
        {
          id: 'q-timeout',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'A005', meterKini: 50 },
          attempts: 0
        }
      ]);

      const synced = await flushOfflineActions(GAS_URL, 'tok-1');
      expect(synced).toBe(0);
      expect(loadDeadLetters()).toHaveLength(0);
      const remaining = loadOfflineQueue();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].attempts || 0).toBe(0);
      expect(remaining[0].nextRetryAt).toBe(baseTime + HTTP_RETRY_BACKOFF_MS[0]);

      // Tidak memanggil fetch ulang selama masih dalam jendela backoff
      await flushOfflineActions(GAS_URL, 'tok-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves ownership isolation during HTTP 4xx rejection and backoff', async () => {
    vi.useFakeTimers();
    try {
      let now = new Date('2026-12-25T16:00:00Z').getTime();
      vi.setSystemTime(now);

      saveOfflineQueue([
        {
          id: 'q-other-user',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'petugas1',
          payload: { action: 'saveMeter', id: 'P1', meterKini: 11 },
          attempts: 0
        },
        {
          id: 'q-admin-422',
          createdAt: '2026-12-25T00:01:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'AD1', meterKini: 22 },
          attempts: 4
        }
      ]);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ message: 'Invalid payload' })
      }));

      setOfflineContext({ username: 'admin1', periode: 'Desember 2026' });
      await flushOfflineActions(GAS_URL, 'tok-admin');

      const remaining = loadOfflineQueue();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe('q-other-user');
      expect(remaining[0].username).toBe('petugas1');

      const dead = loadDeadLetters();
      expect(dead).toHaveLength(1);
      expect(dead[0].code).toBe('HTTP_4XX_REJECTED');
      expect(dead[0].username).toBe('admin1');
      now += 1000;
      vi.setSystemTime(now);
    } finally {
      vi.useRealTimers();
    }
  });

  it('NW-10: skips auth-expired when active session changes while reading HTTP 401 authRequired body', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', {
      dispatchEvent,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    });

    setOfflineContext({ username: 'admin1', periode: 'Desember 2026' });
    saveOfflineQueue([
      {
        id: 'q-401-switch',
        createdAt: '2026-12-25T00:00:00Z',
        username: 'admin1',
        payload: { action: 'saveMeter', id: 'A001', meterKini: 12 },
        attempts: 0
      }
    ]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => {
        setOfflineContext({ username: 'petugas1', periode: 'Desember 2026' });
        return { authRequired: true };
      }
    }));

    const synced = await flushOfflineActions(GAS_URL, 'tok-admin');
    expect(synced).toBe(0);
    expect(dispatchEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'auth-expired' }));
    expect(loadOfflineQueue()).toHaveLength(1);
    expect(loadDeadLetters()).toHaveLength(0);
  });

  it('NW-10: breaks instead of continuing when active session changes while reading HTTP 422 body on final attempt', async () => {
    setOfflineContext({ username: 'admin1', periode: 'Desember 2026' });
    saveOfflineQueue([
      {
        id: 'q-422-switch-1',
        createdAt: '2026-12-25T00:00:00Z',
        username: 'admin1',
        payload: { action: 'saveMeter', id: 'A001', meterKini: 12 },
        attempts: 4
      },
      {
        id: 'q-422-switch-2',
        createdAt: '2026-12-25T00:01:00Z',
        username: 'admin1',
        payload: { action: 'saveMeter', id: 'A002', meterKini: 15 },
        attempts: 0
      }
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => {
        setOfflineContext({ username: 'petugas1', periode: 'Desember 2026' });
        return { message: 'Validation failed' };
      }
    });
    vi.stubGlobal('fetch', fetchMock);

    await flushOfflineActions(GAS_URL, 'tok-admin');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(loadDeadLetters()).toHaveLength(1);
    expect(loadDeadLetters()[0].code).toBe('HTTP_4XX_REJECTED');
    expect(loadOfflineQueue().map(i => i.id)).toEqual(['q-422-switch-2']);
  });

  it('treats HTTP 408, HTTP 500, and TimeoutError as retryable with backoff and zero dead-letters', async () => {
    vi.useFakeTimers();
    try {
      for (const status of [408, 500]) {
        const baseTime = new Date('2026-12-25T17:00:00Z').getTime();
        vi.setSystemTime(baseTime);
        clearOfflineQueue(false);
        clearOfflineDeadLetters(false);
        saveOfflineQueue([
          {
            id: `q-retry-${status}`,
            createdAt: '2026-12-25T00:00:00Z',
            username: 'admin1',
            payload: { action: 'saveMeter', id: 'A009', meterKini: 99 },
            attempts: 0
          }
        ]);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => ({ message: 'Temporary error' })
        }));

        await flushOfflineActions(GAS_URL, 'tok-1');
        expect(loadDeadLetters()).toHaveLength(0);
        const remaining = loadOfflineQueue();
        expect(remaining).toHaveLength(1);
        expect(remaining[0].nextRetryAt).toBe(baseTime + HTTP_RETRY_BACKOFF_MS[0]);
      }

      const baseTime = new Date('2026-12-25T17:05:00Z').getTime();
      vi.setSystemTime(baseTime);
      clearOfflineQueue(false);
      clearOfflineDeadLetters(false);
      const timeoutErr = new Error('The operation timed out.');
      timeoutErr.name = 'TimeoutError';
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeoutErr));
      saveOfflineQueue([
        {
          id: 'q-timeout-err',
          createdAt: '2026-12-25T00:00:00Z',
          username: 'admin1',
          payload: { action: 'saveMeter', id: 'A010', meterKini: 100 },
          attempts: 0
        }
      ]);

      await flushOfflineActions(GAS_URL, 'tok-1');
      expect(loadDeadLetters()).toHaveLength(0);
      const remaining = loadOfflineQueue();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].nextRetryAt).toBe(baseTime + HTTP_RETRY_BACKOFF_MS[0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Wave 2A — Formula Sanitization, Dead-Letter Summary & Storage Lock', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); }
    });
    clearOfflineQueue(false);
    clearOfflineDeadLetters(false);
    setOfflineContext({ username: 'admin1', periode: 'Desember 2026' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sanitizeSpreadsheetFormulaValue neutralizes leading whitespace/newline formula prefixes', () => {
    expect(sanitizeSpreadsheetFormulaValue('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetFormulaValue('  =cmd|"/C calc"!A0')).toBe("'  =cmd|\"/C calc\"!A0");
    expect(sanitizeSpreadsheetFormulaValue('\t+1+1')).toBe("'\t+1+1");
    expect(sanitizeSpreadsheetFormulaValue('\r\n@evil')).toBe("'\r\n@evil");
    expect(sanitizeSpreadsheetFormulaValue('  -500')).toBe("'  -500");
    expect(sanitizeSpreadsheetFormulaValue('Pelanggan Normal')).toBe('Pelanggan Normal');
    expect(sanitizeSpreadsheetFormulaValue('')).toBe('');
  });

  it('getDeadLettersForCurrentUser and formatDeadLetterSummary filter by active account and truncate preview', () => {
    const entries = [
      { id: 'd1', action: 'saveMeter', username: 'admin1', payload: { action: 'saveMeter', id: 'A001' }, message: 'Lonjakan belum dikonfirmasi', at: '2026-12-26T00:00:00Z' },
      { id: 'd2', action: 'saveMeter', username: 'otherUser', payload: { action: 'saveMeter', id: 'B001' }, message: 'Should not appear', at: '2026-12-26T00:01:00Z' },
      { id: 'd3', action: 'processPayment', username: 'admin1', payload: { action: 'processPayment', id: 'A002' }, message: 'Saldo tidak mencukupi', at: '2026-12-26T00:02:00Z' }
    ];
    localStorage.setItem('air_system_offline_dead_v1', JSON.stringify(entries));
    const mine = getDeadLettersForCurrentUser();
    expect(mine).toHaveLength(2);
    const summary = formatDeadLetterSummary(mine, 1);
    expect(summary).toContain('1. saveMeter (A001) — Lonjakan belum dikonfirmasi');
    expect(summary).toContain('...dan 1 aksi lainnya.');
    expect(summary).not.toContain('B001');
  });

  it('concurrent offline enqueue serializes under navigator.locks without losing items', async () => {
    const originalLocks = (navigator as unknown as { locks?: unknown }).locks;
    let chain = Promise.resolve();
    let lockCalls = 0;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (name: string, cb: () => Promise<unknown>) => {
          expect(name).toBe('air-offline-storage');
          lockCalls += 1;
          const run = chain.then(() => cb());
          chain = run.then(() => undefined, () => undefined);
          return run;
        }
      }
    });
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    try {
      const GAS_URL = 'https://script.google.com/macros/s/AKfycbTestWave2A/exec';
      await Promise.all([
        sendOrQueueActionWithResult(GAS_URL, 'tok-1', { action: 'saveMeter', actionId: 'id-1', id: 'A001', meterKini: 10 }),
        sendOrQueueActionWithResult(GAS_URL, 'tok-1', { action: 'saveMeter', actionId: 'id-2', id: 'A002', meterKini: 20 })
      ]);
      const queue = loadOfflineQueue();
      expect(queue).toHaveLength(2);
      expect(lockCalls).toBe(2);
      expect(queue.map(q => q.payload.actionId).sort()).toEqual(['id-1', 'id-2']);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnLine });
      Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks });
    }
  });
});

describe('Wave 2B — Cash Reconciliation Breakdown & Strict Integer Input', () => {
  it('summarizeCashBreakdown sums Tunai + Transfer + Penyesuaian while tracking method breakdown', () => {
    const txs = [
      { noTransaksi: 'T1', tanggal: '2026-12-01', idPelanggan: 'A001', namaPelanggan: 'A', totalTagihan: 50000, jumlahBayar: 50000, sisaTunggakan: 0, statusPembayaran: 'LUNAS' as const, keterangan: '', metode: 'Tunai', kasir: 'admin' },
      { noTransaksi: 'T2', tanggal: '2026-12-02', idPelanggan: 'A002', namaPelanggan: 'B', totalTagihan: 75000, jumlahBayar: 75000, sisaTunggakan: 0, statusPembayaran: 'LUNAS' as const, keterangan: '', metode: 'Transfer', kasir: 'admin' },
      { noTransaksi: 'T3', tanggal: '2026-12-03', idPelanggan: 'SYS', namaPelanggan: 'Sistem', totalTagihan: 0, jumlahBayar: -5000, sisaTunggakan: 0, statusPembayaran: 'LUNAS' as const, keterangan: '', metode: 'PENYESUAIAN', kasir: 'admin' }
    ];
    const summary = summarizeCashBreakdown(txs);
    expect(summary.totalKasSistem).toBe(120000);
    expect(summary.totalTunai).toBe(50000);
    expect(summary.totalTransfer).toBe(75000);
    expect(summary.totalPenyesuaian).toBe(-5000);
    expect(summary.totalLainnya).toBe(0);
    expect(summary.activeCount).toBe(3);
  });

  it('parseCashReconciliationInput rejects empty, negative, decimal, and non-numeric strings', () => {
    expect(parseCashReconciliationInput('')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('   ')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('-1000')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('1000.5')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('1.000')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('abc')).toMatchObject({ valid: false });
    expect(parseCashReconciliationInput('0')).toMatchObject({ valid: true, value: 0 });
    expect(parseCashReconciliationInput('1754000')).toMatchObject({ valid: true, value: 1754000 });
  });
});

describe('Wave 3 — Private Photo Cache LRU Eviction', () => {
  it('evicts the least-recently-used photo beyond 24 entries', async () => {
    clearPrivatePhotoCache();
    const GAS_URL = 'https://script.google.com/macros/s/AKfycbTestWave3/exec';
    const sampleDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const fetchedIds: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      fetchedIds.push(parsed.fileId);
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, dataUrl: `${sampleDataUrl}` })
      } as unknown as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      for (let i = 1; i <= 24; i++) {
        await fetchPrivateMeterPhoto(`https://drive.google.com/file/d/FILE_ID_${String(i).padStart(4, '0')}/view`, GAS_URL, 'tok');
      }
      expect(fetchedIds).toHaveLength(24);
      // Access entry 1 so it becomes most recently used; entry 2 becomes oldest.
      await fetchPrivateMeterPhoto('https://drive.google.com/file/d/FILE_ID_0001/view', GAS_URL, 'tok');
      expect(fetchedIds).toHaveLength(24);
      // Adding entry 25 should evict entry 2, not entry 1.
      await fetchPrivateMeterPhoto('https://drive.google.com/file/d/FILE_ID_0025/view', GAS_URL, 'tok');
      expect(fetchedIds).toHaveLength(25);
      // Re-fetching entry 1 should be a cache hit.
      await fetchPrivateMeterPhoto('https://drive.google.com/file/d/FILE_ID_0001/view', GAS_URL, 'tok');
      expect(fetchedIds).toHaveLength(25);
      // Re-fetching entry 2 should be a cache miss (it was evicted).
      await fetchPrivateMeterPhoto('https://drive.google.com/file/d/FILE_ID_0002/view', GAS_URL, 'tok');
      expect(fetchedIds).toHaveLength(26);
      expect(fetchedIds[25]).toBe('FILE_ID_0002');
    } finally {
      clearPrivatePhotoCache();
      vi.unstubAllGlobals();
    }
  });
});

describe('AMS audit remediation regressions (API v3, S6-S8, AMS-12/13/14)', () => {
  const TEST_GAS_URL = 'https://script.google.com/macros/s/AKfycbx-ams-audit-test/exec';

  let storageMap: Map<string, string>;
  let eventTarget: EventTarget;

  beforeEach(() => {
    storageMap = new Map<string, string>();
    eventTarget = new EventTarget();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
      removeItem: (k: string) => { storageMap.delete(k); },
      clear: () => { storageMap.clear(); }
    });
    vi.stubGlobal('window', {
      dispatchEvent: (evt: Event) => eventTarget.dispatchEvent(evt),
      addEventListener: (type: string, cb: EventListenerOrEventListenerObject) => eventTarget.addEventListener(type, cb),
      removeEventListener: (type: string, cb: EventListenerOrEventListenerObject) => eventTarget.removeEventListener(type, cb)
    });
    setWritesBlockedByApiVersion(false);
    setOfflineContext({ username: 'kasir1', periode: 'Oktober 2026' });
    vi.stubGlobal('navigator', { onLine: true });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-15T08:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    clearOfflineQueue(false);
    clearOfflineDeadLetters(false);
    vi.unstubAllGlobals();
  });

  it('requires backend API version 3 to match Api.gs hardening', () => {
    expect(REQUIRED_API_VERSION).toBe(3);
  });

  it('S6 (AMS-06): rotates repeatedly retryable queue item to the back without dropping it so healthy items proceed', async () => {
    saveOfflineQueue([
      {
        id: 'q-stuck-1',
        createdAt: '2026-10-15T07:50:00Z',
        username: 'kasir1',
        attempts: 0,
        retryableCount: MAX_RETRYABLE_BEFORE_ROTATE - 1,
        payload: { action: 'saveMeter', id: 'A001', meterKini: 120 }
      },
      {
        id: 'q-good-2',
        createdAt: '2026-10-15T07:51:00Z',
        username: 'kasir1',
        attempts: 0,
        payload: { action: 'processPayment', noTransaksi: 'TRX-GOOD-2', idPelanggan: 'A002', jumlahBayar: 50000 }
      }
    ]);

    const seenActions: string[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body || '{}'));
      seenActions.push(body.noTransaksi || body.id || body.action);
      if (body.id === 'A001') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: false, retryable: true, message: 'Server sibuk' })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, dataVersion: 2 })
      };
    }));

    const synced = await flushOfflineActions(TEST_GAS_URL, 'tok-1');
    expect(synced).toBe(1);
    expect(seenActions).toEqual(['A001', 'TRX-GOOD-2']);

    const remaining = loadOfflineQueue();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe('q-stuck-1');
    expect(remaining[0].retryableCount).toBe(MAX_RETRYABLE_BEFORE_ROTATE);
  });

  it('S7 (AMS-07): preserves more than 50 dead-letter entries and supports export & retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: false, message: 'Ditolak validasi' })
    }));

    for (let i = 1; i <= 55; i++) {
      await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
        action: 'processPayment',
        noTransaksi: `TRX-DEAD-${i}`,
        idPelanggan: 'A001',
        jumlahBayar: 10000
      });
    }

    const dead = loadDeadLetters();
    expect(dead).toHaveLength(55);

    const exported = JSON.parse(exportDeadLettersJson());
    expect(exported.total).toBe(55);
    expect(Array.isArray(exported.items)).toBe(true);

    const first = dead[0];
    const movedBack = retryDeadLetterItem({ at: first.at, action: first.action });
    expect(movedBack).toBe(true);
    expect(loadDeadLetters()).toHaveLength(54);
    expect(loadOfflineQueue()).toHaveLength(1);
  });

  it('AMS-12: returns server payment amounts/change in serverData when present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        noTransaksi: 'TRX-SRV-9',
        jumlahBayar: 75000,
        diterima: 100000,
        kembalian: 25000,
        sisaTunggakan: 0,
        statusPembayaran: 'LUNAS'
      })
    }));

    const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
      action: 'processPayment',
      noTransaksi: 'TRX-SRV-9',
      idPelanggan: 'A001',
      jumlahBayar: 100000
    });
    expect(res.status).toBe('synced');
    expect(res.serverData).toEqual({
      noTransaksi: 'TRX-SRV-9',
      jumlahBayar: 75000,
      diterima: 100000,
      kembalian: 25000,
      sisaTunggakan: 0,
      statusPembayaran: 'LUNAS'
    });
  });

  it('AMS-13: enqueues new action behind existing pending offline actions to preserve FIFO', async () => {
    saveOfflineQueue([
      {
        id: 'q-old-1',
        createdAt: '2026-10-15T07:50:00Z',
        username: 'kasir1',
        attempts: 0,
        payload: { action: 'saveMeter', id: 'A001', meterKini: 110 }
      }
    ]);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
      action: 'processPayment',
      noTransaksi: 'TRX-NEW-2',
      idPelanggan: 'A001',
      jumlahBayar: 50000
    });

    expect(res.status).toBe('queued');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadOfflineQueue().map(i => i.payload.action)).toEqual(['saveMeter', 'processPayment']);
  });

  it('AMS-14: emits photoWarning and preserves local reference when server warns about Drive upload failure', async () => {
    const warnings: OfflinePhotoWarningDetail[] = [];
    const onWarn = (evt: Event) => {
      warnings.push((evt as CustomEvent<OfflinePhotoWarningDetail>).detail);
    };
    window.addEventListener('offline-photo-warning', onWarn);
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          photoWarning: 'Unggah Drive gagal sementara.'
        })
      }));

      const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
        action: 'saveMeter',
        id: 'A001',
        meterKini: 125
      });
      expect(res.status).toBe('synced');
      expect(res.serverData?.photoWarning).toBe('Unggah Drive gagal sementara.');
      expect(warnings).toHaveLength(1);
    } finally {
      window.removeEventListener('offline-photo-warning', onWarn);
    }
  });

  it('S8 (AMS-34 + GAP-09): marks missing-archive older month rows without transactions as BELUM INPUT and omits phantom LUNAS customer', () => {
    const report = reconstructReportForMonthKey(
      '2026-07',
      {
        tarifDefault: 19000,
        namaUsaha: 'Air Desa',
        periodeAktif: 'Oktober 2026',
        alamatUsaha: '-',
        kontakHp: '-',
        catatanStruk: '-',
        namaBankRek: '-'
      },
      [{ id: 'A001', nama: 'Budi', meterAwal: 100, tunggakan: 0, status: 'LUNAS' }],
      [],
      [],
      false
    );
    expect(report.meterRecords).toHaveLength(1);
    expect(report.meterRecords[0].status).toBe('BELUM INPUT');
    expect(report.meterRecords[0].isRecorded).toBe(false);
    expect(report.customers).toHaveLength(0);
  });

  it('GAP-02: allows fresh online actions when the only pending queue item is already rotated after retryable failures', async () => {
    saveOfflineQueue([
      {
        id: 'q-rotated-1',
        createdAt: '2026-10-15T07:45:00Z',
        username: 'kasir1',
        attempts: 0,
        retryableCount: MAX_RETRYABLE_BEFORE_ROTATE,
        nextRetryAt: Date.now() + 60_000,
        payload: { action: 'saveMeter', id: 'A001', meterKini: 110 }
      }
    ]);

    expect(hasPendingOfflineActions()).toBe(true);
    expect(hasBlockingOfflineActions()).toBe(false);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, dataVersion: 3 })
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
      action: 'processPayment',
      noTransaksi: 'TRX-ONLINE-3',
      idPelanggan: 'A002',
      jumlahBayar: 45000
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe('synced');
    expect(loadOfflineQueue().map(i => i.id)).toEqual(['q-rotated-1']);
  });

  it('GAP-10: emits storage warning when dead-letter storage exceeds 500 entries and drops oldest entry', async () => {
    const warnings: OfflineStorageFullDetail[] = [];
    const onStorageFull = (evt: Event) => {
      warnings.push((evt as CustomEvent<OfflineStorageFullDetail>).detail);
    };
    window.addEventListener('offline-storage-full', onStorageFull);
    try {
      const seedDead = Array.from({ length: 500 }, (_, i) => ({
        action: 'saveMeter',
        message: `Err ${i}`,
        code: 'ERR',
        at: `2026-10-15T00:00:${String(i % 60).padStart(2, '0')}Z`,
        username: 'kasir1',
        payload: { action: 'saveMeter', id: `OLD-${i}` }
      }));
      localStorage.setItem('air_system_offline_dead_v1', JSON.stringify(seedDead));

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: false, message: 'Ditolak permanen.' })
      }));

      const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
        action: 'processPayment',
        noTransaksi: 'TRX-DEAD-501',
        idPelanggan: 'A009',
        jumlahBayar: 10000
      });

      expect(res.status).toBe('rejected');
      expect(loadDeadLetters()).toHaveLength(500);
      expect(loadDeadLetters()[0].payload.noTransaksi).toBe('TRX-DEAD-501');
      expect(warnings.some(w => w.message.includes('500') && w.message.includes('1 catatan terlama'))).toBe(true);
    } finally {
      window.removeEventListener('offline-storage-full', onStorageFull);
    }
  });

  it('UI-08-01: isSafeImageSrc allows only CSP-allowlisted HTTPS hosts and safe base64 images', () => {
    expect(isSafeImageSrc('https://drive.google.com/thumbnail?id=1234567890&sz=w1000')).toBe('https://drive.google.com/thumbnail?id=1234567890&sz=w1000');
    expect(isSafeImageSrc('https://lh3.googleusercontent.com/d/1234567890')).toBe('https://lh3.googleusercontent.com/d/1234567890');
    expect(isSafeImageSrc('https://docs.google.com/uc?id=1234567890')).toBe('https://docs.google.com/uc?id=1234567890');
    expect(isSafeImageSrc('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(isSafeImageSrc('https://evil.example.com/pixel.png')).toBeUndefined();
    expect(isSafeImageSrc('https://drive.google.com.evil.example/img.png')).toBeUndefined();
    expect(isSafeImageSrc('http://drive.google.com/thumbnail?id=123')).toBeUndefined();
  });

  it('WA-01: generateWhatsAppMessage displays remaining balance or LUNAS status for billing messages', () => {
    const base = {
      namaUsaha: 'Air Desa',
      namaPelanggan: 'Budi',
      idPelanggan: 'A001',
      periode: 'Desember 2026',
      meterLalu: 10,
      meterKini: 20,
      pemakaian: 10,
      tarif: 10000,
      biayaAir: 100000,
      tunggakanLalu: 0,
      totalTagihan: 100000
    };

    const legacyUnpaid = generateWhatsAppMessage(base);
    expect(legacyUnpaid).toContain('*TOTAL TAGIHAN :');
    expect(legacyUnpaid).not.toContain('Sudah Dibayar');
    expect(legacyUnpaid).not.toContain('SISA TAGIHAN');

    const unpaidExplicit = generateWhatsAppMessage({ ...base, sudahDibayar: 0, sisaTunggakan: 100000 });
    expect(unpaidExplicit).toContain('*TOTAL TAGIHAN :');
    expect(unpaidExplicit).not.toContain('Sudah Dibayar');

    const partial = generateWhatsAppMessage({ ...base, sudahDibayar: 40000, sisaTunggakan: 60000 });
    expect(partial).toContain('Total Tagihan :');
    expect(partial).toContain('Sudah Dibayar :');
    expect(partial).toContain('40.000');
    expect(partial).toContain('*SISA TAGIHAN :');
    expect(partial).toContain('60.000');
    expect(partial).not.toContain('BUKTI PEMBAYARAN');

    const paidFull = generateWhatsAppMessage({ ...base, sudahDibayar: 100000, sisaTunggakan: 0 });
    expect(paidFull).toContain('Total Tagihan :');
    expect(paidFull).toContain('Sudah Dibayar :');
    expect(paidFull).toContain('*STATUS : LUNAS ✅*');
    expect(paidFull).not.toContain('SISA TAGIHAN');

    const usageOnly = generateWhatsAppMessage({ ...base, sudahDibayar: 40000, sisaTunggakan: 60000, usageOnly: true });
    expect(usageOnly).toContain('*RINCIAN PEMAKAIAN AIR*');
    expect(usageOnly).not.toContain('SISA TAGIHAN');
  });

  it('BULK-001: rejects ambiguous unquoted decimal-comma lines and extra columns while accepting quoted CSV', () => {
    const ambiguous = parseBulkCustomersText('Budi,125,5,10000', []);
    expect(ambiguous.parsed).toHaveLength(0);
    expect(ambiguous.errors).toHaveLength(1);
    expect(ambiguous.errors[0].message).toMatch(/ambigu|berlebih/i);

    const extraPipe = parseBulkCustomersText('A001 | Budi | 100 | 0 | ekstra', []);
    expect(extraPipe.parsed).toHaveLength(0);
    expect(extraPipe.errors).toHaveLength(1);

    const quotedOk = parseBulkCustomersText('Budi,"125,5",10000', []);
    expect(quotedOk.errors).toHaveLength(0);
    expect(quotedOk.parsed).toHaveLength(1);
    expect(quotedOk.parsed[0].meterAwal).toBe(125.5);
    expect(quotedOk.parsed[0].tunggakan).toBe(10000);
  });

  it('BULK-002: auto-generated customer IDs skip explicit IDs declared in the same batch', () => {
    const existing = [{ id: 'A001', nama: 'Awal', meterAwal: 10, tunggakan: 0, status: 'LUNAS' as const }];
    const batch = 'A002 | Budi | 100 | 0\nSiti | 200 | 0';
    const res = parseBulkCustomersText(batch, existing);
    expect(res.errors).toHaveLength(0);
    expect(res.parsed.map(p => p.id)).toEqual(['A002', 'A003']);
  });

  it('CONTRACT-001/002: sendOrQueueActionWithResult forwards auditWarning, auditQueueError, and versionRefreshPending', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        auditWarning: 'Perubahan tersimpan, tetapi jejak audit gagal masuk antrean retry.',
        auditQueueError: true,
        versionRefreshPending: true
      })
    }));

    const res = await sendOrQueueActionWithResult(TEST_GAS_URL, 'tok-1', {
      action: 'saveMeter',
      id: 'A001',
      meterKini: 50
    });
    expect(res.status).toBe('synced');
    expect(res.ok).toBe(true);
    expect(res.serverData?.auditWarning).toContain('jejak audit');
    expect(res.serverData?.auditQueueError).toBe(true);
    expect(res.serverData?.versionRefreshPending).toBe(true);
  });

  it('OFFLINE-001: flushOfflineActions skips overlapping execution via localStorage lease when Web Locks are unavailable', async () => {
    const origLocks = (navigator as any).locks;
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    try {
      setOfflineContext({ username: 'kasir1' });
      saveOfflineQueue([
        {
          id: 'q-lease-1',
          createdAt: '2026-12-15T10:00:00Z',
          username: 'kasir1',
          payload: { action: 'saveMeter', id: 'A001', meterKini: 12 }
        }
      ]);
      // Simulasikan tab lain memegang lease aktif
      localStorage.setItem('air_system_lock_lease_v1_air-offline-flush', JSON.stringify({
        owner: 'other-tab-owner',
        expiresAt: Date.now() + 20_000
      }));
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const flushed = await flushOfflineActions(TEST_GAS_URL, 'tok-1');
      expect(flushed).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Setelah lease kedaluwarsa, flush harus dapat mengambil alih dan mengirim
      localStorage.setItem('air_system_lock_lease_v1_air-offline-flush', JSON.stringify({
        owner: 'stale-tab',
        expiresAt: Date.now() - 1000
      }));
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: true })
      }));
      const flushedAfter = await flushOfflineActions(TEST_GAS_URL, 'tok-1');
      expect(flushedAfter).toBe(1);
    } finally {
      Object.defineProperty(navigator, 'locks', { value: origLocks, configurable: true });
      localStorage.removeItem('air_system_lock_lease_v1_air-offline-flush');
      clearOfflineQueue();
    }
  });

  it('F-04: localStorage lease stops flush immediately when ownership is lost and preserves the new owner lease', async () => {
    const origLocks = (navigator as any).locks;
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    const leaseKey = 'air_system_lock_lease_v1_air-offline-flush';
    try {
      setOfflineContext({ username: 'kasir1' });
      saveOfflineQueue([
        {
          id: 'q-loss-1',
          createdAt: '2026-12-15T10:00:00Z',
          username: 'kasir1',
          payload: { action: 'saveMeter', id: 'A001', meterKini: 12 }
        },
        {
          id: 'q-loss-2',
          createdAt: '2026-12-15T10:01:00Z',
          username: 'kasir1',
          payload: { action: 'saveMeter', id: 'A002', meterKini: 15 }
        }
      ]);
      const fetchSpy = vi.fn().mockImplementation(async () => {
        // Simulasikan tab lain mengambil alih lease saat tab ini sempat tertahan
        localStorage.setItem(leaseKey, JSON.stringify({
          owner: 'new-owner-tab',
          expiresAt: Date.now() + 30_000
        }));
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true })
        };
      });
      vi.stubGlobal('fetch', fetchSpy);

      const flushed = await flushOfflineActions(TEST_GAS_URL, 'tok-1');
      expect(flushed).toBe(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(loadOfflineQueue().map(i => i.id)).toEqual(['q-loss-2']);
      const leaseAfter = JSON.parse(localStorage.getItem(leaseKey) || '{}');
      expect(leaseAfter.owner).toBe('new-owner-tab');
    } finally {
      Object.defineProperty(navigator, 'locks', { value: origLocks, configurable: true });
      localStorage.removeItem(leaseKey);
      clearOfflineQueue();
    }
  });

  it('F-04: localStorage lease renews expiresAt via heartbeat during a long-running flush', async () => {
    const origLocks = (navigator as any).locks;
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    const leaseKey = 'air_system_lock_lease_v1_air-offline-flush';
    try {
      setOfflineContext({ username: 'kasir1' });
      saveOfflineQueue([
        {
          id: 'q-renew-1',
          createdAt: '2026-12-15T10:00:00Z',
          username: 'kasir1',
          payload: { action: 'saveMeter', id: 'A001', meterKini: 20 }
        }
      ]);
      const startNow = Date.now();
      let initialExpiresAt = 0;
      let renewedExpiresAt = 0;
      let resolveFetch!: (val: unknown) => void;
      vi.stubGlobal('fetch', vi.fn().mockImplementation(() => {
        const raw = localStorage.getItem(leaseKey);
        initialExpiresAt = raw ? JSON.parse(raw).expiresAt : 0;
        return new Promise(resolve => { resolveFetch = resolve; });
      }));

      const flushPromise = flushOfflineActions(TEST_GAS_URL, 'tok-1');
      // Majukan waktu melewati 1/3 TTL (10 detik dari 30 detik) agar heartbeat berjalan
      await vi.advanceTimersByTimeAsync(11_000);
      const midRaw = localStorage.getItem(leaseKey);
      renewedExpiresAt = midRaw ? JSON.parse(midRaw).expiresAt : 0;
      resolveFetch({ ok: true, status: 200, json: async () => ({ success: true }) });
      const flushed = await flushPromise;

      expect(flushed).toBe(1);
      expect(initialExpiresAt).toBe(startNow + 30_000);
      expect(renewedExpiresAt).toBeGreaterThan(initialExpiresAt);
      expect(localStorage.getItem(leaseKey)).toBeNull();
    } finally {
      Object.defineProperty(navigator, 'locks', { value: origLocks, configurable: true });
      localStorage.removeItem(leaseKey);
      clearOfflineQueue();
    }
  });
});

describe('Audit Mendalam Putaran 2: Tarif Beku 0 & Rekonstruksi Periode', () => {
  it('isFrozenMeterTarif & resolveMeterTarif preserve explicit frozen tarif=0 on recorded meters', () => {
    expect(isFrozenMeterTarif({ tarif: 0, isRecorded: true })).toBe(true);
    expect(isFrozenMeterTarif({ tarif: 0, isRecorded: false })).toBe(false);
    expect(isFrozenMeterTarif({ tarif: 5000, isRecorded: false })).toBe(true);
    expect(isFrozenMeterTarif({ tarif: '', isRecorded: true })).toBe(false);
    expect(isFrozenMeterTarif({ tarif: null, isRecorded: true })).toBe(false);
    expect(isFrozenMeterTarif({ tarif: true as unknown as number, isRecorded: true })).toBe(false);

    expect(resolveMeterTarif({ tarif: 0, isRecorded: true }, 19000)).toBe(0);
    expect(resolveMeterTarif({ tarif: 0, isRecorded: false }, 19000)).toBe(19000);
    expect(resolveMeterTarif({ tarif: undefined, isRecorded: true }, 19000)).toBe(19000);
    expect(resolveMeterTarif({ tarif: 12000, isRecorded: true }, 19000)).toBe(12000);
    expect(resolveMeterTarif(undefined, 19000)).toBe(19000);
  });

  it('reconcileBalancesByCustomerAuthority preserves frozen tarif=0 for recorded meter rows', () => {
    const res = reconcileBalancesByCustomerAuthority({
      customers: [{ id: 'G001', nama: 'Pelanggan Gratis', meterAwal: 10, tunggakan: 5000, status: 'BELUM LUNAS' }],
      meterRecords: [
        {
          id: 'G001',
          nama: 'Pelanggan Gratis',
          meterLalu: 10,
          meterKini: 25,
          pemakaian: 15,
          tarif: 0,
          biayaAir: 0,
          tunggakanLalu: 5000,
          totalTagihan: 5000,
          terbayar: 0,
          sisaTagihan: 5000,
          status: 'BELUM LUNAS',
          isRecorded: true
        }
      ],
      defaultTarif: 19000
    });

    expect(res.meterRecords[0].tarif).toBe(0);
    expect(res.meterRecords[0].biayaAir).toBe(0);
    expect(res.meterRecords[0].totalTagihan).toBe(5000);
  });

  it('reconcileBalancesByCustomerAuthority falls back to defaultTarif for unrecorded tarif=0 rows', () => {
    const res = reconcileBalancesByCustomerAuthority({
      customers: [{ id: 'G002', nama: 'Pelanggan Baru', meterAwal: 0, tunggakan: 0, status: 'LUNAS' }],
      meterRecords: [
        {
          id: 'G002',
          nama: 'Pelanggan Baru',
          meterLalu: 0,
          meterKini: 0,
          pemakaian: 0,
          tarif: 0,
          biayaAir: 0,
          tunggakanLalu: 0,
          totalTagihan: 0,
          terbayar: 0,
          sisaTagihan: 0,
          status: 'BELUM INPUT',
          isRecorded: false
        }
      ],
      defaultTarif: 19000
    });

    expect(res.meterRecords[0].tarif).toBe(19000);
  });

  it('generateSetupGsCode preserves frozen tarif=0 on recorded meter rows', () => {
    const rawSetup = 'var customerData = [];\nvar meterData = [];\nvar sample = [];\nvar txData = [];';
    const out = generateSetupGsCode(
      rawSetup,
      {
        namaUsaha: 'BANYU',
        alamatUsaha: 'Jl. Air',
        kontakHp: '0812',
        tarifDefault: 19000,
        periodeAktif: 'Desember 2026',
        catatanStruk: '',
        namaBankRek: ''
      },
      [{ id: 'G001', nama: 'Pelanggan Gratis', meterAwal: 10, tunggakan: 0, status: 'LUNAS' }],
      [
        {
          id: 'G001',
          nama: 'Pelanggan Gratis',
          meterLalu: 10,
          meterKini: 20,
          pemakaian: 10,
          tarif: 0,
          biayaAir: 0,
          tunggakanLalu: 0,
          totalTagihan: 0,
          terbayar: 0,
          sisaTagihan: 0,
          status: 'LUNAS',
          isRecorded: true
        }
      ],
      []
    );
    expect(out).toMatch(/20,\s*"=IF\(D2=\\"\\"; \\"\\"; MAX\(0; D2-C2\)\)",\s*0,/);
  });

  it('reconstructReportForMonthKey ignores revision logs and breaks same-day ties deterministically by noTransaksi', () => {
    const rep = reconstructReportForMonthKey(
      '2026-11',
      {
        namaUsaha: 'BANYU',
        alamatUsaha: '',
        kontakHp: '',
        tarifDefault: 19000,
        periodeAktif: 'Desember 2026',
        catatanStruk: '',
        namaBankRek: ''
      },
      [],
      [],
      [
        {
          noTransaksi: 'TRX-20261110-120000-b',
          tanggal: '2026-11-10',
          idPelanggan: 'A001',
          namaPelanggan: 'Budi',
          totalTagihan: 30000,
          jumlahBayar: 30000,
          sisaTunggakan: 0,
          statusPembayaran: 'LUNAS',
          metode: 'Tunai',
          kasir: 'Admin',
          keterangan: 'Pelunasan'
        },
        {
          noTransaksi: 'TRX-20261110-090000-a',
          tanggal: '2026-11-10',
          idPelanggan: 'A001',
          namaPelanggan: 'Budi',
          totalTagihan: 50000,
          jumlahBayar: 20000,
          sisaTunggakan: 30000,
          statusPembayaran: 'CICILAN',
          metode: 'Tunai',
          kasir: 'Admin',
          keterangan: 'Cicilan 1'
        },
        {
          noTransaksi: 'REV-MTR-ORPHAN',
          tanggal: '2026-11-10',
          idPelanggan: 'ORPHAN',
          namaPelanggan: 'Orphan',
          totalTagihan: 0,
          jumlahBayar: 0,
          sisaTunggakan: 0,
          statusPembayaran: 'LUNAS',
          metode: 'REVISI METER',
          kasir: 'Admin',
          keterangan: 'Log'
        }
      ],
      false
    );

    const budi = rep.meterRecords.find(m => m.id === 'A001');
    expect(budi?.terbayar).toBe(50000);
    expect(budi?.sisaTagihan).toBe(0);
    expect(budi?.totalTagihan).toBe(50000);
    expect(rep.meterRecords.find(m => m.id === 'ORPHAN')).toBeUndefined();
  });

  it('sheetGenerator filters revision logs from PEMBAYARAN template and aligns multi-period summary with reconstructed/tunggakan rules', () => {
    const txs: PaymentTransaction[] = [
      {
        noTransaksi: 'TRX-202612-001',
        tanggal: '2026-12-10 09:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Budi',
        totalTagihan: 50000,
        jumlahBayar: 50000,
        sisaTunggakan: 0,
        statusPembayaran: 'LUNAS',
        metode: 'Tunai',
        kasir: 'Admin',
        keterangan: 'Lunas'
      },
      {
        noTransaksi: 'REV-MTR-001',
        tanggal: '2026-12-10 10:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Budi',
        totalTagihan: 0,
        jumlahBayar: 0,
        sisaTunggakan: 0,
        statusPembayaran: 'LUNAS',
        metode: 'REVISI METER',
        kasir: 'Admin',
        keterangan: 'Log revisi meter'
      },
      {
        noTransaksi: 'REV-PAY-001',
        tanggal: '2026-12-10 11:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Budi',
        totalTagihan: 0,
        jumlahBayar: 0,
        sisaTunggakan: 0,
        statusPembayaran: 'LUNAS',
        metode: 'REVISI PEMBAYARAN',
        kasir: 'Admin',
        keterangan: 'Log revisi bayar'
      }
    ];

    const pembRows = buildTemplatePembayaranRows(txs);
    expect(pembRows.length).toBe(2);
    expect(pembRows[1][0]).toBe('TRX-202612-001');

    const baseSettings: SystemSettings = {
      namaUsaha: 'BANYU',
      alamatUsaha: '',
      kontakHp: '',
      tarifDefault: 19000,
      periodeAktif: 'November 2026',
      catatanStruk: '',
      namaBankRek: ''
    };
    const summaryRows = buildAllPeriodsSummaryRows('BANYU', [
      {
        periode: 'November 2026',
        sourceLabel: 'Rekonstruksi dari Riwayat Pembayaran',
        settings: baseSettings,
        customers: [
          // Status sengaja stale: tunggakan > 0 tapi status 'LUNAS'
          { id: 'A001', nama: 'Budi', meterAwal: 0, tunggakan: 25000, status: 'LUNAS' },
          // Status sengaja stale: tunggakan = 0 tapi status 'BELUM LUNAS'
          { id: 'A002', nama: 'Siti', meterAwal: 0, tunggakan: 0, status: 'BELUM LUNAS' }
        ],
        meterRecords: [
          {
            id: 'A001',
            nama: 'Budi',
            meterLalu: 0,
            meterKini: 0,
            pemakaian: 0,
            tarif: 19000,
            biayaAir: 0,
            tunggakanLalu: 0,
            totalTagihan: 25000,
            terbayar: 0,
            sisaTagihan: 25000,
            status: 'BELUM LUNAS',
            isRecorded: false
          }
        ],
        transactions: []
      }
    ]);

    const dataRow = summaryRows[4];
    expect(dataRow[3]).toBe(2); // Jml Pelanggan
    expect(dataRow[4]).toBe(1); // Lunas berdasarkan tunggakan <= 0
    expect(dataRow[5]).toBe(1); // Belum Lunas berdasarkan tunggakan > 0
    expect(dataRow[6]).toBe('—'); // Pemakaian direkonstruksi -> em-dash
  });

  it('detects reconstructed report subtitle and clamps remaining balance in ReportPrintModal helpers', () => {
    expect(isReconstructedSubtitle('Rekonstruksi dari Riwayat Pembayaran')).toBe(true);
    expect(isReconstructedSubtitle('Arsip Resmi Tutup Periode')).toBe(false);
    expect(isReconstructedSubtitle(undefined)).toBe(false);

    const meter: MeterRecord = {
      id: 'A001',
      nama: 'Budi',
      meterLalu: 100,
      meterKini: 110,
      pemakaian: 10,
      tarif: 5000,
      biayaAir: 50000,
      tunggakanLalu: 0,
      totalTagihan: 50000,
      terbayar: 60000,
      sisaTagihan: -10000,
      status: 'LUNAS',
      isRecorded: true
    };
    expect(resolvePrintRemainingBalance(meter, { id: 'A001', nama: 'Budi', meterAwal: 100, tunggakan: -5000, status: 'LUNAS' })).toBe(0);
    expect(resolvePrintRemainingBalance(meter, undefined)).toBe(0);
    expect(resolvePrintRemainingBalance({ ...meter, sisaTagihan: Number.NaN }, undefined)).toBe(50000);
    expect(resolvePrintRemainingBalance({ ...meter, sisaTagihan: 15000 }, { id: 'A001', nama: 'Budi', meterAwal: 100, tunggakan: Number.NaN, status: 'BELUM LUNAS' })).toBe(15000);
  });

  it('classifies payment revision vs cancellation and meter GANTI_FOTO entries accurately in RevisionLogModal', () => {
    const entries = collectPaymentRevisionEntries([
      {
        noTransaksi: 'TRX-001',
        tanggal: '2026-12-10 09:00:00',
        idPelanggan: 'A001',
        namaPelanggan: 'Budi',
        totalTagihan: 50000,
        jumlahBayar: 30000,
        sisaTunggakan: 20000,
        statusPembayaran: 'DIBATALKAN',
        metode: 'Tunai',
        kasir: 'Admin',
        keterangan: '',
        isRevised: true,
        isCancelled: true,
        revisionHistory: [
          {
            id: 'REV-VOID-1',
            timestamp: '2026-12-10 11:00:00',
            jumlahBayarSebelum: 30000,
            jumlahBayarSesudah: 0,
            alasan: 'Dibatalkan: salah pelanggan',
            petugas: 'Admin',
            tipe: 'BATAL_TRANSAKSI'
          },
          {
            id: 'REV-TX-1',
            timestamp: '2026-12-10 10:00:00',
            jumlahBayarSebelum: 20000,
            jumlahBayarSesudah: 30000,
            alasan: 'Koreksi nominal awal',
            petugas: 'Admin',
            tipe: 'REVISI_NOMINAL'
          }
        ]
      }
    ]);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ status: 'DIBATALKAN', isCancelled: true, jumlahSesudah: 0 });
    expect(entries[1]).toMatchObject({ status: 'DIREVISI', isCancelled: false, jumlahSesudah: 30000 });

    const legacyRevisedCancelled = collectPaymentRevisionEntries([
      {
        noTransaksi: 'TRX-LEGACY',
        tanggal: '2026-12-10 09:00:00',
        idPelanggan: 'A002',
        namaPelanggan: 'Siti',
        totalTagihan: 50000,
        jumlahBayar: 20000,
        sisaTunggakan: 30000,
        statusPembayaran: 'DIBATALKAN',
        metode: 'Tunai',
        kasir: 'Admin',
        keterangan: '',
        isRevised: true,
        isCancelled: true
      }
    ]);
    expect(legacyRevisedCancelled[0]).toMatchObject({ status: 'DIREVISI', isCancelled: false });

    expect(getMeterRevisionTypeMeta('BATAL_CATAT').label).toBe('Pembatalan Catat');
    expect(getMeterRevisionTypeMeta('GANTI_FOTO').label).toBe('Ganti Foto');
    expect(getMeterRevisionTypeMeta('REVISI_ANGKA').label).toBe('Revisi Angka');
  });

  it('validates customer form numeric bounds cleanly in DataPelangganView', () => {
    expect(validateCustomerFormInput('', '')).toEqual({ valid: true, meterAwal: 0, tunggakan: 0 });
    expect(validateCustomerFormInput('125.5', '50000.6')).toEqual({ valid: true, meterAwal: 125.5, tunggakan: 50001 });
    expect(validateCustomerFormInput('-1', '0').valid).toBe(false);
    expect(validateCustomerFormInput('10000000', '0').valid).toBe(false);
    expect(validateCustomerFormInput('0', '-5000').valid).toBe(false);
    expect(validateCustomerFormInput('abc', '0').valid).toBe(false);
    expect(validateCustomerFormInput('0', '1e30').valid).toBe(false);
  });

  it('scopes receipt meter context to active period only and normalizes customer IDs', () => {
    const meters: MeterRecord[] = [
      {
        id: ' a001 ',
        nama: 'Budi',
        meterLalu: 100,
        meterKini: 120,
        pemakaian: 20,
        tarif: 5000,
        biayaAir: 100000,
        tunggakanLalu: 0,
        totalTagihan: 100000,
        terbayar: 100000,
        sisaTagihan: 0,
        status: 'LUNAS',
        isRecorded: true
      }
    ];
    const baseTx: PaymentTransaction = {
      noTransaksi: 'TRX-202612-001',
      tanggal: '2026-12-10 10:00:00',
      idPelanggan: 'A001',
      namaPelanggan: 'Budi',
      totalTagihan: 100000,
      jumlahBayar: 100000,
      sisaTunggakan: 0,
      statusPembayaran: 'LUNAS',
      metode: 'Tunai',
      kasir: 'Admin',
      keterangan: ''
    };
    expect(resolveReceiptMeterContext(baseTx, meters, '2026-12')?.pemakaian).toBe(20);
    expect(resolveReceiptMeterContext({ ...baseTx, tanggal: '2026-11-10 10:00:00' }, meters, '2026-12')).toBeUndefined();
    expect(resolveReceiptMeterContext({ ...baseTx, idPelanggan: 'a001' }, meters, '2026-12')?.id).toBe(' a001 ');
  });

  it('validates meter reading bounds cleanly in InputMeterView', () => {
    expect(validateMeterReadingInput('120', 100)).toEqual({ ok: true, value: 120 });
    expect(validateMeterReadingInput('100', 100)).toEqual({ ok: true, value: 100 });
    expect(validateMeterReadingInput('', 100).ok).toBe(false);
    expect(validateMeterReadingInput('99', 100).ok).toBe(false);
    expect(validateMeterReadingInput('10000000', 0).ok).toBe(false);
    expect(validateMeterReadingInput('Infinity', 0).ok).toBe(false);
    expect(validateMeterReadingInput('abc', 0).ok).toBe(false);
  });

  it('validates payment input bounds cleanly in PembayaranView', () => {
    expect(validatePaymentAmount('50000', 100000)).toEqual({ ok: true, value: 50000 });
    expect(validatePaymentAmount('', 100000).ok).toBe(false);
    expect(validatePaymentAmount('0', 100000).ok).toBe(false);
    expect(validatePaymentAmount('-1000', 100000).ok).toBe(false);
    expect(validatePaymentAmount('1000000000', 100000).ok).toBe(false);
    expect(validatePaymentAmount('Infinity', 100000).ok).toBe(false);
    expect(validatePaymentAmount('50000', 0).ok).toBe(false);
  });

  it('rejects invalid numeric bounds instead of silently resetting defaults in SettingView', () => {
    expect(
      validateSystemSettingsInput({
        tarifInput: '5000',
        batasLonjakanInput: '40',
        batasSelisihInput: '50000',
        kontakHp: '08123456789',
        reason: 'Penyesuaian tarif rapat RT'
      })
    ).toEqual({
      ok: true,
      tarifDefault: 5000,
      batasLonjakan: 40,
      batasSelisihRekonsiliasi: 50000,
      kontakHp: '08123456789',
      reason: 'Penyesuaian tarif rapat RT'
    });
    expect(
      validateSystemSettingsInput({
        tarifInput: '5000',
        batasLonjakanInput: '-10',
        batasSelisihInput: '50000',
        kontakHp: '',
        reason: 'Uji batas lonjakan negatif'
      }).ok
    ).toBe(false);
    expect(
      validateSystemSettingsInput({
        tarifInput: '5000',
        batasLonjakanInput: '40',
        batasSelisihInput: '-1',
        kontakHp: '',
        reason: 'Uji batas selisih negatif'
      }).ok
    ).toBe(false);
    expect(
      validateSystemSettingsInput({
        tarifInput: '100000001',
        batasLonjakanInput: '40',
        batasSelisihInput: '0',
        kontakHp: '',
        reason: 'Uji tarif berlebih'
      }).ok
    ).toBe(false);
    expect(
      validateSystemSettingsInput({
        tarifInput: '5000',
        batasLonjakanInput: '40',
        batasSelisihInput: '0',
        kontakHp: '',
        reason: '1234'
      }).ok
    ).toBe(false);
  });
});
