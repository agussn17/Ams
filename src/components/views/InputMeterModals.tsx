import React from 'react';
import { AlertTriangle, Camera, ExternalLink, Loader2, X } from 'lucide-react';
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  UserRole
} from '../../types';
import type { ResolvedMeterPhoto } from '../../hooks/useResolvedMeterPhoto';
import { MeterRevisionModal } from '../modals/MeterRevisionModal';
import { RevisionLogModal } from '../modals/RevisionLogModal';

export type MeterRevisionSaveHandler = (
  id: string,
  newMeterKini: number,
  newMeterLalu: number,
  reason: string,
  fotoMeter?: string,
  petugas?: string
) => void;

export type MeterResetRecordHandler = (id: string, reason: string) => void;

type SubmitRevisionRequestHandler = (payload: {
  tipe: 'REVISI_METER' | 'RESET_METER';
  targetId: string;
  namaPelanggan: string;
  dataLama: Record<string, unknown>;
  dataBaru: Record<string, unknown>;
  alasan: string;
}) => void;

interface InputMeterModalsProps {
  isRevisionModalOpen: boolean;
  revisionRecord: MeterRecord | null;
  revisionCustomer?: Customer;
  settings: SystemSettings;
  onCloseRevisionModal: () => void;
  onSaveRevision: MeterRevisionSaveHandler;
  onResetRecord: MeterResetRecordHandler;
  onSubmitRevisionRequest?: SubmitRevisionRequestHandler;
  userRole: UserRole;
  webAppUrl?: string;
  authToken?: string;
  currentUserName: string;
  isLogModalOpen: boolean;
  onCloseLogModal: () => void;
  meterRecords: MeterRecord[];
  transactions: PaymentTransaction[];
  activePhotoModal: string | null;
  photoModalRef: React.Ref<HTMLDivElement>;
  modalPhoto: ResolvedMeterPhoto;
  onClosePhotoModal: () => void;
}

export const InputMeterModals: React.FC<InputMeterModalsProps> = ({
  isRevisionModalOpen,
  revisionRecord,
  revisionCustomer,
  settings,
  onCloseRevisionModal,
  onSaveRevision,
  onResetRecord,
  onSubmitRevisionRequest,
  userRole,
  webAppUrl,
  authToken,
  currentUserName,
  isLogModalOpen,
  onCloseLogModal,
  meterRecords,
  transactions,
  activePhotoModal,
  photoModalRef,
  modalPhoto,
  onClosePhotoModal
}) => (
  <>
    <MeterRevisionModal
      isOpen={isRevisionModalOpen}
      onClose={onCloseRevisionModal}
      record={revisionRecord}
      customer={revisionCustomer}
      settings={settings}
      onSaveRevision={onSaveRevision}
      onResetRecord={onResetRecord}
      onSubmitRevisionRequest={onSubmitRevisionRequest}
      userRole={userRole}
      webAppUrl={webAppUrl}
      authToken={authToken}
      currentUserName={currentUserName}
    />

    <RevisionLogModal
      isOpen={isLogModalOpen}
      onClose={onCloseLogModal}
      meterRecords={meterRecords}
      transactions={transactions}
    />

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
            onClick={onClosePhotoModal}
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
  </>
);
