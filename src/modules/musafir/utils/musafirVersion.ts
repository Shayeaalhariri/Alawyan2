export const MUSAFIR_UI_VERSION = '2027.01-phase4';
export const MUSAFIR_UI_VERSION_LABEL = 'المرحلة 4 · التحصين والاختبارات والمراقبة';
const MUSAFIR_UI_VERSION_STORAGE_KEY = 'alawayn_musafir_ui_version_v1';

export interface MusafirUiUpdateCheck {
  hasUpdate: boolean;
  currentVersion: string;
  reason?: 'version_bump' | 'waiting_sw' | 'stale_asset';
  waitingRegistration?: ServiceWorkerRegistration | null;
}

function readStoredUiVersion(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(MUSAFIR_UI_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function acknowledgeMusafirUiVersion(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MUSAFIR_UI_VERSION_STORAGE_KEY, MUSAFIR_UI_VERSION);
  } catch {
    // Ignore storage quota errors
  }
}

function extractLoadedEntryScriptPaths(): string[] {
  if (typeof document === 'undefined') return [];
  const scripts = Array.from(document.querySelectorAll('script[type="module"][src]'));
  return scripts
    .map((el) => el.getAttribute('src') || '')
    .filter(Boolean);
}

/**
 * Checks whether a newer Musafir UI build or waiting Service Worker is available
 * so users are alerted rather than silently stuck on an older browser cache.
 */
export async function detectMusafirUiVersionUpdate(options?: {
  isOnline?: boolean;
}): Promise<MusafirUiUpdateCheck> {
  if (typeof window === 'undefined') {
    return { hasUpdate: false, currentVersion: MUSAFIR_UI_VERSION };
  }

  const prevStored = readStoredUiVersion();
  if (!prevStored) {
    acknowledgeMusafirUiVersion();
  } else if (prevStored !== MUSAFIR_UI_VERSION) {
    return {
      hasUpdate: true,
      currentVersion: MUSAFIR_UI_VERSION,
      reason: 'version_bump',
    };
  }

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.waiting) {
        return {
          hasUpdate: true,
          currentVersion: MUSAFIR_UI_VERSION,
          reason: 'waiting_sw',
          waitingRegistration: reg,
        };
      }
      if (options?.isOnline !== false && reg && typeof reg.update === 'function') {
        await reg.update().catch(() => undefined);
        if (reg.waiting) {
          return {
            hasUpdate: true,
            currentVersion: MUSAFIR_UI_VERSION,
            reason: 'waiting_sw',
            waitingRegistration: reg,
          };
        }
      }
    } catch {
      // Service worker unavailable; proceed safely
    }
  }

  if (options?.isOnline !== false && navigator.onLine && typeof fetch === 'function') {
    const loadedScripts = extractLoadedEntryScriptPaths();
    if (loadedScripts.length > 0 && loadedScripts.some((s) => s.includes('/assets/'))) {
      try {
        const res = await fetch('/index.html', { cache: 'no-store' });
        if (res.ok) {
          const html = await res.text();
          const hasAllCurrentAssets = loadedScripts.every((src) => html.includes(src));
          if (!hasAllCurrentAssets && html.includes('/assets/')) {
            return {
              hasUpdate: true,
              currentVersion: MUSAFIR_UI_VERSION,
              reason: 'stale_asset',
            };
          }
        }
      } catch {
        // Offline / transient fetch failure — ignore quietly
      }
    }
  }

  return { hasUpdate: false, currentVersion: MUSAFIR_UI_VERSION };
}

export async function applyMusafirUiUpdate(
  waitingReg?: ServiceWorkerRegistration | null,
): Promise<void> {
  acknowledgeMusafirUiVersion();
  if (typeof window === 'undefined') return;
  try {
    if (waitingReg?.waiting) {
      waitingReg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.toLowerCase().includes('alawayn') || k.toLowerCase().includes('workbox'))
          .map((k) => window.caches.delete(k).catch(() => false)),
      );
    }
  } catch {
    // Best-effort cache cleanup
  }
  window.location.reload();
}
