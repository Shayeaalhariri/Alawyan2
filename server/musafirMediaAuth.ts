export const MUSAFIR_PRESIGN_TTL_SECONDS = 90;

export type MusafirCallerRole = 'admin' | 'musafir_provider' | 'driver' | 'passenger';

export interface ParsedStrictKycKey {
  fileKey: string;
  targetOwnerUid: string;
  filename: string;
}

export interface MusafirBookingRecord {
  id?: string;
  tripId?: string;
  ownerUid?: string;
  providerOwnerUid?: string;
  providerUid?: string;
  fileKey?: string;
  documentFileKey?: string;
  documents?: {
    id_card?: { fileKey?: string } | null;
    passport?: { fileKey?: string } | null;
  } | null;
}

export interface MusafirTripRecord {
  id?: string;
  ownerUid?: string;
  providerOwnerUid?: string;
  providerUid?: string;
  fileKey?: string;
  documentFileKey?: string;
  documents?: {
    id_card?: { fileKey?: string } | null;
    passport?: { fileKey?: string } | null;
  } | null;
}

export interface MusafirDownloadDecision {
  allowed: boolean;
  status: 200 | 400 | 403;
  role: MusafirCallerRole;
  reason:
    | 'admin_override'
    | 'provider_trip_owner_verified'
    | 'fallback_booking_ownership'
    | 'invalid_or_traversal_key'
    | 'owner_uid_mismatch'
    | 'unlinked_file_key'
    | 'trip_ownership_mismatch'
    | 'forbidden_role';
  fileKey: string;
  targetOwnerUid?: string;
  bookingId?: string;
  tripId?: string;
  ttlSeconds?: number;
}

export interface MusafirAuditEvent {
  event: 'musafir_document_access';
  severity: 'info' | 'warn';
  timestamp: string;
  uid: string;
  role: MusafirCallerRole;
  fileKey: string;
  allowed: boolean;
  status: number;
  reason: MusafirDownloadDecision['reason'];
  fallback?: boolean;
  bookingId?: string;
  tripId?: string;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)/i;
const STRICT_KYC_KEY_RE =
  /^kyc\/([a-zA-Z0-9_\-]{1,128})\/([a-zA-Z0-9_\-]{1,80})\.(jpg|jpeg|png|webp)$/;
const MUSAFIR_DOC_FILENAME_RE = /(?:^|_)(?:id_card|passport)(?:_|\.)/i;

export function hasUnsafeMediaKeyChars(rawKey: string): boolean {
  if (!rawKey) return true;
  if (CONTROL_CHAR_RE.test(rawKey)) return true;
  if (rawKey.includes('..') || rawKey.includes('\\') || rawKey.includes('//')) return true;
  if (ENCODED_TRAVERSAL_RE.test(rawKey)) return true;
  return false;
}

export function sanitizeAuditFileKey(rawKey: string): string {
  return String(rawKey || '')
    .replace(CONTROL_CHAR_RE, '')
    .trim()
    .slice(0, 260);
}

export function parseStrictKycFileKey(rawKey: string): ParsedStrictKycKey | null {
  if (typeof rawKey !== 'string') return null;
  // Reject control characters before trimming so trailing/leading \r\n\0 cannot slip through.
  if (hasUnsafeMediaKeyChars(rawKey)) return null;
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed !== rawKey) return null;
  if (!trimmed.startsWith('kyc/')) return null;

  const match = STRICT_KYC_KEY_RE.exec(trimmed);
  if (!match) return null;

  const targetOwnerUid = match[1];
  const filename = `${match[2]}.${match[3]}`;
  return {
    fileKey: trimmed,
    targetOwnerUid,
    filename,
  };
}

export function isMusafirTravelDocKey(rawKey: string): boolean {
  const parsed = parseStrictKycFileKey(rawKey);
  if (!parsed) return false;
  return MUSAFIR_DOC_FILENAME_RE.test(parsed.filename);
}

export function resolveMusafirCallerRole(params: {
  tokenRole?: unknown;
  userDoc?: Record<string, unknown> | null;
  isSuperAdmin: boolean;
}): { role: MusafirCallerRole; isAdmin: boolean } {
  const { tokenRole, userDoc, isSuperAdmin } = params;
  if (isSuperAdmin) {
    return { role: 'admin', isAdmin: true };
  }

  const docStatus = typeof userDoc?.status === 'string' ? userDoc.status : undefined;
  const isDocActive = !docStatus || docStatus === 'active';
  const docRole = typeof userDoc?.role === 'string' ? userDoc.role : undefined;
  const claimRole = typeof tokenRole === 'string' ? tokenRole : undefined;

  if ((docRole === 'admin' && isDocActive) || (docRole === 'super_admin' && isDocActive)) {
    return { role: 'admin', isAdmin: true };
  }
  if (claimRole === 'admin' || claimRole === 'super_admin') {
    if (!docStatus || docStatus === 'active') {
      return { role: 'admin', isAdmin: true };
    }
  }

  if ((docRole === 'musafir_provider' && isDocActive) || (claimRole === 'musafir_provider' && isDocActive)) {
    return { role: 'musafir_provider', isAdmin: false };
  }

  if (docRole === 'driver' || claimRole === 'driver') {
    return { role: 'driver', isAdmin: false };
  }

  return { role: 'passenger', isAdmin: false };
}

function recordLinksFileKey(
  record: MusafirBookingRecord | MusafirTripRecord,
  fileKey: string
): boolean {
  if (record.documents?.id_card?.fileKey === fileKey) return true;
  if (record.documents?.passport?.fileKey === fileKey) return true;
  if (record.fileKey === fileKey) return true;
  if (record.documentFileKey === fileKey) return true;
  return false;
}

