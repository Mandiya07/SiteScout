import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from './lib/AuthContext';

// Capture beforeinstallprompt globally before React components mount
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    (window as unknown as { __deferredPWAInstallPrompt?: Event }).__deferredPWAInstallPrompt = e;
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);

// Register Workbox PWA Service Worker for installability, offline caching, and automatic deploy updates
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        console.log('[PWA] New deployment version detected, activating update...');
        updateSW(true).catch(() => {});
      },
      onRegisteredSW(swUrl, registration) {
        console.log('[PWA] Workbox Service Worker registered:', swUrl);
        if (registration) {
          registration.update().catch(() => {});
          // Periodically check for new deployment updates every 60 seconds
          setInterval(() => {
            registration.update().catch(() => {});
          }, 60 * 1000);
        }
      },
      onOfflineReady() {
        console.log('[PWA] App shell and assets cached for offline use');
        window.dispatchEvent(new CustomEvent('sitescout:pwa-offline-ready'));
      },
      onRegisterError(err) {
        console.info('[PWA] Service Worker registration bypassed:', err?.message || err);
      },
    });
  } catch (e) {
    console.info('[PWA] Service Worker unavailable:', e);
  }
}
