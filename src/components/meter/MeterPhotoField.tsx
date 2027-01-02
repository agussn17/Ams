import React from 'react';
import {
  AlertTriangle,
  Camera,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  X
} from 'lucide-react';
import { isSafeMeterPhotoRef } from '../../utils/formatters';
import type { ResolvedMeterPhoto } from '../../hooks/useResolvedMeterPhoto';

interface MeterPhotoFieldProps {
  fotoMeter?: string;
  isReadOnlyRecorded: boolean;
  displayCompressedKb: number | null;
  isCompressingPhoto: boolean;
  photoErrorMsg: string;
  thumbPhoto: ResolvedMeterPhoto;
  cameraInputRef: React.Ref<HTMLInputElement>;
  galleryInputRef: React.Ref<HTMLInputElement>;
  onPhotoCapture: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onRemovePhoto: () => void;
  onOpenPhoto: (photoReference: string) => void;
}

export const MeterPhotoField: React.FC<MeterPhotoFieldProps> = ({
  fotoMeter,
  isReadOnlyRecorded,
  displayCompressedKb,
  isCompressingPhoto,
  photoErrorMsg,
  thumbPhoto,
  cameraInputRef,
  galleryInputRef,
  onPhotoCapture,
  onRemovePhoto,
  onOpenPhoto
}) => {
  return (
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
                          if (safe) onOpenPhoto(safe);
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
                            onClick={onRemovePhoto}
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
                        onChange={onPhotoCapture}
                        disabled={isCompressingPhoto}
                        className="hidden"
                        id="camera-input-meter"
                      />
                      <input
                        ref={galleryInputRef}
                        type="file"
                        accept="image/*"
                        onChange={onPhotoCapture}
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
    
  );
};
