import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from './context/ThemeContext';
import './index.css';

if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
  void navigator.storage.persist().catch(() => {
    // Abaikan bila browser menolak atau tidak mendukung persistensi penyimpanan.
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  let isRefreshingForSwUpdate = false;
  let pendingRegistration: ServiceWorkerRegistration | null = null;

  const notifyUpdateAvailable = (registration: ServiceWorkerRegistration) => {
    if (!registration.waiting || !navigator.serviceWorker.controller) return;
    pendingRegistration = registration;
    window.dispatchEvent(new CustomEvent('ams-sw-update-available'));
  };

  window.addEventListener('ams-sw-apply-update', () => {
    const waiting = pendingRegistration?.waiting;
    if (waiting) {
      isRefreshingForSwUpdate = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isRefreshingForSwUpdate) {
      isRefreshingForSwUpdate = false;
      window.location.reload();
    }
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        if (registration.waiting) {
          notifyUpdateAvailable(registration);
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUpdateAvailable(registration);
            }
          });
        });
      })
      .catch((error: unknown) => {
        console.error('Unable to register the service worker.', error);
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>
);

