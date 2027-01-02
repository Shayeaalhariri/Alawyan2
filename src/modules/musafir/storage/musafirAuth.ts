import type { User } from 'firebase/auth';
import type {
  BookingKind,
  BookingModel,
  BookingPaymentStatus,
  BookingStatus,
  CurrencyCode,
  CustomerType,
  MusafirBankAccount,
  MusafirBooking,
  MusafirCityId,
  MusafirFinancials,
  MusafirInquiryMessage,
  MusafirLedgerEntry,
  MusafirPassengerInfo,
  MusafirProvider,
  MusafirSeat,
  MusafirShipmentDetails,
  MusafirTravelDocumentMeta,
  MusafirTrip,
  ProviderAuthLinkMode,
  ProviderLinkStatus,
  RequiredDocumentType,
  TravelDocumentType,
  VehicleCategory,
} from '../types/musafir';
import { getCityNameAr } from '../data/mockMusafirData';
import { resolveCommissionSpec } from '../utils/musafirFinance';

export const MUSAFIR_AUTH_APP_NAME = 'musafir-provider-auth';
export const MUSAFIR_SANDBOX_STORAGE_KEY = 'alawayn_musafir_sandbox_mode_v1';
export const MUSAFIR_PROVIDER_SESSION_MODE_KEY = 'alawayn_musafir_provider_auth_mode_v1';
const PHONE_AUTH_DOMAIN = 'phone.alawayn.app';

export function isRealFirebaseProviderMode(mode: ProviderAuthLinkMode): boolean {
  return mode === 'firebase_auth';
}

export function normalizeMusafirPhone(rawPhone: string): string {
  const cleaned = rawPhone
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .replace(/[\s\-()./٫٬]/g, '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  if (!cleaned) return '';
  if (/^0096707[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(6)}`;
  }
  if (/^\+96707[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(5)}`;
  }
  if (/^96707[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(4)}`;
  }
  if (cleaned.startsWith('00')) {
    return `+${cleaned.slice(2)}`;
  }
  if (/^07[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(1)}`;
  }
  if (/^7[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned}`;
  }
  if (/^9677[0-9]{8}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^[1-9][0-9]{6,14}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export function musafirPhoneToAuthEmail(rawPhone: string): string {
  const normalized = normalizeMusafirPhone(rawPhone);
  const digits = normalized.replace(/[^0-9]/g, '');
  if (!/^[0-9]{7,15}$/.test(digits)) {
    throw new Error('يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً).');
  }
  return `phone_${digits}@${PHONE_AUTH_DOMAIN}`;
}

export function tryMusafirPhoneToAuthEmail(rawPhone: string): string | null {
  try {
    return musafirPhoneToAuthEmail(rawPhone);
  } catch {
    return null;
  }
}

export function extractPhoneFromMusafirEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const match = /^phone_([0-9]{7,15})@phone\.alawayn\.app$/i.exec(email.trim());
  return match ? `+${match[1]}` : null;
}

/**
 * Pure decision helper determining whether mockMusafirData.ts trips should be shown.
 * - Hidden automatically in production mode unless sandbox is explicitly toggled on.
 * - Hidden automatically whenever at least one real trip exists (cloud or user-created local).
 */
export function shouldShowMockMusafirTrips(params: {
  isProduction: boolean;
  hasRealTrips: boolean;
  sandboxExplicitlyEnabled: boolean;
  autoMockSuppressed?: boolean;
}): boolean {
  if (params.hasRealTrips) return false;
  if (params.sandboxExplicitlyEnabled) return true;
  if (params.autoMockSuppressed) return false;
  return !params.isProduction;
}

const MUSAFIR_HIDE_MOCK_STORAGE_KEY = 'alawayn_musafir_hide_mock_v1';

export function readMusafirHideMockFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUSAFIR_HIDE_MOCK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistMusafirHideMockFlag(hidden: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (hidden) {
      window.localStorage.setItem(MUSAFIR_HIDE_MOCK_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(MUSAFIR_HIDE_MOCK_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function isMusafirProductionEnv(): boolean {
  try {
    return Boolean(import.meta.env?.PROD);
  } catch {
    return false;
  }
}

export function readMusafirSandboxFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUSAFIR_SANDBOX_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistMusafirSandboxFlag(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(MUSAFIR_SANDBOX_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(MUSAFIR_SANDBOX_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function formatMusafirAuthErrorAr(error: unknown): string {
  const errObj = (error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${msg}`.toLowerCase();

  if (
    combined.includes('invalid-credential') ||
    combined.includes('wrong-password') ||
    combined.includes('user-not-found') ||
    combined.includes('invalid-login-credentials')
  ) {
    return 'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني / رقم الهاتف وكلمة المرور.';
  }
  if (combined.includes('invalid-email')) {
    return 'صيغة البريد الإلكتروني غير صحيحة.';
  }
  if (combined.includes('too-many-requests')) {
    return 'تم إيقاف المحاولات مؤقتاً بسبب تكرار المحاولات الخاطئة. انتظر قليلاً ثم أعد المحاولة.';
  }
  if (combined.includes('user-disabled')) {
    return 'تم تعطيل حساب المزوّد هذا من إدارة المشروع.';
  }
  if (
    combined.includes('operation-not-allowed') ||
    combined.includes('password_login_disabled') ||
    combined.includes('admin-restricted-operation')
  ) {
    return 'مزوّد تسجيل الدخول (Email/Password) غير مفعّل بعد في إعدادات Firebase Authentication. فعّله من لوحة تحكم Firebase -> Authentication -> Sign-in method.';
  }
  if (combined.includes('network-request-failed')) {
    return 'تعذّر الاتصال بخوادم المصادقة. تحقّق من اتصال الإنترنت وحاول مرة أخرى.';
  }
  if (msg.includes('رقم هاتف صحيح')) {
    return msg;
  }
  return `تعذّر تسجيل دخول المزوّد (${code || 'خطأ غير متوقع'}).`;
}

export interface ProviderMatchResult {
  provider: MusafirProvider | null;
  matchedBy: 'ownerUid' | 'authEmail' | 'phone' | null;
}

/**
 * Strictly matches an authenticated Firebase user to a single Musafir provider record.
 * Prioritizes exact ownerUid match; falls back to authEmail or phone-derived credential
 * only for firebase_auth providers that are either unlinked or match the same UID.
 */
export function matchProviderForFirebaseUser(
  providers: MusafirProvider[],
  user: { uid: string; email?: string | null },
): ProviderMatchResult {
  const cleanUid = user.uid.trim();
  const byUid = providers.find((p) => p.ownerUid.trim() === cleanUid);
  if (byUid) {
    return { provider: byUid, matchedBy: 'ownerUid' };
  }
  const cleanEmail = user.email?.trim().toLowerCase();
  if (cleanEmail) {
    const byEmail = providers.find(
      (p) =>
        isRealFirebaseProviderMode(p.authLinkMode) &&
        (!isLinkedProviderOwnerUid(p.ownerUid) || p.ownerUid.trim() === cleanUid) &&
        Boolean(p.authEmail) &&
        p.authEmail!.trim().toLowerCase() === cleanEmail,
    );
    if (byEmail) {
      return { provider: byEmail, matchedBy: 'authEmail' };
    }

    const emailPhone = extractPhoneFromMusafirEmail(cleanEmail);
    if (emailPhone) {
      const normalizedEmailPhone = normalizeMusafirPhone(emailPhone);
      const byPhone = providers.find(
        (p) =>
          isRealFirebaseProviderMode(p.authLinkMode) &&
          (!isLinkedProviderOwnerUid(p.ownerUid) || p.ownerUid.trim() === cleanUid) &&
          Boolean(normalizeMusafirPhone(p.phone)) &&
          normalizeMusafirPhone(p.phone) === normalizedEmailPhone,
      );
      if (byPhone) {
        return { provider: byPhone, matchedBy: 'phone' };
      }
    }
  }
  return { provider: null, matchedBy: null };
}

/**
 * Matches a trip to a provider across cloud & local shapes without ever excluding
 * trips due to pending_link, isActive === false, or phone/ID format differences,
 * while preserving strict isolation when distinct linked ownerUids are present.
 */
export function doesTripBelongToProvider(
  trip: {
    providerId?: string;
    providerOwnerUid?: string;
    provider?: { id?: string; ownerUid?: string; phone?: string };
  },
  provider: Pick<MusafirProvider, 'id' | 'ownerUid' | 'phone'>,
): boolean {
  const provId = provider.id.trim();
  const provOwnerUid = provider.ownerUid.trim();
  const provPhone = normalizeMusafirPhone(provider.phone || '');

  const tripTopOwnerUid = (trip.providerOwnerUid ?? '').trim();
  const tripNestedOwnerUid = (trip.provider?.ownerUid ?? '').trim();
  const resolvedTripOwnerUid = tripTopOwnerUid || tripNestedOwnerUid;
  const tripProviderId = (trip.providerId ?? '').trim();
  const tripNestedProviderId = (trip.provider?.id ?? '').trim();
  const tripPhone = normalizeMusafirPhone(trip.provider?.phone ?? '');

  // Strict cross-tenant guard when both sides carry distinct linked UIDs
  if (
    isLinkedProviderOwnerUid(provOwnerUid) &&
    isLinkedProviderOwnerUid(resolvedTripOwnerUid) &&
    provOwnerUid !== resolvedTripOwnerUid
  ) {
    return false;
  }

  if (
    provOwnerUid &&
    ((tripTopOwnerUid && tripTopOwnerUid === provOwnerUid) ||
      (tripNestedOwnerUid && tripNestedOwnerUid === provOwnerUid))
  ) {
    return true;
  }

  if (
    provId &&
    ((tripProviderId && tripProviderId === provId) ||
      (tripNestedProviderId && tripNestedProviderId === provId))
  ) {
    return true;
  }

  if (provPhone && tripPhone && provPhone === tripPhone) {
    return true;
  }

  return false;
}

/**
 * Matches a booking to a provider across providerOwnerUid, providerId, or owned trip IDs,
 * without excluding records due to pending_link or isActive state.
 */
export type BookingProviderMatchReason = 'match' | 'owner_uid_mismatch' | 'unrelated';

/**
 * Classifies whether a booking belongs to a provider and explains mismatch
 * for diagnostic display without weakening cross-office isolation.
 */
export function classifyBookingProviderMatch(
  booking: {
    tripId?: string;
    providerId?: string;
    providerOwnerUid?: string;
  },
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
  providerTripIds?: Set<string>,
): BookingProviderMatchReason {
  const provId = provider.id.trim();
  const provOwnerUid = provider.ownerUid.trim();
  const bookingOwnerUid = (booking.providerOwnerUid ?? '').trim();
  const bookingProviderId = (booking.providerId ?? '').trim();

  const matchesByTrip = Boolean(providerTripIds && booking.tripId && providerTripIds.has(booking.tripId));
  const matchesByProviderId = Boolean(provId && bookingProviderId && bookingProviderId === provId);
  const matchesByOwner = Boolean(provOwnerUid && bookingOwnerUid && bookingOwnerUid === provOwnerUid);

  if (
    isLinkedProviderOwnerUid(provOwnerUid) &&
    isLinkedProviderOwnerUid(bookingOwnerUid) &&
    provOwnerUid !== bookingOwnerUid
  ) {
    return matchesByTrip || matchesByProviderId ? 'owner_uid_mismatch' : 'unrelated';
  }

  if (matchesByOwner || matchesByProviderId || matchesByTrip) {
    return 'match';
  }
  return 'unrelated';
}

export function doesBookingBelongToProvider(
  booking: {
    tripId?: string;
    providerId?: string;
    providerOwnerUid?: string;
  },
  provider: Pick<MusafirProvider, 'id' | 'ownerUid'>,
  providerTripIds?: Set<string>,
): boolean {
  return classifyBookingProviderMatch(booking, provider, providerTripIds) === 'match';
}

function inferProviderTypeFromVehicleCategory(
  category?: unknown,
): MusafirProvider['providerType'] {
  if (category === 'sedan' || category === 'suv_4wd') return 'private_car';
  if (category === 'minibus_coaster' || category === 'van_hiace') return 'personal_bus';
  return 'agency';
}

async function getIsolatedProviderAuth() {
  const [{ getApps, initializeApp }, authMod, configMod] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('../../../../firebase-applet-config.json'),
  ]);
  const existing = getApps().find((a) => a.name === MUSAFIR_AUTH_APP_NAME);
  const providerApp = existing ?? initializeApp(configMod.default, MUSAFIR_AUTH_APP_NAME);
  const providerAuth = authMod.getAuth(providerApp);
  providerAuth.languageCode = 'ar';
  return { providerApp, providerAuth, authMod, config: configMod.default };
}

let cachedProviderDb: unknown = null;

export async function getIsolatedProviderFirestore() {
  const [{ providerApp, providerAuth, config }, firestoreMod] = await Promise.all([
    getIsolatedProviderAuth(),
    import('firebase/firestore'),
  ]);
  let providerDb: ReturnType<typeof firestoreMod.getFirestore>;
  if (cachedProviderDb) {
    providerDb = cachedProviderDb as ReturnType<typeof firestoreMod.getFirestore>;
  } else {
    try {
      providerDb = firestoreMod.initializeFirestore(
        providerApp,
        {
          experimentalAutoDetectLongPolling: true,
          experimentalLongPollingOptions: { timeoutSeconds: 20 },
          ignoreUndefinedProperties: true,
        },
        config.firestoreDatabaseId,
      );
    } catch {
      providerDb = firestoreMod.getFirestore(providerApp, config.firestoreDatabaseId);
    }
    cachedProviderDb = providerDb;
  }
  return { providerDb, providerAuth, firestoreMod };
}

