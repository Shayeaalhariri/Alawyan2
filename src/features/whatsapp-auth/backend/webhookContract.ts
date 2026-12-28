/**
 * Portable Web-Standard Backend Webhook & Function Contract for Reverse-OTP WhatsApp Verification.
 *
 * Runtime compatibility: Cloudflare Workers, Node.js 20+, Deno, and Firebase Cloud Functions.
 * Security guarantees:
 * - Zero hardcoded secrets (all secrets injected via server-side environment bindings).
 * - Meta webhook HMAC-SHA256 signature verification (`X-Hub-Signature-256`) using constant-time comparison.
 * - Server-only challenge creation, HMAC code digest storage, and sender-phone + code matching.
 * - Anti-replay protection: rejects expired or already-verified challenges and enforces attempt caps.
 * - Never trusts client-submitted verification status.
 */

import { buildWhatsAppReverseOtpUrl, normalizePhoneToE164 } from '../phoneUtils';
import {
  REVERSE_OTP_LIMITS,
  type WhatsAppChallengeStatus,
} from '../types';

const SAFE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EXTRACT_CODE_REGEX = /\bALW-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}\b/;

const encoder = new TextEncoder();

export interface ReverseOtpServerEnv {
  WHATSAPP_APP_SECRET: string;
  WHATSAPP_VERIFY_TOKEN: string;
  WHATSAPP_BOT_PHONE_E164: string;
  REVERSE_OTP_HMAC_SECRET: string;
}

/**
 * Server-side stored record in `whatsapp_verification_challenges/{challengeId}`.
 * Note: The plaintext code is returned once on creation (so the user can send it via wa.me)
 * and is never used for comparison; the webhook compares against `codeDigestHex`.
 */
export interface StoredServerChallenge {
  id: string;
  ownerUid: string;
  phone: string;
  codeDigestHex: string;
  status: WhatsAppChallengeStatus;
  createdAtMs: number;
  expiresAtMs: number;
  verifiedAtMs: number | null;
  attemptCount: number;
}

/**
 * Storage adapter implemented by your backend (Firestore Admin SDK, REST service account, etc.).
 */
export interface ChallengeRepository {
  findLatestPendingByPhone(phoneE164: string): Promise<StoredServerChallenge | null>;
  saveNewChallenge(challenge: StoredServerChallenge): Promise<void>;
  incrementAttemptOrExpire(
    challengeId: string,
    nextAttemptCount: number,
    markExpired: boolean
  ): Promise<void>;
  markVerifiedAtomic(challengeId: string, verifiedAtMs: number): Promise<boolean>;
}

export interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        messages?: Array<{
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
        }>;
      };
    }>;
  }>;
}

export interface ParsedInboundMessage {
  messageId: string;
  senderPhoneE164: string;
  textBody: string;
  extractedCode: string | null;
}

export interface WebhookProcessResult {
  messageId: string;
  senderPhoneE164: string;
  outcome:
    | 'verified'
    | 'no_code_found'
    | 'no_pending_challenge'
    | 'already_verified'
    | 'expired'
    | 'code_mismatch'
    | 'max_attempts_exceeded';
  challengeId?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Constant-time string comparison to avoid timing side-channels.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ba = i < bytesA.length ? bytesA[i] : 0;
    const bb = i < bytesB.length ? bytesB[i] : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return bytesToHex(new Uint8Array(signature));
}

/**
 * Generates an unbiased random Reverse-OTP code like `ALW-7K9M3P`.
 */
export function generateReverseOtpCode(): string {
  const targetLen = REVERSE_OTP_LIMITS.CODE_RANDOM_LEN;
  const alphabetLen = SAFE_ALPHABET.length; // 32 (divides 256 evenly: zero modulo bias!)
  const randomBytes = new Uint8Array(targetLen);
  crypto.getRandomValues(randomBytes);

  let suffix = '';
  for (let i = 0; i < targetLen; i += 1) {
    suffix += SAFE_ALPHABET[randomBytes[i] % alphabetLen];
  }
  return `${REVERSE_OTP_LIMITS.CODE_PREFIX}${suffix}`;
}

