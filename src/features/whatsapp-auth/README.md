# Reverse-OTP WhatsApp Verification (`src/features/whatsapp-auth`)

Strictly isolated module for automated Reverse-OTP WhatsApp verification on **https://alawyan.net/**. Zero existing app files were modified.

## Module Structure
- `types.ts` — Shared challenge state (`pending | verified | expired`), API contracts, and validation limits.
- `phoneUtils.ts` — Yemen/E.164 phone normalization, strict `https://wa.me/` URL builder, countdown formatter, and Arabic error messages.
- `whatsappAuthService.ts` — Server-verified client API (`Bearer` Firebase ID token), read-only Firestore `onSnapshot` listener, exponential-backoff HTTP polling, `visibilitychange` re-check on return from WhatsApp, and slow-network retry controller.
- `ReverseOtpWhatsAppCard.tsx` — Standalone RTL UI component (zero inline styles, no `window.open`/`window.alert`, safe `<a target="_blank" rel="noopener noreferrer">`).
- `backend/webhookContract.ts` — Portable Web-Standard webhook & challenge handler (Meta `X-Hub-Signature-256` HMAC-SHA256 verification, `GET` handshake verification, unbiased code generation, `(phone, code)` HMAC digest binding, TTL expiry, and anti-replay protection).
- `firestore.whatsapp-auth.rules` — Isolated Firestore rules snippet (owner/super-admin read only, **zero client writes**).

## Backend Secrets Required (Server-Side Only — NEVER prefix with `VITE_`)
- `WHATSAPP_APP_SECRET` — Meta App Secret for `X-Hub-Signature-256` verification.
- `WHATSAPP_VERIFY_TOKEN` — Random secret string for `GET /api/webhooks/whatsapp` verification handshake.
- `WHATSAPP_BOT_PHONE_E164` — Official WhatsApp Business bot number in E.164 format (e.g. `+967XXXXXXXXX`).
- `REVERSE_OTP_HMAC_SECRET` — Server-only HMAC signing key for challenge digests.

## HTTP Route Contract
1. `POST /api/auth/whatsapp/reverse-otp/challenge` (requires `Authorization: Bearer <Firebase ID Token>`)
   - Body: `{ "phone": "+967771234567" }`
   - Calls `createChallengeOnServer(...)` and returns `{ ok: true, challengeId, phone, code, status: "pending", createdAt, expiresAt, expiresInSeconds, waBotPhone, waUrl }`.
2. `GET /api/auth/whatsapp/reverse-otp/challenge/:challengeId` (requires `Authorization: Bearer <Firebase ID Token>`)
   - Checks `challenge.ownerUid === verifiedUid || isSuperAdmin`.
   - Returns `{ ok: true, challengeId, phone, status, expiresAt, verifiedAt, attemptCount }` (never leaks `codeDigestHex`).
3. `GET /api/webhooks/whatsapp`
   - Delegates to `handleMetaWebhookGetVerification(url, env.WHATSAPP_VERIFY_TOKEN)`.
4. `POST /api/webhooks/whatsapp`
   - Reads raw body text, verifies `verifyMetaWebhookSignature(rawBody, signatureHeader, env.WHATSAPP_APP_SECRET)`, then executes `processReverseOtpWebhookEvent(...)`.

## Integration Steps (Only When Lockdown Is Lifted)
1. Append `firestore.whatsapp-auth.rules` inside `/firestore.rules`, run `npx eslint firestore.rules`, and deploy rules.
2. Wire the 4 HTTP routes above in your backend (Express / Cloudflare Worker / Cloud Functions) using `ChallengeRepository`.
   - Note: `codeDigestHex` should stay server-side; if you enable `enableFirestoreListener` on `ReverseOtpWhatsAppCard`, the client only reads `status`, `expiresAt`, `verifiedAt`, and `attemptCount`.
3. Mount `<ReverseOtpWhatsAppCard initialPhone={...} enableFirestoreListener={true} onVerified={...} />` wherever phone verification is desired.
