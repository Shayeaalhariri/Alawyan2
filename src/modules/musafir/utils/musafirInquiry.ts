import {
  isLinkedProviderOwnerUid,
  isRealFirebaseProviderMode,
  resolveProviderLinkStatus,
} from '../storage/musafirAuth';
import type {
  InquiryTemplateId,
  MusafirInquiryMessage,
  MusafirInquiryThread,
  MusafirProvider,
  RequiredDocumentType,
} from '../types/musafir';

export interface InquiryQuickTemplate {
  id: InquiryTemplateId;
  label: string;
  body: string;
}

export const INQUIRY_QUICK_TEMPLATES: readonly InquiryQuickTemplate[] = [
  {
    id: 'seat_availability',
    label: 'توفر المقاعد',
    body: 'مرحباً، أود الاستفسار عن توفر المقاعد المتبقية وإمكانية حجز مقاعد عائلية في هذه الرحلة.',
  },
  {
    id: 'parcel_pricing',
    label: 'سعر/وزن الطرد',
    body: 'مرحباً، كم تسعيرة شحن الطرود وما هو الحد الأقصى للوزن المسموح به على هذه الرحلة؟',
  },
  {
    id: 'boarding_point',
    label: 'نقطة الصعود',
    body: 'مرحباً، أين تقع نقطة الصعود / المحطة الدقيقة للانطلاق وهل يوجد توقف وسطي؟',
  },
  {
    id: 'departure_confirmation',
    label: 'تأكيد الموعد',
    body: 'مرحباً، هل موعد الانطلاق والوصول مؤكدان ولا يوجد تعديل على وقت الحركة؟',
  },
];

function sanitizeIdPart(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || fallback;
}

export function buildDeterministicInquiryThreadId(params: {
  tripId: string;
  providerId: string;
  customerUid: string;
}): string {
  const tripPart = sanitizeIdPart(params.tripId, 'trip').slice(0, 42);
  const provPart = sanitizeIdPart(params.providerId, 'prov').slice(0, 32);
  const custPart = sanitizeIdPart(params.customerUid, 'cust').slice(0, 36);
  return `inq_${tripPart}_${provPart}_${custPart}`.slice(0, 120);
}

/**
 * Masks phone/contact info according to privacy policy and link/activation status.
 * Full numbers are never exposed in inquiry-only chat; even more restricted when pending_link or inactive.
 */
export function maskInquiryContactPhone(
  rawPhone: string | undefined,
  provider?: Pick<MusafirProvider, 'ownerUid' | 'authLinkMode' | 'linkStatus' | 'isActive'>,
): string {
  const clean = (rawPhone ?? '').replace(/[^\d+]/g, '');
  if (provider) {
    const isFirebase = isRealFirebaseProviderMode(provider.authLinkMode);
    const linkStatus = resolveProviderLinkStatus(provider);
    if (isFirebase && (linkStatus === 'pending_link' || !provider.isActive)) {
      return 'مقيّد (بانتظار الربط / التفعيل)';
    }
  }
  if (clean.length < 6) {
    return 'مقيّد وفق سياسة الخصوصية';
  }
  const tail = clean.slice(-3);
  const head = clean.startsWith('+') ? clean.slice(0, 4) : clean.slice(0, 2);
  return `${head}••••${tail}`;
}

export function containsDisallowedImageDataInInquiry(rawText: string): boolean {
  const lowered = rawText.toLowerCase();
  return (
    lowered.includes('data:image/') ||
    lowered.includes('data:application/pdf') ||
    /base64,[a-z0-9+/=]{24,}/i.test(rawText)
  );
}

export function sanitizeInquiryText(rawText: string): string {
  if (containsDisallowedImageDataInInquiry(rawText)) {
    return '';
  }
  return rawText.trim().replace(/\s+/g, ' ').slice(0, 600);
}

export function resolveEffectiveRequiredDocumentType(
  ...sources: Array<RequiredDocumentType | undefined>
): RequiredDocumentType {
  let needId = false;
  let needPassport = false;
  for (const src of sources) {
    if (src === 'both') return 'both';
    if (src === 'id_card') needId = true;
    if (src === 'passport') needPassport = true;
  }
  if (needId && needPassport) return 'both';
  if (needPassport) return 'passport';
  if (needId) return 'id_card';
  return 'none';
}

export function buildProviderDocumentRequirementReply(req: RequiredDocumentType): string {
  if (req === 'both') {
    return 'يشترط المزوّد إرفاق صورة الجواز والبطاقة الشخصية معاً عند إتمام الحجز من نموذج الحجز المحمي.';
  }
  if (req === 'passport') {
    return 'يشترط المزوّد إرفاق صورة جواز السفر عند إتمام الحجز من نموذج الحجز المحمي.';
  }
  if (req === 'id_card') {
    return 'يشترط المزوّد إرفاق صورة البطاقة الشخصية عند إتمام الحجز من نموذج الحجز المحمي.';
  }
  return 'تمت الإجابة على استفسارك، ولا يشترط إرفاق صورة هوية أو جواز لهذه الرحلة.';
}

/**
 * Strict multi-key provider isolation for inquiry threads and messages.
 * Always denies if linked ownerUids differ (prevents cross-office leakage).
 */
