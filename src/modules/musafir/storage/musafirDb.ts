import {
  createSeedMusafirTrips,
  getCityNameAr,
  isSeedMusafirTripId,
  MUSAFIR_PROVIDERS,
} from '../data/mockMusafirData';
import type {
  CollectedBy,
  CommissionMode,
  CurrencyCode,
  ExpenseCategory,
  InquiryTemplateId,
  MusafirAtomicBookingInput,
  MusafirAtomicBookingResult,
  MusafirAuditLogEntry,
  MusafirBankAccount,
  MusafirBooking,
  MusafirCreateProviderInput,
  MusafirCreateTripInput,
  MusafirInquiryMessage,
  MusafirInquiryThread,
  MusafirLedgerEntry,
  MusafirManifest,
  MusafirOutboxItem,
  MusafirProvider,
  MusafirSeat,
  MusafirTravelDocumentMeta,
  MusafirTrip,
  MusafirTripMode,
  MusafirUpdateTripInput,
  PaymentMethod,
  RequiredDocumentType,
  SettlementStatus,
  TravelDocumentType,
  TripPublicationStatus,
} from '../types/musafir';
import {
  canActorViewTravelDocument,
  isValidMusafirDocumentKey,
} from '../utils/musafirDocuments';
import {
  calculateMusafirFinancials,
  canTransitionSettlementStatus,
  deriveLegacyCommissionRate,
  resolveCommissionSpec,
  roundCurrencyAmount,
} from '../utils/musafirFinance';
import {
  buildDeterministicInquiryThreadId,
  buildInquiryNotificationMeta,
  containsDisallowedImageDataInInquiry,
  maskInquiryContactPhone,
  resolveEffectiveRequiredDocumentType,
  sanitizeInquiryText,
} from '../utils/musafirInquiry';
import {
  buildBookingConfirmationLedgerEntries,
  buildBookingReversalLedgerEntries,
  doesLedgerEntryBelongToProvider,
} from '../utils/musafirLedger';
import {
  buildMusafirLifecycleNotificationMeta,
  emitMusafirLifecycleNotification,
} from '../utils/musafirNotifications';
import {
  checkIsolatedProviderSessionOwnership,
  deleteMusafirTripFromCloud,
  doesBookingBelongToProvider,
  doesTripBelongToProvider,
  isLinkedProviderOwnerUid,
  isRealFirebaseProviderMode,
  linkMusafirProviderViaBackend,
  normalizeMusafirPhone,
  provisionMusafirProviderAuthAccount,
  publishMusafirTripToCloud,
  resolveProviderLinkStatus,
  resolveVerifiedMusafirAdminSession,
  setMusafirTripPublishedInCloud,
  syncBookingPaymentLifecycleToCloud,
  syncMusafirInquiryMessageToCloud,
  syncMusafirLedgerEntryToCloud,
  syncPassengerTransferToCloud,
  tryMusafirPhoneToAuthEmail,
  updateMusafirTripInCloud,
  validateInitialProviderPassword,
  type PublishCloudTripResult,
} from './musafirAuth';

export const MUSAFIR_DB_NAME = 'alawayn_musafir_offline_db';
export const MUSAFIR_DB_VERSION = 6;

export const MUSAFIR_STORAGE_KEYS = {
  tripMode: 'alawayn_musafir_trip_mode_v1',
  bannerDismissed: 'alawayn_musafir_banner_dismissed_v1',
  activeProviderId: 'alawayn_musafir_active_provider_v1',
} as const;

const STORE_TRIPS = 'trips';
const STORE_BOOKINGS = 'bookings';
const STORE_MANIFESTS = 'manifests';
const STORE_META = 'meta';
const META_DELETED_PROVIDER_IDS = 'deleted_provider_ids';
const META_ADMIN_BOOKING_DIAGNOSTICS = 'admin_booking_failure_diagnostics';
const META_DISMISSED_BOOKING_IDS = 'passenger_dismissed_booking_ids';
const STORE_AUDIT_LOGS = 'audit_logs';
const STORE_OUTBOX = 'outbox';
const STORE_PROVIDERS = 'providers';
const STORE_TEMP_DOC_BLOBS = 'temp_doc_blobs';
const STORE_LEDGER_ENTRIES = 'ledger_entries';
const STORE_INQUIRY_THREADS = 'inquiry_threads';
const STORE_INQUIRY_MESSAGES = 'inquiry_messages';

export interface TempTravelDocumentRecord {
  fileKey: string;
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  bookingId: string;
  tripId: string;
  type: TravelDocumentType;
  providerOwnerUid: string;
  uploaderUid: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  createdAt: string;
}

// Pure in-memory fallback when IndexedDB is unavailable (e.g. strict webview / SSR / Node QA tests)
const memoryFallback = {
  trips: new Map<string, MusafirTrip>(),
  bookings: new Map<string, MusafirBooking>(),
  manifests: new Map<string, MusafirManifest>(),
  meta: new Map<string, unknown>(),
  auditLogs: new Map<string, MusafirAuditLogEntry>(),
  outbox: new Map<string, MusafirOutboxItem>(),
  providers: new Map<string, MusafirProvider>(),
  tempDocBlobs: new Map<string, TempTravelDocumentRecord>(),
  ledgerEntries: new Map<string, MusafirLedgerEntry>(),
  inquiryThreads: new Map<string, MusafirInquiryThread>(),
  inquiryMessages: new Map<string, MusafirInquiryMessage>(),
  seeded: false,
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function hasIndexedDb(): boolean {
  return isBrowser() && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function openMusafirDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(MUSAFIR_DB_NAME, MUSAFIR_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_TRIPS)) {
          db.createObjectStore(STORE_TRIPS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BOOKINGS)) {
          const bookingsStore = db.createObjectStore(STORE_BOOKINGS, { keyPath: 'id' });
          bookingsStore.createIndex('tripId', 'tripId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_MANIFESTS)) {
          db.createObjectStore(STORE_MANIFESTS, { keyPath: 'tripId' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        // Added in v2 without disturbing any v1 data
        if (!db.objectStoreNames.contains(STORE_AUDIT_LOGS)) {
          const auditStore = db.createObjectStore(STORE_AUDIT_LOGS, { keyPath: 'id' });
          auditStore.createIndex('tripId', 'tripId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const outboxStore = db.createObjectStore(STORE_OUTBOX, { keyPath: 'opId' });
          outboxStore.createIndex('status', 'status', { unique: false });
        }
        // Added in v3 without disturbing any v1/v2 data
        if (!db.objectStoreNames.contains(STORE_PROVIDERS)) {
          const provStore = db.createObjectStore(STORE_PROVIDERS, { keyPath: 'id' });
          provStore.createIndex('ownerUid', 'ownerUid', { unique: false });
        }
        // Added in v4: temporary binary Blob store strictly for offline Outbox document uploads (deleted after upload)
        if (!db.objectStoreNames.contains(STORE_TEMP_DOC_BLOBS)) {
          const tempStore = db.createObjectStore(STORE_TEMP_DOC_BLOBS, { keyPath: 'fileKey' });
          tempStore.createIndex('bookingId', 'bookingId', { unique: false });
        }
        // Added in v5: isolated double-entry accounting ledger store
        if (!db.objectStoreNames.contains(STORE_LEDGER_ENTRIES)) {
          const ledgerStore = db.createObjectStore(STORE_LEDGER_ENTRIES, { keyPath: 'id' });
          ledgerStore.createIndex('providerId', 'providerId', { unique: false });
          ledgerStore.createIndex('customerPhone', 'customerPhone', { unique: false });
          ledgerStore.createIndex('bookingId', 'bookingId', { unique: false });
          ledgerStore.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
        }
        // Added in v6: isolated inquiry-only chat stores (completely separate from bookings & ledger)
        if (!db.objectStoreNames.contains(STORE_INQUIRY_THREADS)) {
          const thStore = db.createObjectStore(STORE_INQUIRY_THREADS, { keyPath: 'id' });
          thStore.createIndex('providerId', 'providerId', { unique: false });
          thStore.createIndex('tripId', 'tripId', { unique: false });
          thStore.createIndex('customerUid', 'customerUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_INQUIRY_MESSAGES)) {
          const msgStore = db.createObjectStore(STORE_INQUIRY_MESSAGES, { keyPath: 'id' });
          msgStore.createIndex('threadId', 'threadId', { unique: false });
          msgStore.createIndex('providerId', 'providerId', { unique: false });
          msgStore.createIndex('tripId', 'tripId', { unique: false });
          msgStore.createIndex('messageId', 'messageId', { unique: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function idbReqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function isProdRuntime(): boolean {
  try {
    return Boolean(import.meta.env?.PROD);
  } catch {
    return false;
  }
}

function isSandboxProviderRecord(provider: MusafirProvider): boolean {
  return provider.authLinkMode === 'local_sandbox' || provider.authLinkMode === 'local_demo';
}

function isSandboxTripRecord(trip: MusafirTrip): boolean {
  return isSeedMusafirTripId(trip.id) || trip.dataSource === 'sandbox';
}

function ensureMemorySeeded(): void {
  if (memoryFallback.seeded) return;
  for (const prov of MUSAFIR_PROVIDERS) {
    memoryFallback.providers.set(prov.id, clone({ ...prov, authLinkMode: 'local_sandbox' }));
  }
  for (const trip of createSeedMusafirTrips()) {
    memoryFallback.trips.set(trip.id, clone({ ...trip, dataSource: 'sandbox' }));
  }
  memoryFallback.seeded = true;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  return `${prefix}_${stamp}_${rand}`;
}

function generateReferenceCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'MSF-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function calculateParcelPrice(trip: MusafirTrip, weightKg: number): number {
  const base = trip.parcelBasePrice ?? 0;
  const perKg = trip.parcelPerKgPrice ?? 0;
  const safeWeight = Math.max(0.5, Number.isFinite(weightKg) ? weightKg : 1);
  return roundCurrencyAmount(base + safeWeight * perKg, trip.currency);
}

export function buildManifestFromTripAndBookings(
  trip: MusafirTrip,
  tripBookings: MusafirBooking[],
): MusafirManifest {
  const activeBookings = tripBookings.filter(
    (b) => b.status !== 'cancelled' && b.status !== 'rejected' && b.status !== 'cancelled_payment_timeout',
  );
  const occupiedSeats = trip.seats.filter((s) => s.status !== 'available').length;
  const availableSeats = Math.max(0, trip.totalSeats - occupiedSeats);

  const passengers = activeBookings
    .filter((b) => (b.kind === 'seat' || b.kind === 'full_vehicle') && b.passenger)
    .map((b) => ({
      bookingId: b.id,
      referenceCode: b.referenceCode,
      seatNumbers: b.seatNumbers,
      fullName: b.passenger!.fullName,
      phone: b.passenger!.phone,
      gender: b.passenger!.gender,
      idOrPassportNumber: b.passenger!.idOrPassportNumber,
      customerType: b.customerType,
      channel: b.channel,
      boardingLabel: getCityNameAr(b.passenger!.boardingCityId),
      dropoffLabel: getCityNameAr(b.passenger!.dropoffCityId),
      kind: b.kind as 'seat' | 'full_vehicle',
    }));

  const shipments = activeBookings
    .filter((b) => b.kind === 'parcel' && b.shipment)
    .map((b) => ({
      bookingId: b.id,
      referenceCode: b.referenceCode,
      senderName: b.shipment!.senderName,
      senderPhone: b.shipment!.senderPhone,
      recipientName: b.shipment!.recipientName,
      recipientPhone: b.shipment!.recipientPhone,
      weightKg: b.shipment!.weightKg,
      description: b.shipment!.description,
      codAmount: b.shipment!.codAmount,
      currency: b.shipment!.currency,
      dropoffLabel: getCityNameAr(b.shipment!.dropoffCityId),
    }));

  const finMap = new Map<
    CurrencyCode,
    {
      currency: CurrencyCode;
      subtotal: number;
      commission: number;
      collectedByBreakdown: Partial<Record<CollectedBy, number>>;
    }
  >();

  for (const b of activeBookings) {
    const c = b.financials.currency;
    const entry = finMap.get(c) ?? {
      currency: c,
      subtotal: 0,
      commission: 0,
      collectedByBreakdown: {},
    };
    entry.subtotal = roundCurrencyAmount(entry.subtotal + b.financials.subtotalAmount, c);
    entry.commission = roundCurrencyAmount(entry.commission + b.financials.commissionAmount, c);
    const prevCol = entry.collectedByBreakdown[b.financials.collectedBy] ?? 0;
    entry.collectedByBreakdown[b.financials.collectedBy] = roundCurrencyAmount(
      prevCol + b.financials.subtotalAmount,
      c,
    );
    finMap.set(c, entry);
  }

  return {
    tripId: trip.id,
    routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
    departureDate: trip.departureDate,
    departureTime: trip.departureTime,
    vehicleLabel: trip.vehicleModelLabel,
    plateNumber: trip.plateNumber,
    providerName: trip.provider.name,
    providerPhone: trip.provider.phone,
    verificationStatus: trip.provider.verificationStatus,
    updatedAt: new Date().toISOString(),
    totalSeats: trip.totalSeats,
    seatsTotal: trip.totalSeats,
    availableSeats,
    occupiedSeats,
    isFullCharter: Boolean(trip.fullCharterBookingId),
    stopsSummary: trip.stops.map((s) => `${s.label} (${s.estimatedTime})`),
    passengers,
    shipments,
    financialTotals: Array.from(finMap.values()),
  };
}

function buildLedgerOutboxItem(entry: MusafirLedgerEntry): MusafirOutboxItem {
  return {
    opId: generateId('op'),
    idempotencyKey: `ledger:${entry.idempotencyKey}`,
    type: 'sync_ledger_entry',
    tripId: entry.tripId || entry.providerId,
    bookingId: entry.bookingId || entry.id,
    expectedTripVersion: 0,
    channel: 'office_walk_in',
    seatNumbers: [],
    payload: {
      ledgerEntryId: entry.id,
      providerId: entry.providerId,
      providerOwnerUid: entry.providerOwnerUid,
      entryType: entry.entryType,
      currency: entry.currency,
      debitAmount: entry.debitAmount,
      creditAmount: entry.creditAmount,
    },
    status: 'pending',
    attempts: 0,
    createdAt: entry.createdAt,
    updatedAt: entry.createdAt,
  };
}

interface AtomicBookingTransitionBundle {
  result: MusafirAtomicBookingResult;
  auditEntry?: MusafirAuditLogEntry;
  outboxItem?: MusafirOutboxItem;
  ledgerEntries?: MusafirLedgerEntry[];
  ledgerOutboxItems?: MusafirOutboxItem[];
}

/**
 * Pure atomic transition shared between the IndexedDB readwrite transaction
 * and the in-memory fallback (so concurrency semantics are identical everywhere).
 */
function applyAtomicBookingTransition(
  trip: MusafirTrip,
  existingTripBookings: MusafirBooking[],
  input: MusafirAtomicBookingInput,
  linkedInquiryThread?: MusafirInquiryThread,
): AtomicBookingTransitionBundle {
  if (input.expectedVersion !== undefined && trip.version !== input.expectedVersion) {
    return {
      result: {
        ok: false,
        code: 'VERSION_CONFLICT',
        message: 'تم تحديث حالة المقاعد للتو من نافذة أخرى. أعد المراجعة وحاول مجدداً.',
      },
    };
  }

  if (trip.publicationStatus && trip.publicationStatus !== 'published') {
    return {
      result: {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'هذه الرحلة غير منشورة للركاب حالياً (مسودة / متوقفة / مؤرشفة).',
      },
    };
  }

  const channel = input.channel ?? (input.customerType === 'walk_in' ? 'office_walk_in' : 'app');
  const effectiveRequiredDoc = resolveEffectiveRequiredDocumentType(
    trip.requiredDocumentType,
    trip.tripScope === 'international' ? 'passport' : 'none',
    linkedInquiryThread?.requiredDocumentType,
    input.requiredDocumentType,
  );

  if (channel !== 'office_walk_in' && input.kind !== 'parcel' && effectiveRequiredDoc !== 'none') {
    const provided = new Set<TravelDocumentType>(input.providedDocumentTypes ?? []);
    if (input.travelDocuments?.id_card) provided.add('id_card');
    if (input.travelDocuments?.passport) provided.add('passport');

    const needsId = effectiveRequiredDoc === 'id_card' || effectiveRequiredDoc === 'both';
    const needsPassport = effectiveRequiredDoc === 'passport' || effectiveRequiredDoc === 'both';
    const missingId = needsId && !provided.has('id_card');
    const missingPassport = needsPassport && !provided.has('passport');

    if (missingId || missingPassport) {
      const missingMsg =
        missingId && missingPassport
          ? 'يشترط المزوّد إرفاق صورة الجواز وصورة البطاقة الشخصية معاً قبل تأكيد الحجز (عبر مسار المرفقات المحمي).'
          : missingPassport
            ? 'يشترط المزوّد إرفاق صورة جواز السفر قبل تأكيد الحجز (عبر مسار المرفقات المحمي).'
            : 'يشترط المزوّد إرفاق صورة البطاقة الشخصية قبل تأكيد الحجز (عبر مسار المرفقات المحمي).';
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: missingMsg,
        },
      };
    }
  }
  const nextTrip = clone(trip);
  const nowIso = new Date().toISOString();
  const bookingId = generateId('mbk');
  const referenceCode = generateReferenceCode();
  const collectedBy = input.collectedByOverride ?? trip.provider.defaultCollectedBy;
  const isNegotiation =
    (input.kind === 'seat' && trip.bookingModel === 'seat_negotiable') ||
    (input.kind === 'full_vehicle' && trip.bookingModel === 'full_vehicle_negotiable');

  const normalizedPhone =
    input.kind === 'parcel' ? '' : normalizeMusafirPhone(input.passenger?.phone || '');

  if (input.kind !== 'parcel' && normalizedPhone) {
    const duplicate = existingTripBookings.find((b) => {
      if (b.tripId !== trip.id) return false;
      if (b.kind === 'parcel') return false;
      if (b.status === 'cancelled' || b.status === 'rejected' || b.status === 'cancelled_payment_timeout') return false;
      const existingNorm = b.normalizedPhone || normalizeMusafirPhone(b.passenger?.phone || '');
      return Boolean(existingNorm) && existingNorm === normalizedPhone;
    });
    if (duplicate) {
      return {
        result: {
          ok: false,
          code: 'DUPLICATE_PHONE_BOOKING',
          existingBookingRef: duplicate.referenceCode,
          message: `DUPLICATE_PHONE_BOOKING: يوجد حجز نشط بالفعل بنفس رقم الهاتف على هذه الرحلة (مرجع الحجز السابق: ${duplicate.referenceCode}). لإضافة أو تعديل المقاعد يُرجى مراجعة المكتب لتحديث الحجز القائم.`,
        },
      };
    }
  }

  let assignedSeatNumbers: string[] = [];
  let subtotalAmount = 0;

  if (input.kind === 'parcel') {
    if (!trip.supportsParcels) {
      return {
        result: {
          ok: false,
          code: 'PARCEL_NOT_SUPPORTED',
          message: 'هذه الرحلة لا تدعم شحن الطرود والرسائل.',
        },
      };
    }
    const shipment = input.shipment;
    if (
      !shipment ||
      !shipment.senderName.trim() ||
      !shipment.senderPhone.trim() ||
      !shipment.recipientName.trim() ||
      !shipment.recipientPhone.trim() ||
      !shipment.description.trim()
    ) {
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'يرجى إكمال بيانات المرسِل والمستلِم ووصف الطرد.',
        },
      };
    }
    if (trip.maxParcelWeightKg && shipment.weightKg > trip.maxParcelWeightKg) {
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: `الوزن الأقصى المسموح للطرد في هذه الرحلة هو ${trip.maxParcelWeightKg} كجم.`,
        },
      };
    }
    // Parcel bookings stay strictly isolated from human seat counters
    nextTrip.parcelCount = (nextTrip.parcelCount ?? 0) + 1;
    subtotalAmount = calculateParcelPrice(trip, shipment.weightKg);
  } else if (input.kind === 'full_vehicle') {
    if (!trip.allowFullCharter) {
      return {
        result: {
          ok: false,
          code: 'FULL_CHARTER_UNAVAILABLE',
          message: 'هذه الرحلة لا تتيح خيار حجز المركبة بالكامل.',
        },
      };
    }
    if (trip.fullCharterBookingId) {
      return {
        result: {
          ok: false,
          code: 'FULL_CHARTER_ALREADY_BOOKED',
          message: 'تم حجز هذه المركبة بالكامل بالفعل.',
        },
      };
    }
    const occupiedSeats = trip.seats
      .filter((s) => s.status !== 'available')
      .map((s) => s.seatNumber);
    if (occupiedSeats.length > 0) {
      return {
        result: {
          ok: false,
          code: 'FULL_CHARTER_UNAVAILABLE',
          message: `لا يمكن تأجير المركبة بالكامل لوجود مقاعد محجوزة/معلقة (${occupiedSeats.join(', ')}).`,
          conflictingSeats: occupiedSeats,
        },
      };
    }
    if (!input.passenger || !input.passenger.fullName.trim() || !input.passenger.phone.trim()) {
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'يرجى إدخال اسم ورقم هاتف الراكب المسؤول عن حجز المركبة.',
        },
      };
    }
    // Atomically lock ALL seats for the full charter
    assignedSeatNumbers = nextTrip.seats.map((s) => s.seatNumber);
    nextTrip.seats = nextTrip.seats.map((s) => ({
      ...s,
      status: 'charter_locked',
      reservedByBookingId: bookingId,
      genderLock: input.passenger!.gender,
      channel,
    }));
    nextTrip.fullCharterBookingId = bookingId;
    const baseCharter = trip.fullCharterPrice ?? trip.seatPrice * trip.totalSeats;
    subtotalAmount =
      isNegotiation && input.offeredNegotiationAmount && input.offeredNegotiationAmount > 0
        ? input.offeredNegotiationAmount
        : baseCharter;
  } else {
    if (trip.fullCharterBookingId) {
      return {
        result: {
          ok: false,
          code: 'FULL_CHARTER_ALREADY_BOOKED',
          message: 'المركبة محجوزة بالكامل ولا تتوفر مقاعد فردية حالياً.',
        },
      };
    }
    const requested = Array.from(new Set(input.seatNumbers ?? []));
    if (requested.length === 0) {
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'يرجى اختيار مقعد واحد على الأقل.',
        },
      };
    }
    if (!input.passenger || !input.passenger.fullName.trim() || !input.passenger.phone.trim()) {
      return {
        result: {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'يرجى إدخال اسم ورقم هاتف الراكب الفعلي.',
        },
      };
    }

    const seatByNum = new Map(nextTrip.seats.map((s) => [s.seatNumber, s]));
    const conflictingSeats: string[] = [];
    for (const num of requested) {
      const seat = seatByNum.get(num);
      if (!seat || seat.status !== 'available') {
        conflictingSeats.push(num);
      }
    }
    if (conflictingSeats.length > 0) {
      return {
        result: {
          ok: false,
          code: 'SEAT_CONFLICT',
          message: `المقعد (${conflictingSeats.join(', ')}) محجوز أو محجوز مبدئياً بالفعل (حماية ضد الحجز المزدوج).`,
          conflictingSeats,
        },
      };
    }

    const seatStatus = isNegotiation ? 'held' : 'booked';
    const holdExpiresAt = isNegotiation
      ? new Date(Date.now() + 20 * 60 * 1000).toISOString()
      : undefined;

    nextTrip.seats = nextTrip.seats.map((s) =>
      requested.includes(s.seatNumber)
        ? {
            ...s,
            status: seatStatus,
            reservedByBookingId: bookingId,
            holdExpiresAt,
            genderLock: input.passenger!.gender,
            channel,
          }
        : s,
    );
    assignedSeatNumbers = requested;
    subtotalAmount =
      isNegotiation && input.offeredNegotiationAmount && input.offeredNegotiationAmount > 0
        ? input.offeredNegotiationAmount
        : trip.seatPrice * requested.length;
  }

  nextTrip.version = (trip.version ?? 1) + 1;
  nextTrip.updatedAt = nowIso;

  const commissionSpec = resolveCommissionSpec(trip);
  const bookingSeatCount =
    input.kind === 'full_vehicle'
      ? Math.max(1, trip.totalSeats)
      : input.kind === 'seat'
        ? assignedSeatNumbers.length
        : 0;

  const financials = calculateMusafirFinancials({
    subtotalAmount,
    currency: trip.currency,
    commissionRate: commissionSpec.legacyRate,
    commissionMode: commissionSpec.mode,
    commissionValue: commissionSpec.value,
    commissionCurrency: commissionSpec.currency,
    seatCount: bookingSeatCount,
    collectedBy,
    isNegotiationPending: isNegotiation,
    settlementStatusOverride: 'unsettled',
  });

  const sanitizedDocuments = sanitizeBookingDocumentsMap(input.travelDocuments);

  const booking: MusafirBooking = {
    id: bookingId,
    referenceCode,
    tripId: trip.id,
    providerId: trip.providerId,
    providerName: trip.provider.name,
    kind: input.kind,
    customerType: input.customerType,
    channel,
    bookedByUserId: input.bookedByUserId,
    bookedByLabel: input.bookedByLabel,
    seatNumbers: assignedSeatNumbers,
    passenger: input.kind === 'parcel' ? undefined : clone(input.passenger),
    shipment: input.kind === 'parcel' ? clone(input.shipment) : undefined,
    offeredNegotiationAmount: isNegotiation ? input.offeredNegotiationAmount : undefined,
    financials: {
      ...financials,
      settlementStatus: 'unsettled',
    },
    status: isNegotiation ? 'pending_negotiation' : 'confirmed',
    paymentStatus: 'unpaid',
    routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
    departureDate: trip.departureDate,
    departureTime: trip.departureTime,
    vehicleLabel: trip.vehicleModelLabel,
    createdAt: nowIso,
    syncState: 'pending_sync',
    providerOwnerUid: (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim(),
    documents: sanitizedDocuments,
    paymentMode: input.paymentMode,
    paymentMethod: input.paymentMethod,
    initialPaidAmount: input.initialPaidAmount,
    transferRef: input.transferRef?.trim() || undefined,
    transferProvider: input.transferProvider?.trim() || undefined,
    paymentDueDate: input.paymentDueDate?.trim() || undefined,
    inquiryThreadId: input.inquiryThreadId?.trim() || undefined,
    requiredDocumentType: effectiveRequiredDoc !== 'none' ? effectiveRequiredDoc : undefined,
    normalizedPhone: normalizedPhone || undefined,
  };

  const manifest = buildManifestFromTripAndBookings(nextTrip, [...existingTripBookings, booking]);

  const auditAction =
    input.kind === 'full_vehicle'
      ? 'full_charter_locked'
      : input.kind === 'parcel'
        ? 'parcel_registered'
        : 'booking_created';

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: trip.id,
    bookingId: booking.id,
    action: auditAction,
    actorId: input.bookedByUserId,
    actorLabel: input.bookedByLabel,
    summary:
      input.kind === 'full_vehicle'
        ? `قفل المركبة بالكامل (${assignedSeatNumbers.length}/${trip.totalSeats} مقعد) للمرجع ${referenceCode}`
        : input.kind === 'parcel'
          ? `تسجيل طرد مستقل (${booking.shipment?.weightKg ?? 0} كجم) دون المساس بعداد المقاعد — ${referenceCode}`
          : `حجز مقاعد (${assignedSeatNumbers.join(', ')}) عبر ${channel === 'office_walk_in' ? 'شباك المكتب' : 'التطبيق'} — ${referenceCode}`,
    metadata: {
      seatNumbers: assignedSeatNumbers,
      seatsTotal: trip.totalSeats,
      preservedParcelsCount: nextTrip.parcelCount,
      currency: financials.currency,
      amount: financials.subtotalAmount,
    },
    createdAt: nowIso,
  };

  const opId = generateId('op');
  const outboxItem: MusafirOutboxItem = {
    opId,
    idempotencyKey: `${booking.id}:create`,
    type: 'create_booking',
    tripId: trip.id,
    bookingId: booking.id,
    expectedTripVersion: trip.version,
    channel,
    seatNumbers: assignedSeatNumbers,
    bookingKind: input.kind,
    payload: {
      referenceCode: booking.referenceCode,
      providerId: booking.providerId,
      providerOwnerUid: booking.providerOwnerUid || '',
      kind: booking.kind,
      customerType: booking.customerType,
      seatNumbers: assignedSeatNumbers,
      passenger: booking.passenger ?? null,
      shipment: booking.shipment ?? null,
      financials: booking.financials,
      status: booking.status,
      paymentStatus: booking.paymentStatus ?? 'unpaid',
      bookedByUserId: booking.bookedByUserId,
      bookedByLabel: booking.bookedByLabel,
      documents: sanitizedDocuments ?? null,
      inquiryThreadId: booking.inquiryThreadId ?? null,
      requiredDocumentType: booking.requiredDocumentType ?? null,
      normalizedPhone: booking.normalizedPhone ?? null,
    },
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const ledgerEntries =
    booking.status === 'confirmed'
      ? buildBookingConfirmationLedgerEntries(
          booking,
          trip,
          { uid: input.bookedByUserId, label: input.bookedByLabel },
          nowIso,
        )
      : [];
  const ledgerOutboxItems = ledgerEntries.map(buildLedgerOutboxItem);

  return {
    result: { ok: true, booking, updatedTrip: nextTrip, manifest },
    auditEntry,
    outboxItem,
    ledgerEntries,
    ledgerOutboxItems,
  };
}

export interface GetMusafirTripsOptions {
  /** When false, hides seed/mock trips from mockMusafirData.ts (production mode or when real trips exist). */
  includeMockData?: boolean;
  /** When false, never seeds mock trips into IndexedDB/memory when empty. */
  allowSeed?: boolean;
}

export async function getMusafirTrips(options?: GetMusafirTripsOptions): Promise<MusafirTrip[]> {
  const includeMockData = options?.includeMockData ?? true;
  const allowSeed = options?.allowSeed ?? includeMockData;
  const db = await openMusafirDb();
  if (!db) {
    if (allowSeed) {
      ensureMemorySeeded();
    }
    const items = Array.from(memoryFallback.trips.values()).map(clone);
    const filtered = includeMockData ? items : items.filter((t) => !isSeedMusafirTripId(t.id) && t.dataSource !== 'sandbox');
    return filtered.sort((a, b) =>
      `${a.departureDate} ${a.departureTime}`.localeCompare(`${b.departureDate} ${b.departureTime}`),
    );
  }

  const tx = db.transaction(STORE_TRIPS, allowSeed ? 'readwrite' : 'readonly');
  const store = tx.objectStore(STORE_TRIPS);
  const existing = (await idbReqToPromise(store.getAll())) as MusafirTrip[];

  if (existing.length === 0 && allowSeed) {
    const seeds = createSeedMusafirTrips().map((s) => ({ ...s, dataSource: 'sandbox' as const }));
    for (const trip of seeds) {
      store.put(trip);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Seed tx failed'));
    });
    return includeMockData ? seeds : [];
  }

  const filtered = includeMockData
    ? existing
    : existing.filter((t) => !isSeedMusafirTripId(t.id) && t.dataSource !== 'sandbox');

  return filtered.sort((a, b) =>
    `${a.departureDate} ${a.departureTime}`.localeCompare(`${b.departureDate} ${b.departureTime}`),
  );
}

export async function getMusafirBookings(): Promise<MusafirBooking[]> {
  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    return Array.from(memoryFallback.bookings.values())
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  const tx = db.transaction(STORE_BOOKINGS, 'readonly');
  const all = (await idbReqToPromise(tx.objectStore(STORE_BOOKINGS).getAll())) as MusafirBooking[];
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Persists cloud-fetched musafirBookings into local IndexedDB without overwriting
 * records that have unsynced local edits (local_only / pending_sync / conflict).
 */
export async function upsertCloudMusafirBookings(
  cloudBookings: MusafirBooking[],
  options?: { deletedProviderIds?: string[] },
): Promise<number> {
  if (cloudBookings.length === 0) return 0;
  const db = await openMusafirDb();
  const deletedProviderIdSet = new Set(
    (options?.deletedProviderIds ?? []).map((id) => id.trim()).filter(Boolean),
  );
  let written = 0;

  if (!db) {
    ensureMemorySeeded();
    for (const cb of cloudBookings) {
      const existing = memoryFallback.bookings.get(cb.id);
      if (existing && existing.syncState !== 'synced') {
        continue;
      }
      memoryFallback.bookings.set(cb.id, clone({ ...cb, syncState: 'synced' }));
      written += 1;
    }
    return written;
  }

  const existingTx = db.transaction(STORE_BOOKINGS, 'readonly');
  const existingList = (await idbReqToPromise(
    existingTx.objectStore(STORE_BOOKINGS).getAll(),
  )) as MusafirBooking[];
  const existingById = new Map(existingList.map((b) => [b.id, b]));

  const toWrite: MusafirBooking[] = [];
  for (const cb of cloudBookings) {
    const existing = existingById.get(cb.id);
    if (existing && existing.syncState !== 'synced') {
      continue;
    }
    const cleanProvId = (cb.providerId ?? '').trim();
    const isExplicitlyDeletedOrCloudOrphan =
      cb.orphanedProvider === true ||
      cb.providerLifecycleStatus === 'orphaned_provider' ||
      (Boolean(cleanProvId) && deletedProviderIdSet.has(cleanProvId));
    const preserveOrphaned = Boolean(
      isExplicitlyDeletedOrCloudOrphan ||
        (existing &&
          (existing.orphanedProvider || existing.providerLifecycleStatus === 'orphaned_provider') &&
          existing.orphanedReason &&
          existing.orphanedReason !== 'مكتب محذوف'),
    );
    const preserveArchived = Boolean(
      cb.isArchived || (existing?.isArchived && (preserveOrphaned || Boolean(existing.archivedBy))),
    );
    toWrite.push({
      ...existing,
      ...cb,
      routeSummary: cb.routeSummary || existing?.routeSummary || cb.tripId,
      departureDate: cb.departureDate || existing?.departureDate || '',
      departureTime: cb.departureTime || existing?.departureTime || '',
      vehicleLabel: cb.vehicleLabel || existing?.vehicleLabel || '',
      ...(preserveOrphaned
        ? {
            orphanedProvider: true,
            providerLifecycleStatus: 'orphaned_provider' as const,
            orphanedAt: cb.orphanedAt ?? existing?.orphanedAt,
            orphanedReason: cb.orphanedReason ?? existing?.orphanedReason,
          }
        : {
            orphanedProvider: undefined,
            providerLifecycleStatus: undefined,
            orphanedAt: undefined,
            orphanedReason: undefined,
          }),
      ...(preserveArchived
        ? {
            isArchived: true,
            archivedAt: cb.archivedAt ?? existing?.archivedAt,
            archivedBy: cb.archivedBy ?? existing?.archivedBy,
          }
        : {
            isArchived: undefined,
            archivedAt: undefined,
            archivedBy: undefined,
          }),
      syncState: 'synced',
      lastSyncError: undefined,
    });
    written += 1;
  }

  if (toWrite.length === 0) return 0;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKINGS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKINGS);
    for (const rec of toWrite) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Cloud bookings cache write failed'));
  });

  return toWrite.length;
}

export async function getMusafirManifest(tripId: string): Promise<MusafirManifest | null> {
  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    const trip = memoryFallback.trips.get(tripId);
    if (!trip) return null;
    const tripBookings = Array.from(memoryFallback.bookings.values()).filter(
      (b) => b.tripId === tripId,
    );
    return buildManifestFromTripAndBookings(trip, tripBookings);
  }

  const tx = db.transaction([STORE_MANIFESTS, STORE_TRIPS, STORE_BOOKINGS], 'readonly');
  const trip = (await idbReqToPromise(tx.objectStore(STORE_TRIPS).get(tripId))) as
    | MusafirTrip
    | undefined;
  if (!trip) return null;

  const bookingsStore = tx.objectStore(STORE_BOOKINGS);
  const idx = bookingsStore.index('tripId');
  const tripBookings = (await idbReqToPromise(idx.getAll(tripId))) as MusafirBooking[];
  return buildManifestFromTripAndBookings(trip, tripBookings);
}

export async function getMusafirAuditLogs(tripId?: string): Promise<MusafirAuditLogEntry[]> {
  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    const items = Array.from(memoryFallback.auditLogs.values());
    const filtered = tripId ? items.filter((e) => e.tripId === tripId) : items;
    return filtered.map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  const tx = db.transaction(STORE_AUDIT_LOGS, 'readonly');
  const store = tx.objectStore(STORE_AUDIT_LOGS);
  const raw = tripId
    ? ((await idbReqToPromise(store.index('tripId').getAll(tripId))) as MusafirAuditLogEntry[])
    : ((await idbReqToPromise(store.getAll())) as MusafirAuditLogEntry[]);
  return raw.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getMusafirOutboxItems(): Promise<MusafirOutboxItem[]> {
  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    return Array.from(memoryFallback.outbox.values())
      .map(clone)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  const tx = db.transaction(STORE_OUTBOX, 'readonly');
  const raw = (await idbReqToPromise(tx.objectStore(STORE_OUTBOX).getAll())) as MusafirOutboxItem[];
  return raw.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function recordMusafirAuditLog(entry: MusafirAuditLogEntry): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.auditLogs.set(entry.id, clone(entry));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIT_LOGS, 'readwrite');
    tx.objectStore(STORE_AUDIT_LOGS).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Audit log write failed'));
  });
}

export async function saveMusafirOutboxItem(item: MusafirOutboxItem): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.outbox.set(item.opId, clone(item));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Outbox write failed'));
  });
}

export async function markBookingSyncState(
  bookingId: string,
  syncState: MusafirBooking['syncState'],
  lastSyncError?: string,
): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    const bk = memoryFallback.bookings.get(bookingId);
    if (bk) {
      memoryFallback.bookings.set(bookingId, { ...bk, syncState, lastSyncError });
    }
    return;
  }

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_BOOKINGS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKINGS);
    const req = store.get(bookingId);
    req.onsuccess = () => {
      const bk = req.result as MusafirBooking | undefined;
      if (bk) {
        store.put({ ...bk, syncState, lastSyncError });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function markTripSyncState(
  tripId: string,
  cloudSyncStatus: NonNullable<MusafirTrip['cloudSyncStatus']>,
  cloudSyncError?: string,
): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    const tr = memoryFallback.trips.get(tripId);
    if (tr) {
      memoryFallback.trips.set(tripId, {
        ...tr,
        dataSource: cloudSyncStatus === 'synced' ? 'cloud' : tr.dataSource,
        cloudSyncStatus,
        cloudSyncError,
      });
    }
    return;
  }

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    const store = tx.objectStore(STORE_TRIPS);
    const req = store.get(tripId);
    req.onsuccess = () => {
      const tr = req.result as MusafirTrip | undefined;
      if (tr) {
        store.put({
          ...tr,
          dataSource: cloudSyncStatus === 'synced' ? 'cloud' : tr.dataSource,
          cloudSyncStatus,
          cloudSyncError,
        });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Safely caches fetched cloud trips into the unified local trip store (IndexedDB / memory)
 * without overwriting a newer local optimistic version (e.g., pending offline seat locks).
 */
export async function cacheCloudMusafirTrips(cloudTrips: MusafirTrip[]): Promise<void> {
  if (!cloudTrips.length) return;
  const db = await openMusafirDb();
  if (!db) {
    for (const incoming of cloudTrips) {
      if (!incoming?.id || isSeedMusafirTripId(incoming.id) || incoming.dataSource === 'sandbox') {
        continue;
      }
      const existing = memoryFallback.trips.get(incoming.id);
      if (existing && (existing.version ?? 1) > (incoming.version ?? 1)) {
        continue;
      }
      memoryFallback.trips.set(incoming.id, clone(incoming));
    }
    return;
  }

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    const store = tx.objectStore(STORE_TRIPS);
    for (const incoming of cloudTrips) {
      if (!incoming?.id || isSeedMusafirTripId(incoming.id) || incoming.dataSource === 'sandbox') {
        continue;
      }
      const req = store.get(incoming.id);
      req.onsuccess = () => {
        const existing = req.result as MusafirTrip | undefined;
        if (existing && (existing.version ?? 1) > (incoming.version ?? 1)) {
          return;
        }
        if (existing?.orphanedProvider || existing?.publicationStatus === 'archived') {
          store.put(
            clone({
              ...incoming,
              publicationStatus: 'archived',
              archivedAt: incoming.archivedAt ?? existing.archivedAt,
              orphanedProvider: existing.orphanedProvider || incoming.orphanedProvider,
              orphanedAt: incoming.orphanedAt ?? existing.orphanedAt,
            }),
          );
          return;
        }
        store.put(clone(incoming));
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Removes locally cached trips that no longer exist in Firestore (e.g. deleted by admin on another device/session).
 * Never touches STORE_LEDGER_ENTRIES or STORE_BOOKINGS.
 */
export async function pruneRemovedCloudMusafirTrips(tripIds: string[]): Promise<number> {
  const cleaned = Array.from(new Set(tripIds.map((id) => id.trim()).filter(Boolean)));
  if (cleaned.length === 0) return 0;

  const db = await openMusafirDb();
  if (!db) {
    let removed = 0;
    for (const id of cleaned) {
      if (memoryFallback.trips.delete(id)) removed += 1;
      memoryFallback.manifests.delete(id);
    }
    return removed;
  }

  return await new Promise<number>((resolve) => {
    const tx = db.transaction([STORE_TRIPS, STORE_MANIFESTS], 'readwrite');
    const tripsStore = tx.objectStore(STORE_TRIPS);
    const manifestsStore = tx.objectStore(STORE_MANIFESTS);
    for (const id of cleaned) {
      tripsStore.delete(id);
      manifestsStore.delete(id);
    }
    tx.oncomplete = () => resolve(cleaned.length);
    tx.onerror = () => resolve(0);
  });
}

export async function bookMusafirAtomic(
  input: MusafirAtomicBookingInput,
): Promise<MusafirAtomicBookingResult> {
  const validSnapshot =
    input.tripSnapshot && input.tripSnapshot.id === input.tripId
      ? clone(input.tripSnapshot)
      : undefined;

  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    let trip = memoryFallback.trips.get(input.tripId);
    if (!trip && validSnapshot) {
      trip = validSnapshot;
      memoryFallback.trips.set(trip.id, clone(trip));
    }
    if (!trip) {
      return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة غير موجودة محلياً.' };
    }
    const tripBookings = Array.from(memoryFallback.bookings.values()).filter(
      (b) => b.tripId === input.tripId,
    );
    const linkedThread = input.inquiryThreadId
      ? memoryFallback.inquiryThreads.get(input.inquiryThreadId.trim())
      : undefined;
    const bundle = applyAtomicBookingTransition(trip, tripBookings, input, linkedThread);
    if (bundle.result.ok) {
      memoryFallback.trips.set(bundle.result.updatedTrip.id, clone(bundle.result.updatedTrip));
      memoryFallback.bookings.set(bundle.result.booking.id, clone(bundle.result.booking));
      memoryFallback.manifests.set(bundle.result.manifest.tripId, clone(bundle.result.manifest));
      if (bundle.auditEntry) memoryFallback.auditLogs.set(bundle.auditEntry.id, clone(bundle.auditEntry));
      if (bundle.outboxItem) memoryFallback.outbox.set(bundle.outboxItem.opId, clone(bundle.outboxItem));
      for (const le of bundle.ledgerEntries ?? []) {
        const exists = Array.from(memoryFallback.ledgerEntries.values()).some(
          (x) => x.idempotencyKey === le.idempotencyKey,
        );
        if (!exists) memoryFallback.ledgerEntries.set(le.id, clone(le));
      }
      for (const lo of bundle.ledgerOutboxItems ?? []) {
        memoryFallback.outbox.set(lo.opId, clone(lo));
      }
      if (bundle.result.booking.inquiryThreadId) {
        const currentLinked = memoryFallback.inquiryThreads.get(
          bundle.result.booking.inquiryThreadId,
        );
        if (currentLinked) {
          memoryFallback.inquiryThreads.set(
            currentLinked.id,
            clone({
              ...currentLinked,
              convertedBookingId: bundle.result.booking.id,
              convertedAt: bundle.result.booking.createdAt,
              updatedAt: bundle.result.booking.createdAt,
            }),
          );
        }
      }
    }
    if (bundle.result.ok) {
      void emitMusafirLifecycleNotification(
        buildMusafirLifecycleNotificationMeta({
          event: 'new_booking',
          booking: bundle.result.booking,
          senderUid: input.bookedByUserId,
          senderName: input.bookedByLabel,
        }),
      );
    }
    return bundle.result;
  }

  return new Promise<MusafirAtomicBookingResult>((resolve) => {
    const tx = db.transaction(
      [
        STORE_TRIPS,
        STORE_BOOKINGS,
        STORE_MANIFESTS,
        STORE_AUDIT_LOGS,
        STORE_OUTBOX,
        STORE_LEDGER_ENTRIES,
        STORE_INQUIRY_THREADS,
      ],
      'readwrite',
    );
    const tripsStore = tx.objectStore(STORE_TRIPS);
    const bookingsStore = tx.objectStore(STORE_BOOKINGS);
    const manifestsStore = tx.objectStore(STORE_MANIFESTS);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    const outboxStore = tx.objectStore(STORE_OUTBOX);
    const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
    const inquiryThreadsStore = tx.objectStore(STORE_INQUIRY_THREADS);

    let settledResult: MusafirAtomicBookingResult = {
      ok: false,
      code: 'TRIP_NOT_FOUND',
      message: 'تعذّر إتمام الحجز.',
    };

    const tripReq = tripsStore.get(input.tripId);
    tripReq.onerror = () => {
      settledResult = { ok: false, code: 'TRIP_NOT_FOUND', message: 'تعذّر قراءة بيانات الرحلة.' };
    };

    tripReq.onsuccess = () => {
      const existingTrip = tripReq.result as MusafirTrip | undefined;
      const trip = existingTrip ?? validSnapshot;
      if (!trip) {
        settledResult = { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة غير موجودة.' };
        return;
      }
      if (!existingTrip && validSnapshot) {
        tripsStore.put(validSnapshot);
      }

      const idx = bookingsStore.index('tripId');
      const bkReq = idx.getAll(input.tripId);
      bkReq.onsuccess = () => {
        const existingBookings = (bkReq.result as MusafirBooking[]) ?? [];
        const finalizeTransition = (linkedThread?: MusafirInquiryThread) => {
          const bundle = applyAtomicBookingTransition(trip, existingBookings, input, linkedThread);
          settledResult = bundle.result;
          if (bundle.result.ok) {
            const confirmedBooking = bundle.result.booking;
            tripsStore.put(bundle.result.updatedTrip);
            bookingsStore.put(confirmedBooking);
            manifestsStore.put(bundle.result.manifest);
            if (bundle.auditEntry) auditStore.put(bundle.auditEntry);
            if (bundle.outboxItem) outboxStore.put(bundle.outboxItem);
            for (const le of bundle.ledgerEntries ?? []) {
              ledgerStore.put(le);
            }
            for (const lo of bundle.ledgerOutboxItems ?? []) {
              outboxStore.put(lo);
            }
            if (linkedThread && confirmedBooking.inquiryThreadId) {
              inquiryThreadsStore.put({
                ...linkedThread,
                convertedBookingId: confirmedBooking.id,
                convertedAt: confirmedBooking.createdAt,
                updatedAt: confirmedBooking.createdAt,
              });
            }
          }
        };

        const cleanThreadId = input.inquiryThreadId?.trim();
        if (cleanThreadId) {
          const thReq = inquiryThreadsStore.get(cleanThreadId);
          thReq.onsuccess = () => {
            finalizeTransition(thReq.result as MusafirInquiryThread | undefined);
          };
          thReq.onerror = () => finalizeTransition(undefined);
        } else {
          finalizeTransition(undefined);
        }
      };
    };

    tx.oncomplete = () => {
      if (settledResult.ok) {
        void emitMusafirLifecycleNotification(
          buildMusafirLifecycleNotificationMeta({
            event: 'new_booking',
            booking: settledResult.booking,
            senderUid: input.bookedByUserId,
            senderName: input.bookedByLabel,
          }),
        );
      }
      resolve(settledResult);
    };
    tx.onerror = () =>
      resolve({
        ok: false,
        code: 'VERSION_CONFLICT',
        message: 'حدث تعارض أثناء تحديث قاعدة البيانات المحلية. يرجى المحاولة مجدداً.',
      });
    tx.onabort = () => resolve(settledResult);
  });
}

export interface CancelMusafirBookingResult {
  ok: boolean;
  message: string;
  restoredSeatsCount?: number;
  seatsTotal?: number;
  preservedParcelsCount?: number;
  auditEntry?: MusafirAuditLogEntry;
}

/**
 * Atomically cancels a booking:
 * - Full Charter Unlock: clears fullCharterBookingId and restores ALL charter-locked
 *   seats back to seatsTotal (available), while keeping every parcel/shipment booking intact!
 * - Seat booking: releases only the booking's assigned seats.
 * - Parcel booking: decrements parcelCount without touching passenger seats.
 * - Always writes an Audit Log entry and enqueues an outbox sync operation.
 */
export async function cancelMusafirBooking(
  bookingId: string,
  actor?: { id: string; label: string },
  options?: { refundAmount?: number; reason?: string },
): Promise<CancelMusafirBookingResult> {
  const db = await openMusafirDb();
  const actorId = actor?.id ?? 'local_operator';
  const actorLabel = actor?.label ?? 'المستخدم / مشغّل محلي';

  const applyCancel = (
    booking: MusafirBooking,
    trip: MusafirTrip | undefined,
    tripBookings: MusafirBooking[],
    existingBookingLedgerEntries: MusafirLedgerEntry[],
    bookingOutboxItems: MusafirOutboxItem[],
  ): {
    updatedTrip?: MusafirTrip;
    updatedBooking?: MusafirBooking;
    deleteLocalBookingRecord: boolean;
    outboxIdsToDelete: string[];
    tempDocFileKeysToDelete: string[];
    manifest?: MusafirManifest;
    auditEntry: MusafirAuditLogEntry;
    outboxItem?: MusafirOutboxItem;
    reversalEntries: MusafirLedgerEntry[];
    ledgerOutboxItems: MusafirOutboxItem[];
    restoredSeatsCount: number;
    preservedParcelsCount: number;
    wasNeverSyncedToCloud: boolean;
    isSettled: boolean;
  } => {
    const nowIso = new Date().toISOString();
    const hasSyncedCreate = bookingOutboxItems.some(
      (o) => o.type === 'create_booking' && o.status === 'synced',
    );
    const wasNeverSyncedToCloud = booking.syncState !== 'synced' && !hasSyncedCreate;
    const isSettled = booking.financials?.settlementStatus === 'settled';

    const activeParcels = tripBookings.filter(
      (b) =>
        b.id !== booking.id &&
        b.kind === 'parcel' &&
        b.status !== 'cancelled' &&
        b.status !== 'rejected' &&
        b.status !== 'cancelled_payment_timeout',
    ).length;

    let restoredSeatsCount = 0;
    let updatedTrip: MusafirTrip | undefined;
    let manifest: MusafirManifest | undefined;

    if (trip) {
      const nextTrip = clone(trip);
      if (booking.kind === 'parcel') {
        nextTrip.parcelCount = activeParcels;
      } else if (booking.kind === 'full_vehicle') {
        if (nextTrip.fullCharterBookingId === booking.id) {
          nextTrip.fullCharterBookingId = undefined;
        }
        nextTrip.seats = nextTrip.seats.map((s) => {
          if (s.reservedByBookingId === booking.id || s.status === 'charter_locked') {
            restoredSeatsCount += 1;
            return {
              ...s,
              status: 'available',
              reservedByBookingId: undefined,
              holdExpiresAt: undefined,
              genderLock: undefined,
              channel: undefined,
            };
          }
          return s;
        });
        nextTrip.parcelCount = activeParcels;
      } else {
        nextTrip.seats = nextTrip.seats.map((s) => {
          if (s.reservedByBookingId === booking.id) {
            restoredSeatsCount += 1;
            return {
              ...s,
              status: 'available',
              reservedByBookingId: undefined,
              holdExpiresAt: undefined,
              genderLock: undefined,
              channel: undefined,
            };
          }
          return s;
        });
      }
      nextTrip.version = (trip.version ?? 1) + 1;
      nextTrip.updatedAt = nowIso;
      updatedTrip = nextTrip;

      const remainingBookings = wasNeverSyncedToCloud && !isSettled
        ? tripBookings.filter((b) => b.id !== booking.id)
        : tripBookings.map((b) =>
            b.id === booking.id
              ? {
                  ...b,
                  status: 'cancelled' as const,
                  syncState: wasNeverSyncedToCloud ? ('local_only' as const) : ('pending_sync' as const),
                  isArchived: wasNeverSyncedToCloud ? true : b.isArchived,
                  lastSyncError: undefined,
                }
              : b,
          );
      manifest = buildManifestFromTripAndBookings(nextTrip, remainingBookings);
    }

    const action =
      booking.kind === 'full_vehicle'
        ? 'full_charter_unlocked'
        : booking.kind === 'parcel'
          ? 'parcel_cancelled'
          : 'booking_cancelled';

    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: booking.tripId,
      bookingId: booking.id,
      action,
      actorId,
      actorLabel,
      summary: wasNeverSyncedToCloud
        ? `إلغاء حجز محلي لم يُرسل سحابياً (${booking.referenceCode}) وتنظيفه من طابور Outbox مع تحرير ${restoredSeatsCount} مقعد.`
        : booking.kind === 'full_vehicle' && manifest && trip
          ? `فك قفل المركبة الكاملة (${booking.referenceCode}): تمت إعادة ${manifest.availableSeats}/${trip.totalSeats} مقعد متاح مع إبقاء ${activeParcels} طرد مسجّل.`
          : booking.kind === 'parcel'
            ? `إلغاء الطرد (${booking.referenceCode}) دون تعديل عداد المقاعد.`
            : `إلغاء حجز المقعد (${booking.seatNumbers.join(', ')}) وتحرير ${restoredSeatsCount} مقعد (${booking.referenceCode}).`,
      metadata: {
        seatNumbers: booking.seatNumbers,
        restoredSeatsCount,
        seatsTotal: trip?.totalSeats ?? 0,
        preservedParcelsCount: activeParcels,
        currency: booking.financials.currency,
        amount: booking.financials.subtotalAmount,
      },
      createdAt: nowIso,
    };

    if (wasNeverSyncedToCloud) {
      const ledgerIds = new Set(existingBookingLedgerEntries.map((le) => le.id));
      const outboxIdsToDelete = bookingOutboxItems
        .filter((o) => {
          if (o.status === 'synced') return false;
          if (o.type === 'sync_ledger_entry') {
            if (isSettled) return false;
            const lid = String(o.payload?.ledgerEntryId ?? '').trim();
            return !lid || ledgerIds.has(lid);
          }
          return true;
        })
        .map((o) => o.opId);

      const docKeys = new Set<string>();
      if (booking.documents) {
        for (const meta of Object.values(booking.documents)) {
          if (meta?.fileKey) docKeys.add(meta.fileKey);
        }
      }
      for (const o of bookingOutboxItems) {
        if (o.type === 'upload_document' && typeof o.payload?.fileKey === 'string') {
          docKeys.add(o.payload.fileKey);
        }
      }

      const reversalEntries = isSettled
        ? buildBookingReversalLedgerEntries({
            booking,
            ownerUid: (booking.providerOwnerUid || trip?.providerOwnerUid || trip?.provider?.ownerUid || '').trim(),
            reasonLabel: options?.reason?.trim() || 'إلغاء حجز محلي مقفل بتسوية',
            mode: 'cancel',
            refundAmount: options?.refundAmount,
            existingEntries: existingBookingLedgerEntries,
            actor: { uid: actorId, label: actorLabel },
            createdAtIso: nowIso,
          })
        : [];

      const updatedBooking: MusafirBooking | undefined = isSettled
        ? {
            ...booking,
            status: 'cancelled',
            syncState: 'local_only',
            isArchived: true,
            lastSyncError: undefined,
          }
        : undefined;

      return {
        updatedTrip,
        updatedBooking,
        deleteLocalBookingRecord: !isSettled,
        outboxIdsToDelete,
        tempDocFileKeysToDelete: Array.from(docKeys),
        manifest,
        auditEntry,
        outboxItem: undefined,
        reversalEntries,
        ledgerOutboxItems: [],
        restoredSeatsCount,
        preservedParcelsCount: activeParcels,
        wasNeverSyncedToCloud: true,
        isSettled,
      };
    }

    const updatedBooking: MusafirBooking = {
      ...booking,
      status: 'cancelled',
      syncState: 'pending_sync',
      lastSyncError: undefined,
    };

    const outboxItem: MusafirOutboxItem = {
      opId: generateId('op'),
      idempotencyKey: `${booking.id}:cancel`,
      type: 'cancel_booking',
      tripId: booking.tripId,
      bookingId: booking.id,
      expectedTripVersion: trip?.version ?? 1,
      channel: booking.channel,
      seatNumbers: booking.seatNumbers,
      bookingKind: booking.kind,
      payload: {
        referenceCode: booking.referenceCode,
        kind: booking.kind,
        restoredSeatsCount,
        preservedParcelsCount: activeParcels,
      },
      status: 'pending',
      attempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ownerUid = (
      booking.providerOwnerUid ||
      trip?.providerOwnerUid ||
      trip?.provider?.ownerUid ||
      ''
    ).trim();
    const reversalEntries = buildBookingReversalLedgerEntries({
      booking,
      ownerUid,
      reasonLabel: options?.reason?.trim() || 'إلغاء حجز',
      mode: 'cancel',
      refundAmount: options?.refundAmount,
      existingEntries: existingBookingLedgerEntries,
      actor: { uid: actorId, label: actorLabel },
      createdAtIso: nowIso,
    });
    const ledgerOutboxItems = reversalEntries.map(buildLedgerOutboxItem);

    return {
      updatedTrip,
      updatedBooking,
      deleteLocalBookingRecord: false,
      outboxIdsToDelete: [],
      tempDocFileKeysToDelete: [],
      manifest,
      auditEntry,
      outboxItem,
      reversalEntries,
      ledgerOutboxItems,
      restoredSeatsCount,
      preservedParcelsCount: activeParcels,
      wasNeverSyncedToCloud: false,
      isSettled,
    };
  };

  if (!db) {
    ensureMemorySeeded();
    const booking = memoryFallback.bookings.get(bookingId);
    if (!booking || booking.status === 'cancelled') {
      return { ok: false, message: 'الحجز غير موجود أو ملغي بالفعل.' };
    }
    const trip = memoryFallback.trips.get(booking.tripId);
    const tripBookings = Array.from(memoryFallback.bookings.values()).filter(
      (b) => b.tripId === booking.tripId,
    );
    const bookingLedger = Array.from(memoryFallback.ledgerEntries.values()).filter(
      (e) => e.bookingId === booking.id,
    );
    const bookingOutbox = Array.from(memoryFallback.outbox.values()).filter(
      (o) => o.bookingId === booking.id || o.idempotencyKey.startsWith(`${booking.id}:`),
    );
    const bundle = applyCancel(booking, trip, tripBookings, bookingLedger, bookingOutbox);
    if (bundle.updatedTrip) {
      memoryFallback.trips.set(bundle.updatedTrip.id, clone(bundle.updatedTrip));
    }
    if (bundle.deleteLocalBookingRecord) {
      memoryFallback.bookings.delete(booking.id);
    } else if (bundle.updatedBooking) {
      memoryFallback.bookings.set(bundle.updatedBooking.id, clone(bundle.updatedBooking));
    }
    for (const opId of bundle.outboxIdsToDelete) {
      memoryFallback.outbox.delete(opId);
    }
    for (const fk of bundle.tempDocFileKeysToDelete) {
      memoryFallback.tempDocBlobs.delete(fk);
    }
    if (bundle.manifest) {
      memoryFallback.manifests.set(bundle.manifest.tripId, clone(bundle.manifest));
    }
    memoryFallback.auditLogs.set(bundle.auditEntry.id, clone(bundle.auditEntry));
    if (bundle.outboxItem) {
      memoryFallback.outbox.set(bundle.outboxItem.opId, clone(bundle.outboxItem));
    }
    for (const rev of bundle.reversalEntries) {
      const exists = Array.from(memoryFallback.ledgerEntries.values()).some(
        (x) => x.idempotencyKey === rev.idempotencyKey,
      );
      if (!exists) memoryFallback.ledgerEntries.set(rev.id, clone(rev));
    }
    for (const lo of bundle.ledgerOutboxItems) {
      memoryFallback.outbox.set(lo.opId, clone(lo));
    }

    return {
      ok: true,
      message: bundle.wasNeverSyncedToCloud
        ? bundle.isSettled
          ? 'تم إلغاء الحجز المحلي المقفَل بتسوية وإزالته من طابور الإرسال مع الحفاظ على قيده المحاسبي.'
          : 'تم إلغاء الحجز المحلي وإزالته من قائمة الانتظار وتحرير المقاعد.'
        : booking.kind === 'full_vehicle' && bundle.manifest && trip
          ? `تم فك قفل المركبة الكاملة وإعادة المقاعد (${bundle.manifest.availableSeats}/${trip.totalSeats}) مع إبقاء ${bundle.preservedParcelsCount} طرد.`
          : 'تم إلغاء الحجز وتحرير المقعد/السجل وإثبات القيد العكسي في الدفتر والتدقيق.',
      restoredSeatsCount: bundle.restoredSeatsCount,
      seatsTotal: trip?.totalSeats,
      preservedParcelsCount: bundle.preservedParcelsCount,
      auditEntry: bundle.auditEntry,
    };
  }

  return new Promise<CancelMusafirBookingResult>((resolve) => {
    const tx = db.transaction(
      [
        STORE_TRIPS,
        STORE_BOOKINGS,
        STORE_MANIFESTS,
        STORE_AUDIT_LOGS,
        STORE_OUTBOX,
        STORE_LEDGER_ENTRIES,
        STORE_TEMP_DOC_BLOBS,
      ],
      'readwrite',
    );
    const bookingsStore = tx.objectStore(STORE_BOOKINGS);
    const tripsStore = tx.objectStore(STORE_TRIPS);
    const manifestsStore = tx.objectStore(STORE_MANIFESTS);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    const outboxStore = tx.objectStore(STORE_OUTBOX);
    const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
    const tempDocStore = tx.objectStore(STORE_TEMP_DOC_BLOBS);

    let result: CancelMusafirBookingResult = { ok: false, message: 'تعذّر إلغاء الحجز.' };

    const bkReq = bookingsStore.get(bookingId);
    bkReq.onsuccess = () => {
      const booking = bkReq.result as MusafirBooking | undefined;
      if (!booking || booking.status === 'cancelled') {
        result = { ok: false, message: 'الحجز غير موجود أو ملغي بالفعل.' };
        return;
      }
      const trReq = tripsStore.get(booking.tripId);
      trReq.onsuccess = () => {
        const trip = trReq.result as MusafirTrip | undefined;
        const idxReq = bookingsStore.index('tripId').getAll(booking.tripId);
        idxReq.onsuccess = () => {
          const tripBookings = (idxReq.result as MusafirBooking[]) ?? [];
          const ldgReq = ledgerStore.index('bookingId').getAll(booking.id);
          ldgReq.onsuccess = () => {
            const existingBookingLedgerEntries = (ldgReq.result as MusafirLedgerEntry[]) ?? [];
            const obReq = outboxStore.getAll();
            obReq.onsuccess = () => {
              const allOutbox = (obReq.result as MusafirOutboxItem[]) ?? [];
              const bookingOutbox = allOutbox.filter(
                (o) =>
                  o.bookingId === booking.id ||
                  o.idempotencyKey.startsWith(`${booking.id}:`),
              );
              const bundle = applyCancel(
                booking,
                trip,
                tripBookings,
                existingBookingLedgerEntries,
                bookingOutbox,
              );
              if (bundle.updatedTrip) {
                tripsStore.put(bundle.updatedTrip);
              }
              if (bundle.deleteLocalBookingRecord) {
                bookingsStore.delete(booking.id);
              } else if (bundle.updatedBooking) {
                bookingsStore.put(bundle.updatedBooking);
              }
              for (const opId of bundle.outboxIdsToDelete) {
                outboxStore.delete(opId);
              }
              for (const fk of bundle.tempDocFileKeysToDelete) {
                tempDocStore.delete(fk);
              }
              if (bundle.manifest) {
                manifestsStore.put(bundle.manifest);
              }
              auditStore.put(bundle.auditEntry);
              if (bundle.outboxItem) {
                outboxStore.put(bundle.outboxItem);
              }
              for (const rev of bundle.reversalEntries) {
                ledgerStore.put(rev);
              }
              for (const lo of bundle.ledgerOutboxItems) {
                outboxStore.put(lo);
              }
              result = {
                ok: true,
                message: bundle.wasNeverSyncedToCloud
                  ? bundle.isSettled
                    ? 'تم إلغاء الحجز المحلي المقفَل بتسوية وإزالته من طابور الإرسال مع الحفاظ على قيده المحاسبي.'
                    : 'تم إلغاء الحجز المحلي وإزالته من قائمة الانتظار وتحرير المقاعد.'
                  : booking.kind === 'full_vehicle' && bundle.manifest && trip
                    ? `تم فك قفل المركبة الكاملة وإعادة المقاعد (${bundle.manifest.availableSeats}/${trip.totalSeats}) مع إبقاء ${bundle.preservedParcelsCount} طرد.`
                    : 'تم إلغاء الحجز وتحرير المقعد/السجل وإثبات القيد العكسي في الدفتر والتدقيق.',
                restoredSeatsCount: bundle.restoredSeatsCount,
                seatsTotal: trip?.totalSeats,
                preservedParcelsCount: bundle.preservedParcelsCount,
                auditEntry: bundle.auditEntry,
              };
            };
          };
        };
      };
    };

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => resolve({ ok: false, message: 'تعذّر تحديث قاعدة البيانات المحلية.' });
  });
}

export async function updateBookingSettlementStatus(
  bookingId: string,
  nextStatus: SettlementStatus,
  actor?: { id: string; label: string; isAdmin?: boolean },
): Promise<{ ok: boolean; message: string; booking?: MusafirBooking }> {
  const actorId = actor?.id ?? 'local_finance';
  const actorLabel = actor?.label ?? 'مسؤول التسوية';
  const nowIso = new Date().toISOString();

  if (!actor?.isAdmin) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      bookingId,
      action: 'commission_edit_denied',
      actorId,
      actorLabel,
      summary: `رفض محاولة تعديل حالة التسوية المالية للحجز (${bookingId}) من حساب غير مسؤول.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      message: 'تحديث التسوية المالية محصور بصلاحية المسؤول (Admin) فقط.',
    };
  }

  const applySettlement = (booking: MusafirBooking) => {
    const prevStatus = booking.financials.settlementStatus;
    if (!canTransitionSettlementStatus(prevStatus, nextStatus)) {
      return null;
    }
    const updatedBooking: MusafirBooking = {
      ...booking,
      financials: {
        ...booking.financials,
        settlementStatus: nextStatus,
      },
      syncState: 'pending_sync',
    };
    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: booking.tripId,
      bookingId: booking.id,
      action: 'settlement_updated',
      actorId,
      actorLabel,
      summary: `تحديث حالة التسوية للمرجع ${booking.referenceCode} من (${prevStatus}) إلى (${nextStatus}).`,
      metadata: {
        previousStatus: prevStatus,
        nextStatus,
        currency: booking.financials.currency,
        amount: booking.financials.commissionAmount,
      },
      createdAt: nowIso,
    };
    const outboxItem: MusafirOutboxItem = {
      opId: generateId('op'),
      idempotencyKey: `${booking.id}:settlement:${nextStatus}`,
      type: 'update_settlement',
      tripId: booking.tripId,
      bookingId: booking.id,
      expectedTripVersion: 0,
      channel: booking.channel,
      seatNumbers: [],
      payload: {
        referenceCode: booking.referenceCode,
        previousStatus: prevStatus,
        nextStatus,
        commissionAmount: booking.financials.commissionAmount,
        currency: booking.financials.currency,
      },
      status: 'pending',
      attempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return { updatedBooking, auditEntry, outboxItem };
  };

  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    const booking = memoryFallback.bookings.get(bookingId);
    if (!booking) return { ok: false, message: 'الحجز غير موجود.' };
    const bundle = applySettlement(booking);
    if (!bundle) {
      return { ok: false, message: 'التسوية مقفلة/مرحّلة مسبقاً أو الانتقال غير مسموح.' };
    }
    memoryFallback.bookings.set(bookingId, clone(bundle.updatedBooking));
    memoryFallback.auditLogs.set(bundle.auditEntry.id, clone(bundle.auditEntry));
    memoryFallback.outbox.set(bundle.outboxItem.opId, clone(bundle.outboxItem));
    for (const [eid, le] of memoryFallback.ledgerEntries.entries()) {
      if (le.bookingId === bookingId) {
        memoryFallback.ledgerEntries.set(eid, {
          ...le,
          settlementLockStatus: nextStatus === 'settled' ? 'settled' : 'open',
          lockedAt: nextStatus === 'settled' ? nowIso : undefined,
          lockedByUid: nextStatus === 'settled' ? actorId : undefined,
        });
      }
    }
    return { ok: true, message: 'تم تحديث حالة التسوية وتسجيلها.', booking: bundle.updatedBooking };
  }

  return new Promise((resolve) => {
    const tx = db.transaction(
      [STORE_BOOKINGS, STORE_AUDIT_LOGS, STORE_OUTBOX, STORE_LEDGER_ENTRIES],
      'readwrite',
    );
    const bookingsStore = tx.objectStore(STORE_BOOKINGS);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    const outboxStore = tx.objectStore(STORE_OUTBOX);
    const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
    let result: { ok: boolean; message: string; booking?: MusafirBooking } = {
      ok: false,
      message: 'تعذّر تحديث التسوية.',
    };

    const req = bookingsStore.get(bookingId);
    req.onsuccess = () => {
      const booking = req.result as MusafirBooking | undefined;
      if (!booking) {
        result = { ok: false, message: 'الحجز غير موجود.' };
        return;
      }
      const bundle = applySettlement(booking);
      if (!bundle) {
        result = { ok: false, message: 'التسوية مقفلة/مرحّلة مسبقاً أو الانتقال غير مسموح.' };
        return;
      }
      bookingsStore.put(bundle.updatedBooking);
      auditStore.put(bundle.auditEntry);
      outboxStore.put(bundle.outboxItem);
      const ldgReq = ledgerStore.index('bookingId').getAll(bookingId);
      ldgReq.onsuccess = () => {
        const rows = (ldgReq.result as MusafirLedgerEntry[]) ?? [];
        for (const le of rows) {
          ledgerStore.put({
            ...le,
            settlementLockStatus: nextStatus === 'settled' ? 'settled' : 'open',
            lockedAt: nextStatus === 'settled' ? nowIso : undefined,
            lockedByUid: nextStatus === 'settled' ? actorId : undefined,
          });
        }
      };
      result = { ok: true, message: 'تم تحديث حالة التسوية وتسجيلها.', booking: bundle.updatedBooking };
    };

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => resolve({ ok: false, message: 'حدث خطأ أثناء تحديث التسوية.' });
  });
}

/**
 * Simulates a walk-in booking from the agency office counter on a trip
 * so users can verify atomic double-booking protection live.
 */
export async function simulateOfficeWalkInBooking(
  tripId: string,
  targetSeatNumber: string,
): Promise<MusafirAtomicBookingResult> {
  const trips = await getMusafirTrips();
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) {
    return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة غير موجودة.' };
  }
  return bookMusafirAtomic({
    tripId,
    kind: 'seat',
    customerType: 'walk_in',
    channel: 'office_walk_in',
    bookedByUserId: 'office_counter_demo',
    bookedByLabel: 'موظف شباك المكتب (محاكاة)',
    seatNumbers: [targetSeatNumber],
    passenger: {
      fullName: 'راكب شباك المكتب (تجريبي)',
      phone: '+967770001122',
      gender: 'male',
      boardingCityId: trip.originCityId,
      dropoffCityId: trip.destinationCityId,
    },
    collectedByOverride: 'office',
  });
}

export async function resetMusafirDemoData(): Promise<MusafirTrip[]> {
  const seeds = createSeedMusafirTrips();
  const nowIso = new Date().toISOString();
  const resetLog: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: 'demo_reset',
    actorId: 'local_operator',
    actorLabel: 'مشغّل محلي',
    summary: 'إعادة ضبط بيانات تجربة مسافر المستقلة فقط (دون المساس ببيانات عدن).',
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.clear();
    memoryFallback.bookings.clear();
    memoryFallback.manifests.clear();
    memoryFallback.outbox.clear();
    memoryFallback.auditLogs.clear();
    memoryFallback.tempDocBlobs.clear();
    memoryFallback.ledgerEntries.clear();
    for (const [id, prov] of memoryFallback.providers.entries()) {
      if (isSandboxProviderRecord(prov)) {
        memoryFallback.providers.delete(id);
      }
    }
    for (const trip of seeds) {
      memoryFallback.trips.set(trip.id, clone(trip));
    }
    memoryFallback.auditLogs.set(resetLog.id, resetLog);
    memoryFallback.seeded = true;
    return seeds;
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [
        STORE_TRIPS,
        STORE_BOOKINGS,
        STORE_MANIFESTS,
        STORE_AUDIT_LOGS,
        STORE_OUTBOX,
        STORE_TEMP_DOC_BLOBS,
      ],
      'readwrite',
    );
    tx.objectStore(STORE_TRIPS).clear();
    tx.objectStore(STORE_BOOKINGS).clear();
    tx.objectStore(STORE_MANIFESTS).clear();
    tx.objectStore(STORE_OUTBOX).clear();
    tx.objectStore(STORE_AUDIT_LOGS).clear();
    tx.objectStore(STORE_TEMP_DOC_BLOBS).clear();
    const tripsStore = tx.objectStore(STORE_TRIPS);
    for (const trip of seeds) {
      tripsStore.put(trip);
    }
    tx.objectStore(STORE_AUDIT_LOGS).put(resetLog);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Reset failed'));
  });
  return seeds;
}

export async function persistTripModeMeta(mode: MusafirTripMode): Promise<void> {
  if (isBrowser()) {
    try {
      window.localStorage.setItem(MUSAFIR_STORAGE_KEYS.tripMode, mode);
    } catch {
      // Ignore storage quota errors
    }
  }
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.meta.set('tripMode', mode);
    return;
  }
  const tx = db.transaction(STORE_META, 'readwrite');
  tx.objectStore(STORE_META).put({ key: 'tripMode', value: mode, updatedAt: new Date().toISOString() });
}

export function readStoredTripMode(): MusafirTripMode {
  if (!isBrowser()) return 'local';
  try {
    const raw = window.localStorage.getItem(MUSAFIR_STORAGE_KEYS.tripMode);
    return raw === 'musafir' ? 'musafir' : 'local';
  } catch {
    return 'local';
  }
}

export function readStoredBannerDismissed(): boolean {
  if (!isBrowser()) return false;
  try {
    return window.localStorage.getItem(MUSAFIR_STORAGE_KEYS.bannerDismissed) === '1';
  } catch {
    return false;
  }
}

export function persistBannerDismissed(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(MUSAFIR_STORAGE_KEYS.bannerDismissed, '1');
  } catch {
    // Ignore storage quota errors
  }
}

export function readStoredActiveProviderId(): string | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(MUSAFIR_STORAGE_KEYS.activeProviderId);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function persistActiveProviderId(providerId: string | null): void {
  if (!isBrowser()) return;
  try {
    if (!providerId) {
      window.localStorage.removeItem(MUSAFIR_STORAGE_KEYS.activeProviderId);
    } else {
      window.localStorage.setItem(MUSAFIR_STORAGE_KEYS.activeProviderId, providerId);
    }
  } catch {
    // Ignore storage quota errors
  }
}

// =========================================================================
// Phase 3: Isolated Provider Management & Order Workflow Operations
// =========================================================================

export interface MusafirActor {
  uid: string;
  label: string;
  isAdmin?: boolean;
}

function canManageProviderBooking(booking: MusafirBooking, actor: MusafirActor, trip?: MusafirTrip): boolean {
  if (actor.isAdmin) return true;
  const ownerUid = booking.providerOwnerUid ?? trip?.provider.ownerUid;
  return Boolean(ownerUid && ownerUid === actor.uid);
}

async function requireVerifiedMusafirAdmin(actor?: MusafirActor): Promise<
  | { ok: true; uid: string; label: string; role: string }
  | { ok: false; uid: string; label: string; role: string }
> {
  const verified = await resolveVerifiedMusafirAdminSession(actor?.uid);
  const safeUid = verified.uid || actor?.uid || 'unknown';
  const safeLabel = actor?.label?.trim() || 'مستخدم غير مصرّح';
  if (!verified.isAdmin) {
    return { ok: false, uid: safeUid, label: safeLabel, role: verified.role };
  }
  return { ok: true, uid: verified.uid, label: safeLabel, role: verified.role };
}

export interface GetMusafirProvidersOptions {
  /** Defaults to false so demo providers are never auto-seeded. */
  allowSeed?: boolean;
  /** Defaults to false so demo/sandbox providers are excluded from isolated provider management. */
  includeSandbox?: boolean;
}

export async function getMusafirProviders(
  options?: GetMusafirProvidersOptions,
): Promise<MusafirProvider[]> {
  const allowSeed = options?.allowSeed ?? false;
  const includeSandbox = options?.includeSandbox ?? false;

  const db = await openMusafirDb();
  if (!db) {
    if (allowSeed) {
      ensureMemorySeeded();
    }
    const raw = Array.from(memoryFallback.providers.values()).map(clone);
    return includeSandbox ? raw : raw.filter((p) => !isSandboxProviderRecord(p));
  }

  const tx = db.transaction(STORE_PROVIDERS, allowSeed ? 'readwrite' : 'readonly');
  const store = tx.objectStore(STORE_PROVIDERS);
  const existing = (await idbReqToPromise(store.getAll())) as MusafirProvider[];

  if (existing.length === 0 && allowSeed) {
    const seedList = MUSAFIR_PROVIDERS.map((p) => ({
      ...p,
      authLinkMode: 'local_sandbox' as const,
    }));
    for (const prov of seedList) {
      store.put(prov);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Seed providers failed'));
    });
    return includeSandbox ? seedList.map(clone) : [];
  }

  const result = includeSandbox ? existing : existing.filter((p) => !isSandboxProviderRecord(p));
  return result.map(clone);
}

/**
 * Permanently removes all demo/sandbox provider records (local_sandbox / local_demo)
 * and any sandbox trips linked exclusively to them, without ever touching real
 * `firebase_auth` providers or real local/cloud trips and bookings.
 */
export async function purgeSandboxMusafirProviders(): Promise<{
  removedProvidersCount: number;
  removedTripsCount: number;
}> {
  const seedProviderIds = new Set(MUSAFIR_PROVIDERS.map((p) => p.id));
  const isDemoProvider = (p: MusafirProvider) =>
    isSandboxProviderRecord(p) || (seedProviderIds.has(p.id) && p.authLinkMode !== 'firebase_auth');

  const storedActive = readStoredActiveProviderId();
  const db = await openMusafirDb();

  if (!db) {
    let removedProvidersCount = 0;
    const removedIds = new Set<string>();
    for (const [id, prov] of memoryFallback.providers.entries()) {
      if (isDemoProvider(prov)) {
        memoryFallback.providers.delete(id);
        removedIds.add(id);
        removedProvidersCount += 1;
      }
    }
    let removedTripsCount = 0;
    for (const [tripId, trip] of memoryFallback.trips.entries()) {
      if (removedIds.has(trip.providerId) && isSandboxTripRecord(trip)) {
        memoryFallback.trips.delete(tripId);
        removedTripsCount += 1;
      }
    }
    if (storedActive && removedIds.has(storedActive)) {
      persistActiveProviderId(null);
    }
    return { removedProvidersCount, removedTripsCount };
  }

  const readTx = db.transaction([STORE_PROVIDERS, STORE_TRIPS], 'readonly');
  const [allProviders, allTrips] = await Promise.all([
    idbReqToPromise(readTx.objectStore(STORE_PROVIDERS).getAll()) as Promise<MusafirProvider[]>,
    idbReqToPromise(readTx.objectStore(STORE_TRIPS).getAll()) as Promise<MusafirTrip[]>,
  ]);

  const demoProviders = allProviders.filter(isDemoProvider);
  if (demoProviders.length === 0) {
    return { removedProvidersCount: 0, removedTripsCount: 0 };
  }

  const demoProviderIds = new Set(demoProviders.map((p) => p.id));
  const demoTrips = allTrips.filter(
    (t) => demoProviderIds.has(t.providerId) && isSandboxTripRecord(t),
  );

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROVIDERS, STORE_TRIPS], 'readwrite');
    const provStore = tx.objectStore(STORE_PROVIDERS);
    const tripStore = tx.objectStore(STORE_TRIPS);
    for (const dp of demoProviders) {
      provStore.delete(dp.id);
    }
    for (const dt of demoTrips) {
      tripStore.delete(dt.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Purge demo providers failed'));
  });

  if (storedActive && demoProviderIds.has(storedActive)) {
    persistActiveProviderId(null);
  }

  return {
    removedProvidersCount: demoProviders.length,
    removedTripsCount: demoTrips.length,
  };
}

export async function seedMusafirDemoProviders(
  actor: MusafirActor,
): Promise<{ ok: boolean; message: string; providersCount?: number }> {
  const authCheck = await requireVerifiedMusafirAdmin(actor);
  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'demo_seed_denied',
      actorId: authCheck.uid,
      actorLabel: authCheck.label,
      summary: `رفض تحميل البيانات التجريبية (الدور الفعلي: ${authCheck.role}) — الصلاحية حصرية للمسؤول (admin).`,
      createdAt: new Date().toISOString(),
    });
    return { ok: false, message: 'تحميل البيانات التجريبية متاح للمسؤول (admin) فقط.' };
  }

  const seedProviders = MUSAFIR_PROVIDERS.map((p) => ({
    ...p,
    authLinkMode: 'local_sandbox' as const,
  }));
  const seedTrips = createSeedMusafirTrips().map((t) => ({
    ...t,
    dataSource: 'sandbox' as const,
  }));
  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: 'demo_reset',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تحميل بيانات تجريبية اختيارياً (${seedProviders.length} مزوّدين و${seedTrips.length} رحلات معاينة).`,
    createdAt: new Date().toISOString(),
  };

  const db = await openMusafirDb();
  if (!db) {
    for (const prov of seedProviders) {
      memoryFallback.providers.set(prov.id, clone(prov));
    }
    for (const trip of seedTrips) {
      memoryFallback.trips.set(trip.id, clone(trip));
    }
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    memoryFallback.seeded = true;
    return { ok: true, message: 'تم تحميل البيانات التجريبية للمعاينة فقط.', providersCount: seedProviders.length };
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROVIDERS, STORE_TRIPS, STORE_AUDIT_LOGS], 'readwrite');
    const provStore = tx.objectStore(STORE_PROVIDERS);
    const tripStore = tx.objectStore(STORE_TRIPS);
    for (const prov of seedProviders) {
      provStore.put(prov);
    }
    for (const trip of seedTrips) {
      tripStore.put(trip);
    }
    tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Seed demo providers failed'));
  });

  return {
    ok: true,
    message: `تم تحميل ${seedProviders.length} مزوّدين تجريبيين (local_sandbox) و${seedTrips.length} رحلات معاينة.`,
    providersCount: seedProviders.length,
  };
}

export interface DeleteMusafirProviderResult {
  ok: boolean;
  code?: 'FORBIDDEN' | 'NOT_FOUND' | 'HAS_LINKED_RECORDS' | 'REASON_REQUIRED';
  message: string;
  removedSandboxTripsCount?: number;
  preservedRealTripsCount?: number;
  archivedTripsCount?: number;
  archivedBookingsCount?: number;
  orphanedBookingsCount?: number;
  removedOutboxCount?: number;
  preservedLedgerEntriesCount?: number;
  cloudArchivedTripsCount?: number;
  cloudUpdatedBookingsCount?: number;
  cloudFailedCount?: number;
  linkedTripsCount?: number;
  linkedBookingsCount?: number;
}

export interface OrphanedMusafirSummary {
  orphanedBookings: MusafirBooking[];
  orphanedTrips: MusafirTrip[];
  orphanedOutboxItems: MusafirOutboxItem[];
  orphanedProviderIds: string[];
  ledgerProtectedBookingsCount: number;
}

export interface CleanupOrphanedMusafirResult {
  ok: boolean;
  code?: 'FORBIDDEN';
  message: string;
  archivedTripsCount?: number;
  archivedBookingsCount?: number;
  orphanedBookingsCount?: number;
  removedOutboxCount?: number;
  preservedLedgerEntriesCount?: number;
  cloudArchivedTripsCount?: number;
  cloudUpdatedBookingsCount?: number;
  cloudFailedCount?: number;
}

export async function getDeletedMusafirProviderIds(): Promise<string[]> {
  const db = await openMusafirDb();
  if (!db) {
    const raw = memoryFallback.meta.get(META_DELETED_PROVIDER_IDS);
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
  }
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const row = (await idbReqToPromise(
      tx.objectStore(STORE_META).get(META_DELETED_PROVIDER_IDS),
    )) as { key: string; value?: unknown } | undefined;
    return Array.isArray(row?.value)
      ? row.value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

async function appendDeletedMusafirProviderIds(providerIds: string[]): Promise<string[]> {
  const cleaned = providerIds.map((id) => id.trim()).filter(Boolean);
  const existing = await getDeletedMusafirProviderIds();
  const merged = Array.from(new Set([...existing, ...cleaned]));
  if (cleaned.length === 0) return merged;
  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.meta.set(META_DELETED_PROVIDER_IDS, merged);
    return merged;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({
      key: META_DELETED_PROVIDER_IDS,
      value: merged,
      updatedAt: nowIso,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return merged;
}

export interface AdminBookingFailureDiagnostic {
  id: string;
  timestamp: string;
  tripId: string;
  bookingId?: string;
  referenceCode?: string;
  routeSummary: string;
  departureDate: string;
  departureTime: string;
  providerId: string;
  providerName: string;
  providerOwnerUid: string;
  channel: 'app' | 'office_walk_in';
  authUid: string | null;
  authIsAnonymous: boolean;
  code: string;
  rawError: string;
  reasons: string[];
  tripServerState?: {
    checked: boolean;
    exists: boolean;
    isPublished?: boolean;
    publicationStatus?: string;
    archivedAt?: string;
    orphanedProvider?: boolean;
    ownerUid?: string;
    providerId?: string;
    version?: number;
    readError?: string;
  };
  providerState?: {
    inDeletedList: boolean;
    existsLocally: boolean;
    isActive?: boolean;
    linkStatus?: string;
  };
  payloadSnapshot?: {
    keys: string[];
    settlementStatus?: string;
    paymentStatus?: string;
    collectedBy?: string;
    commissionAmount?: number;
    subtotalAmount?: number;
    currency?: string;
    documentsKeys?: string[];
  };
  fallbackSavedToOutbox: boolean;
  outboxOpId?: string;
}

export async function getAdminBookingFailureDiagnostics(): Promise<AdminBookingFailureDiagnostic[]> {
  const db = await openMusafirDb();
  if (!db) {
    const raw = memoryFallback.meta.get(META_ADMIN_BOOKING_DIAGNOSTICS);
    return Array.isArray(raw) ? (raw as AdminBookingFailureDiagnostic[]) : [];
  }
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const row = (await idbReqToPromise(
      tx.objectStore(STORE_META).get(META_ADMIN_BOOKING_DIAGNOSTICS),
    )) as { key: string; value?: unknown } | undefined;
    return Array.isArray(row?.value) ? (row.value as AdminBookingFailureDiagnostic[]) : [];
  } catch {
    return [];
  }
}

export async function recordAdminBookingFailureDiagnostic(
  entry: AdminBookingFailureDiagnostic,
): Promise<AdminBookingFailureDiagnostic[]> {
  const existing = await getAdminBookingFailureDiagnostics();
  const next = [entry, ...existing.filter((x) => x.id !== entry.id)].slice(0, 15);
  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.meta.set(META_ADMIN_BOOKING_DIAGNOSTICS, next);
    return next;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({
      key: META_ADMIN_BOOKING_DIAGNOSTICS,
      value: next,
      updatedAt: nowIso,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return next;
}

export async function getDismissedMusafirBookingIds(): Promise<string[]> {
  const db = await openMusafirDb();
  if (!db) {
    const raw = memoryFallback.meta.get(META_DISMISSED_BOOKING_IDS);
    return Array.isArray(raw) ? (raw as string[]) : [];
  }
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const row = (await idbReqToPromise(
      tx.objectStore(STORE_META).get(META_DISMISSED_BOOKING_IDS),
    )) as { key: string; value?: unknown } | undefined;
    return Array.isArray(row?.value) ? (row.value as string[]) : [];
  } catch {
    return [];
  }
}

export async function dismissMusafirBookingId(bookingId: string): Promise<string[]> {
  const cleanId = bookingId.trim();
  const existing = await getDismissedMusafirBookingIds();
  if (!cleanId || existing.includes(cleanId)) return existing;
  const next = Array.from(new Set([cleanId, ...existing])).slice(0, 300);
  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.meta.set(META_DISMISSED_BOOKING_IDS, next);
    return next;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({
      key: META_DISMISSED_BOOKING_IDS,
      value: next,
      updatedAt: nowIso,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return next;
}

/**
 * Reconciles stale Outbox entries for local-only bookings so that:
 * - Settled bookings never synced to cloud keep ALL their accounting ledger entries intact
 *   but NEVER remain as pending booking uploads in Outbox.
 * - Already-cancelled/rejected/timed-out bookings never synced to cloud are cleaned out of
 *   Outbox and switched to `syncState: 'local_only'`.
 * - Orphaned booking Outbox entries (whose booking record was deleted locally) are pruned.
 */
export async function reconcileStaleLocalBookingOutbox(): Promise<{
  cleanedOutboxCount: number;
  updatedBookingsCount: number;
}> {
  const [bookings, outboxItems, ledgerEntries] = await Promise.all([
    getMusafirBookings(),
    getMusafirOutboxItems(),
    getMusafirLedgerEntries().catch(() => [] as MusafirLedgerEntry[]),
  ]);

  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const ledgerIdsByBookingId = new Map<string, Set<string>>();
  for (const le of ledgerEntries) {
    if (!le.bookingId) continue;
    const set = ledgerIdsByBookingId.get(le.bookingId) ?? new Set<string>();
    set.add(le.id);
    ledgerIdsByBookingId.set(le.bookingId, set);
  }

  const outboxIdsToDelete = new Set<string>();
  const docFileKeysToDelete = new Set<string>();
  const bookingsToUpdate: MusafirBooking[] = [];

  for (const bk of bookings) {
    const bkOutbox = outboxItems.filter(
      (o) => o.bookingId === bk.id || o.idempotencyKey.startsWith(`${bk.id}:`),
    );
    const hasSyncedCreate = bkOutbox.some(
      (o) => o.type === 'create_booking' && o.status === 'synced',
    );
    const wasNeverSyncedToCloud = bk.syncState !== 'synced' && !hasSyncedCreate;
    if (!wasNeverSyncedToCloud) continue;

    const isSettled = bk.financials?.settlementStatus === 'settled';
    const isEnded =
      bk.status === 'cancelled' ||
      bk.status === 'rejected' ||
      bk.status === 'cancelled_payment_timeout';

    if (!isSettled && !isEnded) continue;

    const bkLedgerIds = ledgerIdsByBookingId.get(bk.id) ?? new Set<string>();
    let removedAnyOutbox = false;

    for (const ob of bkOutbox) {
      if (ob.status === 'synced') continue;
      if (ob.type === 'sync_ledger_entry') {
        if (isSettled) continue;
        const lid = String(ob.payload?.ledgerEntryId ?? '').trim();
        if (lid && !bkLedgerIds.has(lid)) continue;
      }
      outboxIdsToDelete.add(ob.opId);
      removedAnyOutbox = true;
      if (ob.type === 'upload_document' && typeof ob.payload?.fileKey === 'string') {
        docFileKeysToDelete.add(ob.payload.fileKey);
      }
    }

    if (
      removedAnyOutbox ||
      bk.syncState === 'pending_sync' ||
      bk.syncState === 'conflict' ||
      bk.lastSyncError
    ) {
      bookingsToUpdate.push({
        ...bk,
        syncState: 'local_only',
        lastSyncError: undefined,
        isArchived: isEnded ? true : bk.isArchived,
      });
    }
  }

  for (const ob of outboxItems) {
    if (ob.status === 'synced') continue;
    if (
      ob.type === 'create_booking' ||
      ob.type === 'cancel_booking' ||
      ob.type === 'upload_document' ||
      ob.type === 'update_booking_seats'
    ) {
      if (ob.bookingId && !bookingById.has(ob.bookingId)) {
        outboxIdsToDelete.add(ob.opId);
        if (ob.type === 'upload_document' && typeof ob.payload?.fileKey === 'string') {
          docFileKeysToDelete.add(ob.payload.fileKey);
        }
      }
    }
  }

  if (
    outboxIdsToDelete.size === 0 &&
    bookingsToUpdate.length === 0 &&
    docFileKeysToDelete.size === 0
  ) {
    return { cleanedOutboxCount: 0, updatedBookingsCount: 0 };
  }

  const db = await openMusafirDb();
  if (!db) {
    for (const opId of outboxIdsToDelete) memoryFallback.outbox.delete(opId);
    for (const fk of docFileKeysToDelete) memoryFallback.tempDocBlobs.delete(fk);
    for (const bk of bookingsToUpdate) memoryFallback.bookings.set(bk.id, clone(bk));
  } else {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(
        [STORE_BOOKINGS, STORE_OUTBOX, STORE_TEMP_DOC_BLOBS],
        'readwrite',
      );
      const bStore = tx.objectStore(STORE_BOOKINGS);
      const oStore = tx.objectStore(STORE_OUTBOX);
      const dStore = tx.objectStore(STORE_TEMP_DOC_BLOBS);
      for (const opId of outboxIdsToDelete) oStore.delete(opId);
      for (const fk of docFileKeysToDelete) dStore.delete(fk);
      for (const bk of bookingsToUpdate) bStore.put(clone(bk));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  return {
    cleanedOutboxCount: outboxIdsToDelete.size,
    updatedBookingsCount: bookingsToUpdate.length,
  };
}

export async function removeMusafirBookingFromLocalList(
  bookingId: string,
  actor?: { uid?: string; label?: string; isAdmin?: boolean },
): Promise<{ ok: boolean; archivedOnly?: boolean; message: string }> {
  const [bookings, trips, outboxItems, ledgerEntries] = await Promise.all([
    getMusafirBookings(),
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirOutboxItems(),
    getMusafirLedgerEntries().catch(() => [] as MusafirLedgerEntry[]),
  ]);

  const booking = bookings.find((b) => b.id === bookingId);
  if (!booking) {
    return { ok: false, message: 'الحجز غير موجود محلياً.' };
  }

  const nowIso = new Date().toISOString();
  const isSettled = booking.financials?.settlementStatus === 'settled';
  const bkOutbox = outboxItems.filter(
    (o) => o.bookingId === booking.id || o.idempotencyKey.startsWith(`${booking.id}:`),
  );
  const hasSyncedCreate = bkOutbox.some(
    (o) => o.type === 'create_booking' && o.status === 'synced',
  );
  const wasNeverSyncedToCloud = booking.syncState !== 'synced' && !hasSyncedCreate;
  const bkLedgerIds = new Set(
    ledgerEntries.filter((le) => le.bookingId === booking.id).map((le) => le.id),
  );

  const outboxIdsToDelete: string[] = [];
  const docFileKeysToDelete = new Set<string>();
  if (booking.documents) {
    for (const meta of Object.values(booking.documents)) {
      if (meta?.fileKey) docFileKeysToDelete.add(meta.fileKey);
    }
  }
  for (const ob of bkOutbox) {
    if (ob.status === 'synced') continue;
    if (ob.type === 'sync_ledger_entry') {
      if (isSettled) continue;
      const lid = String(ob.payload?.ledgerEntryId ?? '').trim();
      if (lid && !bkLedgerIds.has(lid)) continue;
    }
    outboxIdsToDelete.push(ob.opId);
    if (ob.type === 'upload_document' && typeof ob.payload?.fileKey === 'string') {
      docFileKeysToDelete.add(ob.payload.fileKey);
    }
  }

  if (isSettled) {
    const updatedBooking: MusafirBooking = {
      ...booking,
      isArchived: true,
      syncState: wasNeverSyncedToCloud ? 'local_only' : booking.syncState,
      lastSyncError: undefined,
    };
    const db = await openMusafirDb();
    if (!db) {
      memoryFallback.bookings.set(booking.id, clone(updatedBooking));
      for (const opId of outboxIdsToDelete) memoryFallback.outbox.delete(opId);
      for (const fk of docFileKeysToDelete) memoryFallback.tempDocBlobs.delete(fk);
    } else {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(
          [STORE_BOOKINGS, STORE_OUTBOX, STORE_TEMP_DOC_BLOBS],
          'readwrite',
        );
        tx.objectStore(STORE_BOOKINGS).put(clone(updatedBooking));
        const oStore = tx.objectStore(STORE_OUTBOX);
        const dStore = tx.objectStore(STORE_TEMP_DOC_BLOBS);
        for (const opId of outboxIdsToDelete) oStore.delete(opId);
        for (const fk of docFileKeysToDelete) dStore.delete(fk);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    if (
      booking.status === 'cancelled' ||
      booking.status === 'rejected' ||
      booking.status === 'cancelled_payment_timeout'
    ) {
      await dismissMusafirBookingId(booking.id);
    }
    return {
      ok: true,
      archivedOnly: true,
      message:
        'الحجز مقفل بتسوية مالية معتمدة — تم الاحتفاظ بقيده المحاسبي ونقله للأرشيف وإزالته من طابور Outbox.',
    };
  }

  const trip = trips.find((t) => t.id === booking.tripId);
  const wasEnded =
    booking.status === 'cancelled' ||
    booking.status === 'rejected' ||
    booking.status === 'cancelled_payment_timeout';

  let updatedTrip: MusafirTrip | undefined;
  let manifest: MusafirManifest | undefined;
  if (trip && !wasEnded) {
    const nextTrip = clone(trip);
    const activeParcels = bookings.filter(
      (b) =>
        b.tripId === trip.id &&
        b.id !== booking.id &&
        b.kind === 'parcel' &&
        b.status !== 'cancelled' &&
        b.status !== 'rejected' &&
        b.status !== 'cancelled_payment_timeout',
    ).length;
    if (booking.kind === 'parcel') {
      nextTrip.parcelCount = activeParcels;
    } else if (booking.kind === 'full_vehicle') {
      if (nextTrip.fullCharterBookingId === booking.id) {
        nextTrip.fullCharterBookingId = undefined;
      }
      nextTrip.seats = nextTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id || s.status === 'charter_locked'
          ? {
              ...s,
              status: 'available',
              reservedByBookingId: undefined,
              holdExpiresAt: undefined,
              genderLock: undefined,
              channel: undefined,
            }
          : s,
      );
      nextTrip.parcelCount = activeParcels;
    } else {
      nextTrip.seats = nextTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id
          ? {
              ...s,
              status: 'available',
              reservedByBookingId: undefined,
              holdExpiresAt: undefined,
              genderLock: undefined,
              channel: undefined,
            }
          : s,
      );
    }
    nextTrip.version = (trip.version ?? 1) + 1;
    nextTrip.updatedAt = nowIso;
    updatedTrip = nextTrip;
    manifest = buildManifestFromTripAndBookings(
      nextTrip,
      bookings.filter((b) => b.tripId === trip.id && b.id !== booking.id),
    );
  }

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: booking.tripId,
    bookingId: booking.id,
    action: 'booking_deleted',
    actorId: actor?.uid || 'local_operator',
    actorLabel: actor?.label || 'المستخدم المحلي',
    summary: `إزالة الحجز (${booking.referenceCode}) من القائمة المحلية وتنظيف طابور الانتظار.`,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    if (updatedTrip) memoryFallback.trips.set(updatedTrip.id, clone(updatedTrip));
    if (manifest) memoryFallback.manifests.set(manifest.tripId, clone(manifest));
    memoryFallback.bookings.delete(booking.id);
    for (const opId of outboxIdsToDelete) memoryFallback.outbox.delete(opId);
    for (const fk of docFileKeysToDelete) memoryFallback.tempDocBlobs.delete(fk);
    memoryFallback.auditLogs.set(auditEntry.id, clone(auditEntry));
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [
          STORE_TRIPS,
          STORE_BOOKINGS,
          STORE_MANIFESTS,
          STORE_OUTBOX,
          STORE_TEMP_DOC_BLOBS,
          STORE_AUDIT_LOGS,
        ],
        'readwrite',
      );
      if (updatedTrip) tx.objectStore(STORE_TRIPS).put(clone(updatedTrip));
      if (manifest) tx.objectStore(STORE_MANIFESTS).put(clone(manifest));
      tx.objectStore(STORE_BOOKINGS).delete(booking.id);
      const oStore = tx.objectStore(STORE_OUTBOX);
      const dStore = tx.objectStore(STORE_TEMP_DOC_BLOBS);
      for (const opId of outboxIdsToDelete) oStore.delete(opId);
      for (const fk of docFileKeysToDelete) dStore.delete(fk);
      tx.objectStore(STORE_AUDIT_LOGS).put(clone(auditEntry));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Remove booking failed'));
    });
  }

  if (!wasNeverSyncedToCloud) {
    await dismissMusafirBookingId(booking.id);
  }

  return {
    ok: true,
    archivedOnly: false,
    message: 'تمت إزالة الحجز من القائمة وتنظيف طابور الانتظار بنجاح.',
  };
}

function isBookingOrphanedRecord(b: MusafirBooking): boolean {
  return Boolean(
    b.orphanedProvider === true || b.providerLifecycleStatus === 'orphaned_provider',
  );
}

/**
 * Admin-only deletion of a Musafir provider.
 * - Strictly rejects non-admin callers and logs the rejected attempt in audit_logs.
 * - Never deletes any ledger entry in STORE_LEDGER_ENTRIES (preserves full accounting history).
 * - Archives trips/bookings not locked by settlement, and marks any booking with a ledger entry
 *   or settled status as `orphaned_provider` (visible strictly in admin audit, hidden from passengers).
 * - Cleans Outbox entries referencing the deleted providerId, deleted trips, or deleted bookings.
 */
export async function deleteMusafirProvider(
  providerId: string,
  actor: MusafirActor,
  options?: { force?: boolean; reason?: string },
): Promise<DeleteMusafirProviderResult> {
  const nowIso = new Date().toISOString();

  if (!actor?.isAdmin) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'provider_delete_denied',
      actorId: actor?.uid ?? 'unknown',
      actorLabel: actor?.label ?? 'مستخدم غير مصرّح',
      summary: `رفض محاولة حذف المزوّد (${providerId}) من مستخدم غير مخوّل (الحذف حصري للمسؤول).`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'غير مصرّح لك بحذف المزوّدين — هذه العملية حصرية للمسؤول (الأدمن) فقط.',
    };
  }

  const allProviders = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const target = allProviders.find((p) => p.id === providerId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', message: 'المزوّد غير موجود أو سبق حذفه.' };
  }

  const [allTrips, allBookings, allLedgerEntries, allOutboxItems] = await Promise.all([
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirBookings(),
    getMusafirLedgerEntries(),
    getMusafirOutboxItems(),
  ]);

  const providerTrips = allTrips.filter((t) => doesTripBelongToProvider(t, target));
  const providerTripIds = new Set(providerTrips.map((t) => t.id));
  const providerBookings = allBookings.filter((b) =>
    doesBookingBelongToProvider(b, target, providerTripIds),
  );
  const providerBookingIds = new Set(providerBookings.map((b) => b.id));

  const providerLedgerEntries = allLedgerEntries.filter(
    (e) =>
      e.providerId === target.id ||
      (e.tripId && providerTripIds.has(e.tripId)) ||
      (e.bookingId && providerBookingIds.has(e.bookingId)),
  );
  const ledgerBookingIds = new Set<string>();
  const settledOrLockedLedgerBookingIds = new Set<string>();
  const ledgerTripIds = new Set<string>();
  for (const entry of providerLedgerEntries) {
    if (entry.bookingId) {
      ledgerBookingIds.add(entry.bookingId);
      if (entry.settlementLockStatus === 'settled' || entry.settlementLockStatus === 'locked') {
        settledOrLockedLedgerBookingIds.add(entry.bookingId);
      }
    }
    if (entry.tripId) {
      ledgerTripIds.add(entry.tripId);
    }
  }

  const activeBookings = providerBookings.filter(
    (b) => b.status !== 'cancelled' && b.status !== 'rejected' && !b.isArchived,
  );
  const isSandboxProvider = isSandboxProviderRecord(target);
  const hasLinkedRecords = providerTrips.length > 0 || activeBookings.length > 0;
  const cleanReason = options?.reason?.trim() ?? '';

  if (!isSandboxProvider && hasLinkedRecords) {
    if (!options?.force) {
      return {
        ok: false,
        code: 'HAS_LINKED_RECORDS',
        message: `للمزوّد «${target.name}» سجلات مرتبطة (${providerTrips.length} رحلة، ${activeBookings.length} طلب نشط). يُنصح باستخدام «إيقاف» لحفظ السجل المحاسبي، أو تأكيد الحذف صراحةً مع ذكر السبب.`,
        linkedTripsCount: providerTrips.length,
        linkedBookingsCount: activeBookings.length,
      };
    }
    if (!cleanReason) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        action: 'provider_delete_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `رفض حذف المزوّد الفعلي «${target.name}» (${target.ownerUid}) لعدم إدخال سبب إداري رغم وجود سجلات مرتبطة.`,
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: 'يرجى كتابة سبب الحذف الإداري عند حذف مزوّد فعلي لديه رحلات أو حجوزات مرتبطة.',
      };
    }
  }

  const orphanReasonText = cleanReason || `حذف المكتب «${target.name}»`;

  // Classify trips: delete clean sandbox trips with no ledger links; archive everything else
  const sandboxTripsToDelete: MusafirTrip[] = [];
  const tripsToArchive: MusafirTrip[] = [];
  for (const trip of providerTrips) {
    const tripHasLedger =
      ledgerTripIds.has(trip.id) ||
      providerBookings.some(
        (b) =>
          b.tripId === trip.id &&
          (ledgerBookingIds.has(b.id) || b.financials.settlementStatus === 'settled'),
      );
    if (isSandboxTripRecord(trip) && !tripHasLedger) {
      sandboxTripsToDelete.push(trip);
    } else {
      tripsToArchive.push({
        ...trip,
        publicationStatus: 'archived',
        archivedAt: trip.archivedAt ?? nowIso,
        orphanedProvider: true,
        orphanedAt: trip.orphanedAt ?? nowIso,
        version: (trip.version ?? 1) + 1,
      });
    }
  }
  const deletedSandboxTripIds = new Set(sandboxTripsToDelete.map((t) => t.id));

  // Classify bookings:
  // - Bookings on removed sandbox trips with NO ledger/settlement => delete
  // - Bookings with any ledger entry OR settlementStatus === 'settled' => preserve & tag orphaned_provider
  // - Other bookings (not settlement-locked) => archive & tag orphaned_provider
  const bookingsToDelete: MusafirBooking[] = [];
  const bookingsToUpdate: MusafirBooking[] = [];
  let archivedBookingsCount = 0;
  let orphanedBookingsCount = 0;

  for (const bk of providerBookings) {
    const hasLedgerEntry = ledgerBookingIds.has(bk.id);
    const isSettlementLocked =
      bk.financials.settlementStatus === 'settled' ||
      settledOrLockedLedgerBookingIds.has(bk.id);

    if (deletedSandboxTripIds.has(bk.tripId) && !hasLedgerEntry && !isSettlementLocked) {
      bookingsToDelete.push(bk);
      continue;
    }

    const shouldArchive = !isSettlementLocked;
    if (shouldArchive && !bk.isArchived) {
      archivedBookingsCount += 1;
    }
    if (hasLedgerEntry || isSettlementLocked) {
      orphanedBookingsCount += 1;
    }

    bookingsToUpdate.push({
      ...bk,
      isArchived: shouldArchive ? true : bk.isArchived,
      archivedAt: shouldArchive ? bk.archivedAt ?? nowIso : bk.archivedAt,
      archivedBy: shouldArchive ? bk.archivedBy ?? actor.uid : bk.archivedBy,
      orphanedProvider: true,
      providerLifecycleStatus: 'orphaned_provider',
      orphanedAt: bk.orphanedAt ?? nowIso,
      orphanedReason: orphanReasonText,
      syncState: 'local_only',
    });
  }

  const deletedBookingIds = new Set(bookingsToDelete.map((b) => b.id));

  // Clean Outbox items referencing the deleted providerId, removed trips, or removed bookings
  const outboxToDelete = allOutboxItems.filter((item) => {
    const itemProviderId = String(item.payload?.providerId ?? '').trim();
    if (itemProviderId && itemProviderId === target.id) return true;
    if (providerTripIds.has(item.tripId)) return true;
    if (item.bookingId && deletedBookingIds.has(item.bookingId)) return true;
    if (item.bookingId && providerBookingIds.has(item.bookingId)) return true;
    return false;
  });

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: 'provider_deleted',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `حذف المزوّد «${target.name}» (${target.username} / ${target.ownerUid} / ${isSandboxProvider ? 'local_sandbox' : 'firebase_auth'})${cleanReason ? ` — السبب: ${cleanReason}` : ''} · أرشفة ${tripsToArchive.length} رحلة و${archivedBookingsCount} حجز، وسم ${orphanedBookingsCount} حجز بقيود مالية كـ orphaned_provider، تنظيف ${sandboxTripsToDelete.length} رحلة تجريبية و${outboxToDelete.length} عنصر Outbox، مع الحفاظ التام على ${providerLedgerEntries.length} قيد محاسبي.`,
    createdAt: nowIso,
  };

  const orphanAuditEntry: MusafirAuditLogEntry | null =
    tripsToArchive.length > 0 || bookingsToUpdate.length > 0 || outboxToDelete.length > 0
      ? {
          id: generateId('aud'),
          action: 'provider_orphaned_records',
          actorId: actor.uid,
          actorLabel: actor.label,
          summary: `فصل وأرشفة سجلات المكتب المحذوف «${target.name}» (${target.id}): ${tripsToArchive.length} رحلة مؤرشفة، ${archivedBookingsCount} حجز مؤرشف، ${orphanedBookingsCount} حجز موسوم كـ orphaned_provider، وحذف ${outboxToDelete.length} عنصر من Outbox.`,
          createdAt: nowIso,
        }
      : null;

  const existingDeletedIds = await getDeletedMusafirProviderIds();
  const nextDeletedIds = Array.from(new Set([...existingDeletedIds, target.id]));

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.providers.delete(target.id);
    memoryFallback.meta.set(META_DELETED_PROVIDER_IDS, nextDeletedIds);
    for (const st of sandboxTripsToDelete) {
      memoryFallback.trips.delete(st.id);
      memoryFallback.manifests.delete(st.id);
    }
    for (const at of tripsToArchive) {
      memoryFallback.trips.set(at.id, at);
    }
    for (const dbk of bookingsToDelete) {
      memoryFallback.bookings.delete(dbk.id);
    }
    for (const ubk of bookingsToUpdate) {
      memoryFallback.bookings.set(ubk.id, ubk);
    }
    for (const ob of outboxToDelete) {
      memoryFallback.outbox.delete(ob.opId);
    }
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    if (orphanAuditEntry) {
      memoryFallback.auditLogs.set(orphanAuditEntry.id, orphanAuditEntry);
    }
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [
          STORE_PROVIDERS,
          STORE_TRIPS,
          STORE_BOOKINGS,
          STORE_OUTBOX,
          STORE_MANIFESTS,
          STORE_AUDIT_LOGS,
          STORE_META,
        ],
        'readwrite',
      );
      tx.objectStore(STORE_PROVIDERS).delete(target.id);
      tx.objectStore(STORE_META).put({
        key: META_DELETED_PROVIDER_IDS,
        value: nextDeletedIds,
        updatedAt: nowIso,
      });
      const tripsStore = tx.objectStore(STORE_TRIPS);
      const manifestsStore = tx.objectStore(STORE_MANIFESTS);
      for (const st of sandboxTripsToDelete) {
        tripsStore.delete(st.id);
        manifestsStore.delete(st.id);
      }
      for (const at of tripsToArchive) {
        tripsStore.put(at);
      }
      const bookingsStore = tx.objectStore(STORE_BOOKINGS);
      for (const dbk of bookingsToDelete) {
        bookingsStore.delete(dbk.id);
      }
      for (const ubk of bookingsToUpdate) {
        bookingsStore.put(ubk);
      }
      const outboxStore = tx.objectStore(STORE_OUTBOX);
      for (const ob of outboxToDelete) {
        outboxStore.delete(ob.opId);
      }
      const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
      auditStore.put(auditEntry);
      if (orphanAuditEntry) {
        auditStore.put(orphanAuditEntry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Delete provider failed'));
    });
  }

  let cloudArchivedTripsCount = 0;
  let cloudUpdatedBookingsCount = 0;
  let cloudFailedCount = 0;
  if (tripsToArchive.length > 0 || bookingsToUpdate.length > 0) {
    try {
      const { syncOrphanedTripsAndBookingsToCloud } = await import('./musafirAuth');
      const cloudSync = await syncOrphanedTripsAndBookingsToCloud({
        tripIdsToArchive: tripsToArchive
          .filter((t) => !isSandboxTripRecord(t) && !isSeedMusafirTripId(t.id))
          .map((t) => t.id),
        bookingsToUpdate: bookingsToUpdate.map((bk) => ({
          id: bk.id,
          isArchived: bk.isArchived,
          archivedAt: bk.archivedAt,
          archivedBy: bk.archivedBy,
          orphanedAt: bk.orphanedAt ?? nowIso,
          orphanedReason: bk.orphanedReason ?? orphanReasonText,
        })),
      });
      cloudArchivedTripsCount = cloudSync.archivedTripsCount;
      cloudUpdatedBookingsCount = cloudSync.updatedBookingsCount;
      cloudFailedCount = cloudSync.failedCount;
    } catch {
      // non-fatal best-effort cloud sync
    }
  }

  const cloudNote =
    cloudArchivedTripsCount > 0 || cloudUpdatedBookingsCount > 0
      ? ` (السحابة: أرشفة ${cloudArchivedTripsCount} رحلة وتحديث ${cloudUpdatedBookingsCount} حجز)`
      : '';

  return {
    ok: true,
    message: `تم حذف المزوّد «${target.name}» وأرشفة ${tripsToArchive.length} رحلة و${archivedBookingsCount} حجز${orphanedBookingsCount > 0 ? ` مع وسم ${orphanedBookingsCount} حجز كـ orphaned_provider` : ''} وتنظيف ${outboxToDelete.length} عنصر Outbox مع حفظ الدفتر المحاسبي${cloudNote}.`,
    removedSandboxTripsCount: sandboxTripsToDelete.length,
    preservedRealTripsCount: tripsToArchive.length,
    archivedTripsCount: tripsToArchive.length,
    archivedBookingsCount,
    orphanedBookingsCount,
    removedOutboxCount: outboxToDelete.length,
    preservedLedgerEntriesCount: providerLedgerEntries.length,
    cloudArchivedTripsCount,
    cloudUpdatedBookingsCount,
    cloudFailedCount,
  };
}

/**
 * Computes a read-only snapshot of orphaned trips, bookings, and Outbox items
 * referencing deleted/missing provider IDs or already marked as `orphaned_provider`.
 */
export async function getOrphanedMusafirSummary(): Promise<OrphanedMusafirSummary> {
  const [providers, trips, bookings, ledgerEntries, outboxItems, deletedIdsList] = await Promise.all([
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirBookings(),
    getMusafirLedgerEntries(),
    getMusafirOutboxItems(),
    getDeletedMusafirProviderIds(),
  ]);

  const validProviderIds = new Set(providers.map((p) => p.id));
  const deletedProviderIds = new Set(deletedIdsList);
  const checkMissing = validProviderIds.size > 0;
  const orphanedProviderIds = new Set<string>(deletedIdsList);
  const ledgerBookingIds = new Set<string>();
  for (const e of ledgerEntries) {
    if (e.bookingId) ledgerBookingIds.add(e.bookingId);
  }

  const isProviderDeletedOrMissing = (providerId?: string) => {
    const clean = (providerId ?? '').trim();
    if (!clean) return false;
    if (deletedProviderIds.has(clean)) return true;
    return checkMissing && !validProviderIds.has(clean);
  };

  const orphanedTrips = trips.filter((t) => {
    const missing = isProviderDeletedOrMissing(t.providerId);
    if (t.orphanedProvider || missing) {
      if (t.providerId && !validProviderIds.has(t.providerId)) {
        orphanedProviderIds.add(t.providerId);
      }
      return true;
    }
    return false;
  });
  const orphanedTripIdSet = new Set(orphanedTrips.map((t) => t.id));
  const allTripIdSet = new Set(trips.map((t) => t.id));

  const orphanedBookings = bookings.filter((b) => {
    const missingProv = isProviderDeletedOrMissing(b.providerId);
    const inOrphanTrip = orphanedTripIdSet.has(b.tripId);
    if (isBookingOrphanedRecord(b) || missingProv || inOrphanTrip) {
      if (b.providerId && !validProviderIds.has(b.providerId)) {
        orphanedProviderIds.add(b.providerId);
      }
      return true;
    }
    return false;
  });

  const ledgerProtectedBookingsCount = orphanedBookings.filter(
    (b) => ledgerBookingIds.has(b.id) || b.financials.settlementStatus === 'settled',
  ).length;

  const orphanedOutboxItems = outboxItems.filter((item) => {
    const itemProviderId = String(item.payload?.providerId ?? '').trim();
    const missingProv = isProviderDeletedOrMissing(itemProviderId);
    const pointsToOrphanTrip =
      orphanedTripIdSet.has(item.tripId) ||
      (checkMissing && Boolean(item.tripId) && !allTripIdSet.has(item.tripId));
    if (missingProv) {
      orphanedProviderIds.add(itemProviderId);
      return true;
    }
    return pointsToOrphanTrip;
  });

  return {
    orphanedBookings,
    orphanedTrips,
    orphanedOutboxItems,
    orphanedProviderIds: Array.from(orphanedProviderIds),
    ledgerProtectedBookingsCount,
  };
}

/**
 * Admin-only cleanup utility for orphaned records pointing to deleted providers.
 * - Archives trips and non-settlement-locked bookings whose providerId no longer exists.
 * - Marks bookings with financial ledger entries or settled status as `orphaned_provider`
 *   without touching or deleting any entry in STORE_LEDGER_ENTRIES.
 * - Removes Outbox items referencing deleted provider IDs or orphaned/deleted trips.
 */
export async function cleanupOrphanedMusafirRecords(
  actor: MusafirActor,
): Promise<CleanupOrphanedMusafirResult> {
  const nowIso = new Date().toISOString();
  if (!actor?.isAdmin) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'تنظيف السجلات اليتيمة متاح لصاحب النظام (الأدمن) فقط.',
    };
  }

  const [providers, trips, bookings, ledgerEntries, outboxItems, deletedIdsList] = await Promise.all([
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirBookings(),
    getMusafirLedgerEntries(),
    getMusafirOutboxItems(),
    getDeletedMusafirProviderIds(),
  ]);

  const validProviderIds = new Set(providers.map((p) => p.id));
  const deletedProviderIds = new Set(deletedIdsList);
  const discoveredDeletedIds = new Set<string>();
  const checkMissing = validProviderIds.size > 0;
  const ledgerBookingIds = new Set<string>();
  const settledOrLockedLedgerBookingIds = new Set<string>();
  for (const e of ledgerEntries) {
    if (e.bookingId) {
      ledgerBookingIds.add(e.bookingId);
      if (e.settlementLockStatus === 'settled' || e.settlementLockStatus === 'locked') {
        settledOrLockedLedgerBookingIds.add(e.bookingId);
      }
    }
  }

  const isProviderDeletedOrMissing = (providerId?: string) => {
    const clean = (providerId ?? '').trim();
    if (!clean) return false;
    if (deletedProviderIds.has(clean)) return true;
    return checkMissing && !validProviderIds.has(clean);
  };

  const tripsToArchive: MusafirTrip[] = [];
  const allOrphanedTrips: MusafirTrip[] = [];
  const orphanedTripIdSet = new Set<string>();
  const allTripIdSet = new Set(trips.map((t) => t.id));

  for (const trip of trips) {
    const missingProv = isProviderDeletedOrMissing(trip.providerId);
    if (missingProv || trip.orphanedProvider) {
      orphanedTripIdSet.add(trip.id);
      if (trip.providerId && !validProviderIds.has(trip.providerId)) {
        discoveredDeletedIds.add(trip.providerId);
      }
      allOrphanedTrips.push(trip);
      if (trip.publicationStatus !== 'archived' || !trip.orphanedProvider) {
        tripsToArchive.push({
          ...trip,
          publicationStatus: 'archived',
          archivedAt: trip.archivedAt ?? nowIso,
          orphanedProvider: true,
          orphanedAt: trip.orphanedAt ?? nowIso,
          version: (trip.version ?? 1) + 1,
        });
      }
    }
  }

  const bookingsToUpdate: MusafirBooking[] = [];
  const allOrphanedBookingsForCloud: MusafirBooking[] = [];
  let archivedBookingsCount = 0;
  let orphanedBookingsCount = 0;

  for (const bk of bookings) {
    const missingProv = isProviderDeletedOrMissing(bk.providerId);
    const inOrphanTrip = orphanedTripIdSet.has(bk.tripId);
    if (!missingProv && !inOrphanTrip && !isBookingOrphanedRecord(bk)) {
      continue;
    }

    if (bk.providerId && !validProviderIds.has(bk.providerId)) {
      discoveredDeletedIds.add(bk.providerId);
    }

    const hasLedgerEntry = ledgerBookingIds.has(bk.id);
    const isSettlementLocked =
      bk.financials.settlementStatus === 'settled' ||
      settledOrLockedLedgerBookingIds.has(bk.id);
    const shouldArchive = !isSettlementLocked;
    const needsUpdate =
      bk.providerLifecycleStatus !== 'orphaned_provider' ||
      !bk.orphanedProvider ||
      (shouldArchive && !bk.isArchived);

    const nextBooking: MusafirBooking = {
      ...bk,
      isArchived: shouldArchive ? true : bk.isArchived,
      archivedAt: shouldArchive ? bk.archivedAt ?? nowIso : bk.archivedAt,
      archivedBy: shouldArchive ? bk.archivedBy ?? actor.uid : bk.archivedBy,
      orphanedProvider: true,
      providerLifecycleStatus: 'orphaned_provider',
      orphanedAt: bk.orphanedAt ?? nowIso,
      orphanedReason: bk.orphanedReason ?? 'تنظيف تلقائي لسجل مرتبط بمكتب محذوف',
      syncState: 'local_only',
    };
    allOrphanedBookingsForCloud.push(nextBooking);

    if (needsUpdate) {
      if (shouldArchive && !bk.isArchived) archivedBookingsCount += 1;
      if (hasLedgerEntry || isSettlementLocked) orphanedBookingsCount += 1;
      bookingsToUpdate.push(nextBooking);
    }
  }

  const outboxToDelete = outboxItems.filter((item) => {
    const itemProviderId = String(item.payload?.providerId ?? '').trim();
    if (isProviderDeletedOrMissing(itemProviderId)) {
      if (itemProviderId) discoveredDeletedIds.add(itemProviderId);
      return true;
    }
    if (orphanedTripIdSet.has(item.tripId)) return true;
    if (checkMissing && item.tripId && !allTripIdSet.has(item.tripId)) return true;
    return false;
  });

  if (discoveredDeletedIds.size > 0) {
    await appendDeletedMusafirProviderIds(Array.from(discoveredDeletedIds));
  }

  if (
    tripsToArchive.length === 0 &&
    bookingsToUpdate.length === 0 &&
    outboxToDelete.length === 0 &&
    allOrphanedTrips.length === 0 &&
    allOrphanedBookingsForCloud.length === 0
  ) {
    return {
      ok: true,
      message: 'لا توجد سجلات يتيمة أو عناصر Outbox عالقة لمكاتب محذوفة حالياً.',
      archivedTripsCount: 0,
      archivedBookingsCount: 0,
      orphanedBookingsCount: 0,
      removedOutboxCount: 0,
      preservedLedgerEntriesCount: ledgerEntries.length,
      cloudArchivedTripsCount: 0,
      cloudUpdatedBookingsCount: 0,
      cloudFailedCount: 0,
    };
  }

  if (tripsToArchive.length > 0 || bookingsToUpdate.length > 0 || outboxToDelete.length > 0) {
    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      action: 'orphaned_records_cleaned',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `تنظيف السجلات اليتيمة: أرشفة ${tripsToArchive.length} رحلة و${archivedBookingsCount} حجز، وسم ${orphanedBookingsCount} حجز ذي قيد مالي كـ orphaned_provider، وإزالة ${outboxToDelete.length} عنصر Outbox (مع حفظ ${ledgerEntries.length} قيد في الدفتر المحاسبي دون تعديل).`,
      createdAt: nowIso,
    };

    const db = await openMusafirDb();
    if (!db) {
      for (const at of tripsToArchive) {
        memoryFallback.trips.set(at.id, at);
      }
      for (const ubk of bookingsToUpdate) {
        memoryFallback.bookings.set(ubk.id, ubk);
      }
      for (const ob of outboxToDelete) {
        memoryFallback.outbox.delete(ob.opId);
      }
      memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    } else {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(
          [STORE_TRIPS, STORE_BOOKINGS, STORE_OUTBOX, STORE_AUDIT_LOGS],
          'readwrite',
        );
        const tripsStore = tx.objectStore(STORE_TRIPS);
        for (const at of tripsToArchive) {
          tripsStore.put(at);
        }
        const bookingsStore = tx.objectStore(STORE_BOOKINGS);
        for (const ubk of bookingsToUpdate) {
          bookingsStore.put(ubk);
        }
        const outboxStore = tx.objectStore(STORE_OUTBOX);
        for (const ob of outboxToDelete) {
          outboxStore.delete(ob.opId);
        }
        tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Cleanup orphaned records failed'));
      });
    }
  }

  // Always propagate orphaned trips & bookings to Firestore so refreshAll() stops restoring them
  let cloudArchivedTripsCount = 0;
  let cloudUpdatedBookingsCount = 0;
  let cloudFailedCount = 0;
  try {
    const { syncOrphanedTripsAndBookingsToCloud } = await import('./musafirAuth');
    const cloudSync = await syncOrphanedTripsAndBookingsToCloud({
      tripIdsToArchive: allOrphanedTrips
        .filter((t) => !isSandboxTripRecord(t) && !isSeedMusafirTripId(t.id))
        .map((t) => t.id),
      bookingsToUpdate: allOrphanedBookingsForCloud.map((bk) => ({
        id: bk.id,
        isArchived: bk.isArchived,
        archivedAt: bk.archivedAt,
        archivedBy: bk.archivedBy,
        orphanedAt: bk.orphanedAt ?? nowIso,
        orphanedReason: bk.orphanedReason ?? 'تنظيف تلقائي لسجل مرتبط بمكتب محذوف',
      })),
    });
    cloudArchivedTripsCount = cloudSync.archivedTripsCount;
    cloudUpdatedBookingsCount = cloudSync.updatedBookingsCount;
    cloudFailedCount = cloudSync.failedCount;
  } catch {
    // non-fatal best-effort cloud sync
  }

  return {
    ok: true,
    message: `تم تنظيف السجلات اليتيمة: أرشفة ${tripsToArchive.length} رحلة و${archivedBookingsCount} حجز، وسم ${orphanedBookingsCount} حجز كـ orphaned_provider، وحذف ${outboxToDelete.length} عنصر Outbox — السحابة (Firestore): أرشفة ${cloudArchivedTripsCount} رحلة وتحديث ${cloudUpdatedBookingsCount} حجز${cloudFailedCount > 0 ? ` (تعذّر تحديث ${cloudFailedCount})` : ''} (قيود الدفتر المحفوظة: ${ledgerEntries.length}).`,
    archivedTripsCount: tripsToArchive.length,
    archivedBookingsCount,
    orphanedBookingsCount,
    removedOutboxCount: outboxToDelete.length,
    preservedLedgerEntriesCount: ledgerEntries.length,
    cloudArchivedTripsCount,
    cloudUpdatedBookingsCount,
    cloudFailedCount,
  };
}

export interface DeleteAllMusafirTripsResult {
  ok: boolean;
  code?: 'FORBIDDEN';
  message: string;
  deletedLocalTripsCount?: number;
  deletedManifestsCount?: number;
  removedOutboxCount?: number;
  cloudDeletedTripsCount?: number;
  cloudFailedCount?: number;
  cloudErrorMessage?: string;
}

/**
 * Admin-only deletion of all existing/saved Musafir trips from both local storage (IndexedDB)
 * and Cloud Firestore (`musafirTrips`), along with their manifests and pending trip Outbox items.
 * Never deletes or modifies STORE_LEDGER_ENTRIES or historical booking audit records.
 */
export async function deleteAllMusafirTrips(
  actor: MusafirActor,
): Promise<DeleteAllMusafirTripsResult> {
  const nowIso = new Date().toISOString();
  if (!actor?.isAdmin) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'حذف جميع الرحلات متاح لصاحب النظام (الأدمن) فقط.',
    };
  }

  const [allTrips, allOutbox] = await Promise.all([
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirOutboxItems(),
  ]);
  const tripIds = new Set(allTrips.map((t) => t.id));
  const outboxToDelete = allOutbox.filter(
    (item) => item.type.includes('trip') || (Boolean(item.tripId) && tripIds.has(item.tripId)),
  );

  let deletedManifestsCount = 0;
  const db = await openMusafirDb();
  if (!db) {
    deletedManifestsCount = memoryFallback.manifests.size;
    memoryFallback.trips.clear();
    memoryFallback.manifests.clear();
    for (const ob of outboxToDelete) {
      memoryFallback.outbox.delete(ob.opId);
    }
    memoryFallback.seeded = true;
    const auditId = generateId('aud');
    memoryFallback.auditLogs.set(auditId, {
      id: auditId,
      action: 'trip_deleted',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `حذف شامل لجميع الرحلات المحفوظة (${allTrips.length} رحلة، ${deletedManifestsCount} كشف، ${outboxToDelete.length} عنصر Outbox) مع حفظ الدفتر المحاسبي.`,
      createdAt: nowIso,
    });
  } else {
    const manifestKeys = (await idbReqToPromise(
      db.transaction(STORE_MANIFESTS, 'readonly').objectStore(STORE_MANIFESTS).getAllKeys(),
    )) as IDBValidKey[];
    deletedManifestsCount = manifestKeys.length;

    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      action: 'trip_deleted',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `حذف شامل لجميع الرحلات المحفوظة (${allTrips.length} رحلة، ${deletedManifestsCount} كشف، ${outboxToDelete.length} عنصر Outbox) مع حفظ الدفتر المحاسبي.`,
      createdAt: nowIso,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_TRIPS, STORE_MANIFESTS, STORE_OUTBOX, STORE_AUDIT_LOGS],
        'readwrite',
      );
      tx.objectStore(STORE_TRIPS).clear();
      tx.objectStore(STORE_MANIFESTS).clear();
      const outboxStore = tx.objectStore(STORE_OUTBOX);
      for (const ob of outboxToDelete) {
        outboxStore.delete(ob.opId);
      }
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Delete all trips failed'));
    });
  }

  let cloudDeletedTripsCount = 0;
  let cloudFailedCount = 0;
  let cloudErrorMessage: string | undefined;
  try {
    const { deleteAllMusafirTripsFromCloud, persistMusafirHideMockFlag, persistMusafirSandboxFlag } =
      await import('./musafirAuth');
    persistMusafirSandboxFlag(false);
    persistMusafirHideMockFlag(true);
    const cloudRes = await deleteAllMusafirTripsFromCloud();
    cloudDeletedTripsCount = cloudRes.deletedCount;
    cloudFailedCount = cloudRes.failedCount;
    if (!cloudRes.ok && cloudRes.errorMessage) {
      cloudErrorMessage = cloudRes.errorMessage;
    }
  } catch (err) {
    cloudErrorMessage = err instanceof Error ? err.message : String(err);
  }

  const cloudSummary = cloudErrorMessage
    ? ` — تنبيه السحابة: ${cloudErrorMessage}`
    : ` — السحابة (Firestore): حذف ${cloudDeletedTripsCount} رحلة.`;

  return {
    ok: true,
    message: `تم حذف ${allTrips.length} رحلة محفوظة محلياً و${deletedManifestsCount} كشف و${outboxToDelete.length} عنصر Outbox${cloudSummary}`,
    deletedLocalTripsCount: allTrips.length,
    deletedManifestsCount,
    removedOutboxCount: outboxToDelete.length,
    cloudDeletedTripsCount,
    cloudFailedCount,
    cloudErrorMessage,
  };
}

export interface DeleteSingleMusafirTripResult {
  ok: boolean;
  code?: 'FORBIDDEN';
  message: string;
  removedOutboxCount?: number;
  cloudDeleted?: boolean;
  cloudErrorMessage?: string;
}

/**
 * Admin-only deletion of a single trip from local storage (IndexedDB) and Cloud Firestore (`musafirTrips`).
 * Also removes its local manifest and pending Outbox operations referencing the trip,
 * while preserving STORE_LEDGER_ENTRIES and historical booking audit records.
 */
export async function deleteSingleMusafirTripByAdmin(
  trip: MusafirTrip,
  actor: MusafirActor,
): Promise<DeleteSingleMusafirTripResult> {
  const nowIso = new Date().toISOString();
  if (!actor?.isAdmin) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'حذف الرحلة المباشر متاح لصاحب النظام (الأدمن) فقط.',
    };
  }

  const tripId = trip.id.trim();
  const routeLabel = `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)} (${trip.departureDate})`;
  const allOutbox = await getMusafirOutboxItems();
  const outboxToDelete = allOutbox.filter((item) => item.tripId === tripId);

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId,
    action: 'trip_deleted',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `حذف رحلة مفردة (${trip.provider?.name || trip.providerId} — ${routeLabel}) وتنظيف ${outboxToDelete.length} عنصر Outbox مع حفظ الدفتر المحاسبي.`,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.delete(tripId);
    memoryFallback.manifests.delete(tripId);
    for (const ob of outboxToDelete) {
      memoryFallback.outbox.delete(ob.opId);
    }
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_TRIPS, STORE_MANIFESTS, STORE_OUTBOX, STORE_AUDIT_LOGS],
        'readwrite',
      );
      tx.objectStore(STORE_TRIPS).delete(tripId);
      tx.objectStore(STORE_MANIFESTS).delete(tripId);
      const outboxStore = tx.objectStore(STORE_OUTBOX);
      for (const ob of outboxToDelete) {
        outboxStore.delete(ob.opId);
      }
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Delete single trip failed'));
    });
  }

  let cloudDeleted = false;
  let cloudErrorMessage: string | undefined;
  if (!isSandboxTripRecord(trip) && !isSeedMusafirTripId(tripId)) {
    try {
      const { deleteSingleMusafirTripFromCloud } = await import('./musafirAuth');
      const cloudRes = await deleteSingleMusafirTripFromCloud(tripId);
      cloudDeleted = cloudRes.ok;
      if (!cloudRes.ok && cloudRes.errorMessage) {
        cloudErrorMessage = cloudRes.errorMessage;
      }
    } catch (err) {
      cloudErrorMessage = err instanceof Error ? err.message : String(err);
    }
  } else {
    cloudDeleted = true;
  }

  const cloudNote = cloudErrorMessage
    ? ` — تنبيه السحابة: ${cloudErrorMessage}`
    : !isSandboxTripRecord(trip) && !isSeedMusafirTripId(tripId)
      ? ' وحُذفت من السحابة (Firestore).'
      : ' (رحلة معاينة محلية).';

  return {
    ok: true,
    message: `تم حذف الرحلة «${routeLabel}»${cloudNote}`,
    removedOutboxCount: outboxToDelete.length,
    cloudDeleted,
    cloudErrorMessage,
  };
}

export async function getMusafirProviderByOwnerUid(
  ownerUid: string,
): Promise<MusafirProvider | null> {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) return null;
  const all = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  return all.find((p) => p.ownerUid === cleanUid) ?? null;
}

export async function saveMusafirProvider(
  input: MusafirCreateProviderInput,
  actor: MusafirActor,
  transientOptions?: { initialPassword?: string },
): Promise<{ ok: boolean; message: string; provider?: MusafirProvider }> {
  const authCheck = await requireVerifiedMusafirAdmin(actor);
  const nowIso = new Date().toISOString();
  const isEdit = Boolean(input.id);

  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'provider_create_denied',
      actorId: authCheck.uid,
      actorLabel: authCheck.label,
      summary: `رفض محاولة ${isEdit ? 'تعديل' : 'إضافة'} مزوّد (الدور الفعلي: ${authCheck.role}) — العملية حصرية للمسؤول (admin).`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      message: 'إضافة المزوّدين وتعديل حساباتهم تتم عبر المسؤول (admin) فقط.',
    };
  }

  if (!input.name.trim() || !input.phone.trim() || !input.username.trim()) {
    return { ok: false, message: 'يرجى إدخال اسم المزوّد، رقم التواصل، واسم المستخدم.' };
  }

  const id = input.id ?? generateId('prov');
  const cleanUser = input.username.trim().replace(/\s+/g, '_').toLowerCase();
  const normalizedPhone = normalizeMusafirPhone(input.phone) || input.phone.trim();
  const derivedPhoneEmail = tryMusafirPhoneToAuthEmail(normalizedPhone) ?? undefined;
  const cleanAuthEmail = input.authEmail?.trim().toLowerCase() || undefined;
  const targetAuthEmail = cleanAuthEmail || derivedPhoneEmail;
  const isFirebaseMode = isRealFirebaseProviderMode(input.authLinkMode);

  const existingList = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const prev = isEdit ? existingList.find((p) => p.id === id) : undefined;
  const existingLinkedUid = isLinkedProviderOwnerUid(input.ownerUid)
    ? input.ownerUid!.trim()
    : isLinkedProviderOwnerUid(prev?.ownerUid)
      ? prev!.ownerUid.trim()
      : '';

  // Never persist initialPassword anywhere (Firestore / IndexedDB / Outbox / Audit Logs).
  const transientInitialPassword =
    isFirebaseMode && !existingLinkedUid && transientOptions?.initialPassword
      ? transientOptions.initialPassword
      : undefined;

  if (transientInitialPassword) {
    const pwCheck = validateInitialProviderPassword(transientInitialPassword);
    if (!pwCheck.ok) {
      return { ok: false, message: pwCheck.message };
    }
  }

  let finalOwnerUid = '';
  let finalAuthEmail = targetAuthEmail;
  let finalLinkStatus: 'linked' | 'pending_link' | 'sandbox' = 'sandbox';
  let finalLinkedAt = prev?.linkedAt;
  let finalIsActive = input.isActive;
  let linkNotice = '';
  let auditAction: MusafirAuditLogEntry['action'] = isEdit ? 'provider_updated' : 'provider_created';

  if (isFirebaseMode) {
    const candidateOwnerUid = existingLinkedUid;

    const linkRes = await linkMusafirProviderViaBackend({
      providerId: id,
      name: input.name.trim(),
      username: cleanUser,
      providerType: input.providerType,
      branchCityId: input.branchCityId,
      commissionRate: Math.max(0, Math.min(0.5, Number(input.commissionRate) || 0)),
      supportsParcels: Boolean(input.supportsParcels),
      allowFullCharter: Boolean(input.allowFullCharter),
      authEmail: targetAuthEmail,
      phone: normalizedPhone,
      ownerUid: candidateOwnerUid || undefined,
      initialPassword: candidateOwnerUid ? undefined : transientInitialPassword,
    });

    if (linkRes.status === 'forbidden') {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        action: 'provider_create_denied',
        actorId: authCheck.uid,
        actorLabel: authCheck.label,
        summary: 'رفض ربط حساب مزوّد من الخادم لعدم توفر صلاحية المسؤول (admin).',
        createdAt: nowIso,
      });
      return { ok: false, message: linkRes.message };
    }

    if (linkRes.status === 'linked') {
      finalOwnerUid = linkRes.ownerUid;
      finalAuthEmail = linkRes.authEmail?.trim().toLowerCase() || targetAuthEmail;
      finalLinkStatus = 'linked';
      finalLinkedAt = linkRes.linkedAt;
      auditAction = 'provider_linked';
      linkNotice = 'تم ربط حساب Firebase Auth الموثّق عبر الخادم.';
    } else if (
      !candidateOwnerUid &&
      linkRes.status === 'endpoint_unavailable' &&
      transientInitialPassword
    ) {
      const provRes = await provisionMusafirProviderAuthAccount({
        phone: normalizedPhone,
        authEmail: cleanAuthEmail,
        secret: transientInitialPassword,
        displayName: input.name.trim(),
      });

      if (provRes.status === 'linked') {
        finalOwnerUid = provRes.ownerUid;
        finalAuthEmail = provRes.authEmail;
        finalLinkStatus = 'linked';
        finalLinkedAt = provRes.linkedAt;
        finalIsActive = input.isActive;
        auditAction = 'provider_linked';
        linkNotice = cleanAuthEmail
          ? `تم إنشاء وربط حساب المزوّد بنجاح (${provRes.authEmail}).`
          : 'تم إنشاء وربط حساب المزوّد برقم الهاتف وكلمة/رقم السر بنجاح (الحساب جاهز للدخول).';
      } else if (provRes.status === 'error') {
        await recordMusafirAuditLog({
          id: generateId('aud'),
          action: 'provider_link_failed',
          actorId: authCheck.uid,
          actorLabel: authCheck.label,
          summary: `تعذّر إنشاء/ربط حساب الدخول للمزوّد «${input.name.trim()}» أثناء الحفظ.`,
          createdAt: nowIso,
        });
        return { ok: false, message: provRes.message };
      } else {
        finalOwnerUid = '';
        finalLinkStatus = 'pending_link';
        finalIsActive = false;
        auditAction = 'provider_link_pending';
        linkNotice = provRes.message;
      }
    } else if (candidateOwnerUid) {
      // Matched real UID already verified from existing user record; allow keeping matched UID.
      finalOwnerUid = candidateOwnerUid;
      finalLinkStatus = input.linkStatus === 'pending_link' ? 'pending_link' : 'linked';
      finalLinkedAt = finalLinkedAt ?? nowIso;
      if (finalLinkStatus === 'pending_link') {
        finalIsActive = false;
        auditAction = 'provider_link_pending';
        linkNotice = linkRes.message;
      }
    } else {
      // Never generate synthetic random ownerUid in browser for real Firebase providers.
      finalOwnerUid = '';
      finalLinkStatus = 'pending_link';
      finalIsActive = false; // Strictly locked until linking completes.
      auditAction = 'provider_link_pending';
      linkNotice =
        linkRes.status === 'error'
          ? `${linkRes.message} حُفظ المزوّد بحالة بانتظار الربط (pending_link) دون تفعيل.`
          : 'حُفظ المزوّد بحالة بانتظار الربط (pending_link) دون تفعيل لعدم إدخال كلمة/رقم سر أو مطابقة حساب.';
    }
  } else {
    finalOwnerUid = input.ownerUid?.trim() || `uid_prov_${cleanUser}`;
    finalLinkStatus = 'sandbox';
  }

  const provCommissionMode: CommissionMode = input.commissionMode ?? 'percentage';
  const provCommissionCurrency: CurrencyCode = input.commissionCurrency ?? 'YER';
  const provCommissionValue: number =
    provCommissionMode === 'fixed_per_seat'
      ? roundCurrencyAmount(Math.max(0, Number(input.commissionValue ?? 0) || 0), provCommissionCurrency)
      : Math.max(
          0,
          Math.min(
            50,
            input.commissionValue !== undefined && Number.isFinite(input.commissionValue)
              ? Math.round(input.commissionValue * 100) / 100
              : Math.round(Math.max(0, Math.min(0.5, Number(input.commissionRate) || 0)) * 10000) / 100,
          ),
        );
  const provLegacyRate = deriveLegacyCommissionRate({
    mode: provCommissionMode,
    value: provCommissionValue,
    fallbackRate: input.commissionRate,
  });

  const provider: MusafirProvider = {
    id,
    ownerUid: finalOwnerUid,
    username: cleanUser,
    authEmail: finalAuthEmail,
    role: 'musafir_provider',
    authLinkMode: input.authLinkMode,
    linkStatus: finalLinkStatus,
    linkedAt: finalLinkedAt,
    isActive: finalIsActive,
    name: input.name.trim(),
    providerType: input.providerType,
    verificationStatus:
      finalLinkStatus === 'pending_link' && input.verificationStatus === 'verified'
        ? 'pending_docs'
        : input.verificationStatus,
    phone: normalizedPhone,
    branchCityId: input.branchCityId,
    officeAddress: input.officeAddress?.trim() || undefined,
    stationLabel: input.stationLabel?.trim() || undefined,
    vehicleCategory: input.vehicleCategory,
    seatCapacity: input.seatCapacity,
    allowFullCharter: input.allowFullCharter,
    supportsParcels: input.supportsParcels,
    supportsSeatSharing: input.supportsSeatSharing,
    supportsPrivateRide: input.supportsPrivateRide,
    rating: prev?.rating ?? 5.0,
    completedTrips: prev?.completedTrips ?? 0,
    commissionRate: provLegacyRate,
    commissionMode: provCommissionMode,
    commissionValue: provCommissionValue,
    commissionCurrency: provCommissionCurrency,
    defaultCollectedBy: input.defaultCollectedBy,
    notes: input.notes?.trim() || undefined,
  };

  // Sanitized audit entry: never log phone, email, or auth tokens.
  const auditSummary =
    auditAction === 'provider_linked'
      ? `ربط حساب مزوّد فعلي «${provider.name}» بنجاح (linkStatus: linked).`
      : auditAction === 'provider_link_pending'
        ? `حفظ المزوّد «${provider.name}» بحالة بانتظار الربط (pending_link) مع قفل التفعيل.`
        : isEdit
          ? `تحديث بيانات المزوّد «${provider.name}» (${finalLinkStatus}).`
          : `إضافة مزوّد «${provider.name}» (${finalLinkStatus}).`;

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: auditAction,
    actorId: authCheck.uid,
    actorLabel: authCheck.label,
    summary: auditSummary,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.providers.set(provider.id, clone(provider));
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    return {
      ok: true,
      message:
        linkNotice ||
        (isEdit ? 'تم تحديث بيانات المزوّد.' : 'تمت إضافة المزوّد بنجاح.'),
      provider,
    };
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROVIDERS, STORE_AUDIT_LOGS], 'readwrite');
    tx.objectStore(STORE_PROVIDERS).put(provider);
    tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Provider save failed'));
  });

  return {
    ok: true,
    message:
      linkNotice ||
      (isEdit ? 'تم تحديث بيانات المزوّد.' : 'تمت إضافة المزوّد وربط حسابه المستقل.'),
    provider,
  };
}

export async function toggleMusafirProviderStatus(
  providerId: string,
  nextActive: boolean,
  actor: MusafirActor,
): Promise<{ ok: boolean; message: string }> {
  const authCheck = await requireVerifiedMusafirAdmin(actor);
  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'provider_create_denied',
      actorId: authCheck.uid,
      actorLabel: authCheck.label,
      summary: `رفض محاولة تغيير حالة مزوّد (الدور الفعلي: ${authCheck.role}) — العملية حصرية للمسؤول (admin).`,
      createdAt: new Date().toISOString(),
    });
    return {
      ok: false,
      message: 'تغيير حالة المزوّدين متاح للمسؤول (admin) فقط.',
    };
  }

  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const prov = providers.find((p) => p.id === providerId);
  if (!prov) return { ok: false, message: 'المزوّد غير موجود.' };

  if (nextActive && resolveProviderLinkStatus(prov) === 'pending_link') {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'provider_link_failed',
      actorId: authCheck.uid,
      actorLabel: authCheck.label,
      summary: `منع تفعيل المزوّد «${prov.name}» قبل اكتمال ربط حساب Firebase Auth (pending_link).`,
      createdAt: new Date().toISOString(),
    });
    return {
      ok: false,
      message: 'لا يمكن تفعيل المزوّد لاستقبال الطلبات قبل اكتمال ربط حساب Firebase Auth الفعلي (حالة: بانتظار الربط).',
    };
  }

  const updated: MusafirProvider = {
    ...prov,
    isActive: nextActive,
    verificationStatus: nextActive
      ? prov.verificationStatus === 'suspended'
        ? 'verified'
        : prov.verificationStatus
      : 'suspended',
  };
  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: 'provider_status_changed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: nextActive
      ? `تفعيل حساب المزوّد «${prov.name}»`
      : `إيقاف حساب المزوّد «${prov.name}» مؤقتاً`,
    createdAt: new Date().toISOString(),
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.providers.set(updated.id, clone(updated));
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    return { ok: true, message: nextActive ? 'تم تفعيل المزوّد.' : 'تم إيقاف المزوّد.' };
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROVIDERS, STORE_AUDIT_LOGS], 'readwrite');
    tx.objectStore(STORE_PROVIDERS).put(updated);
    tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Toggle failed'));
  });
  return { ok: true, message: nextActive ? 'تم تفعيل المزوّد.' : 'تم إيقاف المزوّد.' };
}

function buildGeneratedSeats(totalSeats: number, prefix: string): MusafirSeat[] {
  const cols = totalSeats <= 4 ? 2 : totalSeats <= 12 ? 3 : 4;
  const seats: MusafirSeat[] = [];
  for (let i = 1; i <= totalSeats; i++) {
    seats.push({
      seatNumber: `${prefix}${i}`,
      row: Math.ceil(i / cols),
      col: ((i - 1) % cols) + 1,
      status: 'available',
    });
  }
  return seats;
}

export interface CreateMusafirTripResult {
  ok: boolean;
  code?:
    | 'PROVIDER_NOT_FOUND'
    | 'FORBIDDEN'
    | 'VALIDATION_ERROR'
    | 'OWNER_UID_MISMATCH'
    | 'PERMISSION_DENIED'
    | 'NETWORK_UNAVAILABLE';
  cloudSynced?: boolean;
  cloudError?: string;
  message: string;
  trip?: MusafirTrip;
}

async function persistTripWithOutboxAndAudit(params: {
  trip: MusafirTrip;
  auditEntries: MusafirAuditLogEntry[];
  outboxItems?: MusafirOutboxItem[];
}): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.set(params.trip.id, clone(params.trip));
    for (const entry of params.auditEntries) {
      memoryFallback.auditLogs.set(entry.id, clone(entry));
    }
    for (const ob of params.outboxItems ?? []) {
      memoryFallback.outbox.set(ob.opId, clone(ob));
    }
    return;
  }

  const stores =
    (params.outboxItems?.length ?? 0) > 0
      ? [STORE_TRIPS, STORE_AUDIT_LOGS, STORE_OUTBOX]
      : [STORE_TRIPS, STORE_AUDIT_LOGS];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_TRIPS).put(params.trip);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    for (const entry of params.auditEntries) {
      auditStore.put(entry);
    }
    if ((params.outboxItems?.length ?? 0) > 0) {
      const outboxStore = tx.objectStore(STORE_OUTBOX);
      for (const ob of params.outboxItems!) {
        outboxStore.put(ob);
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Persist trip transaction failed'));
  });
}

export async function createMusafirTrip(
  input: MusafirCreateTripInput,
  actor: MusafirActor,
  options?: {
    publishToCloud?: (
      trip: MusafirTrip,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
  },
): Promise<CreateMusafirTripResult> {
  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const inputProviderId = input.providerId.trim();
  const provider = providers.find((p) => p.id.trim() === inputProviderId);
  const nowIso = new Date().toISOString();

  if (!provider) {
    return { ok: false, code: 'PROVIDER_NOT_FOUND', message: 'المزوّد غير موجود.' };
  }

  const resolvedOwnerUid = provider.ownerUid.trim();
  const requestedOwnerUid = input.providerOwnerUid?.trim() ?? '';
  const isFirebaseProv = isRealFirebaseProviderMode(provider.authLinkMode);

  if (
    (isFirebaseProv && !isLinkedProviderOwnerUid(resolvedOwnerUid)) ||
    (requestedOwnerUid && requestedOwnerUid !== resolvedOwnerUid)
  ) {
    const mismatchMsg = !isLinkedProviderOwnerUid(resolvedOwnerUid)
      ? 'تعذّر إنشاء الرحلة: المكتب المضاف برقم الهاتف لا يملك معرّف مالك موثّق (providerOwnerUid / pending_link). أكمل ربط حساب المكتب أولاً.'
      : 'تعذّر إنشاء الرحلة: عدم تطابق معرّف المالك (providerOwnerUid) بين الرحلة والمكتب المربوط.';
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'trip_owner_mismatch',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض إنشاء رحلة للمزوّد «${provider.name}» (${provider.id}) لغياب أو عدم تطابق providerOwnerUid.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message: mismatchMsg,
    };
  }

  if (!actor.isAdmin && actor.uid.trim() !== resolvedOwnerUid) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'غير مصرّح لك بإنشاء رحلات لمزوّد آخر (عدم تطابق providerOwnerUid).',
    };
  }

  const providerSpec = resolveCommissionSpec(provider, input.currency);
  const requestedCustomCommission =
    input.commissionMode !== undefined ||
    input.commissionValue !== undefined ||
    input.commissionCurrency !== undefined;

  if (!actor.isAdmin && requestedCustomCommission) {
    const modeChanged =
      input.commissionMode !== undefined && input.commissionMode !== providerSpec.mode;
    const valueChanged =
      input.commissionValue !== undefined &&
      Math.abs(Number(input.commissionValue) - providerSpec.value) > 0.001;
    const currencyChanged =
      input.commissionCurrency !== undefined && input.commissionCurrency !== providerSpec.currency;
    if (modeChanged || valueChanged || currencyChanged) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        action: 'commission_edit_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `رفض محاولة تعيين/تعديل عمولة الرحلة من غير المسؤول للمزوّد «${provider.name}».`,
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'تعديل نمط أو قيمة العمولة متاح للمسؤول (Admin) فقط.',
      };
    }
  }

  const effectiveCommissionMode: CommissionMode =
    actor.isAdmin && input.commissionMode ? input.commissionMode : providerSpec.mode;
  const effectiveCommissionCurrency: CurrencyCode =
    actor.isAdmin && input.commissionCurrency
      ? input.commissionCurrency
      : effectiveCommissionMode === 'fixed_per_seat'
        ? provider.commissionCurrency ?? input.currency
        : input.currency;

  if (
    effectiveCommissionMode === 'fixed_per_seat' &&
    effectiveCommissionCurrency !== input.currency
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `منع خلط العملات: عملة العمولة الثابتة للمقعد (${effectiveCommissionCurrency}) لا تطابق عملة الرحلة (${input.currency}).`,
    };
  }

  const rawCommissionVal =
    actor.isAdmin && input.commissionValue !== undefined
      ? Number(input.commissionValue)
      : providerSpec.value;

  if (!Number.isFinite(rawCommissionVal) || rawCommissionVal < 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'قيمة العمولة يجب أن تكون رقماً موجباً أو صفراً.',
    };
  }
  if (effectiveCommissionMode === 'percentage' && rawCommissionVal > 50) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'الحد الأقصى لنسبة العمولة هو 50%.',
    };
  }
  if (effectiveCommissionMode === 'fixed_per_seat' && input.seatPrice > 0 && rawCommissionVal > input.seatPrice) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'العمولة الثابتة للمقعد لا يجب أن تتجاوز سعر المقعد.',
    };
  }

  const finalCommissionValue =
    effectiveCommissionMode === 'fixed_per_seat'
      ? roundCurrencyAmount(rawCommissionVal, input.currency)
      : Math.round(rawCommissionVal * 100) / 100;
  const finalLegacyRate = deriveLegacyCommissionRate({
    mode: effectiveCommissionMode,
    value: finalCommissionValue,
    seatPrice: input.seatPrice,
    fallbackRate: provider.commissionRate,
  });

  const requestedPubStatus: TripPublicationStatus =
    input.publicationStatus ??
    (isFirebaseProv && (!provider.isActive || resolveProviderLinkStatus(provider) === 'pending_link')
      ? 'draft'
      : 'published');

  if (
    requestedPubStatus === 'published' &&
    isFirebaseProv &&
    (!provider.isActive || resolveProviderLinkStatus(provider) === 'pending_link')
  ) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'لا يمكن نشر الرحلة للركاب بينما حساب المزوّد موقوف أو بحالة بانتظار الربط (pending_link).',
    };
  }

  if (input.originCityId === input.destinationCityId) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يجب اختيار مدينة وصول مختلفة عن مدينة الانطلاق.',
    };
  }
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.departureDate.trim())) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'صيغة تاريخ الانطلاق غير صالحة (YYYY-MM-DD).',
    };
  }
  const cleanDepartureTime = input.departureTime.trim();
  if (cleanDepartureTime.length < 4 || cleanDepartureTime.length > 8) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'صيغة وقت الانطلاق غير صالحة.',
    };
  }
  if (input.totalSeats < 1 || input.totalSeats > 60 || input.seatPrice < 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'تحقق من عدد المقاعد وسعر المقعد.',
    };
  }

  const tripId = generateId('trip');
  const prefix =
    provider.providerType === 'private_car'
      ? 'V'
      : provider.providerType === 'personal_bus'
        ? 'B'
        : 'A';

  const normalizedProvider: MusafirProvider = {
    ...provider,
    id: provider.id.trim(),
    ownerUid: resolvedOwnerUid,
    commissionRate: finalLegacyRate,
  };

  const baseTrip: MusafirTrip = {
    id: tripId,
    providerId: normalizedProvider.id,
    providerOwnerUid: resolvedOwnerUid,
    provider: normalizedProvider,
    vehicleCategory: input.vehicleCategory,
    vehicleModelLabel: input.vehicleModelLabel.trim() || 'مركبة مسافر',
    plateNumber: input.plateNumber.trim() || 'غير محددة',
    amenities: input.supportsParcels ? ['شحن طرود'] : [],
    bookingModel: input.bookingModel,
    originCityId: input.originCityId,
    destinationCityId: input.destinationCityId,
    stops: [],
    departureDate: input.departureDate.trim(),
    departureTime: cleanDepartureTime,
    estimatedArrivalTime: cleanDepartureTime,
    estimatedDurationLabel: input.estimatedDurationLabel?.trim() || 'حسب المسار',
    currency: input.currency,
    seatPrice: roundCurrencyAmount(input.seatPrice, input.currency),
    fullCharterPrice: input.fullCharterPrice
      ? roundCurrencyAmount(input.fullCharterPrice, input.currency)
      : undefined,
    allowFullCharter: input.allowFullCharter,
    supportsParcels: input.supportsParcels,
    parcelBasePrice: input.parcelBasePrice,
    parcelPerKgPrice: input.parcelPerKgPrice,
    maxParcelWeightKg: input.maxParcelWeightKg ?? 25,
    totalSeats: Math.floor(input.totalSeats),
    seats: buildGeneratedSeats(Math.floor(input.totalSeats), prefix),
    parcelCount: 0,
    paymentDeadlineMinutes:
      typeof input.paymentDeadlineMinutes === 'number' && Number.isFinite(input.paymentDeadlineMinutes)
        ? Math.max(5, Math.min(10080, Math.round(input.paymentDeadlineMinutes)))
        : undefined,
    notes: input.notes?.trim() || undefined,
    tripScope: input.tripScope ?? 'domestic',
    publicationStatus: requestedPubStatus,
    requiredDocumentType:
      input.requiredDocumentType ??
      (input.tripScope === 'international' ? 'passport' : 'none'),
    commissionMode: effectiveCommissionMode,
    commissionValue: finalCommissionValue,
    commissionCurrency: input.currency,
    dataSource: 'local',
    cloudSyncStatus: isFirebaseProv ? 'pending' : 'synced',
    updatedAt: nowIso,
    version: 1,
  };

  const createdAuditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: baseTrip.id,
    action: 'trip_created',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `إنشاء رحلة جديدة ${getCityNameAr(baseTrip.originCityId)} ← ${getCityNameAr(baseTrip.destinationCityId)} (${baseTrip.departureDate} ${baseTrip.departureTime}) للمزوّد «${normalizedProvider.name}» (${normalizedProvider.id}).`,
    metadata: {
      seatsTotal: baseTrip.totalSeats,
      currency: baseTrip.currency,
      amount: baseTrip.seatPrice,
    },
    createdAt: nowIso,
  };

  if (!isFirebaseProv) {
    await persistTripWithOutboxAndAudit({
      trip: baseTrip,
      auditEntries: [createdAuditEntry],
    });
    return {
      ok: true,
      cloudSynced: true,
      message: 'تمت إضافة الرحلة (وضع تجريبي محلي).',
      trip: baseTrip,
    };
  }

  const publisher = options?.publishToCloud ?? publishMusafirTripToCloud;
  const cloudRes = await publisher(baseTrip, { expectedOwnerUid: resolvedOwnerUid });

  if (cloudRes.ok) {
    const syncedTrip: MusafirTrip = {
      ...baseTrip,
      providerId: cloudRes.providerId,
      providerOwnerUid: cloudRes.ownerUid,
      provider: {
        ...normalizedProvider,
        ownerUid: cloudRes.ownerUid,
      },
      dataSource: 'cloud',
      cloudSyncStatus: 'synced',
      cloudSyncError: undefined,
    };
    await persistTripWithOutboxAndAudit({
      trip: syncedTrip,
      auditEntries: [createdAuditEntry],
    });
    return {
      ok: true,
      cloudSynced: true,
      message: 'تمت إضافة الرحلة ونشرها سحابياً بنجاح.',
      trip: syncedTrip,
    };
  }

  const failedTrip: MusafirTrip = {
    ...baseTrip,
    dataSource: 'local',
    cloudSyncStatus: 'failed',
    cloudSyncError: cloudRes.message,
  };

  const outboxItem: MusafirOutboxItem = {
    opId: generateId('op_trip'),
    idempotencyKey: `${baseTrip.id}:create_trip`,
    type: 'create_trip',
    tripId: baseTrip.id,
    bookingId: baseTrip.id,
    expectedTripVersion: 1,
    channel: 'app',
    seatNumbers: [],
    payload: {
      providerId: normalizedProvider.id,
      providerOwnerUid: resolvedOwnerUid,
      ownerUid: resolvedOwnerUid,
    },
    status: 'failed',
    conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
    attempts: 1,
    lastError: cloudRes.message,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const failAuditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: baseTrip.id,
    action: cloudRes.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'trip_cloud_sync_failed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تعذّر رفع الرحلة (${baseTrip.id}) للمزوّد «${normalizedProvider.name}» إلى السحابة: ${cloudRes.message}`,
    createdAt: nowIso,
  };

  await persistTripWithOutboxAndAudit({
    trip: failedTrip,
    auditEntries: [createdAuditEntry, failAuditEntry],
    outboxItems: [outboxItem],
  });

  return {
    ok: true,
    code:
      cloudRes.code === 'OWNER_UID_MISMATCH'
        ? 'OWNER_UID_MISMATCH'
        : cloudRes.code === 'PERMISSION_DENIED'
          ? 'PERMISSION_DENIED'
          : cloudRes.code === 'VALIDATION_ERROR'
            ? 'VALIDATION_ERROR'
            : 'NETWORK_UNAVAILABLE',
    cloudSynced: false,
    cloudError: cloudRes.message,
    message: `حُفظت الرحلة محلياً لكن فشل رفعها إلى السحابة: ${cloudRes.message}`,
    trip: failedTrip,
  };
}

export async function retryUploadMusafirTrip(
  tripId: string,
  actor?: MusafirActor,
  options?: {
    publishToCloud?: (
      trip: MusafirTrip,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
  },
): Promise<CreateMusafirTripResult> {
  const [trips, providers, outboxItems] = await Promise.all([
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
    getMusafirOutboxItems(),
  ]);

  const trip = trips.find((t) => t.id === tripId);
  if (!trip) {
    return { ok: false, code: 'PROVIDER_NOT_FOUND', message: 'الرحلة غير موجودة محلياً لإعادة الرفع.' };
  }

  const matchedProvider =
    providers.find((p) => p.id.trim() === trip.providerId.trim()) ?? trip.provider;
  const expectedOwnerUid = matchedProvider.ownerUid.trim();
  const tripOwnerUid = (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
  const nowIso = new Date().toISOString();

  if (!isLinkedProviderOwnerUid(expectedOwnerUid) || tripOwnerUid !== expectedOwnerUid) {
    const mismatchMsg = !isLinkedProviderOwnerUid(expectedOwnerUid)
      ? 'لا يمكن رفع الرحلة لأن المكتب المرتبط بحالة بانتظار الربط (pending_link) دون providerOwnerUid.'
      : 'فشل الرفع: معرّف المالك (providerOwnerUid) في الرحلة لا يطابق المكتب المربوط.';
    const updatedFailedTrip: MusafirTrip = {
      ...trip,
      cloudSyncStatus: 'failed',
      cloudSyncError: mismatchMsg,
      updatedAt: nowIso,
    };
    const outboxUpdates = outboxItems
      .filter((i) => i.type === 'create_trip' && i.tripId === trip.id)
      .map((i) => ({
        ...i,
        status: 'failed' as const,
        attempts: i.attempts + 1,
        lastError: mismatchMsg,
        updatedAt: nowIso,
      }));
    await persistTripWithOutboxAndAudit({
      trip: updatedFailedTrip,
      auditEntries: [
        {
          id: generateId('aud'),
          tripId: trip.id,
          action: 'trip_owner_mismatch',
          actorId: actor?.uid ?? 'retry_upload',
          actorLabel: actor?.label ?? 'محرك مزامنة الرحلات',
          summary: mismatchMsg,
          createdAt: nowIso,
        },
      ],
      outboxItems: outboxUpdates,
    });
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      cloudSynced: false,
      cloudError: mismatchMsg,
      message: mismatchMsg,
      trip: updatedFailedTrip,
    };
  }

  const normalizedTrip: MusafirTrip = {
    ...trip,
    providerId: matchedProvider.id.trim(),
    providerOwnerUid: expectedOwnerUid,
    provider: {
      ...matchedProvider,
      id: matchedProvider.id.trim(),
      ownerUid: expectedOwnerUid,
    },
  };

  const publisher = options?.publishToCloud ?? publishMusafirTripToCloud;
  const cloudRes = await publisher(normalizedTrip, { expectedOwnerUid });

  if (cloudRes.ok) {
    const syncedTrip: MusafirTrip = {
      ...normalizedTrip,
      dataSource: 'cloud',
      cloudSyncStatus: 'synced',
      cloudSyncError: undefined,
      updatedAt: nowIso,
    };
    const outboxUpdates = outboxItems
      .filter((i) => i.type === 'create_trip' && i.tripId === trip.id)
      .map((i) => ({
        ...i,
        status: 'synced' as const,
        conflictCode: undefined,
        lastError: undefined,
        attempts: i.attempts + 1,
        updatedAt: nowIso,
      }));
    await persistTripWithOutboxAndAudit({
      trip: syncedTrip,
      auditEntries: [
        {
          id: generateId('aud'),
          tripId: trip.id,
          action: 'sync_succeeded',
          actorId: actor?.uid ?? 'retry_upload',
          actorLabel: actor?.label ?? 'محرك مزامنة الرحلات',
          summary: `نجح رفع الرحلة (${trip.id}) للمزوّد «${matchedProvider.name}» إلى السحابة.`,
          createdAt: nowIso,
        },
      ],
      outboxItems: outboxUpdates,
    });
    return {
      ok: true,
      cloudSynced: true,
      message: 'تم رفع الرحلة ونشرها على السحابة بنجاح.',
      trip: syncedTrip,
    };
  }

  const failedTrip: MusafirTrip = {
    ...normalizedTrip,
    dataSource: 'local',
    cloudSyncStatus: 'failed',
    cloudSyncError: cloudRes.message,
    updatedAt: nowIso,
  };
  const matchingOutbox = outboxItems.filter((i) => i.type === 'create_trip' && i.tripId === trip.id);
  const outboxUpdates: MusafirOutboxItem[] =
    matchingOutbox.length > 0
      ? matchingOutbox.map((i) => ({
          ...i,
          status: 'failed',
          conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
          attempts: i.attempts + 1,
          lastError: cloudRes.message,
          updatedAt: nowIso,
        }))
      : [
          {
            opId: generateId('op_trip'),
            idempotencyKey: `${trip.id}:create_trip`,
            type: 'create_trip',
            tripId: trip.id,
            bookingId: trip.id,
            expectedTripVersion: trip.version,
            channel: 'app',
            seatNumbers: [],
            payload: {
              providerId: normalizedTrip.providerId,
              providerOwnerUid: expectedOwnerUid,
              ownerUid: expectedOwnerUid,
            },
            status: 'failed',
            conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
            attempts: 1,
            lastError: cloudRes.message,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ];

  await persistTripWithOutboxAndAudit({
    trip: failedTrip,
    auditEntries: [
      {
        id: generateId('aud'),
        tripId: trip.id,
        action: cloudRes.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'trip_cloud_sync_failed',
        actorId: actor?.uid ?? 'retry_upload',
        actorLabel: actor?.label ?? 'محرك مزامنة الرحلات',
        summary: `فشل إعادة رفع الرحلة (${trip.id}) إلى السحابة: ${cloudRes.message}`,
        createdAt: nowIso,
      },
    ],
    outboxItems: outboxUpdates,
  });

  return {
    ok: false,
    code:
      cloudRes.code === 'OWNER_UID_MISMATCH'
        ? 'OWNER_UID_MISMATCH'
        : cloudRes.code === 'PERMISSION_DENIED'
          ? 'PERMISSION_DENIED'
          : cloudRes.code === 'VALIDATION_ERROR'
            ? 'VALIDATION_ERROR'
            : 'NETWORK_UNAVAILABLE',
    cloudSynced: false,
    cloudError: cloudRes.message,
    message: cloudRes.message,
    trip: failedTrip,
  };
}

// =========================================================================
// Trip Lifecycle Management: Edit, Publish/Pause, Archive, Safe Delete
// =========================================================================

export interface TripLifecycleResult {
  ok: boolean;
  code?:
    | 'TRIP_NOT_FOUND'
    | 'FORBIDDEN'
    | 'OWNER_UID_MISMATCH'
    | 'VALIDATION_ERROR'
    | 'ACTIVE_BOOKINGS_EXIST'
    | 'PERMISSION_DENIED'
    | 'NETWORK_UNAVAILABLE';
  cloudSynced?: boolean;
  cloudError?: string;
  message: string;
  trip?: MusafirTrip;
  activeBookingsCount?: number;
}

async function deleteTripAndCommitOutbox(params: {
  tripId: string;
  auditEntries: MusafirAuditLogEntry[];
  outboxItems: MusafirOutboxItem[];
}): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.delete(params.tripId);
    memoryFallback.manifests.delete(params.tripId);
    for (const [opId, item] of memoryFallback.outbox.entries()) {
      if (item.tripId === params.tripId && item.type !== 'delete_trip') {
        memoryFallback.outbox.delete(opId);
      }
    }
    for (const ob of params.outboxItems) {
      memoryFallback.outbox.set(ob.opId, clone(ob));
    }
    for (const entry of params.auditEntries) {
      memoryFallback.auditLogs.set(entry.id, clone(entry));
    }
    return;
  }

  const existingOutbox = await getMusafirOutboxItems();
  const staleOpIds = existingOutbox
    .filter((i) => i.tripId === params.tripId && i.type !== 'delete_trip')
    .map((i) => i.opId);

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_TRIPS, STORE_MANIFESTS, STORE_AUDIT_LOGS, STORE_OUTBOX], 'readwrite');
    tx.objectStore(STORE_TRIPS).delete(params.tripId);
    tx.objectStore(STORE_MANIFESTS).delete(params.tripId);
    const outboxStore = tx.objectStore(STORE_OUTBOX);
    for (const staleId of staleOpIds) {
      outboxStore.delete(staleId);
    }
    for (const ob of params.outboxItems) {
      outboxStore.put(ob);
    }
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    for (const entry of params.auditEntries) {
      auditStore.put(entry);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Delete trip transaction failed'));
  });
}

function resizeTripSeatsSafely(
  currentSeats: MusafirSeat[],
  nextTotalSeats: number,
  providerType: MusafirProvider['providerType'],
): { ok: true; seats: MusafirSeat[] } | { ok: false; message: string } {
  const occupied = currentSeats.filter((s) => s.status !== 'available');
  if (nextTotalSeats < occupied.length) {
    return {
      ok: false,
      message: `لا يمكن تقليص عدد المقاعد إلى ${nextTotalSeats} لأن هناك ${occupied.length} مقعداً محجوزاً أو مقفلاً حالياً.`,
    };
  }
  const prefix =
    providerType === 'private_car' ? 'V' : providerType === 'personal_bus' ? 'B' : 'A';
  const cols = nextTotalSeats <= 4 ? 2 : nextTotalSeats <= 12 ? 3 : 4;

  if (nextTotalSeats === currentSeats.length) {
    return { ok: true, seats: clone(currentSeats) };
  }

  if (nextTotalSeats > currentSeats.length) {
    const existingNums = new Set(currentSeats.map((s) => s.seatNumber));
    const nextSeats = clone(currentSeats);
    let idx = nextSeats.length + 1;
    while (nextSeats.length < nextTotalSeats) {
      let candidate = `${prefix}${idx}`;
      while (existingNums.has(candidate)) {
        idx += 1;
        candidate = `${prefix}${idx}`;
      }
      existingNums.add(candidate);
      const pos = nextSeats.length + 1;
      nextSeats.push({
        seatNumber: candidate,
        row: Math.ceil(pos / cols),
        col: ((pos - 1) % cols) + 1,
        status: 'available',
      });
      idx += 1;
    }
    return { ok: true, seats: nextSeats };
  }

  // Shrinking without touching any booked seats
  const availablePool = currentSeats.filter((s) => s.status === 'available');
  const keepAvailableCount = nextTotalSeats - occupied.length;
  const keptAvailableNums = new Set(
    availablePool.slice(0, keepAvailableCount).map((s) => s.seatNumber),
  );
  const nextSeats = currentSeats
    .filter((s) => s.status !== 'available' || keptAvailableNums.has(s.seatNumber))
    .map((s, idx) => ({
      ...s,
      row: Math.ceil((idx + 1) / cols),
      col: (idx % cols) + 1,
    }));
  return { ok: true, seats: nextSeats };
}

async function verifyTripLifecycleAuthority(
  trip: MusafirTrip,
  providers: MusafirProvider[],
  actor: MusafirActor,
  options?: { skipIsolatedAuthCheck?: boolean },
): Promise<
  | {
      ok: true;
      provider: MusafirProvider;
      ownerUid: string;
      isFirebaseProv: boolean;
    }
  | {
      ok: false;
      code: 'FORBIDDEN' | 'OWNER_UID_MISMATCH';
      message: string;
    }
> {
  const matchedProvider =
    providers.find((p) => p.id.trim() === trip.providerId.trim()) ?? trip.provider;
  const providerOwnerUid = matchedProvider.ownerUid.trim();
  const tripOwnerUid = (trip.providerOwnerUid ?? trip.provider?.ownerUid ?? '').trim();
  const isFirebaseProv = isRealFirebaseProviderMode(matchedProvider.authLinkMode);

  if (
    (isFirebaseProv && (!isLinkedProviderOwnerUid(providerOwnerUid) || !isLinkedProviderOwnerUid(tripOwnerUid))) ||
    (providerOwnerUid && tripOwnerUid && providerOwnerUid !== tripOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'عدم تطابق معرّف المالك (providerOwnerUid) بين الرحلة والمكتب المربوط — تم إيقاف التعديل لحماية الحساب.',
    };
  }

  const effectiveOwnerUid = providerOwnerUid || tripOwnerUid;

  if (!actor.isAdmin && actor.uid.trim() !== effectiveOwnerUid) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'غير مصرّح لك بتعديل أو إدارة رحلات مزوّد آخر (عزل الحسابات).',
    };
  }

  if (isFirebaseProv && !actor.isAdmin && !options?.skipIsolatedAuthCheck) {
    const isoCheck = await checkIsolatedProviderSessionOwnership(effectiveOwnerUid, {
      isAdmin: false,
    });
    if (!isoCheck.ok) {
      return {
        ok: false,
        code: isoCheck.code === 'OWNER_UID_MISMATCH' ? 'OWNER_UID_MISMATCH' : 'FORBIDDEN',
        message: isoCheck.message,
      };
    }
  }

  return {
    ok: true,
    provider: matchedProvider,
    ownerUid: effectiveOwnerUid,
    isFirebaseProv,
  };
}

export async function updateMusafirTrip(
  input: MusafirUpdateTripInput,
  actor: MusafirActor,
  options?: {
    updateInCloud?: (
      trip: MusafirTrip,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
    skipIsolatedAuthCheck?: boolean;
    /** Headless test / offline helper override when Firebase Auth is unavailable in CLI tests */
    requireVerifiedAdminForCommission?: boolean;
  },
): Promise<TripLifecycleResult> {
  const [trips, providers] = await Promise.all([
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
  ]);
  const existing = trips.find((t) => t.id === input.tripId);
  const nowIso = new Date().toISOString();

  if (!existing) {
    return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة المطلوب تعديلها غير موجودة.' };
  }

  const authCheck = await verifyTripLifecycleAuthority(existing, providers, actor, options);
  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: existing.id,
      action: authCheck.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'provider_create_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض تعديل الرحلة (${existing.id}): ${authCheck.message}`,
      createdAt: nowIso,
    });
    return { ok: false, code: authCheck.code, message: authCheck.message };
  }

  const currentSpec = resolveCommissionSpec(existing);
  const commissionTouched =
    (input.commissionMode !== undefined && input.commissionMode !== currentSpec.mode) ||
    (input.commissionValue !== undefined &&
      Math.abs(Number(input.commissionValue) - currentSpec.value) > 0.001) ||
    (input.commissionCurrency !== undefined && input.commissionCurrency !== currentSpec.currency);

  if (commissionTouched) {
    let adminAuthorized = Boolean(actor.isAdmin);
    if (adminAuthorized && typeof window !== 'undefined' && options?.requireVerifiedAdminForCommission !== false) {
      const verifiedAdmin = await resolveVerifiedMusafirAdminSession();
      adminAuthorized = verifiedAdmin.isAdmin;
    }
    if (!adminAuthorized) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: existing.id,
        action: 'commission_edit_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `رفض محاولة تعديل نمط أو قيمة العمولة للرحلة (${existing.id}) — الحقول المالية محصورة بالمسؤول فقط.`,
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'حقول العمولة الإدارية للقراءة فقط — تعديل نمط أو نسبة العمولة متاح للمسؤول (Admin) فقط.',
      };
    }
  }

  const nextOrigin = input.originCityId ?? existing.originCityId;
  const nextDest = input.destinationCityId ?? existing.destinationCityId;
  if (nextOrigin === nextDest) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يجب اختيار مدينة وصول مختلفة عن مدينة الانطلاق.',
    };
  }

  const nextDate = (input.departureDate ?? existing.departureDate).trim();
  const nextTime = (input.departureTime ?? existing.departureTime).trim();
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(nextDate)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'صيغة تاريخ الانطلاق غير صالحة (YYYY-MM-DD).',
    };
  }
  if (nextTime.length < 4 || nextTime.length > 8) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'صيغة وقت الانطلاق غير صالحة.',
    };
  }

  const nextCurrency = input.currency ?? existing.currency;
  const nextSeatPrice = roundCurrencyAmount(
    input.seatPrice !== undefined ? Number(input.seatPrice) : existing.seatPrice,
    nextCurrency,
  );
  if (!Number.isFinite(nextSeatPrice) || nextSeatPrice < 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'سعر المقعد غير صالح.',
    };
  }

  const nextTotalSeats =
    input.totalSeats !== undefined ? Math.floor(Number(input.totalSeats)) : existing.totalSeats;
  if (!Number.isFinite(nextTotalSeats) || nextTotalSeats < 1 || nextTotalSeats > 60) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'عدد المقاعد يجب أن يكون بين 1 و60.',
    };
  }

  const seatResize = resizeTripSeatsSafely(
    existing.seats,
    nextTotalSeats,
    authCheck.provider.providerType,
  );
  if (!seatResize.ok) {
    return { ok: false, code: 'VALIDATION_ERROR', message: seatResize.message };
  }

  const nextCommissionMode = commissionTouched
    ? input.commissionMode ?? currentSpec.mode
    : currentSpec.mode;
  const nextCommissionCurrency = commissionTouched
    ? input.commissionCurrency ?? nextCurrency
    : nextCommissionMode === 'fixed_per_seat'
      ? currentSpec.currency
      : nextCurrency;

  if (
    nextCommissionMode === 'fixed_per_seat' &&
    nextCommissionCurrency !== nextCurrency
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `منع خلط العملات: عملة العمولة الثابتة للمقعد (${nextCommissionCurrency}) يجب أن تطابق عملة الرحلة (${nextCurrency}).`,
    };
  }

  const nextCommissionValue = commissionTouched
    ? Number(input.commissionValue ?? currentSpec.value)
    : currentSpec.value;

  if (!Number.isFinite(nextCommissionValue) || nextCommissionValue < 0) {
    return { ok: false, code: 'VALIDATION_ERROR', message: 'قيمة العمولة غير صالحة.' };
  }
  if (nextCommissionMode === 'percentage' && nextCommissionValue > 50) {
    return { ok: false, code: 'VALIDATION_ERROR', message: 'الحد الأقصى لنسبة العمولة 50%.' };
  }
  if (
    nextCommissionMode === 'fixed_per_seat' &&
    nextSeatPrice > 0 &&
    nextCommissionValue > nextSeatPrice
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'العمولة الثابتة للمقعد لا يجب أن تتجاوز سعر المقعد.',
    };
  }

  const roundedCommissionVal =
    nextCommissionMode === 'fixed_per_seat'
      ? roundCurrencyAmount(nextCommissionValue, nextCurrency)
      : Math.round(nextCommissionValue * 100) / 100;
  const nextLegacyRate = deriveLegacyCommissionRate({
    mode: nextCommissionMode,
    value: roundedCommissionVal,
    seatPrice: nextSeatPrice,
    fallbackRate: authCheck.provider.commissionRate,
  });

  const nextPubStatus: TripPublicationStatus =
    input.publicationStatus ?? existing.publicationStatus ?? 'published';

  if (
    nextPubStatus === 'published' &&
    authCheck.isFirebaseProv &&
    (!authCheck.provider.isActive || resolveProviderLinkStatus(authCheck.provider) === 'pending_link')
  ) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'لا يمكن نشر الرحلة للركاب قبل اكتمال ربط حساب المزوّد وتفعيله.',
    };
  }

  const nextProviderSnapshot: MusafirProvider = {
    ...authCheck.provider,
    ownerUid: authCheck.ownerUid,
    commissionRate: nextLegacyRate,
  };

  const nextAllowFullCharter = input.allowFullCharter ?? existing.allowFullCharter;
  const nextSupportsParcels = input.supportsParcels ?? existing.supportsParcels;

  const updatedTrip: MusafirTrip = {
    ...existing,
    providerId: authCheck.provider.id.trim(),
    providerOwnerUid: authCheck.ownerUid,
    provider: nextProviderSnapshot,
    originCityId: nextOrigin,
    destinationCityId: nextDest,
    departureDate: nextDate,
    departureTime: nextTime,
    estimatedArrivalTime: nextTime,
    estimatedDurationLabel:
      input.estimatedDurationLabel?.trim() || existing.estimatedDurationLabel,
    vehicleCategory: input.vehicleCategory ?? existing.vehicleCategory,
    vehicleModelLabel:
      input.vehicleModelLabel?.trim() || existing.vehicleModelLabel,
    plateNumber: input.plateNumber?.trim() || existing.plateNumber,
    bookingModel: input.bookingModel ?? existing.bookingModel,
    currency: nextCurrency,
    seatPrice: nextSeatPrice,
    allowFullCharter: nextAllowFullCharter,
    fullCharterPrice: nextAllowFullCharter
      ? input.fullCharterPrice !== undefined
        ? roundCurrencyAmount(Number(input.fullCharterPrice), nextCurrency)
        : existing.fullCharterPrice
      : undefined,
    supportsParcels: nextSupportsParcels,
    parcelBasePrice: nextSupportsParcels
      ? input.parcelBasePrice ?? existing.parcelBasePrice
      : undefined,
    parcelPerKgPrice: nextSupportsParcels
      ? input.parcelPerKgPrice ?? existing.parcelPerKgPrice
      : undefined,
    maxParcelWeightKg: nextSupportsParcels
      ? input.maxParcelWeightKg ?? existing.maxParcelWeightKg
      : undefined,
    amenities: nextSupportsParcels ? ['شحن طرود'] : [],
    totalSeats: nextTotalSeats,
    seats: seatResize.seats,
    tripScope: input.tripScope ?? existing.tripScope,
    publicationStatus: nextPubStatus,
    requiredDocumentType:
      input.requiredDocumentType ??
      existing.requiredDocumentType ??
      ((input.tripScope ?? existing.tripScope) === 'international' ? 'passport' : 'none'),
    archivedAt: nextPubStatus === 'archived' ? existing.archivedAt ?? nowIso : undefined,
    commissionMode: nextCommissionMode,
    commissionValue: roundedCommissionVal,
    commissionCurrency: nextCurrency,
    paymentDeadlineMinutes:
      typeof input.paymentDeadlineMinutes === 'number' && Number.isFinite(input.paymentDeadlineMinutes)
        ? Math.max(5, Math.min(10080, Math.round(input.paymentDeadlineMinutes)))
        : existing.paymentDeadlineMinutes,
    notes: input.notes !== undefined ? input.notes.trim() || undefined : existing.notes,
    updatedAt: nowIso,
    version: (existing.version ?? 1) + 1,
  };

  const editAudit: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: updatedTrip.id,
    action: 'trip_updated',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تعديل الرحلة ${getCityNameAr(updatedTrip.originCityId)} ← ${getCityNameAr(updatedTrip.destinationCityId)} (${updatedTrip.departureDate} ${updatedTrip.departureTime}) — المقاعد: ${updatedTrip.totalSeats}${commissionTouched ? ' (تحديث إعداد العمولة بصلاحية المسؤول)' : ''}.`,
    metadata: {
      seatsTotal: updatedTrip.totalSeats,
      currency: updatedTrip.currency,
      amount: updatedTrip.seatPrice,
    },
    createdAt: nowIso,
  };

  if (!authCheck.isFirebaseProv) {
    await persistTripWithOutboxAndAudit({
      trip: { ...updatedTrip, cloudSyncStatus: 'synced', cloudSyncError: undefined },
      auditEntries: [editAudit],
    });
    return {
      ok: true,
      cloudSynced: true,
      message: 'تم تعديل بيانات الرحلة بنجاح.',
      trip: updatedTrip,
    };
  }

  const updater = options?.updateInCloud ?? updateMusafirTripInCloud;
  const cloudRes = await updater(updatedTrip, { expectedOwnerUid: authCheck.ownerUid });

  if (cloudRes.ok) {
    const syncedTrip: MusafirTrip = {
      ...updatedTrip,
      dataSource: 'cloud',
      cloudSyncStatus: 'synced',
      cloudSyncError: undefined,
    };
    const syncedOutbox: MusafirOutboxItem = {
      opId: generateId('op_trip_upd'),
      idempotencyKey: `${updatedTrip.id}:update:v${updatedTrip.version}`,
      type: 'update_trip',
      tripId: updatedTrip.id,
      bookingId: updatedTrip.id,
      expectedTripVersion: updatedTrip.version,
      channel: 'app',
      seatNumbers: [],
      payload: {
        providerOwnerUid: authCheck.ownerUid,
        publicationStatus: nextPubStatus,
        version: updatedTrip.version,
      },
      status: 'synced',
      attempts: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await persistTripWithOutboxAndAudit({
      trip: syncedTrip,
      auditEntries: [editAudit],
      outboxItems: [syncedOutbox],
    });
    return {
      ok: true,
      cloudSynced: true,
      message: 'تم حفظ تعديلات الرحلة ومزامنتها سحابياً بنجاح.',
      trip: syncedTrip,
    };
  }

  const failedTrip: MusafirTrip = {
    ...updatedTrip,
    cloudSyncStatus: 'failed',
    cloudSyncError: cloudRes.message,
  };
  const failedOutbox: MusafirOutboxItem = {
    opId: generateId('op_trip_upd'),
    idempotencyKey: `${updatedTrip.id}:update:v${updatedTrip.version}`,
    type: 'update_trip',
    tripId: updatedTrip.id,
    bookingId: updatedTrip.id,
    expectedTripVersion: updatedTrip.version,
    channel: 'app',
    seatNumbers: [],
    payload: {
      providerOwnerUid: authCheck.ownerUid,
      publicationStatus: nextPubStatus,
      version: updatedTrip.version,
    },
    status: 'failed',
    conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
    attempts: 1,
    lastError: cloudRes.message,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const failAudit: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: updatedTrip.id,
    action: cloudRes.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'trip_cloud_sync_failed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `حُفظ تعديل الرحلة (${updatedTrip.id}) محلياً لكن فشل الرفع للسحابة: ${cloudRes.message}`,
    createdAt: nowIso,
  };
  await persistTripWithOutboxAndAudit({
    trip: failedTrip,
    auditEntries: [editAudit, failAudit],
    outboxItems: [failedOutbox],
  });

  return {
    ok: true,
    code:
      cloudRes.code === 'OWNER_UID_MISMATCH'
        ? 'OWNER_UID_MISMATCH'
        : cloudRes.code === 'PERMISSION_DENIED'
          ? 'PERMISSION_DENIED'
          : 'NETWORK_UNAVAILABLE',
    cloudSynced: false,
    cloudError: cloudRes.message,
    message: `حُفظت التعديلات محلياً لكن تعذّرت مزامنتها: ${cloudRes.message}`,
    trip: failedTrip,
  };
}

export async function toggleMusafirTripPublication(
  tripId: string,
  nextStatus: 'draft' | 'published' | 'paused',
  actor: MusafirActor,
  options?: {
    setPublishedInCloud?: (
      trip: MusafirTrip,
      isPublished: boolean,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
    skipIsolatedAuthCheck?: boolean;
  },
): Promise<TripLifecycleResult> {
  const [trips, providers] = await Promise.all([
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
  ]);
  const existing = trips.find((t) => t.id === tripId);
  const nowIso = new Date().toISOString();

  if (!existing) {
    return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة غير موجودة.' };
  }

  const authCheck = await verifyTripLifecycleAuthority(existing, providers, actor, options);
  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: existing.id,
      action: authCheck.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'provider_create_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض تغيير حالة نشر الرحلة (${existing.id}): ${authCheck.message}`,
      createdAt: nowIso,
    });
    return { ok: false, code: authCheck.code, message: authCheck.message };
  }

  if (
    nextStatus === 'published' &&
    authCheck.isFirebaseProv &&
    (!authCheck.provider.isActive || resolveProviderLinkStatus(authCheck.provider) === 'pending_link')
  ) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: existing.id,
      action: 'provider_link_failed',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `منع نشر الرحلة (${existing.id}) لأن حساب المزوّد «${authCheck.provider.name}» موقوف أو بانتظار الربط (pending_link).`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'لا يمكن نشر الرحلة للركاب قبل اكتمال ربط حساب المزوّد وتفعيله من الإدارة.',
    };
  }

  const updatedTrip: MusafirTrip = {
    ...existing,
    providerOwnerUid: authCheck.ownerUid,
    provider: { ...authCheck.provider, ownerUid: authCheck.ownerUid },
    publicationStatus: nextStatus,
    archivedAt: undefined,
    updatedAt: nowIso,
    version: (existing.version ?? 1) + 1,
  };

  const statusLabelAr =
    nextStatus === 'published' ? 'منشورة للركاب' : nextStatus === 'paused' ? 'موقوفة النشر' : 'مسودة';
  const pubAudit: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: existing.id,
    action: 'trip_publication_changed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تحديث حالة ظهور الرحلة ${getCityNameAr(existing.originCityId)} ← ${getCityNameAr(existing.destinationCityId)} إلى «${statusLabelAr}».`,
    createdAt: nowIso,
  };

  if (!authCheck.isFirebaseProv) {
    await persistTripWithOutboxAndAudit({
      trip: { ...updatedTrip, cloudSyncStatus: 'synced', cloudSyncError: undefined },
      auditEntries: [pubAudit],
    });
    return {
      ok: true,
      cloudSynced: true,
      message: nextStatus === 'published' ? 'تم نشر الرحلة للركاب.' : 'تم إيقاف نشر الرحلة عن الركاب.',
      trip: updatedTrip,
    };
  }

  const publisher = options?.setPublishedInCloud ?? setMusafirTripPublishedInCloud;
  const cloudRes = await publisher(updatedTrip, nextStatus === 'published', {
    expectedOwnerUid: authCheck.ownerUid,
  });

  if (cloudRes.ok) {
    const syncedTrip: MusafirTrip = {
      ...updatedTrip,
      dataSource: 'cloud',
      cloudSyncStatus: 'synced',
      cloudSyncError: undefined,
    };
    const outbox: MusafirOutboxItem = {
      opId: generateId('op_trip_pub'),
      idempotencyKey: `${updatedTrip.id}:pub:${nextStatus}:v${updatedTrip.version}`,
      type: 'toggle_trip_publication',
      tripId: updatedTrip.id,
      bookingId: updatedTrip.id,
      expectedTripVersion: updatedTrip.version,
      channel: 'app',
      seatNumbers: [],
      payload: {
        providerOwnerUid: authCheck.ownerUid,
        publicationStatus: nextStatus,
        isPublished: nextStatus === 'published',
      },
      status: 'synced',
      attempts: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await persistTripWithOutboxAndAudit({
      trip: syncedTrip,
      auditEntries: [pubAudit],
      outboxItems: [outbox],
    });
    return {
      ok: true,
      cloudSynced: true,
      message:
        nextStatus === 'published'
          ? 'تم نشر الرحلة وإتاحتها للركاب بنجاح.'
          : 'تم إيقاف نشر الرحلة وإخفاؤها عن الركاب مؤقتاً.',
      trip: syncedTrip,
    };
  }

  const failedTrip: MusafirTrip = {
    ...updatedTrip,
    cloudSyncStatus: 'failed',
    cloudSyncError: cloudRes.message,
  };
  const failedOutbox: MusafirOutboxItem = {
    opId: generateId('op_trip_pub'),
    idempotencyKey: `${updatedTrip.id}:pub:${nextStatus}:v${updatedTrip.version}`,
    type: 'toggle_trip_publication',
    tripId: updatedTrip.id,
    bookingId: updatedTrip.id,
    expectedTripVersion: updatedTrip.version,
    channel: 'app',
    seatNumbers: [],
    payload: {
      providerOwnerUid: authCheck.ownerUid,
      publicationStatus: nextStatus,
      isPublished: nextStatus === 'published',
    },
    status: 'failed',
    conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
    attempts: 1,
    lastError: cloudRes.message,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await persistTripWithOutboxAndAudit({
    trip: failedTrip,
    auditEntries: [
      pubAudit,
      {
        id: generateId('aud'),
        tripId: updatedTrip.id,
        action: cloudRes.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'trip_cloud_sync_failed',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `تعذّر مزامنة حالة نشر الرحلة (${updatedTrip.id}): ${cloudRes.message}`,
        createdAt: nowIso,
      },
    ],
    outboxItems: [failedOutbox],
  });

  return {
    ok: true,
    code: cloudRes.code,
    cloudSynced: false,
    cloudError: cloudRes.message,
    message: `حُفظت الحالة محلياً لكن فشل التحديث السحابي: ${cloudRes.message}`,
    trip: failedTrip,
  };
}

export async function deleteOrArchiveMusafirTrip(
  tripId: string,
  mode: 'delete' | 'archive',
  actor: MusafirActor,
  options?: {
    deleteInCloud?: (
      trip: MusafirTrip,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
    setPublishedInCloud?: (
      trip: MusafirTrip,
      isPublished: boolean,
      opts?: { expectedOwnerUid?: string },
    ) => Promise<PublishCloudTripResult>;
    skipIsolatedAuthCheck?: boolean;
  },
): Promise<TripLifecycleResult> {
  const [trips, providers, allBookings] = await Promise.all([
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
    getMusafirBookings(),
  ]);
  const existing = trips.find((t) => t.id === tripId);
  const nowIso = new Date().toISOString();

  if (!existing) {
    return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة غير موجودة أو تم حذفها بالفعل.' };
  }

  const authCheck = await verifyTripLifecycleAuthority(existing, providers, actor, options);
  if (!authCheck.ok) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: existing.id,
      action: authCheck.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'provider_create_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض ${mode === 'delete' ? 'حذف' : 'أرشفة'} الرحلة (${existing.id}): ${authCheck.message}`,
      createdAt: nowIso,
    });
    return { ok: false, code: authCheck.code, message: authCheck.message };
  }

  const activeBookings = allBookings.filter(
    (b) =>
      b.tripId === existing.id &&
      b.status !== 'cancelled' &&
      b.status !== 'rejected' &&
      b.status !== 'cancelled_payment_timeout',
  );
  const hasOccupiedSeat = existing.seats.some((s) => s.status !== 'available');

  if (mode === 'delete' && (activeBookings.length > 0 || hasOccupiedSeat || existing.fullCharterBookingId)) {
    const blockedMsg = `يُمنع الحذف المباشر للرحلة لوجود ${Math.max(activeBookings.length, 1)} حجز نشط عليها. استخدم خيار «أرشفة / إلغاء» لإخفائها عن الركاب مع الحفاظ على السجل المحاسبي والحجوزات.`;
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: existing.id,
      action: 'trip_delete_blocked',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `منع حذف الرحلة (${existing.id}) لوجود ${activeBookings.length} حجوزات نشطة (تم توجيه المستخدم للأرشفة).`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'ACTIVE_BOOKINGS_EXIST',
      activeBookingsCount: activeBookings.length,
      message: blockedMsg,
    };
  }

  if (mode === 'archive') {
    const archivedTrip: MusafirTrip = {
      ...existing,
      providerOwnerUid: authCheck.ownerUid,
      provider: { ...authCheck.provider, ownerUid: authCheck.ownerUid },
      publicationStatus: 'archived',
      archivedAt: existing.archivedAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing.version ?? 1) + 1,
    };
    const archiveAudit: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: existing.id,
      action: 'trip_archived',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `أرشفة وإلغاء نشر الرحلة ${getCityNameAr(existing.originCityId)} ← ${getCityNameAr(existing.destinationCityId)} (${existing.departureDate}) مع الإبقاء على ${activeBookings.length} حجزاً في السجل المحاسبي.`,
      createdAt: nowIso,
    };

    if (!authCheck.isFirebaseProv) {
      await persistTripWithOutboxAndAudit({
        trip: { ...archivedTrip, cloudSyncStatus: 'synced', cloudSyncError: undefined },
        auditEntries: [archiveAudit],
      });
      return {
        ok: true,
        cloudSynced: true,
        message: 'تمت أرشفة الرحلة وإخفاؤها عن الركاب مع حفظ الحجوزات والسجل المحاسبي.',
        trip: archivedTrip,
      };
    }

    const publisher = options?.setPublishedInCloud ?? setMusafirTripPublishedInCloud;
    const cloudRes = await publisher(archivedTrip, false, {
      expectedOwnerUid: authCheck.ownerUid,
    });
    const outboxItem: MusafirOutboxItem = {
      opId: generateId('op_trip_arch'),
      idempotencyKey: `${archivedTrip.id}:archive:v${archivedTrip.version}`,
      type: 'archive_trip',
      tripId: archivedTrip.id,
      bookingId: archivedTrip.id,
      expectedTripVersion: archivedTrip.version,
      channel: 'app',
      seatNumbers: [],
      payload: {
        providerOwnerUid: authCheck.ownerUid,
        publicationStatus: 'archived',
        isPublished: false,
      },
      status: cloudRes.ok ? 'synced' : 'failed',
      conflictCode: !cloudRes.ok && cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
      attempts: 1,
      lastError: cloudRes.ok ? undefined : cloudRes.message,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const finalTrip: MusafirTrip = {
      ...archivedTrip,
      cloudSyncStatus: cloudRes.ok ? 'synced' : 'failed',
      cloudSyncError: cloudRes.ok ? undefined : cloudRes.message,
    };
    await persistTripWithOutboxAndAudit({
      trip: finalTrip,
      auditEntries: [archiveAudit],
      outboxItems: [outboxItem],
    });
    return {
      ok: true,
      cloudSynced: cloudRes.ok,
      cloudError: cloudRes.ok ? undefined : cloudRes.message,
      message: cloudRes.ok
        ? 'تمت أرشفة الرحلة وإيقاف نشرها سحابياً مع الحفاظ على الحجوزات والسجل المحاسبي.'
        : `تمت أرشفة الرحلة محلياً مع تعذّر المزامنة السحابية: ${cloudRes.message}`,
      trip: finalTrip,
    };
  }

  // mode === 'delete' with 0 active bookings
  let cloudSynced = true;
  let cloudError: string | undefined;
  let cloudCode: TripLifecycleResult['code'];

  if (authCheck.isFirebaseProv) {
    const deleter = options?.deleteInCloud ?? deleteMusafirTripFromCloud;
    const cloudRes = await deleter(existing, { expectedOwnerUid: authCheck.ownerUid });
    if (!cloudRes.ok) {
      cloudSynced = false;
      cloudError = cloudRes.message;
      cloudCode = cloudRes.code;
      if (cloudRes.code === 'OWNER_UID_MISMATCH' || cloudRes.code === 'PERMISSION_DENIED') {
        await recordMusafirAuditLog({
          id: generateId('aud'),
          tripId: existing.id,
          action: cloudRes.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'trip_cloud_sync_failed',
          actorId: actor.uid,
          actorLabel: actor.label,
          summary: `تعذّر حذف الرحلة (${existing.id}) من السحابة: ${cloudRes.message}`,
          createdAt: nowIso,
        });
        return {
          ok: false,
          code: cloudRes.code,
          cloudSynced: false,
          cloudError: cloudRes.message,
          message: cloudRes.message,
        };
      }
    }
  }

  const deleteAudit: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: existing.id,
    action: 'trip_deleted',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `حذف مباشر للرحلة ${getCityNameAr(existing.originCityId)} ← ${getCityNameAr(existing.destinationCityId)} (${existing.departureDate} ${existing.departureTime}) لعدم وجود أي حجوزات نشطة.`,
    createdAt: nowIso,
  };

  const deleteOutbox: MusafirOutboxItem[] = authCheck.isFirebaseProv
    ? [
        {
          opId: generateId('op_trip_del'),
          idempotencyKey: `${existing.id}:delete`,
          type: 'delete_trip',
          tripId: existing.id,
          bookingId: existing.id,
          expectedTripVersion: existing.version,
          channel: 'app',
          seatNumbers: [],
          payload: {
            providerId: existing.providerId,
            providerOwnerUid: authCheck.ownerUid,
          },
          status: cloudSynced ? 'synced' : 'failed',
          attempts: 1,
          lastError: cloudError,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ]
    : [];

  await deleteTripAndCommitOutbox({
    tripId: existing.id,
    auditEntries: [deleteAudit],
    outboxItems: deleteOutbox,
  });

  return {
    ok: true,
    code: cloudCode,
    cloudSynced,
    cloudError,
    message: cloudSynced
      ? 'تم حذف الرحلة نهائياً (لا توجد حجوزات نشطة) وتسجيل العملية في التدقيق.'
      : `تم حذف الرحلة محلياً وستُزال النسخة السحابية فور استعادة الاتصال (${cloudError}).`,
  };
}

export interface AcceptBookingResult {
  ok: boolean;
  message: string;
  booking?: MusafirBooking;
  code?:
    | 'ALREADY_CONFIRMED'
    | 'OWNER_UID_MISMATCH'
    | 'SETTLEMENT_LOCKED'
    | 'INVALID_STATUS'
    | 'PERMISSION_DENIED'
    | 'UNKNOWN_ERROR';
  alreadyConfirmed?: boolean;
  awaitingPayment?: boolean;
  missingDocWarning?: string;
  cloudSynced?: boolean;
  cloudError?: string;
}

function getMissingRequiredDocWarning(booking: MusafirBooking, trip: MusafirTrip): string | undefined {
  const req = booking.requiredDocumentType ?? trip.requiredDocumentType ?? 'none';
  if (req === 'none' || booking.kind === 'parcel') return undefined;
  const needId = req === 'id_card' || req === 'both';
  const needPassport = req === 'passport' || req === 'both';
  const hasId = Boolean(booking.documents?.id_card?.fileKey || booking.documents?.id_card?.status === 'uploaded');
  const hasPassport = Boolean(booking.documents?.passport?.fileKey || booking.documents?.passport?.status === 'uploaded');
  const missing: string[] = [];
  if (needId && !hasId) missing.push('البطاقة: ناقصة');
  if (needPassport && !hasPassport) missing.push('الجواز: ناقص');
  if (missing.length === 0) return undefined;
  return `تنبيه مستندات: (${missing.join(' · ')}) — يُرجى التحقق من هوية المسافر عند الصعود.`;
}

export async function acceptMusafirBooking(
  bookingId: string,
  actor: MusafirActor,
  options?: {
    lockFullCharter?: boolean;
    skipAutoSync?: boolean;
    paymentDeadlineMinutes?: number;
    mode?: 'awaiting_payment' | 'confirmed';
  },
): Promise<AcceptBookingResult> {
  try {
    const db = await openMusafirDb();
    const applyAccept = (
      booking: MusafirBooking,
      trip: MusafirTrip,
      tripBookings: MusafirBooking[],
      existingBookingLedger: MusafirLedgerEntry[],
    ) => {
      if (!canManageProviderBooking(booking, actor, trip)) {
        return {
          errorCode: 'OWNER_UID_MISMATCH' as const,
          error:
            'OWNER_UID_MISMATCH: غير مصرّح لك بقبول طلبات مزوّد آخر (عدم تطابق معرّف المالك providerOwnerUid).',
        };
      }
      if (
        isRealFirebaseProviderMode(trip.provider.authLinkMode) &&
        (!trip.provider.isActive || resolveProviderLinkStatus(trip.provider) === 'pending_link')
      ) {
        return {
          errorCode: 'OWNER_UID_MISMATCH' as const,
          error:
            'OWNER_UID_MISMATCH: الحساب موقوف أو بانتظار الربط (pending_link) — لا يمكن تأكيد أو قبول طلبات جديدة قبل اكتمال الربط والتفعيل.',
        };
      }
      if (booking.financials.settlementStatus === 'settled') {
        return {
          errorCode: 'SETTLEMENT_LOCKED' as const,
          error: 'SETTLEMENT_LOCKED: لا يمكن تعديل أو إعادة قبول طلب تمت تسويته مالياً.',
        };
      }
      if (
        booking.status === 'cancelled' ||
        booking.status === 'rejected' ||
        booking.status === 'cancelled_payment_timeout'
      ) {
        return {
          errorCode: 'INVALID_STATUS' as const,
          error: 'INVALID_STATUS: لا يمكن قبول طلب ملغي أو مرفوض أو منتهي المهلة.',
        };
      }

      const missingDocWarning = getMissingRequiredDocWarning(booking, trip);
      if (booking.status === 'confirmed') {
        return {
          alreadyConfirmed: true as const,
          booking,
          missingDocWarning,
          message: missingDocWarning
            ? `هذا الطلب مؤكد بالفعل (${booking.referenceCode}). ${missingDocWarning}`
            : `هذا الطلب مؤكد بالفعل (${booking.referenceCode}) ولا يحتاج إعادة قبول.`,
        };
      }

      const targetStatus: MusafirBooking['status'] =
        options?.mode === 'confirmed' ? 'confirmed' : 'awaiting_payment';
      if (booking.status === 'awaiting_payment' && targetStatus === 'awaiting_payment') {
        return {
          alreadyConfirmed: true as const,
          booking,
          missingDocWarning,
          message: `تم قبول هذا الطلب مبدئياً بالفعل (${booking.referenceCode}) وبانتظار التحويل المالي من الراكب.`,
        };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const rawDeadline =
        options?.paymentDeadlineMinutes ??
        trip.paymentDeadlineMinutes ??
        trip.provider.defaultPaymentDeadlineMinutes ??
        60;
      const deadlineMinutes = Math.max(5, Math.min(10080, Math.round(Number(rawDeadline) || 60)));
      const deadlineAtIso = new Date(nowMs + deadlineMinutes * 60_000).toISOString();
      const activeBanksSnapshot: MusafirBankAccount[] = Array.isArray(trip.provider.banks)
        ? trip.provider.banks.filter((b) => b.isActive && b.bankName.trim() && b.accountNumber.trim())
        : [];

      const updatedTrip = clone(trip);
      let action: MusafirAuditLogEntry['action'] = 'booking_accepted';
      const shouldLockCharter =
        booking.kind === 'full_vehicle' && options?.lockFullCharter !== false;

      if (shouldLockCharter) {
        updatedTrip.fullCharterBookingId = booking.id;
        updatedTrip.seats = updatedTrip.seats.map((s) => ({
          ...s,
          status: 'charter_locked',
          reservedByBookingId: booking.id,
          holdExpiresAt: targetStatus === 'awaiting_payment' ? deadlineAtIso : undefined,
          channel: booking.channel,
        }));
        action = 'full_charter_locked';
      } else if (booking.kind === 'seat') {
        updatedTrip.seats = updatedTrip.seats.map((s) =>
          booking.seatNumbers.includes(s.seatNumber) || s.reservedByBookingId === booking.id
            ? {
                ...s,
                status: targetStatus === 'awaiting_payment' ? 'held' : 'booked',
                reservedByBookingId: booking.id,
                holdExpiresAt: targetStatus === 'awaiting_payment' ? deadlineAtIso : undefined,
              }
            : s,
        );
      }

      updatedTrip.version = (trip.version ?? 1) + 1;
      updatedTrip.updatedAt = nowIso;

      const resolvedProviderOwnerUid =
        trip.providerOwnerUid?.trim() ||
        trip.provider.ownerUid?.trim() ||
        booking.providerOwnerUid?.trim() ||
        '';
      const resolvedProviderId =
        booking.providerId?.trim() ||
        trip.providerId?.trim() ||
        trip.provider.id?.trim() ||
        '';
      const normalizedPhone = booking.passenger?.phone
        ? normalizeMusafirPhone(booking.passenger.phone)
        : '';

      const updatedBooking: MusafirBooking = {
        ...booking,
        status: targetStatus,
        paymentStatus: targetStatus === 'confirmed' ? 'confirmed' : 'awaiting_payment',
        paymentDeadlineMinutes: targetStatus === 'awaiting_payment' ? deadlineMinutes : booking.paymentDeadlineMinutes,
        paymentDeadlineAt: targetStatus === 'awaiting_payment' ? deadlineAtIso : booking.paymentDeadlineAt,
        banksSnapshot: targetStatus === 'awaiting_payment' ? activeBanksSnapshot : booking.banksSnapshot,
        paymentConfirmedAt: targetStatus === 'confirmed' ? nowIso : booking.paymentConfirmedAt,
        paymentConfirmedBy: targetStatus === 'confirmed' ? actor.uid : booking.paymentConfirmedBy,
        syncState: 'pending_sync',
        providerId: resolvedProviderId,
        providerOwnerUid: resolvedProviderOwnerUid,
      };

      const nextBookings = tripBookings.map((b) => (b.id === booking.id ? updatedBooking : b));
      const manifest = buildManifestFromTripAndBookings(updatedTrip, nextBookings);

      const auditEntry: MusafirAuditLogEntry = {
        id: generateId('aud'),
        tripId: trip.id,
        bookingId: booking.id,
        action,
        actorId: actor.uid,
        actorLabel: actor.label,
        summary:
          targetStatus === 'awaiting_payment'
            ? `قبول مبدئي للطلب (${booking.referenceCode}) بانتظار التحويل المالي لمدة ${deadlineMinutes} دقيقة${missingDocWarning ? ' [تنبيه: مستند الهوية ناقص]' : ''}`
            : shouldLockCharter
            ? `قبول الاستئجار الكامل وإغلاق جميع المقاعد (${trip.totalSeats}/${trip.totalSeats}) — ${booking.referenceCode}`
            : `قبول وتأكيد الطلب (${booking.referenceCode})${missingDocWarning ? ' [تنبيه: مستند الهوية ناقص]' : ''}`,
        metadata: {
          seatNumbers: booking.seatNumbers,
          seatsTotal: trip.totalSeats,
          preservedParcelsCount: updatedTrip.parcelCount,
        },
        createdAt: nowIso,
      };

      const outboxItem: MusafirOutboxItem = {
        opId: generateId('op'),
        idempotencyKey: `${booking.id}:accept:${updatedTrip.version}`,
        type: 'create_booking',
        tripId: trip.id,
        bookingId: booking.id,
        expectedTripVersion: trip.version,
        channel: booking.channel,
        seatNumbers: booking.seatNumbers,
        bookingKind: booking.kind,
        payload: {
          providerId: resolvedProviderId,
          providerOwnerUid: resolvedProviderOwnerUid,
          referenceCode: booking.referenceCode,
          kind: booking.kind,
          customerType: booking.customerType,
          seatNumbers: booking.seatNumbers,
          passenger: booking.passenger ?? null,
          shipment: booking.shipment ?? null,
          financials: {
            ...booking.financials,
            settlementStatus: 'unsettled',
          },
          status: updatedBooking.status,
          paymentStatus: updatedBooking.paymentStatus ?? 'awaiting_payment',
          paymentDeadlineMinutes: updatedBooking.paymentDeadlineMinutes ?? null,
          paymentDeadlineAt: updatedBooking.paymentDeadlineAt ?? null,
          banksSnapshot: updatedBooking.banksSnapshot ?? null,
          bookedByUserId: booking.bookedByUserId,
          bookedByLabel: booking.bookedByLabel,
          normalizedPhone: normalizedPhone || null,
          documents: booking.documents ?? null,
          inquiryThreadId: booking.inquiryThreadId ?? null,
          requiredDocumentType: booking.requiredDocumentType ?? trip.requiredDocumentType ?? null,
        },
        status: 'pending',
        attempts: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Do NOT post financial ledger charges until payment transfer is confirmed!
      const existingKeys = new Set(existingBookingLedger.map((e) => e.idempotencyKey));
      const newLedgerEntries =
        targetStatus === 'confirmed'
          ? buildBookingConfirmationLedgerEntries(
              updatedBooking,
              updatedTrip,
              { uid: actor.uid, label: actor.label },
              nowIso,
            ).filter((le) => !existingKeys.has(le.idempotencyKey))
          : [];
      const ledgerOutboxItems = newLedgerEntries.map(buildLedgerOutboxItem);

      return {
        updatedTrip,
        updatedBooking,
        manifest,
        auditEntry,
        outboxItem,
        newLedgerEntries,
        ledgerOutboxItems,
        missingDocWarning,
      };
    };

    let localResult: AcceptBookingResult;
    if (!db) {
      ensureMemorySeeded();
      const booking = memoryFallback.bookings.get(bookingId);
      if (!booking) return { ok: false, code: 'INVALID_STATUS', message: 'الطلب غير موجود محلياً.' };
      const trip = memoryFallback.trips.get(booking.tripId);
      if (!trip) return { ok: false, code: 'INVALID_STATUS', message: 'الرحلة المرتبطة بهذا الطلب غير موجودة محلياً.' };
      const tripBookings = Array.from(memoryFallback.bookings.values()).filter((b) => b.tripId === trip.id);
      const existingLedger = Array.from(memoryFallback.ledgerEntries.values()).filter(
        (e) => e.bookingId === booking.id,
      );
      const res = applyAccept(booking, trip, tripBookings, existingLedger);
      if ('error' in res) {
        return { ok: false, code: res.errorCode, message: res.error ?? 'تعذّر قبول الطلب.' };
      }
      if ('alreadyConfirmed' in res) {
        return {
          ok: true,
          alreadyConfirmed: true,
          code: 'ALREADY_CONFIRMED',
          booking: res.booking,
          missingDocWarning: res.missingDocWarning,
          message: res.message ?? 'هذا الطلب مؤكد بالفعل ولا يحتاج إعادة قبول.',
        };
      }
      memoryFallback.trips.set(res.updatedTrip.id, clone(res.updatedTrip));
      memoryFallback.bookings.set(res.updatedBooking.id, clone(res.updatedBooking));
      memoryFallback.manifests.set(res.manifest.tripId, clone(res.manifest));
      memoryFallback.auditLogs.set(res.auditEntry.id, clone(res.auditEntry));
      memoryFallback.outbox.set(res.outboxItem.opId, clone(res.outboxItem));
      for (const le of res.newLedgerEntries) {
        memoryFallback.ledgerEntries.set(le.id, clone(le));
      }
      for (const lo of res.ledgerOutboxItems) {
        memoryFallback.outbox.set(lo.opId, clone(lo));
      }
      localResult = {
        ok: true,
        awaitingPayment: res.updatedBooking.status === 'awaiting_payment',
        message:
          res.updatedBooking.status === 'awaiting_payment'
            ? `تم الحجز مبدئياً (${res.updatedBooking.referenceCode}) — بانتظار التحويل المالي من الراكب خلال ${res.updatedBooking.paymentDeadlineMinutes ?? 60} دقيقة.${res.missingDocWarning ? ` ${res.missingDocWarning}` : ''}`
            : res.missingDocWarning
            ? `تم قبول الطلب محلياً وتحديث المقاعد. ${res.missingDocWarning}`
            : 'تم قبول الطلب وتحديث المقاعد بنجاح.',
        booking: res.updatedBooking,
        missingDocWarning: res.missingDocWarning,
      };
    } else {
      localResult = await new Promise<AcceptBookingResult>((resolve) => {
        const tx = db.transaction(
          [
            STORE_TRIPS,
            STORE_BOOKINGS,
            STORE_MANIFESTS,
            STORE_AUDIT_LOGS,
            STORE_OUTBOX,
            STORE_LEDGER_ENTRIES,
          ],
          'readwrite',
        );
        const bookingsStore = tx.objectStore(STORE_BOOKINGS);
        const tripsStore = tx.objectStore(STORE_TRIPS);
        const manifestsStore = tx.objectStore(STORE_MANIFESTS);
        const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
        const outboxStore = tx.objectStore(STORE_OUTBOX);
        const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
        let outcome: AcceptBookingResult = {
          ok: false,
          code: 'UNKNOWN_ERROR',
          message: 'تعذّر قبول الطلب.',
        };

        bookingsStore.get(bookingId).onsuccess = (ev) => {
          const booking = (ev.target as IDBRequest<MusafirBooking | undefined>).result;
          if (!booking) {
            outcome = { ok: false, code: 'INVALID_STATUS', message: 'الطلب غير موجود محلياً.' };
            return;
          }
          tripsStore.get(booking.tripId).onsuccess = (tev) => {
            const trip = (tev.target as IDBRequest<MusafirTrip | undefined>).result;
            if (!trip) {
              outcome = {
                ok: false,
                code: 'INVALID_STATUS',
                message: 'الرحلة المرتبطة بهذا الطلب غير موجودة محلياً — حدّث الرحلات من السحابة.',
              };
              return;
            }
            bookingsStore.index('tripId').getAll(trip.id).onsuccess = (bev) => {
              const tripBookings = (bev.target as IDBRequest<MusafirBooking[]>).result ?? [];
              ledgerStore.index('bookingId').getAll(booking.id).onsuccess = (lev) => {
                const existingLedger = (lev.target as IDBRequest<MusafirLedgerEntry[]>).result ?? [];
                const res = applyAccept(booking, trip, tripBookings, existingLedger);
                if ('error' in res) {
                  outcome = {
                    ok: false,
                    code: res.errorCode,
                    message: res.error ?? 'تعذّر قبول الطلب.',
                  };
                  return;
                }
                if ('alreadyConfirmed' in res) {
                  outcome = {
                    ok: true,
                    alreadyConfirmed: true,
                    code: 'ALREADY_CONFIRMED',
                    booking: res.booking,
                    missingDocWarning: res.missingDocWarning,
                    message: res.message ?? 'هذا الطلب مؤكد بالفعل ولا يحتاج إعادة قبول.',
                  };
                  return;
                }
                tripsStore.put(res.updatedTrip);
                bookingsStore.put(res.updatedBooking);
                manifestsStore.put(res.manifest);
                auditStore.put(res.auditEntry);
                outboxStore.put(res.outboxItem);
                for (const le of res.newLedgerEntries) {
                  ledgerStore.put(le);
                }
                for (const lo of res.ledgerOutboxItems) {
                  outboxStore.put(lo);
                }
                outcome = {
                  ok: true,
                  awaitingPayment: res.updatedBooking.status === 'awaiting_payment',
                  message:
                    res.updatedBooking.status === 'awaiting_payment'
                      ? `تم الحجز مبدئياً (${res.updatedBooking.referenceCode}) — بانتظار التحويل المالي من الراكب خلال ${res.updatedBooking.paymentDeadlineMinutes ?? 60} دقيقة.${res.missingDocWarning ? ` ${res.missingDocWarning}` : ''}`
                      : res.missingDocWarning
                      ? `تم قبول الطلب محلياً وتحديث المقاعد ذرياً. ${res.missingDocWarning}`
                      : 'تم قبول الطلب وتحديث المقاعد ذرياً.',
                  booking: res.updatedBooking,
                  missingDocWarning: res.missingDocWarning,
                };
              };
            };
          };
        };

        tx.oncomplete = () => resolve(outcome);
        tx.onerror = () =>
          resolve({
            ok: false,
            code: 'UNKNOWN_ERROR',
            message: `UNKNOWN_ERROR: خطأ أثناء حفظ قبول الطلب محلياً (${tx.error?.message || 'IndexedDB'}).`,
          });
      });
    }

    if (localResult.ok && !localResult.alreadyConfirmed && localResult.booking) {
      void emitMusafirLifecycleNotification(
        buildMusafirLifecycleNotificationMeta({
          event: 'booking_accepted',
          booking: localResult.booking,
          senderUid: actor.uid,
          senderName: actor.label,
        }),
      );
    }

    // Attempt immediate cloud sync right after local commit so office UI reflects real cloud status
    if (localResult.ok && !localResult.alreadyConfirmed && !options?.skipAutoSync && isBrowser()) {
      try {
        if (localResult.booking?.status === 'awaiting_payment') {
          const cloudRes = await syncBookingPaymentLifecycleToCloud(localResult.booking);
          if (cloudRes.ok) {
            return {
              ...localResult,
              cloudSynced: true,
              booking: { ...localResult.booking, syncState: 'synced' },
            };
          }
          return {
            ...localResult,
            code: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : localResult.code,
            cloudSynced: false,
            cloudError: cloudRes.message,
          };
        }
        const { syncSingleBookingOutbox } = await import('./musafirSync');
        const syncRes = await syncSingleBookingOutbox(bookingId);
        if (syncRes.status === 'synced') {
          return {
            ...localResult,
            cloudSynced: true,
            booking: localResult.booking ? { ...localResult.booking, syncState: 'synced' } : undefined,
            message: localResult.missingDocWarning
              ? `تم قبول الطلب وتأكيده محلياً وسحابياً. ${localResult.missingDocWarning}`
              : 'تم قبول الطلب وتأكيده محلياً وسحابياً بنجاح.',
          };
        }
        const diagCode =
          syncRes.code === 'PERMISSION_DENIED'
            ? 'PERMISSION_DENIED'
            : syncRes.code === 'OWNER_UID_MISMATCH'
              ? 'OWNER_UID_MISMATCH'
              : undefined;
        return {
          ...localResult,
          code: diagCode ?? localResult.code,
          cloudSynced: false,
          cloudError: syncRes.message,
          message: `${localResult.message} (حالة السحابة: ${syncRes.message})`,
        };
      } catch (syncErr) {
        const errMsg = syncErr instanceof Error ? syncErr.message : String(syncErr);
        return {
          ...localResult,
          cloudSynced: false,
          cloudError: errMsg,
          message: `${localResult.message} (تعذّرت المزامنة الفورية: ${errMsg})`,
        };
      }
    }

    return localResult;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: 'UNKNOWN_ERROR',
      message: `UNKNOWN_ERROR: تعذّر تنفيذ قبول الطلب (${rawMsg}).`,
    };
  }
}

export async function rejectMusafirBooking(
  bookingId: string,
  reason: string,
  actor: MusafirActor,
  options?: { refundAmount?: number },
): Promise<{ ok: boolean; message: string; booking?: MusafirBooking }> {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, message: 'يرجى كتابة سبب الرفض.' };
  }
  const db = await openMusafirDb();

  const applyReject = (
    booking: MusafirBooking,
    trip: MusafirTrip,
    tripBookings: MusafirBooking[],
    existingBookingLedger: MusafirLedgerEntry[],
  ) => {
    if (!canManageProviderBooking(booking, actor, trip)) {
      return { error: 'غير مصرّح لك برفض طلبات مزوّد آخر.' };
    }
    if (
      booking.status === 'cancelled' ||
      booking.status === 'rejected' ||
      booking.status === 'cancelled_payment_timeout'
    ) {
      return { error: 'الطلب ملغي أو مرفوض بالفعل.' };
    }

    const nowIso = new Date().toISOString();
    const updatedTrip = clone(trip);
    const activeParcels = tripBookings.filter(
      (b) =>
        b.id !== booking.id &&
        b.kind === 'parcel' &&
        b.status !== 'cancelled' &&
        b.status !== 'rejected' &&
        b.status !== 'cancelled_payment_timeout',
    ).length;

    if (booking.kind === 'parcel') {
      updatedTrip.parcelCount = activeParcels;
    } else if (booking.kind === 'full_vehicle') {
      if (updatedTrip.fullCharterBookingId === booking.id) {
        updatedTrip.fullCharterBookingId = undefined;
      }
      updatedTrip.seats = updatedTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id || s.status === 'charter_locked'
          ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
          : s,
      );
      updatedTrip.parcelCount = activeParcels;
    } else {
      updatedTrip.seats = updatedTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id
          ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
          : s,
      );
    }

    updatedTrip.version = (trip.version ?? 1) + 1;
    updatedTrip.updatedAt = nowIso;

    const updatedBooking: MusafirBooking = {
      ...booking,
      status: 'rejected',
      rejectionReason: cleanReason,
      syncState: 'pending_sync',
      providerOwnerUid: trip.provider.ownerUid,
    };

    const nextBookings = tripBookings.map((b) => (b.id === booking.id ? updatedBooking : b));
    const manifest = buildManifestFromTripAndBookings(updatedTrip, nextBookings);

    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: trip.id,
      bookingId: booking.id,
      action: 'booking_rejected',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض الطلب (${booking.referenceCode}) وتحرير السعة — السبب: ${cleanReason}`,
      metadata: {
        seatNumbers: booking.seatNumbers,
        seatsTotal: trip.totalSeats,
        preservedParcelsCount: activeParcels,
      },
      createdAt: nowIso,
    };

    const outboxItem: MusafirOutboxItem = {
      opId: generateId('op'),
      idempotencyKey: `${booking.id}:reject`,
      type: 'cancel_booking',
      tripId: trip.id,
      bookingId: booking.id,
      expectedTripVersion: trip.version,
      channel: booking.channel,
      seatNumbers: booking.seatNumbers,
      bookingKind: booking.kind,
      payload: { referenceCode: booking.referenceCode, reason: cleanReason },
      status: 'pending',
      attempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ownerUid = (booking.providerOwnerUid || trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
    const reversalEntries = buildBookingReversalLedgerEntries({
      booking,
      ownerUid,
      reasonLabel: cleanReason,
      mode: 'reject',
      refundAmount: options?.refundAmount,
      existingEntries: existingBookingLedger,
      actor: { uid: actor.uid, label: actor.label },
      createdAtIso: nowIso,
    });
    const ledgerOutboxItems = reversalEntries.map(buildLedgerOutboxItem);

    return {
      updatedTrip,
      updatedBooking,
      manifest,
      auditEntry,
      outboxItem,
      reversalEntries,
      ledgerOutboxItems,
    };
  };

  if (!db) {
    ensureMemorySeeded();
    const booking = memoryFallback.bookings.get(bookingId);
    if (!booking) return { ok: false, message: 'الطلب غير موجود.' };
    const trip = memoryFallback.trips.get(booking.tripId);
    if (!trip) return { ok: false, message: 'الرحلة غير موجودة.' };
    const tripBookings = Array.from(memoryFallback.bookings.values()).filter((b) => b.tripId === trip.id);
    const existingLedger = Array.from(memoryFallback.ledgerEntries.values()).filter(
      (e) => e.bookingId === booking.id,
    );
    const res = applyReject(booking, trip, tripBookings, existingLedger);
    if ('error' in res) return { ok: false, message: res.error ?? 'تعذّر الرفض.' };
    memoryFallback.trips.set(res.updatedTrip.id, clone(res.updatedTrip));
    memoryFallback.bookings.set(res.updatedBooking.id, clone(res.updatedBooking));
    memoryFallback.manifests.set(res.manifest.tripId, clone(res.manifest));
    memoryFallback.auditLogs.set(res.auditEntry.id, clone(res.auditEntry));
    memoryFallback.outbox.set(res.outboxItem.opId, clone(res.outboxItem));
    for (const rev of res.reversalEntries) {
      const exists = Array.from(memoryFallback.ledgerEntries.values()).some(
        (x) => x.idempotencyKey === rev.idempotencyKey,
      );
      if (!exists) memoryFallback.ledgerEntries.set(rev.id, clone(rev));
    }
    for (const lo of res.ledgerOutboxItems) {
      memoryFallback.outbox.set(lo.opId, clone(lo));
    }
    void emitMusafirLifecycleNotification(
      buildMusafirLifecycleNotificationMeta({
        event: 'booking_rejected',
        booking: res.updatedBooking,
        senderUid: actor.uid,
        senderName: actor.label,
        reason: cleanReason,
      }),
    );
    return { ok: true, message: 'تم رفض الطلب وتحرير السعة وإثبات القيد العكسي عند الحاجة.', booking: res.updatedBooking };
  }

  return new Promise((resolve) => {
    const tx = db.transaction(
      [
        STORE_TRIPS,
        STORE_BOOKINGS,
        STORE_MANIFESTS,
        STORE_AUDIT_LOGS,
        STORE_OUTBOX,
        STORE_LEDGER_ENTRIES,
      ],
      'readwrite',
    );
    const bookingsStore = tx.objectStore(STORE_BOOKINGS);
    const tripsStore = tx.objectStore(STORE_TRIPS);
    const manifestsStore = tx.objectStore(STORE_MANIFESTS);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    const outboxStore = tx.objectStore(STORE_OUTBOX);
    const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
    let outcome: { ok: boolean; message: string; booking?: MusafirBooking } = {
      ok: false,
      message: 'تعذّر رفض الطلب.',
    };

    bookingsStore.get(bookingId).onsuccess = (ev) => {
      const booking = (ev.target as IDBRequest<MusafirBooking | undefined>).result;
      if (!booking) {
        outcome = { ok: false, message: 'الطلب غير موجود.' };
        return;
      }
      tripsStore.get(booking.tripId).onsuccess = (tev) => {
        const trip = (tev.target as IDBRequest<MusafirTrip | undefined>).result;
        if (!trip) {
          outcome = { ok: false, message: 'الرحلة غير موجودة.' };
          return;
        }
        bookingsStore.index('tripId').getAll(trip.id).onsuccess = (bev) => {
          const tripBookings = (bev.target as IDBRequest<MusafirBooking[]>).result ?? [];
          ledgerStore.index('bookingId').getAll(booking.id).onsuccess = (lev) => {
            const existingLedger = (lev.target as IDBRequest<MusafirLedgerEntry[]>).result ?? [];
            const res = applyReject(booking, trip, tripBookings, existingLedger);
            if ('error' in res) {
              outcome = { ok: false, message: res.error ?? 'تعذّر الرفض.' };
              return;
            }
            tripsStore.put(res.updatedTrip);
            bookingsStore.put(res.updatedBooking);
            manifestsStore.put(res.manifest);
            auditStore.put(res.auditEntry);
            outboxStore.put(res.outboxItem);
            for (const rev of res.reversalEntries) {
              ledgerStore.put(rev);
            }
            for (const lo of res.ledgerOutboxItems) {
              outboxStore.put(lo);
            }
            outcome = { ok: true, message: 'تم رفض الطلب وتحرير المقاعد وتسجيل السبب.', booking: res.updatedBooking };
          };
        };
      };
    };

    tx.oncomplete = () => {
      if (outcome.ok && outcome.booking) {
        void emitMusafirLifecycleNotification(
          buildMusafirLifecycleNotificationMeta({
            event: 'booking_rejected',
            booking: outcome.booking,
            senderUid: actor.uid,
            senderName: actor.label,
            reason: cleanReason,
          }),
        );
      }
      resolve(outcome);
    };
    tx.onerror = () => resolve({ ok: false, message: 'حدث خطأ أثناء رفض الطلب.' });
  });
}

export async function transferMusafirBookingToTrip(
  bookingId: string,
  targetTripId: string,
  actor: MusafirActor,
): Promise<{ ok: boolean; message: string }> {
  const bookings = await getMusafirBookings();
  const trips = await getMusafirTrips();
  const booking = bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, message: 'الطلب غير موجود.' };
  const sourceTrip = trips.find((t) => t.id === booking.tripId);
  const targetTrip = trips.find((t) => t.id === targetTripId);
  if (!sourceTrip || !targetTrip) return { ok: false, message: 'إحدى الرحلات غير موجودة.' };
  if (sourceTrip.id === targetTrip.id) return { ok: false, message: 'الرحلة المختارة هي نفس الرحلة الحالية.' };
  if (!canManageProviderBooking(booking, actor, sourceTrip)) {
    return { ok: false, message: 'غير مصرّح لك بتحويل طلبات مزوّد آخر.' };
  }
  if (!actor.isAdmin && targetTrip.provider.ownerUid !== actor.uid) {
    return { ok: false, message: 'لا يمكن التحويل إلا إلى رحلة تابعة لنفس المزوّد.' };
  }

  const neededSeats = booking.kind === 'seat' ? Math.max(1, booking.seatNumbers.length) : 0;
  const targetAvailable = targetTrip.seats.filter((s) => s.status === 'available');
  if (booking.kind === 'seat' && targetAvailable.length < neededSeats) {
    return { ok: false, message: `لا توجد مقاعد كافية في الرحلة البديلة (المتاح: ${targetAvailable.length}).` };
  }
  if (booking.kind === 'parcel' && !targetTrip.supportsParcels) {
    return { ok: false, message: 'الرحلة البديلة لا تدعم شحن الطرود.' };
  }
  if (booking.kind === 'full_vehicle') {
    return { ok: false, message: 'تحويل الاستئجار الكامل يتطلب إلغاء الحجز ثم إنشاء حجز جديد.' };
  }

  const nowIso = new Date().toISOString();
  const nextSourceTrip = clone(sourceTrip);
  const nextTargetTrip = clone(targetTrip);
  let assignedTargetSeats: string[] = [];

  if (booking.kind === 'parcel') {
    nextSourceTrip.parcelCount = Math.max(0, nextSourceTrip.parcelCount - 1);
    nextTargetTrip.parcelCount = (nextTargetTrip.parcelCount ?? 0) + 1;
  } else {
    nextSourceTrip.seats = nextSourceTrip.seats.map((s) =>
      s.reservedByBookingId === booking.id
        ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
        : s,
    );
    assignedTargetSeats = targetAvailable.slice(0, neededSeats).map((s) => s.seatNumber);
    nextTargetTrip.seats = nextTargetTrip.seats.map((s) =>
      assignedTargetSeats.includes(s.seatNumber)
        ? { ...s, status: 'booked', reservedByBookingId: booking.id, channel: booking.channel }
        : s,
    );
  }

  nextSourceTrip.version += 1;
  nextSourceTrip.updatedAt = nowIso;
  nextTargetTrip.version += 1;
  nextTargetTrip.updatedAt = nowIso;

  const updatedBooking: MusafirBooking = {
    ...booking,
    tripId: nextTargetTrip.id,
    seatNumbers: assignedTargetSeats,
    routeSummary: `${getCityNameAr(nextTargetTrip.originCityId)} ← ${getCityNameAr(nextTargetTrip.destinationCityId)}`,
    departureDate: nextTargetTrip.departureDate,
    departureTime: nextTargetTrip.departureTime,
    vehicleLabel: nextTargetTrip.vehicleModelLabel,
    status: 'confirmed',
    transferredToTripId: nextTargetTrip.id,
    syncState: 'pending_sync',
    providerOwnerUid: nextTargetTrip.provider.ownerUid,
  };

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: nextTargetTrip.id,
    bookingId: booking.id,
    action: 'booking_transferred',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تحويل الحجز ${booking.referenceCode} من ${sourceTrip.departureDate} (${sourceTrip.departureTime}) إلى ${nextTargetTrip.departureDate} (${nextTargetTrip.departureTime})${assignedTargetSeats.length ? ` — مقاعد جديدة: ${assignedTargetSeats.join(', ')}` : ''}.`,
    metadata: { seatNumbers: assignedTargetSeats, seatsTotal: nextTargetTrip.totalSeats },
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.set(nextSourceTrip.id, clone(nextSourceTrip));
    memoryFallback.trips.set(nextTargetTrip.id, clone(nextTargetTrip));
    memoryFallback.bookings.set(updatedBooking.id, clone(updatedBooking));
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    return { ok: true, message: 'تم تحويل الطلب إلى الرحلة البديلة بنجاح.' };
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_TRIPS, STORE_BOOKINGS, STORE_AUDIT_LOGS], 'readwrite');
    tx.objectStore(STORE_TRIPS).put(nextSourceTrip);
    tx.objectStore(STORE_TRIPS).put(nextTargetTrip);
    tx.objectStore(STORE_BOOKINGS).put(updatedBooking);
    tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Transfer failed'));
  });
  return { ok: true, message: 'تم تحويل الطلب وتحديث المقاعد على الرحلتين ذرياً.' };
}

export async function markMusafirBookingDeparted(
  bookingId: string,
  actor: MusafirActor,
): Promise<{ ok: boolean; message: string }> {
  const bookings = await getMusafirBookings();
  const trips = await getMusafirTrips();
  const booking = bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, message: 'الطلب غير موجود.' };
  const trip = trips.find((t) => t.id === booking.tripId);
  if (!canManageProviderBooking(booking, actor, trip)) {
    return { ok: false, message: 'غير مصرّح لك بتحديث رحلات مزوّد آخر.' };
  }

  const nowIso = new Date().toISOString();
  const updatedBooking: MusafirBooking = {
    ...booking,
    status: 'departed',
    departedAt: nowIso,
    syncState: 'pending_sync',
  };
  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: booking.tripId,
    bookingId: booking.id,
    action: 'trip_departed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تأكيد انطلاق المركبة الخاصة للطلب (${booking.referenceCode}).`,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.bookings.set(updatedBooking.id, clone(updatedBooking));
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
    return { ok: true, message: 'تم تأكيد الانطلاق.' };
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BOOKINGS, STORE_AUDIT_LOGS], 'readwrite');
    tx.objectStore(STORE_BOOKINGS).put(updatedBooking);
    tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Depart update failed'));
  });
  return { ok: true, message: 'تم تأكيد الانطلاق وتسجيل الحركة في التدقيق.' };
}

// =========================================================================
// Travel Documents (ID Card / Passport) — Metadata-Only & Temporary Blob Outbox
// =========================================================================

function sanitizeSingleDocumentMeta(
  meta: MusafirTravelDocumentMeta,
): MusafirTravelDocumentMeta | null {
  if (!meta || (meta.type !== 'id_card' && meta.type !== 'passport')) return null;
  if (!isValidMusafirDocumentKey(meta.fileKey)) return null;
  const cleanMime = meta.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
  return {
    type: meta.type,
    fileKey: meta.fileKey.trim(),
    mimeType: cleanMime,
    status: meta.status,
    uploadedAt: meta.uploadedAt,
    sizeBytes: meta.sizeBytes,
    width: meta.width,
    height: meta.height,
    storageProvider: meta.storageProvider,
    providerOwnerUid: meta.providerOwnerUid,
    uploaderUid: meta.uploaderUid,
    lastError: meta.lastError,
  };
}

function sanitizeBookingDocumentsMap(
  raw?: Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>,
): Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>> | undefined {
  if (!raw) return undefined;
  const out: Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>> = {};
  for (const key of ['id_card', 'passport'] as const) {
    const item = raw[key];
    if (!item) continue;
    const cleaned = sanitizeSingleDocumentMeta(item);
    if (cleaned) out[key] = cleaned;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function saveTempDocumentBlob(record: TempTravelDocumentRecord): Promise<void> {
  if (!isValidMusafirDocumentKey(record.fileKey)) {
    throw new Error('مرجع ملف الوثيقة المؤقت غير صالح.');
  }
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.tempDocBlobs.set(record.fileKey, { ...record });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_TEMP_DOC_BLOBS, 'readwrite');
    tx.objectStore(STORE_TEMP_DOC_BLOBS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to store temporary document blob'));
  });
}

export async function getTempDocumentBlob(
  fileKey: string,
): Promise<TempTravelDocumentRecord | null> {
  if (!isValidMusafirDocumentKey(fileKey)) return null;
  const db = await openMusafirDb();
  if (!db) {
    return memoryFallback.tempDocBlobs.get(fileKey) ?? null;
  }
  const tx = db.transaction(STORE_TEMP_DOC_BLOBS, 'readonly');
  const found = (await idbReqToPromise(
    tx.objectStore(STORE_TEMP_DOC_BLOBS).get(fileKey),
  )) as TempTravelDocumentRecord | undefined;
  return found ?? null;
}

export async function deleteTempDocumentBlob(fileKey: string): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.tempDocBlobs.delete(fileKey);
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_TEMP_DOC_BLOBS, 'readwrite');
    tx.objectStore(STORE_TEMP_DOC_BLOBS).delete(fileKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function updateBookingDocumentMeta(
  bookingId: string,
  meta: MusafirTravelDocumentMeta,
): Promise<void> {
  const cleaned = sanitizeSingleDocumentMeta(meta);
  if (!cleaned) return;
  const db = await openMusafirDb();
  if (!db) {
    const bk = memoryFallback.bookings.get(bookingId);
    if (bk) {
      memoryFallback.bookings.set(bookingId, {
        ...bk,
        documents: { ...(bk.documents ?? {}), [cleaned.type]: cleaned },
      });
    }
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_BOOKINGS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKINGS);
    const req = store.get(bookingId);
    req.onsuccess = () => {
      const bk = req.result as MusafirBooking | undefined;
      if (bk) {
        store.put({
          ...bk,
          documents: { ...(bk.documents ?? {}), [cleaned.type]: cleaned },
        });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Queues a compressed binary Blob strictly inside temp_doc_blobs + Outbox metadata
 * (never writes base64 into musafirBookings or outbox.payload).
 */
export async function enqueueDocumentUpload(params: {
  bookingId: string;
  tripId: string;
  type: TravelDocumentType;
  fileKey: string;
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width?: number;
  height?: number;
  providerOwnerUid: string;
  uploaderUid: string;
  uploaderLabel: string;
  reason?: string;
}): Promise<MusafirTravelDocumentMeta> {
  const nowIso = new Date().toISOString();
  const meta: MusafirTravelDocumentMeta = {
    type: params.type,
    fileKey: params.fileKey,
    mimeType: params.mimeType,
    status: 'pending_upload',
    sizeBytes: params.blob.size,
    width: params.width,
    height: params.height,
    storageProvider: 'local_outbox',
    providerOwnerUid: params.providerOwnerUid,
    uploaderUid: params.uploaderUid,
    lastError: params.reason,
  };

  await saveTempDocumentBlob({
    fileKey: params.fileKey,
    blob: params.blob,
    mimeType: params.mimeType,
    bookingId: params.bookingId,
    tripId: params.tripId,
    type: params.type,
    providerOwnerUid: params.providerOwnerUid,
    uploaderUid: params.uploaderUid,
    sizeBytes: params.blob.size,
    width: params.width,
    height: params.height,
    createdAt: nowIso,
  });

  await updateBookingDocumentMeta(params.bookingId, meta);

  const opId = generateId('op_doc');
  const outboxItem: MusafirOutboxItem = {
    opId,
    idempotencyKey: `${params.bookingId}:doc:${params.type}:${params.fileKey}`,
    type: 'upload_document',
    tripId: params.tripId,
    bookingId: params.bookingId,
    expectedTripVersion: 1,
    channel: 'app',
    seatNumbers: [],
    payload: {
      type: params.type,
      fileKey: params.fileKey,
      mimeType: params.mimeType,
      sizeBytes: params.blob.size,
      width: params.width,
      height: params.height,
      providerOwnerUid: params.providerOwnerUid,
      uploaderUid: params.uploaderUid,
    },
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastError: params.reason,
  };
  await saveMusafirOutboxItem(outboxItem);

  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: params.tripId,
    bookingId: params.bookingId,
    action: 'document_upload_queued',
    actorId: params.uploaderUid,
    actorLabel: params.uploaderLabel,
    summary: `حفظ ${params.type === 'passport' ? 'صورة الجواز' : 'صورة البطاقة الشخصية'} مؤقتاً في طابور Outbox للرفع عند توفر الاتصال (${params.fileKey}).`,
    createdAt: nowIso,
  });

  return meta;
}

/**
 * Records a successful private-bucket upload, updates booking metadata ONLY,
 * deletes the temporary local binary copy, and writes a document_uploaded audit entry.
 */
export async function commitUploadedDocument(params: {
  bookingId: string;
  tripId: string;
  type: TravelDocumentType;
  previousFileKey: string;
  uploadedKey: string;
  mimeType: 'image/webp' | 'image/jpeg';
  sizeBytes: number;
  width?: number;
  height?: number;
  storageProvider: 'b2' | 'r2';
  providerOwnerUid: string;
  uploaderUid: string;
  uploaderLabel: string;
}): Promise<MusafirTravelDocumentMeta> {
  const nowIso = new Date().toISOString();
  const meta: MusafirTravelDocumentMeta = {
    type: params.type,
    fileKey: params.uploadedKey,
    mimeType: params.mimeType,
    status: 'uploaded',
    uploadedAt: nowIso,
    sizeBytes: params.sizeBytes,
    width: params.width,
    height: params.height,
    storageProvider: params.storageProvider,
    providerOwnerUid: params.providerOwnerUid,
    uploaderUid: params.uploaderUid,
  };

  await updateBookingDocumentMeta(params.bookingId, meta);
  // Immediately delete temporary local binary blob after successful upload
  await deleteTempDocumentBlob(params.previousFileKey);
  if (params.uploadedKey !== params.previousFileKey) {
    await deleteTempDocumentBlob(params.uploadedKey);
  }

  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: params.tripId,
    bookingId: params.bookingId,
    action: 'document_uploaded',
    actorId: params.uploaderUid,
    actorLabel: params.uploaderLabel,
    summary: `رفع ${params.type === 'passport' ? 'صورة الجواز' : 'صورة البطاقة الشخصية'} بأمان إلى التخزين الخاص (${params.storageProvider.toUpperCase()}) وحذف النسخة المؤقتة.`,
    createdAt: nowIso,
  });

  return meta;
}

/**
 * Strict authorization gate & audit log for viewing/downloading a passenger travel document.
 * Allows ONLY the trip's owner provider (ownerUid) or an Admin.
 */
export async function authorizeAndLogDocumentView(
  bookingId: string,
  type: TravelDocumentType,
  actor: MusafirActor,
): Promise<
  | { ok: true; doc: MusafirTravelDocumentMeta; booking: MusafirBooking }
  | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN'; message: string }
> {
  const nowIso = new Date().toISOString();
  const allBookings = await getMusafirBookings();
  const booking = allBookings.find((b) => b.id === bookingId);
  const doc = booking?.documents?.[type];

  if (!booking || !doc) {
    return { ok: false, code: 'NOT_FOUND', message: 'الوثيقة المطلوبة غير مرفقة بهذا الحجز.' };
  }

  if (!canActorViewTravelDocument(doc, actor)) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: booking.tripId,
      bookingId: booking.id,
      action: 'document_view_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض محاولة معاينة ${type === 'passport' ? 'صورة الجواز' : 'صورة البطاقة'} للحجز (${booking.referenceCode}) — المعاينة محصورة على المزوّد المالك والأدمن.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'غير مصرّح لك بمعاينة هذه الوثيقة — الصلاحية محصورة بالمزوّد صاحب الرحلة والأدمن فقط.',
    };
  }

  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: booking.tripId,
    bookingId: booking.id,
    action: 'document_viewed',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `معاينة آمنة لـ${type === 'passport' ? 'صورة الجواز' : 'صورة البطاقة الشخصية'} للحجز (${booking.referenceCode}).`,
    createdAt: nowIso,
  });

  return { ok: true, doc, booking };
}

// =========================================================================
// Phase 4: Provider & Customer Accounting Ledger (IndexedDB v5 + Outbox)
// =========================================================================

export async function getMusafirLedgerEntries(
  providerId?: string,
): Promise<MusafirLedgerEntry[]> {
  const db = await openMusafirDb();
  if (!db) {
    const items = Array.from(memoryFallback.ledgerEntries.values());
    const filtered = providerId ? items.filter((e) => e.providerId === providerId) : items;
    return filtered.map(clone).sort((a, b) => {
      const cmp = a.entryDate.localeCompare(b.entryDate);
      return cmp !== 0 ? cmp : a.createdAt.localeCompare(b.createdAt);
    });
  }

  const tx = db.transaction(STORE_LEDGER_ENTRIES, 'readonly');
  const store = tx.objectStore(STORE_LEDGER_ENTRIES);
  const raw = providerId
    ? ((await idbReqToPromise(store.index('providerId').getAll(providerId))) as MusafirLedgerEntry[])
    : ((await idbReqToPromise(store.getAll())) as MusafirLedgerEntry[]);
  return raw.sort((a, b) => {
    const cmp = a.entryDate.localeCompare(b.entryDate);
    return cmp !== 0 ? cmp : a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Idempotently reconciles any historical confirmed/cancelled bookings that predate v5
 * into deterministic double-entry ledger rows without ever creating duplicates.
 */
export async function reconcileHistoricalBookingsToLedger(): Promise<number> {
  const [trips, bookings, existingEntries] = await Promise.all([
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
    getMusafirBookings(),
    getMusafirLedgerEntries(),
  ]);

  const tripById = new Map(trips.map((t) => [t.id, t]));
  const seenKeys = new Set(existingEntries.map((e) => e.idempotencyKey));
  const toInsert: MusafirLedgerEntry[] = [];

  for (const bk of bookings) {
    const trip = tripById.get(bk.tripId);
    const ownerUid = (bk.providerOwnerUid || trip?.providerOwnerUid || trip?.provider?.ownerUid || '').trim();
    const tripStub = trip ?? {
      providerOwnerUid: ownerUid,
      provider: { ownerUid } as MusafirProvider,
    };

    if (
      bk.status === 'confirmed' ||
      bk.status === 'departed' ||
      bk.status === 'cancelled' ||
      bk.status === 'rejected' ||
      bk.status === 'no_show'
    ) {
      // Ensure base charge + initial payment exist if confirmed or later cancelled after confirmation
      if (bk.status !== 'rejected' || seenKeys.has(`bk:${bk.id}:charge`)) {
        const confCandidates = buildBookingConfirmationLedgerEntries(
          { ...bk, status: 'confirmed' },
          tripStub,
          { uid: bk.bookedByUserId, label: bk.bookedByLabel },
          bk.createdAt,
        );
        for (const le of confCandidates) {
          if (!seenKeys.has(le.idempotencyKey)) {
            seenKeys.add(le.idempotencyKey);
            toInsert.push(le);
          }
        }
      }
    }

    if (bk.status === 'cancelled' || bk.status === 'rejected' || bk.status === 'no_show') {
      const bookingLedger = [...existingEntries, ...toInsert].filter((e) => e.bookingId === bk.id);
      const revCandidates = buildBookingReversalLedgerEntries({
        booking: bk,
        ownerUid,
        reasonLabel: bk.rejectionReason || (bk.status === 'no_show' ? 'عدم حضور' : 'إلغاء'),
        mode: bk.status === 'rejected' ? 'reject' : bk.status === 'no_show' ? 'no_show' : 'cancel',
        refundAmount: bk.status === 'no_show' ? bk.noShowRefundAmount : undefined,
        existingEntries: bookingLedger,
        actor: { uid: bk.bookedByUserId, label: bk.bookedByLabel },
        createdAtIso: bk.noShowAt || bk.createdAt,
      });
      for (const rev of revCandidates) {
        if (!seenKeys.has(rev.idempotencyKey)) {
          seenKeys.add(rev.idempotencyKey);
          toInsert.push(rev);
        }
      }
    }
  }

  if (toInsert.length === 0) return 0;

  const db = await openMusafirDb();
  if (!db) {
    for (const le of toInsert) {
      memoryFallback.ledgerEntries.set(le.id, clone(le));
    }
    return toInsert.length;
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_LEDGER_ENTRIES, 'readwrite');
    const store = tx.objectStore(STORE_LEDGER_ENTRIES);
    for (const le of toInsert) {
      store.put(le);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Reconcile ledger entries failed'));
  });

  return toInsert.length;
}

export async function markLedgerEntrySyncState(
  entryId: string,
  syncState: MusafirLedgerEntry['syncState'],
  lastSyncError?: string,
): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    const existing = memoryFallback.ledgerEntries.get(entryId);
    if (existing) {
      memoryFallback.ledgerEntries.set(entryId, {
        ...existing,
        syncState,
        lastSyncError,
      });
    }
    return;
  }

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_LEDGER_ENTRIES, 'readwrite');
    const store = tx.objectStore(STORE_LEDGER_ENTRIES);
    const req = store.get(entryId);
    req.onsuccess = () => {
      const existing = req.result as MusafirLedgerEntry | undefined;
      if (existing) {
        store.put({ ...existing, syncState, lastSyncError });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function markMusafirBookingNoShow(
  bookingId: string,
  actor: MusafirActor,
  options?: { refundAmount?: number; reason?: string; skipIsolatedAuthCheck?: boolean },
): Promise<{ ok: boolean; message: string; booking?: MusafirBooking; ledgerEntries?: MusafirLedgerEntry[] }> {
  const allBookings = await getMusafirBookings();
  const booking = allBookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, message: 'الحجز غير موجود.' };
  if (booking.status === 'cancelled' || booking.status === 'rejected' || booking.status === 'no_show') {
    return { ok: false, message: 'الحجز ملغي أو مسجّل مسبقاً كعدم حضور.' };
  }

  const allTrips = await getMusafirTrips({ includeMockData: true, allowSeed: false });
  const trip = allTrips.find((t) => t.id === booking.tripId);
  if (!trip) return { ok: false, message: 'الرحلة المرتبطة غير موجودة.' };

  if (!canManageProviderBooking(booking, actor, trip)) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: trip.id,
      bookingId: booking.id,
      action: 'ledger_action_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض تسجيل عدم حضور (${booking.referenceCode}) من حساب غير مخوّل.`,
      createdAt: new Date().toISOString(),
    });
    return { ok: false, message: 'غير مصرّح لك بتحديث حالة طلبات مزوّد آخر.' };
  }

  if (
    isRealFirebaseProviderMode(trip.provider.authLinkMode) &&
    (!trip.provider.isActive || resolveProviderLinkStatus(trip.provider) === 'pending_link')
  ) {
    return {
      ok: false,
      message: 'الحساب موقوف أو بانتظار الربط (pending_link) — لا يمكن تنفيذ هذه التسوية قبل التفعيل.',
    };
  }

  const nowIso = new Date().toISOString();
  const cleanRefund = roundCurrencyAmount(
    Math.max(0, Math.min(booking.financials.subtotalAmount, Number(options?.refundAmount ?? 0) || 0)),
    booking.financials.currency,
  );

  const updatedBooking: MusafirBooking = {
    ...booking,
    status: 'no_show',
    noShowAt: nowIso,
    noShowRefundAmount: cleanRefund,
    syncState: 'pending_sync',
  };

  const updatedTrip = clone(trip);
  if (booking.kind === 'full_vehicle' && updatedTrip.fullCharterBookingId === booking.id) {
    updatedTrip.fullCharterBookingId = undefined;
  }
  if (booking.kind !== 'parcel') {
    updatedTrip.seats = updatedTrip.seats.map((s) =>
      s.reservedByBookingId === booking.id
        ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
        : s,
    );
  }
  updatedTrip.version = (trip.version ?? 1) + 1;
  updatedTrip.updatedAt = nowIso;

  const tripBookings = allBookings.filter((b) => b.tripId === trip.id).map((b) => (b.id === booking.id ? updatedBooking : b));
  const manifest = buildManifestFromTripAndBookings(updatedTrip, tripBookings);

  const existingEntries = await getMusafirLedgerEntries(booking.providerId);
  const ownerUid = (booking.providerOwnerUid || trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
  const reversalEntries = buildBookingReversalLedgerEntries({
    booking,
    ownerUid,
    reasonLabel: options?.reason?.trim() || 'عدم حضور الراكب',
    mode: 'no_show',
    refundAmount: cleanRefund,
    existingEntries,
    actor: { uid: actor.uid, label: actor.label },
    createdAtIso: nowIso,
  });
  const ledgerOutboxItems = reversalEntries.map(buildLedgerOutboxItem);

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: trip.id,
    bookingId: booking.id,
    action: 'booking_no_show',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تسجيل عدم حضور (No-Show) للحجز ${booking.referenceCode}${cleanRefund > 0 ? ` مع استرجاع ${cleanRefund} ${booking.financials.currency}` : ' دون استرجاع نقدي'}.`,
    metadata: {
      currency: booking.financials.currency,
      amount: cleanRefund,
    },
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.set(updatedTrip.id, clone(updatedTrip));
    memoryFallback.bookings.set(updatedBooking.id, clone(updatedBooking));
    memoryFallback.manifests.set(manifest.tripId, clone(manifest));
    memoryFallback.auditLogs.set(auditEntry.id, clone(auditEntry));
    for (const le of reversalEntries) {
      memoryFallback.ledgerEntries.set(le.id, clone(le));
    }
    for (const lo of ledgerOutboxItems) {
      memoryFallback.outbox.set(lo.opId, clone(lo));
    }
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_TRIPS, STORE_BOOKINGS, STORE_MANIFESTS, STORE_AUDIT_LOGS, STORE_OUTBOX, STORE_LEDGER_ENTRIES],
        'readwrite',
      );
      tx.objectStore(STORE_TRIPS).put(updatedTrip);
      tx.objectStore(STORE_BOOKINGS).put(updatedBooking);
      tx.objectStore(STORE_MANIFESTS).put(manifest);
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
      for (const le of reversalEntries) {
        ledgerStore.put(le);
      }
      const outboxStore = tx.objectStore(STORE_OUTBOX);
      for (const lo of ledgerOutboxItems) {
        outboxStore.put(lo);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('No-show update failed'));
    });
  }

  return {
    ok: true,
    message: `تم تسجيل عدم حضور (${booking.referenceCode}) وتحديث دفتر الحسابات والمقاعد.`,
    booking: updatedBooking,
    ledgerEntries: reversalEntries,
  };
}

export interface RecordMusafirLedgerActionInput {
  providerId: string;
  entryType:
    | 'payment_receipt'
    | 'refund'
    | 'manual_debit'
    | 'manual_credit'
    | 'discount_waiver'
    | 'operational_expense'
    | 'platform_settlement';
  customerPhone?: string;
  customerName?: string;
  currency: CurrencyCode;
  amount: number;
  paymentMethod?: PaymentMethod;
  transferRef?: string;
  transferProvider?: string;
  expenseCategory?: ExpenseCategory;
  tripId?: string;
  bookingId?: string;
  bookingRef?: string;
  reversalOfEntryId?: string;
  description: string;
  entryDate?: string;
  dueDate?: string;
  idempotencyKey?: string;
}

export interface RecordMusafirLedgerActionResult {
  ok: boolean;
  code?:
    | 'FORBIDDEN'
    | 'PROVIDER_PENDING_LINK'
    | 'SETTLEMENT_LOCKED'
    | 'VALIDATION_ERROR'
    | 'NOT_FOUND'
    | 'OWNER_UID_MISMATCH';
  message: string;
  entry?: MusafirLedgerEntry;
  cloudSynced?: boolean;
  cloudError?: string;
}

/**
 * Records a payment receipt, manual debit/credit, discount/waiver, operational expense,
 * or admin-only platform commission settlement into the isolated IndexedDB v5 ledger store + Outbox.
 */
export async function recordMusafirLedgerAction(
  input: RecordMusafirLedgerActionInput,
  actor: MusafirActor,
  options?: { skipIsolatedAuthCheck?: boolean; skipCloudSync?: boolean },
): Promise<RecordMusafirLedgerActionResult> {
  const nowIso = new Date().toISOString();
  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const provider = providers.find((p) => p.id === input.providerId);
  if (!provider) {
    return { ok: false, code: 'NOT_FOUND', message: 'المزوّد غير موجود.' };
  }

  const isFirebaseProv = isRealFirebaseProviderMode(provider.authLinkMode);
  const linkStatus = resolveProviderLinkStatus(provider);

  // Strict RBAC: platform_settlement (or any platform commission modification) is ADMIN-ONLY
  if (input.entryType === 'platform_settlement') {
    let verifiedIsAdmin = Boolean(actor.isAdmin);
    if (isBrowser() && verifiedIsAdmin) {
      const check = await requireVerifiedMusafirAdmin(actor);
      verifiedIsAdmin = check.ok;
    }
    if (!verifiedIsAdmin) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: input.tripId,
        bookingId: input.bookingId,
        action: 'commission_edit_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `رفض محاولة تعديل أو تسوية عمولة المنصة للمزوّد «${provider.name}» من حساب غير مسؤول.`,
        metadata: { currency: input.currency, amount: input.amount },
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'حقول عمولة المنصة والتسويات المعتمدة للقراءة فقط للمزوّد — التعديل حصري للمسؤول (Admin).',
      };
    }
  }

  // Pending link / suspended guard for real Firebase providers
  if (isFirebaseProv && (!provider.isActive || linkStatus === 'pending_link')) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: input.tripId,
      action: 'ledger_action_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `منع تنفيذ قيد محاسبي للمزوّد «${provider.name}» لكونه بحالة (${linkStatus} / غير مفعّل).`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'PROVIDER_PENDING_LINK',
      message:
        'حساب المزوّد موقوف أو بانتظار الربط (pending_link) — لا يمكن تنفيذ قيود مالية أو تسويات قبل اكتمال الربط والتفعيل.',
    };
  }

  const providerOwnerUid = provider.ownerUid.trim();
  if (!actor.isAdmin && actor.uid.trim() !== providerOwnerUid) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'ledger_action_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض قيد محاسبي لمزوّد آخر (${provider.name}) — عزل الصلاحيات.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'غير مصرّح لك بإضافة قيود محاسبية لمزوّد آخر.',
    };
  }

  if (isFirebaseProv && !actor.isAdmin && !options?.skipIsolatedAuthCheck) {
    const isoCheck = await checkIsolatedProviderSessionOwnership(providerOwnerUid, {
      isAdmin: false,
    });
    if (!isoCheck.ok) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        action: 'ledger_action_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `فشل التحقق المعزول للقيد المالي: ${isoCheck.message}`,
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: isoCheck.code === 'OWNER_UID_MISMATCH' ? 'OWNER_UID_MISMATCH' : 'FORBIDDEN',
        message: isoCheck.message,
      };
    }
  }

  const amount = roundCurrencyAmount(Number(input.amount), input.currency);
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يرجى إدخال مبلغ صحيح أكبر من صفر.',
    };
  }

  const cleanDesc = input.description.trim();
  if (!cleanDesc) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يرجى إدخال بيان واضح للقيد المحاسبي.',
    };
  }

  const isOfficeLevel =
    input.entryType === 'operational_expense' || input.entryType === 'platform_settlement';
  const normalizedPhone = isOfficeLevel
    ? ''
    : normalizeMusafirPhone(input.customerPhone || '') || (input.customerPhone || '').trim();

  if (!isOfficeLevel && !normalizedPhone) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يرجى إدخال رقم هاتف العميل لربط الحركة بكشف حسابه الموحّد.',
    };
  }

  const isDebitEntry =
    input.entryType === 'manual_debit' ||
    input.entryType === 'refund' ||
    input.entryType === 'operational_expense';

  const debitAmount = isDebitEntry ? amount : 0;
  const creditAmount = !isDebitEntry ? amount : 0;

  const idempotencyKey = input.idempotencyKey?.trim() || generateId('ldg_key');
  const existingEntries = await getMusafirLedgerEntries(provider.id);
  const duplicate = existingEntries.find((e) => e.idempotencyKey === idempotencyKey);
  if (duplicate) {
    return {
      ok: true,
      message: 'القيد مسجّل مسبقاً (حماية ضد التكرار).',
      entry: duplicate,
      cloudSynced: duplicate.syncState === 'synced',
    };
  }

  const effectiveEntryDate = input.entryDate?.trim() || nowIso.slice(0, 10);
  if (provider.lockedUntilDate && effectiveEntryDate <= provider.lockedUntilDate && !actor.isAdmin) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: input.tripId,
      bookingId: input.bookingId,
      action: 'ledger_action_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `منع قيد مالي بتاريخ (${effectiveEntryDate}) ضمن فترة مقفلة/مرحّلة حتى (${provider.lockedUntilDate}) للمزوّد «${provider.name}».`,
      metadata: { currency: input.currency, amount },
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'SETTLEMENT_LOCKED',
      message: `الفترة المحاسبية حتى تاريخ ${provider.lockedUntilDate} مرحّلة ومقفلة — يتطلب أي تعديل عنها قيداً عكسياً أو صلاحية المسؤول.`,
    };
  }

  const refSuffix = input.transferRef?.trim() ? ` — رقم الحوالة: ${input.transferRef.trim()}` : '';
  const providerSuffix = input.transferProvider?.trim() ? ` (${input.transferProvider.trim()})` : '';
  const finalDescription = `${cleanDesc}${providerSuffix}${refSuffix}`;

  const entry: MusafirLedgerEntry = {
    id: generateId('ldg'),
    idempotencyKey,
    providerId: provider.id,
    providerOwnerUid,
    tripId: input.tripId?.trim() || undefined,
    bookingId: input.bookingId?.trim() || undefined,
    bookingRef: input.bookingRef?.trim() || undefined,
    reversalOfEntryId: input.reversalOfEntryId?.trim() || undefined,
    settlementLockStatus: input.entryType === 'platform_settlement' ? 'settled' : 'open',
    customerPhone: normalizedPhone,
    customerName: isOfficeLevel ? provider.name : input.customerName?.trim() || normalizedPhone,
    entryType: input.entryType,
    paymentMethod:
      input.paymentMethod ??
      (input.entryType === 'discount_waiver'
        ? 'discount_waiver'
        : input.entryType === 'payment_receipt'
          ? 'cash'
          : undefined),
    transferRef: input.transferRef?.trim() || undefined,
    transferProvider: input.transferProvider?.trim() || undefined,
    expenseCategory: input.expenseCategory,
    currency: input.currency,
    debitAmount,
    creditAmount,
    description: finalDescription,
    entryDate: effectiveEntryDate,
    dueDate: input.dueDate?.trim() || undefined,
    createdByUid: actor.uid,
    createdByLabel: actor.label,
    syncState: 'pending',
    createdAt: nowIso,
  };

  const outboxItem = buildLedgerOutboxItem(entry);
  const auditAction: MusafirAuditLogEntry['action'] =
    input.entryType === 'payment_receipt'
      ? 'ledger_receipt_recorded'
      : input.entryType === 'operational_expense'
        ? 'ledger_expense_recorded'
        : input.entryType === 'platform_settlement'
          ? 'settlement_updated'
          : 'ledger_entry_created';

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: entry.tripId,
    bookingId: entry.bookingId,
    action: auditAction,
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `${entry.description} (${amount} ${entry.currency}) — ${entry.customerName || provider.name}`,
    metadata: {
      currency: entry.currency,
      amount,
    },
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.ledgerEntries.set(entry.id, clone(entry));
    memoryFallback.outbox.set(outboxItem.opId, clone(outboxItem));
    memoryFallback.auditLogs.set(auditEntry.id, clone(auditEntry));
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_LEDGER_ENTRIES, STORE_OUTBOX, STORE_AUDIT_LOGS], 'readwrite');
      tx.objectStore(STORE_LEDGER_ENTRIES).put(entry);
      tx.objectStore(STORE_OUTBOX).put(outboxItem);
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Ledger write failed'));
    });
  }

  let cloudSynced = false;
  let cloudError: string | undefined;

  if (!options?.skipCloudSync && isFirebaseProv) {
    const cloudRes = await syncMusafirLedgerEntryToCloud(entry, {
      expectedOwnerUid: providerOwnerUid,
    });
    if (cloudRes.ok) {
      cloudSynced = true;
      entry.syncState = 'synced';
      await markLedgerEntrySyncState(entry.id, 'synced', undefined);
      await saveMusafirOutboxItem({
        ...outboxItem,
        status: 'synced',
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
    } else {
      cloudSynced = false;
      cloudError = cloudRes.message;
      entry.syncState = 'failed';
      entry.lastSyncError = cloudRes.message;
      await markLedgerEntrySyncState(entry.id, 'failed', cloudRes.message);
      await saveMusafirOutboxItem({
        ...outboxItem,
        status: 'failed',
        conflictCode:
          cloudRes.code === 'OWNER_UID_MISMATCH'
            ? 'OWNER_UID_MISMATCH'
            : cloudRes.code === 'PERMISSION_DENIED'
              ? 'PERMISSION_DENIED'
              : undefined,
        lastError: cloudRes.message,
        updatedAt: new Date().toISOString(),
      });
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: entry.tripId,
        bookingId: entry.bookingId,
        action: 'ledger_cloud_sync_failed',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `فشل رفع القيد المحاسبي (${entry.id}): ${cloudRes.message}`,
        metadata: { currency: entry.currency, amount },
        createdAt: new Date().toISOString(),
      });
    }
  }

  return {
    ok: true,
    message: cloudSynced
      ? 'تم تسجيل القيد المالي ومزامنته بنجاح.'
      : cloudError
        ? `حُفظ القيد محلياً في الدفتر (بانتظار الرفع: ${cloudError})`
        : 'تم تسجيل القيد المالي محلياً بنجاح.',
    entry,
    cloudSynced,
    cloudError,
  };
}

/**
 * Non-destructive ledger entry reversal: creates an offsetting counter-entry linked via
 * `reversalOfEntryId` while preserving the original entry untouched for financial audit.
 */
export async function reverseMusafirLedgerEntry(
  entryId: string,
  reason: string,
  actor: MusafirActor,
  options?: { skipIsolatedAuthCheck?: boolean; skipCloudSync?: boolean },
): Promise<RecordMusafirLedgerActionResult> {
  const nowIso = new Date().toISOString();
  const cleanReason = reason.trim() || 'عكس قيد محاسبي';
  const [entries, providers] = await Promise.all([
    getMusafirLedgerEntries(),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
  ]);
  const original = entries.find((e) => e.id === entryId);
  if (!original) {
    return { ok: false, code: 'NOT_FOUND', message: 'القيد المطلوب عكسه غير موجود.' };
  }
  const provider = providers.find((p) => p.id === original.providerId);
  if (!provider) {
    return { ok: false, code: 'NOT_FOUND', message: 'المزوّد المرتبط بالقيد غير موجود.' };
  }

  if (original.settlementLockStatus === 'locked' && !actor.isAdmin) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: original.tripId,
      bookingId: original.bookingId,
      action: 'ledger_action_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `منع عكس قيد مقفل/مرحّل (${original.id}) من غير المسؤول.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'SETTLEMENT_LOCKED',
      message: 'هذا القيد مرحّل ضمن فترة مقفلة (locked) — لا يمكن عكسه إلا بصلاحية المسؤول.',
    };
  }

  if (original.entryType === 'platform_settlement' && !actor.isAdmin) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'عكس تسويات عمولة المنصة متاح للمسؤول (Admin) فقط.',
    };
  }

  const existingRev = entries.find((e) => e.reversalOfEntryId === original.id);
  if (existingRev) {
    return {
      ok: true,
      message: 'تم إنشاء القيد العكسي لهذا السجل مسبقاً (حماية ضد التكرار).',
      entry: existingRev,
      cloudSynced: existingRev.syncState === 'synced',
    };
  }

  const isDebitOriginal = original.debitAmount > 0;
  const amount = roundCurrencyAmount(
    isDebitOriginal ? original.debitAmount : original.creditAmount,
    original.currency,
  );
  const counterEntryType: RecordMusafirLedgerActionInput['entryType'] = isDebitOriginal
    ? 'manual_credit'
    : 'manual_debit';

  const res = await recordMusafirLedgerAction(
    {
      providerId: original.providerId,
      entryType: counterEntryType,
      customerPhone: original.customerPhone || provider.phone,
      customerName: original.customerName,
      currency: original.currency,
      amount,
      paymentMethod: original.paymentMethod,
      tripId: original.tripId,
      bookingId: original.bookingId,
      bookingRef: original.bookingRef,
      reversalOfEntryId: original.id,
      description: `قيد عكسي للقيد (${original.id}): ${cleanReason}`,
      entryDate: nowIso.slice(0, 10),
      idempotencyKey: `rev:${original.id}`,
    },
    actor,
    options,
  );

  if (res.ok && res.entry) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: original.tripId,
      bookingId: original.bookingId,
      action: 'ledger_reversal_created',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `إنشاء قيد عكسي (${res.entry.id}) مرتبط بالمرجع الأصلي (${original.id}) بمبلغ ${amount} ${original.currency}.`,
      metadata: { currency: original.currency, amount },
      createdAt: new Date().toISOString(),
    });
  }

  return res;
}

/**
 * Admin-only period lock (`settled` / `locked`) that prevents backdated or non-admin mutations
 * up to `lockUntilDate` while recording a permanent audit log entry.
 */
export async function lockMusafirLedgerPeriod(
  providerId: string,
  lockUntilDate: string,
  actor: MusafirActor,
): Promise<{
  ok: boolean;
  code?: 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR';
  message: string;
  lockedEntriesCount?: number;
}> {
  const nowIso = new Date().toISOString();
  const cleanDate = lockUntilDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'صيغة تاريخ القفل غير صالحة (YYYY-MM-DD).',
    };
  }

  let verifiedIsAdmin = Boolean(actor.isAdmin);
  if (isBrowser() && verifiedIsAdmin) {
    const check = await requireVerifiedMusafirAdmin(actor);
    verifiedIsAdmin = check.ok;
  }
  if (!verifiedIsAdmin) {
    await recordMusafirAuditLog({
      id: generateId('aud'),
      action: 'commission_edit_denied',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `رفض محاولة قفل الفترة المحاسبية (${cleanDate}) للمزوّد (${providerId}) من غير المسؤول.`,
      createdAt: nowIso,
    });
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'قفل الفترات المرحّلة محصور بصلاحية المسؤول (Admin) فقط.',
    };
  }

  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const provider = providers.find((p) => p.id === providerId);
  if (!provider) {
    return { ok: false, code: 'NOT_FOUND', message: 'المزوّد غير موجود.' };
  }

  const updatedProvider: MusafirProvider = {
    ...provider,
    lockedUntilDate: cleanDate,
    lockedAt: nowIso,
    lockedByLabel: actor.label,
  };

  let lockedCount = 0;
  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    action: 'ledger_period_locked',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `قفل الفترة المالية للمزوّد «${provider.name}» حتى تاريخ ${cleanDate} (مرحّلة ومقفلة).`,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.providers.set(updatedProvider.id, clone(updatedProvider));
    for (const [eid, le] of memoryFallback.ledgerEntries.entries()) {
      if (doesLedgerEntryBelongToProvider(le, provider) && le.entryDate <= cleanDate) {
        memoryFallback.ledgerEntries.set(eid, {
          ...le,
          settlementLockStatus: 'locked',
          lockedAt: le.lockedAt ?? nowIso,
          lockedByUid: le.lockedByUid ?? actor.uid,
        });
        lockedCount += 1;
      }
    }
    memoryFallback.auditLogs.set(auditEntry.id, auditEntry);
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_PROVIDERS, STORE_LEDGER_ENTRIES, STORE_AUDIT_LOGS],
        'readwrite',
      );
      tx.objectStore(STORE_PROVIDERS).put(updatedProvider);
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      const ledgerStore = tx.objectStore(STORE_LEDGER_ENTRIES);
      const allReq = ledgerStore.getAll();
      allReq.onsuccess = () => {
        const rows = (allReq.result as MusafirLedgerEntry[]) ?? [];
        for (const le of rows) {
          if (doesLedgerEntryBelongToProvider(le, provider) && le.entryDate <= cleanDate) {
            ledgerStore.put({
              ...le,
              settlementLockStatus: 'locked',
              lockedAt: le.lockedAt ?? nowIso,
              lockedByUid: le.lockedByUid ?? actor.uid,
            });
            lockedCount += 1;
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Period lock failed'));
    });
  }

  return {
    ok: true,
    message: `تم قفل الفترة المالية حتى ${cleanDate} (${lockedCount} قيداً مقفلاً ومحصّناً).`,
    lockedEntriesCount: lockedCount,
  };
}

export async function retryUploadMusafirLedgerEntry(
  entryId: string,
  actor?: MusafirActor,
): Promise<{
  ok: boolean;
  cloudSynced: boolean;
  code?: PublishCloudTripResult extends { ok: false; code: infer C } ? C : string;
  message: string;
}> {
  const entries = await getMusafirLedgerEntries();
  const entry = entries.find((e) => e.id === entryId);
  if (!entry) {
    return { ok: false, cloudSynced: false, message: 'القيد المحاسبي غير موجود محلياً.' };
  }

  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const provider = providers.find((p) => p.id === entry.providerId);
  const expectedOwnerUid = provider?.ownerUid?.trim() || entry.providerOwnerUid.trim();

  if (
    !isLinkedProviderOwnerUid(entry.providerOwnerUid) ||
    (expectedOwnerUid && entry.providerOwnerUid.trim() !== expectedOwnerUid)
  ) {
    const mismatchMsg =
      'عدم تطابق معرّف المكتب المربوط (providerOwnerUid) — تعذّر رفع القيد المحاسبي إلى السحابة.';
    await markLedgerEntrySyncState(entry.id, 'failed', mismatchMsg);
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: entry.tripId,
      bookingId: entry.bookingId,
      action: 'trip_owner_mismatch',
      actorId: actor?.uid ?? 'sync_retry',
      actorLabel: actor?.label ?? 'إعادة رفع قيد',
      summary: mismatchMsg,
      createdAt: new Date().toISOString(),
    });
    return { ok: false, cloudSynced: false, code: 'OWNER_UID_MISMATCH', message: mismatchMsg };
  }

  const res = await syncMusafirLedgerEntryToCloud(entry, { expectedOwnerUid });
  if (res.ok) {
    await markLedgerEntrySyncState(entry.id, 'synced', undefined);
    const outbox = await getMusafirOutboxItems();
    const matchOp = outbox.find(
      (o) =>
        o.type === 'sync_ledger_entry' &&
        (o.idempotencyKey === `ledger:${entry.idempotencyKey}` ||
          o.payload?.ledgerEntryId === entry.id),
    );
    if (matchOp) {
      await saveMusafirOutboxItem({
        ...matchOp,
        status: 'synced',
        conflictCode: undefined,
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
    }
    return { ok: true, cloudSynced: true, message: 'تم رفع القيد المحاسبي إلى السحابة بنجاح.' };
  }

  await markLedgerEntrySyncState(entry.id, 'failed', res.message);
  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: entry.tripId,
    bookingId: entry.bookingId,
    action: res.code === 'OWNER_UID_MISMATCH' ? 'trip_owner_mismatch' : 'ledger_cloud_sync_failed',
    actorId: actor?.uid ?? 'sync_retry',
    actorLabel: actor?.label ?? 'إعادة رفع قيد',
    summary: `تعذّر إعادة رفع القيد (${entry.id}): ${res.message}`,
    createdAt: new Date().toISOString(),
  });
  return {
    ok: false,
    cloudSynced: false,
    code: res.code,
    message: res.message,
  };
}

// =========================================================================
// Phase 6: Inquiry-Only Chat Storage, Isolation & Outbox Dedupe (messageId)
// =========================================================================

export async function getMusafirInquiryThreads(options?: {
  providerId?: string;
  customerUid?: string;
  tripId?: string;
}): Promise<MusafirInquiryThread[]> {
  const db = await openMusafirDb();
  let all: MusafirInquiryThread[];
  if (!db) {
    all = Array.from(memoryFallback.inquiryThreads.values()).map(clone);
  } else {
    const tx = db.transaction(STORE_INQUIRY_THREADS, 'readonly');
    const store = tx.objectStore(STORE_INQUIRY_THREADS);
    all = ((await idbReqToPromise(store.getAll())) as MusafirInquiryThread[]).map(clone);
  }
  return all
    .filter((th) => {
      if (options?.providerId && th.providerId !== options.providerId) return false;
      if (options?.customerUid && th.customerUid !== options.customerUid) return false;
      if (options?.tripId && th.tripId !== options.tripId) return false;
      return true;
    })
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
}

export async function getMusafirInquiryMessages(
  threadId?: string,
): Promise<MusafirInquiryMessage[]> {
  const db = await openMusafirDb();
  let all: MusafirInquiryMessage[];
  if (!db) {
    all = Array.from(memoryFallback.inquiryMessages.values()).map(clone);
  } else {
    const tx = db.transaction(STORE_INQUIRY_MESSAGES, 'readonly');
    const store = tx.objectStore(STORE_INQUIRY_MESSAGES);
    if (threadId) {
      const idx = store.index('threadId');
      all = ((await idbReqToPromise(idx.getAll(threadId))) as MusafirInquiryMessage[]).map(clone);
    } else {
      all = ((await idbReqToPromise(store.getAll())) as MusafirInquiryMessage[]).map(clone);
    }
  }
  return all
    .filter((m) => (!threadId ? true : m.threadId === threadId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function markInquiryMessageSyncState(
  messageId: string,
  syncState: MusafirInquiryMessage['syncState'],
  lastSyncError?: string,
): Promise<void> {
  const db = await openMusafirDb();
  if (!db) {
    const existing = memoryFallback.inquiryMessages.get(messageId);
    if (existing) {
      memoryFallback.inquiryMessages.set(messageId, {
        ...existing,
        syncState,
        lastSyncError,
      });
    }
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_INQUIRY_MESSAGES, 'readwrite');
    const store = tx.objectStore(STORE_INQUIRY_MESSAGES);
    const req = store.get(messageId);
    req.onsuccess = () => {
      const existing = req.result as MusafirInquiryMessage | undefined;
      if (existing) {
        store.put({
          ...existing,
          syncState,
          lastSyncError,
        });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export interface SendMusafirInquiryMessageInput {
  tripId: string;
  providerId?: string;
  providerOwnerUid?: string;
  threadId?: string;
  messageId?: string;
  senderRole: 'customer' | 'provider';
  customerUid?: string;
  customerName?: string;
  customerPhone?: string;
  templateId?: InquiryTemplateId;
  requiredDocumentType?: RequiredDocumentType;
  text: string;
  tripSnapshot?: MusafirTrip;
}

export interface SendMusafirInquiryMessageResult {
  ok: boolean;
  code?: 'FORBIDDEN' | 'VALIDATION_ERROR' | 'NOT_FOUND' | 'OWNER_UID_MISMATCH';
  message: string;
  thread?: MusafirInquiryThread;
  inquiryMessage?: MusafirInquiryMessage;
  deduplicated?: boolean;
  cloudSynced?: boolean;
  cloudError?: string;
}

export async function sendMusafirInquiryMessage(
  input: SendMusafirInquiryMessageInput,
  actor: MusafirActor,
  options?: { skipIsolatedAuthCheck?: boolean; skipCloudSync?: boolean },
): Promise<SendMusafirInquiryMessageResult> {
  const nowIso = new Date().toISOString();
  if (containsDisallowedImageDataInInquiry(input.text)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message:
        'يُمنع رفع صور الهوية أو الجواز أو أي صور داخل دردشة الاستفسار — يتم الرفع حصراً عبر مسار المرفقات المحمي داخل نموذج الحجز.',
    };
  }
  const cleanText = sanitizeInquiryText(input.text);
  if (!cleanText) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يرجى كتابة نص الاستفسار أو اختيار أحد القوالب السريعة قبل الإرسال.',
    };
  }

  const [allTrips, allProviders, existingThreads, existingMessages] = await Promise.all([
    getMusafirTrips({ includeMockData: true, allowSeed: false }),
    getMusafirProviders({ allowSeed: false, includeSandbox: true }),
    getMusafirInquiryThreads(),
    getMusafirInquiryMessages(),
  ]);

  const localTrip = allTrips.find((t) => t.id === input.tripId);
  const validSnapshot =
    input.tripSnapshot && input.tripSnapshot.id === input.tripId
      ? input.tripSnapshot
      : undefined;
  const trip = localTrip ?? validSnapshot;

  // Cache missing cloud trip snapshot into unified local store for future lookups (manifests/bookings/inquiries)
  if (!localTrip && validSnapshot) {
    void cacheCloudMusafirTrips([validSnapshot]).catch(() => undefined);
  }

  const matchedExistingThread =
    (input.threadId
      ? existingThreads.find((t) => t.id === input.threadId?.trim())
      : undefined) ?? existingThreads.find((t) => t.tripId === input.tripId);

  if (!trip && !matchedExistingThread && !input.tripId.trim()) {
    return { ok: false, code: 'NOT_FOUND', message: 'الرحلة المرتبطة بالاستفسار غير موجودة.' };
  }

  const resolvedProviderId =
    input.providerId?.trim() ||
    trip?.providerId ||
    trip?.provider?.id ||
    matchedExistingThread?.providerId ||
    '';

  const matchedProvider =
    allProviders.find(
      (p) =>
        (resolvedProviderId && p.id === resolvedProviderId) ||
        (trip?.provider?.id && p.id === trip.provider.id),
    ) ?? trip?.provider;

  const fallbackProviderName =
    matchedProvider?.name || matchedExistingThread?.providerName || 'مزوّد الرحلة';
  const fallbackProviderAuthMode = matchedProvider?.authLinkMode ?? 'firebase_auth';
  const fallbackProviderPhone = matchedProvider?.phone ?? '';
  const fallbackProviderLinkStatus = matchedProvider
    ? resolveProviderLinkStatus(matchedProvider)
    : undefined;
  const fallbackProviderIsActive = matchedProvider?.isActive ?? true;

  const expectedOwnerUid = (
    trip?.providerOwnerUid ||
    trip?.provider?.ownerUid ||
    matchedProvider?.ownerUid ||
    matchedExistingThread?.providerOwnerUid ||
    ''
  ).trim();
  const suppliedOwnerUid = (input.providerOwnerUid ?? expectedOwnerUid).trim();

  if (suppliedOwnerUid && expectedOwnerUid && suppliedOwnerUid !== expectedOwnerUid) {
    const mismatchMsg =
      'عدم تطابق معرّف المكتب المربوط (providerOwnerUid) — تم رفض ربط الاستفسار بمكتب آخر.';
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: input.tripId,
      action: 'inquiry_owner_mismatch',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: mismatchMsg,
      createdAt: nowIso,
    });
    return { ok: false, code: 'OWNER_UID_MISMATCH', message: mismatchMsg };
  }

  if (input.senderRole === 'provider') {
    const isAdminOrOwner =
      Boolean(actor.isAdmin) || (Boolean(expectedOwnerUid) && actor.uid.trim() === expectedOwnerUid);
    if (!isAdminOrOwner) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: input.tripId,
        action: 'inquiry_access_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `محاولة رد غير مصرّح بها على استفسار رحلة «${fallbackProviderName}».`,
        createdAt: nowIso,
      });
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'غير مصرّح لك بالرد على استفسارات مزوّد آخر.',
      };
    }

    if (
      !options?.skipIsolatedAuthCheck &&
      isBrowser() &&
      !actor.isAdmin &&
      isRealFirebaseProviderMode(fallbackProviderAuthMode)
    ) {
      const ownershipCheck = await checkIsolatedProviderSessionOwnership(expectedOwnerUid);
      if (!ownershipCheck.ok) {
        await recordMusafirAuditLog({
          id: generateId('aud'),
          tripId: input.tripId,
          action:
            ownershipCheck.code === 'OWNER_UID_MISMATCH'
              ? 'inquiry_owner_mismatch'
              : 'inquiry_access_denied',
          actorId: actor.uid,
          actorLabel: actor.label,
          summary: ownershipCheck.message,
          createdAt: nowIso,
        });
        return {
          ok: false,
          code: ownershipCheck.code === 'OWNER_UID_MISMATCH' ? 'OWNER_UID_MISMATCH' : 'FORBIDDEN',
          message: ownershipCheck.message,
        };
      }
    }
  }

  const effectiveCustomerUid = (
    input.customerUid ||
    (input.senderRole === 'customer' ? actor.uid : '')
  ).trim();
  const resolvedTripId = trip?.id ?? matchedExistingThread?.tripId ?? input.tripId.trim();
  const finalProviderId = matchedProvider?.id || resolvedProviderId || 'unknown_provider';

  const resolvedThreadId =
    input.threadId?.trim() ||
    buildDeterministicInquiryThreadId({
      tripId: resolvedTripId,
      providerId: finalProviderId,
      customerUid: effectiveCustomerUid || 'guest',
    });

  const targetMessageId = (input.messageId?.trim() || generateId('msg')).replace(
    /[^A-Za-z0-9_-]/g,
    '_',
  );

  // Deduplication strictly by messageId (prevents duplicates on offline retry / double-click)
  const existingDup = existingMessages.find(
    (m) => m.messageId === targetMessageId || m.id === targetMessageId,
  );
  if (existingDup) {
    const existingThread = existingThreads.find((t) => t.id === existingDup.threadId);
    return {
      ok: true,
      message: 'تم إرسال الرسالة مسبقاً (منع التكرار عبر messageId).',
      thread: existingThread,
      inquiryMessage: existingDup,
      deduplicated: true,
      cloudSynced: existingDup.syncState === 'synced',
    };
  }

  const prevThread = existingThreads.find((t) => t.id === resolvedThreadId);
  const routeSummary = trip
    ? `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`
    : prevThread?.routeSummary ?? matchedExistingThread?.routeSummary ?? 'رحلة مسافر';
  const customerName =
    prevThread?.customerName ||
    (input.senderRole === 'customer' ? input.customerName?.trim() || actor.label : input.customerName?.trim() || 'مسافر');
  const providerPhoneSource = fallbackProviderPhone || '';
  const maskingProviderRef = matchedProvider ?? {
    ownerUid: expectedOwnerUid,
    authLinkMode: fallbackProviderAuthMode,
    linkStatus: fallbackProviderLinkStatus,
    isActive: fallbackProviderIsActive,
  };
  const maskedCustomerPhone =
    prevThread?.customerPhoneMasked ||
    maskInquiryContactPhone(input.customerPhone, maskingProviderRef);
  const maskedProviderPhone =
    prevThread?.providerPhoneMasked ||
    matchedExistingThread?.providerPhoneMasked ||
    maskInquiryContactPhone(providerPhoneSource, maskingProviderRef);

  const nextRequiredDocType: RequiredDocumentType | undefined =
    input.senderRole === 'provider' && input.requiredDocumentType !== undefined
      ? input.requiredDocumentType
      : prevThread?.requiredDocumentType ?? trip?.requiredDocumentType;

  const thread: MusafirInquiryThread = {
    id: resolvedThreadId,
    tripId: resolvedTripId,
    providerId: finalProviderId,
    providerOwnerUid: expectedOwnerUid,
    providerName: fallbackProviderName,
    providerPhoneMasked: maskedProviderPhone,
    routeSummary,
    departureDate: trip?.departureDate ?? prevThread?.departureDate ?? matchedExistingThread?.departureDate ?? '',
    departureTime: trip?.departureTime ?? prevThread?.departureTime ?? matchedExistingThread?.departureTime ?? '',
    customerUid: prevThread?.customerUid || effectiveCustomerUid || actor.uid,
    customerName,
    customerPhoneMasked: maskedCustomerPhone,
    unreadByProviderCount:
      input.senderRole === 'customer'
        ? (prevThread?.unreadByProviderCount ?? 0) + 1
        : 0,
    unreadByCustomerCount:
      input.senderRole === 'provider'
        ? (prevThread?.unreadByCustomerCount ?? 0) + 1
        : 0,
    lastMessageText: cleanText,
    lastMessageSenderRole: input.senderRole,
    lastMessageAt: nowIso,
    requiredDocumentType: nextRequiredDocType,
    convertedBookingId: prevThread?.convertedBookingId,
    convertedAt: prevThread?.convertedAt,
    createdAt: prevThread?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const inquiryMessage: MusafirInquiryMessage = {
    id: targetMessageId,
    messageId: targetMessageId,
    threadId: thread.id,
    tripId: resolvedTripId,
    providerId: finalProviderId,
    providerOwnerUid: expectedOwnerUid,
    senderUid: actor.uid,
    senderRole: input.senderRole,
    senderLabel: input.senderRole === 'provider' ? fallbackProviderName : customerName,
    templateId: input.templateId,
    requiredDocumentType:
      input.senderRole === 'provider' ? input.requiredDocumentType : undefined,
    text: cleanText,
    readByProvider: input.senderRole === 'provider',
    readByCustomer: input.senderRole === 'customer',
    syncState: 'pending',
    createdAt: nowIso,
  };

  const outboxItem: MusafirOutboxItem = {
    opId: generateId('op'),
    idempotencyKey: `inq:${inquiryMessage.messageId}`,
    type: 'send_inquiry_message',
    tripId: resolvedTripId,
    bookingId: inquiryMessage.messageId,
    expectedTripVersion: trip?.version ?? 1,
    channel: 'app',
    seatNumbers: [],
    payload: {
      messageId: inquiryMessage.messageId,
      threadId: thread.id,
      providerId: finalProviderId,
      providerOwnerUid: expectedOwnerUid,
      senderRole: inquiryMessage.senderRole,
    },
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: resolvedTripId,
    action: input.senderRole === 'provider' ? 'inquiry_reply_sent' : 'inquiry_message_sent',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary:
      input.senderRole === 'provider'
        ? `رد المزوّد «${fallbackProviderName}» على استفسار رحلة (${routeSummary}) — messageId: ${inquiryMessage.messageId}`
        : `استفسار عميل للرحلة (${routeSummary}) لدى «${fallbackProviderName}» — messageId: ${inquiryMessage.messageId}`,
    createdAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.inquiryThreads.set(thread.id, clone(thread));
    memoryFallback.inquiryMessages.set(inquiryMessage.id, clone(inquiryMessage));
    memoryFallback.outbox.set(outboxItem.opId, clone(outboxItem));
    memoryFallback.auditLogs.set(auditEntry.id, clone(auditEntry));
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_INQUIRY_THREADS, STORE_INQUIRY_MESSAGES, STORE_OUTBOX, STORE_AUDIT_LOGS],
        'readwrite',
      );
      tx.objectStore(STORE_INQUIRY_THREADS).put(thread);
      tx.objectStore(STORE_INQUIRY_MESSAGES).put(inquiryMessage);
      tx.objectStore(STORE_OUTBOX).put(outboxItem);
      tx.objectStore(STORE_AUDIT_LOGS).put(auditEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Inquiry store write failed'));
    });
  }

  let cloudSynced = false;
  let cloudError: string | undefined;

  if (!options?.skipCloudSync) {
    const isRealFb = isRealFirebaseProviderMode(fallbackProviderAuthMode);
    const linkStatus = matchedProvider
      ? resolveProviderLinkStatus(matchedProvider)
      : isLinkedProviderOwnerUid(expectedOwnerUid)
        ? 'linked'
        : 'pending_link';
    if (isRealFb && linkStatus === 'pending_link') {
      const pendingMsg =
        'المزوّد بحالة بانتظار الربط (pending_link) — عدم تطابق/اكتمال providerOwnerUid للمزامنة السحابية.';
      cloudError = pendingMsg;
      inquiryMessage.syncState = 'failed';
      inquiryMessage.lastSyncError = pendingMsg;
      await markInquiryMessageSyncState(inquiryMessage.id, 'failed', pendingMsg);
      await saveMusafirOutboxItem({
        ...outboxItem,
        status: 'failed',
        conflictCode: 'OWNER_UID_MISMATCH',
        lastError: pendingMsg,
        updatedAt: new Date().toISOString(),
      });
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: resolvedTripId,
        action: 'inquiry_owner_mismatch',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `${pendingMsg} (messageId: ${inquiryMessage.messageId})`,
        createdAt: new Date().toISOString(),
      });
    } else if (typeof navigator === 'undefined' || navigator.onLine) {
      const cloudRes = await syncMusafirInquiryMessageToCloud(inquiryMessage, {
        expectedOwnerUid,
      });
      if (cloudRes.ok) {
        cloudSynced = true;
        inquiryMessage.syncState = 'synced';
        await markInquiryMessageSyncState(inquiryMessage.id, 'synced', undefined);
        await saveMusafirOutboxItem({
          ...outboxItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        await emitInquiryAppNotification(thread, inquiryMessage);
      } else {
        cloudError = cloudRes.message;
        const nextSyncState =
          cloudRes.code === 'NETWORK_UNAVAILABLE' ? 'pending' : 'failed';
        inquiryMessage.syncState = nextSyncState;
        inquiryMessage.lastSyncError = cloudRes.message;
        await markInquiryMessageSyncState(inquiryMessage.id, nextSyncState, cloudRes.message);
        await saveMusafirOutboxItem({
          ...outboxItem,
          status: nextSyncState === 'pending' ? 'pending' : 'failed',
          conflictCode:
            cloudRes.code === 'OWNER_UID_MISMATCH'
              ? 'OWNER_UID_MISMATCH'
              : cloudRes.code === 'PERMISSION_DENIED'
                ? 'PERMISSION_DENIED'
                : undefined,
          lastError: cloudRes.message,
          updatedAt: new Date().toISOString(),
        });
        await recordMusafirAuditLog({
          id: generateId('aud'),
          tripId: resolvedTripId,
          action:
            cloudRes.code === 'OWNER_UID_MISMATCH'
              ? 'inquiry_owner_mismatch'
              : 'inquiry_cloud_sync_failed',
          actorId: actor.uid,
          actorLabel: actor.label,
          summary: `تعذّر مزامنة رسالة الاستفسار (${inquiryMessage.messageId}): ${cloudRes.message}`,
          createdAt: new Date().toISOString(),
        });
      }
    } else {
      cloudError = 'أوفلاين — حُفظت رسالة الاستفسار في طابور Outbox وسيتم إرسالها عند عودة الاتصال.';
    }
  }

  return {
    ok: true,
    message: cloudSynced
      ? 'تم إرسال الاستفسار ومزامنته بنجاح.'
      : cloudError
        ? `حُفظت الرسالة محلياً (${cloudError})`
        : 'تم حفظ رسالة الاستفسار في Outbox.',
    thread,
    inquiryMessage,
    cloudSynced,
    cloudError,
  };
}

async function emitInquiryAppNotification(
  thread: MusafirInquiryThread,
  msg: MusafirInquiryMessage,
): Promise<void> {
  if (!isBrowser()) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const meta = buildInquiryNotificationMeta(thread, msg);
  if (!meta) return;
  try {
    const { createAppNotification } = await import('../../../services/notificationService');
    await createAppNotification(meta);
  } catch (err) {
    console.warn(
      'Skipped inquiry app notification:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function markMusafirInquiryThreadRead(
  threadId: string,
  viewerRole: 'provider' | 'customer',
  actor: MusafirActor,
  options?: { skipIsolatedAuthCheck?: boolean },
): Promise<{ ok: boolean; message: string }> {
  const threads = await getMusafirInquiryThreads();
  const thread = threads.find((t) => t.id === threadId);
  if (!thread) {
    return { ok: false, message: 'محادثة الاستفسار غير موجودة.' };
  }

  if (viewerRole === 'provider') {
    const isAdminOrOwner =
      Boolean(actor.isAdmin) ||
      (Boolean(thread.providerOwnerUid) && actor.uid.trim() === thread.providerOwnerUid.trim());
    if (!isAdminOrOwner) {
      await recordMusafirAuditLog({
        id: generateId('aud'),
        tripId: thread.tripId,
        action: 'inquiry_access_denied',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `رفض قراءة استفسار المكتب من حساب غير مخوّل (${threadId}).`,
        createdAt: new Date().toISOString(),
      });
      return { ok: false, message: 'غير مصرّح لك بفتح استفسارات مزوّد آخر.' };
    }

    if (!options?.skipIsolatedAuthCheck && isBrowser() && !actor.isAdmin && isLinkedProviderOwnerUid(thread.providerOwnerUid)) {
      const check = await checkIsolatedProviderSessionOwnership(thread.providerOwnerUid);
      if (!check.ok) {
        return { ok: false, message: check.message };
      }
    }
  }

  const updatedThread: MusafirInquiryThread = {
    ...thread,
    unreadByProviderCount: viewerRole === 'provider' ? 0 : thread.unreadByProviderCount,
    unreadByCustomerCount: viewerRole === 'customer' ? 0 : thread.unreadByCustomerCount,
    updatedAt: new Date().toISOString(),
  };

  const messages = await getMusafirInquiryMessages(threadId);
  const updatedMessages = messages.map((m) =>
    viewerRole === 'provider'
      ? { ...m, readByProvider: true }
      : { ...m, readByCustomer: true },
  );

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.inquiryThreads.set(updatedThread.id, clone(updatedThread));
    for (const m of updatedMessages) {
      memoryFallback.inquiryMessages.set(m.id, clone(m));
    }
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_INQUIRY_THREADS, STORE_INQUIRY_MESSAGES], 'readwrite');
      tx.objectStore(STORE_INQUIRY_THREADS).put(updatedThread);
      const msgStore = tx.objectStore(STORE_INQUIRY_MESSAGES);
      for (const m of updatedMessages) {
        msgStore.put(m);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Mark inquiry read failed'));
    });
  }

  return { ok: true, message: 'تم تحديث حالة قراءة الاستفسار.' };
}

export async function retryUploadMusafirInquiryMessage(
  messageId: string,
  actor?: MusafirActor,
  options?: { adapter?: { syncMessage: (msg: MusafirInquiryMessage, expectedOwnerUid: string) => Promise<PublishCloudTripResult> } },
): Promise<{
  ok: boolean;
  cloudSynced: boolean;
  code?: PublishCloudTripResult extends { ok: false; code: infer C } ? C : string;
  message: string;
}> {
  const messages = await getMusafirInquiryMessages();
  const msg = messages.find((m) => m.messageId === messageId || m.id === messageId);
  if (!msg) {
    return { ok: false, cloudSynced: false, message: 'رسالة الاستفسار غير موجودة محلياً.' };
  }

  const providers = await getMusafirProviders({ allowSeed: false, includeSandbox: true });
  const provider = providers.find((p) => p.id === msg.providerId);
  const expectedOwnerUid = provider?.ownerUid?.trim() || msg.providerOwnerUid.trim();
  const requiresLinkedUid = provider
    ? isRealFirebaseProviderMode(provider.authLinkMode)
    : isLinkedProviderOwnerUid(expectedOwnerUid);

  if (
    (requiresLinkedUid && !isLinkedProviderOwnerUid(msg.providerOwnerUid)) ||
    (expectedOwnerUid && msg.providerOwnerUid.trim() !== expectedOwnerUid)
  ) {
    const mismatchMsg =
      'عدم تطابق معرّف المكتب المربوط (providerOwnerUid) — تعذّر رفع رسالة الاستفسار إلى السحابة.';
    await markInquiryMessageSyncState(msg.id, 'failed', mismatchMsg);
    const outbox = await getMusafirOutboxItems();
    const matchOp = outbox.find(
      (o) =>
        o.type === 'send_inquiry_message' &&
        (o.idempotencyKey === `inq:${msg.messageId}` || o.payload?.messageId === msg.messageId),
    );
    if (matchOp) {
      await saveMusafirOutboxItem({
        ...matchOp,
        status: 'failed',
        conflictCode: 'OWNER_UID_MISMATCH',
        lastError: mismatchMsg,
        updatedAt: new Date().toISOString(),
      });
    }
    await recordMusafirAuditLog({
      id: generateId('aud'),
      tripId: msg.tripId,
      action: 'inquiry_owner_mismatch',
      actorId: actor?.uid ?? 'sync_retry',
      actorLabel: actor?.label ?? 'إعادة مزامنة استفسار',
      summary: `${mismatchMsg} (messageId: ${msg.messageId})`,
      createdAt: new Date().toISOString(),
    });
    return { ok: false, cloudSynced: false, code: 'OWNER_UID_MISMATCH', message: mismatchMsg };
  }

  const res = options?.adapter
    ? await options.adapter.syncMessage(msg, expectedOwnerUid)
    : await syncMusafirInquiryMessageToCloud(msg, { expectedOwnerUid });

  if (res.ok) {
    await markInquiryMessageSyncState(msg.id, 'synced', undefined);
    const outbox = await getMusafirOutboxItems();
    const matchOp = outbox.find(
      (o) =>
        o.type === 'send_inquiry_message' &&
        (o.idempotencyKey === `inq:${msg.messageId}` || o.payload?.messageId === msg.messageId),
    );
    if (matchOp) {
      await saveMusafirOutboxItem({
        ...matchOp,
        status: 'synced',
        conflictCode: undefined,
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
    }
    const threads = await getMusafirInquiryThreads();
    const matchedThread = threads.find((t) => t.id === msg.threadId);
    if (matchedThread) {
      await emitInquiryAppNotification(matchedThread, msg);
    }
    return { ok: true, cloudSynced: true, message: 'تمت مزامنة رسالة الاستفسار بنجاح.' };
  }

  const nextState = res.code === 'NETWORK_UNAVAILABLE' ? 'pending' : 'failed';
  await markInquiryMessageSyncState(msg.id, nextState, res.message);
  const outbox = await getMusafirOutboxItems();
  const matchOp = outbox.find(
    (o) =>
      o.type === 'send_inquiry_message' &&
      (o.idempotencyKey === `inq:${msg.messageId}` || o.payload?.messageId === msg.messageId),
  );
  if (matchOp) {
    await saveMusafirOutboxItem({
      ...matchOp,
      status: nextState === 'pending' ? 'pending' : 'failed',
      conflictCode:
        res.code === 'OWNER_UID_MISMATCH'
          ? 'OWNER_UID_MISMATCH'
          : res.code === 'PERMISSION_DENIED'
            ? 'PERMISSION_DENIED'
            : undefined,
      lastError: res.message,
      updatedAt: new Date().toISOString(),
    });
  }
  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: msg.tripId,
    action: res.code === 'OWNER_UID_MISMATCH' ? 'inquiry_owner_mismatch' : 'inquiry_cloud_sync_failed',
    actorId: actor?.uid ?? 'sync_retry',
    actorLabel: actor?.label ?? 'إعادة مزامنة استفسار',
    summary: `تعذّر إعادة رفع رسالة الاستفسار (${msg.messageId}): ${res.message}`,
    createdAt: new Date().toISOString(),
  });
  return {
    ok: false,
    cloudSynced: false,
    code: res.code,
    message: res.message,
  };
}

export type UpdateBookingSeatsResult =
  | {
      ok: true;
      booking: MusafirBooking;
      updatedTrip: MusafirTrip;
      message: string;
    }
  | {
      ok: false;
      code:
        | 'BOOKING_NOT_FOUND'
        | 'TRIP_NOT_FOUND'
        | 'PERMISSION_DENIED'
        | 'SEAT_CONFLICT'
        | 'VALIDATION_ERROR';
      message: string;
      conflictingSeats?: string[];
    };

/**
 * Allows the owning provider or an admin to add/remove seats inside an existing active
 * seat booking while keeping the same normalizedPhone and referenceCode (preventing duplicate phone bookings).
 */
export async function updateMusafirBookingSeats(
  bookingId: string,
  nextSeatNumbers: string[],
  actor: { uid: string; label: string; isAdmin?: boolean },
): Promise<UpdateBookingSeatsResult> {
  const cleanedSeats = Array.from(
    new Set(nextSeatNumbers.map((s) => s.trim()).filter(Boolean)),
  );
  if (cleanedSeats.length === 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'يجب اختيار مقعد واحد على الأقل داخل الحجز القائم.',
    };
  }

  const allBookings = await getMusafirBookings();
  const booking = allBookings.find((b) => b.id === bookingId);
  if (!booking) {
    return { ok: false, code: 'BOOKING_NOT_FOUND', message: 'الحجز غير موجود محلياً.' };
  }
  if (booking.kind !== 'seat') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'تعديل عدد المقاعد متاح فقط لحجوزات المقاعد الفردية/المتعددة.',
    };
  }
  if (booking.status === 'cancelled' || booking.status === 'rejected') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'لا يمكن تعديل مقاعد حجز ملغي أو مرفوض.',
    };
  }

  const allTrips = await getMusafirTrips({ includeMockData: true, allowSeed: false });
  const trip = allTrips.find((t) => t.id === booking.tripId);
  if (!trip) {
    return { ok: false, code: 'TRIP_NOT_FOUND', message: 'الرحلة المرتبطة بالحجز غير موجودة.' };
  }

  const expectedOwnerUid = (booking.providerOwnerUid || trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
  const isOwner = Boolean(expectedOwnerUid) && actor.uid.trim() === expectedOwnerUid;
  if (!actor.isAdmin && !isOwner) {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      message: 'تعديل مقاعد الحجز متاح فقط لصاحب المكتب/المزوّد أو المسؤول.',
    };
  }

  const currentSet = new Set(booking.seatNumbers);
  const requestedSet = new Set(cleanedSeats);
  const seatByNum = new Map(trip.seats.map((s) => [s.seatNumber, s]));
  const conflictingSeats: string[] = [];

  for (const num of cleanedSeats) {
    const seat = seatByNum.get(num);
    if (!seat) {
      conflictingSeats.push(num);
      continue;
    }
    const heldByThisBooking =
      currentSet.has(num) || seat.reservedByBookingId === booking.id;
    if (!heldByThisBooking && seat.status !== 'available') {
      conflictingSeats.push(num);
    }
  }

  if (conflictingSeats.length > 0) {
    return {
      ok: false,
      code: 'SEAT_CONFLICT',
      conflictingSeats,
      message: `المقاعد (${conflictingSeats.join(', ')}) محجوزة لحجز آخر ولا يمكن إضافتها حالياً.`,
    };
  }

  const nowIso = new Date().toISOString();
  const nextSeatStatus = booking.status === 'pending_negotiation' ? 'held' : 'booked';
  const nextTripSeats = trip.seats.map((seat) => {
    const isNowSelected = requestedSet.has(seat.seatNumber);
    const wasHeldByThis = currentSet.has(seat.seatNumber) || seat.reservedByBookingId === booking.id;
    if (isNowSelected) {
      return {
        ...seat,
        status: nextSeatStatus as typeof seat.status,
        reservedByBookingId: booking.id,
        genderLock: booking.passenger?.gender ?? seat.genderLock,
        channel: booking.channel,
      };
    }
    if (wasHeldByThis) {
      return {
        seatNumber: seat.seatNumber,
        row: seat.row,
        col: seat.col,
        status: 'available' as const,
        label: seat.label,
      };
    }
    return seat;
  });

  const updatedTrip: MusafirTrip = {
    ...trip,
    seats: nextTripSeats,
    version: (trip.version ?? 1) + 1,
    updatedAt: nowIso,
  };

  const commissionSpec = resolveCommissionSpec(trip);
  const subtotalAmount = trip.seatPrice * cleanedSeats.length;
  const updatedFinancials = calculateMusafirFinancials({
    subtotalAmount,
    currency: trip.currency,
    commissionRate: commissionSpec.legacyRate,
    commissionMode: commissionSpec.mode,
    commissionValue: commissionSpec.value,
    commissionCurrency: commissionSpec.currency,
    seatCount: cleanedSeats.length,
    collectedBy: booking.financials.collectedBy,
    isNegotiationPending: booking.status === 'pending_negotiation',
  });

  const updatedBooking: MusafirBooking = {
    ...booking,
    seatNumbers: cleanedSeats,
    financials: {
      ...updatedFinancials,
      settlementStatus: booking.financials.settlementStatus,
    },
    syncState: 'pending_sync',
    normalizedPhone:
      booking.normalizedPhone || normalizeMusafirPhone(booking.passenger?.phone || '') || undefined,
  };

  const db = await openMusafirDb();
  if (!db) {
    memoryFallback.trips.set(updatedTrip.id, clone(updatedTrip));
    memoryFallback.bookings.set(updatedBooking.id, clone(updatedBooking));
  } else {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TRIPS, STORE_BOOKINGS], 'readwrite');
      tx.objectStore(STORE_TRIPS).put(updatedTrip);
      tx.objectStore(STORE_BOOKINGS).put(updatedBooking);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('فشل حفظ تعديل المقاعد.'));
    });
  }

  await saveMusafirOutboxItem({
    opId: generateId('op'),
    idempotencyKey: `${booking.id}:seats:v${updatedTrip.version}`,
    type: 'update_booking_seats',
    tripId: trip.id,
    bookingId: booking.id,
    expectedTripVersion: trip.version,
    channel: booking.channel,
    seatNumbers: cleanedSeats,
    bookingKind: 'seat',
    payload: {
      referenceCode: booking.referenceCode,
      providerId: booking.providerId,
      providerOwnerUid: expectedOwnerUid,
      seatNumbers: cleanedSeats,
      previousSeatNumbers: booking.seatNumbers,
      financials: updatedBooking.financials,
      normalizedPhone: updatedBooking.normalizedPhone ?? null,
    },
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  await recordMusafirAuditLog({
    id: generateId('aud'),
    tripId: trip.id,
    bookingId: booking.id,
    action: 'booking_seats_updated',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary: `تعديل مقاعد الحجز ${booking.referenceCode} من (${booking.seatNumbers.join(', ')}) إلى (${cleanedSeats.join(', ')}).`,
    metadata: {
      seatNumbers: cleanedSeats,
      currency: updatedBooking.financials.currency,
      amount: updatedBooking.financials.subtotalAmount,
    },
    createdAt: nowIso,
  });

  return {
    ok: true,
    booking: updatedBooking,
    updatedTrip,
    message: `تم تحديث مقاعد الحجز ${booking.referenceCode} إلى (${cleanedSeats.join(', ')}) بنجاح.`,
  };
}

/**
 * Updates a provider's bank accounts (enable/disable without deletion) and default payment deadline.
 * Also refreshes embedded trip.provider snapshots so passengers always see accurate active banks.
 */
export async function updateMusafirProviderBanks(
  providerId: string,
  input: {
    banks: MusafirBankAccount[];
    defaultPaymentDeadlineMinutes?: number;
  },
  actor: MusafirActor,
): Promise<{ ok: boolean; message: string; provider?: MusafirProvider }> {
  const cleanProviderId = (providerId || '').trim();
  if (!cleanProviderId) {
    return { ok: false, message: 'معرّف المكتب غير صالح.' };
  }
  const sanitizedBanks: MusafirBankAccount[] = (input.banks || [])
    .map((b, idx) => ({
      id: (b.id || `bank_${idx + 1}`).trim().slice(0, 64),
      bankName: (b.bankName || '').trim().slice(0, 80),
      accountNumber: (b.accountNumber || '').trim().slice(0, 80),
      beneficiaryName: (b.beneficiaryName || '').trim().slice(0, 100) || undefined,
      note: (b.note || '').trim().slice(0, 200) || undefined,
      isActive: Boolean(b.isActive),
    }))
    .filter((b) => b.bankName.length > 0 && b.accountNumber.length > 0)
    .slice(0, 10);

  const deadlineMinutes =
    typeof input.defaultPaymentDeadlineMinutes === 'number' &&
    Number.isFinite(input.defaultPaymentDeadlineMinutes)
      ? Math.max(5, Math.min(10080, Math.round(input.defaultPaymentDeadlineMinutes)))
      : undefined;

  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();

  const canEdit = (provider: MusafirProvider) =>
    Boolean(actor.isAdmin || (provider.ownerUid && provider.ownerUid === actor.uid));

  if (!db) {
    ensureMemorySeeded();
    const provider = memoryFallback.providers.get(cleanProviderId);
    if (!provider) return { ok: false, message: 'المكتب غير موجود.' };
    if (!canEdit(provider)) {
      return { ok: false, message: 'غير مصرّح لك بتعديل الحسابات البنكية لمكتب آخر.' };
    }
    const updatedProvider: MusafirProvider = {
      ...provider,
      banks: sanitizedBanks,
      defaultPaymentDeadlineMinutes: deadlineMinutes ?? provider.defaultPaymentDeadlineMinutes ?? 60,
    };
    memoryFallback.providers.set(updatedProvider.id, clone(updatedProvider));
    for (const [tid, t] of memoryFallback.trips.entries()) {
      if (t.providerId === updatedProvider.id) {
        memoryFallback.trips.set(tid, clone({ ...t, provider: updatedProvider }));
      }
    }
    memoryFallback.auditLogs.set(
      generateId('aud'),
      clone({
        id: generateId('aud'),
        action: 'provider_bank_updated',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `تحديث الحسابات البنكية لمكتب «${updatedProvider.name}» (${sanitizedBanks.filter((b) => b.isActive).length} مفعّل من ${sanitizedBanks.length}).`,
        createdAt: nowIso,
      }),
    );
    return { ok: true, message: 'تم حفظ الحسابات البنكية ومهلة الدفع بنجاح.', provider: updatedProvider };
  }

  return new Promise((resolve) => {
    const tx = db.transaction([STORE_PROVIDERS, STORE_TRIPS, STORE_AUDIT_LOGS], 'readwrite');
    const provStore = tx.objectStore(STORE_PROVIDERS);
    const tripsStore = tx.objectStore(STORE_TRIPS);
    const auditStore = tx.objectStore(STORE_AUDIT_LOGS);
    let outcome: { ok: boolean; message: string; provider?: MusafirProvider } = {
      ok: false,
      message: 'تعذّر حفظ الحسابات البنكية.',
    };

    provStore.get(cleanProviderId).onsuccess = (ev) => {
      const provider = (ev.target as IDBRequest<MusafirProvider | undefined>).result;
      if (!provider) {
        outcome = { ok: false, message: 'المكتب غير موجود.' };
        return;
      }
      if (!canEdit(provider)) {
        outcome = { ok: false, message: 'غير مصرّح لك بتعديل الحسابات البنكية لمكتب آخر.' };
        return;
      }
      const updatedProvider: MusafirProvider = {
        ...provider,
        banks: sanitizedBanks,
        defaultPaymentDeadlineMinutes: deadlineMinutes ?? provider.defaultPaymentDeadlineMinutes ?? 60,
      };
      provStore.put(updatedProvider);
      tripsStore.getAll().onsuccess = (tev) => {
        const allTrips = (tev.target as IDBRequest<MusafirTrip[]>).result ?? [];
        for (const t of allTrips) {
          if (t.providerId === updatedProvider.id) {
            tripsStore.put({ ...t, provider: updatedProvider });
          }
        }
      };
      auditStore.put({
        id: generateId('aud'),
        action: 'provider_bank_updated',
        actorId: actor.uid,
        actorLabel: actor.label,
        summary: `تحديث الحسابات البنكية لمكتب «${updatedProvider.name}» (${sanitizedBanks.filter((b) => b.isActive).length} مفعّل من ${sanitizedBanks.length}).`,
        createdAt: nowIso,
      } satisfies MusafirAuditLogEntry);
      outcome = {
        ok: true,
        message: 'تم حفظ الحسابات البنكية ومهلة الدفع بنجاح.',
        provider: updatedProvider,
      };
    };

    tx.oncomplete = () => resolve(outcome);
    tx.onerror = () => resolve({ ok: false, message: 'تعذّر تحديث الحسابات البنكية محلياً.' });
  });
}

/**
 * Passenger submits bank transfer reference and/or protected receipt metadata while booking is awaiting_payment.
 * Never allows raw base64/dataURL inside transferReceipt.fileKey.
 */
export async function submitBookingTransferDetails(
  bookingId: string,
  input: {
    transferReference?: string;
    transferReceipt?: MusafirTravelDocumentMeta;
  },
  actor: { uid: string; label: string },
  options?: { skipCloudSync?: boolean },
): Promise<{ ok: boolean; message: string; booking?: MusafirBooking }> {
  const cleanRef = (input.transferReference || '').trim().slice(0, 120);
  const receipt = input.transferReceipt;
  if (!cleanRef && !receipt) {
    return { ok: false, message: 'يرجى إدخال رقم الحوالة أو إرفاق صورة إيصال التحويل.' };
  }
  if (receipt && (/data:image\//i.test(receipt.fileKey) || receipt.fileKey.length > 260)) {
    return { ok: false, message: 'مفتاح إيصال التحويل غير آمن — يجب الرفع عبر المسار المحمي فقط.' };
  }

  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();

  const validateAndApply = (booking: MusafirBooking): { error?: string; updated?: MusafirBooking; audit?: MusafirAuditLogEntry } => {
    if (booking.status !== 'awaiting_payment') {
      return { error: 'لا يمكن إرسال بيانات التحويل إلا للحجوزات التي بحالة «بانتظار التحويل المالي».' };
    }
    if (booking.paymentDeadlineAt && Date.parse(nowIso) >= Date.parse(booking.paymentDeadlineAt)) {
      return { error: 'انتهت مهلة التحويل المالي لهذا الحجز.' };
    }
    if (booking.bookedByUserId && actor.uid && booking.bookedByUserId !== actor.uid) {
      return { error: 'غير مصرّح لك بتعديل بيانات التحويل لحجز مسافر آخر.' };
    }
    const updated: MusafirBooking = {
      ...booking,
      transferReference: cleanRef || booking.transferReference,
      transferReceipt: receipt ?? booking.transferReceipt,
      transferSubmittedAt: nowIso,
      paymentStatus: 'submitted',
      syncState: 'pending_sync',
    };
    const audit: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: booking.tripId,
      bookingId: booking.id,
      action: 'payment_transfer_submitted',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `إرسال بيانات التحويل المالي للحجز (${booking.referenceCode})${cleanRef ? ` — رقم الحوالة: ${cleanRef}` : ''}${receipt ? ' + إيصال مرفق' : ''}.`,
      createdAt: nowIso,
    };
    return { updated, audit };
  };

  let savedBooking: MusafirBooking | undefined;
  if (!db) {
    ensureMemorySeeded();
    const booking = memoryFallback.bookings.get(bookingId);
    if (!booking) return { ok: false, message: 'الحجز غير موجود.' };
    const res = validateAndApply(booking);
    if (res.error || !res.updated || !res.audit) return { ok: false, message: res.error ?? 'تعذّر حفظ التحويل.' };
    memoryFallback.bookings.set(res.updated.id, clone(res.updated));
    memoryFallback.auditLogs.set(res.audit.id, clone(res.audit));
    savedBooking = res.updated;
  } else {
    const idbRes = await new Promise<{ ok: boolean; message: string; booking?: MusafirBooking }>((resolve) => {
      const tx = db.transaction([STORE_BOOKINGS, STORE_AUDIT_LOGS], 'readwrite');
      const bkStore = tx.objectStore(STORE_BOOKINGS);
      const audStore = tx.objectStore(STORE_AUDIT_LOGS);
      let outcome: { ok: boolean; message: string; booking?: MusafirBooking } = {
        ok: false,
        message: 'تعذّر حفظ بيانات التحويل.',
      };
      bkStore.get(bookingId).onsuccess = (ev) => {
        const booking = (ev.target as IDBRequest<MusafirBooking | undefined>).result;
        if (!booking) {
          outcome = { ok: false, message: 'الحجز غير موجود.' };
          return;
        }
        const res = validateAndApply(booking);
        if (res.error || !res.updated || !res.audit) {
          outcome = { ok: false, message: res.error ?? 'تعذّر حفظ بيانات التحويل.' };
          return;
        }
        bkStore.put(res.updated);
        audStore.put(res.audit);
        outcome = { ok: true, message: 'تم إرسال بيانات التحويل للمكتب للمراجعة والتأكيد.', booking: res.updated };
      };
      tx.oncomplete = () => resolve(outcome);
      tx.onerror = () => resolve({ ok: false, message: 'تعذّر حفظ بيانات التحويل محلياً.' });
    });
    if (!idbRes.ok || !idbRes.booking) return idbRes;
    savedBooking = idbRes.booking;
  }

  void emitMusafirLifecycleNotification(
    buildMusafirLifecycleNotificationMeta({
      event: 'transfer_submitted',
      booking: savedBooking,
      senderUid: actor.uid,
      senderName: actor.label,
      eventKeySuffix: cleanRef || 'rcpt',
    }),
  );

  if (!options?.skipCloudSync && isBrowser()) {
    const cloudRes = await syncPassengerTransferToCloud(savedBooking);
    if (cloudRes.ok) {
      savedBooking = { ...savedBooking, syncState: 'synced' };
    }
  }

  return {
    ok: true,
    booking: savedBooking,
    message: 'تم إرسال بيانات التحويل المالي بنجاح وبانتظار تأكيد المكتب.',
  };
}

/**
 * Office/provider confirms receipt of bank transfer -> marks booking confirmed and posts idempotent ledger charge.
 */
export async function confirmBookingPaymentTransfer(
  bookingId: string,
  actor: MusafirActor,
  options?: { skipCloudSync?: boolean },
): Promise<{ ok: boolean; message: string; booking?: MusafirBooking }> {
  const nowIso = new Date().toISOString();
  const db = await openMusafirDb();

  const applyConfirm = (
    booking: MusafirBooking,
    trip: MusafirTrip,
    tripBookings: MusafirBooking[],
    existingLedger: MusafirLedgerEntry[],
  ) => {
    if (!canManageProviderBooking(booking, actor, trip)) {
      return { error: 'OWNER_UID_MISMATCH: غير مصرّح لك بتأكيد تحويلات مكتب آخر.' };
    }
    if (booking.status === 'confirmed' && booking.paymentStatus === 'confirmed') {
      return { alreadyDone: true as const, booking };
    }
    if (booking.status !== 'awaiting_payment') {
      return { error: 'لا يمكن تأكيد التحويل المالي إلا لطلب في حالة «بانتظار التحويل المالي».' };
    }
    const updatedTrip = clone(trip);
    if (booking.kind === 'seat') {
      updatedTrip.seats = updatedTrip.seats.map((s) =>
        booking.seatNumbers.includes(s.seatNumber) || s.reservedByBookingId === booking.id
          ? { ...s, status: 'booked', reservedByBookingId: booking.id, holdExpiresAt: undefined }
          : s,
      );
    } else if (booking.kind === 'full_vehicle') {
      updatedTrip.fullCharterBookingId = booking.id;
      updatedTrip.seats = updatedTrip.seats.map((s) => ({
        ...s,
        status: 'charter_locked',
        reservedByBookingId: booking.id,
        holdExpiresAt: undefined,
        channel: booking.channel,
      }));
    }
    updatedTrip.version = (trip.version ?? 1) + 1;
    updatedTrip.updatedAt = nowIso;

    const updatedBooking: MusafirBooking = {
      ...booking,
      status: 'confirmed',
      paymentStatus: 'confirmed',
      paymentConfirmedAt: nowIso,
      paymentConfirmedBy: actor.uid,
      syncState: 'pending_sync',
    };
    const nextBookings = tripBookings.map((b) => (b.id === booking.id ? updatedBooking : b));
    const manifest = buildManifestFromTripAndBookings(updatedTrip, nextBookings);
    const audit: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: trip.id,
      bookingId: booking.id,
      action: 'payment_transfer_confirmed',
      actorId: actor.uid,
      actorLabel: actor.label,
      summary: `تأكيد استلام التحويل المالي وتثبيت الحجز (${booking.referenceCode})${booking.transferReference ? ` — حوالة: ${booking.transferReference}` : ''}.`,
      createdAt: nowIso,
    };
    const existingKeys = new Set(existingLedger.map((e) => e.idempotencyKey));
    const newLedgerEntries = buildBookingConfirmationLedgerEntries(
      updatedBooking,
      updatedTrip,
      { uid: actor.uid, label: actor.label },
      nowIso,
    ).filter((le) => !existingKeys.has(le.idempotencyKey));
    const ledgerOutboxItems = newLedgerEntries.map(buildLedgerOutboxItem);

    return { updatedTrip, updatedBooking, manifest, audit, newLedgerEntries, ledgerOutboxItems };
  };

  let confirmedBooking: MusafirBooking | undefined;
  let alreadyDone = false;

  if (!db) {
    ensureMemorySeeded();
    const booking = memoryFallback.bookings.get(bookingId);
    if (!booking) return { ok: false, message: 'الحجز غير موجود.' };
    const trip = memoryFallback.trips.get(booking.tripId);
    if (!trip) return { ok: false, message: 'الرحلة المرتبطة غير موجودة.' };
    const tripBookings = Array.from(memoryFallback.bookings.values()).filter((b) => b.tripId === trip.id);
    const existingLedger = Array.from(memoryFallback.ledgerEntries.values()).filter((e) => e.bookingId === booking.id);
    const res = applyConfirm(booking, trip, tripBookings, existingLedger);
    if ('error' in res) return { ok: false, message: res.error ?? 'تعذّر التأكيد.' };
    if ('alreadyDone' in res) {
      confirmedBooking = res.booking;
      alreadyDone = true;
    } else {
      memoryFallback.trips.set(res.updatedTrip.id, clone(res.updatedTrip));
      memoryFallback.bookings.set(res.updatedBooking.id, clone(res.updatedBooking));
      memoryFallback.manifests.set(res.manifest.tripId, clone(res.manifest));
      memoryFallback.auditLogs.set(res.audit.id, clone(res.audit));
      for (const le of res.newLedgerEntries) {
        const exists = Array.from(memoryFallback.ledgerEntries.values()).some((x) => x.idempotencyKey === le.idempotencyKey);
        if (!exists) memoryFallback.ledgerEntries.set(le.id, clone(le));
      }
      for (const lo of res.ledgerOutboxItems) {
        memoryFallback.outbox.set(lo.opId, clone(lo));
      }
      confirmedBooking = res.updatedBooking;
    }
  } else {
    const idbRes = await new Promise<{ ok: boolean; alreadyDone?: boolean; message: string; booking?: MusafirBooking }>((resolve) => {
      const tx = db.transaction(
        [STORE_TRIPS, STORE_BOOKINGS, STORE_MANIFESTS, STORE_AUDIT_LOGS, STORE_LEDGER_ENTRIES, STORE_OUTBOX],
        'readwrite',
      );
      const bkStore = tx.objectStore(STORE_BOOKINGS);
      const trStore = tx.objectStore(STORE_TRIPS);
      const mnStore = tx.objectStore(STORE_MANIFESTS);
      const audStore = tx.objectStore(STORE_AUDIT_LOGS);
      const ledStore = tx.objectStore(STORE_LEDGER_ENTRIES);
      const obStore = tx.objectStore(STORE_OUTBOX);
      let outcome: { ok: boolean; alreadyDone?: boolean; message: string; booking?: MusafirBooking } = {
        ok: false,
        message: 'تعذّر تأكيد التحويل المالي.',
      };

      bkStore.get(bookingId).onsuccess = (ev) => {
        const booking = (ev.target as IDBRequest<MusafirBooking | undefined>).result;
        if (!booking) {
          outcome = { ok: false, message: 'الحجز غير موجود.' };
          return;
        }
        trStore.get(booking.tripId).onsuccess = (tev) => {
          const trip = (tev.target as IDBRequest<MusafirTrip | undefined>).result;
          if (!trip) {
            outcome = { ok: false, message: 'الرحلة المرتبطة غير موجودة.' };
            return;
          }
          bkStore.index('tripId').getAll(trip.id).onsuccess = (bev) => {
            const tripBookings = (bev.target as IDBRequest<MusafirBooking[]>).result ?? [];
            ledStore.index('bookingId').getAll(booking.id).onsuccess = (lev) => {
              const existingLedger = (lev.target as IDBRequest<MusafirLedgerEntry[]>).result ?? [];
              const res = applyConfirm(booking, trip, tripBookings, existingLedger);
              if ('error' in res) {
                outcome = { ok: false, message: res.error ?? 'تعذّر التأكيد.' };
                return;
              }
              if ('alreadyDone' in res) {
                outcome = { ok: true, alreadyDone: true, message: 'تم تأكيد التحويل لهذا الحجز مسبقاً.', booking: res.booking };
                return;
              }
              trStore.put(res.updatedTrip);
              bkStore.put(res.updatedBooking);
              mnStore.put(res.manifest);
              audStore.put(res.audit);
              for (const le of res.newLedgerEntries) ledStore.put(le);
              for (const lo of res.ledgerOutboxItems) obStore.put(lo);
              outcome = { ok: true, message: 'تم تأكيد التحويل المالي وتثبيت الحجز نهائياً.', booking: res.updatedBooking };
            };
          };
        };
      };

      tx.oncomplete = () => resolve(outcome);
      tx.onerror = () => resolve({ ok: false, message: 'تعذّر تأكيد التحويل المالي محلياً.' });
    });
    if (!idbRes.ok || !idbRes.booking) return idbRes;
    confirmedBooking = idbRes.booking;
    alreadyDone = Boolean(idbRes.alreadyDone);
  }

  if (!alreadyDone && confirmedBooking) {
    void emitMusafirLifecycleNotification(
      buildMusafirLifecycleNotificationMeta({
        event: 'transfer_confirmed',
        booking: confirmedBooking,
        senderUid: actor.uid,
        senderName: actor.label,
      }),
    );
    if (!options?.skipCloudSync && isBrowser()) {
      await syncBookingPaymentLifecycleToCloud(confirmedBooking);
    }
  }

  return {
    ok: true,
    booking: confirmedBooking,
    message: alreadyDone
      ? 'تم تأكيد التحويل المالي لهذا الحجز مسبقاً.'
      : 'تم تأكيد التحويل المالي وتثبيت الحجز وإشعار الراكب بنجاح.',
  };
}

/**
 * Auto-cancels any awaiting_payment bookings whose deadline has passed without confirmed payment.
 * Releases seats / full charter locks, writes an audit log entry, avoids duplicate/phantom ledger entries,
 * and emits timeout notifications to both passenger and provider owner.
 */
export async function expireTimedOutMusafirBookings(
  nowIsoOverride?: string,
  options?: { skipCloudSync?: boolean },
): Promise<{ expiredCount: number; expiredBookingIds: string[] }> {
  const nowIso = nowIsoOverride || new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) return { expiredCount: 0, expiredBookingIds: [] };

  const db = await openMusafirDb();
  const expiredBookings: MusafirBooking[] = [];

  const isExpired = (b: MusafirBooking) =>
    b.status === 'awaiting_payment' &&
    b.paymentStatus !== 'confirmed' &&
    Boolean(b.paymentDeadlineAt) &&
    Number.isFinite(Date.parse(b.paymentDeadlineAt!)) &&
    nowMs >= Date.parse(b.paymentDeadlineAt!);

  const applyTimeout = (
    booking: MusafirBooking,
    trip: MusafirTrip,
    tripBookings: MusafirBooking[],
    existingLedger: MusafirLedgerEntry[],
  ) => {
    const updatedTrip = clone(trip);
    const activeParcels = tripBookings.filter(
      (b) =>
        b.id !== booking.id &&
        b.kind === 'parcel' &&
        b.status !== 'cancelled' &&
        b.status !== 'rejected' &&
        b.status !== 'cancelled_payment_timeout',
    ).length;

    if (booking.kind === 'parcel') {
      updatedTrip.parcelCount = activeParcels;
    } else if (booking.kind === 'full_vehicle') {
      if (updatedTrip.fullCharterBookingId === booking.id) {
        updatedTrip.fullCharterBookingId = undefined;
      }
      updatedTrip.seats = updatedTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id || s.status === 'charter_locked'
          ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
          : s,
      );
      updatedTrip.parcelCount = activeParcels;
    } else {
      updatedTrip.seats = updatedTrip.seats.map((s) =>
        s.reservedByBookingId === booking.id || booking.seatNumbers.includes(s.seatNumber)
          ? { ...s, status: 'available', reservedByBookingId: undefined, holdExpiresAt: undefined, channel: undefined }
          : s,
      );
    }
    updatedTrip.version = (trip.version ?? 1) + 1;
    updatedTrip.updatedAt = nowIso;

    const updatedBooking: MusafirBooking = {
      ...booking,
      status: 'cancelled_payment_timeout',
      paymentStatus: 'timed_out',
      cancelledReason: 'انتهت مهلة التحويل المالي دون تأكيد المكتب',
      syncState: 'pending_sync',
    };

    const nextBookings = tripBookings.map((b) => (b.id === booking.id ? updatedBooking : b));
    const manifest = buildManifestFromTripAndBookings(updatedTrip, nextBookings);

    const auditEntry: MusafirAuditLogEntry = {
      id: generateId('aud'),
      tripId: trip.id,
      bookingId: booking.id,
      action: 'booking_cancelled_payment_timeout',
      actorId: 'system_timeout',
      actorLabel: 'نظام المهلة التلقائي',
      summary: `إلغاء تلقائي للحجز (${booking.referenceCode}) لانتهاء مهلة التحويل المالي وتحرير المقاعد (${booking.seatNumbers.join('، ') || 'المركبة'}).`,
      metadata: {
        seatNumbers: booking.seatNumbers,
        seatsTotal: trip.totalSeats,
        preservedParcelsCount: activeParcels,
      },
      createdAt: nowIso,
    };

    // Only emit a reversal if a booking_charge actually existed — zero duplicate/phantom ledger entries!
    const hasExistingCharge = existingLedger.some((e) => e.entryType === 'booking_charge');
    const ownerUid = (booking.providerOwnerUid || trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
    const reversalEntries = hasExistingCharge
      ? buildBookingReversalLedgerEntries({
          booking,
          ownerUid,
          reasonLabel: 'انتهاء مهلة التحويل المالي',
          mode: 'cancel',
          existingEntries: existingLedger,
          actor: { uid: 'system_timeout', label: 'نظام المهلة التلقائي' },
          createdAtIso: nowIso,
        })
      : [];

    return { updatedTrip, updatedBooking, manifest, auditEntry, reversalEntries };
  };

  if (!db) {
    ensureMemorySeeded();
    const candidates = Array.from(memoryFallback.bookings.values()).filter(isExpired);
    for (const bk of candidates) {
      const trip = memoryFallback.trips.get(bk.tripId);
      if (!trip) continue;
      const tripBookings = Array.from(memoryFallback.bookings.values()).filter((b) => b.tripId === trip.id);
      const existingLedger = Array.from(memoryFallback.ledgerEntries.values()).filter((e) => e.bookingId === bk.id);
      const res = applyTimeout(bk, trip, tripBookings, existingLedger);
      memoryFallback.trips.set(res.updatedTrip.id, clone(res.updatedTrip));
      memoryFallback.bookings.set(res.updatedBooking.id, clone(res.updatedBooking));
      memoryFallback.manifests.set(res.manifest.tripId, clone(res.manifest));
      memoryFallback.auditLogs.set(res.auditEntry.id, clone(res.auditEntry));
      for (const rev of res.reversalEntries) {
        const exists = Array.from(memoryFallback.ledgerEntries.values()).some((x) => x.idempotencyKey === rev.idempotencyKey);
        if (!exists) memoryFallback.ledgerEntries.set(rev.id, clone(rev));
      }
      expiredBookings.push(res.updatedBooking);
    }
  } else {
    const allBookings = await getMusafirBookings();
    const candidates = allBookings.filter(isExpired);
    for (const bk of candidates) {
      const updated = await new Promise<MusafirBooking | null>((resolve) => {
        const tx = db.transaction(
          [STORE_TRIPS, STORE_BOOKINGS, STORE_MANIFESTS, STORE_AUDIT_LOGS, STORE_LEDGER_ENTRIES],
          'readwrite',
        );
        const bkStore = tx.objectStore(STORE_BOOKINGS);
        const trStore = tx.objectStore(STORE_TRIPS);
        const mnStore = tx.objectStore(STORE_MANIFESTS);
        const audStore = tx.objectStore(STORE_AUDIT_LOGS);
        const ledStore = tx.objectStore(STORE_LEDGER_ENTRIES);
        let resultBk: MusafirBooking | null = null;

        bkStore.get(bk.id).onsuccess = (ev) => {
          const fresh = (ev.target as IDBRequest<MusafirBooking | undefined>).result;
          if (!fresh || !isExpired(fresh)) return;
          trStore.get(fresh.tripId).onsuccess = (tev) => {
            const trip = (tev.target as IDBRequest<MusafirTrip | undefined>).result;
            if (!trip) return;
            bkStore.index('tripId').getAll(trip.id).onsuccess = (bev) => {
              const tripBookings = (bev.target as IDBRequest<MusafirBooking[]>).result ?? [];
              ledStore.index('bookingId').getAll(fresh.id).onsuccess = (lev) => {
                const existingLedger = (lev.target as IDBRequest<MusafirLedgerEntry[]>).result ?? [];
                const res = applyTimeout(fresh, trip, tripBookings, existingLedger);
                trStore.put(res.updatedTrip);
                bkStore.put(res.updatedBooking);
                mnStore.put(res.manifest);
                audStore.put(res.auditEntry);
                for (const rev of res.reversalEntries) ledStore.put(rev);
                resultBk = res.updatedBooking;
              };
            };
          };
        };

        tx.oncomplete = () => resolve(resultBk);
        tx.onerror = () => resolve(null);
      });
      if (updated) expiredBookings.push(updated);
    }
  }

  for (const expired of expiredBookings) {
    // Notify BOTH passenger and provider owner with deterministic IDs
    void emitMusafirLifecycleNotification(
      buildMusafirLifecycleNotificationMeta({
        event: 'booking_timeout',
        booking: expired,
        senderUid: 'system_timeout',
        senderName: 'منصة على وين',
        recipientOverride: 'passenger',
      }),
    );
    void emitMusafirLifecycleNotification(
      buildMusafirLifecycleNotificationMeta({
        event: 'booking_timeout',
        booking: expired,
        senderUid: 'system_timeout',
        senderName: 'منصة على وين',
        recipientOverride: 'provider',
      }),
    );
    if (!options?.skipCloudSync && isBrowser()) {
      await syncBookingPaymentLifecycleToCloud(expired);
    }
  }

  return {
    expiredCount: expiredBookings.length,
    expiredBookingIds: expiredBookings.map((b) => b.id),
  };
}

export type DeleteOrArchiveBookingResult = {
  ok: boolean;
  message: string;
  auditEntry?: MusafirAuditLogEntry;
};

export async function deleteOrArchiveMusafirBooking(
  bookingId: string,
  mode: 'delete' | 'archive',
  actor: MusafirActor,
): Promise<DeleteOrArchiveBookingResult> {
  const [bookings, trips] = await Promise.all([
    getMusafirBookings(),
    getMusafirTrips({ includeMockData: false, allowSeed: false }),
  ]);
  const booking = bookings.find((b) => b.id === bookingId);
  const nowIso = new Date().toISOString();

  if (!booking) {
    return { ok: false, message: 'الحجز غير موجود أو تم حذفه مسبقاً.' };
  }

  if (mode === 'delete' && booking.financials?.settlementStatus === 'settled') {
    return {
      ok: false,
      message: 'لا يمكن حذف حجز مقفل بتسوية مالية معتمدة نهائياً. يمكنك استخدام خيار «أرشفة / إلغاء».',
    };
  }

  const trip = trips.find((t) => t.id === booking.tripId);
  if (!trip) {
    return { ok: false, message: 'الرحلة المرتبطة بالحجز غير موجودة.' };
  }

  const updatedTrip = clone(trip);
  let restoredSeatsCount = 0;
  if (booking.kind === 'parcel') {
    updatedTrip.parcelCount = Math.max(0, Number(updatedTrip.parcelCount ?? 1) - 1);
  } else if (booking.kind === 'full_vehicle') {
    if (updatedTrip.fullCharterBookingId === booking.id) {
      updatedTrip.fullCharterBookingId = undefined;
    }
    updatedTrip.seats = updatedTrip.seats.map((s) => {
      if (s.reservedByBookingId === booking.id || s.status === 'charter_locked') {
        restoredSeatsCount += 1;
        return {
          ...s,
          status: 'available',
          reservedByBookingId: undefined,
          holdExpiresAt: undefined,
          genderLock: undefined,
          channel: undefined,
        };
      }
      return s;
    });
  } else {
    updatedTrip.seats = updatedTrip.seats.map((s) => {
      if (s.reservedByBookingId === booking.id) {
        restoredSeatsCount += 1;
        return {
          ...s,
          status: 'available',
          reservedByBookingId: undefined,
          holdExpiresAt: undefined,
          genderLock: undefined,
          channel: undefined,
        };
      }
      return s;
    });
  }
  updatedTrip.version = (trip.version ?? 1) + 1;
  updatedTrip.updatedAt = nowIso;

  const auditEntry: MusafirAuditLogEntry = {
    id: generateId('aud'),
    tripId: trip.id,
    bookingId: booking.id,
    action: mode === 'delete' ? 'booking_deleted' : 'booking_archived',
    actorId: actor.uid,
    actorLabel: actor.label,
    summary:
      mode === 'delete'
        ? `حذف نهائي للحجز (${booking.referenceCode}) وتحرير ${restoredSeatsCount} مقعد.`
        : `أرشفة / إلغاء الحجز (${booking.referenceCode}) وتحرير ${restoredSeatsCount} مقعد.`,
    createdAt: nowIso,
  };

  const outboxItem: MusafirOutboxItem = {
    opId: generateId('op'),
    idempotencyKey: `${booking.id}:${mode === 'delete' ? 'delete' : 'archive'}`,
    type: mode === 'delete' ? 'delete_booking' : 'cancel_booking',
    tripId: trip.id,
    bookingId: booking.id,
    expectedTripVersion: trip.version,
    channel: booking.channel,
    seatNumbers: booking.seatNumbers,
    bookingKind: booking.kind,
    payload: {
      referenceCode: booking.referenceCode,
      kind: booking.kind,
      mode,
    },
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const db = await openMusafirDb();
  if (!db) {
    ensureMemorySeeded();
    memoryFallback.trips.set(updatedTrip.id, clone(updatedTrip));
    if (mode === 'delete') {
      memoryFallback.bookings.delete(booking.id);
    } else {
      memoryFallback.bookings.set(booking.id, { ...booking, status: 'cancelled', syncState: 'pending_sync' });
    }
    memoryFallback.auditLogs.set(auditEntry.id, clone(auditEntry));
    memoryFallback.outbox.set(outboxItem.opId, clone(outboxItem));
  } else {
    const tx = db.transaction([STORE_TRIPS, STORE_BOOKINGS, STORE_AUDIT_LOGS, STORE_OUTBOX], 'readwrite');
    tx.objectStore(STORE_TRIPS).put(clone(updatedTrip));
    if (mode === 'delete') {
      tx.objectStore(STORE_BOOKINGS).delete(booking.id);
    } else {
      tx.objectStore(STORE_BOOKINGS).put({ ...booking, status: 'cancelled', syncState: 'pending_sync' });
    }
    tx.objectStore(STORE_AUDIT_LOGS).put(clone(auditEntry));
    tx.objectStore(STORE_OUTBOX).put(clone(outboxItem));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  try {
    await recordMusafirAuditLog(auditEntry);
  } catch {
    // ignore
  }

  return {
    ok: true,
    message: mode === 'delete' ? 'تم حذف الحجز بنجاح وتحرير المقاعد.' : 'تم أرشفة وإلغاء الحجز بنجاح.',
    auditEntry,
  };
}





