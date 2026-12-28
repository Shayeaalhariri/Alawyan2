export {
  buildReverseOtpMessageText,
  buildWhatsAppReverseOtpUrl,
  formatRemainingCountdown,
  getReverseOtpErrorMessageAr,
  isValidChallengeId,
  isValidPhoneE164,
  isValidReverseOtpCode,
  normalizePhoneToE164,
  sanitizeReturnedWaUrl,
} from './phoneUtils';
export {
  ReverseOtpWhatsAppCard,
  type ReverseOtpWhatsAppCardProps,
} from './ReverseOtpWhatsAppCard';
export {
  REVERSE_OTP_LIMITS,
  WHATSAPP_CHALLENGES_COLLECTION,
  type ChallengeStatusResponse,
  type CreateChallengeRequest,
  type CreateChallengeResponse,
  type ReverseOtpApiErrorPayload,
  type ReverseOtpErrorCode,
  type ReverseOtpStatusSnapshot,
  type WhatsAppChallengeStatus,
  type WhatsAppVerificationChallenge,
} from './types';
export {
  createReverseOtpChallenge,
  DEFAULT_REVERSE_OTP_API_BASE,
  fetchChallengeStatus,
  ReverseOtpError,
  subscribeToChallengeReadOnly,
  watchReverseOtpVerification,
  type WatchVerificationOptions,
} from './whatsappAuthService';
