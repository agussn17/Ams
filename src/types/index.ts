export type PaymentStatus = 'LUNAS' | 'BELUM LUNAS';
export type TransactionStatus = 'LUNAS' | 'CICILAN';

export interface Customer {
  id: string;          // Kolom A: ID (e.g. A001)
  nama: string;        // Kolom B: Nama Pelanggan
  meterAwal: number;   // Kolom C: Meter Awal
  tunggakan: number;   // Kolom D: Tunggakan (Rp)
  status: PaymentStatus; // Kolom E: Status (LUNAS / BELUM LUNAS)
}

export interface MeterRevisionLog {
  id: string;
  timestamp: string;
  meterKiniSebelum: number;
  meterKiniSesudah: number;
  meterLaluSebelum?: number;
  meterLaluSesudah?: number;
  pemakaianSebelum?: number;
  pemakaianSesudah?: number;
  alasan: string;
  petugas: string;
  tipe: 'REVISI_ANGKA' | 'BATAL_CATAT' | 'GANTI_FOTO';
}

export interface MeterRecord {
  id: string;          // Kolom A: ID Pelanggan
  nama: string;        // Kolom B: Nama Pelanggan
  meterLalu: number;   // Kolom C: Meter Lalu (dari Meter Awal)
  meterKini: number;   // Kolom D: Meter Kini (Inputan)
  pemakaian: number;   // Kolom E: Pemakaian m³ (Meter Kini - Meter Lalu)
  tarif: number;       // Kolom F: Tarif (Rp/m³) - diambil dari SETTING!B1
  biayaAir: number;    // Kolom G: Biaya Air (Pemakaian * Tarif)
  tunggakanLalu: number;// Kolom H: Tunggakan Lalu (dari DATA PELANGGAN!D)
  totalTagihan: number; // Kolom I: Total Tagihan (Biaya Air + Tunggakan Lalu)
  status: PaymentStatus | 'BELUM INPUT'; // Kolom J: Status
  terbayar: number;    // Jumlah yang sudah dibayar periode ini
  sisaTagihan: number; // Sisa yang belum dibayar periode ini
  tanggalInput?: string;
  fotoMeter?: string;  // Foto angka meter fisik (base64 lokal)
  fotoUrl?: string;    // Link foto di Google Drive
  isRecorded?: boolean;// Status apakah meteran sudah dicatat bulan ini
  // Fitur Revisi Catatan
  isRevised?: boolean;
  revisionCount?: number;
  lastRevisedAt?: string;
  lastRevisionReason?: string;
  revisionHistory?: MeterRevisionLog[];
}

export interface PaymentRevisionLog {
  id: string;
  timestamp: string;
  jumlahBayarSebelum: number;
  jumlahBayarSesudah: number;
  metodeSebelum?: string;
  metodeSesudah?: string;
  alasan: string;
  petugas: string;
  tipe: 'REVISI_NOMINAL' | 'BATAL_TRANSAKSI';
}

/**
 * Pemetaan kolom utama merujuk pada sheet `PEMBAYARAN` (A–I).
 * Sheet `RIWAYAT PEMBAYARAN` menggunakan skema 12 kolom berbeda:
 * A: No Transaksi, B: Tanggal, C: ID Pelanggan, D: Nama Pelanggan,
 * E: Jumlah Bayar, F: Sisa Tunggakan, G: Metode/Status, H: Kasir,
 * I: Server Timestamp, J: Reserved, K: Catatan, L: Kasir Username.
 */
