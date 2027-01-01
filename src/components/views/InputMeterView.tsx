import React, { useState, useRef, useEffect } from 'react';
import {
  Gauge,
  Search,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  Send,
  Save,
  ArrowRight,
  Camera,
  Image as ImageIcon,
  X,
  Check,
  ChevronRight,
  Edit3,
  History,
  ShieldAlert,
  AlertTriangle,
  Loader2,
  ExternalLink
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, RevisionRequest, SystemSettings, UserRole } from '../../types';
import { formatPeriode, formatRupiah, formatNumber, generateWhatsAppMessage, isFrozenMeterTarif, isSafeMeterPhotoRef, resolveMeterTarif, safeOpenWhatsApp } from '../../utils/formatters';
import { estimateBase64Bytes, compressMeterPhoto } from '../../utils/photoLoader';
import { useResolvedMeterPhoto } from '../../hooks/useResolvedMeterPhoto';
import { useModalDialog } from '../../hooks/useModalDialog';
import { MeterRevisionModal } from '../modals/MeterRevisionModal';
import { RevisionLogModal } from '../modals/RevisionLogModal';

interface InputMeterViewProps {
  customers: Customer[];
  meterRecords: MeterRecord[];
  settings: SystemSettings;
  onSaveMeter: (id: string, meterKini: number, fotoMeter?: string) => void;
  onReviseMeter: (
    id: string,
    newMeterKini: number,
    newMeterLalu: number,
    reason: string,
    fotoMeter?: string,
    petugas?: string
  ) => void;
  onResetMeter: (id: string, reason: string) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  initialSelectedCustomerId?: string;
  transactions?: PaymentTransaction[];
  revisionRequests?: RevisionRequest[];
  onSubmitRevisionRequest?: (payload: {
    tipe: 'REVISI_METER' | 'RESET_METER';
    targetId: string;
    namaPelanggan: string;
    dataLama: Record<string, unknown>;
    dataBaru: Record<string, unknown>;
    alasan: string;
  }) => void;
  onRequestConfirm?: (title: string, message: string, onConfirm: () => void, confirmText?: string, isDanger?: boolean) => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
  currentUserName?: string;
  webAppUrl?: string;
  authToken?: string;
}

export const MAX_METER_READING = 9_999_999;

export function validateMeterReadingInput(
  rawMeterKini: string,
  meterLalu: number
): { ok: true; value: number } | { ok: false; message: string } {
  const safeLalu = Number.isFinite(meterLalu) && meterLalu >= 0 ? meterLalu : 0;
  const trimmed = String(rawMeterKini ?? '').trim();
  if (!trimmed) {
    return { ok: false, message: 'Angka Meter Kini wajib diisi.' };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > MAX_METER_READING) {
    return {
      ok: false,
      message: `Angka Meter Kini harus berupa angka antara 0 dan ${formatNumber(MAX_METER_READING)}.`
    };
  }
  if (value < safeLalu) {
    return {
      ok: false,
      message: `Meter Kini (${value}) tidak boleh lebih kecil dari Meter Lalu (${safeLalu})!`
    };
  }
  return { ok: true, value };
}

const normalizeCustomerId = (id?: string) => String(id || '').trim().toUpperCase();