export async function signInMusafirProviderWithEmail(
  email: string,
  password: string,
): Promise<{ ok: true; user: User } | { ok: false; message: string }> {
  const cleanEmail = email.trim();
  if (!cleanEmail || !password) {
    return { ok: false, message: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.' };
  }
  try {
    const { providerAuth, authMod } = await getIsolatedProviderAuth();
    const cred = await authMod.signInWithEmailAndPassword(providerAuth, cleanEmail, password);
    return { ok: true, user: cred.user };
  } catch (err) {
    return { ok: false, message: formatMusafirAuthErrorAr(err) };
  }
}

export async function signInMusafirProviderWithPhone(
  phone: string,
  password: string,
): Promise<{ ok: true; user: User } | { ok: false; message: string }> {
  if (!phone.trim() || !password) {
    return { ok: false, message: 'يرجى إدخال رقم الهاتف وكلمة السر أو رقم السر.' };
  }
  try {
    const syntheticEmail = musafirPhoneToAuthEmail(phone);
    const { providerAuth, authMod } = await getIsolatedProviderAuth();
    const cred = await authMod.signInWithEmailAndPassword(providerAuth, syntheticEmail, password);
    return { ok: true, user: cred.user };
  } catch (err) {
    return { ok: false, message: formatMusafirAuthErrorAr(err) };
  }
}

export async function signOutMusafirProvider(): Promise<void> {
  try {
    const { providerAuth, authMod } = await getIsolatedProviderAuth();
    await authMod.signOut(providerAuth);
  } catch {
    // Best-effort isolated sign out; never touches main app auth
  }
}

export function subscribeMusafirProviderAuth(
  onChange: (user: User | null) => void,
): () => void {
  if (typeof window === 'undefined') {
    onChange(null);
    return () => {};
  }
  let cancelled = false;
  let unsubscribe = () => {};

  void getIsolatedProviderAuth()
    .then(({ providerAuth, authMod }) => {
      if (cancelled) return;
      unsubscribe = authMod.onAuthStateChanged(providerAuth, (user) => {
        if (!cancelled) onChange(user);
      });
    })
    .catch(() => {
      if (!cancelled) onChange(null);
    });

  return () => {
    cancelled = true;
    unsubscribe();
  };
}

export type PublishCloudTripResult =
  | {
      ok: true;
      ownerUid: string;
      providerId: string;
    }
  | {
      ok: false;
      code:
        | 'OWNER_UID_MISMATCH'
        | 'VALIDATION_ERROR'
        | 'PERMISSION_DENIED'
        | 'NETWORK_UNAVAILABLE';
      message: string;
    };

const VALID_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const VALID_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const VALID_VEHICLE_CATEGORIES = new Set<VehicleCategory>([
  'sedan',
  'suv_4wd',
  'van_hiace',
  'minibus_coaster',
  'coach_bus',
]);
const VALID_BOOKING_MODELS = new Set<BookingModel>([
  'seat_fixed',
  'seat_negotiable',
  'full_vehicle_fixed',
  'full_vehicle_negotiable',
  'parcel_plus_seat',
]);
const VALID_CURRENCIES = new Set<CurrencyCode>(['YER', 'SAR', 'USD']);

/**
 * Builds the exact Firestore `musafirTrips` document payload conforming strictly to
 * `isValidMusafirTrip` in `firestore.rules` (all 19 required keys and only allowed optional keys).
 */
export function buildCloudMusafirTripPayload(
  trip: MusafirTrip,
  timestampValue: unknown,
): Record<string, unknown> {
  const ownerUid = (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
  const providerId = trip.providerId.trim();
  const seatsTotal = Math.max(1, Math.min(80, Math.floor(Number(trip.totalSeats) || trip.seats.length || 1)));
  const cleanSeats = (Array.isArray(trip.seats) ? trip.seats : []).slice(0, 80).map((s, idx) => {
    const cleanSeat: Record<string, unknown> = {
      seatNumber: String(s.seatNumber || `S${idx + 1}`),
      row: Math.max(1, Math.floor(Number(s.row) || Math.floor(idx / 4) + 1)),
      col: Math.max(1, Math.floor(Number(s.col) || (idx % 4) + 1)),
      status: s.status || 'available',
    };
    if (typeof s.reservedByBookingId === 'string' && s.reservedByBookingId.trim()) {
      cleanSeat.reservedByBookingId = s.reservedByBookingId.trim();
    }
    if (typeof s.channel === 'string' && s.channel) {
      cleanSeat.channel = s.channel;
    }
    return cleanSeat;
  });
  const seatsAvailable = Math.max(
    0,
    Math.min(seatsTotal, cleanSeats.filter((s) => s.status === 'available').length),
  );
  const spec = resolveCommissionSpec(trip);
  const commissionRate = Math.max(0, Math.min(0.5, spec.legacyRate));
  const isPublished = (trip.publicationStatus ?? 'published') === 'published';

  const payload: Record<string, unknown> = {
    id: trip.id.trim(),
    ownerUid,
    providerId,
    providerName: (trip.provider?.name || 'مزوّد مسافر').trim().slice(0, 120),
    originCityId: trip.originCityId.trim(),
    destinationCityId: trip.destinationCityId.trim(),
    departureDate: trip.departureDate.trim(),
    departureTime: trip.departureTime.trim(),
    vehicleCategory: VALID_VEHICLE_CATEGORIES.has(trip.vehicleCategory)
      ? trip.vehicleCategory
      : 'coach_bus',
    vehicleModelLabel: (trip.vehicleModelLabel || 'مركبة مسافر').trim().slice(0, 120),
    plateNumber: (trip.plateNumber || 'غير محددة').trim().slice(0, 40),
    bookingModel: VALID_BOOKING_MODELS.has(trip.bookingModel) ? trip.bookingModel : 'seat_fixed',
    currency: VALID_CURRENCIES.has(trip.currency) ? trip.currency : 'YER',
    seatPrice: Math.max(0, Math.min(10000000, Number(trip.seatPrice) || 0)),
    commissionRate,
    seatsTotal,
    seatsAvailable,
    seats: cleanSeats,
    allowFullCharter: Boolean(trip.allowFullCharter),
    supportsParcels: Boolean(trip.supportsParcels),
    parcelCount: Math.max(0, Math.min(1000, Math.floor(Number(trip.parcelCount) || 0))),
    isPublished,
    version: Math.max(1, Math.floor(Number(trip.version) || 1)),
    createdAt: timestampValue,
    updatedAt: timestampValue,
  };

  if (
    typeof trip.fullCharterPrice === 'number' &&
    Number.isFinite(trip.fullCharterPrice) &&
    trip.fullCharterPrice >= 0
  ) {
    payload.fullCharterPrice = Math.min(100000000, trip.fullCharterPrice);
  }
  if (
    typeof trip.fullCharterBookingId === 'string' &&
    VALID_ID_RE.test(trip.fullCharterBookingId.trim())
  ) {
    payload.fullCharterBookingId = trip.fullCharterBookingId.trim();
  }

  return payload;
}

/**
 * Publishes a created trip directly to Firestore `musafirTrips/{tripId}` using either:
 * - the isolated provider Firebase session (when signed in as the owning provider), or
 * - the primary Firebase session (when signed in as verified Admin or owning provider).
 * Strictly validates `providerOwnerUid` consistency and confirms the server write before succeeding.
 */
export async function publishMusafirTripToCloud(
  trip: MusafirTrip,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  const tripOwnerUid = (trip.providerOwnerUid ?? '').trim();
  const nestedOwnerUid = (trip.provider?.ownerUid ?? '').trim();
  const expectedOwnerUid = (options?.expectedOwnerUid ?? '').trim();
  const effectiveOwnerUid = tripOwnerUid || nestedOwnerUid;

  if (
    (tripOwnerUid && nestedOwnerUid && tripOwnerUid !== nestedOwnerUid) ||
    (expectedOwnerUid && effectiveOwnerUid !== expectedOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'تعذّر رفع الرحلة: معرّف المالك (providerOwnerUid) في الرحلة لا يطابق حساب المكتب المربوط.',
    };
  }

  if (!isLinkedProviderOwnerUid(effectiveOwnerUid)) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'تعذّر رفع الرحلة إلى السحابة: المكتب غير مكتمل الربط (providerOwnerUid مفقود أو pending_link). اربط حساب المكتب أولاً.',
    };
  }

  if (
    !VALID_ID_RE.test(trip.id.trim()) ||
    !VALID_ID_RE.test(trip.providerId.trim()) ||
    !VALID_DATE_RE.test(trip.departureDate.trim()) ||
    trip.departureTime.trim().length < 4 ||
    trip.departureTime.trim().length > 8
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'تعذّر رفع الرحلة: صيغة المعرّف أو تاريخ/وقت الانطلاق غير متوافقة مع قواعد السحابة.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'الجهاز غير متصل بالإنترنت — تعذّر رفع الرحلة إلى السحابة.',
    };
  }

  try {
    const [{ db, auth }, providerCtx, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      getIsolatedProviderFirestore(),
      import('firebase/firestore'),
    ]);

    const useIsolatedProviderClient =
      providerCtx.providerAuth.currentUser?.uid?.trim() === effectiveOwnerUid;

    let targetDb = db;
    if (useIsolatedProviderClient) {
      targetDb = providerCtx.providerDb;
    } else {
      if (!auth?.currentUser) {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message:
            'تعذّر رفع الرحلة إلى السحابة: يلزم تسجيل دخول المسؤول (Admin) أو دخول المكتب المالك برقم الهاتف.',
        };
      }
      const primaryUid = auth.currentUser.uid.trim();
      if (primaryUid !== effectiveOwnerUid) {
        const adminSession = await resolveVerifiedMusafirAdminSession();
        if (!adminSession.isAdmin) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            message:
              'تعذّر رفع الرحلة: الجلسة الحالية ليست مسؤولاً (Admin) ولا تطابق معرّف المكتب المالك (providerOwnerUid).',
          };
        }
      }
    }

    const tripRef = firestore.doc(targetDb, 'musafirTrips', trip.id.trim());
    const payload = buildCloudMusafirTripPayload(
      {
        ...trip,
        providerOwnerUid: effectiveOwnerUid,
        provider: {
          ...trip.provider,
          ownerUid: effectiveOwnerUid,
        },
      },
      firestore.serverTimestamp(),
    );

    await firestore.setDoc(tripRef, payload);

    // Confirm server commit and verify ownerUid/providerId consistency in cloud storage
    try {
      const serverSnap = await firestore.getDocFromServer(tripRef);
      if (!serverSnap.exists()) {
        return {
          ok: false,
          code: 'NETWORK_UNAVAILABLE',
          message: 'لم يتم تأكيد حفظ الرحلة على خادم Firestore بعد.',
        };
      }
      const serverData = serverSnap.data() as Record<string, unknown>;
      const cloudOwner = String(serverData.ownerUid ?? '').trim();
      const cloudProvId = String(serverData.providerId ?? '').trim();
      if (cloudOwner !== effectiveOwnerUid || cloudProvId !== trip.providerId.trim()) {
        return {
          ok: false,
          code: 'OWNER_UID_MISMATCH',
          message:
            'تحذير أمني: بيانات المالك (providerOwnerUid) المحفوظة سحابياً لا تطابق المكتب المربوط.',
        };
      }
    } catch (verifyErr) {
      const verifyMsg =
        verifyErr instanceof Error ? verifyErr.message.toLowerCase() : String(verifyErr).toLowerCase();
      if (
        verifyMsg.includes('offline') ||
        verifyMsg.includes('unavailable') ||
        verifyMsg.includes('could not reach') ||
        verifyMsg.includes('network')
      ) {
        return {
          ok: false,
          code: 'NETWORK_UNAVAILABLE',
          message: 'تعذّر تأكيد رفع الرحلة على خادم Firestore (الجهاز غير متصل بالشبكة أو الخادم غير متاح).',
        };
      }
      throw verifyErr;
    }

    return {
      ok: true,
      ownerUid: effectiveOwnerUid,
      providerId: trip.providerId.trim(),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message:
          'رفضت قواعد السحابة (firestore.rules) رفع الرحلة — تأكد من صلاحية المسؤول أو تطابق حساب المكتب المالك (providerOwnerUid) واكتمال الحقول.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `تعذّر رفع الرحلة إلى السحابة (${raw || 'خطأ شبكة أو خادم'}).`,
    };
  }
}

/**
 * Verifies live `musafir-provider-auth` session ownership in the browser when acting
 * on behalf of a Firebase-linked provider (`!isAdmin`).
 */
export async function checkIsolatedProviderSessionOwnership(
  expectedOwnerUid: string,
  options?: { isAdmin?: boolean },
): Promise<
  | { ok: true; via: 'admin' | 'isolated_provider_auth' | 'headless_node' }
  | { ok: false; code: 'OWNER_UID_MISMATCH' | 'PERMISSION_DENIED'; message: string }
> {
  if (options?.isAdmin) {
    return { ok: true, via: 'admin' };
  }
  const cleanExpected = expectedOwnerUid.trim();
  if (typeof window === 'undefined') {
    return { ok: true, via: 'headless_node' };
  }
  try {
    const { providerAuth } = await getIsolatedProviderAuth();
    const isolatedUid = providerAuth.currentUser?.uid?.trim() ?? '';
    if (!isolatedUid) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message:
          'جلسة المزوّد (musafir-provider-auth) غير نشطة — يرجى تسجيل الدخول بحساب المزوّد المربوط لتنفيذ هذا التعديل.',
      };
    }
    if (isolatedUid !== cleanExpected) {
      return {
        ok: false,
        code: 'OWNER_UID_MISMATCH',
        message:
          'فشل التحقق الأمني: الجلسة المسجّلة في musafir-provider-auth لا تطابق معرّف المالك (providerOwnerUid) لهذه الرحلة.',
      };
    }
    return { ok: true, via: 'isolated_provider_auth' };
  } catch {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      message: 'تعذّر التحقق من جلسة المصادقة المعزولة للمزوّد.',
    };
  }
}

