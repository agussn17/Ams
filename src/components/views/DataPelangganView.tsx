import React, { useState } from 'react';
import {
  Users,
  Search,
  Plus,
  Edit2,
  Trash2,
  CreditCard,
  Gauge,
  Send,
  CheckCircle2,
  AlertTriangle,
  Info,
  ClipboardList,
  UploadCloud,
  Check,
  X
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings, UserRole } from '../../types';
import { formatPeriode, formatRupiah, formatNumber, generateWhatsAppMessage, isRevisionLogMethod, safeOpenWhatsApp } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';

interface BulkParseError {
  line: number;
  raw: string;
  message: string;
}

/**
 * Mengurai angka format Indonesia (mis. "1.500.000", "Rp 50.000", "Rp 50.000,-", "125,5")
 * maupun desimal standar ("125.5") secara akurat tanpa mengubah ribuan menjadi desimal.
 */
function parseIndonesianNumber(raw: string, isCurrency: boolean): number | null {
  let cleaned = String(raw ?? '').trim();
  if (!cleaned) return null;

  // Hapus awalan/akhiran mata uang, satuan meter, dan tanda ",-"
  cleaned = cleaned
    .replace(/^(?:rp\.?|idr)\s*/i, '')
    .replace(/\s*(?:m³|m3)\s*$/i, '')
    .replace(/,-\s*$/, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  const isNegative = cleaned.startsWith('-');
  if (isNegative) cleaned = cleaned.slice(1);
  if (!cleaned || !/^[0-9.,]+$/.test(cleaned)) return null;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Format Indonesia: 1.500.000,50
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Format US: 1,500,000.50
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      // Pemisah ribuan Indonesia: 1.500, 50.000, 1.500.000
      normalized = cleaned.replace(/\./g, '');
    } else if (/^\d+\.\d+$/.test(cleaned)) {
      // Desimal titik tunggal (mis. 125.5 m³)
      normalized = cleaned;
    } else {
      return null;
    }
  } else if (hasComma) {
    if (isCurrency && /^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      // Pemisah ribuan koma pada nominal Rupiah (mis. 50,000)
      normalized = cleaned.replace(/,/g, '');
    } else if (/^\d+,\d+$/.test(cleaned)) {
      // Desimal koma Indonesia (mis. 125,5 atau 50000,00)
      normalized = cleaned.replace(',', '.');
    } else {
      return null;
    }
  } else if (!/^\d+$/.test(cleaned)) {
    return null;
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return isNegative ? -num : num;
}

interface DataPelangganViewProps {
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions?: PaymentTransaction[];
  settings: SystemSettings;
  onAddCustomer: (customer: Customer) => void;
  onBulkAddCustomers: (customers: Customer[], replaceAll?: boolean, confirmPhrase?: string) => void;
  onUpdateCustomer: (customer: Customer, alasan: string) => void;
  onDeleteCustomer: (id: string, options?: { force?: boolean; alasan?: string }) => void;
  onSelectCustomerForPayment: (customerId: string) => void;
  onOpenMeterModal: (customerId: string) => void;
  onRequestConfirm?: (title: string, message: string, onConfirm: () => void, confirmText?: string, isDanger?: boolean) => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => void;
  userRole?: UserRole;
}

