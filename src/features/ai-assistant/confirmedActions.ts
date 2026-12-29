import { fetchAreas, haversineDistanceKm } from '../../services/areaLocationService';
import { createComplaint } from '../../services/complaintService';
import {
  fetchDrivers,
  fetchMyDriverApplication,
  toggleDriverAvailability,
  updateDriverDefaultPrice,
} from '../../services/driverService';
import { markAllNotificationsRead, markNotificationRead } from '../../services/notificationService';
import { fetchPricingRules, resolveOfficialFare } from '../../services/pricingService';
import {
  bookSeatAtomically,
  cancelPassengerBookingAtomically,
  subscribeSharedRoutes,
} from '../../services/sharedRouteService';
import {
  createTripRequest,
  driverAcceptTripRequest,
  driverRejectTripRequest,
  passengerCancelTripRequest,
  subscribeDriverTripRequests,
  subscribePassengerTripRequests,
} from '../../services/tripService';
import type {
  AdenArea,
  ComplaintCategory,
  ComplaintPriority,
  DriverAvailabilityStatus,
  DriverRecord,
  PricingRule,
  TripRequestRecord,
  VehicleType,
} from '../../types';
import { BOOKABLE_SHARED_ROUTE_STATUSES, type SharedRouteRecord } from '../../types/sharedRoute';
import type { AssistantReadToolRuntime } from './readOnlyTools';
import type { AssistantScopeRole, PendingConfirmationAction } from './types';

export const PROPOSAL_TOOL_NAMES = new Set<string>([
  'propose_create_trip_request',
  'propose_cancel_trip_request',
  'propose_book_shared_seat',
  'propose_cancel_shared_booking',
  'propose_create_complaint',
  'propose_driver_availability',
  'propose_driver_default_price',
  'propose_driver_accept_request',
  'propose_driver_reject_request',
  'propose_mark_notifications_read',
]);

export function isProposalToolName(name: string): boolean {
  return PROPOSAL_TOOL_NAMES.has(name);
}

export interface ProposalBuildResult {
  ok: boolean;
  toolName: string;
  pendingConfirmation?: PendingConfirmationAction;
  summaryForModel: Record<string, unknown>;
  groundedSourceNote: string;
}

const ONE_SHOT_TIMEOUT_MS = 4000;

function oneShotSubscribe<T>(
  subscribeFn: (onData: (data: T) => void, onError?: (err: unknown) => void) => () => void,
  fallback: T,
  timeoutMs: number = ONE_SHOT_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    let unsub: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        unsub?.();
      } catch {
        // ignore
      }
      resolve(fallback);
    }, timeoutMs);

    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        unsub?.();
      } catch {
        // ignore
      }
      resolve(value);
    };

    try {
      unsub = subscribeFn(
        (data) => finish(data),
        () => finish(fallback)
      );
    } catch {
      finish(fallback);
    }
  });
}

function normalizeArabicText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/خورمكسر/g, 'خور مكسر')
    .replace(/دارسعد/g, 'دار سعد')
    .replace(/\s+/g, ' ');
}

function matchArea(areas: AdenArea[], queryRaw: unknown): AdenArea | undefined {
  if (typeof queryRaw !== 'string' || !queryRaw.trim()) return undefined;
  const q = normalizeArabicText(queryRaw);
  return (
    areas.find((a) => normalizeArabicText(a.id) === q) ||
    areas.find((a) => normalizeArabicText(a.name) === q) ||
    areas.find((a) => normalizeArabicText(a.name).includes(q) || q.includes(normalizeArabicText(a.name)))
  );
}

function parseVehicleType(raw: unknown): VehicleType | undefined {
  if (typeof raw !== 'string') return undefined;
  const n = normalizeArabicText(raw);
  if (n === 'taxi' || /(تاكسي|سياره|صالون|خصوصي)/.test(n)) return 'taxi';
  if (n === 'bus_micro' || /(ميكرو|باص|حافله)/.test(n)) return 'bus_micro';
  if (n === 'bus_coaster' || /(كوستر|باص كبير)/.test(n)) return 'bus_coaster';
  if (n === 'van' || /(فان|عائلي)/.test(n)) return 'van';
  return undefined;
}

function vehicleLabelAr(v: VehicleType | string): string {
  switch (v) {
    case 'taxi':
      return 'سيارة / تاكسي';
    case 'bus_micro':
      return 'ميكروباص';
    case 'bus_coaster':
      return 'باص كوستر';
    case 'van':
      return 'فان';
    default:
      return v || 'مركبة';
  }
}