async function resolveTripCloudWriteContext(effectiveOwnerUid: string): Promise<
  | {
      ok: true;
      targetDb: Awaited<ReturnType<typeof getIsolatedProviderFirestore>>['providerDb'];
      firestore: Awaited<ReturnType<typeof getIsolatedProviderFirestore>>['firestoreMod'];
    }
  | {
      ok: false;
      code: 'PERMISSION_DENIED' | 'OWNER_UID_MISMATCH';
      message: string;
    }
> {
  const [{ db, auth }, providerCtx, firestore] = await Promise.all([
    import('../../../lib/firebase'),
    getIsolatedProviderFirestore(),
    import('firebase/firestore'),
  ]);

  const isolatedUid = providerCtx.providerAuth.currentUser?.uid?.trim() ?? '';
  if (isolatedUid && isolatedUid === effectiveOwnerUid) {
    return { ok: true, targetDb: providerCtx.providerDb, firestore };
  }

  if (auth?.currentUser) {
    const primaryUid = auth.currentUser.uid.trim();
    if (primaryUid === effectiveOwnerUid) {
      return { ok: true, targetDb: db, firestore };
    }
    const adminSession = await resolveVerifiedMusafirAdminSession();
    if (adminSession.isAdmin) {
      return { ok: true, targetDb: db, firestore };
    }
  }

  if (isolatedUid && isolatedUid !== effectiveOwnerUid) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'رفض العملية: حساب المزوّد المسجّل في musafir-provider-auth لا يطابق معرّف المالك (providerOwnerUid) للرحلة.',
    };
  }

  return {
    ok: false,
    code: 'PERMISSION_DENIED',
    message:
      'يتطلب تنفيذ العملية على السحابة جلسة مسؤول (Admin) أو جلسة المزوّد المالك (musafir-provider-auth).',
  };
}

/**
 * Updates an existing trip document in `musafirTrips/{tripId}` preserving immutable `createdAt`,
 * validating `providerOwnerUid` consistency, and confirming server persistence.
 */
export async function updateMusafirTripInCloud(
  trip: MusafirTrip,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  const tripOwnerUid = (trip.providerOwnerUid ?? '').trim();
  const nestedOwnerUid = (trip.provider?.ownerUid ?? '').trim();
  const expectedOwnerUid = (options?.expectedOwnerUid ?? '').trim();
  const effectiveOwnerUid = tripOwnerUid || nestedOwnerUid;

  if (
    (tripOwnerUid && nestedOwnerUid && tripOwnerUid !== nestedOwnerUid) ||
    (expectedOwnerUid && effectiveOwnerUid !== expectedOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message: 'تعذّر تحديث الرحلة: عدم تطابق معرّف المالك (providerOwnerUid).',
    };
  }

  if (!isLinkedProviderOwnerUid(effectiveOwnerUid)) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message: 'تعذّر التحديث السحابي: حساب المكتب غير مربوط بمالك موثّق (providerOwnerUid).',
    };
  }

  if (
    !VALID_ID_RE.test(trip.id.trim()) ||
    !VALID_ID_RE.test(trip.providerId.trim()) ||
    !VALID_DATE_RE.test(trip.departureDate.trim()) ||
    trip.departureTime.trim().length < 4 ||
    trip.departureTime.trim().length > 8
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'بيانات المسار أو الموعد غير صالحة للمزامنة السحابية.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'الجهاز غير متصل بالإنترنت — حُفظ تعديل الرحلة محلياً في Outbox.',
    };
  }

  try {
    const ctx = await resolveTripCloudWriteContext(effectiveOwnerUid);
    if (!ctx.ok) {
      return { ok: false, code: ctx.code, message: ctx.message };
    }

    const { targetDb, firestore } = ctx;
    const tripRef = firestore.doc(targetDb, 'musafirTrips', trip.id.trim());
    let serverSnap;
    try {
      serverSnap = await firestore.getDocFromServer(tripRef);
    } catch {
      return {
        ok: false,
        code: 'NETWORK_UNAVAILABLE',
        message: 'تعذّر الوصول إلى خادم Firestore لتأكيد تعديل الرحلة.',
      };
    }

    if (!serverSnap.exists()) {
      return publishMusafirTripToCloud(trip, { expectedOwnerUid: effectiveOwnerUid });
    }

    const existingServer = serverSnap.data() as Record<string, unknown>;
    if (String(existingServer.ownerUid ?? '').trim() !== effectiveOwnerUid) {
      return {
        ok: false,
        code: 'OWNER_UID_MISMATCH',
        message: 'رفض التعديل: معرّف المالك على الخادم لا يطابق معرّف المكتب المربوط.',
      };
    }

    const nextServerVersion = Math.max(
      Number(existingServer.version ?? 1) + 1,
      Math.max(1, Math.floor(Number(trip.version) || 1)),
    );
    const fullPayload = buildCloudMusafirTripPayload(
      {
        ...trip,
        version: nextServerVersion,
        providerOwnerUid: effectiveOwnerUid,
        provider: {
          ...trip.provider,
          ownerUid: effectiveOwnerUid,
        },
      },
      firestore.serverTimestamp(),
    );

    // Preserve immutable server `createdAt` per firestore.rules update policy
    delete fullPayload.createdAt;
    if (fullPayload.fullCharterBookingId === undefined && existingServer.fullCharterBookingId === undefined) {
      delete fullPayload.fullCharterBookingId;
    }

    await firestore.updateDoc(tripRef, fullPayload);

    return {
      ok: true,
      ownerUid: effectiveOwnerUid,
      providerId: trip.providerId.trim(),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'رفضت قواعد السحابة تحديث الرحلة — تحقّق من صلاحية المالك أو المسؤول.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `تعذّر تحديث الرحلة سحابياً (${raw || 'خطأ شبكة'}).`,
    };
  }
}

export async function setMusafirTripPublishedInCloud(
  trip: MusafirTrip,
  isPublished: boolean,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  return updateMusafirTripInCloud(
    {
      ...trip,
      publicationStatus: isPublished ? 'published' : 'paused',
    },
    options,
  );
}

export async function deleteMusafirTripFromCloud(
  trip: MusafirTrip,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  const tripOwnerUid = (trip.providerOwnerUid ?? '').trim();
  const nestedOwnerUid = (trip.provider?.ownerUid ?? '').trim();
  const expectedOwnerUid = (options?.expectedOwnerUid ?? '').trim();
  const effectiveOwnerUid = tripOwnerUid || nestedOwnerUid;

  if (
    (tripOwnerUid && nestedOwnerUid && tripOwnerUid !== nestedOwnerUid) ||
    (expectedOwnerUid && effectiveOwnerUid !== expectedOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message: 'تعذّر حذف الرحلة سحابياً: عدم تطابق معرّف المالك (providerOwnerUid).',
    };
  }

  if (!isLinkedProviderOwnerUid(effectiveOwnerUid)) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message: 'معرّف المالك (providerOwnerUid) غير مربوط للحذف السحابي.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'الجهاز غير متصل بالإنترنت — حُذف محلياً وستُستكمل إزالة النسخة السحابية عبر Outbox.',
    };
  }

  try {
    const ctx = await resolveTripCloudWriteContext(effectiveOwnerUid);
    if (!ctx.ok) {
      return { ok: false, code: ctx.code, message: ctx.message };
    }
    const { targetDb, firestore } = ctx;
    const tripRef = firestore.doc(targetDb, 'musafirTrips', trip.id.trim());
    let serverSnap;
    try {
      serverSnap = await firestore.getDocFromServer(tripRef);
    } catch {
      return {
        ok: false,
        code: 'NETWORK_UNAVAILABLE',
        message: 'تعذّر التحقق من الخادم لحذف الرحلة سحابياً.',
      };
    }

    if (!serverSnap.exists()) {
      return {
        ok: true,
        ownerUid: effectiveOwnerUid,
        providerId: trip.providerId.trim(),
      };
    }

    await firestore.deleteDoc(tripRef);
    return {
      ok: true,
      ownerUid: effectiveOwnerUid,
      providerId: trip.providerId.trim(),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'رفضت قواعد السحابة حذف الرحلة — تحقّق من صلاحية المالك أو المسؤول.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `تعذّر حذف الرحلة من السحابة (${raw || 'خطأ شبكة'}).`,
    };
  }
}

export interface CloudTripsFetchResult {
  ok: boolean;
  trips: MusafirTrip[];
  permissionDenied: boolean;
  offline: boolean;
  publicQueryOk?: boolean;
  ownQueryOk?: boolean;
}

function mapCloudTripDocToMusafirTrip(
  docId: string,
  data: Record<string, unknown>,
  providerById: Map<string, MusafirProvider>,
  providerByOwner: Map<string, MusafirProvider>,
  providerByPhone: Map<string, MusafirProvider>,
): MusafirTrip {
  const ownerUid = String(data.ownerUid ?? '').trim();
  const providerId = String(data.providerId ?? '').trim();
  const dataPhone = typeof data.providerPhone === 'string' ? normalizeMusafirPhone(data.providerPhone) : '';
  const matched =
    (providerId ? providerById.get(providerId) : undefined) ??
    (ownerUid ? providerByOwner.get(ownerUid) : undefined) ??
    (dataPhone ? providerByPhone.get(dataPhone) : undefined);

  const effectiveOwnerUid = ownerUid || matched?.ownerUid?.trim() || '';
  const effectiveProviderId = matched?.id || providerId || effectiveOwnerUid;
  const inferredType = inferProviderTypeFromVehicleCategory(data.vehicleCategory);

  const resolvedProvider: MusafirProvider = matched
    ? {
        ...matched,
        ownerUid: effectiveOwnerUid,
      }
    : {
        id: effectiveProviderId,
        ownerUid: effectiveOwnerUid,
        username: effectiveOwnerUid.slice(0, 12) || 'provider',
        role: 'musafir_provider',
        authLinkMode: 'firebase_auth',
        linkStatus: effectiveOwnerUid ? 'linked' : 'pending_link',
        isActive: true,
        name: String(data.providerName ?? 'مزوّد موثّق'),
        providerType: inferredType,
        verificationStatus: 'verified',
        phone: '',
        branchCityId: String(data.originCityId ?? 'aden') as MusafirCityId,
        rating: 5,
        completedTrips: 0,
        commissionRate: Number(data.commissionRate ?? 0.08),
        defaultCollectedBy: 'platform',
      };

  const rawSeats = Array.isArray(data.seats) ? data.seats : [];
  const seats: MusafirSeat[] = rawSeats.map((s, idx) => {
    const seatObj = (s ?? {}) as Record<string, unknown>;
    return {
      seatNumber: String(seatObj.seatNumber ?? `S${idx + 1}`),
      row: Number(seatObj.row ?? Math.floor(idx / 4) + 1),
      col: Number(seatObj.col ?? (idx % 4) + 1),
      status: (seatObj.status as MusafirSeat['status']) ?? 'available',
      reservedByBookingId:
        typeof seatObj.reservedByBookingId === 'string'
          ? seatObj.reservedByBookingId
          : undefined,
    };
  });

  const updatedAtRaw = data.updatedAt as { toDate?: () => Date } | string | undefined;
  const updatedAt =
    updatedAtRaw && typeof updatedAtRaw === 'object' && typeof updatedAtRaw.toDate === 'function'
      ? updatedAtRaw.toDate().toISOString()
      : typeof updatedAtRaw === 'string'
        ? updatedAtRaw
        : new Date().toISOString();

  return {
    id: String(data.id ?? docId),
    providerId: effectiveProviderId,
    providerOwnerUid: effectiveOwnerUid,
    provider: resolvedProvider,
    vehicleCategory: (data.vehicleCategory as VehicleCategory) ?? 'coach_bus',
    vehicleModelLabel: String(data.vehicleModelLabel ?? 'مركبة مسافر'),
    plateNumber: String(data.plateNumber ?? '—'),
    amenities: data.supportsParcels ? ['شحن طرود'] : [],
    bookingModel: (data.bookingModel as BookingModel) ?? 'seat_fixed',
    originCityId: String(data.originCityId ?? 'aden') as MusafirCityId,
    destinationCityId: String(data.destinationCityId ?? 'mukalla') as MusafirCityId,
    stops: [],
    departureDate: String(data.departureDate ?? ''),
    departureTime: String(data.departureTime ?? ''),
    estimatedArrivalTime: String(data.departureTime ?? ''),
    estimatedDurationLabel: 'حسب المسار',
    currency: (data.currency as CurrencyCode) ?? 'YER',
    seatPrice: Number(data.seatPrice ?? 0),
    fullCharterPrice:
      typeof data.fullCharterPrice === 'number' ? data.fullCharterPrice : undefined,
    allowFullCharter: Boolean(data.allowFullCharter),
    supportsParcels: Boolean(data.supportsParcels),
    totalSeats: Number(data.seatsTotal ?? seats.length ?? 0),
    seats,
    fullCharterBookingId:
      typeof data.fullCharterBookingId === 'string' ? data.fullCharterBookingId : undefined,
    parcelCount: Number(data.parcelCount ?? 0),
    publicationStatus:
      data.publicationStatus === 'archived'
        ? 'archived'
        : data.isPublished === false
          ? 'paused'
          : 'published',
    archivedAt:
      typeof data.archivedAt === 'string' && data.archivedAt.trim()
        ? data.archivedAt.trim()
        : undefined,
    orphanedProvider: data.orphanedProvider === true ? true : undefined,
    orphanedAt:
      typeof data.orphanedAt === 'string' && data.orphanedAt.trim()
        ? data.orphanedAt.trim()
        : undefined,
    dataSource: 'cloud',
    cloudSyncStatus: 'synced',
    updatedAt,
    version: Number(data.version ?? 1),
  };
}

