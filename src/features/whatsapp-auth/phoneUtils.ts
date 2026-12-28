import { REVERSE_OTP_LIMITS, type ReverseOtpErrorCode } from './types';

/**
 * Normalizes Yemeni local phone formats and international numbers into strict E.164.
 * Examples:
 * - "771234567" -> "+967771234567"
 * - "0771234567" -> "+967771234567"
 * - "967771234567" -> "+967771234567"
 * - "+967771234567" -> "+967771234567"
 */
export function normalizePhoneToE164(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  if (/^7[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned}`;
  }
  if (/^07[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(1)}`;
  }
  if (/^9677[0-9]{8}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^00[0-9]{7,15}$/.test(cleaned)) {
    return `+${cleaned.slice(2)}`;
  }
  return cleaned;
}

export function isValidPhoneE164(phone: string): boolean {
  return REVERSE_OTP_LIMITS.PHONE_E164_REGEX.test(phone);
}

export function isValidChallengeId(id: string): boolean {
  return REVERSE_OTP_LIMITS.ID_REGEX.test(id);
}

export function isValidReverseOtpCode(code: string): boolean {
  return REVERSE_OTP_LIMITS.CODE_REGEX.test(code.trim().toUpperCase());
}

/**
 * Builds the Arabic verification message sent by the user to the official WhatsApp bot.
 */
export function buildReverseOtpMessageText(code: string): string {
  const cleanCode = code.trim().toUpperCase();
  return `تأكيد رقم الهاتف في تطبيق على وين\nرمز التحقق: ${cleanCode}`;
}

/**
 * Strictly builds an https://wa.me/<digits>?text=... URL.
 * Returns null if the bot phone number or code is invalid to prevent unsafe URLs.
 */
export function buildWhatsAppReverseOtpUrl(botPhoneE164: string, code: string): string | null {
  const digits = botPhoneE164.replace(/\D/g, '');
  if (!/^[0-9]{7,15}$/.test(digits)) return null;
  if (!isValidReverseOtpCode(code)) return null;
  const text = buildReverseOtpMessageText(code);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Validates that a backend-returned WhatsApp URL points strictly to https://wa.me/.
 */
export function sanitizeReturnedWaUrl(url: string, fallbackBotPhone: string, code: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname === 'wa.me') {
      return parsed.toString();
    }
  } catch {
    // Fall back to locally constructed safe URL
  }
  return buildWhatsAppReverseOtpUrl(fallbackBotPhone, code);
}

export function formatRemainingCountdown(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getReverseOtpErrorMessageAr(code: ReverseOtpErrorCode, fallback?: string): string {
  switch (code) {
    case 'UNAUTHENTICATED':
      return 'يرجى تسجيل الدخول أولاً قبل طلب رمز التحقق عبر واتساب.';
    case 'INVALID_PHONE':
      return 'رقم الهاتف غير صالح. أدخل رقمك اليمني مثل 771234567 أو الصيغة الدولية +967771234567.';
    case 'RATE_LIMITED':
      return fallback || 'يرجى الانتظار قليلاً قبل طلب رمز تحقق جديد.';
    case 'BACKEND_NOT_CONFIGURED':
      return (
        fallback ||
        'خدمة التحقق التلقائي عبر واتساب (Webhook) غير مفعّلة على الخادم بعد. راجع إعدادات الخادم قبل التفعيل.'
      );
    case 'CHALLENGE_NOT_FOUND':
      return 'تعذر العثور على جلسة التحقق أو تم استبدالها بجلسة جديدة.';
    case 'EXPIRED':
      return 'انتهت صلاحية رمز التحقق. يرجى إنشاء رمز جديد والمحاولة مرة أخرى.';
    case 'PERMISSION_DENIED':
      return 'لا تملك صلاحية الوصول إلى جلسة التحقق هذه.';
    case 'TIMEOUT':
      return 'استغرق الاتصال وقتاً أطول من المعتاد بسبب بطء الشبكة. سنواصل المحاولة تلقائياً.';
    case 'NETWORK_ERROR':
      return 'تعذر الوصول إلى الخادم حالياً بسبب ضعف أو انقطاع الشبكة.';
    default:
      return fallback || 'حدث خطأ غير متوقع أثناء التحقق عبر واتساب.';
  }
}
