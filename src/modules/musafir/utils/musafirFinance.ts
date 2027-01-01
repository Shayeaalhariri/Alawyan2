import type {
  CollectedBy,
  CommissionMode,
  CurrencyCode,
  MusafirBooking,
  MusafirFinancials,
  MusafirProvider,
  MusafirTrip,
  SettlementStatus,
} from '../types/musafir';

export const CURRENCY_DECIMALS: Record<CurrencyCode, number> = {
  YER: 0,
  SAR: 2,
  USD: 2,
};

export const CURRENCY_SHORT_SYMBOLS: Record<CurrencyCode, string> = {
  YER: 'ر.ي',
  SAR: 'ر.س',
  USD: '$',
};

/**
 * Deterministic half-up rounding respecting currency precision:
 * - YER: whole integer (0 decimals)
 * - SAR / USD: 2 decimals (halalas / cents)
 */
export function roundCurrencyAmount(amount: number, currency: CurrencyCode): number {
  if (!Number.isFinite(amount)) return 0;
  const decimals = CURRENCY_DECIMALS[currency];
  if (decimals === 0) {
    return Math.round(amount + Number.EPSILON);
  }
  const factor = 10 ** decimals;
  return Math.round((amount + Number.EPSILON) * factor) / factor;
}

/**
 * Format monetary value using tabular-friendly Latin digits + Arabic/ISO symbol.
 */
export function formatCurrencyAmount(amount: number, currency: CurrencyCode): string {
  const decimals = CURRENCY_DECIMALS[currency];
  const rounded = roundCurrencyAmount(amount, currency);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(rounded);
  return `${formatted} ${CURRENCY_SHORT_SYMBOLS[currency]}`;
}

export interface ResolvedCommissionSpec {
  mode: CommissionMode;
  value: number; // percentage (0..50) OR fixed amount per seat (>= 0)
  currency: CurrencyCode;
  legacyRate: number; // clamped 0..0.5 for backward-compatibility / firestore.rules
  hasCurrencyMismatch: boolean;
}

/**
 * Safely resolves the effective commission rule from a Trip (or Provider),
 * falling back cleanly to percentage derived from legacy `commissionRate` (0..0.5),
 * and strictly flagging any currency mismatch for `fixed_per_seat`.
 */
export function resolveCommissionSpec(
  source: Pick<
    MusafirTrip,
    'commissionMode' | 'commissionValue' | 'commissionCurrency' | 'currency' | 'seatPrice' | 'provider'
  > | Pick<MusafirProvider, 'commissionMode' | 'commissionValue' | 'commissionCurrency' | 'commissionRate'>,
  fallbackCurrency: CurrencyCode = 'YER',
): ResolvedCommissionSpec {
  const isTrip = 'provider' in source;
  const tripCurrency: CurrencyCode = isTrip ? source.currency : fallbackCurrency;
  const legacyRateRaw = isTrip ? source.provider?.commissionRate ?? 0.08 : source.commissionRate ?? 0.08;
  const safeLegacyRate = Math.max(0, Math.min(0.5, Number.isFinite(legacyRateRaw) ? legacyRateRaw : 0.08));

  const tripHasOwnMode = isTrip && (source.commissionMode !== undefined || source.commissionValue !== undefined);
  const mode: CommissionMode = tripHasOwnMode
    ? source.commissionMode ?? source.provider?.commissionMode ?? 'percentage'
    : isTrip
      ? source.provider?.commissionMode ?? 'percentage'
      : source.commissionMode ?? 'percentage';

  const rawValue = tripHasOwnMode
    ? source.commissionValue ?? (mode === 'percentage' ? roundCurrencyAmount(safeLegacyRate * 100, 'USD') : source.provider?.commissionValue ?? 0)
    : isTrip
      ? source.provider?.commissionValue ?? (mode === 'percentage' ? roundCurrencyAmount(safeLegacyRate * 100, 'USD') : 0)
      : source.commissionValue ?? (mode === 'percentage' ? roundCurrencyAmount(safeLegacyRate * 100, 'USD') : 0);

  if (mode === 'fixed_per_seat') {
    const fixedCurrency: CurrencyCode = tripHasOwnMode
      ? source.commissionCurrency ?? tripCurrency
      : isTrip
        ? source.provider?.commissionCurrency ?? tripCurrency
        : source.commissionCurrency ?? tripCurrency;
    const mismatch = fixedCurrency !== tripCurrency;
    const clampedFixed = roundCurrencyAmount(Math.max(0, Number.isFinite(rawValue) ? rawValue : 0), fixedCurrency);
    const derivedRate =
      isTrip && !mismatch && source.seatPrice > 0
        ? Math.max(0, Math.min(0.5, clampedFixed / source.seatPrice))
        : safeLegacyRate;
    return {
      mode: 'fixed_per_seat',
      value: clampedFixed,
      currency: fixedCurrency,
      legacyRate: derivedRate,
      hasCurrencyMismatch: mismatch,
    };
  }

  const pctValue = Math.max(
    0,
    Math.min(50, Number.isFinite(rawValue) ? Math.round(rawValue * 100) / 100 : safeLegacyRate * 100),
  );
  return {
    mode: 'percentage',
    value: pctValue,
    currency: tripCurrency,
    legacyRate: Math.max(0, Math.min(0.5, pctValue / 100)),
    hasCurrencyMismatch: false,
  };
}