export function generateChallengeId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `wa_${bytesToHex(bytes)}`;
}

/**
 * Computes HMAC-SHA256 digest binding `(phoneE164, code)` so codes cannot be swapped across numbers.
 */
export async function computeChallengeDigestHex(
  hmacSecret: string,
  phoneE164: string,
  code: string
): Promise<string> {
  return hmacSha256Hex(hmacSecret, `${phoneE164}:${code.trim().toUpperCase()}`);
}

/**
 * Verifies Meta WhatsApp Cloud API `X-Hub-Signature-256` header against the exact raw request body.
 */
export async function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string
): Promise<boolean> {
  if (!rawBody || !signatureHeader || !appSecret.trim()) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = await hmacSha256Hex(appSecret, rawBody);
  const expectedHeader = `sha256=${expectedHex}`;
  return timingSafeEqualStrings(signatureHeader.trim().toLowerCase(), expectedHeader.toLowerCase());
}

/**
 * Handles Meta WhatsApp Webhook GET subscription verification handshake.
 */
export function handleMetaWebhookGetVerification(url: URL, verifyToken: string): Response {
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');

  if (
    mode === 'subscribe' &&
    token &&
    verifyToken.trim() &&
    challenge &&
    timingSafeEqualStrings(token, verifyToken)
  ) {
    return new Response(challenge, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response('Forbidden', { status: 403 });
}

export function extractReverseOtpCodeFromMessage(text: string): string | null {
  if (!text) return null;
  const upper = text.toUpperCase();
  const match = upper.match(EXTRACT_CODE_REGEX);
  return match ? match[0] : null;
}

/**
 * Extracts validated inbound text messages from a Meta WhatsApp webhook payload.
 */
export function parseInboundWhatsAppMessages(payload: unknown): ParsedInboundMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = payload as MetaWebhookPayload;
  if (!Array.isArray(data.entry)) return [];

  const parsed: ParsedInboundMessage[] = [];
  for (const entry of data.entry) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes) {
      const messages = change?.value?.messages;
      if (!Array.isArray(messages)) continue;
      for (const msg of messages) {
        if (!msg || msg.type !== 'text') continue;
        const body = typeof msg.text?.body === 'string' ? msg.text.body.trim() : '';
        const rawFrom = typeof msg.from === 'string' ? msg.from.trim() : '';
        const senderPhoneE164 = normalizePhoneToE164(
          rawFrom.startsWith('+') ? rawFrom : `+${rawFrom}`
        );
        if (!REVERSE_OTP_LIMITS.PHONE_E164_REGEX.test(senderPhoneE164)) continue;

        parsed.push({
          messageId: typeof msg.id === 'string' ? msg.id : '',
          senderPhoneE164,
          textBody: body.slice(0, 500),
          extractedCode: extractReverseOtpCodeFromMessage(body),
        });
      }
    }
  }
  return parsed;
}

/**
 * Server-side creation contract for `POST /api/auth/whatsapp/reverse-otp/challenge`.
 * Caller MUST verify Firebase Auth ID token first and pass the verified `ownerUid`.
 */
