/**
 * Standalone Cloudflare Worker for Reverse-OTP WhatsApp Verification.
 *
 * Isolates all privileged webhook verification and Firestore writes away from server.ts
 * (preserving strict zero-touch lockdown on server.ts and client auth flows).
 *
 * Routes:
 * - GET  /api/webhooks/whatsapp                        (Meta webhook verification handshake)
 * - POST /api/webhooks/whatsapp                        (Meta inbound message webhook, HMAC-SHA256 verified)
 * - POST /api/auth/whatsapp/reverse-otp/challenge      (Firebase Bearer auth required; creates short-lived challenge)
 * - GET  /api/auth/whatsapp/reverse-otp/challenge/:id  (Firebase Bearer auth required; owner/super-admin status check)
 * - GET  /api/auth/whatsapp/reverse-otp/health         (Non-sensitive readiness probe)
 */

import {
  type ChallengeRepository,
  createChallengeOnServer,
  handleMetaWebhookGetVerification,
  processReverseOtpWebhookEvent,
  type ReverseOtpServerEnv,
  type StoredServerChallenge,
  verifyMetaWebhookSignature,
} from '../../src/features/whatsapp-auth/backend/webhookContract';
import {
  REVERSE_OTP_LIMITS,
  WHATSAPP_CHALLENGES_COLLECTION,
  type WhatsAppChallengeStatus,
} from '../../src/features/whatsapp-auth/types';

export interface Env extends ReverseOtpServerEnv {
  FIREBASE_PROJECT_ID: string;
  FIRESTORE_DATABASE_ID: string;
  SUPER_ADMIN_EMAIL: string;
  ALLOWED_ORIGINS: string;
  /** Optional single JSON string secret OR individual client_email + private_key secrets */
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface JwkKey {
  kid: string;
  kty: string;
  n?: string;
  e?: string;
}

interface ServiceAccountCreds {
  clientEmail: string;
  privateKeyPem: string;
}

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

let jwksCache: { keys: JwkKey[]; expiresAtMs: number } | null = null;
let googleTokenCache: { accessToken: string; expiresAtMs: number } | null = null;
const lastCreateByPhone = new Map<string, number>();

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function parseAllowedOrigins(raw: string): Set<string> {
  return new Set(
    (raw || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin',
  };

  if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

function jsonResponse(
  data: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const bin = atob(padded);
  const buffer = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlJson<T>(input: string): T {
  return JSON.parse(textDecoder.decode(base64UrlToBytes(input))) as T;
}

function hasRequiredWebhookSecrets(env: Env): boolean {
  return Boolean(
    env.WHATSAPP_APP_SECRET?.trim() &&
      env.WHATSAPP_VERIFY_TOKEN?.trim() &&
      env.WHATSAPP_BOT_PHONE_E164?.trim() &&
      env.REVERSE_OTP_HMAC_SECRET?.trim() &&
      resolveServiceAccount(env)
  );
}

function resolveServiceAccount(env: Env): ServiceAccountCreds | null {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email?.trim() && parsed.private_key?.trim()) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKeyPem: parsed.private_key.replace(/\\n/g, '\n').trim(),
        };
      }
    } catch {
      return null;
    }
  }
  if (env.FIREBASE_CLIENT_EMAIL?.trim() && env.FIREBASE_PRIVATE_KEY?.trim()) {
    return {
      clientEmail: env.FIREBASE_CLIENT_EMAIL.trim(),
      privateKeyPem: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n').trim(),
    };
  }
  return null;
}

async function fetchGoogleJwks(): Promise<JwkKey[]> {
  if (jwksCache && Date.now() < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('JWKS_FETCH_FAILED');
  const body = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { keys, expiresAtMs: Date.now() + 3600 * 1000 };
  return keys;
}

async function verifyRs256JwtSignature(
  jwk: JwkKey,
  headerPart: string,
  payloadPart: string,
  sigPart: string
): Promise<boolean> {
  if (!jwk.n || !jwk.e) return false;
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(sigPart),
    textEncoder.encode(`${headerPart}.${payloadPart}`)
  );
}

