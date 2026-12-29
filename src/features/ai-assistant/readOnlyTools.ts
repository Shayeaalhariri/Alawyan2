import {
  fetchAreaPlaces,
  fetchAreas,
  fetchMyLastLocation,
  getEffectivePlacesForArea,
} from '../../services/areaLocationService';
import {
  evaluateDriverLocationFreshness,
  fetchRoutes,
  fetchSharedDriverLocations,
  rankDriversForPassenger,
} from '../../services/busLocationService';
import { subscribeMyConversations } from '../../services/chatService';
import {
  fetchAllComplaintsForStaff,
  subscribeMyComplaints,
} from '../../services/complaintService';
import { fetchDrivers, fetchMyDriverApplication } from '../../services/driverService';
import { fetchPricingRules, resolveOfficialFare } from '../../services/pricingService';
import { fetchAllSchedulesForStaff } from '../../services/scheduleService';
import { subscribeSharedRoutes } from '../../services/sharedRouteService';
import {
  fetchAllTripRequestsForStaff,
  fetchAllTripsForStaff,
  subscribeDriverTripRequests,
  subscribeDriverTrips,
  subscribePassengerTripRequests,
  subscribePassengerTrips,
} from '../../services/tripService';
import type {
  AdenArea,
  AreaPlace,
  ComplaintRecord,
  ConversationRecord,
  DriverLocationRecord,
  DriverRecord,
  ModeratorRecord,
  NotificationRecord,
  PricingRule,
  TripRecord,
  TripRequestRecord,
  TripScheduleRecord,
  UserLocationRecord,
  UserProfile,
  VehicleType,
} from '../../types';
import type { SharedRouteRecord } from '../../types/sharedRoute';

export type AssistantCard =
  | {
      kind: 'driver';
      id: string;
      driverCode: string;
      displayLabel: string;
      vehicleLabel: string;
      plateNumber: string;
      areaName: string;
      availabilityStatus: 'available' | 'busy' | 'offline';
      distanceKm: number | null;
      freshnessLabel: string;
      seatCapacity: number;
      ratingAvg: number;
      ratingCount: number;
      routeSummary: string;
      estimatedFareYer: number | null;
      isStaffView: boolean;
      phoneForStaff?: string;
    }
  | {
      kind: 'shared_route';
      id: string;
      title: string;
      originAreaName: string;
      destinationAreaName: string;
      departureTime: string;
      roadDistanceKm: number | null;
      estimatedDurationMin: number | null;
      pricePerSeatHint: number | null;
      seatCapacity: number;
      bookableSeatsCount: number;
      bookedSeatsCount: number;
      availableSeatsCount: number;
      status: string;
      statusLabel: string;
      vehicleLabel: string;
      driverCode: string;
    }
  | {
      kind: 'pricing';
      id: string;
      originAreaName: string;
      destinationAreaName: string;
      vehicleLabel: string;
      fareYer: number;
      minFareYer: number | null;
      maxFareYer: number | null;
      estimatedMinutes: number | null;
      pricingSource: 'official' | 'estimated';
      notes: string;
    }
  | {
      kind: 'trip_request';
      id: string;
      status: string;
      statusLabel: string;
      originAreaName: string;
      destinationAreaName: string;
      originLabel: string;
      destinationLabel: string;
      vehicleLabel: string;
      fareYer: number;
      passengersCount: number;
    }
  | {
      kind: 'trip';
      id: string;
      tripCode: string;
      status: string;
      statusLabel: string;
      originAreaName: string;
      destinationAreaName: string;
      fareYer: number;
      distanceKm: number;
      vehicleLabel: string;
      driverCode: string;
    }
  | {
      kind: 'schedule';
      id: string;
      scheduleCode: string;
      status: string;
      statusLabel: string;
      originAreaName: string;
      destinationAreaName: string;
      scheduledAtLabel: string;
      estimatedFareYer: number;
      passengersCount: number;
      isOpenRequest: boolean;
    }
  | {
      kind: 'notification';
      id: string;
      title: string;
      body: string;
      isRead: boolean;
      createdAtLabel: string;
    }
  | {
      kind: 'conversation';
      id: string;
      counterpartLabel: string;
      lastMessagePreview: string;
      unreadCount: number;
      lastMessageAtLabel: string;
    }
  | {
      kind: 'complaint';
      id: string;
      complaintCode: string;
      subject: string;
      status: string;
      statusLabel: string;
      resolutionNote: string;
    };