/**
 * Queries published real trips from the isolated `musafirTrips` Firestore collection,
 * and when a provider session is active on `musafir-provider-auth`, also queries trips
 * owned by `options.providerOwnerUid` so the provider dashboard never misses own trips.
 * Never excludes trips due to `pending_link`, `isActive`, or phone/ID formatting differences.
 */
export async function fetchPublishedCloudMusafirTrips(
  knownProviders: MusafirProvider[],
  options?: { providerOwnerUid?: string },
): Promise<CloudTripsFetchResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, trips: [], permissionDenied: false, offline: true };
  }
  try {
    const [{ db }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);

    const providerById = new Map<string, MusafirProvider>();
    const providerByOwner = new Map<string, MusafirProvider>();
    const providerByPhone = new Map<string, MusafirProvider>();
    for (const p of knownProviders) {
      if (p.id.trim()) providerById.set(p.id.trim(), p);
      if (p.ownerUid.trim()) providerByOwner.set(p.ownerUid.trim(), p);
      const normPhone = normalizeMusafirPhone(p.phone || '');
      if (normPhone) providerByPhone.set(normPhone, p);
    }

    const tripMap = new Map<string, MusafirTrip>();
    let anyQueryOk = false;
    let publicQueryOk = false;
    let ownQueryOk = false;
    let sawPermDenied = false;

    try {
      const publicQ = firestore.query(
        firestore.collection(db, 'musafirTrips'),
        firestore.where('isPublished', '==', true),
        firestore.limit(50),
      );
      let snap;
      try {
        snap = await firestore.getDocsFromServer(publicQ);
      } catch (serverErr) {
        const sMsg = serverErr instanceof Error ? serverErr.message.toLowerCase() : String(serverErr).toLowerCase();
        if (sMsg.includes('permission-denied') || sMsg.includes('missing or insufficient permissions')) {
          throw serverErr;
        }
        snap = await firestore.getDocs(publicQ);
      }
      anyQueryOk = true;
      publicQueryOk = true;
      for (const d of snap.docs) {
        const mapped = mapCloudTripDocToMusafirTrip(
          d.id,
          d.data() as Record<string, unknown>,
          providerById,
          providerByOwner,
          providerByPhone,
        );
        tripMap.set(mapped.id, mapped);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
        sawPermDenied = true;
      }
    }

    // If a provider is signed in via the isolated auth app, also query their own trips
    // using their own authenticated Firestore instance (covers own unpublished or fresh trips).
    const requestedOwnerUid = options?.providerOwnerUid?.trim() ?? '';
    if (requestedOwnerUid && isLinkedProviderOwnerUid(requestedOwnerUid)) {
      try {
        const providerCtx = await getIsolatedProviderFirestore();
        if (providerCtx.providerAuth.currentUser?.uid?.trim() === requestedOwnerUid) {
          const ownQ = providerCtx.firestoreMod.query(
            providerCtx.firestoreMod.collection(providerCtx.providerDb, 'musafirTrips'),
            providerCtx.firestoreMod.where('ownerUid', '==', requestedOwnerUid),
            providerCtx.firestoreMod.limit(50),
          );
          let ownSnap;
          try {
            ownSnap = await providerCtx.firestoreMod.getDocsFromServer(ownQ);
          } catch {
            ownSnap = await providerCtx.firestoreMod.getDocs(ownQ);
          }
          anyQueryOk = true;
          ownQueryOk = true;
          for (const d of ownSnap.docs) {
            const mapped = mapCloudTripDocToMusafirTrip(
              d.id,
              d.data() as Record<string, unknown>,
              providerById,
              providerByOwner,
              providerByPhone,
            );
            tripMap.set(mapped.id, mapped);
          }
        }
      } catch {
        // Non-fatal fallback; public query or local store remains available
      }
    }

    if (!anyQueryOk) {
      return {
        ok: false,
        trips: [],
        permissionDenied: sawPermDenied,
        offline: !sawPermDenied,
        publicQueryOk: false,
        ownQueryOk: false,
      };
    }

    return {
      ok: true,
      trips: Array.from(tripMap.values()),
      permissionDenied: false,
      offline: false,
      publicQueryOk,
      ownQueryOk,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    const isPerm = msg.includes('permission-denied') || msg.includes('missing or insufficient permissions');
    return {
      ok: false,
      trips: [],
      permissionDenied: isPerm,
      offline: !isPerm,
    };
  }
}

export interface CloudBookingsFetchResult {
  ok: boolean;
  bookings: MusafirBooking[];
  permissionDenied: boolean;
  offline: boolean;
  errorMessage?: string;
  source?: 'isolated_provider_auth' | 'primary_auth' | 'combined' | 'none';
}

function toIsoTimestampString(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (value && typeof value === 'object') {
    const asTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof asTs.toDate === 'function') {
      try {
        return asTs.toDate().toISOString();
      } catch {
        // fallback below
      }
    }
    if (typeof asTs.seconds === 'number' && Number.isFinite(asTs.seconds)) {
      return new Date(asTs.seconds * 1000).toISOString();
    }
  }
  return new Date().toISOString();
}

function normalizeCloudBookingStatus(raw: unknown): BookingStatus {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s === 'confirmed') return 'confirmed';
  if (s === 'awaiting_payment') return 'awaiting_payment';
  if (s === 'held') return 'held';
  if (s === 'departed') return 'departed';
  if (s === 'transferred') return 'transferred';
  if (s === 'no_show') return 'no_show';
  if (s === 'rejected') return 'rejected';
  if (s === 'cancelled') return 'cancelled';
  if (s === 'cancelled_payment_timeout') return 'cancelled_payment_timeout';
  // Incoming cloud 'pending' / 'requested' map to actionable pending_negotiation
  // so providers immediately see Accept / Reject controls without dropping the record.
  return 'pending_negotiation';
}

