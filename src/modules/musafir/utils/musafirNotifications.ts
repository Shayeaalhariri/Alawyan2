import { isLinkedProviderOwnerUid } from '../storage/musafirAuth';
import type { MusafirBooking } from '../types/musafir';
import { redactPhoneNumbersInPreview } from './musafirInquiry';

export type MusafirLifecycleNotificationEvent =
  | 'new_booking'
  | 'booking_accepted'
  | 'booking_rejected'
  | 'transfer_submitted'
  | 'transfer_confirmed'
  | 'booking_timeout';

export type MusafirLifecycleNotificationType =
  | 'musafir_booking_new'
  | 'musafir_booking_accepted'
  | 'musafir_booking_rejected'
  | 'musafir_transfer_submitted'
  | 'musafir_transfer_confirmed'
  | 'musafir_booking_timeout';

export interface MusafirLifecycleNotificationMeta {
  id: string;
  recipientUid: string;
  recipientRole: 'driver' | 'passenger';
  senderUid: string;
  senderName: string;
  type: MusafirLifecycleNotificationType;
  title: string;
  body: string;
  targetSection: 'musafir_orders' | 'musafir_bookings';
  targetEntityId: string;
  tripId: string;
  providerId: string;
}

function sanitizeIdPart(raw: string, fallback: string): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || fallback;
}

export function buildMusafirEventNotificationId(eventKey: string): string {
  const safe = sanitizeIdPart(eventKey, 'evt').slice(0, 118);
  return `ntf_msf_${safe}`.slice(0, 128);
}

function isValidUid(uid: string | undefined): uid is string {
  const trimmed = (uid || '').trim();
  return /^[a-zA-Z0-9_-]{2,128}$/.test(trimmed);
}

function safeText(raw: string, maxLen: number): string {
  const redacted = redactPhoneNumbersInPreview(raw, maxLen);
  return redacted.slice(0, maxLen);
}

export interface BuildMusafirLifecycleNotificationParams {
  event: MusafirLifecycleNotificationEvent;
  booking: Pick<
    MusafirBooking,
    | 'id'
    | 'referenceCode'
    | 'tripId'
    | 'providerId'
    | 'providerOwnerUid'
    | 'providerName'
    | 'bookedByUserId'
    | 'bookedByLabel'
    | 'routeSummary'
    | 'seatNumbers'
    | 'kind'
    | 'rejectionReason'
    | 'transferReference'
    | 'paymentDeadlineMinutes'
    | 'paymentDeadlineAt'
    | 'financials'
  >;
  senderUid: string;
  senderName?: string;
  reason?: string;
  recipientOverride?: 'provider' | 'passenger';
  eventKeySuffix?: string;
}

/**
 * Pure, deterministic, privacy-safe notification payload builder for all Musafir booking lifecycle events.
 * Never leaks full phone numbers inside notification titles or bodies.
 */
