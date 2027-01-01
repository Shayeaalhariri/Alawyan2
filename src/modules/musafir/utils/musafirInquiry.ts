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
