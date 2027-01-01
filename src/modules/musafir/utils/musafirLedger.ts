import { normalizeMusafirPhone, doesBookingBelongToProvider, doesTripBelongToProvider, isLinkedProviderOwnerUid } from '../storage/musafirAuth';
import type {
  CurrencyCode,
  CustomerLedgerStatus,
  ExpenseCategory,
  MusafirBooking,
  MusafirLedgerEntry,
  MusafirProvider,
  MusafirTrip,
} from '../types/musafir';
import {
  calculateTripCommissionBreakdown,
  resolveCommissionSpec,
  roundCurrencyAmount,
} from './musafirFinance';

const CURRENCY_ORDER: CurrencyCode[] = ['YER', 'SAR', 'USD'];

export function getBookingCustomerIdentity(booking: MusafirBooking): {
  phone: string;
  name: string;
} {
  if (booking.kind === 'parcel') {
    const rawPhone = booking.shipment?.senderPhone || booking.shipment?.recipientPhone || '';
    const normalized = normalizeMusafirPhone(rawPhone) || rawPhone.trim();
    const name = booking.shipment?.senderName?.trim() || booking.shipment?.recipientName?.trim() || 'مرسل طرد';
    return { phone: normalized, name };
  }
  const rawPhone = booking.passenger?.phone || '';
  const normalized = normalizeMusafirPhone(rawPhone) || rawPhone.trim();
  const name = booking.passenger?.fullName?.trim() || 'مسافر';
  return { phone: normalized, name };
}

/**
 * Resolves how much was initially paid upon booking confirmation.
 * Defaults to full subtotal when paymentMode is omitted or 'full' (standard app/counter instant payment),
 * 0 when paymentMode === 'credit', and clamped amount when paymentMode === 'partial'.
 */
export function resolveInitialBookingPaidAmount(booking: MusafirBooking): number {
  const subtotal = roundCurrencyAmount(Math.max(0, booking.financials.subtotalAmount), booking.financials.currency);
  if (booking.paymentMode === 'credit' || booking.paymentMethod === 'credit') {
    return 0;
  }
  if (booking.paymentMode === 'partial' || booking.paymentMethod === 'partial') {
    const raw = Number(booking.initialPaidAmount ?? 0);
    return roundCurrencyAmount(Math.max(0, Math.min(subtotal, Number.isFinite(raw) ? raw : 0)), booking.financials.currency);
  }
  if (typeof booking.initialPaidAmount === 'number' && Number.isFinite(booking.initialPaidAmount)) {
    return roundCurrencyAmount(Math.max(0, Math.min(subtotal, booking.initialPaidAmount)), booking.financials.currency);
  }
  return subtotal;
}

/**
 * Builds the deterministic booking ledger entry(ies) when a booking is confirmed or accepted.
 * Uses stable `idempotencyKey` values so retries/reconciliation never duplicate entries.
 */
