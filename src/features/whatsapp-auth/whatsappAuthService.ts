import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getReverseOtpErrorMessageAr,
  isValidChallengeId,
  isValidPhoneE164,
  normalizePhoneToE164,
  sanitizeReturnedWaUrl,
} from './phoneUtils';
import {
  REVERSE_OTP_LIMITS,
  WHATSAPP_CHALLENGES_COLLECTION,
  type ChallengeStatusResponse,
  type CreateChallengeResponse,
  type ReverseOtpApiErrorPayload,
  type ReverseOtpErrorCode,
  type ReverseOtpStatusSnapshot,
  type WhatsAppChallengeStatus,
  type WhatsAppVerificationChallenge,
} from './types';

export const DEFAULT_REVERSE_OTP_API_BASE = '/api/auth/whatsapp/reverse-otp';

export class ReverseOtpError extends Error {
  readonly code: ReverseOtpErrorCode;
  readonly status?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ReverseOtpErrorCode,
    message?: string,
    options?: { status?: number; retryAfterSeconds?: number }
  ) {
    super(message || getReverseOtpErrorMessageAr(code));
    this.name = 'ReverseOtpError';
    this.code = code;
    this.status = options?.status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

function mapHttpError(status: number, payload: ReverseOtpApiErrorPayload | null): ReverseOtpError {
  const serverMsg = typeof payload?.error === 'string' ? payload.error.trim() : undefined;
  const serverCode = typeof payload?.code === 'string' ? payload.code.toUpperCase() : '';
  const retryAfterSeconds =
    typeof payload?.retryAfterSeconds === 'number' && Number.isFinite(payload.retryAfterSeconds)
      ? Math.max(1, Math.ceil(payload.retryAfterSeconds))
      : undefined;

  if (status === 401) {
    return new ReverseOtpError('UNAUTHENTICATED', serverMsg, { status });
  }
  if (status === 403) {
    return new ReverseOtpError('PERMISSION_DENIED', serverMsg, { status });
  }
  if (status === 404) {
    if (serverCode === 'WHATSAPP_NOT_CONFIGURED' || !payload) {
      return new ReverseOtpError('BACKEND_NOT_CONFIGURED', serverMsg, { status });
    }
    return new ReverseOtpError('CHALLENGE_NOT_FOUND', serverMsg, { status });
  }
  if (status === 410 || serverCode === 'EXPIRED') {
    return new ReverseOtpError('EXPIRED', serverMsg, { status });
  }
  if (status === 429 || serverCode === 'RATE_LIMITED') {
    return new ReverseOtpError('RATE_LIMITED', serverMsg, { status, retryAfterSeconds });
  }
  if (status === 501 || status === 503 || serverCode === 'WHATSAPP_NOT_CONFIGURED') {
    return new ReverseOtpError('BACKEND_NOT_CONFIGURED', serverMsg, { status });
  }
  if (status === 400 && serverCode.includes('PHONE')) {
    return new ReverseOtpError('INVALID_PHONE', serverMsg, { status });
  }
  return new ReverseOtpError('UNKNOWN', serverMsg, { status });
}

async function getBearerAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new ReverseOtpError('UNAUTHENTICATED');
  }
  try {
    return await user.getIdToken();
  } catch {
    throw new ReverseOtpError('UNAUTHENTICATED');
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ReverseOtpError('TIMEOUT');
    }
    if (externalSignal?.aborted) {
      throw err;
    }
    throw new ReverseOtpError('NETWORK_ERROR');
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function normalizeBaseUrl(apiBaseUrl?: string): string {
  const raw = (apiBaseUrl || DEFAULT_REVERSE_OTP_API_BASE).trim().replace(/\/+$/, '');
  return raw || DEFAULT_REVERSE_OTP_API_BASE;
}

function parseTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : ms;
  }
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'toMillis' in raw &&
    typeof (raw as { toMillis?: unknown }).toMillis === 'function'
  ) {
    const ms = (raw as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Requests the backend to generate a short-lived Reverse-OTP WhatsApp challenge.
 * Security guarantee: code generation, hashing, TTL, and webhook verification happen
 * strictly on the backend. The client never generates or self-verifies OTP codes.
 */
export async function createReverseOtpChallenge(params: {
  phoneInput: string;
  apiBaseUrl?: string;
  signal?: AbortSignal;
}): Promise<WhatsAppVerificationChallenge> {
  const phone = normalizePhoneToE164(params.phoneInput);
  if (!isValidPhoneE164(phone)) {
    throw new ReverseOtpError('INVALID_PHONE');
  }

  const token = await getBearerAuthToken();
  const baseUrl = normalizeBaseUrl(params.apiBaseUrl);

  const response = await fetchWithTimeout(
    `${baseUrl}/challenge`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ phone }),
    },
    REVERSE_OTP_LIMITS.POLL_REQUEST_TIMEOUT_MS,
    params.signal
  );

  let data: CreateChallengeResponse | ReverseOtpApiErrorPayload | null = null;
  try {
    data = (await response.json()) as CreateChallengeResponse | ReverseOtpApiErrorPayload;
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.ok !== true) {
    const errPayload = data && data.ok !== true ? data : null;
    throw mapHttpError(response.status, errPayload);
  }

  if (!isValidChallengeId(data.challengeId)) {
    throw new ReverseOtpError('UNKNOWN', 'استجابة الخادم لمعرّف التحقق غير صالحة.');
  }

  const waUrl = sanitizeReturnedWaUrl(data.waUrl, data.waBotPhone, data.code);
  if (!waUrl) {
    throw new ReverseOtpError('BACKEND_NOT_CONFIGURED', 'رابط واتساب العائد من الخادم غير صالح.');
  }

  const createdAtMs = parseTimestampMs(data.createdAt) ?? Date.now();
  const expiresAtMs =
    parseTimestampMs(data.expiresAt) ??
    createdAtMs + Math.max(30, data.expiresInSeconds || REVERSE_OTP_LIMITS.TTL_SECONDS) * 1000;

  return {
    id: data.challengeId,
    ownerUid: auth.currentUser?.uid || '',
    phone: data.phone,
    code: data.code,
    status: data.status === 'pending' ? 'pending' : 'expired',
    createdAtMs,
    expiresAtMs,
    verifiedAtMs: null,
    waUrl,
    waBotPhone: data.waBotPhone,
    attemptCount: 0,
  };
}

/**
 * Fetches current verification status from the authoritative backend endpoint.
 */