async function verifyFirebaseIdToken(request: Request, env: Env): Promise<VerifiedUser | null> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) return null;

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
    const payload = decodeBase64UrlJson<{
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    }>(parts[1]);

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIss = `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`;
    if (
      payload.iss !== expectedIss ||
      payload.aud !== env.FIREBASE_PROJECT_ID ||
      typeof payload.sub !== 'string' ||
      !REVERSE_OTP_LIMITS.ID_REGEX.test(payload.sub) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec - 30 ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 120
    ) {
      return null;
    }

    let keys = await fetchGoogleJwks();
    let jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) {
      jwksCache = null;
      keys = await fetchGoogleJwks();
      jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    }
    if (!jwk) return null;

    const valid = await verifyRs256JwtSignature(jwk, parts[0], parts[1], parts[2]);
    if (!valid) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

async function getServiceAccountAccessToken(env: Env): Promise<string> {
  if (googleTokenCache && Date.now() < googleTokenCache.expiresAtMs) {
    return googleTokenCache.accessToken;
  }
  const creds = resolveServiceAccount(env);
  if (!creds) throw new Error('WHATSAPP_NOT_CONFIGURED');

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimB64 = bytesToBase64Url(
    textEncoder.encode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: FIRESTORE_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    )
  );
  const unsigned = `${headerB64}.${claimB64}`;

  const pemBody = creds.privateKeyPem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const pkcs8Bytes = base64UrlToBytes(pemBody.replace(/\+/g, '-').replace(/\//g, '_'));
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8Bytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signingKey, textEncoder.encode(unsigned));
  const assertion = `${unsigned}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error('GOOGLE_OAUTH_TOKEN_FAILED');
  }
  const tokenData = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) throw new Error('GOOGLE_OAUTH_TOKEN_FAILED');

  googleTokenCache = {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + Math.max(60, (tokenData.expires_in ?? 3600) - 120) * 1000,
  };
  return tokenData.access_token;
}

function firestoreDocsBaseUrl(env: Env): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    env.FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(env.FIRESTORE_DATABASE_ID)}/documents`;
}

interface FirestoreRestDoc {
  name?: string;
  updateTime?: string;
  fields?: Record<string, Record<string, unknown>>;
}

function decodeChallengeDoc(doc: FirestoreRestDoc): (StoredServerChallenge & { updateTime?: string }) | null {
  const f = doc.fields;
  if (!f) return null;
  const id = typeof f.id?.stringValue === 'string' ? f.id.stringValue : '';
  const ownerUid = typeof f.ownerUid?.stringValue === 'string' ? f.ownerUid.stringValue : '';
  const phone = typeof f.phone?.stringValue === 'string' ? f.phone.stringValue : '';
  const codeDigestHex =
    typeof f.codeDigestHex?.stringValue === 'string' ? f.codeDigestHex.stringValue : '';
  const rawStatus = f.status?.stringValue;
  const status: WhatsAppChallengeStatus =
    rawStatus === 'verified' || rawStatus === 'expired' ? rawStatus : 'pending';
  const createdAtStr = typeof f.createdAt?.timestampValue === 'string' ? f.createdAt.timestampValue : '';
  const expiresAtStr = typeof f.expiresAt?.timestampValue === 'string' ? f.expiresAt.timestampValue : '';
  const verifiedAtStr =
    typeof f.verifiedAt?.timestampValue === 'string' ? f.verifiedAt.timestampValue : '';
  const attemptCount = Number(f.attemptCount?.integerValue ?? 0);

  if (!id || !ownerUid || !phone || !codeDigestHex) return null;
  return {
    id,
    ownerUid,
    phone,
    codeDigestHex,
    status,
    createdAtMs: createdAtStr ? Date.parse(createdAtStr) : 0,
    expiresAtMs: expiresAtStr ? Date.parse(expiresAtStr) : 0,
    verifiedAtMs: verifiedAtStr ? Date.parse(verifiedAtStr) : null,
    attemptCount: Number.isFinite(attemptCount) ? attemptCount : 0,
    updateTime: doc.updateTime,
  };
}

