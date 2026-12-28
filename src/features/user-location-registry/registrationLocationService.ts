import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { UserProfile } from '../../types';
import {
  PENDING_REG_LOCATION_PREFIX,
  REG_LOCATION_LIMITS,
  REGISTRATION_LOCATION_COLLECTION,
  type RegistrationLocationPayload,
  type RegistrationLocationPermissionStatus,
  type UserRegistrationLocationRecord,
} from './types';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_FLUSH_ATTEMPTS = 3;

interface StoredPendingEntry {
  payload: RegistrationLocationPayload;
  attempts: number;
}

const activeFlushes = new Set<string>();
let onlineListenerBound = false;

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isValidLat(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

function isValidLng(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

function sanitizeAccuracy(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.round(value * 10) / 10, REG_LOCATION_LIMITS.ACCURACY_MAX_METERS);
}

function detectOs(ua: string, platformRaw: string): string {
  const lower = `${ua} ${platformRaw}`.toLowerCase();
  if (lower.includes('android')) return 'Android';
  if (lower.includes('iphone') || lower.includes('ipad') || lower.includes('ipod')) return 'iOS';
  if (lower.includes('windows')) return 'Windows';
  if (lower.includes('mac os') || lower.includes('macintosh')) return 'macOS';
  if (lower.includes('cros')) return 'ChromeOS';
  if (lower.includes('linux')) return 'Linux';
  return platformRaw ? clampString(platformRaw, 32) : 'Unknown OS';
}

function detectBrowser(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/CriOS\//i.test(ua) || /Chrome\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  return 'Unknown Browser';
}

export function summarizeClientMetadata(): {
  platform: string;
  userAgentSummary: string;
  screenSize: string;
  timezone: string;
  onlineStatus: boolean;
} {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return {
      platform: 'unknown',
      userAgentSummary: 'unknown',
      screenSize: 'unknown',
      timezone: 'UTC',
      onlineStatus: false,
    };
  }

  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  const navWithUad = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const rawPlatform =
    (typeof navWithUad.userAgentData?.platform === 'string' && navWithUad.userAgentData.platform) ||
    (typeof navigator.platform === 'string' && navigator.platform) ||
    'unknown';

  const os = detectOs(ua, rawPlatform);
  const browser = detectBrowser(ua);
  const screenSize =
    window.screen && Number.isFinite(window.screen.width) && Number.isFinite(window.screen.height)
      ? `${Math.round(window.screen.width)}x${Math.round(window.screen.height)}`
      : 'unknown';

  let timezone = 'UTC';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === 'string' && tz.trim()) {
      timezone = tz.trim();
    }
  } catch {
    timezone = 'UTC';
  }

  return {
    platform: clampString(rawPlatform, REG_LOCATION_LIMITS.PLATFORM_MAX) || 'unknown',
    userAgentSummary: clampString(`${os} / ${browser}`, REG_LOCATION_LIMITS.UA_SUMMARY_MAX),
    screenSize: clampString(screenSize, REG_LOCATION_LIMITS.SCREEN_SIZE_MAX),
    timezone: clampString(timezone, REG_LOCATION_LIMITS.TIMEZONE_MAX),
    onlineStatus: Boolean(navigator.onLine),
  };
}