export function deriveLegacyCommissionRate(params: {
  mode: CommissionMode;
  value: number;
  seatPrice?: number;
  fallbackRate?: number;
}): number {
  if (params.mode === 'percentage') {
    const pct = Math.max(0, Math.min(50, Number.isFinite(params.value) ? params.value : 8));
    return Math.round((pct / 100) * 10000) / 10000;
  }
  const seatPrice = params.seatPrice ?? 0;
  if (seatPrice > 0 && Number.isFinite(params.value) && params.value >= 0) {
    return Math.max(0, Math.min(0.5, Math.round((params.value / seatPrice) * 10000) / 10000));
  }
  return Math.max(0, Math.min(0.5, params.fallbackRate ?? 0.08));
}

export function formatCommissionRuleLabel(spec: ResolvedCommissionSpec): string {
  if (spec.mode === 'fixed_per_seat') {
    return `${formatCurrencyAmount(spec.value, spec.currency)} / مقعد`;
  }
  return `${spec.value}%`;
}

export interface CalculateFinancialsInput {
  subtotalAmount: number;
  currency: CurrencyCode;
  commissionRate: number;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionCurrency?: CurrencyCode;
  seatCount?: number;
  collectedBy: CollectedBy;
  isNegotiationPending?: boolean;
  settlementStatusOverride?: SettlementStatus;
}

/**
 * Unified financial & commission calculation across booking creation,
 * previews, manifests, and reconciliation reports.
 * Always guarantees: commissionAmount + netProviderAmount === subtotalAmount
 * (absorbing any rounding residual into netProviderAmount).
 */