export function buildBookingConfirmationLedgerEntries(
  booking: MusafirBooking,
  trip: Pick<MusafirTrip, 'providerOwnerUid' | 'provider'>,
  actor: { uid: string; label: string },
  createdAtIso = new Date().toISOString(),
): MusafirLedgerEntry[] {
  if (booking.status !== 'confirmed' && booking.status !== 'departed') {
    return [];
  }
  const { phone, name } = getBookingCustomerIdentity(booking);
  if (!phone) return [];

  const ownerUid = (booking.providerOwnerUid || trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
  const currency = booking.financials.currency;
  const subtotal = roundCurrencyAmount(Math.max(0, booking.financials.subtotalAmount), currency);
  const entryDate = createdAtIso.slice(0, 10);

  const kindLabel =
    booking.kind === 'parcel'
      ? `شحن طرد (${booking.shipment?.weightKg ?? 0} كجم)`
      : booking.kind === 'full_vehicle'
        ? `استئجار مركبة كاملة`
        : `حجز مقعد (${booking.seatNumbers.join(', ')})`;

  const entries: MusafirLedgerEntry[] = [
    {
      id: `ldg_${booking.id}_charge`,
      idempotencyKey: `bk:${booking.id}:charge`,
      providerId: booking.providerId,
      providerOwnerUid: ownerUid,
      tripId: booking.tripId,
      bookingId: booking.id,
      bookingRef: booking.referenceCode,
      customerPhone: phone,
      customerName: name,
      entryType: 'booking_charge',
      paymentMethod: booking.paymentMethod ?? (booking.paymentMode === 'credit' ? 'credit' : 'cash'),
      currency,
      debitAmount: subtotal,
      creditAmount: 0,
      description: `${kindLabel} · ${booking.routeSummary} (${booking.referenceCode})`,
      entryDate,
      dueDate: booking.paymentDueDate,
      createdByUid: actor.uid,
      createdByLabel: actor.label,
      syncState: 'pending',
      createdAt: createdAtIso,
    },
  ];

  const initialPaid = resolveInitialBookingPaidAmount(booking);
  if (initialPaid > 0) {
    const payMethod =
      booking.paymentMethod && booking.paymentMethod !== 'credit'
        ? booking.paymentMethod
        : initialPaid < subtotal
          ? 'partial'
          : 'cash';
    const refExtra = booking.transferRef ? ` — مرجع حوالة: ${booking.transferRef}` : '';
    entries.push({
      id: `ldg_${booking.id}_initpay`,
      idempotencyKey: `bk:${booking.id}:init_pay`,
      providerId: booking.providerId,
      providerOwnerUid: ownerUid,
      tripId: booking.tripId,
      bookingId: booking.id,
      bookingRef: booking.referenceCode,
      customerPhone: phone,
      customerName: name,
      entryType: 'payment_receipt',
      paymentMethod: payMethod,
      transferRef: booking.transferRef,
      transferProvider: booking.transferProvider,
      currency,
      debitAmount: 0,
      creditAmount: initialPaid,
      description:
        initialPaid < subtotal
          ? `دفعة مقدمة (${booking.referenceCode})${refExtra}`
          : `سداد فوري للحجز (${booking.referenceCode})${refExtra}`,
      entryDate,
      createdByUid: actor.uid,
      createdByLabel: actor.label,
      syncState: 'pending',
      createdAt: new Date(Date.parse(createdAtIso) + 1).toISOString(),
    });
  }

  return entries;
}

/**
 * Builds deterministic reversal + refund entries on booking cancellation, rejection, or no-show
 * while preserving the original booking_charge & payment_receipt entries untouched.
 */
export function buildBookingReversalLedgerEntries(params: {
  booking: MusafirBooking;
  ownerUid: string;
  reasonLabel: string;
  mode: 'cancel' | 'reject' | 'no_show';
  refundAmount?: number;
  existingEntries: MusafirLedgerEntry[];
  actor: { uid: string; label: string };
  createdAtIso?: string;
}): MusafirLedgerEntry[] {
  const { booking, reasonLabel, mode, existingEntries, actor } = params;
  const createdAtIso = params.createdAtIso ?? new Date().toISOString();
  const { phone, name } = getBookingCustomerIdentity(booking);
  if (!phone) return [];

  const currency = booking.financials.currency;
  const bookingEntries = existingEntries.filter((e) => e.bookingId === booking.id);
  const chargeEntry = bookingEntries.find((e) => e.entryType === 'booking_charge');
  if (!chargeEntry) {
    // Booking was cancelled/rejected while still pending_negotiation (never charged yet)
    return [];
  }

  const alreadyReversed = bookingEntries.some(
    (e) => e.entryType === 'booking_reversal' || e.idempotencyKey === `bk:${booking.id}:${mode}_rev`,
  );
  if (alreadyReversed) return [];

  const subtotal = roundCurrencyAmount(chargeEntry.debitAmount, currency);
  const paidForBooking = roundCurrencyAmount(
    bookingEntries
      .filter((e) => e.entryType === 'payment_receipt' || e.entryType === 'manual_credit')
      .reduce((sum, e) => sum + e.creditAmount, 0),
    currency,
  );
  const alreadyRefunded = roundCurrencyAmount(
    bookingEntries
      .filter((e) => e.entryType === 'refund')
      .reduce((sum, e) => sum + e.debitAmount, 0),
    currency,
  );
  const netPaid = Math.max(0, roundCurrencyAmount(paidForBooking - alreadyRefunded, currency));

  // If refundAmount omitted: refund whatever net cash the customer actually paid
  const requestedRefund =
    params.refundAmount !== undefined
      ? roundCurrencyAmount(Math.max(0, Math.min(netPaid, params.refundAmount)), currency)
      : mode === 'no_show'
        ? 0
        : netPaid;

  const entryDate = createdAtIso.slice(0, 10);
  const out: MusafirLedgerEntry[] = [];

  const receiptEntry = bookingEntries.find(
    (e) => e.entryType === 'payment_receipt' || e.entryType === 'manual_credit',
  );

  if (mode === 'no_show') {
    // For no-show: reverse full charge if refunded fully, or reverse ONLY the refunded/waived portion,
    // keeping any forfeited no-show fee clearly accounted for.
    const waivedOrReversed = Math.max(requestedRefund, subtotal - netPaid);
    if (waivedOrReversed > 0) {
      out.push({
        id: `ldg_${booking.id}_noshow_rev`,
        idempotencyKey: `bk:${booking.id}:noshow_rev`,
        providerId: booking.providerId,
        providerOwnerUid: params.ownerUid,
        tripId: booking.tripId,
        bookingId: booking.id,
        bookingRef: booking.referenceCode,
        customerPhone: phone,
        customerName: name,
        entryType: 'booking_reversal',
        reversalOfEntryId: chargeEntry.id,
        currency,
        debitAmount: 0,
        creditAmount: roundCurrencyAmount(waivedOrReversed, currency),
        description: `تسوية عدم حضور (No-Show) للحجز ${booking.referenceCode} — ${reasonLabel}`,
        entryDate,
        createdByUid: actor.uid,
        createdByLabel: actor.label,
        syncState: 'pending',
        createdAt: createdAtIso,
      });
    }
    if (requestedRefund > 0) {
      out.push({
        id: `ldg_${booking.id}_noshow_ref`,
        idempotencyKey: `bk:${booking.id}:noshow_refund`,
        providerId: booking.providerId,
        providerOwnerUid: params.ownerUid,
        tripId: booking.tripId,
        bookingId: booking.id,
        bookingRef: booking.referenceCode,
        customerPhone: phone,
        customerName: name,
        entryType: 'refund',
        reversalOfEntryId: receiptEntry?.id ?? chargeEntry.id,
        paymentMethod: 'cash',
        currency,
        debitAmount: requestedRefund,
        creditAmount: 0,
        description: `استرجاع جزئي/كلي عند عدم الحضور (${booking.referenceCode})`,
        entryDate,
        createdByUid: actor.uid,
        createdByLabel: actor.label,
        syncState: 'pending',
        createdAt: new Date(Date.parse(createdAtIso) + 1).toISOString(),
      });
    }
    return out;
  }

  // Standard cancel / reject reversal: reverse full original charge so customer doesn't owe for a cancelled booking
  out.push({
    id: `ldg_${booking.id}_${mode}_rev`,
    idempotencyKey: `bk:${booking.id}:${mode}_rev`,
    providerId: booking.providerId,
    providerOwnerUid: params.ownerUid,
    tripId: booking.tripId,
    bookingId: booking.id,
    bookingRef: booking.referenceCode,
    customerPhone: phone,
    customerName: name,
    entryType: 'booking_reversal',
    reversalOfEntryId: chargeEntry.id,
    currency,
    debitAmount: 0,
    creditAmount: subtotal,
    description: `قيد عكسي (${mode === 'reject' ? 'رفض حجز' : 'إلغاء حجز'}) — ${booking.referenceCode}${reasonLabel ? ` (${reasonLabel})` : ''}`,
    entryDate,
    createdByUid: actor.uid,
    createdByLabel: actor.label,
    syncState: 'pending',
    createdAt: createdAtIso,
  });

  if (requestedRefund > 0) {
    out.push({
      id: `ldg_${booking.id}_${mode}_ref`,
      idempotencyKey: `bk:${booking.id}:${mode}_refund`,
      providerId: booking.providerId,
      providerOwnerUid: params.ownerUid,
      tripId: booking.tripId,
      bookingId: booking.id,
      bookingRef: booking.referenceCode,
      customerPhone: phone,
      customerName: name,
      entryType: 'refund',
      reversalOfEntryId: receiptEntry?.id ?? chargeEntry.id,
      paymentMethod: 'cash',
      currency,
      debitAmount: requestedRefund,
      creditAmount: 0,
      description: `سند استرجاع للعميل عند ${mode === 'reject' ? 'الرفض' : 'الإلغاء'} (${booking.referenceCode})`,
      entryDate,
      createdByUid: actor.uid,
      createdByLabel: actor.label,
      syncState: 'pending',
      createdAt: new Date(Date.parse(createdAtIso) + 1).toISOString(),
    });
  }

  return out;
}

export interface CustomerLedgerLine {
  entry: MusafirLedgerEntry;
  runningBalance: number;
}

export interface CustomerCurrencyStatement {
  customerPhone: string;
  customerName: string;
  currency: CurrencyCode;
  lines: CustomerLedgerLine[];
  totalDebit: number;
  totalCredit: number;
  netBalance: number; // > 0 => customer owes office; < 0 => customer has credit; === 0 => settled
  status: CustomerLedgerStatus;
  overdueAmount: number;
  lastActivityDate: string;
  bookingsCount: number;
  pendingSyncCount: number;
  failedSyncCount: number;
  lockedEntriesCount: number;
}

/**
 * Groups customer ledger entries strictly by (normalizedPhone, currency) so currencies
 * are NEVER mixed in any running balance or receivable total.
 */
export function buildCustomerLedgerStatements(params: {
  entries: MusafirLedgerEntry[];
  todayIso?: string;
}): CustomerCurrencyStatement[] {
  const todayIso = params.todayIso ?? new Date().toISOString().slice(0, 10);
  const groups = new Map<string, MusafirLedgerEntry[]>();

  for (const entry of params.entries) {
    if (entry.entryType === 'operational_expense' || entry.entryType === 'platform_settlement') {
      continue;
    }
    const normalizedPhone = normalizeMusafirPhone(entry.customerPhone) || entry.customerPhone.trim();
    if (!normalizedPhone) continue;
    const key = `${normalizedPhone}::${entry.currency}`;
    const list = groups.get(key) ?? [];
    list.push({ ...entry, customerPhone: normalizedPhone });
    groups.set(key, list);
  }

  const statements: CustomerCurrencyStatement[] = [];

  for (const [, rawEntries] of groups.entries()) {
    const sorted = [...rawEntries].sort((a, b) => {
      const dateCmp = a.entryDate.localeCompare(b.entryDate);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });

    const currency = sorted[0].currency;
    const customerPhone = sorted[0].customerPhone;
    const latestNamed = [...sorted].reverse().find((e) => e.customerName.trim().length > 0);
    const customerName = latestNamed?.customerName ?? customerPhone;

    let running = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    let pendingSyncCount = 0;
    let failedSyncCount = 0;
    let lockedEntriesCount = 0;
    let hasOverdueDueDate = false;
    const bookingIds = new Set<string>();

    const lines: CustomerLedgerLine[] = sorted.map((entry) => {
      const debit = roundCurrencyAmount(Math.max(0, entry.debitAmount), currency);
      const credit = roundCurrencyAmount(Math.max(0, entry.creditAmount), currency);
      totalDebit = roundCurrencyAmount(totalDebit + debit, currency);
      totalCredit = roundCurrencyAmount(totalCredit + credit, currency);
      running = roundCurrencyAmount(running + debit - credit, currency);

      if (entry.bookingId) bookingIds.add(entry.bookingId);
      if (entry.syncState === 'pending') pendingSyncCount += 1;
      if (entry.syncState === 'failed') failedSyncCount += 1;
      if (entry.settlementLockStatus === 'locked' || entry.settlementLockStatus === 'settled') {
        lockedEntriesCount += 1;
      }
      if (entry.dueDate && entry.dueDate < todayIso && entry.debitAmount > 0) {
        hasOverdueDueDate = true;
      }

      return { entry, runningBalance: running };
    });

    let status: CustomerLedgerStatus = 'settled';
    if (running > 0) {
      status = hasOverdueDueDate ? 'overdue' : 'owes';
    } else if (running < 0) {
      status = 'credit_balance';
    }

    statements.push({
      customerPhone,
      customerName,
      currency,
      lines,
      totalDebit,
      totalCredit,
      netBalance: running,
      status,
      overdueAmount: status === 'overdue' ? running : 0,
      lastActivityDate: sorted[sorted.length - 1]?.entryDate ?? todayIso,
      bookingsCount: bookingIds.size,
      pendingSyncCount,
      failedSyncCount,
      lockedEntriesCount,
    });
  }

  return statements.sort((a, b) => {
    // Prioritize overdue, then owes, then credit_balance, then settled
    const rank: Record<CustomerLedgerStatus, number> = {
      overdue: 0,
      owes: 1,
      credit_balance: 2,
      settled: 3,
    };
    const rDiff = rank[a.status] - rank[b.status];
    if (rDiff !== 0) return rDiff;
    return b.lastActivityDate.localeCompare(a.lastActivityDate);
  });
}

export interface ProviderCurrencyLedgerSummary {
  currency: CurrencyCode;
  confirmedBookingsCount: number;
  cancelledOrRejectedCount: number;
  noShowCount: number;
  seatsGrossSales: number;
  parcelsGrossSales: number;
  fullCharterGrossSales: number;
  walkInGrossSales: number;
  appGrossSales: number;
  confirmedGrossSales: number;
  platformCommission: number;
  netProviderRevenue: number;
  settledCommission: number;
  unsettledCommission: number;
  receiptsCollected: number;
  refundsIssued: number;
  discountsWaived: number;
  operationalExpenses: number;
  expensesByCategory: Partial<Record<ExpenseCategory, number>>;
  outstandingReceivables: number;
  customerCreditBalances: number;
  netCashAfterExpenses: number;
}

export function doesLedgerEntryBelongToProvider(
  entry: MusafirLedgerEntry,
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
): boolean {
  const eProvId = entry.providerId.trim();
  const pProvId = provider.id.trim();
  const eOwnerUid = (entry.providerOwnerUid || '').trim();
  const pOwnerUid = (provider.ownerUid || '').trim();

  if (isLinkedProviderOwnerUid(pOwnerUid) && isLinkedProviderOwnerUid(eOwnerUid)) {
    return eOwnerUid === pOwnerUid;
  }
  if (eProvId && pProvId && eProvId === pProvId) return true;
  if (eOwnerUid && pOwnerUid && eOwnerUid === pOwnerUid) return true;
  return false;
}

/**
 * Computes strictly currency-separated provider accounting summary.
 * Never sums YER + SAR + USD into a combined total.
 */
export function computeProviderLedgerSummary(params: {
  provider: MusafirProvider;
  trips: MusafirTrip[];
  bookings: MusafirBooking[];
  ledgerEntries: MusafirLedgerEntry[];
}): ProviderCurrencyLedgerSummary[] {
  const { provider, trips, bookings, ledgerEntries } = params;
  const providerTrips = trips.filter((t) => doesTripBelongToProvider(t, provider));
  const tripById = new Map(providerTrips.map((t) => [t.id, t]));
  const providerTripIds = new Set(providerTrips.map((t) => t.id));

  const providerBookings = bookings.filter((b) =>
    doesBookingBelongToProvider(b, provider, providerTripIds),
  );
  const providerEntries = ledgerEntries.filter((e) => doesLedgerEntryBelongToProvider(e, provider));

  const currencies = new Set<CurrencyCode>();
  for (const t of providerTrips) currencies.add(t.currency);
  for (const b of providerBookings) currencies.add(b.financials.currency);
  for (const e of providerEntries) currencies.add(e.currency);

  const orderedCurrencies = CURRENCY_ORDER.filter((c) => currencies.has(c));
  const customerStatements = buildCustomerLedgerStatements({ entries: providerEntries });

  return orderedCurrencies.map((currency) => {
    const curTrips = providerTrips.filter((t) => t.currency === currency);
    const curBookings = providerBookings.filter((b) => b.financials.currency === currency);
    const curEntries = providerEntries.filter((e) => e.currency === currency);
    const curStatements = customerStatements.filter((s) => s.currency === currency);

    let confirmedBookingsCount = 0;
    let cancelledOrRejectedCount = 0;
    let noShowCount = 0;
    let seatsGrossSales = 0;
    let parcelsGrossSales = 0;
    let fullCharterGrossSales = 0;
    let walkInGrossSales = 0;
    let appGrossSales = 0;
    let confirmedGrossSales = 0;
    let platformCommission = 0;
    let settledCommission = 0;

    // Precompute breakdown per trip using canonical trip commission helper
    const handledTripBookingIds = new Set<string>();
    for (const trip of curTrips) {
      const bkForTrip = curBookings.filter((b) => b.tripId === trip.id);
      const bd = calculateTripCommissionBreakdown(trip, bkForTrip);
      platformCommission = roundCurrencyAmount(platformCommission + bd.actualCommission, currency);
      for (const b of bkForTrip) {
        if (b.status === 'confirmed' || b.status === 'departed') {
          handledTripBookingIds.add(b.id);
        }
      }
    }

    for (const b of curBookings) {
      if (b.status === 'cancelled' || b.status === 'rejected') {
        cancelledOrRejectedCount += 1;
        continue;
      }
      if (b.status === 'no_show') {
        noShowCount += 1;
        const refunded = roundCurrencyAmount(Math.max(0, b.noShowRefundAmount ?? 0), currency);
        const retained = roundCurrencyAmount(
          Math.max(0, b.financials.subtotalAmount - refunded),
          currency,
        );
        if (retained > 0) {
          confirmedGrossSales = roundCurrencyAmount(confirmedGrossSales + retained, currency);
          if (b.kind === 'parcel') parcelsGrossSales = roundCurrencyAmount(parcelsGrossSales + retained, currency);
          else if (b.kind === 'full_vehicle') fullCharterGrossSales = roundCurrencyAmount(fullCharterGrossSales + retained, currency);
          else seatsGrossSales = roundCurrencyAmount(seatsGrossSales + retained, currency);

          if (b.channel === 'office_walk_in' || b.customerType === 'walk_in') {
            walkInGrossSales = roundCurrencyAmount(walkInGrossSales + retained, currency);
          } else {
            appGrossSales = roundCurrencyAmount(appGrossSales + retained, currency);
          }
        }
        continue;
      }
      if (b.status !== 'confirmed' && b.status !== 'departed') {
        continue;
      }

      confirmedBookingsCount += 1;
      const sub = roundCurrencyAmount(Math.max(0, b.financials.subtotalAmount), currency);
      confirmedGrossSales = roundCurrencyAmount(confirmedGrossSales + sub, currency);

      if (b.kind === 'parcel') {
        parcelsGrossSales = roundCurrencyAmount(parcelsGrossSales + sub, currency);
      } else if (b.kind === 'full_vehicle') {
        fullCharterGrossSales = roundCurrencyAmount(fullCharterGrossSales + sub, currency);
      } else {
        seatsGrossSales = roundCurrencyAmount(seatsGrossSales + sub, currency);
      }

      if (b.channel === 'office_walk_in' || b.customerType === 'walk_in') {
        walkInGrossSales = roundCurrencyAmount(walkInGrossSales + sub, currency);
      } else {
        appGrossSales = roundCurrencyAmount(appGrossSales + sub, currency);
      }

      let bkComm = roundCurrencyAmount(Math.max(0, b.financials.commissionAmount), currency);
      if (!handledTripBookingIds.has(b.id)) {
        const trip = tripById.get(b.tripId);
        if (trip) {
          const spec = resolveCommissionSpec(trip);
          if (!spec.hasCurrencyMismatch && b.financials.commissionMode === undefined) {
            const seats = b.kind === 'full_vehicle' ? trip.totalSeats : b.kind === 'seat' ? Math.max(1, b.seatNumbers.length) : 0;
            bkComm =
              spec.mode === 'fixed_per_seat'
                ? Math.min(sub, roundCurrencyAmount(seats * spec.value, currency))
                : roundCurrencyAmount(sub * (spec.value / 100), currency);
          }
        }
        platformCommission = roundCurrencyAmount(platformCommission + Math.min(sub, bkComm), currency);
      }

      if (b.financials.settlementStatus === 'settled') {
        settledCommission = roundCurrencyAmount(settledCommission + Math.min(sub, bkComm), currency);
      }
    }

    let receiptsCollected = 0;
    let refundsIssued = 0;
    let discountsWaived = 0;
    let operationalExpenses = 0;
    const expensesByCategory: Partial<Record<ExpenseCategory, number>> = {};

    for (const e of curEntries) {
      if (e.entryType === 'payment_receipt' || e.entryType === 'manual_credit') {
        receiptsCollected = roundCurrencyAmount(receiptsCollected + Math.max(0, e.creditAmount), currency);
      } else if (e.entryType === 'refund') {
        refundsIssued = roundCurrencyAmount(refundsIssued + Math.max(0, e.debitAmount), currency);
      } else if (e.entryType === 'discount_waiver') {
        discountsWaived = roundCurrencyAmount(discountsWaived + Math.max(0, e.creditAmount), currency);
      } else if (e.entryType === 'operational_expense') {
        const expAmt = roundCurrencyAmount(Math.max(0, e.debitAmount), currency);
        operationalExpenses = roundCurrencyAmount(operationalExpenses + expAmt, currency);
        const cat = e.expenseCategory ?? 'other';
        expensesByCategory[cat] = roundCurrencyAmount((expensesByCategory[cat] ?? 0) + expAmt, currency);
      } else if (e.entryType === 'platform_settlement') {
        settledCommission = roundCurrencyAmount(
          settledCommission + Math.max(0, e.creditAmount || e.debitAmount),
          currency,
        );
      }
    }

    const netProviderRevenue = roundCurrencyAmount(
      Math.max(0, confirmedGrossSales - platformCommission),
      currency,
    );
    const unsettledCommission = roundCurrencyAmount(
      Math.max(0, platformCommission - settledCommission),
      currency,
    );

    const outstandingReceivables = roundCurrencyAmount(
      curStatements.filter((s) => s.netBalance > 0).reduce((s, x) => s + x.netBalance, 0),
      currency,
    );
    const customerCreditBalances = roundCurrencyAmount(
      curStatements.filter((s) => s.netBalance < 0).reduce((s, x) => s + Math.abs(x.netBalance), 0),
      currency,
    );
    const netCashAfterExpenses = roundCurrencyAmount(
      receiptsCollected - refundsIssued - operationalExpenses,
      currency,
    );

    return {
      currency,
      confirmedBookingsCount,
      cancelledOrRejectedCount,
      noShowCount,
      seatsGrossSales,
      parcelsGrossSales,
      fullCharterGrossSales,
      walkInGrossSales,
      appGrossSales,
      confirmedGrossSales,
      platformCommission,
      netProviderRevenue,
      settledCommission: Math.min(platformCommission, settledCommission),
      unsettledCommission,
      receiptsCollected,
      refundsIssued,
      discountsWaived,
      operationalExpenses,
      expensesByCategory,
      outstandingReceivables,
      customerCreditBalances,
      netCashAfterExpenses,
    };
  });
}