function captureBrowserPosition(): Promise<{
  permissionStatus: RegistrationLocationPermissionStatus;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
}> {
  return new Promise((resolve) => {
    if (
      typeof navigator === 'undefined' ||
      !('geolocation' in navigator) ||
      typeof navigator.geolocation?.getCurrentPosition !== 'function'
    ) {
      resolve({
        permissionStatus: 'unavailable',
        lat: null,
        lng: null,
        accuracyMeters: null,
      });
      return;
    }

    let settled = false;
    const finish = (result: {
      permissionStatus: RegistrationLocationPermissionStatus;
      lat: number | null;
      lng: number | null;
      accuracyMeters: number | null;
    }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    // Guard against browsers that stall past the geolocation timeout
    const safetyTimer = window.setTimeout(() => {
      finish({
        permissionStatus: 'timeout',
        lat: null,
        lng: null,
        accuracyMeters: null,
      });
    }, REG_LOCATION_LIMITS.GEOLOCATION_TIMEOUT_MS + 1500);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(safetyTimer);
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          if (isValidLat(lat) && isValidLng(lng)) {
            finish({
              permissionStatus: 'granted',
              lat: Number(lat.toFixed(7)),
              lng: Number(lng.toFixed(7)),
              accuracyMeters: sanitizeAccuracy(pos?.coords?.accuracy),
            });
          } else {
            finish({
              permissionStatus: 'unavailable',
              lat: null,
              lng: null,
              accuracyMeters: null,
            });
          }
        },
        (geoErr) => {
          window.clearTimeout(safetyTimer);
          if (geoErr?.code === 1) {
            finish({
              permissionStatus: 'denied',
              lat: null,
              lng: null,
              accuracyMeters: null,
            });
          } else if (geoErr?.code === 3) {
            finish({
              permissionStatus: 'timeout',
              lat: null,
              lng: null,
              accuracyMeters: null,
            });
          } else {
            finish({
              permissionStatus: 'unavailable',
              lat: null,
              lng: null,
              accuracyMeters: null,
            });
          }
        },
        {
          enableHighAccuracy: true,
          timeout: REG_LOCATION_LIMITS.GEOLOCATION_TIMEOUT_MS,
          maximumAge: 0,
        }
      );
    } catch {
      window.clearTimeout(safetyTimer);
      finish({
        permissionStatus: 'unavailable',
        lat: null,
        lng: null,
        accuracyMeters: null,
      });
    }
  });
}

function getStorageKey(uid: string): string {
  return `${PENDING_REG_LOCATION_PREFIX}${uid}`;
}

function savePending(entry: StoredPendingEntry): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getStorageKey(entry.payload.uid), JSON.stringify(entry));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function loadPending(uid: string): StoredPendingEntry | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPendingEntry;
    if (!parsed?.payload || parsed.payload.uid !== uid) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearPending(uid: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(getStorageKey(uid));
  } catch {
    // Ignore storage errors
  }
}

function ensureOnlineFlushListener(): void {
  if (onlineListenerBound || typeof window === 'undefined') return;
  onlineListenerBound = true;
  window.addEventListener('online', () => {
    const activeUid = auth.currentUser?.uid;
    if (activeUid && VALID_ID_REGEX.test(activeUid)) {
      void flushPendingRegistrationLocation(activeUid);
    }
  });
}

async function writePayloadOnce(payload: RegistrationLocationPayload): Promise<'saved' | 'terminal' | 'retry'> {
  if (!VALID_ID_REGEX.test(payload.uid)) return 'terminal';
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'retry';
  if (!auth.currentUser || auth.currentUser.uid !== payload.uid) return 'retry';

  const docRef = doc(db, REGISTRATION_LOCATION_COLLECTION, payload.uid);
  try {
    await setDoc(docRef, {
      uid: payload.uid,
      role: payload.role,
      lat: payload.lat,
      lng: payload.lng,
      accuracyMeters: payload.accuracyMeters,
      permissionStatus: payload.permissionStatus,
      source: 'registration',
      platform: clampString(payload.platform, REG_LOCATION_LIMITS.PLATFORM_MAX),
      userAgentSummary: clampString(payload.userAgentSummary, REG_LOCATION_LIMITS.UA_SUMMARY_MAX),
      screenSize: clampString(payload.screenSize, REG_LOCATION_LIMITS.SCREEN_SIZE_MAX),
      timezone: clampString(payload.timezone, REG_LOCATION_LIMITS.TIMEZONE_MAX),
      onlineStatus: Boolean(payload.onlineStatus),
      capturedAt: serverTimestamp(),
    });
    return 'saved';
  } catch (err) {
    const errObj = err as { code?: unknown; message?: unknown };
    const code = typeof errObj?.code === 'string' ? errObj.code.toLowerCase() : '';
    const msg = typeof errObj?.message === 'string' ? errObj.message.toLowerCase() : '';
    // Immutable create-once collection: duplicate create returns permission-denied or already-exists
    if (code.includes('already-exists') || msg.includes('already exists')) {
      return 'terminal';
    }
    if (code.includes('permission-denied') || msg.includes('insufficient permissions')) {
      return 'terminal';
    }
    return 'retry';
  }
}