export function doesInquiryBelongToProvider(
  item: Pick<MusafirInquiryThread | MusafirInquiryMessage, 'providerId' | 'providerOwnerUid' | 'tripId'>,
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
  providerTripIds?: Set<string>,
): boolean {
  const itemOwner = (item.providerOwnerUid ?? '').trim();
  const provOwner = (provider.ownerUid ?? '').trim();
  const itemProvId = (item.providerId ?? '').trim();
  const provId = (provider.id ?? '').trim();

  if (
    itemOwner &&
    provOwner &&
    isLinkedProviderOwnerUid(itemOwner) &&
    isLinkedProviderOwnerUid(provOwner) &&
    itemOwner !== provOwner
  ) {
    return false;
  }

  if (provOwner && itemOwner && provOwner === itemOwner) {
    return true;
  }
  if (provId && itemProvId && provId === itemProvId) {
    return true;
  }
  if (providerTripIds && item.tripId && providerTripIds.has(item.tripId)) {
    return !itemOwner || !provOwner || itemOwner === provOwner;
  }
  return false;
}

export function filterThreadsForProvider(
  threads: MusafirInquiryThread[],
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
  providerTripIds?: Set<string>,
): MusafirInquiryThread[] {
  return threads
    .filter((th) => doesInquiryBelongToProvider(th, provider, providerTripIds))
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
}

export function countUnreadInquiriesForProvider(
  threads: MusafirInquiryThread[],
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
  providerTripIds?: Set<string>,
): number {
  return filterThreadsForProvider(threads, provider, providerTripIds).reduce(
    (sum, th) => sum + Math.max(0, th.unreadByProviderCount || 0),
    0,
  );
}

const ARABIC_PERSIAN_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

function toLatinDigits(raw: string): string {
  return raw.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_PERSIAN_DIGIT_MAP[ch] ?? ch);
}

/**
 * Redacts full/inline phone numbers (7–15 digits, Arabic/Persian digits, +country codes, separators)
 * from inquiry message previews before sending notifications, preventing pre-booking phone leakage.
 */
export function redactPhoneNumbersInPreview(rawText: string, maxLength = 140): string {
  const normalized = toLatinDigits(rawText || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!normalized) return '';
  const redacted = normalized
    .replace(/(?:\+|00)?\d(?:[\s\-().]*\d){6,14}/g, '[رقم مخفي]')
    .replace(/\s+/g, ' ')
    .trim();
  if (redacted.length <= maxLength) return redacted;
  return `${redacted.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function buildInquiryNotificationId(messageId: string): string {
  const safe = sanitizeIdPart(messageId || 'msg', 'msg').slice(0, 118);
  return `ntf_inq_${safe}`.slice(0, 128);
}

export interface MusafirInquiryNotificationMeta {
  id: string;
  recipientUid: string;
  recipientRole: 'driver' | 'passenger';
  senderUid: string;
  senderName: string;
  type: 'musafir_inquiry_message';
  title: string;
  body: string;
  targetSection: 'musafir_inquiry_provider' | 'musafir_inquiry_customer';
  targetEntityId: string;
  inquiryThreadId: string;
  tripId: string;
  providerId: string;
}

/**
 * Builds privacy-safe, idempotent notification payload for inquiry chat messages.
 * Routes passenger messages -> providerOwnerUid, and provider replies -> thread.customerUid.
 */
export function buildInquiryNotificationMeta(
  thread: Pick<
    MusafirInquiryThread,
    'id' | 'tripId' | 'providerId' | 'providerOwnerUid' | 'providerName' | 'customerUid' | 'customerName' | 'routeSummary'
  >,
  msg: Pick<MusafirInquiryMessage, 'messageId' | 'id' | 'senderRole' | 'senderUid' | 'senderLabel' | 'text'>,
): MusafirInquiryNotificationMeta | null {
  const isFromCustomer = msg.senderRole === 'customer';
  const recipientUid = (isFromCustomer ? thread.providerOwnerUid : thread.customerUid || '').trim();
  if (!recipientUid || !/^[a-zA-Z0-9_-]{2,128}$/.test(recipientUid)) {
    return null;
  }
  if (isFromCustomer && !isLinkedProviderOwnerUid(recipientUid)) {
    return null;
  }

  const routeLabel = (thread.routeSummary || 'رحلة مسافر').trim().slice(0, 48);
  const senderName = (
    (isFromCustomer ? thread.customerName || msg.senderLabel : thread.providerName || msg.senderLabel) ||
    (isFromCustomer ? 'مسافر' : 'مكتب السفريات')
  )
    .trim()
    .slice(0, 100);

  const preview = redactPhoneNumbersInPreview(msg.text, 140);
  const title = (
    isFromCustomer
      ? `استفسار جديد: ${routeLabel}`
      : `رد من ${thread.providerName || 'مكتب السفريات'}`
  ).slice(0, 120);
  const body = (
    preview.length >= 2
      ? preview
      : isFromCustomer
      ? 'لديك رسالة استفسار جديدة قبل تأكيد الحجز.'
      : 'لديك رد جديد على استفسار رحلتك.'
  ).slice(0, 480);

  const rawMsgKey = (msg.messageId || msg.id || `${thread.id}_msg`).trim();
  return {
    id: buildInquiryNotificationId(rawMsgKey),
    recipientUid,
    recipientRole: isFromCustomer ? 'driver' : 'passenger',
    senderUid: (msg.senderUid || '').trim(),
    senderName: senderName || 'منصة على وين',
    type: 'musafir_inquiry_message',
    title: title.length >= 2 ? title : 'استفسار رحلة — مسافر',
    body,
    targetSection: isFromCustomer ? 'musafir_inquiry_provider' : 'musafir_inquiry_customer',
    targetEntityId: thread.id,
    inquiryThreadId: thread.id,
    tripId: thread.tripId,
    providerId: thread.providerId,
  };
}