function mapCloudBookingDocToMusafirBooking(
  docId: string,
  data: Record<string, unknown>,
  tripById: Map<string, MusafirTrip>,
  providerById: Map<string, MusafirProvider>,
  providerByOwner: Map<string, MusafirProvider>,
): MusafirBooking {
  const tripId = String(data.tripId ?? '').trim();
  const providerOwnerUid = String(data.providerOwnerUid ?? '').trim();
  const rawProviderId = String(data.providerId ?? '').trim();
  const linkedTrip = tripById.get(tripId);
  const linkedProvider =
    (rawProviderId ? providerById.get(rawProviderId) : undefined) ??
    (providerOwnerUid ? providerByOwner.get(providerOwnerUid) : undefined) ??
    linkedTrip?.provider;

  const providerId = rawProviderId || linkedTrip?.providerId || linkedProvider?.id || '';
  const providerName =
    String(data.providerName ?? '').trim() ||
    linkedProvider?.name ||
    linkedTrip?.provider?.name ||
    'مكتب السفريات';

  const rawFin = (data.financials && typeof data.financials === 'object'
    ? (data.financials as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const finCurrencyRaw = String(rawFin.currency ?? linkedTrip?.currency ?? 'YER');
  const finCurrency: CurrencyCode =
    finCurrencyRaw === 'SAR' || finCurrencyRaw === 'USD' ? finCurrencyRaw : 'YER';
  const collectedByRaw = String(rawFin.collectedBy ?? 'office');
  const collectedBy: MusafirFinancials['collectedBy'] =
    collectedByRaw === 'platform' || collectedByRaw === 'driver' ? collectedByRaw : 'office';
  const settlementRaw = String(rawFin.settlementStatus ?? 'unsettled');
  const settlementStatus: MusafirFinancials['settlementStatus'] =
    settlementRaw === 'settled' || settlementRaw === 'disputed' ? settlementRaw : 'unsettled';
  const financials: MusafirFinancials = {
    subtotalAmount: Number(rawFin.subtotalAmount ?? 0) || 0,
    currency: finCurrency,
    collectedBy,
    commissionRate: Number(rawFin.commissionRate ?? linkedProvider?.commissionRate ?? 0) || 0,
    commissionMode:
      rawFin.commissionMode === 'fixed_per_seat' || rawFin.commissionMode === 'percentage'
        ? rawFin.commissionMode
        : undefined,
    commissionValue:
      typeof rawFin.commissionValue === 'number' && Number.isFinite(rawFin.commissionValue)
        ? rawFin.commissionValue
        : undefined,
    commissionAmount: Number(rawFin.commissionAmount ?? 0) || 0,
    netProviderAmount: Number(rawFin.netProviderAmount ?? rawFin.subtotalAmount ?? 0) || 0,
    settlementStatus,
  };

  const rawKind = String(data.kind ?? 'seat');
  const kind: BookingKind =
    rawKind === 'full_vehicle' || rawKind === 'parcel' ? rawKind : 'seat';
  const rawCustType = String(data.customerType ?? 'app_user');
  const customerType: CustomerType =
    rawCustType === 'guest_visitor' ||
    rawCustType === 'walk_in' ||
    rawCustType === 'corporate_client'
      ? rawCustType
      : 'app_user';
  const channel: 'app' | 'office_walk_in' =
    data.channel === 'office_walk_in' ? 'office_walk_in' : 'app';

  const seatNumbers = Array.isArray(data.seatNumbers)
    ? data.seatNumbers.map((s) => String(s)).filter(Boolean)
    : [];

  const routeSummary =
    String(data.routeSummary ?? '').trim() ||
    (linkedTrip
      ? `${getCityNameAr(linkedTrip.originCityId)} ← ${getCityNameAr(linkedTrip.destinationCityId)}`
      : tripId || 'رحلة مسافر');

  const passenger =
    data.passenger && typeof data.passenger === 'object'
      ? (data.passenger as MusafirPassengerInfo)
      : undefined;
  const shipment =
    data.shipment && typeof data.shipment === 'object'
      ? (data.shipment as MusafirShipmentDetails)
      : undefined;
  const documents =
    data.documents && typeof data.documents === 'object'
      ? (data.documents as Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>)
      : undefined;

  const rawReqDoc = String(data.requiredDocumentType ?? '');
  const requiredDocumentType: RequiredDocumentType | undefined =
    rawReqDoc === 'none' || rawReqDoc === 'id_card' || rawReqDoc === 'passport' || rawReqDoc === 'both'
      ? rawReqDoc
      : linkedTrip?.requiredDocumentType;

  return {
    id: docId,
    referenceCode: String(data.referenceCode ?? docId).trim(),
    tripId,
    providerId,
    providerOwnerUid: providerOwnerUid || linkedTrip?.providerOwnerUid || undefined,
    providerName,
    kind,
    customerType,
    channel,
    bookedByUserId: String(data.bookedByUserId ?? '').trim(),
    bookedByLabel: String(data.bookedByLabel ?? passenger?.fullName ?? 'مسافر').trim(),
    seatNumbers,
    passenger,
    shipment,
    financials,
    status: normalizeCloudBookingStatus(data.status),
    routeSummary,
    departureDate: String(data.departureDate ?? linkedTrip?.departureDate ?? ''),
    departureTime: String(data.departureTime ?? linkedTrip?.departureTime ?? ''),
    vehicleLabel: String(data.vehicleLabel ?? linkedTrip?.vehicleModelLabel ?? ''),
    createdAt: toIsoTimestampString(data.createdAt),
    syncState: 'synced',
    documents,
    inquiryThreadId:
      typeof data.inquiryThreadId === 'string' && data.inquiryThreadId.trim()
        ? data.inquiryThreadId.trim()
        : undefined,
    requiredDocumentType,
    rejectionReason:
      typeof data.rejectionReason === 'string' && data.rejectionReason.trim()
        ? data.rejectionReason.trim()
        : undefined,
    cancelledReason:
      typeof data.cancelledReason === 'string' && data.cancelledReason.trim()
        ? data.cancelledReason.trim()
        : undefined,
    paymentStatus: (
      ['unpaid', 'awaiting_payment', 'submitted', 'confirmed', 'timed_out'] as BookingPaymentStatus[]
    ).includes(String(data.paymentStatus ?? '') as BookingPaymentStatus)
      ? (String(data.paymentStatus) as BookingPaymentStatus)
      : undefined,
    paymentDeadlineMinutes:
      typeof data.paymentDeadlineMinutes === 'number' && Number.isFinite(data.paymentDeadlineMinutes)
        ? data.paymentDeadlineMinutes
        : undefined,
    paymentDeadlineAt:
      typeof data.paymentDeadlineAt === 'string' && data.paymentDeadlineAt.trim()
        ? data.paymentDeadlineAt.trim()
        : undefined,
    transferReference:
      typeof data.transferReference === 'string' && data.transferReference.trim()
        ? data.transferReference.trim()
        : undefined,
    transferReceipt:
      data.transferReceipt && typeof data.transferReceipt === 'object'
        ? (data.transferReceipt as MusafirTravelDocumentMeta)
        : undefined,
    transferSubmittedAt:
      typeof data.transferSubmittedAt === 'string' && data.transferSubmittedAt.trim()
        ? data.transferSubmittedAt.trim()
        : undefined,
    paymentConfirmedAt:
      typeof data.paymentConfirmedAt === 'string' && data.paymentConfirmedAt.trim()
        ? data.paymentConfirmedAt.trim()
        : undefined,
    paymentConfirmedBy:
      typeof data.paymentConfirmedBy === 'string' && data.paymentConfirmedBy.trim()
        ? data.paymentConfirmedBy.trim()
        : undefined,
    banksSnapshot: Array.isArray(data.banksSnapshot)
      ? (data.banksSnapshot as MusafirBankAccount[]).filter(
          (b) => b && typeof b === 'object' && typeof b.bankName === 'string' && typeof b.accountNumber === 'string',
        )
      : undefined,
    isArchived: data.isArchived === true ? true : undefined,
    archivedAt:
      typeof data.archivedAt === 'string' && data.archivedAt.trim()
        ? data.archivedAt.trim()
        : undefined,
    archivedBy:
      typeof data.archivedBy === 'string' && data.archivedBy.trim()
        ? data.archivedBy.trim()
        : undefined,
    orphanedProvider: data.orphanedProvider === true ? true : undefined,
    providerLifecycleStatus:
      data.providerLifecycleStatus === 'orphaned_provider'
        ? 'orphaned_provider'
        : data.providerLifecycleStatus === 'active'
          ? 'active'
          : undefined,
    orphanedAt:
      typeof data.orphanedAt === 'string' && data.orphanedAt.trim()
        ? data.orphanedAt.trim()
        : undefined,
    orphanedReason:
      typeof data.orphanedReason === 'string' && data.orphanedReason.trim()
        ? data.orphanedReason.trim()
        : undefined,
  };
}

/**
 * Fetches cloud musafirBookings belonging to the signed-in provider (isolated Auth or primary Auth)
 * or all bookings for verified Musafir admins, strictly matching firestore.rules allow list guards.
 */
export async function fetchCloudMusafirBookingsForProvider(
  knownProviders: MusafirProvider[],
  knownTrips: MusafirTrip[],
  options?: { providerOwnerUid?: string; isAdmin?: boolean },
): Promise<CloudBookingsFetchResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      bookings: [],
      permissionDenied: false,
      offline: true,
      errorMessage: 'أوفلاين — تعذّر جلب حجوزات المكتب من السحابة.',
      source: 'none',
    };
  }

  const requestedOwnerUid = options?.providerOwnerUid?.trim() ?? '';
  const isAdmin = options?.isAdmin === true;

  const tripById = new Map<string, MusafirTrip>();
  for (const t of knownTrips) tripById.set(t.id, t);
  const providerById = new Map<string, MusafirProvider>();
  const providerByOwner = new Map<string, MusafirProvider>();
  for (const p of knownProviders) {
    if (p.id.trim()) providerById.set(p.id.trim(), p);
    if (p.ownerUid.trim()) providerByOwner.set(p.ownerUid.trim(), p);
  }

  const bookingsMap = new Map<string, MusafirBooking>();
  let anyQueryOk = false;
  let sawIsolated = false;
  let sawPrimary = false;
  let sawPermDenied = false;
  let lastErrorMessage: string | undefined;

  // 1. Isolated provider Auth Firestore session (primary path for office dashboard)
  if (requestedOwnerUid && isLinkedProviderOwnerUid(requestedOwnerUid)) {
    try {
      const providerCtx = await getIsolatedProviderFirestore();
      const isoUid = providerCtx.providerAuth.currentUser?.uid?.trim() ?? '';
      if (isoUid && isoUid === requestedOwnerUid) {
        const q = providerCtx.firestoreMod.query(
          providerCtx.firestoreMod.collection(providerCtx.providerDb, 'musafirBookings'),
          providerCtx.firestoreMod.where('providerOwnerUid', '==', requestedOwnerUid),
          providerCtx.firestoreMod.limit(100),
        );
        let snap;
        try {
          snap = await providerCtx.firestoreMod.getDocsFromServer(q);
        } catch (serverErr) {
          const sMsg = serverErr instanceof Error ? serverErr.message.toLowerCase() : String(serverErr).toLowerCase();
          if (sMsg.includes('permission-denied') || sMsg.includes('missing or insufficient permissions')) {
            throw serverErr;
          }
          snap = await providerCtx.firestoreMod.getDocs(q);
        }
        anyQueryOk = true;
        sawIsolated = true;
        for (const d of snap.docs) {
          bookingsMap.set(
            d.id,
            mapCloudBookingDocToMusafirBooking(
              d.id,
              d.data() as Record<string, unknown>,
              tripById,
              providerById,
              providerByOwner,
            ),
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErrorMessage = msg;
      const lower = msg.toLowerCase();
      if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
        sawPermDenied = true;
      }
    }
  }

  // 2. Primary Firebase Auth Firestore session (covers owner signed into main app OR admin)
  try {
    const [{ auth, db }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    const primaryUid = auth.currentUser?.uid?.trim() ?? '';
    const canQueryAsOwner = Boolean(
      primaryUid && requestedOwnerUid && primaryUid === requestedOwnerUid,
    );

    if (canQueryAsOwner || (primaryUid && isAdmin)) {
      const q = canQueryAsOwner
        ? firestore.query(
            firestore.collection(db, 'musafirBookings'),
            firestore.where('providerOwnerUid', '==', requestedOwnerUid),
            firestore.limit(100),
          )
        : requestedOwnerUid && isLinkedProviderOwnerUid(requestedOwnerUid)
          ? firestore.query(
              firestore.collection(db, 'musafirBookings'),
              firestore.where('providerOwnerUid', '==', requestedOwnerUid),
              firestore.limit(100),
            )
          : firestore.query(
              firestore.collection(db, 'musafirBookings'),
              firestore.limit(100),
            );
      let snap;
      try {
        snap = await firestore.getDocsFromServer(q);
      } catch (serverErr) {
        const sMsg = serverErr instanceof Error ? serverErr.message.toLowerCase() : String(serverErr).toLowerCase();
        if (sMsg.includes('permission-denied') || sMsg.includes('missing or insufficient permissions')) {
          throw serverErr;
        }
        snap = await firestore.getDocs(q);
      }
      anyQueryOk = true;
      sawPrimary = true;
      for (const d of snap.docs) {
        if (!bookingsMap.has(d.id)) {
          bookingsMap.set(
            d.id,
            mapCloudBookingDocToMusafirBooking(
              d.id,
              d.data() as Record<string, unknown>,
              tripById,
              providerById,
              providerByOwner,
            ),
          );
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    lastErrorMessage = msg;
    const lower = msg.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      sawPermDenied = true;
    }
  }

  if (!anyQueryOk) {
    return {
      ok: false,
      bookings: [],
      permissionDenied: sawPermDenied,
      offline: false,
      errorMessage:
        lastErrorMessage ||
        (requestedOwnerUid
          ? 'الجلسة الحالية غير مطابقة لحساب مالك المكتب (providerOwnerUid) لجلب الحجوزات السحابية.'
          : 'لا توجد جلسة مكتب مربوطة لجلب الحجوزات السحابية.'),
      source: 'none',
    };
  }

  return {
    ok: true,
    bookings: Array.from(bookingsMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    ),
    permissionDenied: false,
    offline: false,
    source:
      sawIsolated && sawPrimary
        ? 'combined'
        : sawIsolated
          ? 'isolated_provider_auth'
          : 'primary_auth',
  };
}

/**
 * Fetches cloud musafirBookings created by the currently signed-in passenger
 * directly from Firestore server (`where('bookedByUserId', '==', uid)`),
 * matching firestore.rules allow list guards without storing bookings locally.
 */
export async function fetchCloudMusafirBookingsForPassenger(
  knownProviders: MusafirProvider[],
  knownTrips: MusafirTrip[],
): Promise<CloudBookingsFetchResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      bookings: [],
      permissionDenied: false,
      offline: true,
      errorMessage: 'أوفلاين — تعذّر جلب حجوزاتك من الخادم حالياً.',
      source: 'none',
    };
  }

  try {
    const [{ auth, db }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    const uid = auth.currentUser?.uid?.trim() ?? '';
    if (!uid) {
      return {
        ok: false,
        bookings: [],
        permissionDenied: false,
        offline: false,
        source: 'none',
      };
    }

    const tripById = new Map<string, MusafirTrip>();
    for (const t of knownTrips) tripById.set(t.id, t);
    const providerById = new Map<string, MusafirProvider>();
    const providerByOwner = new Map<string, MusafirProvider>();
    for (const p of knownProviders) {
      if (p.id.trim()) providerById.set(p.id.trim(), p);
      if (p.ownerUid.trim()) providerByOwner.set(p.ownerUid.trim(), p);
    }

    const q = firestore.query(
      firestore.collection(db, 'musafirBookings'),
      firestore.where('bookedByUserId', '==', uid),
      firestore.limit(100),
    );
    let snap;
    try {
      snap = await firestore.getDocsFromServer(q);
    } catch (serverErr) {
      const sMsg =
        serverErr instanceof Error
          ? serverErr.message.toLowerCase()
          : String(serverErr).toLowerCase();
      if (
        sMsg.includes('permission-denied') ||
        sMsg.includes('missing or insufficient permissions')
      ) {
        throw serverErr;
      }
      snap = await firestore.getDocs(q);
    }

    const bookings = snap.docs
      .map((d) =>
        mapCloudBookingDocToMusafirBooking(
          d.id,
          d.data() as Record<string, unknown>,
          tripById,
          providerById,
          providerByOwner,
        ),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return {
      ok: true,
      bookings,
      permissionDenied: false,
      offline: false,
      source: 'primary_auth',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    return {
      ok: false,
      bookings: [],
      permissionDenied:
        lower.includes('permission-denied') ||
        lower.includes('missing or insufficient permissions'),
      offline: false,
      errorMessage: msg,
      source: 'none',
    };
  }
}

export const MUSAFIR_SUPER_ADMIN_EMAIL = 'eng.shayea@gmail.com';

export type VerifiedMusafirRole =
  | 'admin'
  | 'super_admin'
  | 'musafir_provider'
  | 'driver'
  | 'passenger'
  | 'unauthenticated';

export interface VerifiedMusafirAdminSession {
  uid: string;
  role: VerifiedMusafirRole;
  isAdmin: boolean;
  source: 'bootstrap_admin' | 'firebase_claims' | 'firestore_profile' | 'none';
}

export function evaluateAdminStatusFromData(params: {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  tokenRole?: unknown;
  userDocRole?: unknown;
  userDocStatus?: unknown;
}): VerifiedMusafirAdminSession {
  const uid = typeof params.uid === 'string' ? params.uid.trim() : '';
  if (!uid) {
    return { uid: '', role: 'unauthenticated', isAdmin: false, source: 'none' };
  }

  const docStatus = typeof params.userDocStatus === 'string' ? params.userDocStatus : undefined;
  const docRole = typeof params.userDocRole === 'string' ? params.userDocRole : undefined;
  const claimRole = typeof params.tokenRole === 'string' ? params.tokenRole : undefined;

  if (docStatus && docStatus !== 'active') {
    const safeRole: VerifiedMusafirRole =
      docRole === 'musafir_provider' || claimRole === 'musafir_provider'
        ? 'musafir_provider'
        : docRole === 'driver' || claimRole === 'driver'
          ? 'driver'
          : 'passenger';
    return { uid, role: safeRole, isAdmin: false, source: 'none' };
  }

  if (
    typeof params.email === 'string' &&
    params.email.trim().toLowerCase() === MUSAFIR_SUPER_ADMIN_EMAIL &&
    params.emailVerified === true
  ) {
    return { uid, role: 'super_admin', isAdmin: true, source: 'bootstrap_admin' };
  }

  if (claimRole === 'admin' || claimRole === 'super_admin') {
    return { uid, role: claimRole, isAdmin: true, source: 'firebase_claims' };
  }

  if ((docRole === 'admin' || docRole === 'super_admin') && (!docStatus || docStatus === 'active')) {
    return { uid, role: docRole, isAdmin: true, source: 'firestore_profile' };
  }

  if (docRole === 'musafir_provider' || claimRole === 'musafir_provider') {
    return { uid, role: 'musafir_provider', isAdmin: false, source: 'none' };
  }
  if (docRole === 'driver' || claimRole === 'driver') {
    return { uid, role: 'driver', isAdmin: false, source: 'none' };
  }
  return { uid, role: 'passenger', isAdmin: false, source: 'none' };
}

function withAuthTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

/**
 * Subscribes strictly to the primary app Firebase Auth session (onIdTokenChanged),
 * completely isolated from `musafir-provider-auth` so provider login/loading never
 * blocks or overrides admin authority resolution.
 */
export function subscribePrimaryMusafirAdminAuth(onChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  let cancelled = false;
  let unsubscribe = () => {};

  void (async () => {
    try {
      const [{ auth }, { onIdTokenChanged }] = await Promise.all([
        import('../../../lib/firebase'),
        import('firebase/auth'),
      ]);
      if (cancelled) return;
      unsubscribe = onIdTokenChanged(auth, () => {
        if (!cancelled) onChange();
      });
    } catch {
      // Ignore subscription setup errors; caller still runs direct session resolution.
    }
  })();

  return () => {
    cancelled = true;
    unsubscribe();
  };
}

export const MUSAFIR_ADMIN_CACHE_KEY = 'alawayn_musafir_admin_session_cache_v1';
const MUSAFIR_ADMIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedAdminRecord {
  uid: string;
  role: VerifiedMusafirRole;
  isAdmin: boolean;
  source: VerifiedMusafirAdminSession['source'];
  cachedAt: number;
}

export function readCachedMusafirAdminSession(
  expectedUid?: string,
): VerifiedMusafirAdminSession | null {
  if (typeof window === 'undefined') return null;
  const cleanExpected = expectedUid?.trim();
  if (!cleanExpected) return null;
  try {
    const raw = window.localStorage.getItem(MUSAFIR_ADMIN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAdminRecord>;
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      parsed.uid.trim() !== cleanExpected ||
      parsed.isAdmin !== true ||
      typeof parsed.cachedAt !== 'number' ||
      Date.now() - parsed.cachedAt > MUSAFIR_ADMIN_CACHE_TTL_MS
    ) {
      return null;
    }
    const role: VerifiedMusafirRole =
      parsed.role === 'super_admin' || parsed.role === 'admin' ? parsed.role : 'admin';
    return {
      uid: cleanExpected,
      role,
      isAdmin: true,
      source: parsed.source ?? 'firestore_profile',
    };
  } catch {
    return null;
  }
}

export function persistCachedMusafirAdminSession(session: VerifiedMusafirAdminSession): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session.uid || !session.isAdmin) {
      window.localStorage.removeItem(MUSAFIR_ADMIN_CACHE_KEY);
      return;
    }
    const record: CachedAdminRecord = {
      uid: session.uid,
      role: session.role,
      isAdmin: true,
      source: session.source,
      cachedAt: Date.now(),
    };
    window.localStorage.setItem(MUSAFIR_ADMIN_CACHE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Resolves the caller's actual admin authority strictly from the authenticated
 * primary Firebase Auth session (ID token claims / verified email), Firestore users/{uid},
 * and UID-bound local admin cache / offline session with tight safe timeouts.
 * Fails closed (isAdmin: false) whenever unauthenticated, suspended, or proven non-admin.
 * Completely isolated from `musafir-provider-auth`.
 */
export async function resolveVerifiedMusafirAdminSession(
  expectedUid?: string,
): Promise<VerifiedMusafirAdminSession> {
  const cleanExpectedUid = expectedUid?.trim();
  const cachedForExpected = cleanExpectedUid
    ? readCachedMusafirAdminSession(cleanExpectedUid)
    : null;

  try {
    const { auth, db } = await import('../../../lib/firebase');
    const authWithReady = auth as typeof auth & { authStateReady?: () => Promise<void> };
    if (typeof authWithReady.authStateReady === 'function') {
      await withAuthTimeout(authWithReady.authStateReady(), 850, undefined);
    }

    const user = auth?.currentUser;
    if (!user?.uid) {
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isOfflineNow && cleanExpectedUid) {
        if (cachedForExpected) {
          return cachedForExpected;
        }
        try {
          const { getOfflineSession } = await import('../../../lib/offlineDb');
          const saved = await withAuthTimeout(getOfflineSession(), 700, null);
          if (saved?.profile && saved.profile.uid === cleanExpectedUid) {
            const evalOffline = evaluateAdminStatusFromData({
              uid: saved.profile.uid,
              email: saved.profile.email,
              emailVerified: false,
              userDocRole: saved.profile.role,
              userDocStatus: saved.profile.status,
            });
            if (evalOffline.isAdmin) {
              persistCachedMusafirAdminSession(evalOffline);
            }
            return evalOffline;
          }
        } catch {
          // Ignore offline session fallback error
        }
      } else if (typeof navigator === 'undefined' || navigator.onLine) {
        persistCachedMusafirAdminSession({
          uid: '',
          role: 'unauthenticated',
          isAdmin: false,
          source: 'none',
        });
      }
      return { uid: '', role: 'unauthenticated', isAdmin: false, source: 'none' };
    }

    const cachedForUser = readCachedMusafirAdminSession(user.uid);

    let tokenRole: unknown;
    try {
      const tokenRes = await withAuthTimeout(user.getIdTokenResult(false), 900, null);
      tokenRole = tokenRes?.claims?.role;
    } catch {
      tokenRole = undefined;
    }

    let userDocRole: unknown;
    let userDocStatus: unknown;
    let sawAuthoritativeServerDoc = false;

    try {
      const { doc, getDoc, getDocFromCache } = await import('firebase/firestore');
      const userRef = doc(db, 'users', user.uid);

      try {
        const cachedSnap = await withAuthTimeout(getDocFromCache(userRef), 450, null);
        if (cachedSnap?.exists()) {
          const data = cachedSnap.data() as Record<string, unknown>;
          userDocRole = data.role;
          userDocStatus = data.status;
        }
      } catch {
        // Cache miss; try live Firestore below if online
      }

      const preEval = evaluateAdminStatusFromData({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
        tokenRole,
        userDocRole,
        userDocStatus,
      });

      const isOnlineNow = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnlineNow && (!preEval.isAdmin || userDocRole === undefined)) {
        const snap = await withAuthTimeout(getDoc(userRef), 1100, null);
        if (snap?.exists()) {
          sawAuthoritativeServerDoc = true;
          const data = snap.data() as Record<string, unknown>;
          userDocRole = data.role;
          userDocStatus = data.status;
        }
      }
    } catch {
      // Network/degraded read: proceed cleanly with local cache / claims / bootstrap check below
    }

    const evaluated = evaluateAdminStatusFromData({
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      tokenRole,
      userDocRole,
      userDocStatus,
    });

    if (evaluated.isAdmin) {
      persistCachedMusafirAdminSession(evaluated);
      return evaluated;
    }

    // If authoritative Firestore profile or non-admin role proved they are NOT admin/suspended, fail closed and purge cache
    if (sawAuthoritativeServerDoc || userDocRole !== undefined) {
      persistCachedMusafirAdminSession(evaluated);
      return evaluated;
    }

    // When backend timed out or is unreachable, rely on UID-matched fast admin cache or UID-bound offline session
    if (cachedForUser?.isAdmin) {
      return cachedForUser;
    }

    try {
      const { getOfflineSession } = await import('../../../lib/offlineDb');
      const saved = await withAuthTimeout(getOfflineSession(), 700, null);
      if (saved?.profile && saved.profile.uid === user.uid) {
        const offlineEval = evaluateAdminStatusFromData({
          uid: user.uid,
          email: user.email ?? saved.profile.email,
          emailVerified: user.emailVerified,
          tokenRole,
          userDocRole: saved.profile.role,
          userDocStatus: saved.profile.status,
        });
        if (offlineEval.isAdmin) {
          persistCachedMusafirAdminSession(offlineEval);
        }
        return offlineEval;
      }
    } catch {
      // Ignore offline fallback error
    }

    return evaluated;
  } catch {
    const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
    if (isOfflineNow && cachedForExpected) {
      return cachedForExpected;
    }
    return { uid: '', role: 'unauthenticated', isAdmin: false, source: 'none' };
  }
}

export const MUSAFIR_PROVIDER_LINK_ENDPOINT = '/api/musafir/providers/link';

/**
 * Returns true only for real Firebase Auth UIDs (never synthetic browser-generated IDs).
 */
export function isLinkedProviderOwnerUid(ownerUid?: string | null): boolean {
  if (typeof ownerUid !== 'string') return false;
  const clean = ownerUid.trim();
  if (!clean || clean.length < 6) return false;
  if (clean.startsWith('uid_prov_') || clean.startsWith('pending_link_')) return false;
  return /^[a-zA-Z0-9_\-]{6,128}$/.test(clean);
}

/**
 * Computes the effective link state for a Musafir provider record.
 * - local_sandbox / local_demo => 'sandbox'
 * - firebase_auth with explicit pending_link or missing/synthetic ownerUid => 'pending_link'
 * - firebase_auth with verified real ownerUid => 'linked'
 */
export function resolveProviderLinkStatus(provider: {
  ownerUid?: string | null;
  authLinkMode: ProviderAuthLinkMode;
  linkStatus?: ProviderLinkStatus;
}): ProviderLinkStatus {
  if (!isRealFirebaseProviderMode(provider.authLinkMode)) {
    return 'sandbox';
  }
  if (provider.linkStatus === 'pending_link') {
    return 'pending_link';
  }
  if (isLinkedProviderOwnerUid(provider.ownerUid)) {
    return 'linked';
  }
  return 'pending_link';
}

export interface MusafirAccountLookupMatch {
  uid: string;
  email?: string;
  phone?: string;
  displayName?: string;
  source: 'backend_admin' | 'firestore_users';
}

export type MusafirAccountLookupResult =
  | { ok: true; match: MusafirAccountLookupMatch | null; message: string }
  | { ok: false; forbidden?: boolean; unavailable?: boolean; message: string };

async function getCurrentFirebaseIdToken(): Promise<string | null> {
  try {
    const { auth } = await import('../../../lib/firebase');
    if (!auth?.currentUser) return null;
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Admin-only quick lookup by email or phone to match an existing Firebase account
 * before saving a provider. Uses /api/musafir/providers/link when available,
 * and safely falls back to Firestore users/{uid} query if admin rules permit.
 */
export async function lookupExistingMusafirAccount(
  rawQuery: string,
): Promise<MusafirAccountLookupResult> {
  const queryText = rawQuery.trim();
  if (!queryText) {
    return { ok: false, message: 'يرجى إدخال بريد إلكتروني أو رقم هاتف للبحث والمطابقة.' };
  }

  const adminSession = await resolveVerifiedMusafirAdminSession();
  if (!adminSession.isAdmin) {
    return {
      ok: false,
      forbidden: true,
      message: 'البحث ومطابقة حسابات المزوّدين متاح للمسؤول (admin) فقط.',
    };
  }

  const isEmail = queryText.includes('@');
  const normalizedEmail = isEmail ? queryText.toLowerCase() : '';
  const normalizedPhone = !isEmail ? normalizeMusafirPhone(queryText) : '';
  const syntheticEmail =
    !isEmail && normalizedPhone
      ? (() => {
          try {
            return musafirPhoneToAuthEmail(normalizedPhone);
          } catch {
            return '';
          }
        })()
      : '';

  // 1) Try protected backend endpoint when Admin SDK is available on a user-owned server
  const idToken = await getCurrentFirebaseIdToken();
  if (idToken && typeof fetch === 'function') {
    try {
      const res = await fetch(MUSAFIR_PROVIDER_LINK_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'lookup',
          authEmail: isEmail ? normalizedEmail : syntheticEmail || undefined,
          phone: !isEmail ? normalizedPhone : undefined,
        }),
      });
      if (res.status === 403) {
        return {
          ok: false,
          forbidden: true,
          message: 'غير مصرّح — مطابقة الحسابات تتطلب صلاحية المسؤول (admin) فقط.',
        };
      }
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          found?: boolean;
          ownerUid?: string;
          authEmail?: string;
          phone?: string;
          displayName?: string;
        };
        if (json.found && isLinkedProviderOwnerUid(json.ownerUid)) {
          return {
            ok: true,
            match: {
              uid: json.ownerUid!.trim(),
              email: json.authEmail,
              phone: json.phone,
              displayName: json.displayName,
              source: 'backend_admin',
            },
            message: 'تمت مطابقة حساب Firebase Auth بنجاح عبر الخادم.',
          };
        }
        return {
          ok: true,
          match: null,
          message: 'لم يُعثر على حساب مطابق في Firebase Auth. سيُحفظ المزوّد بحالة بانتظار الربط (pending_link).',
        };
      }
      // 404 / 405 / 501 / 503 => endpoint not available on current hosting tier; fall through safely.
    } catch {
      // Network/offline error => fall through safely to Firestore read if online.
    }
  }

  // 2) Safe fallback: query Firestore `users` as the authenticated admin (respects firestore.rules)
  try {
    const { db } = await import('../../../lib/firebase');
    const { collection, getDocs, limit, query, where } = await import('firebase/firestore');
    const usersCol = collection(db, 'users');

    const candidates: Array<{ field: 'email' | 'phone'; value: string }> = [];
    if (isEmail) {
      candidates.push({ field: 'email', value: normalizedEmail });
    } else {
      if (normalizedPhone) candidates.push({ field: 'phone', value: normalizedPhone });
      if (syntheticEmail) candidates.push({ field: 'email', value: syntheticEmail });
    }

    for (const c of candidates) {
      const snap = await getDocs(query(usersCol, where(c.field, '==', c.value), limit(1)));
      if (!snap.empty) {
        const d = snap.docs[0];
        const data = d.data() as Record<string, unknown>;
        const matchedUid = String(data.uid || d.id).trim();
        if (isLinkedProviderOwnerUid(matchedUid)) {
          return {
            ok: true,
            match: {
              uid: matchedUid,
              email: typeof data.email === 'string' ? data.email : undefined,
              phone: typeof data.phone === 'string' ? data.phone : undefined,
              displayName: typeof data.fullName === 'string' ? data.fullName : undefined,
              source: 'firestore_users',
            },
            message: 'تمت مطابقة حساب موجود في سجل المستخدمين (users).',
          };
        }
      }
    }

    return {
      ok: true,
      match: null,
      message: 'لم يُعثر على حساب مطابق حالياً. يمكنك حفظ المزوّد بحالة بانتظار الربط (pending_link) دون تفعيله.',
    };
  } catch {
    return {
      ok: false,
      unavailable: true,
      message: 'خدمة البحث عن الحسابات غير متاحة حالياً (تتطلب اتصالاً أو تفعيل مسار Admin SDK).',
    };
  }
}

