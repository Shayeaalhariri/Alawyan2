import { sanitizeNationalIdInput } from './nationalIdUtils';

export interface SupportWhatsAppContact {
  id: string;
  label: string;
  phone: string;
  isPrimary?: boolean;
}

export interface SupportJoinLinkConfig {
  url: string;
  label: string;
}

/**
 * المصدر اليدوي لأرقام واتساب المسؤول والمشرفين (بصيغة دولية نظيفة بدون مسافات).
 * لإضافة مشرف أو رقم مناوبة، أزل التعليق (//) عن السطر أدناه أو أضف سطراً مشابهاً:
 * // { id: 'mod_1', label: 'المشرف 1', phone: '9677XXXXXXXX' },
 * // { id: 'mod_2', label: 'المشرف 2 (مناوبة)', phone: '9677XXXXXXXX' },
 *
 * عند خلو القائمة تماماً يُستخدم appSettings.supportPhone تلقائياً كخيار احتياطي آمن إن كان مضبوطاً.
 */
export const SUPPORT_WHATSAPP_CONTACTS: SupportWhatsAppContact[] = [
  { id: 'primary', label: 'المسؤول (الرقم الأساسي)', phone: '967778174030', isPrimary: true },
  // { id: 'mod_1', label: 'المشرف 1', phone: '9677XXXXXXXX' },
  // { id: 'mod_2', label: 'المشرف 2 (مناوبة)', phone: '9677XXXXXXXX' },
];

/**
 * رابط انضمام اختياري (مثل مجموعة أو قناة واتساب للإدارة).
 * لا يظهر للمستخدم إلا إذا كان الرابط صالحاً ويبدأ بـ https://
 */
export const SUPPORT_JOIN_LINK: SupportJoinLinkConfig = {
  url: '', // مثال: 'https://chat.whatsapp.com/...' — اتركه فارغاً لإخفاء الزر
  label: 'الانضمام إلى قناة التحديثات',
};

function isValidWhatsAppPhone(rawPhone: string): boolean {
  const digits = sanitizeNationalIdInput(rawPhone);
  return /^[0-9]{7,15}$/.test(digits);
}

function dedupeAndSortContacts(list: SupportWhatsAppContact[]): SupportWhatsAppContact[] {
  const seenDigits = new Set<string>();
  const cleaned: SupportWhatsAppContact[] = [];

  for (const contact of list) {
    const digits = sanitizeNationalIdInput(contact.phone);
    if (!/^[0-9]{7,15}$/.test(digits) || seenDigits.has(digits)) continue;
    seenDigits.add(digits);
    cleaned.push({ ...contact, phone: digits });
  }

  return cleaned.sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));
}

/**
 * Resolves support WhatsApp contacts for PendingVerificationPage:
 * 1. If `settingsContacts` (`appSettings.supportWhatsAppContacts` from Settings panel) has valid entries,
 *    use them first (primary first, deduplicated).
 * 2. Else if `settingsSupportPhone` (`appSettings.supportPhone`) is valid, use it as the single contact.
 * 3. Otherwise, fall back to the manual list `SUPPORT_WHATSAPP_CONTACTS`.
 */
export function resolveSupportWhatsAppContacts(
  settingsSupportPhone?: string,
  settingsContacts?: SupportWhatsAppContact[]
): SupportWhatsAppContact[] {
  if (Array.isArray(settingsContacts) && settingsContacts.length > 0) {
    const fromList = dedupeAndSortContacts(settingsContacts);
    if (fromList.length > 0) return fromList;
  }

  const fromSettingsDigits = sanitizeNationalIdInput(settingsSupportPhone?.trim() || '');
  if (fromSettingsDigits && isValidWhatsAppPhone(fromSettingsDigits)) {
    return [
      {
        id: 'app_settings_support',
        label: 'دعم الإدارة (الرقم الأساسي)',
        phone: fromSettingsDigits,
        isPrimary: true,
      },
    ];
  }

  return dedupeAndSortContacts(SUPPORT_WHATSAPP_CONTACTS);
}

/**
 * Returns the optional join link only if it is a syntactically valid https:// URL.
 * Prioritizes `settingsJoinLink` from Settings panel, falling back to `SUPPORT_JOIN_LINK`.
 */
export function getValidSupportJoinLink(
  settingsJoinLink?: string,
  settingsJoinLabel?: string
): SupportJoinLinkConfig | null {
  const overrideUrl = settingsJoinLink?.trim() || '';
  const rawUrl = overrideUrl || SUPPORT_JOIN_LINK.url.trim();
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const rawLabel = overrideUrl
      ? settingsJoinLabel?.trim() || SUPPORT_JOIN_LINK.label.trim()
      : SUPPORT_JOIN_LINK.label.trim();
    return {
      url: parsed.toString(),
      label: rawLabel || 'الانضمام عبر الرابط',
    };
  } catch {
    return null;
  }
}
