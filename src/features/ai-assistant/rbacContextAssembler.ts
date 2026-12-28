import type {
  DriverRecord,
  PricingRule,
  TripRecord,
  TripRequestRecord,
} from '../../types';
import type {
  AdminScopedContext,
  AssistantScopeRole,
  DriverAssignedRequestSummary,
  DriverScopedContext,
  PassengerPublishedPricingSummary,
  PassengerScopedContext,
  PassengerZoneAvailability,
  RawAssistantContextInput,
  ScopedAssistantContext,
} from './types';

const DEFAULT_CONTEXT_TIMEOUT_MS = 4500;

export function resolveAssistantScopeRole(
  input: Pick<RawAssistantContextInput, 'currentUser' | 'moderatorRecord'>
): AssistantScopeRole {
  const user = input.currentUser;
  if (!user || !user.uid || user.status !== 'active') {
    return 'passenger';
  }
  const role = user.role;
  if (role === 'super_admin') return 'admin';
  if (
    role === 'moderator' &&
    input.moderatorRecord?.status === 'active' &&
    input.moderatorRecord.uid === user.uid &&
    Array.isArray(input.moderatorRecord.permissions) &&
    input.moderatorRecord.permissions.length > 0
  ) {
    return 'admin';
  }
  if (role === 'driver') return 'driver';
  return 'passenger';
}

function toSafePricingSummary(rule: PricingRule): PassengerPublishedPricingSummary {
  return {
    id: rule.id,
    originAreaId: rule.originAreaId,
    originAreaName: rule.originAreaName,
    destinationAreaId: rule.destinationAreaId,
    destinationAreaName: rule.destinationAreaName,
    vehicleType: rule.vehicleType,
    baseFareYer: rule.baseFareYer,
    perKmYer: rule.perKmYer,
    minFareYer: rule.minFareYer,
    maxFareYer: rule.maxFareYer,
    estimatedMinutes: rule.estimatedMinutes,
    notes: rule.notes || '',
  };
}

function formatTripTimestamp(raw: unknown): string {
  if (!raw) return 'غير محدد';
  if (typeof raw === 'string') {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? raw : d.toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' });
  }
  const ts = raw as { toDate?: () => Date };
  if (typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' });
  }
  return 'غير محدد';
}

function buildZoneAvailability(
  drivers: DriverRecord[]
): PassengerScopedContext['zoneAvailability'] {
  // Explicitly strip all driver PII: emit aggregate zone counts ONLY.
  const approvedOnline = drivers.filter(
    (d) =>
      d.approvalStatus === 'approved' &&
      d.isActive === true &&
      d.isVisibleOnMap !== false &&
      d.availabilityStatus !== 'offline'
  );

  const areaMap = new Map<string, PassengerZoneAvailability>();
  let totalAvailable = 0;
  let totalBusy = 0;

  for (const drv of approvedOnline) {
    const areaId = drv.areaId || 'unknown';
    const areaName = drv.areaName || 'غير محددة';
    const prev = areaMap.get(areaId) || {
      areaId,
      areaName,
      availableCount: 0,
      busyCount: 0,
    };
    if (drv.availabilityStatus === 'available') {
      prev.availableCount += 1;
      totalAvailable += 1;
    } else if (drv.availabilityStatus === 'busy') {
      prev.busyCount += 1;
      totalBusy += 1;
    }
    areaMap.set(areaId, prev);
  }

  return {
    totalApprovedOnline: approvedOnline.length,
    totalAvailable,
    totalBusy,
    byArea: Array.from(areaMap.values()).sort(
      (a, b) => b.availableCount - a.availableCount
    ),
  };
}

function toDriverRequestSummary(
  req: TripRequestRecord,
  isAssignedToMe: boolean
): DriverAssignedRequestSummary {
  return {
    id: req.id,
    status: req.status,
    originAreaName: req.originAreaName,
    destinationAreaName: req.destinationAreaName,
    originLabel: req.originLabel,
    destinationLabel: req.destinationLabel,
    passengersCount: req.passengersCount,
    estimatedFareYer: req.estimatedFareYer,
    proposedFareYer: req.proposedFareYer,
    agreedFareYer: req.agreedFareYer,
    isAssignedToMe,
  };
}