export interface AssistantReadToolRuntime {
  currentUser: UserProfile | null;
  moderatorRecord: ModeratorRecord | null;
  myDriverRecord: DriverRecord | null;
  isOnline: boolean;
  areas: AdenArea[];
  areaPlaces: AreaPlace[];
  pricingRules: PricingRule[];
  approvedDrivers: DriverRecord[];
  notifications: NotificationRecord[];
  conversations: ConversationRecord[];
  mySchedules: TripScheduleRecord[];
  driverAssignedSchedules: TripScheduleRecord[];
  openSchedules: TripScheduleRecord[];
  activeSection?: string;
}

export interface AssistantReadToolResult {
  ok: boolean;
  toolName: string;
  summaryForModel: Record<string, unknown>;
  cards: AssistantCard[];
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

function vehicleLabelAr(v: VehicleType | 'all' | string): string {
  switch (v) {
    case 'taxi':
      return 'سيارة / تاكسي';
    case 'bus_micro':
      return 'ميكروباص';
    case 'bus_coaster':
      return 'باص كوستر';
    case 'van':
      return 'فان';
    case 'all':
      return 'جميع المركبات';
    default:
      return v || 'مركبة';
  }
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

function statusLabelAr(status: string): string {
  const map: Record<string, string> = {
    pending_driver: 'بانتظار السائق',
    accepted_by_driver: 'مقبول من السائق',
    rejected_by_driver: 'مرفوض',
    cancelled_by_passenger: 'ملغى من الراكب',
    expired: 'منتهي',
    confirmed: 'مؤكدة',
    driver_en_route: 'السائق في الطريق',
    in_progress: 'جارية الآن',
    completed: 'مكتملة',
    cancelled: 'ملغاة',
    open: 'مفتوح',
    scheduled: 'مجدول',
    awaiting_driver: 'بانتظار سائق',
    active: 'نشطة',
    full: 'مكتملة المقاعد',
    departed: 'انطلقت',
    in_review: 'قيد المراجعة',
    resolved: 'تم الحل',
    closed: 'مغلقة',
    pending: 'معلّقة',
  };
  return map[status] || status;
}

function formatDateLabelAr(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' });
  }
  const ts = raw as { toDate?: () => Date };
  if (typeof ts?.toDate === 'function') {
    return ts.toDate().toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' });
  }
  return '';
}

function resolveStaffContext(runtime: AssistantReadToolRuntime): {
  isSuperAdmin: boolean;
  isActiveModerator: boolean;
  perms: Set<string>;
} {
  const user = runtime.currentUser;
  if (!user || user.status !== 'active') {
    return { isSuperAdmin: false, isActiveModerator: false, perms: new Set() };
  }
  if (user.role === 'super_admin') {
    return { isSuperAdmin: true, isActiveModerator: false, perms: new Set(['*']) };
  }
  const mod = runtime.moderatorRecord;
  if (
    user.role === 'moderator' &&
    mod &&
    mod.uid === user.uid &&
    mod.status === 'active' &&
    Array.isArray(mod.permissions)
  ) {
    return {
      isSuperAdmin: false,
      isActiveModerator: true,
      perms: new Set(mod.permissions),
    };
  }
  return { isSuperAdmin: false, isActiveModerator: false, perms: new Set() };
}

function matchAreaByNameOrId(areas: AdenArea[], queryRaw: unknown): AdenArea | undefined {
  if (typeof queryRaw !== 'string' || !queryRaw.trim()) return undefined;
  const q = normalizeArabicText(queryRaw);
  return (
    areas.find((a) => normalizeArabicText(a.id) === q) ||
    areas.find((a) => normalizeArabicText(a.name) === q) ||
    areas.find((a) => normalizeArabicText(a.name).includes(q) || q.includes(normalizeArabicText(a.name)))
  );
}

function calculateAvailableSeats(route: SharedRouteRecord): number {
  const bookable = Math.max(0, route.bookableSeatsCount || route.seatCapacity || 0);
  const booked = Math.max(0, route.bookedSeatsCount || 0);
  return Math.max(0, bookable - booked);
}

function freshnessLabelAr(status: string): string {
  switch (status) {
    case 'fresh':
      return 'موقع محدّث الآن';
    case 'recent':
      return 'موقع محدّث قريباً';
    case 'stale':
      return 'آخر موقع قديم نسبياً';
    default:
      return 'بدون GPS مباشر';
  }
}

export async function executeAssistantReadTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  runtime: AssistantReadToolRuntime
): Promise<AssistantReadToolResult> {
  const user = runtime.currentUser;
  const uid = user?.uid || '';
  const staff = resolveStaffContext(runtime);
  const isStaffView =
    staff.isSuperAdmin ||
    staff.perms.has('manage_drivers') ||
    staff.perms.has('approve_drivers') ||
    staff.perms.has('view_analytics');

  const safeAreas = runtime.areas.length > 0 ? runtime.areas : await fetchAreas().catch(() => []);

  // 1) Available drivers & proximity (strictly redacting PII for non-staff)
  if (toolName === 'get_available_drivers') {
    const originArea = matchAreaByNameOrId(safeAreas, rawArgs.originArea);
    const destArea = matchAreaByNameOrId(safeAreas, rawArgs.destinationArea);
    const vehicleType = parseVehicleType(rawArgs.vehicleType);
    const onlyAvailable = rawArgs.onlyAvailable !== false;

    const [drivers, locations, myLocation] = await Promise.all([
      (isStaffView
        ? fetchDrivers(true, { role: user?.role }).catch(() => runtime.approvedDrivers)
        : runtime.approvedDrivers.length > 0
        ? Promise.resolve(runtime.approvedDrivers)
        : fetchDrivers(false).catch(() => [])) as Promise<DriverRecord[]>,
      fetchSharedDriverLocations().catch(() => [] as DriverLocationRecord[]),
      uid ? fetchMyLastLocation(uid).catch(() => null as UserLocationRecord | null) : Promise.resolve(null),
    ]);

    const approved = drivers.filter(
      (d) => d.approvalStatus === 'approved' && d.isActive !== false && d.isVisibleOnMap !== false
    );
    const filtered = approved.filter((d) => {
      if (onlyAvailable && d.availabilityStatus !== 'available') return false;
      if (vehicleType && d.vehicleType !== vehicleType) return false;
      return true;
    });

    const ranked = rankDriversForPassenger({
      drivers: filtered,
      locations,
      passengerOriginPoint:
        myLocation && Number.isFinite(myLocation.lat) && Number.isFinite(myLocation.lng)
          ? { lat: myLocation.lat, lng: myLocation.lng }
          : null,
      originAreaId: originArea?.id,
      destAreaId: destArea?.id,
      routeDistanceKm: null,
    });

    const top = ranked.slice(0, 6);
    const cards: AssistantCard[] = top.map((item) => {
      const drv = item.driver;
      const loc = item.location;
      const freshness = loc ? evaluateDriverLocationFreshness(loc) : 'missing';
      return {
        kind: 'driver',
        id: drv.id,
        driverCode: drv.driverCode || drv.id.slice(0, 8),
        displayLabel: isStaffView ? drv.fullName || drv.driverCode : `سائق ${drv.driverCode || 'معتمد'}`,
        vehicleLabel: vehicleLabelAr(drv.vehicleType),
        plateNumber: drv.plateNumber || '',
        areaName: drv.areaName || loc?.areaName || 'عدن',
        availabilityStatus: drv.availabilityStatus || 'offline',
        distanceKm: item.distanceKm !== null ? Number(item.distanceKm.toFixed(1)) : null,
        freshnessLabel: freshnessLabelAr(freshness),
        seatCapacity: drv.seatCapacity || 0,
        ratingAvg: Number(drv.ratingAvg || 0),
        ratingCount: Number(drv.ratingCount || 0),
        routeSummary: drv.routeSummary || '',
        estimatedFareYer: item.estimatedFareYer > 0 ? item.estimatedFareYer : null,
        isStaffView,
        phoneForStaff: isStaffView ? drv.phone || undefined : undefined,
      };
    });

    const totalAvailable = approved.filter((d) => d.availabilityStatus === 'available').length;
    const totalBusy = approved.filter((d) => d.availabilityStatus === 'busy').length;

    return {
      ok: true,
      toolName,
      summaryForModel: {
        totalApproved: approved.length,
        totalAvailable,
        totalBusy,
        matchedCount: ranked.length,
        usedSavedLocation: Boolean(myLocation),
        filterOrigin: originArea?.name || null,
        filterDestination: destArea?.name || null,
        filterVehicleType: vehicleType ? vehicleLabelAr(vehicleType) : null,
        drivers: cards.map((c) =>
          c.kind === 'driver'
            ? {
                code: c.driverCode,
                vehicle: c.vehicleLabel,
                area: c.areaName,
                status: c.availabilityStatus,
                distanceKm: c.distanceKm,
                seats: c.seatCapacity,
                rating: c.ratingAvg,
                ...(isStaffView ? { name: c.displayLabel } : {}),
              }
            : null
        ),
        privacyNote: isStaffView
          ? 'عرض إداري مصرح به.'
          : 'بيانات شخصية للسائقين مخفية تلقائياً لحماية الخصوصية.',
      },
      cards,
      groundedSourceNote: isStaffView
        ? 'المصدر: بيانات السائقين والمواقع الحية (صلاحية إدارة).'
        : 'المصدر: السائقون المعتمدون والمواقع العامة (بدون بيانات شخصية).',
    };
  }

  // 2) Areas, landmarks, transit routes, and live shared routes with seats
  if (toolName === 'get_areas_and_routes') {
    const originArea = matchAreaByNameOrId(safeAreas, rawArgs.originArea);
    const destArea = matchAreaByNameOrId(safeAreas, rawArgs.destinationArea);

    const [places, transitRoutes, sharedRoutes] = await Promise.all([
      runtime.areaPlaces.length > 0
        ? Promise.resolve(runtime.areaPlaces)
        : fetchAreaPlaces().catch(() => [] as AreaPlace[]),
      fetchRoutes().catch(() => []),
      uid
        ? oneShotSubscribe<SharedRouteRecord[]>(
            (onData, onErr) => subscribeSharedRoutes(onData, onErr),
            []
          )
        : Promise.resolve([] as SharedRouteRecord[]),
    ]);

    const filteredShared = sharedRoutes.filter((r) => {
      if (originArea && r.originAreaId !== originArea.id && r.destinationAreaId !== originArea.id) {
        return false;
      }
      if (destArea && r.destinationAreaId !== destArea.id && r.originAreaId !== destArea.id) {
        return false;
      }
      return true;
    });

    const cards: AssistantCard[] = filteredShared.slice(0, 6).map((r) => ({
      kind: 'shared_route',
      id: r.id,
      title: r.title || `${r.originAreaName} ← ${r.destinationAreaName}`,
      originAreaName: r.originAreaName,
      destinationAreaName: r.destinationAreaName,
      departureTime: formatDateLabelAr(r.departureTime) || r.departureTime || 'غير محدد',
      roadDistanceKm: r.roadDistanceKm,
      estimatedDurationMin: r.estimatedDurationMin,
      pricePerSeatHint: r.pricePerSeatHint,
      seatCapacity: r.seatCapacity || 0,
      bookableSeatsCount: r.bookableSeatsCount || r.seatCapacity || 0,
      bookedSeatsCount: r.bookedSeatsCount || 0,
      availableSeatsCount: calculateAvailableSeats(r),
      status: r.status,
      statusLabel: statusLabelAr(r.status),
      vehicleLabel: r.vehicleLabel || 'مركبة مشتركة',
      driverCode: r.driverCode || '',
    }));

    const samplePlaces = originArea
      ? getEffectivePlacesForArea(originArea.id, places).slice(0, 8).map((p) => p.name)
      : [];

    return {
      ok: true,
      toolName,
      summaryForModel: {
        areasCount: safeAreas.length,
        areas: safeAreas.map((a) => a.name),
        originLandmarks: samplePlaces,
        transitRoutesCount: transitRoutes.length,
        transitRoutes: transitRoutes.slice(0, 8).map((r) => ({
          name: r.name,
          from: r.originAreaName,
          to: r.destinationAreaName,
          distanceKm: r.distanceKm,
          minutes: r.estimatedMinutes,
          fareHint: r.baseFareHint,
        })),
        sharedRoutesCount: filteredShared.length,
        sharedRoutes: cards.map((c) =>
          c.kind === 'shared_route'
            ? {
                title: c.title,
                from: c.originAreaName,
                to: c.destinationAreaName,
                departure: c.departureTime,
                availableSeats: c.availableSeatsCount,
                totalSeats: c.bookableSeatsCount,
                pricePerSeat: c.pricePerSeatHint,
                status: c.statusLabel,
              }
            : null
        ),
      },
      cards,
      groundedSourceNote: 'المصدر: المناطق وخطوط السير والرحلات المشتركة الحية من Firestore.',
    };
  }

  // 3) Official / estimated pricing rules
  if (toolName === 'get_fare_estimate') {
    const originArea = matchAreaByNameOrId(safeAreas, rawArgs.originArea);
    const destArea = matchAreaByNameOrId(safeAreas, rawArgs.destinationArea);
    const vehicleType = parseVehicleType(rawArgs.vehicleType);
    const passengersCount = Math.max(1, Math.min(20, Number(rawArgs.passengersCount) || 1));

    const rules =
      runtime.pricingRules.length > 0
        ? runtime.pricingRules
        : await fetchPricingRules(true).catch(() => [] as PricingRule[]);

    if (!originArea || !destArea) {
      return {
        ok: true,
        toolName,
        summaryForModel: {
          missingRoute: true,
          knownAreas: safeAreas.map((a) => a.name),
          originMatched: originArea?.name || null,
          destinationMatched: destArea?.name || null,
          instruction: 'اسأل سؤالاً واحداً محدداً لمعرفة منطقة الانطلاق أو الوجهة المفقودة.',
        },
        cards: [],
        groundedSourceNote: 'المصدر: دليل المناطق والتسعيرة الرسمية.',
      };
    }

    const typesToCheck: VehicleType[] = vehicleType
      ? [vehicleType]
      : ['bus_micro', 'taxi', 'van', 'bus_coaster'];

    const cards: AssistantCard[] = typesToCheck.map((vt) => {
      const res = resolveOfficialFare({
        pricingRules: rules,
        originAreaId: originArea.id,
        destinationAreaId: destArea.id,
        vehicleType: vt,
        distanceKm: null,
        passengersCount,
      });
      return {
        kind: 'pricing',
        id: `${res.pricingRuleId || 'est'}_${vt}`,
        originAreaName: originArea.name,
        destinationAreaName: destArea.name,
        vehicleLabel: vehicleLabelAr(vt),
        fareYer: res.fareYer,
        minFareYer: res.matchedRule ? res.matchedRule.minFareYer : null,
        maxFareYer: res.matchedRule ? res.matchedRule.maxFareYer : null,
        estimatedMinutes: res.estimatedMinutes || null,
        pricingSource: res.pricingSource,
        notes: res.matchedRule?.notes || '',
      };
    });

    return {
      ok: true,
      toolName,
      summaryForModel: {
        origin: originArea.name,
        destination: destArea.name,
        passengersCount,
        quotes: cards.map((c) =>
          c.kind === 'pricing'
            ? {
                vehicle: c.vehicleLabel,
                fareYer: c.fareYer,
                source: c.pricingSource,
                minFareYer: c.minFareYer,
                maxFareYer: c.maxFareYer,
                estimatedMinutes: c.estimatedMinutes,
              }
            : null
        ),
      },
      cards,
      groundedSourceNote: 'المصدر: جدول التسعيرة المعتمدة في منصة «على وين».',
    };
  }

  // 4) My trips & requests (strictly role-scoped)
  if (toolName === 'get_my_trips_and_requests') {
    if (!uid) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'المستخدم غير مسجل الدخول.' },
        cards: [],
        groundedSourceNote: 'يتطلب تسجيل الدخول لعرض الرحلات والطلبات.',
      };
    }

    const canStaffTrips =
      staff.isSuperAdmin || staff.perms.has('view_analytics') || staff.perms.has('view_reports');

    let trips: TripRecord[] = [];
    let requests: TripRequestRecord[] = [];

    if (canStaffTrips) {
      [trips, requests] = await Promise.all([
        fetchAllTripsForStaff().catch(() => []),
        fetchAllTripRequestsForStaff().catch(() => []),
      ]);
    } else if (user?.role === 'driver') {
      [trips, requests] = await Promise.all([
        oneShotSubscribe<TripRecord[]>(
          (onData, onErr) => subscribeDriverTrips(uid, onData, onErr),
          []
        ),
        oneShotSubscribe<TripRequestRecord[]>(
          (onData, onErr) => subscribeDriverTripRequests(uid, onData, onErr),
          []
        ),
      ]);
    } else {
      [trips, requests] = await Promise.all([
        oneShotSubscribe<TripRecord[]>(
          (onData, onErr) => subscribePassengerTrips(uid, onData, onErr),
          []
        ),
        oneShotSubscribe<TripRequestRecord[]>(
          (onData, onErr) => subscribePassengerTripRequests(uid, onData, onErr),
          []
        ),
      ]);
    }

    const requestCards: AssistantCard[] = requests.slice(0, 4).map((r) => ({
      kind: 'trip_request',
      id: r.id,
      status: r.status,
      statusLabel: statusLabelAr(r.status),
      originAreaName: r.originAreaName,
      destinationAreaName: r.destinationAreaName,
      originLabel: r.originLabel,
      destinationLabel: r.destinationLabel,
      vehicleLabel: vehicleLabelAr(r.vehicleType),
      fareYer: r.agreedFareYer > 0 ? r.agreedFareYer : r.proposedFareYer > 0 ? r.proposedFareYer : r.estimatedFareYer,
      passengersCount: r.passengersCount || 1,
    }));

    const tripCards: AssistantCard[] = trips.slice(0, 4).map((t) => ({
      kind: 'trip',
      id: t.id,
      tripCode: t.tripCode || t.id.slice(0, 8),
      status: t.status,
      statusLabel: statusLabelAr(t.status),
      originAreaName: t.originAreaName,
      destinationAreaName: t.destinationAreaName,
      fareYer: t.fareYer || 0,
      distanceKm: t.distanceKm || 0,
      vehicleLabel: vehicleLabelAr(t.vehicleType),
      driverCode: t.driverCode || '',
    }));

    return {
      ok: true,
      toolName,
      summaryForModel: {
        scope: canStaffTrips ? 'staff' : user?.role || 'passenger',
        totalTrips: trips.length,
        totalRequests: requests.length,
        activeTrips: trips.filter(
          (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
        ).length,
        openRequests: requests.filter(
          (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
        ).length,
        recentRequests: requestCards.map((c) =>
          c.kind === 'trip_request'
            ? { id: c.id, status: c.statusLabel, from: c.originAreaName, to: c.destinationAreaName, fareYer: c.fareYer }
            : null
        ),
        recentTrips: tripCards.map((c) =>
          c.kind === 'trip'
            ? { code: c.tripCode, status: c.statusLabel, from: c.originAreaName, to: c.destinationAreaName, fareYer: c.fareYer }
            : null
        ),
      },
      cards: [...requestCards, ...tripCards],
      groundedSourceNote: canStaffTrips
        ? 'المصدر: سجلات الرحلات والطلبات (صلاحية إدارة).'
        : 'المصدر: رحلاتك وطلباتك الخاصة من Firestore فقط.',
    };
  }

  // 5) Scheduled trips (role-scoped)
  if (toolName === 'get_my_schedules') {
    if (!uid) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'المستخدم غير مسجل الدخول.' },
        cards: [],
        groundedSourceNote: 'يتطلب تسجيل الدخول لعرض الرحلات المجدولة.',
      };
    }

    const canStaffSchedules = staff.isSuperAdmin || staff.perms.has('view_analytics');
    let list: TripScheduleRecord[] = [];
    if (canStaffSchedules) {
      list = await fetchAllSchedulesForStaff().catch(() => runtime.mySchedules);
    } else if (user?.role === 'driver') {
      list = [...runtime.driverAssignedSchedules, ...runtime.openSchedules];
    } else {
      list = runtime.mySchedules;
    }

    const cards: AssistantCard[] = list.slice(0, 6).map((s) => ({
      kind: 'schedule',
      id: s.id,
      scheduleCode: s.scheduleCode || s.id.slice(0, 8),
      status: s.status,
      statusLabel: statusLabelAr(s.status),
      originAreaName: s.originAreaName,
      destinationAreaName: s.destinationAreaName,
      scheduledAtLabel: formatDateLabelAr(s.scheduledAt) || 'غير محدد',
      estimatedFareYer: s.proposedFareYer > 0 ? s.proposedFareYer : s.estimatedFareYer || 0,
      passengersCount: s.passengersCount || 1,
      isOpenRequest: Boolean(s.isOpenRequest),
    }));

    return {
      ok: true,
      toolName,
      summaryForModel: {
        count: list.length,
        schedules: cards.map((c) =>
          c.kind === 'schedule'
            ? {
                code: c.scheduleCode,
                status: c.statusLabel,
                from: c.originAreaName,
                to: c.destinationAreaName,
                scheduledAt: c.scheduledAtLabel,
                fareYer: c.estimatedFareYer,
              }
            : null
        ),
      },
      cards,
      groundedSourceNote: 'المصدر: الرحلات المجدولة المرتبطة بحسابك.',
    };
  }

  // 6) Notifications & Conversations (strictly user's own)
  if (toolName === 'get_my_notifications_and_chats') {
    if (!uid) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'المستخدم غير مسجل الدخول.' },
        cards: [],
        groundedSourceNote: 'يتطلب تسجيل الدخول لعرض الإشعارات والمحادثات.',
      };
    }

    const notifs = runtime.notifications.slice(0, 5);
    const convs =
      runtime.conversations.length > 0
        ? runtime.conversations
        : await oneShotSubscribe<ConversationRecord[]>(
            (onData, onErr) => subscribeMyConversations(uid, onData, onErr),
            []
          );

    const notifCards: AssistantCard[] = notifs.slice(0, 4).map((n) => ({
      kind: 'notification',
      id: n.id,
      title: n.title,
      body: n.body,
      isRead: Boolean(n.isRead),
      createdAtLabel: formatDateLabelAr(n.createdAt),
    }));

    const convCards: AssistantCard[] = convs.slice(0, 4).map((c) => {
      const isDriverSide = c.driverUid === uid;
      return {
        kind: 'conversation',
        id: c.id,
        counterpartLabel: isDriverSide ? c.passengerName || 'راكب' : c.driverCode || c.driverName || 'سائق',
        lastMessagePreview: c.lastMessagePreview || 'بدون نص',
        unreadCount: isDriverSide ? c.unreadByDriver || 0 : c.unreadByPassenger || 0,
        lastMessageAtLabel: formatDateLabelAr(c.lastMessageAt),
      };
    });

    return {
      ok: true,
      toolName,
      summaryForModel: {
        unreadNotifications: runtime.notifications.filter((n) => !n.isRead).length,
        notificationsCount: runtime.notifications.length,
        conversationsCount: convs.length,
        unreadMessagesTotal: convs.reduce(
          (sum, c) => sum + (c.driverUid === uid ? c.unreadByDriver || 0 : c.unreadByPassenger || 0),
          0
        ),
        recentNotifications: notifCards.map((c) =>
          c.kind === 'notification' ? { title: c.title, isRead: c.isRead } : null
        ),
        recentConversations: convCards.map((c) =>
          c.kind === 'conversation'
            ? { with: c.counterpartLabel, unread: c.unreadCount, preview: c.lastMessagePreview }
            : null
        ),
      },
      cards: [...notifCards, ...convCards],
      groundedSourceNote: 'المصدر: إشعاراتك ومحادثاتك الخاصة فقط.',
    };
  }

  // 7) Complaints (own only unless authorized staff)
  if (toolName === 'get_my_complaints') {
    if (!uid) {
      return {
        ok: false,
        toolName,
        summaryForModel: { error: 'المستخدم غير مسجل الدخول.' },
        cards: [],
        groundedSourceNote: 'يتطلب تسجيل الدخول لعرض الشكاوى.',
      };
    }

    const canStaffComplaints =
      staff.isSuperAdmin || staff.perms.has('review_complaints') || staff.perms.has('view_reports');

    const complaints = canStaffComplaints
      ? await fetchAllComplaintsForStaff().catch(() => [] as ComplaintRecord[])
      : await oneShotSubscribe<ComplaintRecord[]>(
          (onData, onErr) => subscribeMyComplaints(uid, onData, onErr),
          []
        );

    const cards: AssistantCard[] = complaints.slice(0, 5).map((c) => ({
      kind: 'complaint',
      id: c.id,
      complaintCode: c.complaintCode || c.id.slice(0, 8),
      subject: c.subject,
      status: c.status,
      statusLabel: statusLabelAr(c.status),
      resolutionNote: c.resolutionNote || '',
    }));

    return {
      ok: true,
      toolName,
      summaryForModel: {
        scope: canStaffComplaints ? 'staff' : 'own',
        count: complaints.length,
        complaints: cards.map((c) =>
          c.kind === 'complaint'
            ? { code: c.complaintCode, subject: c.subject, status: c.statusLabel }
            : null
        ),
      },
      cards,
      groundedSourceNote: canStaffComplaints
        ? 'المصدر: سجل الشكاوى (صلاحية إدارة).'
        : 'المصدر: الشكاوى المقدمة من حسابك فقط.',
    };
  }

  // 8) Operational admin summary (strictly denied for passengers & drivers)
  if (toolName === 'get_platform_summary') {
    if (!isStaffView) {
      return {
        ok: false,
        toolName,
        summaryForModel: {
          denied: true,
          error: 'هذه الإحصائيات الإدارية مخصّصة لحسابات الإدارة والمشرفين المخولين فقط.',
        },
        cards: [],
        groundedSourceNote: 'تم رفض الوصول حمايةً لخصوصية البيانات الإدارية.',
      };
    }

    const [drivers, trips, requests, schedules] = await Promise.all([
      fetchDrivers(true, { role: user?.role }).catch(() => [] as DriverRecord[]),
      fetchAllTripsForStaff().catch(() => [] as TripRecord[]),
      fetchAllTripRequestsForStaff().catch(() => [] as TripRequestRecord[]),
      fetchAllSchedulesForStaff().catch(() => [] as TripScheduleRecord[]),
    ]);

    return {
      ok: true,
      toolName,
      summaryForModel: {
        totalDrivers: drivers.length,
        approvedDrivers: drivers.filter((d) => d.approvalStatus === 'approved').length,
        availableDrivers: drivers.filter(
          (d) => d.approvalStatus === 'approved' && d.availabilityStatus === 'available'
        ).length,
        pendingDriverApplications: drivers.filter(
          (d) => d.approvalStatus === 'pending_review' || d.approvalStatus === 'needs_completion'
        ).length,
        activeTrips: trips.filter(
          (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
        ).length,
        completedTrips: trips.filter((t) => t.status === 'completed').length,
        openRequests: requests.filter(
          (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
        ).length,
        scheduledTrips: schedules.length,
      },
      cards: [],
      groundedSourceNote: 'المصدر: ملخص التشغيل الحي (صلاحية إدارة مخوّلة).',
    };
  }

  // 9) Driver own record helper (safe fallback if needed)
  if (toolName === 'get_my_driver_status' && user?.role === 'driver' && uid) {
    const drv = runtime.myDriverRecord || (await fetchMyDriverApplication(uid).catch(() => null));
    if (!drv) {
      return {
        ok: true,
        toolName,
        summaryForModel: { hasDriverProfile: false },
        cards: [],
        groundedSourceNote: 'لا يوجد ملف سائق مرتبط بهذا الحساب حالياً.',
      };
    }
    const card: AssistantCard = {
      kind: 'driver',
      id: drv.id,
      driverCode: drv.driverCode || '',
      displayLabel: drv.fullName || drv.driverCode,
      vehicleLabel: vehicleLabelAr(drv.vehicleType),
      plateNumber: drv.plateNumber || '',
      areaName: drv.areaName || '',
      availabilityStatus: drv.availabilityStatus || 'offline',
      distanceKm: null,
      freshnessLabel: drv.approvalStatus === 'approved' ? 'معتمد' : statusLabelAr(drv.approvalStatus),
      seatCapacity: drv.seatCapacity || 0,
      ratingAvg: drv.ratingAvg || 0,
      ratingCount: drv.ratingCount || 0,
      routeSummary: drv.routeSummary || '',
      estimatedFareYer: drv.defaultPrice || null,
      isStaffView: true,
    };
    return {
      ok: true,
      toolName,
      summaryForModel: {
        hasDriverProfile: true,
        approvalStatus: drv.approvalStatus,
        availabilityStatus: drv.availabilityStatus,
        defaultPriceYer: drv.defaultPrice || null,
        is24Hours: drv.is24Hours !== false,
        availableFrom: drv.availableFrom || '',
        availableTo: drv.availableTo || '',
        areaName: drv.areaName || '',
      },
      cards: [card],
      groundedSourceNote: 'المصدر: ملف السائق الخاص بك.',
    };
  }

  return {
    ok: false,
    toolName,
    summaryForModel: { error: `أداة غير متاحة في المرحلة الحالية: ${toolName}` },
    cards: [],
    groundedSourceNote: 'أداة قراءة غير معروفة.',
  };
}