export const InputMeterView: React.FC<InputMeterViewProps> = ({
  customers,
  meterRecords,
  settings,
  onSaveMeter,
  onReviseMeter,
  onResetMeter,
  onSelectCustomerForPayment,
  initialSelectedCustomerId,
  transactions = [],
  revisionRequests = [],
  onSubmitRevisionRequest,
  onRequestConfirm,
  onShowToast,
  userRole = 'admin',
  currentUserName = 'Admin Air',
  webAppUrl,
  authToken
}) => {
  const isAdmin = userRole === 'admin';
  const isPencatat = userRole === 'pencatat';
  const pendingMeterMap = new Map<string, RevisionRequest>();
  revisionRequests
    .filter(r => r.status === 'PENDING' && (r.tipe === 'REVISI_METER' || r.tipe === 'RESET_METER'))
    .forEach(r => {
      const key = String(r.targetId || '').trim().toUpperCase();
      if (key && !pendingMeterMap.has(key)) pendingMeterMap.set(key, r);
    });
  const [searchTerm, setSearchTerm] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unrecorded' | 'recorded' | 'revised'>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    initialSelectedCustomerId || (customers.length > 0 ? customers[0].id : '')
  );

  const [revisionRecord, setRevisionRecord] = useState<MeterRecord | null>(null);
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);

  const selectedCustomerKey = normalizeCustomerId(selectedCustomerId);
  const activeCustomer = customers.find(c => normalizeCustomerId(c.id) === selectedCustomerKey);
  const activeMeterRecord = meterRecords.find(m => normalizeCustomerId(m.id) === selectedCustomerKey);

  const [inputMeterKini, setInputMeterKini] = useState<string>(
    activeMeterRecord && activeMeterRecord.isRecorded ? String(activeMeterRecord.meterKini) : ''
  );
  const getMeterPhotoSrc = (rec?: MeterRecord) => isSafeMeterPhotoRef(rec?.fotoMeter) || isSafeMeterPhotoRef(rec?.fotoUrl);

  const [fotoMeter, setFotoMeter] = useState<string | undefined>(
    () => getMeterPhotoSrc(activeMeterRecord)
  );
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoErrorMsg, setPhotoErrorMsg] = useState('');
  const [compressedPhotoKb, setCompressedPhotoKb] = useState<number | null>(null);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [activePhotoModal, setActivePhotoModal] = useState<string | null>(null);
  const photoModalRef = useModalDialog(Boolean(activePhotoModal), () => setActivePhotoModal(null));
  const thumbPhoto = useResolvedMeterPhoto(fotoMeter, webAppUrl, authToken, true);
  const modalPhoto = useResolvedMeterPhoto(activePhotoModal, webAppUrl, authToken, Boolean(activePhotoModal));

  const [saveSuccessMsg, setSaveSuccessMsg] = useState('');
  const [saveErrorMsg, setSaveErrorMsg] = useState('');
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const successTimerRef = useRef<number | null>(null);
  const prevMeterStateRef = useRef<{ id: string; isRecorded: boolean }>({
    id: selectedCustomerId,
    isRecorded: Boolean(activeMeterRecord?.isRecorded)
  });

  const scheduleClearSuccessMsg = () => {
    if (successTimerRef.current !== null) {
      window.clearTimeout(successTimerRef.current);
    }
    successTimerRef.current = window.setTimeout(() => {
      setSaveSuccessMsg('');
      successTimerRef.current = null;
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (initialSelectedCustomerId) {
      handleSelectCustomer(initialSelectedCustomerId);
    }
  }, [initialSelectedCustomerId]);

  useEffect(() => {
    const currentRecorded = Boolean(activeMeterRecord?.isRecorded);
    if (
      prevMeterStateRef.current.id === selectedCustomerId &&
      prevMeterStateRef.current.isRecorded &&
      !currentRecorded
    ) {
      setInputMeterKini('');
      setFotoMeter(undefined);
      setPhotoRemoved(false);
      setPhotoErrorMsg('');
      setCompressedPhotoKb(null);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    } else if (
      prevMeterStateRef.current.id === selectedCustomerId &&
      !prevMeterStateRef.current.isRecorded &&
      currentRecorded
    ) {
      setSaveErrorMsg('');
      setSaveSuccessMsg(
        `Berhasil menyimpan meter pelanggan ${selectedCustomerId}${activeMeterRecord?.nama ? ` (${activeMeterRecord.nama})` : ''}.`
      );
    }
    prevMeterStateRef.current = { id: selectedCustomerId, isRecorded: currentRecorded };
  }, [selectedCustomerId, activeMeterRecord?.isRecorded, activeMeterRecord?.nama]);

  useEffect(() => {
    if (photoRemoved || (fotoMeter && fotoMeter.startsWith('data:image/'))) return;
    const latest = getMeterPhotoSrc(activeMeterRecord);
    if (latest && latest !== fotoMeter) {
      setFotoMeter(latest);
    }
  }, [selectedCustomerId, activeMeterRecord?.fotoMeter, activeMeterRecord?.fotoUrl, photoRemoved]);

  const handleSelectCustomer = (id: string) => {
    setSelectedCustomerId(id);
    const key = normalizeCustomerId(id);
    const m = meterRecords.find(rec => normalizeCustomerId(rec.id) === key);
    setInputMeterKini(m && m.isRecorded ? String(m.meterKini) : '');
    setFotoMeter(getMeterPhotoSrc(m));
    setPhotoRemoved(false);
    setPhotoErrorMsg('');
    setCompressedPhotoKb(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
    setSaveSuccessMsg('');
    setSaveErrorMsg('');
  };

  useEffect(() => {
    if (customers.length === 0) {
      if (selectedCustomerId !== '') handleSelectCustomer('');
      return;
    }
    if (!customers.some(c => c.id === selectedCustomerId)) {
      handleSelectCustomer(customers[0]?.id || '');
    }
  }, [customers, selectedCustomerId]);

  const filteredCustomerOptions = customers.filter(c => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return true;
    return c.id.toLowerCase().includes(q) || c.nama.toLowerCase().includes(q);
  });

  useEffect(() => {
    if (customerSearch.trim() && filteredCustomerOptions.length > 0 && !filteredCustomerOptions.some(c => c.id === selectedCustomerId)) {
      handleSelectCustomer(filteredCustomerOptions[0].id);
    }
  }, [customerSearch, filteredCustomerOptions.length, selectedCustomerId]);

  const meterLalu =
    activeMeterRecord && Number.isFinite(Number(activeMeterRecord.meterLalu)) && Number(activeMeterRecord.meterLalu) >= 0
      ? Number(activeMeterRecord.meterLalu)
      : (activeCustomer ? activeCustomer.meterAwal : 0);
  const parsedMeterKini = inputMeterKini.trim() === '' ? NaN : Number(inputMeterKini);
  const numMeterKini = inputMeterKini.trim() === '' ? meterLalu : (Number.isFinite(parsedMeterKini) ? parsedMeterKini : 0);
  const pemakaian = Math.max(0, numMeterKini - meterLalu);
  const isTarifFrozen = Boolean(activeMeterRecord?.isRecorded && isFrozenMeterTarif(activeMeterRecord));
  const tarif = resolveMeterTarif(activeMeterRecord, settings.tarifDefault);
  const biayaAir = pemakaian * tarif;
  const tunggakanLalu = activeMeterRecord?.isRecorded
    ? (Number(activeMeterRecord.tunggakanLalu) || 0)
    : (activeCustomer ? activeCustomer.tunggakan : 0);
  const totalTagihan = biayaAir + tunggakanLalu;

  const batasLonjakan = Number(settings.batasLonjakan) > 0 ? Number(settings.batasLonjakan) : 40;
  const isPemakaianSpike = pemakaian > batasLonjakan;
  const isMeterOutOfRange =
    inputMeterKini.trim() !== '' &&
    (!Number.isFinite(parsedMeterKini) || parsedMeterKini < 0 || parsedMeterKini > MAX_METER_READING);
  const isMeterSmaller = inputMeterKini.trim() !== '' && Number.isFinite(parsedMeterKini) && parsedMeterKini < meterLalu;
  const isMeterInvalid = isMeterOutOfRange || isMeterSmaller;
  const isReadOnlyRecorded = Boolean(activeMeterRecord?.isRecorded && !isAdmin);

  const resetPhotoInputs = (inputEl?: HTMLInputElement | null) => {
    if (inputEl) inputEl.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;

    setPhotoErrorMsg('');
    setIsCompressingPhoto(true);
    try {
      const compressed = await compressMeterPhoto(file, { maxDimension: 800, quality: 0.65 });
      setFotoMeter(compressed.dataUrl);
      setCompressedPhotoKb(compressed.sizeKb);
      setPhotoRemoved(false);
      setPhotoErrorMsg('');
    } catch (err: any) {
      const message = err?.message || 'Gagal memproses gambar. Silakan pilih foto lain.';
      setPhotoErrorMsg(message);
      if (onShowToast) {
        onShowToast(message, 'warning', 'Foto Tidak Valid');
      }
    } finally {
      setIsCompressingPhoto(false);
      resetPhotoInputs(inputEl);
    }
  };

  const handleRemovePhoto = () => {
    setFotoMeter(undefined);
    setCompressedPhotoKb(null);
    setPhotoRemoved(true);
    setPhotoErrorMsg('');
    resetPhotoInputs();
  };

  const displayCompressedKb =
    compressedPhotoKb ??
    (fotoMeter && fotoMeter.startsWith('data:image/')
      ? Math.max(1, Math.round(estimateBase64Bytes(fotoMeter) / 1024))
      : null);

  const handleSaveCurrentMeter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomerId) return;
    const validation = validateMeterReadingInput(inputMeterKini, meterLalu);
    if (!validation.ok) {
      setSaveErrorMsg(validation.message);
      return;
    }

    if (activeMeterRecord?.isRecorded) {
      if (!isAdmin) {
        setSaveErrorMsg('Catatan meter sudah tersimpan. Hubungi Admin jika diperlukan revisi.');
        return;
      }
      setSaveErrorMsg('');
      handleOpenRevision(activeMeterRecord);
      onShowToast?.(
        'Catatan meter sudah tersimpan. Masukkan alasan koreksi pada jendela Revisi Meter.',
        'info',
        'Gunakan Revisi Meter'
      );
    } else {
      onSaveMeter(selectedCustomerId, validation.value, fotoMeter);
      setSaveErrorMsg('');
    }
  };

  const handleOpenRevision = (rec: MeterRecord) => {
    setRevisionRecord(rec);
    setIsRevisionModalOpen(true);
  };

  const unrecordedList = customers.filter(c => {
    const key = normalizeCustomerId(c.id);
    const m = meterRecords.find(rec => normalizeCustomerId(rec.id) === key);
    return !m?.isRecorded;
  });

  const handleJumpToNextUnrecorded = () => {
    const next = unrecordedList.find(c => normalizeCustomerId(c.id) !== selectedCustomerKey);
    if (next) {
      handleSelectCustomer(next.id);
    }
  };

  const displayPeriode = formatPeriode(settings.periodeAktif) || settings.periodeAktif;

  const handleSendWA = (rec: MeterRecord) => {
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: rec.nama,
      idPelanggan: rec.id,
      periode: displayPeriode,
      meterLalu: rec.meterLalu,
      meterKini: rec.meterKini,
      pemakaian: rec.pemakaian,
      tarif: resolveMeterTarif(rec, settings.tarifDefault),
      biayaAir: rec.biayaAir,
      tunggakanLalu: rec.tunggakanLalu,
      totalTagihan: rec.totalTagihan,
      sudahDibayar: Math.max(0, Number(rec.terbayar) || 0),
      sisaTunggakan: Math.max(0, Number(rec.sisaTagihan) || 0),
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk,
      usageOnly: isPencatat
    });
    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Pesan rincian meter untuk ${rec.nama} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  const totalCount = customers.length;
  const recordedCustomerIds = new Set(
    meterRecords.filter(m => m.isRecorded).map(m => normalizeCustomerId(m.id))
  );
  const recordedCount = customers.filter(c => recordedCustomerIds.has(normalizeCustomerId(c.id))).length;
  const unrecordedCount = totalCount - recordedCount;
  const revisedCount = meterRecords.filter(m => m.isRevised).length;

  const filteredRecords = meterRecords.filter(m => {
    const matchesSearch =
      m.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.nama.toLowerCase().includes(searchTerm.toLowerCase());
    if (!matchesSearch) return false;

    if (filterMode === 'recorded') return m.isRecorded === true;
    if (filterMode === 'unrecorded') return !m.isRecorded;
    if (filterMode === 'revised') return m.isRevised === true;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Gauge className="w-5 h-5 text-cyan-400" />
            <span>Pencatatan Meter Air</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Periode <span className="text-slate-200 font-medium">{displayPeriode}</span>
            {revisedCount > 0 && (
              <>
                <span className="mx-2 text-slate-600">·</span>
                <span className="text-amber-400 font-medium">{revisedCount} catatan direvisi</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setIsLogModalOpen(true)}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <History className="w-4 h-4 text-cyan-400" />
              <span>Log Revisi</span>
            </button>
          )}

          <div className="flex items-center gap-3 text-xs bg-slate-950 px-3.5 py-2 rounded-xl border border-slate-800">
            <div>
              <span className="text-slate-400 block text-[10px]">Sudah Dicatat</span>
              <span className="text-emerald-400 font-bold font-mono tabular-nums text-sm">
                {recordedCount}/{totalCount}
              </span>
            </div>
            <div className="w-px h-6 bg-slate-800" />
            <div>
              <span className="text-slate-400 block text-[10px]">Belum Dicatat</span>
              <span className="text-amber-400 font-bold font-mono tabular-nums text-sm">
                {unrecordedCount}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Layout: Form on Left, Meter Table on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Kiri: Form Catat Meter */}
        <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-semibold text-base text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-cyan-400" />
              <span>Form Catat Meter</span>
            </h3>

            {activeMeterRecord?.isRecorded ? (
              <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                <span>Sudah Dicatat</span>
              </span>
            ) : (
              <span className="text-xs font-semibold text-amber-400">
                Belum Dicatat
              </span>
            )}
          </div>

          {activeMeterRecord?.isRecorded && isAdmin && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs space-y-2">
              <div className="flex items-center justify-between text-amber-300 font-semibold">
                <span className="flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Mode Koreksi / Revisi</span>
                </span>
                {activeMeterRecord.isRevised && (
                  <span className="text-[11px] font-mono">
                    Rev #{activeMeterRecord.revisionCount || 1}
                  </span>
                )}
              </div>
              <p className="text-slate-300 text-[11px]">
                Pelanggan ini sudah dicatat ({activeMeterRecord.meterKini} m³). Mengubah angka akan memperbarui tagihan.
              </p>
              <div className="flex items-center gap-3 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleOpenRevision(activeMeterRecord)}
                  className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <History className="w-3 h-3" />
                  <span>Dialog Revisi Lengkap</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onRequestConfirm) {
                      onRequestConfirm(
                        'Batalkan Catatan Meter',
                        `Yakin ingin membatalkan status pencatatan untuk ${activeCustomer?.nama}? Angka meter akan kembali ke meter lalu.`,
                        () => {
                          onResetMeter(selectedCustomerId, 'Dibatalkan dari Form Cepat');
                        },
                        'Ya, Reset'
                      );
                    } else {
                      onResetMeter(selectedCustomerId, 'Dibatalkan dari Form Cepat');
                    }
                  }}
                  className="text-rose-400 hover:text-rose-300 text-[11px] underline font-medium cursor-pointer"
                >
                  Reset Status
                </button>
              </div>
            </div>
          )}

          {activeMeterRecord?.isRecorded && !isAdmin && (
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 space-y-2">
              <p>
                Catatan meter periode ini sudah tersimpan ({formatNumber(activeMeterRecord.meterKini)} m³). Perubahan langsung hanya oleh Admin.
              </p>
              {(() => {
                const pendingReq = pendingMeterMap.get(activeMeterRecord.id.trim().toUpperCase());
                if (pendingReq) {
                  return (
                    <span
                      title={`Menunggu ACC (oleh ${pendingReq.pemohonNama || '-'})`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-semibold"
                    >
                      <History className="w-3 h-3" />
                      <span>Menunggu ACC Admin</span>
                    </span>
                  );
                }
                return null;
              })()}
              {!pendingMeterMap.has(activeMeterRecord.id.trim().toUpperCase()) && (
                onSubmitRevisionRequest && (
                  <button
                    type="button"
                    onClick={() => handleOpenRevision(activeMeterRecord)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Ajukan Revisi</span>
                  </button>
                )
              )}
            </div>
          )}

          {saveSuccessMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{saveSuccessMsg}</span>
              </div>
              {unrecordedList.length > 0 && (
                <button
                  type="button"
                  onClick={handleJumpToNextUnrecorded}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] px-2.5 py-1 rounded-lg shrink-0 flex items-center gap-1 cursor-pointer"
                >
                  <span>Lanjut</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {saveErrorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{saveErrorMsg}</span>
            </div>
          )}

          {isPemakaianSpike && !(activeMeterRecord?.isRecorded && !isAdmin) && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
              <span>
                <strong>Pemakaian tinggi ({pemakaian} m³, batas wajar {batasLonjakan} m³).</strong> Periksa ulang digit angka meter; konfirmasi ulang akan diminta saat menyimpan.
              </span>
            </div>
          )}

          {isMeterInvalid && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>
                {isMeterOutOfRange
                  ? `Angka Meter Kini harus antara 0 dan ${formatNumber(MAX_METER_READING)}.`
                  : `Meter Kini tidak boleh lebih kecil dari Meter Lalu (${meterLalu}).`}
              </span>
            </div>
          )}

          <form onSubmit={handleSaveCurrentMeter} className="space-y-4">
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="text-xs font-medium text-slate-300">Pilih Pelanggan</label>
                {unrecordedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleJumpToNextUnrecorded}
                    className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <span>Berikutnya Belum Dicatat</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Cari cepat ID atau nama pelanggan..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
                {customerSearch && (
                  <button
                    type="button"
                    onClick={() => setCustomerSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Hapus pencarian pelanggan"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={selectedCustomerId}
                onChange={(e) => handleSelectCustomer(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
              >
                {filteredCustomerOptions.length === 0 ? (
                  <option value="">Pelanggan tidak ditemukan</option>
                ) : (
                  filteredCustomerOptions.map((c) => {
                    const m = meterRecords.find(rec => rec.id === c.id);
                    const isDone = m?.isRecorded;
                    const isRev = m?.isRevised;
                    return (
                      <option key={c.id} value={c.id}>
                        {isDone ? (isRev ? '[Rev] ' : '[OK] ') : '[Baru] '}{c.id} - {c.nama} (Awal: {c.meterAwal} m³)
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <span className="text-[11px] text-slate-400 block mb-0.5">Meter Lalu</span>
                <span className="font-mono tabular-nums text-lg font-bold text-slate-200">
                  {formatNumber(meterLalu)}
                </span>
                <span className="text-xs text-slate-400 ml-1">m³</span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-cyan-300 mb-1">
                  Meter Kini *
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={meterLalu}
                  max={9999999}
                  value={inputMeterKini}
                  readOnly={Boolean(activeMeterRecord?.isRecorded && !isAdmin)}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                    if (e.target.value !== cleaned) e.target.value = cleaned;
                    setInputMeterKini(cleaned);
                  }}
                  placeholder="0"
                  className="w-full bg-slate-950 border-2 border-cyan-500/50 focus:border-cyan-400 rounded-xl px-3 py-2 text-lg font-bold text-white font-mono tabular-nums outline-none text-right read-only:opacity-70 read-only:cursor-not-allowed"
                  required
                />
              </div>
            </div>

            {/* Foto Meteran */}
            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Foto Meteran</span>
                </span>
                <span className="text-[11px] text-slate-500">Opsional</span>
              </div>

              {isSafeMeterPhotoRef(fotoMeter) ? (
                <div className="w-full bg-slate-900 rounded-xl border border-slate-800 flex items-center justify-between gap-2 p-2">
                  <div
                    className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1"
                    onClick={() => {
                      const safe = isSafeMeterPhotoRef(fotoMeter);
                      if (safe) setActivePhotoModal(safe);
                    }}
                  >
                    {thumbPhoto.isLoading ? (
                      <div className="w-11 h-11 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                        <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
                      </div>
                    ) : thumbPhoto.src ? (
                      <img
                        src={thumbPhoto.src}
                        alt="Foto Meter"
                        referrerPolicy="no-referrer"
                        onError={thumbPhoto.handleImageError}
                        className="w-11 h-11 rounded-lg object-cover border border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                        <ImageIcon className="w-4 h-4 text-slate-400" />
                      </div>
                    )}
                    <div className="text-left min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-cyan-300">Foto Terlampir</span>
                        {displayCompressedKb !== null && (
                          <span className="text-[10px] font-mono tabular-nums font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-md px-1.5 py-0.5 whitespace-nowrap">
                            Terkompresi: ~{displayCompressedKb} KB
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 block">
                        {thumbPhoto.isLoading ? 'Memuat foto...' : thumbPhoto.error ? 'Klik untuk coba muat ulang' : 'Klik untuk perbesar'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {thumbPhoto.driveViewUrl && (
                      <a
                        href={thumbPhoto.driveViewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-lg bg-slate-800 text-cyan-300 hover:bg-slate-700 transition-colors"
                        title="Buka di Google Drive"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                    {!isReadOnlyRecorded && (
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition-colors cursor-pointer"
                        title="Hapus Foto"
                        aria-label="Hapus foto meteran"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoCapture}
                    disabled={isCompressingPhoto}
                    className="hidden"
                    id="camera-input-meter"
                  />
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoCapture}
                    disabled={isCompressingPhoto}
                    className="hidden"
                    id="gallery-input-meter"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      htmlFor="camera-input-meter"
                      aria-disabled={isCompressingPhoto}
                      className={`py-2.5 px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-dashed border-slate-700 hover:border-cyan-500/60 text-slate-200 hover:text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors text-center ${
                        isCompressingPhoto ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Camera className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>Buka Kamera</span>
                    </label>
                    <label
                      htmlFor="gallery-input-meter"
                      aria-disabled={isCompressingPhoto}
                      className={`py-2.5 px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-dashed border-slate-700 hover:border-cyan-500/60 text-slate-200 hover:text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors text-center ${
                        isCompressingPhoto ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <ImageIcon className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>Pilih dari Galeri</span>
                    </label>
                  </div>
                  {isCompressingPhoto && (
                    <p className="text-[11px] text-cyan-300 flex items-center justify-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Mengompresi foto meteran...</span>
                    </p>
                  )}
                </div>
              )}

              {photoErrorMsg && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400 mt-0.5" />
                  <span>{photoErrorMsg}</span>
                </p>
              )}
            </div>

            {/* Live Calculation Preview */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Pemakaian</span>
                <span className="font-mono tabular-nums font-bold text-cyan-300 text-sm">
                  {formatNumber(pemakaian)} m³
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Tarif Air{isTarifFrozen && tarif !== settings.tarifDefault ? ' (terkunci)' : ''}</span>
                <span className="font-mono tabular-nums text-slate-200">{formatRupiah(tarif)} / m³</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Biaya Pemakaian</span>
                <span className="font-mono tabular-nums font-semibold text-white">{formatRupiah(biayaAir)}</span>
              </div>
              {!isPencatat && (
                <>
                  <div className="flex justify-between text-slate-300">
                    <span>Tunggakan Sebelumnya</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-400">{formatRupiah(tunggakanLalu)}</span>
                  </div>
                  <div className="border-t border-slate-800 pt-2 flex justify-between items-center text-sm font-bold">
                    <span className="text-white">Total Tagihan</span>
                    <span className="font-mono tabular-nums text-cyan-400 text-base">{formatRupiah(totalTagihan)}</span>
                  </div>
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={isMeterInvalid || isCompressingPhoto || isReadOnlyRecorded}
              className={`w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                activeMeterRecord?.isRecorded
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
              }`}
            >
              {activeMeterRecord?.isRecorded ? (
                <>
                  <Edit3 className="w-4 h-4" />
                  <span>{isAdmin ? 'Simpan Revisi Catatan' : 'Sudah Dicatat'}</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Simpan Catatan Meter</span>
                </>
              )}
            </button>
          </form>

          {activeMeterRecord && (
            <div className="pt-3 border-t border-slate-800 flex items-center gap-2">
              {!isPencatat && (
                <button
                  type="button"
                  onClick={() => onSelectCustomerForPayment(selectedCustomerId)}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Lanjut ke Pembayaran</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSendWA(activeMeterRecord)}
                className={`${isPencatat ? 'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold' : 'p-2.5'} bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 rounded-xl transition-colors cursor-pointer`}
                title="Kirim Tagihan WhatsApp"
              >
                <Send className="w-4 h-4" />
                {isPencatat && <span>Kirim Rincian WhatsApp</span>}
              </button>
            </div>
          )}
        </div>

        {/* Kanan: Tabel Rincian Meter */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 overflow-x-auto">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                  filterMode === 'all'
                    ? 'bg-cyan-600 text-white border-cyan-600'
                    : 'bg-transparent text-slate-400 border-transparent hover:text-white hover:bg-slate-800'
                }`}
              >
                Semua ({totalCount})
              </button>

              <button
                type="button"
                onClick={() => setFilterMode('unrecorded')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                  filterMode === 'unrecorded'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold'
                    : 'bg-transparent text-slate-400 border-transparent hover:text-amber-300 hover:bg-slate-800'
                }`}
              >
                Belum Dicatat ({unrecordedCount})
              </button>

              <button
                type="button"
                onClick={() => setFilterMode('recorded')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                  filterMode === 'recorded'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold'
                    : 'bg-transparent text-slate-400 border-transparent hover:text-emerald-300 hover:bg-slate-800'
                }`}
              >
                Sudah Dicatat ({recordedCount})
              </button>

              {revisedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('revised')}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                    filterMode === 'revised'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold'
                      : 'bg-transparent text-slate-400 border-transparent hover:text-amber-300 hover:bg-slate-800'
                  }`}
                >
                  Revisi ({revisedCount})
                </button>
              )}
            </div>

            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Cari ID atau Nama..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-xs text-white placeholder-slate-500 outline-none"
              />
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-200">
                <thead className="bg-slate-950 font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-3 sticky left-0 z-20 bg-slate-950 whitespace-nowrap">ID</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Nama</th>
                    <th className="py-3 px-2 text-right">Lalu</th>
                    <th className="py-3 px-2 text-right">Kini</th>
                    <th className="py-3 px-2 text-right">Pakai</th>
                    <th className="py-3 px-2 text-right">Biaya</th>
                    {!isPencatat && <th className="py-3 px-2 text-right">Tunggakan</th>}
                    {!isPencatat && <th className="py-3 px-3 text-right">Total</th>}
                    <th className="py-3 px-2 text-center">Foto</th>
                    <th className="py-3 px-2 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={isPencatat ? 9 : 11} className="py-12 text-center text-slate-400 text-xs">
                        Tidak ada data meter yang sesuai dengan filter.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((m) => {
                      const isRecorded = m.isRecorded === true;
                      const isRevised = m.isRevised === true;
                      const photoSrc = getMeterPhotoSrc(m);
                      return (
                        <tr
                          key={m.id}
                          onClick={() => handleSelectCustomer(m.id)}
                          className={`cursor-pointer hover:bg-slate-800/60 transition-colors ${
                            m.id === selectedCustomerId ? 'bg-cyan-500/10' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap sticky left-0 z-10 bg-slate-900">
                            {m.id}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex flex-col gap-0.5">
                              {isRecorded ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                                  <Check className="w-3 h-3" />
                                  <span>Dicatat</span>
                                </span>
                              ) : (
                                <span className="text-[11px] font-semibold text-amber-400">
                                  Belum
                                </span>
                              )}
                              {isRevised && isAdmin && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenRevision(m);
                                  }}
                                  className="text-[10px] font-medium text-amber-300 hover:underline text-left cursor-pointer"
                                  title={`Direvisi ${m.revisionCount || 1}x: ${m.lastRevisionReason || ''}`}
                                >
                                  Direvisi
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-medium text-white whitespace-nowrap">
                            {m.nama}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                            {formatNumber(m.meterLalu)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-cyan-300">
                            {isRecorded ? formatNumber(m.meterKini) : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-400 font-semibold whitespace-nowrap">
                            {isRecorded ? `${formatNumber(m.pemakaian)} m³` : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                            {formatRupiah(m.biayaAir)}
                          </td>
                          {!isPencatat && (
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-rose-400 whitespace-nowrap">
                              {formatRupiah(m.tunggakanLalu)}
                            </td>
                          )}
                          {!isPencatat && (
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-white whitespace-nowrap">
                              {formatRupiah(m.totalTagihan)}
                            </td>
                          )}
                          <td className="py-2.5 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                            {photoSrc ? (
                              <button
                                type="button"
                                onClick={() => setActivePhotoModal(photoSrc)}
                                className="p-2 sm:p-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25 transition-colors inline-flex items-center justify-center cursor-pointer"
                                title="Lihat Foto Meteran"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-slate-600">-</span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-2 sm:gap-1">
                              {isRecorded ? (
                                isAdmin ? (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenRevision(m)}
                                    className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                                    title="Revisi / Koreksi"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span className="hidden xl:inline">Revisi</span>
                                  </button>
                                ) : pendingMeterMap.has(m.id.trim().toUpperCase()) ? (
                                  <span
                                    title={`Menunggu ACC (oleh ${pendingMeterMap.get(m.id.trim().toUpperCase())?.pemohonNama || '-'})`}
                                    className="px-2 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-semibold whitespace-nowrap"
                                  >
                                    Menunggu ACC
                                  </span>
                                ) : onSubmitRevisionRequest ? (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenRevision(m)}
                                    className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                    title="Ajukan Revisi ke Admin"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span className="hidden xl:inline">Ajukan Revisi</span>
                                  </button>
                                ) : (
                                  <span className="px-2 py-1 text-[11px] font-semibold text-emerald-400">
                                    Selesai
                                  </span>
                                )
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSelectCustomer(m.id)}
                                  className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors text-[11px] font-semibold cursor-pointer"
                                >
                                  Catat
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleSendWA(m)}
                                className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 transition-colors cursor-pointer"
                                title="Kirim WA Tagihan"
                              >
                                <Send className="w-3 h-3" />
                              </button>
                              {!isPencatat && (
                                <button
                                  type="button"
                                  onClick={() => onSelectCustomerForPayment(m.id)}
                                  className="p-2 sm:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 transition-colors cursor-pointer"
                                  title="Bayar"
                                >
                                  <CreditCard className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Revisi Meter */}
      <MeterRevisionModal
        isOpen={isRevisionModalOpen}
        onClose={() => {
          setIsRevisionModalOpen(false);
          setRevisionRecord(null);
        }}
        record={revisionRecord}
        customer={customers.find(c => normalizeCustomerId(c.id) === normalizeCustomerId(revisionRecord?.id))}
        settings={settings}
        onSaveRevision={(id, newKini, newLalu, reason, foto, pet) => {
          onReviseMeter(id, newKini, newLalu, reason, foto, pet);
          if (normalizeCustomerId(selectedCustomerId) === normalizeCustomerId(id)) {
            setFotoMeter(foto === '' ? undefined : isSafeMeterPhotoRef(foto));
            setPhotoRemoved(false);
            setInputMeterKini(String(newKini));
          }
          setSaveSuccessMsg(`Berhasil merevisi catatan meter pelanggan ${id}.`);
          scheduleClearSuccessMsg();
        }}
        onResetRecord={(id, reason) => {
          onResetMeter(id, reason);
          setSaveSuccessMsg(`Pencatatan meter pelanggan ${id} telah dibatalkan.`);
          scheduleClearSuccessMsg();
        }}
        onSubmitRevisionRequest={onSubmitRevisionRequest}
        userRole={userRole}
        webAppUrl={webAppUrl}
        authToken={authToken}
        currentUserName={currentUserName}
      />

      {/* Modal Log Revisi Data */}
      <RevisionLogModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
        meterRecords={meterRecords}
        transactions={transactions}
      />

      {/* Lightbox Modal untuk Preview Foto Meteran */}
      {activePhotoModal && (
        <div
          ref={photoModalRef}
          role="dialog"
          aria-modal="true"
          aria-label="Bukti Fisik Angka Meter"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-4 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setActivePhotoModal(null)}
              aria-label="Tutup pratinjau foto"
              className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h4 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
              <Camera className="w-4 h-4 text-cyan-400" />
              <span>Bukti Fisik Angka Meter</span>
            </h4>
            <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center min-h-[200px] max-h-[70vh]">
              {modalPhoto.isLoading ? (
                <div className="flex flex-col items-center gap-2 text-slate-300 text-xs py-12">
                  <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
                  <span>Memuat foto...</span>
                </div>
              ) : modalPhoto.error ? (
                <div className="text-center px-6 py-10 space-y-2">
                  <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
                  <p className="text-xs text-amber-300">{modalPhoto.error}</p>
                </div>
              ) : modalPhoto.src ? (
                <img
                  src={modalPhoto.src}
                  alt="Bukti Meteran"
                  referrerPolicy="no-referrer"
                  onError={modalPhoto.handleImageError}
                  className="w-full h-auto object-contain max-h-[70vh]"
                />
              ) : (
                <p className="text-xs text-slate-400 py-10">Foto tidak tersedia.</p>
              )}
            </div>
            {modalPhoto.driveViewUrl && (
              <div className="mt-3 flex justify-end">
                <a
                  href={modalPhoto.driveViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka di Google Drive</span>
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