export async function flushPendingRegistrationLocation(uid: string): Promise<void> {
  if (!VALID_ID_REGEX.test(uid) || activeFlushes.has(uid)) return;
  const entry = loadPending(uid);
  if (!entry) return;

  activeFlushes.add(uid);
  try {
    const outcome = await writePayloadOnce(entry.payload);
    if (outcome === 'saved' || outcome === 'terminal') {
      clearPending(uid);
    } else {
      const nextAttempts = (entry.attempts || 0) + 1;
      if (nextAttempts >= MAX_FLUSH_ATTEMPTS) {
        clearPending(uid);
      } else {
        savePending({ payload: entry.payload, attempts: nextAttempts });
      }
    }
  } finally {
    activeFlushes.delete(uid);
  }
}

/**
 * Non-blocking fire-and-forget registration location capture.
 * Never throws and never blocks account creation if permission is denied,
 * GPS is unavailable, or the device is offline.
 */
export async function captureAndSaveRegistrationLocation(profile: UserProfile): Promise<void> {
  ensureOnlineFlushListener();
  try {
    if (!profile?.uid || !VALID_ID_REGEX.test(profile.uid)) return;

    const metadata = summarizeClientMetadata();
    const position = await captureBrowserPosition();

    const payload: RegistrationLocationPayload = {
      uid: profile.uid,
      role: profile.role,
      lat: position.lat,
      lng: position.lng,
      accuracyMeters: position.accuracyMeters,
      permissionStatus: position.permissionStatus,
      source: 'registration',
      platform: metadata.platform,
      userAgentSummary: metadata.userAgentSummary,
      screenSize: metadata.screenSize,
      timezone: metadata.timezone,
      onlineStatus: metadata.onlineStatus,
    };

    savePending({ payload, attempts: 0 });
    await flushPendingRegistrationLocation(profile.uid);
  } catch {
    // Registration must never fail due to location capture
  }
}

/**
 * Super-Admin only fetch for a user's immutable registration location record.
 */
export async function fetchUserRegistrationLocation(
  uid: string
): Promise<UserRegistrationLocationRecord | null> {
  if (!uid || !VALID_ID_REGEX.test(uid)) {
    throw new Error('معرّف المستخدم غير صالح.');
  }

  const path = `${REGISTRATION_LOCATION_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(doc(db, REGISTRATION_LOCATION_COLLECTION, uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      uid: String(data.uid ?? uid),
      role: (data.role as UserProfile['role']) ?? 'passenger',
      lat: isValidLat(data.lat) ? data.lat : null,
      lng: isValidLng(data.lng) ? data.lng : null,
      accuracyMeters: sanitizeAccuracy(data.accuracyMeters),
      permissionStatus:
        data.permissionStatus === 'granted' ||
        data.permissionStatus === 'denied' ||
        data.permissionStatus === 'timeout' ||
        data.permissionStatus === 'unavailable'
          ? data.permissionStatus
          : 'unavailable',
      source: 'registration',
      platform: clampString(data.platform, REG_LOCATION_LIMITS.PLATFORM_MAX) || '—',
      userAgentSummary:
        clampString(data.userAgentSummary, REG_LOCATION_LIMITS.UA_SUMMARY_MAX) || '—',
      screenSize: clampString(data.screenSize, REG_LOCATION_LIMITS.SCREEN_SIZE_MAX) || '—',
      timezone: clampString(data.timezone, REG_LOCATION_LIMITS.TIMEZONE_MAX) || '—',
      onlineStatus: Boolean(data.onlineStatus),
      capturedAt: data.capturedAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}
