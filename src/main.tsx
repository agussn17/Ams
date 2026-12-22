import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from './context/ThemeContext';
import { hasInflightActions } from './utils/offlineSync';
import './index.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    if (hadController) {
      let reloading = false;
      const reloadWhenIdle = (attempts = 0) => {
        if (reloading) return;
        if (hasInflightActions() && attempts < 20) {
          window.setTimeout(() => reloadWhenIdle(attempts + 1), 1500);
          return;
        }
        if (hasInflightActions()) return;
        reloading = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        reloadWhenIdle();
      });
    }
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.error('Unable to register the service worker.', error);
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>
);