export async function fetchChallengeStatus(params: {
  challengeId: string;
  apiBaseUrl?: string;
  signal?: AbortSignal;
}): Promise<ReverseOtpStatusSnapshot> {
  if (!isValidChallengeId(params.challengeId)) {
    throw new ReverseOtpError('CHALLENGE_NOT_FOUND');
  }

  const token = await getBearerAuthToken();
  const baseUrl = normalizeBaseUrl(params.apiBaseUrl);

  const response = await fetchWithTimeout(
    `${baseUrl}/challenge/${encodeURIComponent(params.challengeId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    },
    REVERSE_OTP_LIMITS.POLL_REQUEST_TIMEOUT_MS,
    params.signal
  );

  let data: ChallengeStatusResponse | ReverseOtpApiErrorPayload | null = null;
  try {
    data = (await response.json()) as ChallengeStatusResponse | ReverseOtpApiErrorPayload;
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.ok !== true) {
    const errPayload = data && data.ok !== true ? data : null;
    throw mapHttpError(response.status, errPayload);
  }

  const status: WhatsAppChallengeStatus =
    data.status === 'verified' || data.status === 'expired' || data.status === 'pending'
      ? data.status
      : 'pending';

  return {
    status,
    verifiedAtMs: parseTimestampMs(data.verifiedAt),
    expiresAtMs: parseTimestampMs(data.expiresAt) ?? Date.now() + REVERSE_OTP_LIMITS.TTL_MS,
    attemptCount: typeof data.attemptCount === 'number' ? data.attemptCount : 0,
    source: 'http_poll',
  };
}

/**
 * Read-only Firestore listener on `whatsapp_verification_challenges/{challengeId}`.
 * NEVER writes to Firestore from the client. Requires the isolated Firestore rules
 * (`src/features/whatsapp-auth/firestore.whatsapp-auth.rules`) to be deployed.
 */
export function subscribeToChallengeReadOnly(
  challengeId: string,
  callbacks: {
    onSnapshotStatus: (snapshot: ReverseOtpStatusSnapshot) => void;
    onError: (err: unknown) => void;
  }
): () => void {
  if (!isValidChallengeId(challengeId) || !auth.currentUser) {
    return () => {};
  }

  const path = `${WHATSAPP_CHALLENGES_COLLECTION}/${challengeId}`;
  const docRef = doc(db, WHATSAPP_CHALLENGES_COLLECTION, challengeId);

  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as Record<string, unknown>;
      const rawStatus = data.status;
      const status: WhatsAppChallengeStatus =
        rawStatus === 'verified' || rawStatus === 'expired' || rawStatus === 'pending'
          ? rawStatus
          : 'pending';

      callbacks.onSnapshotStatus({
        status,
        verifiedAtMs: parseTimestampMs(data.verifiedAt),
        expiresAtMs: parseTimestampMs(data.expiresAt) ?? Date.now() + REVERSE_OTP_LIMITS.TTL_MS,
        attemptCount: typeof data.attemptCount === 'number' ? data.attemptCount : 0,
        source: 'firestore',
      });
    },
    (err) => {
      // Log rich Firestore error context without crashing caller (polling fallback stays active)
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrappedErr) {
        callbacks.onError(wrappedErr);
      }
    }
  );
}

export interface WatchVerificationOptions {
  challengeId: string;
  expiresAtMs: number;
  apiBaseUrl?: string;
  /** Enable read-only Firestore onSnapshot listener alongside HTTP polling */
  enableFirestoreListener?: boolean;
  onStatus: (snapshot: ReverseOtpStatusSnapshot) => void;
  onNetworkIssue?: (err: ReverseOtpError, consecutiveErrors: number) => void;
  onNetworkRecovered?: () => void;
  onExpired?: () => void;
}

/**
 * Coordinates automatic verification detection via optional read-only Firestore listener
 * + exponential-backoff HTTP polling + immediate re-check on tab visibility return
 * (when the user switches back from WhatsApp).
 * Returns a cleanup/stop function and an immediate `checkNow()` trigger.
 */
export function watchReverseOtpVerification(options: WatchVerificationOptions): {
  stop: () => void;
  checkNow: () => void;
} {
  let stopped = false;
  let consecutiveErrors = 0;
  let pollTimer: number | null = null;
  let expireTimer: number | null = null;
  let inFlightAbort: AbortController | null = null;
  let inFlight = false;
  let unsubscribeFirestore: (() => void) | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (expireTimer !== null) {
      window.clearTimeout(expireTimer);
      expireTimer = null;
    }
    if (inFlightAbort) {
      inFlightAbort.abort();
      inFlightAbort = null;
    }
    if (unsubscribeFirestore) {
      unsubscribeFirestore();
      unsubscribeFirestore = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleVisibilityOrOnline);
    }
  };

  const scheduleNextPoll = () => {
    if (stopped) return;
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
    }
    const remaining = options.expiresAtMs - Date.now();
    if (remaining <= 0) {
      stop();
      options.onExpired?.();
      return;
    }
    const backoffFactor = Math.min(consecutiveErrors, 4);
    const delay = Math.min(
      REVERSE_OTP_LIMITS.POLL_INITIAL_MS * Math.pow(1.5, backoffFactor),
      REVERSE_OTP_LIMITS.POLL_MAX_BACKOFF_MS,
      remaining
    );
    pollTimer = window.setTimeout(() => {
      void runPollCheck();
    }, delay);
  };

  const handleTerminalOrStatus = (snap: ReverseOtpStatusSnapshot) => {
    if (stopped) return;
    if (consecutiveErrors > 0) {
      consecutiveErrors = 0;
      options.onNetworkRecovered?.();
    }
    options.onStatus(snap);
    if (snap.status === 'verified' || snap.status === 'expired') {
      stop();
    }
  };

  const runPollCheck = async () => {
    if (stopped || inFlight) return;
    if (Date.now() >= options.expiresAtMs) {
      stop();
      options.onExpired?.();
      return;
    }

    inFlight = true;
    inFlightAbort = new AbortController();
    try {
      const snap = await fetchChallengeStatus({
        challengeId: options.challengeId,
        apiBaseUrl: options.apiBaseUrl,
        signal: inFlightAbort.signal,
      });
      handleTerminalOrStatus(snap);
    } catch (err) {
      if (stopped) return;
      if (err instanceof ReverseOtpError) {
        if (err.code === 'EXPIRED') {
          stop();
          options.onExpired?.();
          return;
        }
        if (err.code === 'PERMISSION_DENIED' || err.code === 'UNAUTHENTICATED' || err.code === 'CHALLENGE_NOT_FOUND') {
          stop();
          options.onNetworkIssue?.(err, consecutiveErrors + 1);
          return;
        }
        consecutiveErrors += 1;
        options.onNetworkIssue?.(err, consecutiveErrors);
      } else {
        consecutiveErrors += 1;
        options.onNetworkIssue?.(new ReverseOtpError('NETWORK_ERROR'), consecutiveErrors);
      }
    } finally {
      inFlight = false;
      inFlightAbort = null;
      if (!stopped) {
        scheduleNextPoll();
      }
    }
  };

  const handleVisibilityOrOnline = () => {
    if (stopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    void runPollCheck();
  };

  // Optional real-time read-only Firestore listener
  if (options.enableFirestoreListener) {
    unsubscribeFirestore = subscribeToChallengeReadOnly(options.challengeId, {
      onSnapshotStatus: handleTerminalOrStatus,
      onError: () => {
        // Keep HTTP polling active silently if Firestore rules/network fail
      },
    });
  }

  // Exact expiration timer
  const initialRemaining = Math.max(0, options.expiresAtMs - Date.now());
  expireTimer = window.setTimeout(() => {
    if (!stopped) {
      stop();
      options.onExpired?.();
    }
  }, initialRemaining + 500);

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleVisibilityOrOnline);
  }

  scheduleNextPoll();

  return {
    stop,
    checkNow: () => {
      if (stopped) return;
      consecutiveErrors = 0;
      void runPollCheck();
    },
  };
}
