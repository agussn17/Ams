/**
 * Meter photo capture, preview, compression and local photo-state handling.
 * Existing compression parameters, error messages and reset semantics are preserved.
 */
import { useRef, useState, type ChangeEvent } from 'react';
import type { MeterRecord } from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import { estimateBase64Bytes, compressMeterPhoto } from '../utils/photoLoader';
import { isSafeMeterPhotoRef } from '../utils/formatters';
import { useResolvedMeterPhoto } from './useResolvedMeterPhoto';
import { useModalDialog } from './useModalDialog';

export interface MeterPhotoStateOptions {
  activeMeterRecord?: MeterRecord;
  webAppUrl?: string;
  authToken?: string;
  onShowToast?: (message: string, type?: ToastType, title?: string) => void;
}

export function useMeterPhotoState({
  activeMeterRecord,
  webAppUrl,
  authToken,
  onShowToast
}: MeterPhotoStateOptions) {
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


  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const resetPhotoInputs = (inputEl?: HTMLInputElement | null) => {
    if (inputEl) inputEl.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handlePhotoCapture = async (e: ChangeEvent<HTMLInputElement>) => {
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



  const resetPhotoForRecord = (record?: MeterRecord) => {
    setFotoMeter(getMeterPhotoSrc(record));
    setPhotoRemoved(false);
    setPhotoErrorMsg('');
    setCompressedPhotoKb(null);
    resetPhotoInputs();
  };

  const clearPhotoForUnrecorded = () => {
    setFotoMeter(undefined);
    setPhotoRemoved(false);
    setPhotoErrorMsg('');
    setCompressedPhotoKb(null);
    resetPhotoInputs();
  };

  return {
    getMeterPhotoSrc,
    fotoMeter,
    setFotoMeter,
    photoRemoved,
    setPhotoRemoved,
    photoErrorMsg,
    setPhotoErrorMsg,
    compressedPhotoKb,
    setCompressedPhotoKb,
    isCompressingPhoto,
    setIsCompressingPhoto,
    activePhotoModal,
    setActivePhotoModal,
    photoModalRef,
    thumbPhoto,
    modalPhoto,
    cameraInputRef,
    galleryInputRef,
    resetPhotoInputs,
    handlePhotoCapture,
    handleRemovePhoto,
    displayCompressedKb,
    resetPhotoForRecord,
    clearPhotoForUnrecorded
  };
}