function availabilityLabelAr(status: DriverAvailabilityStatus): string {
  if (status === 'available') return 'متاح لاستقبال الطلبات';
  if (status === 'busy') return 'مشغول بمشوار';
  return 'غير متاح (مغلق)';
}

function formatYer(value: number): string {
  return `${Math.round(value).toLocaleString('ar-YE')} ر.ي`;
}

function makeActionId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function resolveScopeRole(runtime: AssistantReadToolRuntime): AssistantScopeRole {
  const role = runtime.currentUser?.role;
  if (role === 'super_admin' || role === 'moderator') return 'admin';
  if (role === 'driver') return 'driver';
  return 'passenger';
}

function parseComplaintCategory(raw: unknown): ComplaintCategory {
  if (typeof raw !== 'string') return 'app_issue';
  const allowed: ComplaintCategory[] = [
    'driver_behavior',
    'fare_overcharge',
    'safety',
    'route_deviation',
    'app_issue',
  ];
  return (allowed.includes(raw as ComplaintCategory) ? raw : 'app_issue') as ComplaintCategory;
}

function parseComplaintPriority(raw: unknown): ComplaintPriority {
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return 'medium';
}

function findFirstAvailableSeat(route: SharedRouteRecord): number | null {
  const total = Math.max(1, route.seatCapacity || route.bookableSeatsCount || 0);
  const states = route.seatStates || {};
  for (let s = 1; s <= total; s += 1) {
    const st = states[String(s)];
    if (!st || st === 'available') return s;
  }
  return null;
}

function areaCenterPoint(area: AdenArea): { lat: number; lng: number } {
  const lat = Number(area.centerLat ?? 12.7855);
  const lng = Number(area.centerLng ?? 45.0187);
  return { lat, lng };
}

/**
 * Builds a PendingConfirmationAction card from a Gemini proposal tool call.
 * STRICT SECURITY RULE: This function NEVER writes to Firebase.
 * Actual mutations execute ONLY inside executeConfirmedAssistantAction()
 * after the user explicitly clicks «تأكيد التنفيذ».
 */
export async function buildPendingConfirmationFromTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  runtime: AssistantReadToolRuntime
): Promise<ProposalBuildResult> {
  const user = runtime.currentUser;
  const uid = user?.uid || '';

  if (!user || !uid) {
    return {
      ok: false,
      toolName,
      summaryForModel: { error: 'يجب تسجيل الدخول أولاً قبل تجهيز أي إجراء.' },
      groundedSourceNote: 'يتطلب تسجيل الدخول.',
    };
  }

  const scopeRole = resolveScopeRole(runtime);

  // 1) PASSENGER: Create Trip Request
  if (toolName === 'propose_create_trip_request') {
    if (user.role !== 'passenger') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'إنشاء طلب رحلة متاح لحساب الراكب فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }

    const areas = runtime.areas.length > 0 ? runtime.areas : await fetchAreas().catch(() => []);
    const originArea = matchArea(areas, rawArgs.originArea);
    const destArea = matchArea(areas, rawArgs.destinationArea);
    if (!originArea || !destArea) {
      return {
        ok: false,
        toolName,
        summaryForModel: {
          error: 'يرجى تحديد منطقتي الانطلاق والوجهة بوضوح قبل تجهيز بطاقة التأكيد.',
        },
        groundedSourceNote: 'بيانات المسار غير مكتملة.',
      };
    }

    const vehicleType = parseVehicleType(rawArgs.vehicleType);
    const passengersCount = Math.max(1, Math.min(20, Math.trunc(Number(rawArgs.passengersCount) || 1)));
    const driverCodeFilter = typeof rawArgs.driverCode === 'string' ? rawArgs.driverCode.trim().toUpperCase() : '';
    const passengerNote = typeof rawArgs.note === 'string' ? rawArgs.note.trim().slice(0, 240) : '';

    const [drivers, pricingRules] = await Promise.all([
      runtime.approvedDrivers.length > 0
        ? Promise.resolve(runtime.approvedDrivers)
        : fetchDrivers(false).catch(() => [] as DriverRecord[]),
      runtime.pricingRules.length > 0
        ? Promise.resolve(runtime.pricingRules)
        : fetchPricingRules(true).catch(() => [] as PricingRule[]),
    ]);

    const availableDrivers = drivers.filter(
      (d) =>
        d.approvalStatus === 'approved' &&
        d.isActive !== false &&
        d.availabilityStatus === 'available' &&
        d.uid !== uid
    );

    const chosenDriver =
      (driverCodeFilter
        ? availableDrivers.find((d) => (d.driverCode || '').toUpperCase() === driverCodeFilter)
        : undefined) ||
      availableDrivers.find((d) => {
        if (vehicleType && d.vehicleType !== vehicleType) return false;
        return d.areaId === originArea.id || (d.routeAreaIds || []).includes(originArea.id);
      }) ||
      availableDrivers.find((d) => !vehicleType || d.vehicleType === vehicleType) ||
      null;

    if (!chosenDriver) {
      return {
        ok: false,
        toolName,
        summaryForModel: {
          error: 'لا يوجد سائق معتمد متاح حالياً يطابق طلبك لتجهيز الحجز.',
        },
        groundedSourceNote: 'لم يتم العثور على سائق متاح حالياً.',
      };
    }

    const originPt = areaCenterPoint(originArea);
    const destPt = areaCenterPoint(destArea);
    const distanceKm = Math.max(
      0.5,
      Number(haversineDistanceKm(originPt.lat, originPt.lng, destPt.lat, destPt.lng).toFixed(2))
    );
    const fareRes = resolveOfficialFare({
      pricingRules,
      originAreaId: originArea.id,
      destinationAreaId: destArea.id,
      vehicleType: chosenDriver.vehicleType,
      distanceKm,
      passengersCount,
    });

    const summary = [
      `المسار: ${originArea.name} ← ${destArea.name}`,
      `المركبة: ${vehicleLabelAr(chosenDriver.vehicleType)} (كود السائق: ${chosenDriver.driverCode || 'معتمد'})`,
      `عدد الركاب: ${passengersCount}`,
      `السعر ${fareRes.pricingSource === 'official' ? 'الرسمي' : 'التقديري'}: ${formatYer(fareRes.fareYer)}`,
      passengerNote ? `ملاحظة: ${passengerNote}` : '',
    ]
      .filter(Boolean)
      .join(' • ');

    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('req_create'),
        type: 'create_trip_request',
        title: 'تأكيد إرسال طلب رحلة',
        summary,
        roleScope: scopeRole,
        payload: {
          driverId: chosenDriver.id,
          driverUid: chosenDriver.uid,
          originAreaId: originArea.id,
          originAreaName: originArea.name,
          originLabel: typeof rawArgs.originLabel === 'string' && rawArgs.originLabel.trim()
            ? rawArgs.originLabel.trim().slice(0, 120)
            : originArea.name,
          originLat: originPt.lat,
          originLng: originPt.lng,
          destinationAreaId: destArea.id,
          destinationAreaName: destArea.name,
          destinationLabel: typeof rawArgs.destinationLabel === 'string' && rawArgs.destinationLabel.trim()
            ? rawArgs.destinationLabel.trim().slice(0, 120)
            : destArea.name,
          destinationLat: destPt.lat,
          destinationLng: destPt.lng,
          distanceKm,
          passengersCount,
          estimatedFareYer: fareRes.fareYer,
          pricingRuleId: fareRes.pricingRuleId,
          pricingSource: fareRes.pricingSource,
          passengerNote,
        },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة التأكيد للمستخدم. لم يُرسل الطلب بعد؛ انتظر ضغطه على «تأكيد التنفيذ».',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم إرسال أي طلب بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 2) PASSENGER: Cancel Pending Trip Request
  if (toolName === 'propose_cancel_trip_request') {
    if (user.role !== 'passenger') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'إلغاء طلب الرحلة متاح لحساب الراكب فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const targetId = typeof rawArgs.requestId === 'string' ? rawArgs.requestId.trim() : '';
    const reason = typeof rawArgs.reason === 'string' ? rawArgs.reason.trim().slice(0, 200) : 'تم الإلغاء من قِبل الراكب';

    const requests = await oneShotSubscribe<TripRequestRecord[]>(
      (onData, onErr) => subscribePassengerTripRequests(uid, onData, onErr),
      []
    );
    const cancellable = requests.filter(
      (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
    );
    const target =
      (targetId ? cancellable.find((r) => r.id === targetId) : undefined) || cancellable[0];

    if (!target) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لا يوجد طلب رحلة معلّق يمكن إلغاؤه حالياً.' },
        groundedSourceNote: 'لا توجد طلبات قابلة للإلغاء.',
      };
    }

    const summary = `إلغاء الطلب: ${target.originAreaName} ← ${target.destinationAreaName} • السبب: ${reason}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('req_cancel'),
        type: 'cancel_trip_request',
        title: 'تأكيد إلغاء طلب الرحلة',
        summary,
        roleScope: scopeRole,
        payload: { requestId: target.id, reason },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد الإلغاء للمستخدم. لم يُلغَ الطلب بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم الإلغاء بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 3) PASSENGER: Book Seat in Shared Route
  if (toolName === 'propose_book_shared_seat') {
    if (user.role !== 'passenger') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'حجز مقعد في خط مشترك متاح لحساب الراكب فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const routeIdArg = typeof rawArgs.routeId === 'string' ? rawArgs.routeId.trim() : '';
    const requestedSeat = Number(rawArgs.seatNumber);
    const pickupNote = typeof rawArgs.pickupNote === 'string' ? rawArgs.pickupNote.trim().slice(0, 160) : '';

    const routes = await oneShotSubscribe<SharedRouteRecord[]>(
      (onData, onErr) => subscribeSharedRoutes(onData, onErr),
      []
    );
    const originArea = matchArea(runtime.areas, rawArgs.originArea);
    const destArea = matchArea(runtime.areas, rawArgs.destinationArea);

    const route =
      (routeIdArg ? routes.find((r) => r.id === routeIdArg) : undefined) ||
      routes.find(
        (r) =>
          BOOKABLE_SHARED_ROUTE_STATUSES.includes(r.status) &&
          (!originArea || r.originAreaId === originArea.id) &&
          (!destArea || r.destinationAreaId === destArea.id)
      );

    if (!route) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لم يتم العثور على خط مشترك متاح يطابق طلبك.' },
        groundedSourceNote: 'لا توجد رحلة مشتركة مطابقة.',
      };
    }

    const chosenSeat =
      Number.isFinite(requestedSeat) && requestedSeat >= 1
        ? Math.trunc(requestedSeat)
        : findFirstAvailableSeat(route);

    if (!chosenSeat) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لا توجد مقاعد متاحة حالياً في هذا الخط المشترك.' },
        groundedSourceNote: 'الرحلة مكتملة المقاعد.',
      };
    }

    const summary = [
      `الخط: ${route.title || `${route.originAreaName} ← ${route.destinationAreaName}`}`,
      `رقم المقعد: ${chosenSeat}`,
      route.pricePerSeatHint ? `السعر للمقعد: ${formatYer(route.pricePerSeatHint)}` : '',
      pickupNote ? `نقطة الصعود: ${pickupNote}` : '',
    ]
      .filter(Boolean)
      .join(' • ');

    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('seat_book'),
        type: 'book_shared_seat',
        title: 'تأكيد حجز مقعد في خط مشترك',
        summary,
        roleScope: scopeRole,
        payload: { routeId: route.id, seatNumber: chosenSeat, pickupNote },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد حجز المقعد للمستخدم. لم يُحجز المقعد بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم الحجز بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 4) PASSENGER: Cancel Shared Route Booking
  if (toolName === 'propose_cancel_shared_booking') {
    if (user.role !== 'passenger') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'إلغاء حجز المقعد متاح لحساب الراكب فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const routeIdArg = typeof rawArgs.routeId === 'string' ? rawArgs.routeId.trim() : '';
    const reason = typeof rawArgs.reason === 'string' ? rawArgs.reason.trim().slice(0, 200) : 'إلغاء من قِبل الراكب';

    const routes = await oneShotSubscribe<SharedRouteRecord[]>(
      (onData, onErr) => subscribeSharedRoutes(onData, onErr),
      []
    );
    const route =
      (routeIdArg ? routes.find((r) => r.id === routeIdArg) : undefined) ||
      routes.find((r) => Object.values(r.seatHolders || {}).includes(uid));

    if (!route) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لم يتم العثور على حجز مقعد نشط لإلغائه.' },
        groundedSourceNote: 'لا يوجد حجز نشط.',
      };
    }

    const summary = `إلغاء حجز مقعد في خط: ${route.title || `${route.originAreaName} ← ${route.destinationAreaName}`} • السبب: ${reason}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('seat_cancel'),
        type: 'cancel_shared_booking',
        title: 'تأكيد إلغاء حجز المقعد',
        summary,
        roleScope: scopeRole,
        payload: { routeId: route.id, reason },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد إلغاء الحجز للمستخدم. لم يُلغَ بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم إلغاء الحجز بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 5) PASSENGER / GENERAL: Submit Complaint
  if (toolName === 'propose_create_complaint') {
    const subject = typeof rawArgs.subject === 'string' ? rawArgs.subject.trim().slice(0, 120) : '';
    const description = typeof rawArgs.description === 'string' ? rawArgs.description.trim().slice(0, 800) : '';
    if (subject.length < 3 || description.length < 5) {
      return {
        ok: false,
        toolName,
        summaryForModel: {
          error: 'أحتاج عنواناً مختصراً ووصفاً واضحاً للشكوى (5 أحرف على الأقل) قبل عرض بطاقة التأكيد.',
        },
        groundedSourceNote: 'تفاصيل الشكوى غير مكتملة.',
      };
    }
    const category = parseComplaintCategory(rawArgs.category);
    const priority = parseComplaintPriority(rawArgs.priority);
    const summary = `العنوان: ${subject} • التفاصيل: ${description}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('cmp_create'),
        type: 'create_complaint',
        title: 'تأكيد تقديم الشكوى',
        summary,
        roleScope: scopeRole,
        payload: { subject, description, category, priority },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد الشكوى للمستخدم. لم تُرسل بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم تُرسل الشكوى بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 6) DRIVER: Toggle Availability
  if (toolName === 'propose_driver_availability') {
    if (user.role !== 'driver') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'تغيير حالة التوفر متاح لحساب السائق فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const statusRaw = String(rawArgs.availabilityStatus || '').trim();
    const targetStatus: DriverAvailabilityStatus =
      statusRaw === 'available' || statusRaw === 'busy' || statusRaw === 'offline'
        ? statusRaw
        : 'offline';

    const summary = `تغيير حالة التوفر إلى: ${availabilityLabelAr(targetStatus)}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('drv_avail'),
        type: 'driver_toggle_availability',
        title: 'تأكيد تغيير حالة التوفر',
        summary,
        roleScope: scopeRole,
        payload: { availabilityStatus: targetStatus },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد تغيير الحالة للسائق. لم تتغير الحالة بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم التعديل بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 7) DRIVER: Update Default Price
  if (toolName === 'propose_driver_default_price') {
    if (user.role !== 'driver') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'تحديث السعر الافتراضي متاح لحساب السائق فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const priceYer = Math.round(Number(rawArgs.priceYer));
    if (!Number.isFinite(priceYer) || priceYer < 50 || priceYer > 500000) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'يرجى تحديد سعر افتراضي صحيح بالريال اليمني.' },
        groundedSourceNote: 'قيمة السعر غير صالحة.',
      };
    }
    const summary = `تحديث سعرك الافتراضي إلى: ${formatYer(priceYer)}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('drv_price'),
        type: 'driver_update_default_price',
        title: 'تأكيد تحديث السعر الافتراضي',
        summary,
        roleScope: scopeRole,
        payload: { priceYer },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد تحديث السعر. لم يُحفظ بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم الحفظ بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 8) DRIVER: Accept or Reject Trip Request
  if (toolName === 'propose_driver_accept_request' || toolName === 'propose_driver_reject_request') {
    if (user.role !== 'driver') {
      return {
        ok: false,
        toolName,
        summaryForModel: { denied: true, error: 'قبول أو رفض طلبات الرحلات متاح لحساب السائق فقط.' },
        groundedSourceNote: 'تحقق من صلاحية الدور.',
      };
    }
    const reqIdArg = typeof rawArgs.requestId === 'string' ? rawArgs.requestId.trim() : '';
    const requests = await oneShotSubscribe<TripRequestRecord[]>(
      (onData, onErr) => subscribeDriverTripRequests(uid, onData, onErr),
      []
    );
    const pending = requests.filter((r) => r.status === 'pending_driver');
    const target = (reqIdArg ? pending.find((r) => r.id === reqIdArg) : undefined) || pending[0];
    if (!target) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لا يوجد طلب رحلة معلّق مسند لك حالياً.' },
        groundedSourceNote: 'لا توجد طلبات معلّقة.',
      };
    }

    if (toolName === 'propose_driver_accept_request') {
      const proposedFareYer =
        Number.isFinite(Number(rawArgs.proposedFareYer)) && Number(rawArgs.proposedFareYer) > 0
          ? Math.round(Number(rawArgs.proposedFareYer))
          : target.estimatedFareYer;
      const note = typeof rawArgs.note === 'string' ? rawArgs.note.trim().slice(0, 200) : '';
      const summary = `قبول طلب: ${target.originAreaName} ← ${target.destinationAreaName} • السعر المقترح: ${formatYer(proposedFareYer)}`;
      return {
        ok: true,
        toolName,
        pendingConfirmation: {
          id: makeActionId('drv_acc'),
          type: 'driver_accept_request',
          title: 'تأكيد قبول طلب الرحلة',
          summary,
          roleScope: scopeRole,
          payload: { requestId: target.id, proposedFareYer, note },
        },
        summaryForModel: {
          status: 'awaiting_user_confirmation',
          message: 'تم عرض بطاقة تأكيد قبول الطلب. لم يُقبل بعد.',
          preview: summary,
        },
        groundedSourceNote: 'لم يتم القبول بعد — بانتظار تأكيدك الصريح.',
      };
    }

    const reason =
      typeof rawArgs.reason === 'string' && rawArgs.reason.trim()
        ? rawArgs.reason.trim().slice(0, 200)
        : 'غير متاح على هذا المسار حالياً';
    const summary = `رفض طلب: ${target.originAreaName} ← ${target.destinationAreaName} • السبب: ${reason}`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('drv_rej'),
        type: 'driver_reject_request',
        title: 'تأكيد رفض طلب الرحلة',
        summary,
        roleScope: scopeRole,
        payload: { requestId: target.id, reason },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد رفض الطلب. لم يُرفض بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم الرفض بعد — بانتظار تأكيدك الصريح.',
    };
  }

  // 9) GENERAL: Mark notifications read
  if (toolName === 'propose_mark_notifications_read') {
    const unread = runtime.notifications.filter((n) => !n.isRead);
    if (unread.length === 0) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'لا توجد إشعارات غير مقروءة حالياً.' },
        groundedSourceNote: 'جميع الإشعارات مقروءة.',
      };
    }
    const notifId = typeof rawArgs.notificationId === 'string' ? rawArgs.notificationId.trim() : '';
    const markAll = rawArgs.all !== false && !notifId;
    const summary = markAll
      ? `تعليم جميع الإشعارات غير المقروءة (${unread.length}) كمقروءة.`
      : `تعليم الإشعار المحدد كمقروء.`;
    return {
      ok: true,
      toolName,
      pendingConfirmation: {
        id: makeActionId('ntf_read'),
        type: 'mark_notifications_read',
        title: 'تأكيد تعليم الإشعارات كمقروءة',
        summary,
        roleScope: scopeRole,
        payload: { notificationId: markAll ? '' : notifId, markAll },
      },
      summaryForModel: {
        status: 'awaiting_user_confirmation',
        message: 'تم عرض بطاقة تأكيد تعليم الإشعارات. لم تتغير حالتها بعد.',
        preview: summary,
      },
      groundedSourceNote: 'لم يتم التعديل بعد — بانتظار تأكيدك الصريح.',
    };
  }

  return {
    ok: false,
    toolName,
    summaryForModel: { error: 'هذه العملية غير مسموح بها أو غير مدعومة.' },
    groundedSourceNote: 'عملية مرفوضة لحماية الأمان.',
  };
}

/**
 * Executes a PendingConfirmationAction ONLY after explicit user button confirmation.
 * Awaits the real Firebase response and reports true success/failure honestly.
 */
export async function executeConfirmedAssistantAction(
  action: PendingConfirmationAction,
  runtime: AssistantReadToolRuntime,
  _signal: AbortSignal
): Promise<{ ok: boolean; message: string }> {
  const user = runtime.currentUser;
  const uid = user?.uid || '';

  if (!user || !uid) {
    return { ok: false, message: 'مطلوب تسجيل الدخول لإتمام هذا الإجراء.' };
  }
  if (!runtime.isOnline && action.type !== 'mark_notifications_read') {
    return { ok: false, message: 'لا يوجد اتصال بالإنترنت حالياً. يرجى المحاولة عند عودة الاتصال.' };
  }

  const p = action.payload || {};

  try {
    switch (action.type) {
      case 'create_trip_request': {
        if (user.role !== 'passenger') {
          return { ok: false, message: 'إرسال طلب رحلة متاح لحساب الراكب فقط.' };
        }
        const driverId = String(p.driverId || '');
        const drivers =
          runtime.approvedDrivers.length > 0 ? runtime.approvedDrivers : await fetchDrivers(false);
        const driver = drivers.find((d) => d.id === driverId || d.uid === String(p.driverUid || ''));
        if (!driver) {
          return { ok: false, message: 'تعذر العثور على السائق المحدد حالياً. يرجى المحاولة مجدداً.' };
        }
        const created = await createTripRequest(user, {
          driver,
          originAreaId: String(p.originAreaId || ''),
          originAreaName: String(p.originAreaName || ''),
          originLabel: String(p.originLabel || p.originAreaName || ''),
          originLat: Number(p.originLat || 12.7855),
          originLng: Number(p.originLng || 45.0187),
          destinationAreaId: String(p.destinationAreaId || ''),
          destinationAreaName: String(p.destinationAreaName || ''),
          destinationLabel: String(p.destinationLabel || p.destinationAreaName || ''),
          destinationLat: Number(p.destinationLat || 12.82),
          destinationLng: Number(p.destinationLng || 45.02),
          distanceKm: Number(p.distanceKm || 1),
          passengersCount: Math.max(1, Number(p.passengersCount || 1)),
          estimatedFareYer: Math.max(0, Number(p.estimatedFareYer || 0)),
          pricingRuleId: String(p.pricingRuleId || ''),
          pricingSource: p.pricingSource === 'official' ? 'official' : 'estimated',
          passengerNote: String(p.passengerNote || ''),
        });
        return {
          ok: true,
          message: `تم إرسال طلب الرحلة بنجاح (${created.originAreaName} ← ${created.destinationAreaName}) وهو الآن بانتظار موافقة السائق.`,
        };
      }

      case 'cancel_trip_request': {
        if (user.role !== 'passenger') {
          return { ok: false, message: 'إلغاء الطلب متاح لحساب الراكب فقط.' };
        }
        const reqId = String(p.requestId || '');
        const requests = await oneShotSubscribe<TripRequestRecord[]>(
          (onData, onErr) => subscribePassengerTripRequests(uid, onData, onErr),
          []
        );
        const req = requests.find((r) => r.id === reqId && r.passengerUid === uid);
        if (!req) {
          return { ok: false, message: 'لم يعد هذا الطلب موجوداً أو لا تملك صلاحية إلغائه.' };
        }
        await passengerCancelTripRequest(user, req, String(p.reason || 'تم الإلغاء من قِبل الراكب'));
        return { ok: true, message: 'تم إلغاء طلب الرحلة بنجاح في قاعدة البيانات.' };
      }

      case 'book_shared_seat': {
        if (user.role !== 'passenger') {
          return { ok: false, message: 'حجز المقعد متاح لحساب الراكب فقط.' };
        }
        const res = await bookSeatAtomically({
          routeId: String(p.routeId || ''),
          seatNumber: Number(p.seatNumber || 1),
          user,
          pickupNote: String(p.pickupNote || ''),
        });
        return {
          ok: true,
          message: `تم حجز المقعد رقم ${res.seatNumber} بنجاح وتثبيته على الخادم.`,
        };
      }

      case 'cancel_shared_booking': {
        if (user.role !== 'passenger') {
          return { ok: false, message: 'إلغاء الحجز متاح لحساب الراكب فقط.' };
        }
        await cancelPassengerBookingAtomically({
          routeId: String(p.routeId || ''),
          user,
          reason: String(p.reason || 'إلغاء من قِبل الراكب'),
        });
        return { ok: true, message: 'تم إلغاء حجز المقعد بنجاح.' };
      }

      case 'create_complaint': {
        const created = await createComplaint(user, {
          category: parseComplaintCategory(p.category),
          priority: parseComplaintPriority(p.priority),
          subject: String(p.subject || ''),
          description: String(p.description || ''),
        });
        return {
          ok: true,
          message: `تم تسجيل شكواك بنجاح برقم متابعة: ${created.complaintCode || created.id}.`,
        };
      }

      case 'driver_toggle_availability': {
        if (user.role !== 'driver') {
          return { ok: false, message: 'تغيير حالة التوفر متاح لحساب السائق فقط.' };
        }
        const drv = runtime.myDriverRecord || (await fetchMyDriverApplication(uid));
        if (!drv) {
          return { ok: false, message: 'تعذر العثور على ملف السائق الخاص بك.' };
        }
        const status =
          p.availabilityStatus === 'available' || p.availabilityStatus === 'busy'
            ? p.availabilityStatus
            : 'offline';
        await toggleDriverAvailability(drv, status);
        return {
          ok: true,
          message: `تم تحديث حالة التوفر بنجاح إلى: ${availabilityLabelAr(status)}.`,
        };
      }

      case 'driver_update_default_price': {
        if (user.role !== 'driver') {
          return { ok: false, message: 'تعديل السعر الافتراضي متاح لحساب السائق فقط.' };
        }
        const drv = runtime.myDriverRecord || (await fetchMyDriverApplication(uid));
        if (!drv) {
          return { ok: false, message: 'تعذر العثور على ملف السائق الخاص بك.' };
        }
        const updated = await updateDriverDefaultPrice(user, drv, p.priceYer);
        return {
          ok: true,
          message: `تم تحديث السعر الافتراضي بنجاح إلى ${formatYer(updated.defaultPrice || Number(p.priceYer))}.`,
        };
      }

      case 'driver_accept_request': {
        if (user.role !== 'driver') {
          return { ok: false, message: 'قبول الطلب متاح لحساب السائق فقط.' };
        }
        const requests = await oneShotSubscribe<TripRequestRecord[]>(
          (onData, onErr) => subscribeDriverTripRequests(uid, onData, onErr),
          []
        );
        const req = requests.find((r) => r.id === String(p.requestId || ''));
        if (!req) {
          return { ok: false, message: 'لم يعد الطلب متاحاً أو تم تحديث حالته مسبقاً.' };
        }
        await driverAcceptTripRequest(
          user,
          req,
          Number(p.proposedFareYer || req.estimatedFareYer),
          String(p.note || '')
        );
        return { ok: true, message: 'تم قبول طلب الرحلة بنجاح وإبلاغ الراكب.' };
      }

      case 'driver_reject_request': {
        if (user.role !== 'driver') {
          return { ok: false, message: 'رفض الطلب متاح لحساب السائق فقط.' };
        }
        const requests = await oneShotSubscribe<TripRequestRecord[]>(
          (onData, onErr) => subscribeDriverTripRequests(uid, onData, onErr),
          []
        );
        const req = requests.find((r) => r.id === String(p.requestId || ''));
        if (!req) {
          return { ok: false, message: 'لم يعد الطلب متاحاً أو تم تحديث حالته مسبقاً.' };
        }
        await driverRejectTripRequest(user, req, String(p.reason || 'غير متاح حالياً'));
        return { ok: true, message: 'تم رفض طلب الرحلة بنجاح.' };
      }

      case 'mark_notifications_read': {
        const notifId = String(p.notificationId || '');
        if (notifId && !p.markAll) {
          const target = runtime.notifications.find((n) => n.id === notifId);
          if (!target) {
            return { ok: false, message: 'تعذر العثور على الإشعار المحدد.' };
          }
          await markNotificationRead(user, target);
          return { ok: true, message: 'تم تعليم الإشعار كمقروء بنجاح.' };
        }
        await markAllNotificationsRead(user, runtime.notifications);
        return { ok: true, message: 'تم تعليم جميع الإشعارات كمقروءة بنجاح.' };
      }

      case 'book_trip':
      case 'cancel_trip':
      case 'toggle_availability':
      case 'update_driver_price':
      case 'accept_request':
      case 'admin_dispatch':
        return {
          ok: false,
          message:
            'هذه البطاقة بصيغة قديمة وغير مربوطة بالمسار الفعلي للحجز أو التنفيذ. يرجى إعادة إرسال طلبك (مثل: «احجز لي من كريتر إلى المنصورة») لتوليد بطاقة تأكيد موثقة ومربوطة بالخادم.',
        };

      default:
        return { ok: false, message: 'هذا الإجراء غير مدعوم حالياً.' };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    return {
      ok: false,
      message: msg || 'تعذر تنفيذ العملية على الخادم. يرجى المحاولة لاحقاً.',
    };
  }
}

export const SUPPORTED_CONFIRMATION_ACTION_TYPES = new Set<string>([
  'create_trip_request',
  'cancel_trip_request',
  'book_shared_seat',
  'cancel_shared_booking',
  'create_complaint',
  'driver_toggle_availability',
  'driver_update_default_price',
  'driver_accept_request',
  'driver_reject_request',
  'mark_notifications_read',
]);