export function calculateMusafirFinancials(
  input: CalculateFinancialsInput,
): MusafirFinancials {
  const mode: CommissionMode = input.commissionMode ?? 'percentage';
  const roundedSubtotal = roundCurrencyAmount(Math.max(0, input.subtotalAmount), input.currency);

  let commissionAmount = 0;
  let safeRate = Math.max(0, Math.min(0.5, Number.isFinite(input.commissionRate) ? input.commissionRate : 0));
  let resolvedValue: number = Math.round(safeRate * 10000) / 100;

  if (mode === 'fixed_per_seat') {
    const fixedPerSeat = Math.max(0, Number.isFinite(input.commissionValue) ? input.commissionValue! : 0);
    const sameCurrency = !input.commissionCurrency || input.commissionCurrency === input.currency;
    const seatCount = Math.max(0, Math.floor(Number(input.seatCount ?? 0)));
    if (sameCurrency && seatCount > 0) {
      const rawCommission = roundCurrencyAmount(seatCount * fixedPerSeat, input.currency);
      commissionAmount = Math.min(roundedSubtotal, rawCommission);
      safeRate = roundedSubtotal > 0 ? Math.max(0, Math.min(0.5, commissionAmount / roundedSubtotal)) : 0;
      resolvedValue = roundCurrencyAmount(fixedPerSeat, input.currency);
    } else if (!sameCurrency && seatCount > 0) {
      // Never mix two currencies silently: fall back to safe clamped percentage rate
      commissionAmount = roundCurrencyAmount(roundedSubtotal * safeRate, input.currency);
      resolvedValue = fixedPerSeat;
    } else {
      // Parcel booking (0 passenger seats) under fixed_per_seat mode => 0 seat commission
      commissionAmount = 0;
      safeRate = 0;
      resolvedValue = roundCurrencyAmount(fixedPerSeat, input.currency);
    }
  } else {
    const pct =
      input.commissionValue !== undefined && Number.isFinite(input.commissionValue)
        ? Math.max(0, Math.min(50, input.commissionValue))
        : Math.max(0, Math.min(50, safeRate * 100));
    safeRate = Math.max(0, Math.min(0.5, pct / 100));
    resolvedValue = Math.round(pct * 100) / 100;
    commissionAmount = roundCurrencyAmount(roundedSubtotal * safeRate, input.currency);
  }

  const netProviderAmount = roundCurrencyAmount(roundedSubtotal - commissionAmount, input.currency);

  const settlementStatus: SettlementStatus =
    input.settlementStatusOverride ??
    resolveInitialSettlementStatus(input.collectedBy, Boolean(input.isNegotiationPending));

  return {
    subtotalAmount: roundedSubtotal,
    currency: input.currency,
    collectedBy: input.collectedBy,
    commissionRate: safeRate,
    commissionMode: mode,
    commissionValue: resolvedValue,
    commissionAmount,
    netProviderAmount,
    settlementStatus,
  };
}

export interface TripCommissionBreakdown {
  mode: CommissionMode;
  value: number;
  currency: CurrencyCode;
  hasCurrencyMismatch: boolean;
  capacitySeats: number;
  availableSeats: number;
  estimatedCommission: number;
  confirmedBookingsCount: number;
  walkInConfirmedCount: number;
  confirmedSeatsCount: number;
  confirmedGross: number;
  actualCommission: number;
  netOfficeAmount: number;
  currencyMismatchBookingsCount: number;
}

/**
 * Computes per-trip estimated (capacity), actual (confirmed + walk_in only, excluding cancelled),
 * and office net revenue strictly in the trip's single currency.
 */
export function calculateTripCommissionBreakdown(
  trip: MusafirTrip,
  tripBookings: MusafirBooking[],
): TripCommissionBreakdown {
  const spec = resolveCommissionSpec(trip);
  const capacitySeats = Math.max(0, Math.floor(Number(trip.totalSeats) || trip.seats.length || 0));
  const availableSeats = trip.seats.filter((s) => s.status === 'available').length;

  let estimatedCommission = 0;
  if (!spec.hasCurrencyMismatch) {
    if (spec.mode === 'fixed_per_seat') {
      estimatedCommission = roundCurrencyAmount(capacitySeats * spec.value, trip.currency);
    } else {
      estimatedCommission = roundCurrencyAmount(
        capacitySeats * Math.max(0, trip.seatPrice) * (spec.value / 100),
        trip.currency,
      );
    }
  }

  let confirmedBookingsCount = 0;
  let walkInConfirmedCount = 0;
  let confirmedSeatsCount = 0;
  let confirmedGross = 0;
  let actualCommission = 0;
  let currencyMismatchBookingsCount = 0;

  for (const bk of tripBookings) {
    if (bk.tripId !== trip.id) continue;
    // Actual revenue/commission counts strictly confirmed (including walk_in) & departed bookings; excludes cancelled/rejected/held/pending_negotiation
    if (bk.status !== 'confirmed' && bk.status !== 'departed') continue;

    if (bk.financials.currency !== trip.currency) {
      currencyMismatchBookingsCount += 1;
      continue;
    }

    confirmedBookingsCount += 1;
    if (bk.customerType === 'walk_in' || bk.channel === 'office_walk_in') {
      walkInConfirmedCount += 1;
    }

    const bkSeats =
      bk.kind === 'full_vehicle'
        ? capacitySeats
        : bk.kind === 'seat'
          ? Math.max(1, bk.seatNumbers.length)
          : 0;
    confirmedSeatsCount += bkSeats;

    const bkSubtotal = roundCurrencyAmount(Math.max(0, bk.financials.subtotalAmount), trip.currency);
    confirmedGross = roundCurrencyAmount(confirmedGross + bkSubtotal, trip.currency);

    // Use recorded booking commission when mode matches or legacy, or compute deterministically for matching currency
    let bkCommission = roundCurrencyAmount(Math.max(0, bk.financials.commissionAmount), trip.currency);
    if (bk.financials.commissionMode === undefined && !spec.hasCurrencyMismatch) {
      if (spec.mode === 'fixed_per_seat') {
        bkCommission = Math.min(bkSubtotal, roundCurrencyAmount(bkSeats * spec.value, trip.currency));
      } else {
        bkCommission = roundCurrencyAmount(bkSubtotal * (spec.value / 100), trip.currency);
      }
    }
    actualCommission = roundCurrencyAmount(actualCommission + Math.min(bkSubtotal, bkCommission), trip.currency);
  }

  const netOfficeAmount = roundCurrencyAmount(Math.max(0, confirmedGross - actualCommission), trip.currency);

  return {
    mode: spec.mode,
    value: spec.value,
    currency: trip.currency,
    hasCurrencyMismatch: spec.hasCurrencyMismatch,
    capacitySeats,
    availableSeats,
    estimatedCommission,
    confirmedBookingsCount,
    walkInConfirmedCount,
    confirmedSeatsCount,
    confirmedGross,
    actualCommission,
    netOfficeAmount,
    currencyMismatchBookingsCount,
  };
}