export interface MusafirProviderLinkPayload {
  providerId: string;
  name: string;
  username: string;
  providerType: string;
  branchCityId: string;
  commissionRate: number;
  supportsParcels: boolean;
  allowFullCharter: boolean;
  authEmail?: string;
  phone: string;
  ownerUid?: string;
  /** Transient only: forwarded exclusively to /api/musafir/providers/link on create. Never persisted. */
  initialPassword?: string;
}

/**
 * Validates either a password or a numeric secret PIN (رقم سر) for Firebase Auth (>= 6 chars).
 */
export function validateInitialProviderPassword(
  rawPassword: string,
): { ok: true } | { ok: false; message: string } {
  if (typeof rawPassword !== 'string' || rawPassword.length < 6) {
    return {
      ok: false,
      message: 'كلمة السر أو رقم السر يجب أن يكون 6 خانات (أرقام أو أحرف) على الأقل.',
    };
  }
  if (rawPassword.length > 128) {
    return {
      ok: false,
      message: 'كلمة السر أو رقم السر طويل جداً (الحد الأقصى 128 خانة).',
    };
  }
  if (/\s/.test(rawPassword)) {
    return {
      ok: false,
      message: 'كلمة السر أو رقم السر لا يجب أن يحتوي على مسافات.',
    };
  }
  return { ok: true };
}

