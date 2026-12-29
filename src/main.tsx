import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { safeSession } from './lib/safeStorage';
import './index.css';

const SW_RELOAD_GUARD_KEY = 'alawayn_sw_reloaded_v1';
const PRELOAD_RELOAD_GUARD_KEY = 'alawayn_preload_reloaded_v1';

function isDebugModeEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (window.location.search.includes('debug=1')) return true;
    return window.localStorage.getItem('alawayn_debug') === '1';
  } catch {
    return false;
  }
}

function logSwDebug(message: string, detail?: unknown): void {
  if (!isDebugModeEnabled()) return;
  console.warn(`[SW] ${message}`, detail ?? '');
}

// Recover cleanly from stale hashed chunks after a new assets-only SPA deployment
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    if (safeSession.get(PRELOAD_RELOAD_GUARD_KEY) === '1') {
      logSwDebug('vite:preloadError skipped (already reloaded once this session)');
      return;
    }
    safeSession.set(PRELOAD_RELOAD_GUARD_KEY, '1');
    window.location.reload();
  });

  window.setTimeout(() => {
    safeSession.remove(PRELOAD_RELOAD_GUARD_KEY);
  }, 10_000);
}

// Mount React immediately so Service Worker or WebView restrictions can never block startup
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary label="app">
    <App />
  </ErrorBoundary>
);

// Defensively register & update Service Worker without losing local IndexedDB data
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      if (safeSession.get(SW_RELOAD_GUARD_KEY) === '1') {
        logSwDebug('controllerchange skipped (already reloaded once this session)');
        return;
      }
      if (!safeSession.set(SW_RELOAD_GUARD_KEY, '1')) {
        // Storage restricted (e.g. WhatsApp/Android WebView): do not auto-reload to avoid loops
        return;
      }
      refreshing = true;
      window.location.reload();
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        safeSession.remove(SW_RELOAD_GUARD_KEY);
        if (navigator.onLine) {
          registration.update().catch((err) => logSwDebug('initial update failed', err));
        }
        window.setInterval(() => {
          if (navigator.onLine) {
            registration.update().catch((err) => logSwDebug('periodic update failed', err));
          }
        }, 30 * 60 * 1000);
      },
      onNeedRefresh() {
        // Auto-update activates seamlessly via registerType: 'autoUpdate'
      },
      onRegisterError(err) {
        logSwDebug('registerSW error', err);
      },
    });
  } catch (err) {
    logSwDebug('Service Worker setup skipped', err);
  }
}