function recordOwnedByProvider(
  record: MusafirBookingRecord | MusafirTripRecord,
  uid: string
): boolean {
  return (
    record.providerOwnerUid === uid ||
    record.ownerUid === uid ||
    record.providerUid === uid
  );
}

export async function authorizeMusafirKycDownload(params: {
  rawKey: string;
  callerUid: string;
  callerRole: MusafirCallerRole;
  isAdmin: boolean;
  fetchProviderBookings: (providerUid: string) => Promise<MusafirBookingRecord[]>;
  fetchTripById: (tripId: string) => Promise<MusafirTripRecord | null>;
  fetchProviderTrips?: (providerUid: string) => Promise<MusafirTripRecord[]>;
}): Promise<MusafirDownloadDecision> {
  const {
    rawKey,
    callerUid,
    callerRole,
    isAdmin,
    fetchProviderBookings,
    fetchTripById,
    fetchProviderTrips,
  } = params;

  const parsed = parseStrictKycFileKey(rawKey);
  if (!parsed) {
    return {
      allowed: false,
      status: 400,
      role: callerRole,
      reason: 'invalid_or_traversal_key',
      fileKey: sanitizeAuditFileKey(rawKey),
    };
  }

  if (isAdmin) {
    return {
      allowed: true,
      status: 200,
      role: 'admin',
      reason: 'admin_override',
      fileKey: parsed.fileKey,
      targetOwnerUid: parsed.targetOwnerUid,
      ttlSeconds: MUSAFIR_PRESIGN_TTL_SECONDS,
    };
  }

  if (callerRole === 'musafir_provider') {
    if (!callerUid) {
      return {
        allowed: false,
        status: 403,
        role: 'musafir_provider',
        reason: 'owner_uid_mismatch',
        fileKey: parsed.fileKey,
        targetOwnerUid: parsed.targetOwnerUid,
      };
    }

    const isOwnerPathMatch = callerUid === parsed.targetOwnerUid;

    // Defense-in-depth: always verify actual booking/trip ownership in Firestore first.
    const bookings = await fetchProviderBookings(callerUid);
    const matchingBooking = bookings.find(
      (b) => recordOwnedByProvider(b, callerUid) && recordLinksFileKey(b, parsed.fileKey)
    );

    if (matchingBooking) {
      const tripId =
        typeof matchingBooking.tripId === 'string' ? matchingBooking.tripId.trim() : '';
      if (tripId) {
        const trip = await fetchTripById(tripId);
        if (!trip || !recordOwnedByProvider(trip, callerUid)) {
          return {
            allowed: false,
            status: 403,
            role: 'musafir_provider',
            reason: 'trip_ownership_mismatch',
            fileKey: parsed.fileKey,
            targetOwnerUid: parsed.targetOwnerUid,
            bookingId: matchingBooking.id,
            tripId,
          };
        }
      }

      return {
        allowed: true,
        status: 200,
        role: 'musafir_provider',
        reason: isOwnerPathMatch ? 'provider_trip_owner_verified' : 'fallback_booking_ownership',
        fileKey: parsed.fileKey,
        targetOwnerUid: parsed.targetOwnerUid,
        bookingId: matchingBooking.id,
        tripId: tripId || undefined,
        ttlSeconds: MUSAFIR_PRESIGN_TTL_SECONDS,
      };
    }

    if (fetchProviderTrips) {
      const trips = await fetchProviderTrips(callerUid);
      const matchingTrip = trips.find(
        (t) => recordOwnedByProvider(t, callerUid) && recordLinksFileKey(t, parsed.fileKey)
      );
      if (matchingTrip) {
        return {
          allowed: true,
          status: 200,
          role: 'musafir_provider',
          reason: isOwnerPathMatch ? 'provider_trip_owner_verified' : 'fallback_booking_ownership',
          fileKey: parsed.fileKey,
          targetOwnerUid: parsed.targetOwnerUid,
          tripId: matchingTrip.id,
          ttlSeconds: MUSAFIR_PRESIGN_TTL_SECONDS,
        };
      }
    }

    return {
      allowed: false,
      status: 403,
      role: 'musafir_provider',
      reason: isOwnerPathMatch ? 'unlinked_file_key' : 'owner_uid_mismatch',
      fileKey: parsed.fileKey,
      targetOwnerUid: parsed.targetOwnerUid,
    };
  }

  return {
    allowed: false,
    status: 403,
    role: callerRole,
    reason: 'forbidden_role',
    fileKey: parsed.fileKey,
    targetOwnerUid: parsed.targetOwnerUid,
  };
}

export function buildMusafirAuditEvent(params: {
  uid: string;
  decision: MusafirDownloadDecision;
  now?: Date;
}): MusafirAuditEvent {
  const { uid, decision, now = new Date() } = params;
  const isFallback = decision.reason === 'fallback_booking_ownership';
  const event: MusafirAuditEvent = {
    event: 'musafir_document_access',
    severity: !decision.allowed || isFallback ? 'warn' : 'info',
    timestamp: now.toISOString(),
    uid: String(uid || 'unknown'),
    role: decision.role,
    fileKey: sanitizeAuditFileKey(decision.fileKey),
    allowed: decision.allowed,
    status: decision.status,
    reason: decision.reason,
  };
  if (isFallback) event.fallback = true;
  if (decision.bookingId) event.bookingId = decision.bookingId;
  if (decision.tripId) event.tripId = decision.tripId;
  return event;
}