export type MusafirProvisionAuthResult =
  | { status: 'linked'; ownerUid: string; authEmail: string; linkedAt: string }
  | { status: 'unavailable'; message: string }
  | { status: 'error'; message: string };

/**
 * Provisions or verifies a Firebase Auth account for a Musafir provider on the isolated
 * `musafir-provider-auth` app instance using phone-derived auth email (or custom email)
 * + admin-entered password/PIN, without disturbing the admin's primary Firebase session.
 * Always signs out the isolated providerAuth instance immediately after extracting uid.
 */
export async function provisionMusafirProviderAuthAccount(params: {
  phone: string;
  authEmail?: string;
  secret: string;
  displayName: string;
}): Promise<MusafirProvisionAuthResult> {
  const pwCheck = validateInitialProviderPassword(params.secret);
  if (!pwCheck.ok) {
    return { status: 'error', message: pwCheck.message };
  }

  const customEmail = params.authEmail?.trim().toLowerCase() || '';
  const phoneEmail = tryMusafirPhoneToAuthEmail(params.phone);
  const targetEmail = customEmail || phoneEmail || '';

  if (!targetEmail) {
    return {
      status: 'error',
      message: 'يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً) لاعتماده مع كلمة/رقم السر في الدخول.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      status: 'unavailable',
      message: 'لا يوجد اتصال بالإنترنت لإنشاء حساب الدخول الآن — حُفظ المزوّد بحالة pending_link (مقفل).',
    };
  }

  try {
    const { providerAuth, authMod } = await getIsolatedProviderAuth();
    try {
      const cred = await authMod.createUserWithEmailAndPassword(
        providerAuth,
        targetEmail,
        params.secret,
      );
      if (params.displayName.trim()) {
        await authMod
          .updateProfile(cred.user, { displayName: params.displayName.trim() })
          .catch(() => undefined);
      }
      return {
        status: 'linked',
        ownerUid: cred.user.uid,
        authEmail: (cred.user.email || targetEmail).trim().toLowerCase(),
        linkedAt: new Date().toISOString(),
      };
    } catch (err) {
      const errObj = (err ?? {}) as { code?: unknown };
      const code = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';

      if (code.includes('email-already-in-use')) {
        try {
          const existingCred = await authMod.signInWithEmailAndPassword(
            providerAuth,
            targetEmail,
            params.secret,
          );
          return {
            status: 'linked',
            ownerUid: existingCred.user.uid,
            authEmail: (existingCred.user.email || targetEmail).trim().toLowerCase(),
            linkedAt: new Date().toISOString(),
          };
        } catch (signInErr) {
          const signInCode =
            typeof (signInErr as { code?: unknown })?.code === 'string'
              ? String((signInErr as { code?: unknown }).code).toLowerCase()
              : '';
          if (
            signInCode.includes('wrong-password') ||
            signInCode.includes('invalid-credential') ||
            signInCode.includes('invalid-login-credentials')
          ) {
            return {
              status: 'error',
              message:
                'رقم الهاتف أو البريد هذا مسجّل مسبقاً بكلمة سر أخرى. أدخل كلمة السر الصحيحة له أو استخدم «بحث ومطابقة».',
            };
          }
          return { status: 'error', message: formatMusafirAuthErrorAr(signInErr) };
        }
      }

      if (
        code.includes('operation-not-allowed') ||
        code.includes('password_login_disabled') ||
        code.includes('admin-restricted-operation') ||
        code.includes('network-request-failed')
      ) {
        return { status: 'unavailable', message: formatMusafirAuthErrorAr(err) };
      }

      return { status: 'error', message: formatMusafirAuthErrorAr(err) };
    } finally {
      await authMod.signOut(providerAuth).catch(() => undefined);
    }
  } catch (err) {
    return { status: 'unavailable', message: formatMusafirAuthErrorAr(err) };
  }
}

export async function sendMusafirProviderPasswordReset(
  rawEmail: string,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const cleanEmail = rawEmail.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, message: 'يرجى إدخال بريد إلكتروني صحيح لإرسال رابط تعيين كلمة المرور.' };
  }

  try {
    const { providerAuth, authMod } = await getIsolatedProviderAuth();
    await authMod.sendPasswordResetEmail(providerAuth, cleanEmail);
    return {
      ok: true,
      message:
        'إذا كان هذا البريد مرتبطاً بحساب مزوّد، فسيصلك رابط تعيين أو إعادة تعيين كلمة المرور خلال لحظات.',
    };
  } catch (err) {
    const errObj = (err ?? {}) as { code?: unknown };
    const code = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';
    if (code.includes('user-not-found')) {
      // Neutral response to prevent account enumeration.
      return {
        ok: true,
        message:
          'إذا كان هذا البريد مرتبطاً بحساب مزوّد، فسيصلك رابط تعيين أو إعادة تعيين كلمة المرور خلال لحظات.',
      };
    }
    return { ok: false, message: formatMusafirAuthErrorAr(err) };
  }
}

export type MusafirProviderLinkResponse =
  | { status: 'linked'; ownerUid: string; authEmail?: string; linkedAt: string }
  | { status: 'forbidden'; message: string }
  | { status: 'endpoint_unavailable'; message: string }
  | { status: 'error'; message: string };

/**
 * Calls the protected admin-only endpoint `/api/musafir/providers/link` when available.
 * Never fabricates synthetic UIDs client-side when the endpoint is unavailable.
 */
export async function linkMusafirProviderViaBackend(
  payload: MusafirProviderLinkPayload,
): Promise<MusafirProviderLinkResponse> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      status: 'endpoint_unavailable',
      message: 'لا يوجد اتصال بالإنترنت لإتمام الربط عبر الخادم — سيُحفظ المزوّد بحالة pending_link (مقفل).',
    };
  }

  const idToken = await getCurrentFirebaseIdToken();
  if (!idToken || typeof fetch !== 'function') {
    return {
      status: 'endpoint_unavailable',
      message: 'مسار الربط عبر الخادم غير متاح حالياً — سيُحفظ المزوّد بحالة pending_link (مقفل).',
    };
  }

  try {
    const res = await fetch(MUSAFIR_PROVIDER_LINK_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'link',
        ...payload,
      }),
    });

    if (res.status === 403) {
      return {
        status: 'forbidden',
        message: 'غير مصرّح — ربط حسابات المزوّدين متاح للمسؤول (admin) فقط.',
      };
    }

    if (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 503) {
      return {
        status: 'endpoint_unavailable',
        message: 'مسار الربط (/api/musafir/providers/link) غير مفعّل بعد على الخادم — سيُحفظ المزوّد بحالة pending_link ومقفل التفعيل.',
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      ownerUid?: string;
      authEmail?: string;
      linkedAt?: string;
      error?: string;
      message?: string;
    };

    if (!res.ok) {
      return {
        status: 'error',
        message: json.error || json.message || `تعذّر إتمام ربط حساب المزوّد (${res.status}).`,
      };
    }

    if (!isLinkedProviderOwnerUid(json.ownerUid)) {
      return {
        status: 'error',
        message: 'لم يرجع الخادم معرّف ownerUid صالحاً من Firebase Auth.',
      };
    }

    return {
      status: 'linked',
      ownerUid: json.ownerUid!.trim(),
      authEmail: json.authEmail,
      linkedAt: json.linkedAt || new Date().toISOString(),
    };
  } catch {
    return {
      status: 'endpoint_unavailable',
      message: 'تعذّر الوصول إلى مسار الربط (/api/musafir/providers/link) — سيُحفظ المزوّد بحالة pending_link ومقفل التفعيل.',
    };
  }
}