export const DataPelangganView: React.FC<DataPelangganViewProps> = ({
  customers,
  meterRecords,
  transactions = [],
  settings,
  onAddCustomer,
  onBulkAddCustomers,
  onUpdateCustomer,
  onDeleteCustomer,
  onSelectCustomerForPayment,
  onOpenMeterModal,
  onRequestConfirm,
  onShowToast,
  userRole = 'admin'
}) => {
  const isAdmin = userRole === 'admin';
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LUNAS' | 'BELUM LUNAS'>('ALL');
  
  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [forceDeleteTarget, setForceDeleteTarget] = useState<{ customer: Customer; reasons: string[] } | null>(null);
  const [forceDeleteChecked, setForceDeleteChecked] = useState(false);
  const [forceDeleteReason, setForceDeleteReason] = useState('');

  // Bulk paste modal state
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkInputText, setBulkInputText] = useState('');
  const [bulkReplaceAll, setBulkReplaceAll] = useState(false);
  const [bulkConfirmPhrase, setBulkConfirmPhrase] = useState('');
  const [bulkParsedPreview, setBulkParsedPreview] = useState<Customer[]>([]);
  const [bulkErrors, setBulkErrors] = useState<BulkParseError[]>([]);

  // Form states
  const [formId, setFormId] = useState('');
  const [formNama, setFormNama] = useState('');
  const [formMeterAwal, setFormMeterAwal] = useState<string>('');
  const [formTunggakan, setFormTunggakan] = useState<string>('');
  const [formAlasan, setFormAlasan] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');
  const numFormTunggakan = Number(formTunggakan) || 0;

  // Auto-generate next ID like A009
  const getNextId = (offset = 0) => {
    const existingNums = customers
      .map(c => {
        const match = c.id.match(/\d+/);
        return match ? parseInt(match[0], 10) : 0;
      })
      .filter(n => !isNaN(n));
    const maxNum = existingNums.length > 0 ? Math.max(...existingNums) : 0;
    return `A${String(maxNum + 1 + offset).padStart(3, '0')}`;
  };

  const handleOpenAdd = () => {
    setEditingCustomer(null);
    setFormId(getNextId());
    setFormNama('');
    setFormMeterAwal('');
    setFormTunggakan('');
    setFormAlasan('');
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (customer: Customer) => {
    setEditingCustomer(customer);
    setFormId(customer.id);
    setFormNama(customer.nama);
    setFormMeterAwal(String(customer.meterAwal ?? 0));
    setFormTunggakan(String(customer.tunggakan ?? 0));
    setFormAlasan('');
    setErrorMsg('');
    setIsModalOpen(true);
  };

  // Smart Parser for Bulk Text (mendukung angka format Indonesia & error per baris)
  const parseBulkText = (text: string, isReplaceMode = bulkReplaceAll) => {
    const rawLines = text.split(/\r?\n/);
    const parsed: Customer[] = [];
    const errors: BulkParseError[] = [];
    const existingIds = new Set(customers.map(c => c.id.trim().toUpperCase()));
    const seenIds = new Set<string>();
    let autoIdCounter = 0;

    for (let i = 0; i < rawLines.length; i++) {
      const lineNumber = i + 1;
      const line = rawLines[i].trim();
      if (!line) continue;

      const lowerLine = line.toLowerCase();
      if (
        /\bnama\b/.test(lowerLine) &&
        (/\bmeter\b/.test(lowerLine) || /\btunggakan\b/.test(lowerLine) || /\bid\b/.test(lowerLine))
      ) {
        continue;
      }

      let parts: string[] = [];
      if (line.includes('\t')) {
        parts = line.split('\t');
      } else if (line.includes('|')) {
        parts = line.split('|');
      } else if (line.includes(';')) {
        parts = line.split(';');
      } else if (line.includes(',')) {
        parts = line.split(',');
      } else {
        parts = line.split(/\s{2,}/);
      }

      parts = parts.map(p => p.trim());

      if (parts.length < 2) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: 'Format kolom tidak lengkap (minimal Nama dan Meter Awal, pisahkan dengan |, ;, koma, atau Tab).'
        });
        continue;
      }

      let id = '';
      let nama = '';
      let rawMeter = '';
      let rawTunggakan = '';

      const firstLooksLikeId =
        /^[A-Za-z0-9_-]{1,10}$/.test(parts[0]) &&
        parts.length >= 3 &&
        parseIndonesianNumber(parts[1], false) === null;

      if (firstLooksLikeId) {
        id = parts[0].toUpperCase();
        nama = parts[1];
        rawMeter = parts[2] ?? '';
        rawTunggakan = parts[3] ?? '';
      } else {
        id = isReplaceMode
          ? `A${String(autoIdCounter + 1).padStart(3, '0')}`
          : getNextId(autoIdCounter);
        autoIdCounter++;
        nama = parts[0];
        rawMeter = parts[1] ?? '';
        rawTunggakan = parts[2] ?? '';
      }

      if (!nama) {
        errors.push({ line: lineNumber, raw: line, message: 'Nama pelanggan tidak boleh kosong.' });
        continue;
      }

      if (seenIds.has(id)) {
        errors.push({ line: lineNumber, raw: line, message: `ID "${id}" duplikat di dalam daftar.` });
        continue;
      }

      if (!isReplaceMode && existingIds.has(id)) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: `ID "${id}" sudah terdaftar. Ubah ID atau centang opsi "Gantikan seluruh data".`
        });
        continue;
      }

      const parsedMeter = parseIndonesianNumber(rawMeter, false);
      if (parsedMeter === null) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: `Angka meter awal "${rawMeter || '(kosong)'}" tidak valid.`
        });
        continue;
      }
      if (parsedMeter < 0) {
        errors.push({
          line: lineNumber,
          raw: line,
          message: `Angka meter awal "${rawMeter}" tidak boleh negatif.`
        });
        continue;
      }

      let tunggakan = 0;
      const trimmedTunggakan = rawTunggakan.trim();
      const isEmptyDash = trimmedTunggakan === '' || trimmedTunggakan === '-' || /^rp\.?\s*-$/i.test(trimmedTunggakan);
      if (!isEmptyDash) {
        const parsedTunggakan = parseIndonesianNumber(trimmedTunggakan, true);
        if (parsedTunggakan === null) {
          errors.push({
            line: lineNumber,
            raw: line,
            message: `Nominal tunggakan "${trimmedTunggakan}" tidak valid.`
          });
          continue;
        }
        if (parsedTunggakan < 0) {
          errors.push({
            line: lineNumber,
            raw: line,
            message: `Nominal tunggakan "${trimmedTunggakan}" tidak boleh negatif.`
          });
          continue;
        }
        tunggakan = Math.round(parsedTunggakan);
      }

      seenIds.add(id);
      parsed.push({
        id,
        nama,
        meterAwal: parsedMeter,
        tunggakan,
        status: tunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'
      });
    }

    setBulkParsedPreview(parsed);
    setBulkErrors(errors);
  };

  const handleBulkInputChange = (val: string) => {
    setBulkInputText(val);
    parseBulkText(val, bulkReplaceAll);
  };

  const handleSaveBulk = () => {
    if (bulkErrors.length > 0) {
      onShowToast?.(
        `Masih ada ${bulkErrors.length} baris yang perlu diperbaiki sebelum menyimpan.`,
        'error',
        'Validasi Baris Gagal'
      );
      return;
    }
    if (bulkParsedPreview.length === 0) return;

    if (bulkReplaceAll && bulkConfirmPhrase.trim() !== 'GANTI DATA MASTER') {
      onShowToast?.(
        'Ketik frasa persis GANTI DATA MASTER untuk menggantikan seluruh data pelanggan.',
        'error',
        'Konfirmasi Diperlukan'
      );
      return;
    }

    const executeBulkSave = () => {
      onBulkAddCustomers(
        bulkParsedPreview,
        bulkReplaceAll,
        bulkReplaceAll ? bulkConfirmPhrase.trim() : undefined
      );
      setIsBulkModalOpen(false);
      setBulkInputText('');
      setBulkParsedPreview([]);
      setBulkErrors([]);
      setBulkReplaceAll(false);
      setBulkConfirmPhrase('');
    };

    if (bulkReplaceAll && onRequestConfirm) {
      onRequestConfirm(
        'Gantikan Seluruh Data Pelanggan?',
        `Anda akan menggantikan seluruh ${customers.length} data pelanggan saat ini dengan ${bulkParsedPreview.length} data baru. Data pelanggan lama dan catatan meter yang tidak tercantum akan ditimpa (riwayat pembayaran tidak akan disentuh).`,
        executeBulkSave,
        'Ya, Timpa Semua Data',
        true
      );
      return;
    }

    executeBulkSave();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formId.trim() || !formNama.trim()) {
      setErrorMsg('ID dan Nama Pelanggan wajib diisi!');
      return;
    }

    if (editingCustomer && formAlasan.trim().length < 5) {
      setErrorMsg('Alasan perubahan data pelanggan wajib diisi minimal 5 karakter.');
      return;
    }

    // Check duplicate ID if adding
    if (!editingCustomer && customers.some(c => c.id.toUpperCase() === formId.trim().toUpperCase())) {
      setErrorMsg(`ID ${formId} sudah digunakan oleh pelanggan lain!`);
      return;
    }

    const tunggakanVal = Number(formTunggakan) || 0;
    const customerObj: Customer = {
      id: formId.trim().toUpperCase(),
      nama: formNama.trim(),
      meterAwal: Number(formMeterAwal) || 0,
      tunggakan: tunggakanVal,
      status: tunggakanVal <= 0 ? 'LUNAS' : 'BELUM LUNAS'
    };

    if (editingCustomer) {
      onUpdateCustomer(customerObj, formAlasan.trim());
    } else {
      onAddCustomer(customerObj);
    }

    setIsModalOpen(false);
  };

  const handleDelete = (id: string, nama: string) => {
    const customer = customers.find(c => c.id === id);
    const activePeriod = formatPeriode(settings.periodeAktif) || settings.periodeAktif;
    const targetUpper = id.trim().toUpperCase();
    const reasons: string[] = [];
    if (customer && (Number(customer.tunggakan) || 0) > 0) {
      reasons.push(`Tunggakan aktif (${formatRupiah(customer.tunggakan)})`);
    }
    if (meterRecords.some(m => m.id.trim().toUpperCase() === targetUpper && m.isRecorded)) {
      reasons.push('Catatan meter bulan berjalan sudah terisi');
    }
    const activeMonthTx = filterTransactionsByPeriod(transactions, activePeriod);
    if (activeMonthTx.some(t => t.idPelanggan.trim().toUpperCase() === targetUpper && !t.isCancelled && !isRevisionLogMethod(t.metode))) {
      reasons.push(`Transaksi pembayaran aktif pada periode ${activePeriod}`);
    }

    if (reasons.length > 0 && customer) {
      setForceDeleteTarget({ customer, reasons });
      setForceDeleteChecked(false);
      setForceDeleteReason('');
      return;
    }

    if (onRequestConfirm) {
      onRequestConfirm(
        'Hapus Data Pelanggan',
        `Yakin ingin menghapus data pelanggan "${nama}" (${id})? Seluruh catatan meter terkait juga akan dihapus.`,
        () => {
          onDeleteCustomer(id);
          if (onShowToast) onShowToast(`Data pelanggan "${nama}" (${id}) berhasil dihapus.`, 'info');
        },
        'Hapus Sekarang',
        true
      );
    } else {
      onDeleteCustomer(id);
    }
  };

  const handleConfirmForceDelete = () => {
    if (!forceDeleteTarget) return;
    const cleanReason = forceDeleteReason.trim();
    if (!forceDeleteChecked || cleanReason.length < 15) return;
    onDeleteCustomer(forceDeleteTarget.customer.id, { force: true, alasan: cleanReason });
    setForceDeleteTarget(null);
    setForceDeleteChecked(false);
    setForceDeleteReason('');
  };

  // Samakan sumber saldo tunggakan dengan DashboardView
  const meterMap = new Map(meterRecords.map(m => [m.id, m]));
  const customersWithSyncedDebt = customers.map(c => {
    const m = meterMap.get(c.id);
    const effectiveTunggakan = m ? Math.max(0, Number(m.sisaTagihan) || 0) : Math.max(0, Number(c.tunggakan) || 0);
    return {
      ...c,
      tunggakan: effectiveTunggakan,
      status: (effectiveTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS') as 'LUNAS' | 'BELUM LUNAS'
    };
  });

  // Filter customers
  const filteredCustomers = customersWithSyncedDebt.filter(c => {
    const matchesSearch =
      c.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.nama.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus =
      statusFilter === 'ALL' || c.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const handleSendWA = (c: Customer) => {
    const meter = meterMap.get(c.id);
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: c.nama,
      idPelanggan: c.id,
      periode: formatPeriode(settings.periodeAktif) || settings.periodeAktif,
      meterLalu: meter ? meter.meterLalu : c.meterAwal,
      meterKini: meter ? meter.meterKini : c.meterAwal,
      pemakaian: meter ? meter.pemakaian : 0,
      tarif: meter?.tarif && meter.tarif > 0 ? meter.tarif : settings.tarifDefault,
      biayaAir: meter ? meter.biayaAir : 0,
      tunggakanLalu: meter ? meter.tunggakanLalu : c.tunggakan,
      totalTagihan: meter ? meter.totalTagihan : c.tunggakan,
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk
    });
    safeOpenWhatsApp(msg);
    if (onShowToast) {
      onShowToast(`Pesan tagihan untuk ${c.nama} telah disalin & diarahkan ke WhatsApp.`, 'info');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Info Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-4 rounded-xl">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-cyan-400" />
            <span>Data Pelanggan</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              Daftar pelanggan terdaftar, meter awal, dan saldo tunggakan. Tarif aktif:{' '}
              <strong className="text-slate-200 font-mono tabular-nums">{formatRupiah(settings.tarifDefault)}/m³</strong>
            </span>
          </p>
        </div>

        {isAdmin ? (
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setBulkInputText('');
                setBulkParsedPreview([]);
                setBulkErrors([]);
                setBulkReplaceAll(false);
                setBulkConfirmPhrase('');
                setIsBulkModalOpen(true);
              }}
              className="bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold text-xs px-3.5 py-2.5 rounded-xl border border-slate-700 flex items-center justify-center gap-1.5 transition-all active:scale-95 whitespace-nowrap cursor-pointer"
            >
              <ClipboardList className="w-4 h-4" />
              <span>Tempel Banyak (Bulk)</span>
            </button>

            <button
              onClick={handleOpenAdd}
              className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow-lg shadow-cyan-600/20 flex items-center justify-center gap-2 transition-all active:scale-95 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Pelanggan</span>
            </button>
          </div>
        ) : (
          <div className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-amber-400 shrink-0">
            Mode Lihat Data (Petugas)
          </div>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Cari ID (A001) atau Nama Pelanggan..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-800/90 border border-slate-700 focus:border-cyan-500 rounded-xl pl-10 pr-4 py-2 text-sm text-white placeholder-slate-400 outline-none transition-all"
          />
        </div>

        {/* Status Filter Buttons */}
        <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl border border-slate-700 self-start sm:self-auto">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              statusFilter === 'ALL'
                ? 'bg-slate-700 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Semua ({customers.length})
          </button>
          <button
            onClick={() => setStatusFilter('LUNAS')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 ${
              statusFilter === 'LUNAS'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-emerald-300'
            }`}
          >
            <CheckCircle2 className="w-3 h-3" />
            <span>Lunas</span>
          </button>
          <button
            onClick={() => setStatusFilter('BELUM LUNAS')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 ${
              statusFilter === 'BELUM LUNAS'
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                : 'text-slate-400 hover:text-rose-300'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            <span>Belum Lunas</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm text-slate-200">
            <thead className="bg-slate-950/70 text-[11px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-3 sm:px-4 w-20 whitespace-nowrap">ID</th>
                <th className="py-3.5 px-3 sm:px-4 min-w-[140px] whitespace-nowrap">Nama Pelanggan</th>
                <th className="py-3.5 px-3 sm:px-4 text-right whitespace-nowrap">Meter Awal</th>
                <th className="py-3.5 px-3 sm:px-4 text-right whitespace-nowrap">Tunggakan</th>
                <th className="py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">Status</th>
                <th className="py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">Aksi Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-medium">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                    Tidak ada data pelanggan yang cocok dengan pencarian.
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-800/50 transition-colors group"
                  >
                    {/* ID */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 font-mono font-bold text-cyan-300 text-xs whitespace-nowrap">
                      {c.id}
                    </td>

                    {/* Nama Pelanggan */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-white font-semibold whitespace-nowrap">
                      {c.nama}
                    </td>

                    {/* Meter Awal */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {formatNumber(c.meterAwal)} <span className="text-[10px] text-slate-500">m³</span>
                    </td>

                    {/* Tunggakan */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                      <span className={c.tunggakan > 0 ? 'text-rose-400' : 'text-slate-400'}>
                        {formatRupiah(c.tunggakan)}
                      </span>
                    </td>

                    {/* Status */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                          c.status === 'LUNAS'
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="py-3 sm:py-3.5 px-3 sm:px-4 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        {/* Input Meter Button */}
                        <button
                          onClick={() => onOpenMeterModal(c.id)}
                          title="Input Meter"
                          className="p-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-400 transition-colors"
                        >
                          <Gauge className="w-3.5 h-3.5" />
                        </button>

                        {/* Bayar / Cicilan Button */}
                        {userRole !== 'pencatat' && (
                          <button
                            onClick={() => onSelectCustomerForPayment(c.id)}
                            title="Catat Pembayaran"
                            className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 transition-colors"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* WhatsApp Tagihan */}
                        <button
                          onClick={() => handleSendWA(c)}
                          title="Kirim Tagihan via WhatsApp"
                          className="p-1.5 rounded-lg bg-green-500/15 hover:bg-green-500/25 text-green-400 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>

                        {isAdmin && (
                          <>
                            {/* Edit */}
                            <button
                              onClick={() => handleOpenEdit(c)}
                              title="Edit Pelanggan"
                              className="p-1.5 rounded-lg bg-slate-700/60 hover:bg-slate-700 text-slate-300 transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete */}
                            <button
                              onClick={() => handleDelete(c.id, c.nama)}
                              title="Hapus Pelanggan"
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Tambah / Edit Pelanggan */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl relative">
            <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-400" />
              <span>{editingCustomer ? 'Edit Data Pelanggan' : 'Tambah Pelanggan Baru'}</span>
            </h3>

            {errorMsg && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  ID Pelanggan
                </label>
                <input
                  type="text"
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  placeholder="Contoh: A001"
                  disabled={!!editingCustomer}
                  className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono uppercase outline-none disabled:opacity-50"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Kode identitas unik pelanggan (contoh: A001).
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Nama Pelanggan
                </label>
                <input
                  type="text"
                  value={formNama}
                  onChange={(e) => setFormNama(e.target.value)}
                  placeholder="Contoh: Budi Santoso / Siti Aminah"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Meter Awal
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={formMeterAwal}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                      if (e.target.value !== cleaned) e.target.value = cleaned;
                      setFormMeterAwal(cleaned);
                    }}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono outline-none"
                  />
                  <span className="text-[10px] text-slate-400">Angka meteran awal (m³)</span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Tunggakan
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    placeholder="0"
                    value={formTunggakan}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/^0+(?=\d)/, '');
                      if (e.target.value !== cleaned) e.target.value = cleaned;
                      setFormTunggakan(cleaned);
                    }}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-sm text-white font-mono outline-none"
                  />
                  <span className="text-[10px] text-slate-400">Dalam Rupiah (Rp)</span>
                </div>
              </div>

              <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-700/60 text-xs text-slate-300">
                <div className="flex justify-between items-center">
                  <span>Status Otomatis:</span>
                  <span className={`font-bold font-mono px-2 py-0.5 rounded ${numFormTunggakan <= 0 ? 'text-emerald-400 bg-emerald-500/10' : 'text-rose-400 bg-rose-500/10'}`}>
                    {numFormTunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'}
                  </span>
                </div>
              </div>

              {editingCustomer && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Alasan Perubahan Data *
                    </label>
                    <span className={`text-[10px] font-mono ${formAlasan.trim().length >= 5 ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {formAlasan.trim().length}/5 min
                    </span>
                  </div>
                  <input
                    type="text"
                    value={formAlasan}
                    onChange={(e) => {
                      setFormAlasan(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Contoh: Koreksi ejaan nama / penyesuaian tunggakan..."
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                    required
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={Boolean(editingCustomer) && formAlasan.trim().length < 5}
                  className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-md shadow-cyan-600/30 transition-all active:scale-95"
                >
                  Simpan Pelanggan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tempel Data Banyak Sekaligus (Bulk Import) */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl relative max-h-[90vh] flex flex-col">
            <button
              onClick={() => setIsBulkModalOpen(false)}
              className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 mb-3">
              <ClipboardList className="w-5 h-5 text-cyan-400" />
              <h3 className="text-lg font-bold text-white">
                Tempel Data Pelanggan Sekaligus (Bulk Import)
              </h3>
            </div>

            <p className="text-xs text-slate-300 mb-3">
              Salin dan tempel baris data dari Excel, Google Sheets, atau WhatsApp. Sistem secara cerdas akan membaca <strong>ID</strong>, <strong>Nama</strong>, <strong>Meter Akhir Bulan Lalu (Meter Awal)</strong>, dan <strong>Sisa Tunggakan</strong>.
            </p>

            {/* Input Textarea */}
            <div className="space-y-1 mb-3">
              <div className="flex justify-between items-center text-[11px] text-slate-400">
                <span>Contoh Format yang Didukung:</span>
                <span className="font-mono text-cyan-400">A001 | Budi Santoso | 120 | 0</span>
              </div>
              <textarea
                rows={6}
                value={bulkInputText}
                onChange={(e) => handleBulkInputChange(e.target.value)}
                placeholder={`Contoh 1 (Format dengan ID & angka Indonesia):
A001 | Budi Santoso | 120 | 0
A002 | Siti Aminah | 85,5 | Rp 50.000
A003 | Andi Wijaya | 1.250 | 1.500.000

Contoh 2 (Langsung copy kolom dari Excel / Google Sheets):
Dewi Lestari	145	0
Rudi Hartono	90	Rp 19.000`}
                className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl p-3 text-xs text-white font-mono outline-none resize-none"
              />
            </div>

            {bulkErrors.length > 0 && (
              <div
                role="alert"
                className="mb-3 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-[11px] space-y-1.5"
              >
                <div className="flex items-center gap-1.5 font-bold text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{bulkErrors.length} baris tidak valid — perbaiki sebelum menyimpan:</span>
                </div>
                <ul className="max-h-24 overflow-y-auto space-y-0.5 pl-5 list-disc font-mono">
                  {bulkErrors.map((err, idx) => (
                    <li key={`${err.line}-${idx}`}>
                      <strong className="text-rose-100">Baris {err.line}:</strong> {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Preview Parsed Rows */}
            <div className="flex-1 overflow-hidden flex flex-col mb-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>Hasil Pratinjau Terbaca ({bulkParsedPreview.length} Pelanggan)</span>
                </span>
                {bulkParsedPreview.length > 0 && bulkErrors.length === 0 && (
                  <span className="text-[11px] text-emerald-400 font-semibold">
                    Siap Dimasukkan
                  </span>
                )}
                {bulkErrors.length > 0 && (
                  <span className="text-[11px] text-rose-400 font-semibold">
                    {bulkErrors.length} Baris Bermasalah
                  </span>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-y-auto max-h-40 p-2 text-xs">
                {bulkParsedPreview.length === 0 ? (
                  <p className="text-center py-6 text-slate-500 text-[11px]">
                    Tempelkan teks di atas untuk melihat pratinjau tabel otomatis.
                  </p>
                ) : (
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800 pb-1">
                        <th className="py-1 px-2">ID</th>
                        <th className="py-1 px-2">Nama</th>
                        <th className="py-1 px-2 text-right">Meter Awal</th>
                        <th className="py-1 px-2 text-right">Tunggakan</th>
                        <th className="py-1 px-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {bulkParsedPreview.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-800/40">
                          <td className="py-1 px-2 text-cyan-300 font-bold">{item.id}</td>
                          <td className="py-1 px-2 text-white">{item.nama}</td>
                          <td className="py-1 px-2 text-right">{formatNumber(item.meterAwal)}</td>
                          <td className="py-1 px-2 text-right text-rose-300">{formatRupiah(item.tunggakan)}</td>
                          <td className="py-1 px-2 text-center">
                            <span className={item.tunggakan <= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {item.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Opsi Penggantian & Tombol Simpan */}
            <div className="space-y-3 pt-2 border-t border-slate-700">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={bulkReplaceAll}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setBulkReplaceAll(checked);
                      if (!checked) setBulkConfirmPhrase('');
                      parseBulkText(bulkInputText, checked);
                    }}
                    className="rounded border-slate-700 text-cyan-500 focus:ring-cyan-500"
                  />
                  <span>Gantikan seluruh data pelanggan yang ada saat ini</span>
                </label>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setIsBulkModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveBulk}
                    disabled={
                      bulkParsedPreview.length === 0 ||
                      bulkErrors.length > 0 ||
                      (bulkReplaceAll && bulkConfirmPhrase.trim() !== 'GANTI DATA MASTER')
                    }
                    className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-bold shadow-lg shadow-cyan-600/30 transition-all flex items-center gap-1.5"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>Simpan {bulkParsedPreview.length} Pelanggan</span>
                  </button>
                </div>
              </div>

              {bulkReplaceAll && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/50 space-y-1.5 text-[11px] text-amber-200">
                  <p>
                    <strong>Konfirmasi Wajib:</strong> Mode ini akan mengganti sheet{' '}
                    <span className="font-mono">DATA PELANGGAN</span> &amp;{' '}
                    <span className="font-mono">INPUT METER</span> (riwayat pembayaran tidak akan disentuh). Ketik{' '}
                    <strong className="font-mono text-white">GANTI DATA MASTER</strong> untuk melanjutkan:
                  </p>
                  <input
                    type="text"
                    value={bulkConfirmPhrase}
                    onChange={(e) => setBulkConfirmPhrase(e.target.value)}
                    placeholder="GANTI DATA MASTER"
                    className="w-full bg-slate-950 border border-amber-500/50 focus:border-amber-400 rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Paksa Pelanggan Terlindungi */}
      {forceDeleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-800 border border-rose-500/40 rounded-2xl w-full max-w-md p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-white">Pelanggan Masih Aktif / Memiliki Tagihan</h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {forceDeleteTarget.customer.id} — <strong>{forceDeleteTarget.customer.nama}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForceDeleteTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200 space-y-1.5">
              <p className="font-semibold">Penghapusan biasa diblokir karena:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-200/90">
                {forceDeleteTarget.reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={forceDeleteChecked}
                onChange={(e) => setForceDeleteChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 text-rose-500 focus:ring-rose-500"
              />
              <span>Hapus paksa pelanggan ini beserta baris input meternya (riwayat pembayaran tidak dihapus).</span>
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300 font-medium">Alasan hapus paksa (wajib)</span>
                <span className={`font-mono ${forceDeleteReason.trim().length >= 15 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {forceDeleteReason.trim().length}/15 min
                </span>
              </div>
              <textarea
                rows={3}
                value={forceDeleteReason}
                onChange={(e) => setForceDeleteReason(e.target.value)}
                placeholder="Jelaskan alasan penghapusan paksa (minimal 15 karakter)..."
                className="w-full bg-slate-900 border border-slate-700 focus:border-rose-400 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setForceDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-700 text-slate-200 hover:bg-slate-600 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmForceDelete}
                disabled={!forceDeleteChecked || forceDeleteReason.trim().length < 15}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-bold"
              >
                Hapus Paksa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