export interface PaymentTransaction {
  noTransaksi: string;     // PEMBAYARAN Kolom A / RIWAYAT Kolom A: No Transaksi (e.g. TRX-202610-001)
  tanggal: string;         // PEMBAYARAN Kolom B / RIWAYAT Kolom B: Tanggal & Jam
  idPelanggan: string;     // PEMBAYARAN Kolom C / RIWAYAT Kolom C: ID Pelanggan
  namaPelanggan: string;   // PEMBAYARAN Kolom D / RIWAYAT Kolom D: Nama Pelanggan
  totalTagihan: number;    // PEMBAYARAN Kolom E: Total Tagihan (tidak disimpan terpisah di RIWAYAT)
  jumlahBayar: number;     // PEMBAYARAN Kolom F / RIWAYAT Kolom E: Jumlah Bayar
  sisaTunggakan: number;   // PEMBAYARAN Kolom G / RIWAYAT Kolom F: Sisa Tunggakan
  statusPembayaran: TransactionStatus | 'DIBATALKAN'; // PEMBAYARAN Kolom H: LUNAS / CICILAN / DIBATALKAN
  keterangan: string;      // PEMBAYARAN Kolom I / RIWAYAT Kolom K (CATATAN): Keterangan / Catatan Revisi
  metode: string;          // RIWAYAT Kolom G: Tunai / Transfer / DIBATALKAN / PENYESUAIAN / REVISI*
  kasir: string;           // RIWAYAT Kolom H: Nama Kasir (username di Kolom L)
  // Fitur Revisi Pembayaran
  isRevised?: boolean;
  revisionCount?: number;
  lastRevisedAt?: string;
  lastRevisionReason?: string;
  revisionHistory?: PaymentRevisionLog[];
  isCancelled?: boolean;
  cancelledAt?: string;
  cancelReason?: string;
  isOfflineCreated?: boolean;
  uangDiterima?: number;
}

export interface SystemSettings {
  tarifDefault: number;   // A1: Tarif Default | B1: 19000
  namaUsaha: string;       // A2: Nama Usaha | B2: Distribusi Air Desa
  periodeAktif: string;    // e.g. "Oktober 2026"
  alamatUsaha: string;     // e.g. "Desa Sukamaju RT 02 / RW 01"
  kontakHp: string;        // e.g. "081234567890"
  catatanStruk: string;    // e.g. "Harap simpan bukti pembayaran ini."
  namaBankRek: string;     // e.g. "BRI: 1234-01-000123-50-1"
  batasLonjakan?: number;  // A8: Batas Lonjakan Pemakaian (m³) | B8: 40
  batasSelisihRekonsiliasi?: number; // A9: Batas Selisih Rekonsiliasi (Rp) | B9: 50000
}

export interface GoogleSyncConfig {
  webAppUrl: string;
  isAutoSync: boolean;
  lastSync?: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  errorMessage?: string;
}

export interface ArchivedPeriodReport {
  id: string;                 // YYYY-MM key e.g. "2026-10" or slug
  periode: string;            // Display name e.g. "Oktober 2026"
  archivedAt: string;         // Timestamp
  source: 'rollover' | 'manual' | 'reconstructed';
  tarifDefault: number;
  namaUsaha: string;
  alamatUsaha: string;
  kontakHp: string;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
}

export interface CheckpointSnapshot {
  savedAt: string;
  settings: SystemSettings;
  customers: Customer[];
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  periodReports?: ArchivedPeriodReport[];
  syncConfig?: GoogleSyncConfig;
}

export type UserRole = 'admin' | 'petugas' | 'pencatat';

export type RevisionRequestType = 'REVISI_METER' | 'RESET_METER' | 'REVISI_BAYAR' | 'BATAL_BAYAR';
export type RevisionRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface RevisionRequest {
  idAjuan: string;
  timestamp: string;
  tipe: RevisionRequestType;
  targetId: string;
  namaPelanggan: string;
  periode: string;
  dataLama: Record<string, unknown>;
  dataBaru: Record<string, unknown>;
  alasan: string;
  pemohonUsername: string;
  pemohonNama: string;
  pemohonRole: UserRole;
  status: RevisionRequestStatus;
  adminNama?: string;
  adminTimestamp?: string;
  catatanAdmin?: string;
}

export interface AppUser {
  id: string;
  username: string;
  role: UserRole;
  namaLengkap: string;
  passwordHash?: string;
  createdAt?: string;
  lastActive?: string;
  lastOnlineLoginAt?: string;
}

export interface AuthSessionUser {
  id: string;
  username: string;
  role: UserRole;
  namaLengkap: string;
  token?: string;
  lastActive?: string;
}

export interface AuditLogEntry {
  timestamp: string;
  requestId: string;
  username: string;
  role: string;
  aksi: string;
  entityType: string;
  entityId: string;
  sebelum: string;
  sesudah: string;
  alasan: string;
  meta: string;
}

