export type WhatsAppChallengeStatus = 'pending' | 'verified' | 'expired';

export const WHATSAPP_CHALLENGES_COLLECTION = 'whatsapp_verification_challenges';

export const REVERSE_OTP_LIMITS = {
  /** Short-lived challenge TTL: 5 minutes */
  TTL_MS: 5 * 60 * 1000,
  TTL_SECONDS: 300,
  /** Code format prefix + 6 safe alphanumeric chars (excludes ambiguous 0/O/1/I) */
  CODE_PREFIX: 'ALW-',
  CODE_RANDOM_LEN: 6,
  CODE_REGEX: /^ALW-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/,
  /** E.164 phone validation */
  PHONE_E164_REGEX: /^\+[0-9]{7,15}$/,
  /** Firestore document ID format */
  ID_REGEX: /^[a-zA-Z0-9_-]{1,128}$/,
  /** Polling intervals for slow/mobile networks */
  POLL_INITIAL_MS: 3000,
  POLL_MAX_BACKOFF_MS: 12000,
  POLL_REQUEST_TIMEOUT_MS: 10000,
  MAX_CONSECUTIVE_POLL_ERRORS: 6,
  MAX_VERIFY_ATTEMPTS: 5,
  CREATE_COOLDOWN_MS: 60 * 1000,
} as const;

export interface WhatsAppVerificationChallenge {
  id: string;
  ownerUid: string;
  phone: string;
  code: string;
  status: WhatsAppChallengeStatus;
  createdAtMs: number;
  expiresAtMs: number;
  verifiedAtMs: number | null;
  waUrl: string;
  waBotPhone: string;
  attemptCount: number;
}

export interface CreateChallengeRequest {
  phone: string;
}

export interface CreateChallengeResponse {
  ok: true;
  challengeId: string;
  phone: string;
  code: string;
  status: 'pending';
  createdAt: string;
  expiresAt: string;
  expiresInSeconds: number;
  waBotPhone: string;
  waUrl: string;
}

export interface ChallengeStatusResponse {
  ok: true;
  challengeId: string;
  phone: string;
  status: WhatsAppChallengeStatus;
  expiresAt: string;
  verifiedAt: string | null;
  attemptCount: number;
}

export type ReverseOtpErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_PHONE'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'BACKEND_NOT_CONFIGURED'
  | 'CHALLENGE_NOT_FOUND'
  | 'EXPIRED'
  | 'PERMISSION_DENIED'
  | 'UNKNOWN';

export interface ReverseOtpApiErrorPayload {
  ok?: false;
  code?: string;
  error?: string;
  retryAfterSeconds?: number;
}

export interface ReverseOtpStatusSnapshot {
  status: WhatsAppChallengeStatus;
  verifiedAtMs: number | null;
  expiresAtMs: number;
  attemptCount: number;
  source: 'firestore' | 'http_poll';
}