/**
 * Pure RBAC Context Assembler (Zero Leakage):
 * - passenger: ONLY own trips/requests, published active pricing, aggregate zone availability (NO driver PII).
 * - driver: ONLY own config, own assigned/open requests, own trips/earnings summary (NO other drivers or admin stats).
 * - admin: ONLY operational aggregates & dispatch summaries allowed by the authenticated session.
 */
export function assembleScopedContext(
  input: RawAssistantContextInput
): ScopedAssistantContext {
  const scopeRole = resolveAssistantScopeRole(input);
  const ownerUid = input.currentUser?.uid ?? '';
  const isAuthenticated = Boolean(ownerUid);
  const assembledAt = new Date().toISOString();
  const areas = (input.areas ?? [])
    .filter((a) => a.isActive !== false)
    .map((a) => ({ id: a.id, name: a.name }));

  const activePricing = (input.pricingRules ?? [])
    .filter((r) => r.isActive !== false)
    .map(toSafePricingSummary);

  // 1) PASSENGER SCOPE — zero private driver PII
  if (scopeRole === 'passenger') {
    const ownTrips: TripRecord[] = ownerUid
      ? (input.trips ?? []).filter((t) => t.passengerUid === ownerUid)
      : [];
    const ownRequests: TripRequestRecord[] = ownerUid
      ? (input.tripRequests ?? []).filter((r) => r.passengerUid === ownerUid)
      : [];

    const activeStatuses: TripRecord['status'][] = ['confirmed', 'driver_en_route', 'in_progress'];
    const mapTrip = (t: TripRecord) => ({
      id: t.id,
      tripCode: t.tripCode,
      status: t.status,
      originAreaName: t.originAreaName,
      destinationAreaName: t.destinationAreaName,
      originLabel: t.originLabel,
      destinationLabel: t.destinationLabel,
      fareYer: t.fareYer,
      distanceKm: t.distanceKm,
      vehicleType: t.vehicleType,
      plateNumber: t.plateNumber,
      driverCode: t.driverCode,
      createdAtLabel: formatTripTimestamp(t.createdAt),
    });

    const ctx: PassengerScopedContext = {
      role: 'passenger',
      ownerUid,
      isAuthenticated,
      isOnline: input.isOnline,
      assembledAt,
      areas,
      activeTrips: ownTrips.filter((t) => activeStatuses.includes(t.status)).map(mapTrip),
      pastTrips: ownTrips.filter((t) => !activeStatuses.includes(t.status)).slice(0, 10).map(mapTrip),
      currentRequests: ownRequests.slice(0, 10).map((r) => ({
        id: r.id,
        status: r.status,
        originAreaName: r.originAreaName,
        destinationAreaName: r.destinationAreaName,
        originLabel: r.originLabel,
        destinationLabel: r.destinationLabel,
        estimatedFareYer: r.estimatedFareYer,
        agreedFareYer: r.agreedFareYer,
        vehicleType: r.vehicleType,
      })),
      publishedPricing: activePricing,
      zoneAvailability: buildZoneAvailability(input.drivers ?? []),
      availabilityFlags: {
        tripsLoaded: Boolean(input.flags?.tripsLoaded ?? input.trips),
        requestsLoaded: Boolean(input.flags?.requestsLoaded ?? input.tripRequests),
        pricingLoaded: Boolean(input.flags?.pricingLoaded ?? input.pricingRules),
        zonesLoaded: Boolean(input.flags?.zonesLoaded ?? input.drivers),
      },
    };
    return ctx;
  }

  // 2) DRIVER SCOPE — strictly own records only
  if (scopeRole === 'driver') {
    const ownDriver =
      input.myDriverRecord && input.myDriverRecord.uid === ownerUid
        ? input.myDriverRecord
        : null;
    const ownTrips: TripRecord[] = ownerUid
      ? (input.trips ?? []).filter((t) => t.driverUid === ownerUid)
      : [];
    const activeTrips = ownTrips.filter(
      (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
    );
    const completedTrips = ownTrips.filter((t) => t.status === 'completed');
    const cancelledTrips = ownTrips.filter((t) => t.status === 'cancelled');

    const totalRecordedFareYer = completedTrips.reduce(
      (sum, t) => sum + (Number.isFinite(t.fareYer) ? t.fareYer : 0),
      0
    );

    const assignedRequests = (input.tripRequests ?? [])
      .filter((r) => ownerUid && r.driverUid === ownerUid)
      .slice(0, 15)
      .map((r) => toDriverRequestSummary(r, true));

    const availableOpenRequests = (input.tripRequests ?? [])
      .filter((r) => r.status === 'pending_driver' && (!r.driverUid || r.driverUid === ownerUid))
      .slice(0, 15)
      .map((r) => toDriverRequestSummary(r, r.driverUid === ownerUid));

    const ctx: DriverScopedContext = {
      role: 'driver',
      ownerUid,
      driverId: ownDriver?.id ?? '',
      driverCode: ownDriver?.driverCode ?? '',
      isAuthenticated,
      isOnline: input.isOnline,
      assembledAt,
      areas,
      approvalStatus: ownDriver?.approvalStatus ?? 'unavailable',
      availabilityStatus: ownDriver?.availabilityStatus ?? 'unavailable',
      is24Hours: ownDriver?.is24Hours !== false && ownDriver?.availabilityMode !== 'custom',
      availableFrom: ownDriver?.availableFrom || '07:00',
      availableTo: ownDriver?.availableTo || '22:00',
      ownPricingConfig: {
        defaultPrice:
          typeof ownDriver?.defaultPrice === 'number' && ownDriver.defaultPrice > 0
            ? ownDriver.defaultPrice
            : null,
        priceUpdatedAt: ownDriver?.priceUpdatedAt || '',
        publishedRules: activePricing,
      },
      assignedRequests,
      availableOpenRequests,
      ownTripSummary: {
        activeTripsCount: activeTrips.length,
        completedTripsCount: completedTrips.length,
        cancelledTripsCount: cancelledTrips.length,
        totalRecordedFareYer,
        activeTrips: activeTrips.slice(0, 10).map((t) => ({
          id: t.id,
          tripCode: t.tripCode,
          status: t.status,
          originLabel: t.originLabel,
          destinationLabel: t.destinationLabel,
          fareYer: t.fareYer,
        })),
      },
      availabilityFlags: {
        driverLoaded: Boolean(ownDriver),
        requestsLoaded: Boolean(input.flags?.requestsLoaded ?? input.tripRequests),
        tripsLoaded: Boolean(input.flags?.tripsLoaded ?? input.trips),
        pricingLoaded: Boolean(input.flags?.pricingLoaded ?? input.pricingRules),
      },
    };
    return ctx;
  }

  // 3) ADMIN / AUTHORIZED MODERATOR SCOPE — operational stats & dispatch summaries only
  const isSuperAdmin =
    Boolean(ownerUid) &&
    input.currentUser?.role === 'super_admin' &&
    input.currentUser?.status === 'active';
  const perms = isSuperAdmin
    ? ['*']
    : input.moderatorRecord?.uid === ownerUid &&
      input.moderatorRecord?.status === 'active' &&
      Array.isArray(input.moderatorRecord.permissions)
    ? input.moderatorRecord.permissions
    : [];

  const canViewDrivers =
    isSuperAdmin ||
    perms.includes('manage_drivers') ||
    perms.includes('approve_drivers') ||
    perms.includes('view_analytics');
  const canViewDispatch =
    isSuperAdmin ||
    perms.includes('view_analytics') ||
    perms.includes('view_reports') ||
    perms.includes('manage_drivers');
  const canViewUsers = isSuperAdmin || perms.includes('manage_users');

  const driversList = canViewDrivers ? (input.drivers ?? []) : [];
  const tripsList = canViewDispatch ? (input.trips ?? []) : [];
  const reqList = canViewDispatch ? (input.tripRequests ?? []) : [];

  const pendingReqList = reqList.filter(
    (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
  );

  const ctx: AdminScopedContext = {
    role: 'admin',
    ownerUid,
    actorRole: isSuperAdmin ? 'super_admin' : 'moderator',
    authorizedPermissions: perms,
    isAuthenticated,
    isOnline: input.isOnline,
    assembledAt,
    areas,
    operationalStats: {
      totalDriversCount: canViewDrivers && input.drivers ? driversList.length : null,
      approvedDriversCount:
        canViewDrivers && input.drivers
          ? driversList.filter((d) => d.approvalStatus === 'approved').length
          : null,
      availableDriversCount:
        canViewDrivers && input.drivers
          ? driversList.filter(
              (d) => d.approvalStatus === 'approved' && d.availabilityStatus === 'available'
            ).length
          : null,
      pendingDriverApplicationsCount:
        canViewDrivers && input.drivers
          ? driversList.filter(
              (d) => d.approvalStatus === 'pending_review' || d.approvalStatus === 'needs_completion'
            ).length
          : null,
      activeTripsCount:
        canViewDispatch && input.trips
          ? tripsList.filter(
              (t) =>
                t.status === 'confirmed' ||
                t.status === 'driver_en_route' ||
                t.status === 'in_progress'
            ).length
          : null,
      completedTripsCount:
        canViewDispatch && input.trips
          ? tripsList.filter((t) => t.status === 'completed').length
          : null,
      openRequestsCount:
        canViewDispatch && input.tripRequests ? pendingReqList.length : null,
      totalUsersCount:
        canViewUsers && typeof input.totalUsersCount === 'number'
          ? input.totalUsersCount
          : null,
    },
    dispatchSummary: {
      pendingRequests: pendingReqList.slice(0, 12).map((r) => ({
        id: r.id,
        status: r.status,
        originAreaName: r.originAreaName,
        destinationAreaName: r.destinationAreaName,
        vehicleType: r.vehicleType,
      })),
    },
    availabilityFlags: {
      driversLoaded: Boolean(canViewDrivers && (input.flags?.driversLoaded ?? input.drivers)),
      tripsLoaded: Boolean(canViewDispatch && (input.flags?.tripsLoaded ?? input.trips)),
      requestsLoaded: Boolean(canViewDispatch && (input.flags?.requestsLoaded ?? input.tripRequests)),
      usersLoaded: Boolean(canViewUsers && typeof input.totalUsersCount === 'number'),
    },
  };
  return ctx;
}

/**
 * Timeout & Abort-safe wrapper for optional async context hydration.
 * Never throws or blocks startup/UI/IndexedDB queues.
 */
export async function loadScopedContextSafely(
  baseInput: RawAssistantContextInput,
  loader?: (signal: AbortSignal) => Promise<Partial<RawAssistantContextInput>>,
  timeoutMs: number = DEFAULT_CONTEXT_TIMEOUT_MS
): Promise<{ context: ScopedAssistantContext; timedOut: boolean; errorMessage: string | null }> {
  if (!loader || !baseInput.isOnline) {
    return {
      context: assembleScopedContext(baseInput),
      timedOut: false,
      errorMessage: null,
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  let timerId: number | undefined;

  const timeoutPromise = new Promise<Partial<RawAssistantContextInput>>((resolve) => {
    timerId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
      resolve({});
    }, timeoutMs);
  });

  try {
    const loaded = await Promise.race([
      loader(controller.signal).catch(() => ({})),
      timeoutPromise,
    ]);
    return {
      context: assembleScopedContext({ ...baseInput, ...loaded }),
      timedOut,
      errorMessage: timedOut
        ? 'تأخر تحديث البيانات — يتم الاعتماد على السياق المتاح محلياً الآن.'
        : null,
    };
  } catch {
    return {
      context: assembleScopedContext(baseInput),
      timedOut: false,
      errorMessage: 'تعذر تحديث السياق الحي — يتم الاعتماد على البيانات المتاحة محلياً.',
    };
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}
