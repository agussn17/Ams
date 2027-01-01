import React, { useState } from 'react';
import {
  Users,
  Search,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Info,
  ClipboardList,
} from 'lucide-react';
import { Customer, MeterRecord, PaymentTransaction, SystemSettings, UserRole } from '../../types';
import { formatPeriode, formatRupiah, formatNumber, generateWhatsAppMessage, isRevisionLogMethod, resolveMeterTarif, safeOpenWhatsApp } from '../../utils/formatters';
import { filterTransactionsByPeriod } from '../../utils/periodReports';
import { BulkParseError, getNextCustomerId, parseBulkCustomersText } from '../../utils/bulkParser';
import { useModalDialog } from '../../hooks/useModalDialog';
import { BulkCustomerImportModal } from '../modals/BulkCustomerImportModal';
import { CustomerFormModal } from '../modals/CustomerFormModal';
import { ForceDeleteCustomerModal } from '../modals/ForceDeleteCustomerModal';
import { CustomerRecordsTable } from '../customers/CustomerRecordsTable';

import { validateCustomerFormInput } from '../../utils/customerValidation';
export { MAX_CUSTOMER_METER_AWAL, validateCustomerFormInput } from '../../utils/customerValidation';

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
  const isPencatat = userRole === 'pencatat';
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
  const isEditingMeterRecorded = Boolean(
    editingCustomer &&
    meterRecords.some(
      m => String(m.id || '').trim().toUpperCase() === String(editingCustomer.id || '').trim().toUpperCase() && m.isRecorded
    )
  );

  const customerModalRef = useModalDialog(isModalOpen, () => setIsModalOpen(false));
  const bulkModalRef = useModalDialog(isBulkModalOpen, () => setIsBulkModalOpen(false));
  const forceDeleteModalRef = useModalDialog(Boolean(forceDeleteTarget), () => setForceDeleteTarget(null));

  // Auto-generate next ID like A009
  const getNextId = (offset = 0) => getNextCustomerId(customers, offset);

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
    const { parsed, errors } = parseBulkCustomersText(text, customers, isReplaceMode);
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

    const numericCheck = validateCustomerFormInput(formMeterAwal, formTunggakan);
    if (!numericCheck.valid) {
      setErrorMsg(numericCheck.message || 'Nilai angka tidak valid.');
      return;
    }

    const customerObj: Customer = {
      id: formId.trim().toUpperCase(),
      nama: formNama.trim(),
      meterAwal: numericCheck.meterAwal,
      tunggakan: numericCheck.tunggakan,
      status: numericCheck.tunggakan <= 0 ? 'LUNAS' : 'BELUM LUNAS'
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
  const meterMap = new Map(meterRecords.map(m => [String(m.id || '').trim().toUpperCase(), m]));
  const customersWithSyncedDebt = customers.map(c => {
    const m = meterMap.get(String(c.id || '').trim().toUpperCase());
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
    const meter = meterMap.get(String(c.id || '').trim().toUpperCase());
    const msg = generateWhatsAppMessage({
      namaUsaha: settings.namaUsaha,
      namaPelanggan: c.nama,
      idPelanggan: c.id,
      periode: formatPeriode(settings.periodeAktif) || settings.periodeAktif,
      meterLalu: meter ? meter.meterLalu : c.meterAwal,
      meterKini: meter ? meter.meterKini : c.meterAwal,
      pemakaian: meter ? meter.pemakaian : 0,
      tarif: resolveMeterTarif(meter, settings.tarifDefault),
      biayaAir: meter ? meter.biayaAir : 0,
      tunggakanLalu: meter ? meter.tunggakanLalu : c.tunggakan,
      totalTagihan: meter ? meter.totalTagihan : c.tunggakan,
      sudahDibayar: meter ? Math.max(0, Number(meter.terbayar) || 0) : 0,
      sisaTunggakan: meter ? Math.max(0, Number(meter.sisaTagihan) || 0) : Math.max(0, Number(c.tunggakan) || 0),
      namaBankRek: settings.namaBankRek,
      catatan: settings.catatanStruk,
      usageOnly: isPencatat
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
            {isPencatat ? 'Mode Lihat Data (Pencatat)' : 'Mode Lihat Data (Petugas)'}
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

      <CustomerRecordsTable
        customers={filteredCustomers}
        isAdmin={isAdmin}
        isPencatat={isPencatat}
        onOpenMeterModal={onOpenMeterModal}
        onSelectCustomerForPayment={onSelectCustomerForPayment}
        onSendWhatsApp={handleSendWA}
        onEditCustomer={handleOpenEdit}
        onDeleteCustomer={handleDelete}
      />
      
      <CustomerFormModal
        isOpen={isModalOpen}
        dialogRef={customerModalRef}
        editingCustomer={editingCustomer}
        errorMsg={errorMsg}
        formId={formId}
        formNama={formNama}
        formMeterAwal={formMeterAwal}
        formTunggakan={formTunggakan}
        formAlasan={formAlasan}
        numFormTunggakan={numFormTunggakan}
        isEditingMeterRecorded={isEditingMeterRecorded}
        onFormIdChange={setFormId}
        onFormNamaChange={setFormNama}
        onFormMeterAwalChange={setFormMeterAwal}
        onFormTunggakanChange={setFormTunggakan}
        onFormAlasanChange={setFormAlasan}
        onClearError={() => setErrorMsg('')}
        onSubmit={handleSave}
        onClose={() => setIsModalOpen(false)}
      />
      
      <BulkCustomerImportModal
        isOpen={isBulkModalOpen}
        dialogRef={bulkModalRef}
        inputText={bulkInputText}
        onInputChange={handleBulkInputChange}
        errors={bulkErrors}
        parsedCustomers={bulkParsedPreview}
        replaceAll={bulkReplaceAll}
        onReplaceAllChange={(checked) => {
          setBulkReplaceAll(checked);
          if (!checked) setBulkConfirmPhrase('');
          parseBulkText(bulkInputText, checked);
        }}
        confirmPhrase={bulkConfirmPhrase}
        onConfirmPhraseChange={setBulkConfirmPhrase}
        onClose={() => setIsBulkModalOpen(false)}
        onSave={handleSaveBulk}
      />
      
      <ForceDeleteCustomerModal
        target={forceDeleteTarget}
        dialogRef={forceDeleteModalRef}
        checked={forceDeleteChecked}
        reason={forceDeleteReason}
        onCheckedChange={setForceDeleteChecked}
        onReasonChange={setForceDeleteReason}
        onClose={() => {
          setForceDeleteTarget(null);
          setForceDeleteChecked(false);
          setForceDeleteReason('');
        }}
        onConfirm={handleConfirmForceDelete}
      />
    </div>
  );
};