export async function createChallengeOnServer(params: {
  ownerUid: string;
  phoneInput: string;
  env: ReverseOtpServerEnv;
  repo: ChallengeRepository;
  nowMs?: number;
}): Promise<{
  challengeId: string;
  phone: string;
  code: string;
  status: 'pending';
  createdAt: string;
  expiresAt: string;
  expiresInSeconds: number;
  waBotPhone: string;
  waUrl: string;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const phone = normalizePhoneToE164(params.phoneInput);
  if (!REVERSE_OTP_LIMITS.PHONE_E164_REGEX.test(phone)) {
    throw new Error('INVALID_PHONE');
  }
  const botPhone = normalizePhoneToE164(params.env.WHATSAPP_BOT_PHONE_E164);
  if (!REVERSE_OTP_LIMITS.PHONE_E164_REGEX.test(botPhone)) {
    throw new Error('WHATSAPP_NOT_CONFIGURED');
  }

  const code = generateReverseOtpCode();
  const waUrl = buildWhatsAppReverseOtpUrl(botPhone, code);
  if (!waUrl) {
    throw new Error('WHATSAPP_NOT_CONFIGURED');
  }

  const challengeId = generateChallengeId();
  const expiresAtMs = nowMs + REVERSE_OTP_LIMITS.TTL_MS;
  const codeDigestHex = await computeChallengeDigestHex(
    params.env.REVERSE_OTP_HMAC_SECRET,
    phone,
    code
  );

  await params.repo.saveNewChallenge({
    id: challengeId,
    ownerUid: params.ownerUid,
    phone,
    codeDigestHex,
    status: 'pending',
    createdAtMs: nowMs,
    expiresAtMs,
    verifiedAtMs: null,
    attemptCount: 0,
  });

  return {
    challengeId,
    phone,
    code,
    status: 'pending',
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresInSeconds: REVERSE_OTP_LIMITS.TTL_SECONDS,
    waBotPhone: botPhone,
    waUrl,
  };
}

/**
 * Processes verified Meta webhook events and transitions matching pending challenges to `verified`.
 * Enforces sender phone binding, HMAC digest match, TTL expiry, and anti-replay checks.
 */
export async function processReverseOtpWebhookEvent(params: {
  payload: unknown;
  env: ReverseOtpServerEnv;
  repo: ChallengeRepository;
  nowMs?: number;
}): Promise<WebhookProcessResult[]> {
  const nowMs = params.nowMs ?? Date.now();
  const messages = parseInboundWhatsAppMessages(params.payload);
  const results: WebhookProcessResult[] = [];

  for (const msg of messages) {
    if (!msg.extractedCode) {
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: 'no_code_found',
      });
      continue;
    }

    const challenge = await params.repo.findLatestPendingByPhone(msg.senderPhoneE164);
    if (!challenge) {
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: 'no_pending_challenge',
      });
      continue;
    }

    if (challenge.status === 'verified') {
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: 'already_verified',
        challengeId: challenge.id,
      });
      continue;
    }

    if (challenge.status === 'expired' || nowMs > challenge.expiresAtMs) {
      await params.repo.incrementAttemptOrExpire(challenge.id, challenge.attemptCount, true);
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: 'expired',
        challengeId: challenge.id,
      });
      continue;
    }

    if (challenge.attemptCount >= REVERSE_OTP_LIMITS.MAX_VERIFY_ATTEMPTS) {
      await params.repo.incrementAttemptOrExpire(challenge.id, challenge.attemptCount, true);
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: 'max_attempts_exceeded',
        challengeId: challenge.id,
      });
      continue;
    }

    const candidateDigest = await computeChallengeDigestHex(
      params.env.REVERSE_OTP_HMAC_SECRET,
      msg.senderPhoneE164,
      msg.extractedCode
    );

    if (!timingSafeEqualStrings(candidateDigest, challenge.codeDigestHex)) {
      const nextAttempts = challenge.attemptCount + 1;
      const shouldExpire = nextAttempts >= REVERSE_OTP_LIMITS.MAX_VERIFY_ATTEMPTS;
      await params.repo.incrementAttemptOrExpire(challenge.id, nextAttempts, shouldExpire);
      results.push({
        messageId: msg.messageId,
        senderPhoneE164: msg.senderPhoneE164,
        outcome: shouldExpire ? 'max_attempts_exceeded' : 'code_mismatch',
        challengeId: challenge.id,
      });
      continue;
    }

    const transitioned = await params.repo.markVerifiedAtomic(challenge.id, nowMs);
    results.push({
      messageId: msg.messageId,
      senderPhoneE164: msg.senderPhoneE164,
      outcome: transitioned ? 'verified' : 'already_verified',
      challengeId: challenge.id,
    });
  }

  return results;
}