function createFirestoreChallengeRepo(env: Env): ChallengeRepository & {
  getById: (challengeId: string) => Promise<StoredServerChallenge | null>;
} {
  const authFetch = async (url: string, init?: RequestInit) => {
    const token = await getServiceAccountAccessToken(env);
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  const getRawById = async (
    challengeId: string
  ): Promise<(StoredServerChallenge & { updateTime?: string }) | null> => {
    const url = `${firestoreDocsBaseUrl(env)}/${WHATSAPP_CHALLENGES_COLLECTION}/${encodeURIComponent(
      challengeId
    )}`;
    const res = await authFetch(url, { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`FIRESTORE_GET_FAILED:${res.status}`);
    const doc = (await res.json()) as FirestoreRestDoc;
    return decodeChallengeDoc(doc);
  };

  return {
    getById: async (challengeId) => {
      const found = await getRawById(challengeId);
      if (!found) return null;
      const { updateTime: _ut, ...rest } = found;
      return rest;
    },

    findLatestPendingByPhone: async (phoneE164) => {
      const url = `${firestoreDocsBaseUrl(env)}:runQuery`;
      const res = await authFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: WHATSAPP_CHALLENGES_COLLECTION }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  {
                    fieldFilter: {
                      field: { fieldPath: 'phone' },
                      op: 'EQUAL',
                      value: { stringValue: phoneE164 },
                    },
                  },
                  {
                    fieldFilter: {
                      field: { fieldPath: 'status' },
                      op: 'EQUAL',
                      value: { stringValue: 'pending' },
                    },
                  },
                ],
              },
            },
            limit: 10,
          },
        }),
      });
      if (!res.ok) throw new Error(`FIRESTORE_QUERY_FAILED:${res.status}`);
      const rows = (await res.json()) as Array<{ document?: FirestoreRestDoc }>;
      const docs = rows
        .map((r) => (r.document ? decodeChallengeDoc(r.document) : null))
        .filter((d): d is StoredServerChallenge & { updateTime?: string } => d !== null);
      if (docs.length === 0) return null;
      docs.sort((a, b) => b.createdAtMs - a.createdAtMs);
      const { updateTime: _ut, ...latest } = docs[0];
      return latest;
    },

    saveNewChallenge: async (challenge) => {
      const url = `${firestoreDocsBaseUrl(env)}/${WHATSAPP_CHALLENGES_COLLECTION}?documentId=${encodeURIComponent(
        challenge.id
      )}`;
      const res = await authFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            id: { stringValue: challenge.id },
            ownerUid: { stringValue: challenge.ownerUid },
            phone: { stringValue: challenge.phone },
            codeDigestHex: { stringValue: challenge.codeDigestHex },
            status: { stringValue: challenge.status },
            attemptCount: { integerValue: String(challenge.attemptCount) },
            createdAt: { timestampValue: new Date(challenge.createdAtMs).toISOString() },
            expiresAt: { timestampValue: new Date(challenge.expiresAtMs).toISOString() },
            verifiedAt: { nullValue: null },
          },
        }),
      });
      if (!res.ok) throw new Error(`FIRESTORE_CREATE_FAILED:${res.status}`);
    },

    incrementAttemptOrExpire: async (challengeId, nextAttemptCount, markExpired) => {
      const params = new URLSearchParams();
      params.append('updateMask.fieldPaths', 'attemptCount');
      const fields: Record<string, Record<string, unknown>> = {
        attemptCount: { integerValue: String(Math.min(10, Math.max(0, nextAttemptCount))) },
      };
      if (markExpired) {
        params.append('updateMask.fieldPaths', 'status');
        fields.status = { stringValue: 'expired' };
      }
      const url = `${firestoreDocsBaseUrl(env)}/${WHATSAPP_CHALLENGES_COLLECTION}/${encodeURIComponent(
        challengeId
      )}?${params.toString()}`;
      await authFetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
      });
    },

    markVerifiedAtomic: async (challengeId, verifiedAtMs) => {
      const current = await getRawById(challengeId);
      if (!current || current.status !== 'pending' || !current.updateTime) {
        return false;
      }
      const params = new URLSearchParams();
      params.append('updateMask.fieldPaths', 'status');
      params.append('updateMask.fieldPaths', 'verifiedAt');
      params.append('currentDocument.updateTime', current.updateTime);

      const url = `${firestoreDocsBaseUrl(env)}/${WHATSAPP_CHALLENGES_COLLECTION}/${encodeURIComponent(
        challengeId
      )}?${params.toString()}`;
      const res = await authFetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            status: { stringValue: 'verified' },
            verifiedAt: { timestampValue: new Date(verifiedAtMs).toISOString() },
          },
        }),
      });
      if (res.status === 412 || res.status === 409) {
        // Another webhook delivery already transitioned this challenge
        return false;
      }
      if (!res.ok) throw new Error(`FIRESTORE_VERIFY_FAILED:${res.status}`);
      return true;
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // 1. Non-sensitive health probe
    if (request.method === 'GET' && pathname === '/api/auth/whatsapp/reverse-otp/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'alawayn-whatsapp-reverse-otp',
          configured: hasRequiredWebhookSecrets(env),
        },
        200,
        corsHeaders
      );
    }

    // 2. Meta WhatsApp Webhook GET verification handshake
    if (request.method === 'GET' && pathname === '/api/webhooks/whatsapp') {
      if (!env.WHATSAPP_VERIFY_TOKEN?.trim()) {
        return new Response('Webhook not configured', { status: 503 });
      }
      return handleMetaWebhookGetVerification(url, env.WHATSAPP_VERIFY_TOKEN);
    }

    // 3. Meta WhatsApp Webhook POST (strictly HMAC-SHA256 verified)
    if (request.method === 'POST' && pathname === '/api/webhooks/whatsapp') {
      if (!hasRequiredWebhookSecrets(env)) {
        return jsonResponse({ ok: false, code: 'WHATSAPP_NOT_CONFIGURED' }, 503, corsHeaders);
      }

      const rawBody = await request.text();
      if (!rawBody || rawBody.length > 256 * 1024) {
        return jsonResponse({ ok: false, error: 'Invalid webhook body' }, 400, corsHeaders);
      }

      const sigHeader = request.headers.get('X-Hub-Signature-256');
      const sigValid = await verifyMetaWebhookSignature(rawBody, sigHeader, env.WHATSAPP_APP_SECRET);
      if (!sigValid) {
        return jsonResponse({ ok: false, error: 'Invalid webhook signature' }, 401, corsHeaders);
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return jsonResponse({ ok: false, error: 'Malformed JSON payload' }, 400, corsHeaders);
      }

      const repo = createFirestoreChallengeRepo(env);
      const results = await processReverseOtpWebhookEvent({ payload, env, repo });
      return jsonResponse({ ok: true, processed: results.length }, 200, corsHeaders);
    }

    // Enforce strict Origin allowlist on browser-authenticated challenge routes
    const reqOrigin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
    if (reqOrigin && !parseAllowedOrigins(env.ALLOWED_ORIGINS).has(reqOrigin)) {
      return jsonResponse({ ok: false, error: 'النطاق غير مصرح له.' }, 403, corsHeaders);
    }

    // 4. Create short-lived Reverse-OTP challenge (authenticated user)
    if (request.method === 'POST' && pathname === '/api/auth/whatsapp/reverse-otp/challenge') {
      if (!hasRequiredWebhookSecrets(env)) {
        return jsonResponse(
          {
            ok: false,
            code: 'WHATSAPP_NOT_CONFIGURED',
            error: 'خدمة التحقق التلقائي عبر واتساب غير مضبوطة بعد على الخادم.',
          },
          503,
          corsHeaders
        );
      }

      const user = await verifyFirebaseIdToken(request, env);
      if (!user) {
        return jsonResponse({ ok: false, error: 'يلزم تسجيل الدخول أولاً.' }, 401, corsHeaders);
      }

      let body: { phone?: unknown } | null = null;
      try {
        body = (await request.json()) as { phone?: unknown };
      } catch {
        return jsonResponse({ ok: false, code: 'INVALID_PHONE', error: 'صيغة الطلب غير صالحة.' }, 400, corsHeaders);
      }

      const phoneInput = typeof body?.phone === 'string' ? body.phone.trim() : '';
      const lastSent = lastCreateByPhone.get(phoneInput) ?? 0;
      const nowMs = Date.now();
      if (nowMs - lastSent < REVERSE_OTP_LIMITS.CREATE_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((REVERSE_OTP_LIMITS.CREATE_COOLDOWN_MS - (nowMs - lastSent)) / 1000);
        return jsonResponse(
          {
            ok: false,
            code: 'RATE_LIMITED',
            retryAfterSeconds,
            error: `يرجى الانتظار ${retryAfterSeconds} ثانية قبل طلب رمز جديد.`,
          },
          429,
          corsHeaders
        );
      }

      try {
        const repo = createFirestoreChallengeRepo(env);
        const created = await createChallengeOnServer({
          ownerUid: user.uid,
          phoneInput,
          env,
          repo,
          nowMs,
        });
        lastCreateByPhone.set(created.phone, nowMs);
        lastCreateByPhone.set(phoneInput, nowMs);
        return jsonResponse({ ok: true, ...created }, 201, corsHeaders);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'INVALID_PHONE') {
          return jsonResponse({ ok: false, code: 'INVALID_PHONE', error: 'رقم الهاتف غير صالح.' }, 400, corsHeaders);
        }
        return jsonResponse({ ok: false, code: 'WHATSAPP_NOT_CONFIGURED' }, 503, corsHeaders);
      }
    }

    // 5. Read challenge status (owner or verified super_admin only; never leaks codeDigestHex)
    const statusMatch = /^\/api\/auth\/whatsapp\/reverse-otp\/challenge\/([a-zA-Z0-9_-]{1,128})$/.exec(
      pathname
    );
    if (request.method === 'GET' && statusMatch) {
      if (!hasRequiredWebhookSecrets(env)) {
        return jsonResponse({ ok: false, code: 'WHATSAPP_NOT_CONFIGURED' }, 503, corsHeaders);
      }

      const user = await verifyFirebaseIdToken(request, env);
      if (!user) {
        return jsonResponse({ ok: false, error: 'يلزم تسجيل الدخول أولاً.' }, 401, corsHeaders);
      }

      const challengeId = statusMatch[1];
      const repo = createFirestoreChallengeRepo(env);
      const challenge = await repo.getById(challengeId);
      if (!challenge) {
        return jsonResponse({ ok: false, error: 'جلسة التحقق غير موجودة.' }, 404, corsHeaders);
      }

      const isBootstrapAdmin =
        user.emailVerified &&
        user.email.toLowerCase() === (env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
      if (challenge.ownerUid !== user.uid && !isBootstrapAdmin) {
        return jsonResponse({ ok: false, error: 'غير مصرح لك بعرض هذه الجلسة.' }, 403, corsHeaders);
      }

      const effectiveStatus: WhatsAppChallengeStatus =
        challenge.status === 'pending' && Date.now() > challenge.expiresAtMs
          ? 'expired'
          : challenge.status;

      return jsonResponse(
        {
          ok: true,
          challengeId: challenge.id,
          phone: challenge.phone,
          status: effectiveStatus,
          expiresAt: new Date(challenge.expiresAtMs).toISOString(),
          verifiedAt: challenge.verifiedAtMs ? new Date(challenge.verifiedAtMs).toISOString() : null,
          attemptCount: challenge.attemptCount,
        },
        200,
        corsHeaders
      );
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404, corsHeaders);
  },
};
