import { NATIONAL_ID_LIMITS } from './types';

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/**
 * Immediately sanitizes National ID input:
 * 1. Strips Unicode directional/zero-width marks.
 * 2. Translates Eastern Arabic (٠-٩) and Persian (۰-۹) digits to English ASCII (0-9).
 * 3. Strips all non-digit characters (spaces, dashes, letters, symbols).
 * 4. Caps to max supported digit length.
 */
export function sanitizeNationalIdInput(raw: string): string {
  if (!raw) return '';
  const strippedMarks = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  const westernized = strippedMarks
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_INDIC_DIGITS.indexOf(d)));
  return westernized.replace(/\D/g, '').slice(0, NATIONAL_ID_LIMITS.MAX_LEN);
}

/**
 * Validates an optional sanitized National ID. Empty string is always valid.
 */
export function validateOptionalNationalId(sanitized: string): string | null {
  if (!sanitized) return null;
  if (sanitized.length < NATIONAL_ID_LIMITS.MIN_LEN) {
    return `رقم البطاقة الشخصية يجب أن يكون ${NATIONAL_ID_LIMITS.MIN_LEN} أرقام على الأقل أو يُترك فارغاً.`;
  }
  if (!NATIONAL_ID_LIMITS.DIGITS_REGEX.test(sanitized)) {
    return 'رقم البطاقة الشخصية يجب أن يحتوي على أرقام فقط.';
  }
  return null;
}

/**
 * Builds a strict https://wa.me/<digits>?text=... URL for manual admin verification.
 */
export function buildManualWhatsAppUrl(rawPhone: string, fullName?: string): string | null {
  const digits = sanitizeNationalIdInput(rawPhone);
  if (!/^[0-9]{7,15}$/.test(digits)) return null;
  const greetingName = fullName?.trim() ? ` ${fullName.trim()}` : '';
  const message = `مرحباً${greetingName}، نتواصل معك من إدارة منصة «على وين» للتحقق من طلب تسجيل حسابك الجديد.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatVerificationDateAr(value: unknown, fallbackIso?: string): string {
  const candidates = [value, fallbackIso];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      let date: Date | null = null;
      if (candidate instanceof Date) {
        date = candidate;
      } else if (
        typeof candidate === 'object' &&
        candidate !== null &&
        'toDate' in candidate &&
        typeof (candidate as { toDate?: unknown }).toDate === 'function'
      ) {
        date = (candidate as { toDate: () => Date }).toDate();
      } else if (typeof candidate === 'string' || typeof candidate === 'number') {
        const parsed = new Date(candidate);
        if (!Number.isNaN(parsed.getTime())) date = parsed;
      }
      if (date && !Number.isNaN(date.getTime())) {
        return new Intl.DateTimeFormat('ar-YE', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date);
      }
    } catch {
      // try next candidate
    }
  }
  return 'غير متوفر';
}