/**
 * Initial settlement status rules:
 * - Pending negotiation is always 'unsettled'.
 * - Platform collections settle upon receipt ('settled').
 * - Office / Driver cash collections remain 'unsettled' until reconciled with the platform.
 */
export function resolveInitialSettlementStatus(
  collectedBy: CollectedBy,
  isNegotiationPending: boolean,
): SettlementStatus {
  if (isNegotiationPending) return 'unsettled';
  return collectedBy === 'platform' ? 'settled' : 'unsettled';
}

const ALLOWED_SETTLEMENT_TRANSITIONS: Record<SettlementStatus, SettlementStatus[]> = {
  unsettled: ['settled', 'disputed'],
  settled: ['disputed'],
  disputed: ['settled', 'unsettled'],
};

export function canTransitionSettlementStatus(
  from: SettlementStatus,
  to: SettlementStatus,
): boolean {
  if (from === to) return true;
  return ALLOWED_SETTLEMENT_TRANSITIONS[from].includes(to);
}

/**
 * Aggregate financials grouped strictly by currency (never mixes YER + SAR + USD).
 */
export interface CurrencySettlementTotals {
  currency: CurrencyCode;
  subtotal: number;
  commission: number;
  netProvider: number;
  unsettledCommission: number;
  disputedCommission: number;
}

export function summarizeFinancialsByCurrency(
  items: MusafirFinancials[],
): CurrencySettlementTotals[] {
  const map = new Map<CurrencyCode, CurrencySettlementTotals>();

  for (const item of items) {
    const existing = map.get(item.currency) ?? {
      currency: item.currency,
      subtotal: 0,
      commission: 0,
      netProvider: 0,
      unsettledCommission: 0,
      disputedCommission: 0,
    };
    existing.subtotal = roundCurrencyAmount(existing.subtotal + item.subtotalAmount, item.currency);
    existing.commission = roundCurrencyAmount(existing.commission + item.commissionAmount, item.currency);
    existing.netProvider = roundCurrencyAmount(existing.netProvider + item.netProviderAmount, item.currency);
    if (item.settlementStatus === 'unsettled') {
      existing.unsettledCommission = roundCurrencyAmount(
        existing.unsettledCommission + item.commissionAmount,
        item.currency,
      );
    } else if (item.settlementStatus === 'disputed') {
      existing.disputedCommission = roundCurrencyAmount(
        existing.disputedCommission + item.commissionAmount,
        item.currency,
      );
    }
    map.set(item.currency, existing);
  }

  return Array.from(map.values());
}