export async function syncMusafirLedgerEntryToCloud(
  entry: MusafirLedgerEntry,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  const entryOwnerUid = (entry.providerOwnerUid ?? '').trim();
  const expectedOwnerUid = (options?.expectedOwnerUid ?? '').trim();

  if (
    !isLinkedProviderOwnerUid(entryOwnerUid) ||
    (expectedOwnerUid && entryOwnerUid !== expectedOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'عدم تطابق معرّف المكتب المربوط (providerOwnerUid) — تعذّر رفع القيد المحاسبي إلى السحابة وبقي محفوظاً محلياً.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'الجهاز غير متصل بالإنترنت — بقي القيد محفوظاً محلياً في Outbox.',
    };
  }

  if (!entry.tripId || !VALID_ID_RE.test(entry.tripId.trim())) {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      message:
        'القيد المحاسبي العام غير مرتبط برحلة منشورة سحابياً أو لا تسمح قواعد Firestore الحالية بكتابة قيود مستقلة — محفوظ محلياً في Outbox.',
    };
  }

  try {
    const [{ db, auth }, providerCtx, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      getIsolatedProviderFirestore(),
      import('firebase/firestore'),
    ]);

    const isolatedUid = providerCtx.providerAuth.currentUser?.uid?.trim() ?? '';
    const primaryUid = auth?.currentUser?.uid?.trim() ?? '';
    const adminSession = primaryUid ? await resolveVerifiedMusafirAdminSession(primaryUid) : null;

    let targetDb = db;
    let actorUid = '';
    if (isolatedUid && isolatedUid === entryOwnerUid) {
      targetDb = providerCtx.providerDb;
      actorUid = isolatedUid;
    } else if (primaryUid && (primaryUid === entryOwnerUid || adminSession?.isAdmin)) {
      targetDb = db;
      actorUid = primaryUid;
    } else if (isolatedUid && isolatedUid !== entryOwnerUid) {
      return {
        ok: false,
        code: 'OWNER_UID_MISMATCH',
        message: 'رفض الرفع: جلسة المزوّد الحالية لا تطابق معرّف المالك (providerOwnerUid) لهذا القيد.',
      };
    } else {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'رفع القيد السحابي يتطلب جلسة مزوّد مربوطة أو مسؤول (Admin).',
      };
    }

    const tripRef = firestore.doc(targetDb, 'musafirTrips', entry.tripId.trim());
    let tripSnap;
    try {
      tripSnap = await firestore.getDocFromServer(tripRef);
    } catch {
      return {
        ok: false,
        code: 'NETWORK_UNAVAILABLE',
        message: 'تعذّر الوصول إلى السحابة للتحقق من ملكية الرحلة المرتبطة بالقيد.',
      };
    }

    if (!tripSnap.exists()) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'الرحلة المرتبطة غير مرفوعة على السحابة بعد — ارفع الرحلة أولاً ثم أعد رفع القيد.',
      };
    }

    const serverOwnerUid = String(tripSnap.data()?.ownerUid ?? '').trim();
    if (serverOwnerUid !== entryOwnerUid) {
      return {
        ok: false,
        code: 'OWNER_UID_MISMATCH',
        message: 'عدم تطابق providerOwnerUid مع مالك الرحلة على الخادم السحابي.',
      };
    }

    const safeBookingId =
      entry.bookingId && VALID_ID_RE.test(entry.bookingId.trim())
        ? entry.bookingId.trim()
        : entry.id.replace(/[^A-Za-z0-9_-]/g, '_');

    const auditDocId = `aud_ldg_${entry.id.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 96);
    const auditRef = firestore.doc(targetDb, 'musafirAuditLogs', auditDocId);

    const mappedAction =
      entry.entryType === 'booking_reversal' || entry.entryType === 'refund'
        ? 'booking_cancelled'
        : entry.entryType === 'platform_settlement'
          ? 'settlement_updated'
          : 'sync_succeeded';
    const mappedOpType =
      entry.entryType === 'booking_reversal' || entry.entryType === 'refund'
        ? 'cancel_booking'
        : entry.entryType === 'platform_settlement'
          ? 'update_settlement'
          : 'create_booking';

    const amountText =
      entry.debitAmount > 0
        ? `مدين ${entry.debitAmount} ${entry.currency}`
        : `دائن ${entry.creditAmount} ${entry.currency}`;
    const summaryText = `${entry.description} (${amountText})`.slice(0, 480);

    await firestore.setDoc(auditRef, {
      tripId: entry.tripId.trim(),
      bookingId: safeBookingId,
      providerOwnerUid: entryOwnerUid,
      actorUid,
      action: mappedAction,
      opType: mappedOpType,
      summary: summaryText,
      createdAt: firestore.serverTimestamp(),
    });

    return {
      ok: true,
      ownerUid: entryOwnerUid,
      providerId: entry.providerId.trim(),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message:
          'رفضت قواعد Firestore الحالية رفع القيد — بقي محفوظاً محلياً في طابور Outbox مع حالة فشل قابلة لإعادة الرفع.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `تعذّر رفع القيد إلى السحابة (${raw || 'خطأ شبكة'}).`,
    };
  }
}

export async function syncMusafirInquiryMessageToCloud(
  message: MusafirInquiryMessage,
  options?: { expectedOwnerUid?: string },
): Promise<PublishCloudTripResult> {
  const msgOwnerUid = (message.providerOwnerUid ?? '').trim();
  const expectedOwnerUid = (options?.expectedOwnerUid ?? '').trim();

  if (
    !isLinkedProviderOwnerUid(msgOwnerUid) ||
    (expectedOwnerUid && msgOwnerUid !== expectedOwnerUid)
  ) {
    return {
      ok: false,
      code: 'OWNER_UID_MISMATCH',
      message:
        'عدم تطابق معرّف المكتب المربوط (providerOwnerUid) — تعذّر رفع رسالة الاستفسار إلى السحابة وبقيت محفوظة محلياً.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'الجهاز غير متصل بالإنترنت — ستبقى رسالة الاستفسار في طابور Outbox.',
    };
  }

  if (!message.tripId || !VALID_ID_RE.test(message.tripId.trim())) {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      message: 'معرّف الرحلة غير صالح للمزامنة السحابية — بقيت الرسالة محفوظة محلياً في Outbox.',
    };
  }

  try {
    const [{ db, auth }, providerCtx, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      getIsolatedProviderFirestore(),
      import('firebase/firestore'),
    ]);

    const isolatedUid = providerCtx.providerAuth.currentUser?.uid?.trim() ?? '';
    const primaryUid = auth?.currentUser?.uid?.trim() ?? '';
    const adminSession = primaryUid ? await resolveVerifiedMusafirAdminSession(primaryUid) : null;

    let targetDb = db;
    let actorUid = '';

    if (message.senderRole === 'provider') {
      if (isolatedUid && isolatedUid === msgOwnerUid) {
        targetDb = providerCtx.providerDb;
        actorUid = isolatedUid;
      } else if (primaryUid && (primaryUid === msgOwnerUid || adminSession?.isAdmin)) {
        targetDb = db;
        actorUid = primaryUid;
      } else if (isolatedUid && isolatedUid !== msgOwnerUid) {
        return {
          ok: false,
          code: 'OWNER_UID_MISMATCH',
          message:
            'رفض الرفع: جلسة musafir-provider-auth الحالية لا تطابق معرّف المالك (providerOwnerUid) لهذه الرحلة.',
        };
      } else {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message: 'مزامنة رد المزوّد تتطلب جلسة musafir-provider-auth مطابقة أو مسؤول (Admin).',
        };
      }
    } else {
      if (primaryUid) {
        targetDb = db;
        actorUid = primaryUid;
      } else if (isolatedUid) {
        targetDb = providerCtx.providerDb;
        actorUid = isolatedUid;
      } else {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message: 'مزامنة الاستفسار سحابياً تتطلب جلسة دخول موثّقة.',
        };
      }
    }

    const tripRef = firestore.doc(targetDb, 'musafirTrips', message.tripId.trim());
    let tripSnap;
    try {
      tripSnap = await firestore.getDocFromServer(tripRef);
    } catch {
      return {
        ok: false,
        code: 'NETWORK_UNAVAILABLE',
        message: 'تعذّر الوصول إلى السحابة للتحقق من ملكية الرحلة المرتبطة بالاستفسار.',
      };
    }

    if (!tripSnap.exists()) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'الرحلة غير مرفوعة على السحابة بعد — بقيت الرسالة محفوظة محلياً في Outbox.',
      };
    }

    const serverOwnerUid = String(tripSnap.data()?.ownerUid ?? '').trim();
    if (serverOwnerUid !== msgOwnerUid) {
      return {
        ok: false,
        code: 'OWNER_UID_MISMATCH',
        message: 'عدم تطابق providerOwnerUid مع مالك الرحلة على الخادم السحابي.',
      };
    }

    const safeMessageDocId = message.messageId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96);
    const auditDocId = `aud_inq_${safeMessageDocId}`.slice(0, 120);
    const auditRef = firestore.doc(targetDb, 'musafirAuditLogs', auditDocId);
    const roleTag = message.senderRole === 'provider' ? 'رد مزوّد' : 'استفسار عميل';

    await firestore.setDoc(auditRef, {
      tripId: message.tripId.trim(),
      bookingId: safeMessageDocId,
      providerOwnerUid: msgOwnerUid,
      actorUid,
      action: 'sync_succeeded',
      opType: 'create_booking',
      summary: `${roleTag} (استفسار فقط — ${message.messageId}): ${message.text}`.slice(0, 480),
      createdAt: firestore.serverTimestamp(),
    });

    return {
      ok: true,
      ownerUid: msgOwnerUid,
      providerId: message.providerId.trim(),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message:
          'رفضت قواعد Firestore الحالية رفع رسالة الاستفسار — بقيت محفوظة محلياً في طابور Outbox مع إمكانية إعادة المحاولة.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `تعذّر مزامنة رسالة الاستفسار (${raw || 'خطأ شبكة'}).`,
    };
  }
}

export async function syncBookingPaymentLifecycleToCloud(
  booking: MusafirBooking,
): Promise<{ ok: boolean; code?: 'OFFLINE' | 'PERMISSION_DENIED' | 'ERROR'; message?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, code: 'OFFLINE', message: 'الجهاز غير متصل بالإنترنت.' };
  }
  try {
    const [{ db }, providerCtx, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      getIsolatedProviderFirestore(),
      import('firebase/firestore'),
    ]);
    const isolatedUid = providerCtx.providerAuth.currentUser?.uid?.trim() ?? '';
    const targetDb =
      isolatedUid && isolatedUid === (booking.providerOwnerUid ?? '').trim()
        ? providerCtx.providerDb
        : db;
    if (!targetDb) return { ok: false, code: 'ERROR', message: 'Firestore غير متاح.' };

    const ref = firestore.doc(targetDb, 'musafirBookings', booking.id);
    const payload: Record<string, unknown> = {
      status: booking.status,
      updatedAt: firestore.serverTimestamp(),
    };
    if (booking.paymentStatus) payload.paymentStatus = booking.paymentStatus;
    if (typeof booking.paymentDeadlineMinutes === 'number') {
      payload.paymentDeadlineMinutes = booking.paymentDeadlineMinutes;
    }
    if (booking.paymentDeadlineAt) payload.paymentDeadlineAt = booking.paymentDeadlineAt;
    if (booking.paymentConfirmedAt) payload.paymentConfirmedAt = booking.paymentConfirmedAt;
    if (booking.paymentConfirmedBy) payload.paymentConfirmedBy = booking.paymentConfirmedBy;
    if (Array.isArray(booking.banksSnapshot)) payload.banksSnapshot = booking.banksSnapshot.slice(0, 10);
    if (booking.rejectionReason) payload.rejectionReason = booking.rejectionReason.slice(0, 300);
    if (booking.cancelledReason) payload.cancelledReason = booking.cancelledReason.slice(0, 300);

    await firestore.updateDoc(ref, payload);
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    if (raw.toLowerCase().includes('permission-denied')) {
      return { ok: false, code: 'PERMISSION_DENIED', message: raw };
    }
    return { ok: false, code: 'ERROR', message: raw };
  }
}

export async function syncPassengerTransferToCloud(
  booking: MusafirBooking,
): Promise<{ ok: boolean; code?: 'OFFLINE' | 'PERMISSION_DENIED' | 'ERROR'; message?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, code: 'OFFLINE', message: 'الجهاز غير متصل بالإنترنت.' };
  }
  try {
    const [{ db }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    if (!db) return { ok: false, code: 'ERROR', message: 'Firestore غير متاح.' };

    const ref = firestore.doc(db, 'musafirBookings', booking.id);
    const payload: Record<string, unknown> = {
      paymentStatus: 'submitted',
      transferSubmittedAt: booking.transferSubmittedAt || new Date().toISOString(),
      updatedAt: firestore.serverTimestamp(),
    };
    if (booking.transferReference) {
      payload.transferReference = booking.transferReference.slice(0, 120);
    }
    if (booking.transferReceipt) {
      payload.transferReceipt = {
        type: booking.transferReceipt.type,
        fileKey: booking.transferReceipt.fileKey,
        mimeType: booking.transferReceipt.mimeType,
        status: booking.transferReceipt.status,
        uploadedAt: booking.transferReceipt.uploadedAt ?? '',
        sizeBytes: booking.transferReceipt.sizeBytes ?? 0,
        storageProvider: booking.transferReceipt.storageProvider ?? 'local_outbox',
        providerOwnerUid: booking.transferReceipt.providerOwnerUid,
        uploaderUid: booking.transferReceipt.uploaderUid,
      };
    }

    await firestore.updateDoc(ref, payload);
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    if (raw.toLowerCase().includes('permission-denied')) {
      return { ok: false, code: 'PERMISSION_DENIED', message: raw };
    }
    return { ok: false, code: 'ERROR', message: raw };
  }
}

export interface CloudOrphanSyncResult {
  archivedTripsCount: number;
  updatedBookingsCount: number;
  failedCount: number;
}

/**
 * Best-effort admin cloud update when a provider is deleted or orphaned records are cleaned.
 * - Archives trips on Firestore (`isPublished: false`, `publicationStatus: 'archived'`, `orphanedProvider: true`).
 * - Updates bookings on Firestore using Action F (`orphaned_provider` / archive fields) without touching financials.
 */
export async function syncOrphanedTripsAndBookingsToCloud(params: {
  tripIdsToArchive: string[];
  bookingsToUpdate: Array<{
    id: string;
    isArchived?: boolean;
    archivedAt?: string;
    archivedBy?: string;
    orphanedAt: string;
    orphanedReason: string;
  }>;
}): Promise<CloudOrphanSyncResult> {
  const result: CloudOrphanSyncResult = {
    archivedTripsCount: 0,
    updatedBookingsCount: 0,
    failedCount: 0,
  };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return result;
  }
  if (!params.tripIdsToArchive.length && !params.bookingsToUpdate.length) {
    return result;
  }
  try {
    const [{ db, auth }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    if (!auth.currentUser) {
      return result;
    }
    const nowIso = new Date().toISOString();

    for (const tripId of params.tripIdsToArchive) {
      if (!tripId) continue;
      try {
        await firestore.updateDoc(firestore.doc(db, 'musafirTrips', tripId), {
          isPublished: false,
          publicationStatus: 'archived',
          archivedAt: nowIso,
          orphanedProvider: true,
          orphanedAt: nowIso,
          updatedAt: firestore.serverTimestamp(),
        });
        result.archivedTripsCount += 1;
      } catch {
        result.failedCount += 1;
      }
    }

    for (const bk of params.bookingsToUpdate) {
      if (!bk.id) continue;
      try {
        const payload: Record<string, unknown> = {
          orphanedProvider: true,
          providerLifecycleStatus: 'orphaned_provider',
          orphanedAt: bk.orphanedAt || nowIso,
          orphanedReason: (bk.orphanedReason || 'حذف المكتب المرتبط').slice(0, 300),
          updatedAt: firestore.serverTimestamp(),
        };
        if (bk.isArchived) {
          payload.isArchived = true;
          payload.archivedAt = bk.archivedAt || nowIso;
          payload.archivedBy = bk.archivedBy || auth.currentUser.uid;
        }
        await firestore.updateDoc(firestore.doc(db, 'musafirBookings', bk.id), payload);
        result.updatedBookingsCount += 1;
      } catch {
        result.failedCount += 1;
      }
    }
  } catch {
    // non-fatal best-effort cloud sync
  }
  return result;
}

export interface DeleteAllCloudTripsResult {
  ok: boolean;
  deletedCount: number;
  failedCount: number;
  errorMessage?: string;
}

/**
 * Admin-only bounded batch delete of all documents in Firestore `musafirTrips`.
 * Uses `limit(100)` per loop iteration (max 10 iterations) to respect Firestore quotas.
 */
export async function deleteAllMusafirTripsFromCloud(): Promise<DeleteAllCloudTripsResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      deletedCount: 0,
      failedCount: 0,
      errorMessage: 'الجهاز غير متصل بالإنترنت — تم الحذف محلياً فقط.',
    };
  }
  try {
    const [{ db, auth }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    if (!auth.currentUser) {
      return {
        ok: false,
        deletedCount: 0,
        failedCount: 0,
        errorMessage: 'يرجى تسجيل دخول المسؤول (الأدمن) لحذف الرحلات من السحابة.',
      };
    }

    let deletedCount = 0;
    let failedCount = 0;
    const maxBatches = 10;

    for (let i = 0; i < maxBatches; i += 1) {
      const q = firestore.query(
        firestore.collection(db, 'musafirTrips'),
        firestore.limit(100),
      );
      const snap = await firestore.getDocs(q);
      if (snap.empty) break;

      const batch = firestore.writeBatch(db);
      for (const docSnap of snap.docs) {
        batch.delete(docSnap.ref);
      }
      try {
        await batch.commit();
        deletedCount += snap.size;
      } catch {
        for (const docSnap of snap.docs) {
          try {
            await firestore.deleteDoc(docSnap.ref);
            deletedCount += 1;
          } catch {
            failedCount += 1;
          }
        }
        break;
      }

      if (snap.size < 100) break;
    }

    return {
      ok: failedCount === 0,
      deletedCount,
      failedCount,
      errorMessage:
        failedCount > 0 ? `تعذّر حذف ${failedCount} رحلة من السحابة (تحقّق من صلاحيات المسؤول).` : undefined,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    return {
      ok: false,
      deletedCount: 0,
      failedCount: 0,
      errorMessage:
        lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')
          ? 'رفضت قواعد السحابة حذف الرحلات — تأكد من تسجيل الدخول بحساب المسؤول (الأدمن).'
          : `تعذّر حذف الرحلات من السحابة (${raw || 'خطأ غير معروف'}).`,
    };
  }
}

/**
 * Admin-only single trip delete in Firestore `musafirTrips/{tripId}`.
 * Works even if the trip has no linked providerOwnerUid (relying on `isMusafirAdmin()` in firestore.rules).
 */
export async function deleteSingleMusafirTripFromCloud(
  tripId: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const cleanId = tripId.trim();
  if (!cleanId) return { ok: true };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      errorMessage: 'الجهاز غير متصل بالإنترنت — حُذفت الرحلة محلياً فقط.',
    };
  }
  try {
    const [{ db, auth }, firestore] = await Promise.all([
      import('../../../lib/firebase'),
      import('firebase/firestore'),
    ]);
    if (!auth.currentUser) {
      return {
        ok: false,
        errorMessage: 'يرجى تسجيل دخول المسؤول (الأدمن) لحذف الرحلة من السحابة.',
      };
    }
    await firestore.deleteDoc(firestore.doc(db, 'musafirTrips', cleanId));
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    return {
      ok: false,
      errorMessage:
        lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')
          ? 'رفضت قواعد السحابة حذف الرحلة — تأكد من تسجيل الدخول بحساب المسؤول (الأدمن).'
          : `تعذّر حذف الرحلة من السحابة (${raw || 'خطأ غير معروف'}).`,
    };
  }
}





