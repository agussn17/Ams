import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDriveLh3Url,
  getDriveThumbnailUrl,
  getDriveViewUrl,
  isDrivePhotoRef,
  isLegacyDrivePhotoRef,
  isSafeImageSrc
} from '../utils/formatters';
import { fetchPrivateMeterPhoto } from '../utils/photoLoader';
import { getOfflineMeterPhoto, isOfflinePhotoRef } from '../utils/offlinePhotoStore';

type ResolvePhase = 'idle' | 'direct0' | 'direct1' | 'private' | 'done' | 'failed';

export interface ResolvedMeterPhoto {
  src?: string;
  isLoading: boolean;
  error: string;
  driveViewUrl?: string;
  handleImageError: () => void;
}

/**
 * Resolves a meter photo reference into a displayable <img> src.
 * Supports:
 * - data:image/... and non-Drive HTTP(S) URLs
 * - Full Google Drive URLs (prefers thumbnail -> lh3 -> authenticated GAS getPhoto fallback)
 * - Legacy `drive:<fileId>` refs (prefers authenticated GAS getPhoto -> thumbnail -> lh3 fallback)
 */
export function useResolvedMeterPhoto(
  ref: string | null | undefined,
  webAppUrl?: string,
  authToken?: string,
  enabled = true
): ResolvedMeterPhoto {
  const cleanRef = enabled && ref ? ref.trim() : '';
  const isDrive = Boolean(cleanRef && isDrivePhotoRef(cleanRef));
  const isLegacy = Boolean(cleanRef && isLegacyDrivePhotoRef(cleanRef));
  const isOfflineIdb = Boolean(cleanRef && isOfflinePhotoRef(cleanRef));
  const driveViewUrl = isDrive ? getDriveViewUrl(cleanRef) : undefined;
  const directCandidates = isDrive
    ? ([getDriveThumbnailUrl(cleanRef, 1000), getDriveLh3Url(cleanRef)].filter(Boolean) as string[])
    : [];

  const [src, setSrc] = useState<string | undefined>(() => {
    if (!cleanRef || isOfflineIdb) return undefined;
    if (!isDrive) return isSafeImageSrc(cleanRef);
    if (!isLegacy) return directCandidates[0];
    return undefined;
  });
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(cleanRef && ((isDrive && isLegacy) || isOfflineIdb)));
  const [error, setError] = useState<string>('');
  const [retryToken, setRetryToken] = useState<number>(0);
  const phaseRef = useRef<ResolvePhase>('idle');
  const triedPrivateRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const fetchViaServer = useCallback(
    (targetRef: string, fallbackToDirect: boolean) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      phaseRef.current = 'private';
      triedPrivateRef.current = true;
      setIsLoading(true);
      setError('');
      setSrc(undefined);

      fetchPrivateMeterPhoto(targetRef, webAppUrl, authToken, controller.signal)
        .then((dataUrl) => {
          if (controller.signal.aborted) return;
          phaseRef.current = 'done';
          setSrc(dataUrl);
          setIsLoading(false);
        })
        .catch((err: any) => {
          if (err?.name === 'AbortError' || controller.signal.aborted) return;
          const fallbackThumb = getDriveThumbnailUrl(targetRef, 1000);
          if (fallbackToDirect && fallbackThumb) {
            phaseRef.current = 'direct0';
            setSrc(fallbackThumb);
            setIsLoading(false);
            return;
          }
          phaseRef.current = 'failed';
          setSrc(undefined);
          setError(err?.message || 'Gagal memuat foto meter.');
          setIsLoading(false);
        });
    },
    [webAppUrl, authToken]
  );

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    triedPrivateRef.current = false;

    if (!cleanRef) {
      phaseRef.current = 'idle';
      setSrc(undefined);
      setIsLoading(false);
      setError('');
      return;
    }

    if (isOfflineIdb) {
      let cancelled = false;
      phaseRef.current = 'idle';
      setSrc(undefined);
      setIsLoading(true);
      setError('');
      getOfflineMeterPhoto(cleanRef)
        .then((dataUrl) => {
          if (cancelled) return;
          if (dataUrl) {
            phaseRef.current = 'done';
            setSrc(isSafeImageSrc(dataUrl));
            setIsLoading(false);
            setError('');
          } else {
            phaseRef.current = 'failed';
            setSrc(undefined);
            setIsLoading(false);
            setError('Foto offline tidak ditemukan di penyimpanan lokal.');
          }
        })
        .catch(() => {
          if (cancelled) return;
          phaseRef.current = 'failed';
          setSrc(undefined);
          setIsLoading(false);
          setError('Gagal memuat foto offline dari penyimpanan lokal.');
        });
      return () => {
        cancelled = true;
      };
    }

    if (!isDrive) {
      phaseRef.current = 'done';
      setSrc(isSafeImageSrc(cleanRef));
      setIsLoading(false);
      setError('');
      return;
    }

    if (isLegacy) {
      fetchViaServer(cleanRef, true);
    } else {
      const thumb = getDriveThumbnailUrl(cleanRef, 1000);
      if (thumb) {
        phaseRef.current = 'direct0';
        setSrc(thumb);
        setIsLoading(false);
        setError('');
      } else {
        fetchViaServer(cleanRef, false);
      }
    }

    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [cleanRef, isDrive, isLegacy, isOfflineIdb, fetchViaServer, retryToken]);

  useEffect(() => {
    if (!cleanRef || !isDrive) return;

    const handleOnline = () => {
      if (phaseRef.current === 'failed') {
        setRetryToken((prev) => prev + 1);
      }
    };

    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [cleanRef, isDrive]);

  const handleImageError = useCallback(() => {
    if (!cleanRef || !isDrive) return;

    if (phaseRef.current === 'direct0') {
      const lh3 = getDriveLh3Url(cleanRef);
      if (lh3) {
        phaseRef.current = 'direct1';
        setSrc(lh3);
        return;
      }
    }

    if (!triedPrivateRef.current) {
      fetchViaServer(cleanRef, false);
      return;
    }

    phaseRef.current = 'failed';
    setSrc(undefined);
    setIsLoading(false);
    setError('Gagal memuat pratinjau foto. Gunakan tombol Buka di Google Drive.');
  }, [cleanRef, isDrive, fetchViaServer]);

  return { src, isLoading, error, driveViewUrl, handleImageError };
}