export function buildMusafirLifecycleNotificationMeta(
  params: BuildMusafirLifecycleNotificationParams,
): MusafirLifecycleNotificationMeta | null {
  const { event, booking, senderUid } = params;
  if (!isValidUid(senderUid)) return null;

  const ref = (booking.referenceCode || booking.id || 'MSF').trim();
  const route = safeText(booking.routeSummary || 'رحلة مسافر', 48);
  const providerName = safeText(booking.providerName || 'مكتب السفريات', 60);
  const passengerName = safeText(booking.bookedByLabel || 'مسافر', 60);
  const seatSummary =
    booking.kind === 'parcel'
      ? 'طرد بريدي'
      : booking.kind === 'full_vehicle'
      ? 'حجز مركبة كاملة'
      : booking.seatNumbers?.length
      ? `مقاعد (${booking.seatNumbers.join('، ')})`
      : 'حجز مقعد';

  let toProvider = false;
  let type: MusafirLifecycleNotificationType = 'musafir_booking_new';
  let title = '';
  let body = '';
  let eventKey = '';

  switch (event) {
    case 'new_booking': {
      toProvider = true;
      type = 'musafir_booking_new';
      title = `طلب حجز جديد (${ref})`;
      body = `طلب ${passengerName} — ${seatSummary} على رحلة ${route}.`;
      eventKey = `new_${booking.id}`;
      break;
    }
    case 'booking_accepted': {
      toProvider = false;
      type = 'musafir_booking_accepted';
      title = `تم قبول حجزك مبدئياً (${ref})`;
      const mins = booking.paymentDeadlineMinutes;
      const deadlineText = mins && mins > 0 ? ` خلال ${mins} دقيقة` : '';
      body = `قبل ${providerName} طلبك على ${route} — يرجى إرسال التحويل المالي${deadlineText} لتأكيد الحجز.`;
      eventKey = `acc_${booking.id}`;
      break;
    }
    case 'booking_rejected': {
      toProvider = false;
      type = 'musafir_booking_rejected';
      title = `تم رفض طلب الحجز (${ref})`;
      const reason = safeText(params.reason || booking.rejectionReason || '', 180);
      body = reason
        ? `اعتذر ${providerName} عن طلبك على ${route}. السبب: ${reason}`
        : `اعتذر ${providerName} عن قبول طلبك على رحلة ${route}.`;
      eventKey = `rej_${booking.id}`;
      break;
    }
    case 'transfer_submitted': {
      toProvider = true;
      type = 'musafir_transfer_submitted';
      title = `إرسال بيانات تحويل للحجز (${ref})`;
      const trRef = safeText(booking.transferReference || '', 48);
      body = trRef
        ? `أرسل ${passengerName} رقم الحوالة (${trRef}) لحجز ${route}. يرجى المراجعة والتأكيد.`
        : `أرفق ${passengerName} إيصال التحويل لحجز ${route}. يرجى المراجعة والتأكيد.`;
      eventKey = `trsub_${booking.id}_${sanitizeIdPart(params.eventKeySuffix || trRef || 'rcpt', 'rcpt').slice(0, 24)}`;
      break;
    }
    case 'transfer_confirmed': {
      toProvider = false;
      type = 'musafir_transfer_confirmed';
      title = `تم تأكيد التحويل المالي (${ref})`;
      body = `أكد ${providerName} استلام التحويل المالي وتم تثبيت حجزك رسمياً على ${route}.`;
      eventKey = `trcnf_${booking.id}`;
      break;
    }
    case 'booking_timeout': {
      toProvider = params.recipientOverride === 'provider';
      type = 'musafir_booking_timeout';
      title = `إلغاء تلقائي لانتهاء المهلة (${ref})`;
      body = toProvider
        ? `أُلغي حجز ${passengerName} على ${route} تلقائياً لانتهاء مهلة الدفع وتم تحرير المقاعد.`
        : `أُلغي حجزك المبدئي على ${route} لدى ${providerName} تلقائياً لانتهاء مهلة التحويل المالي وتحرير المقاعد.`;
      eventKey = `tmout_${booking.id}_${toProvider ? 'prv' : 'psg'}`;
      break;
    }
  }

  const recipientUid = ((toProvider ? booking.providerOwnerUid : booking.bookedByUserId) || '').trim();
  if (!isValidUid(recipientUid)) return null;
  if (toProvider && !isLinkedProviderOwnerUid(recipientUid)) return null;

  return {
    id: buildMusafirEventNotificationId(eventKey),
    recipientUid,
    recipientRole: toProvider ? 'driver' : 'passenger',
    senderUid: senderUid.trim(),
    senderName: safeText(params.senderName || (toProvider ? passengerName : providerName), 100) || 'منصة على وين',
    type,
    title: title.slice(0, 120),
    body: body.slice(0, 480),
    targetSection: toProvider ? 'musafir_orders' : 'musafir_bookings',
    targetEntityId: booking.id,
    tripId: booking.tripId,
    providerId: booking.providerId,
  };
}

/**
 * Safe browser-only fire-and-forget dispatcher into the app's unified Firestore `notifications` collection.
 * Never breaks booking/payment flows when offline, unauthenticated, or running in Node tests.
 */
export async function emitMusafirLifecycleNotification(
  meta: MusafirLifecycleNotificationMeta | null,
): Promise<{ sent: boolean; error?: string }> {
  if (!meta) return { sent: false, error: 'NO_META' };
  if (typeof window === 'undefined') return { sent: false, error: 'NON_BROWSER' };
  try {
    const mod = await import('../../../services/notificationService');
    const fn = mod?.createAppNotification;
    if (typeof fn !== 'function') return { sent: false, error: 'SERVICE_MISSING' };
    await fn({
      id: meta.id,
      recipientUid: meta.recipientUid,
      recipientRole: meta.recipientRole,
      senderUid: meta.senderUid,
      senderName: meta.senderName,
      type: meta.type,
      title: meta.title,
      body: meta.body,
      targetSection: meta.targetSection,
      targetEntityId: meta.targetEntityId,
      tripId: meta.tripId,
      providerId: meta.providerId,
    });
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'NOTIFICATION_SEND_FAILED',
    };
  }
}
