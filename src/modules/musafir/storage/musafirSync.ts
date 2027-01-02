import type {
  BookingKind,
  CustomerType,
  MusafirBooking,
  MusafirOutboxItem,
  MusafirPassengerInfo,
  MusafirShipmentDetails,
  MusafirSyncSummary,
  MusafirTrip,
  RequiredDocumentType,
  TravelDocumentType,
  MusafirTravelDocumentMeta,
} from '../types/musafir';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  calculateMusafirFinancials,
  resolveCommissionSpec,
} from '../utils/musafirFinance';
import {
  calculateParcelPrice,
  commitUploadedDocument,
  getDeletedMusafirProviderIds,
  getMusafirBookings,
  getMusafirOutboxItems,
  getMusafirProviders,
  getMusafirTrips,
  getTempDocumentBlob,
  markBookingSyncState,
  markTripSyncState,
  reconcileStaleLocalBookingOutbox,
  recordAdminBookingFailureDiagnostic,
  recordMusafirAuditLog,
  retryUploadMusafirInquiryMessage,
  retryUploadMusafirLedgerEntry,
  retryUploadMusafirTrip,
  saveMusafirOutboxItem,
  type AdminBookingFailureDiagnostic,
} from './musafirDb';
import {
  deleteMusafirTripFromCloud,
  getIsolatedProviderFirestore,
  normalizeMusafirPhone,
  setMusafirTripPublishedInCloud,
  updateMusafirTripInCloud,
} from './musafirAuth';
import { uploadTravelDocumentToPrivateStorage } from '../utils/musafirDocuments';

/**
 * Isolated Firestore collection names (never overlaps with existing Aden collections).
 * Note: To enable live cloud writes, allow authenticated access to these collections
 * in firestore.rules outside this Zero-Regression module phase.
 */
export const MUSAFIR_CLOUD_COLLECTIONS = {
  trips: 'musafirTrips',
  bookings: 'musafirBookings',
  auditLogs: 'musafirAuditLogs',
} as const;

export type CloudCommitResult =
  | { ok: true; serverVersion: number; alreadyProcessed?: boolean }
  | {
      ok: false;
      code:
        | 'CAPACITY_CONFLICT'
        | 'VERSION_CONFLICT'
        | 'PERMISSION_DENIED'
        | 'OWNER_UID_MISMATCH'
        | 'DUPLICATE_PHONE_BOOKING'
        | 'NETWORK_UNAVAILABLE';
      message: string;
      conflictingSeats?: string[];
      existingBookingRef?: string;
    };

export interface MusafirCloudAdapter {
  readonly name: string;
  commitOperation(op: MusafirOutboxItem): Promise<CloudCommitResult>;
}

/**
 * Optional Firestore Transaction Adapter.
 * Uses Firestore runTransaction() with server-side seat locks & idempotency keys
 * to prevent double-booking between mobile app and agency walk-in counters.
 * Gracefully downgrades to PERMISSION_DENIED / NETWORK_UNAVAILABLE when offline
 * or when firestore.rules has not yet enabled the isolated musafir collections.
 */
export function createFirestoreMusafirAdapter(): MusafirCloudAdapter {
  return {
    name: 'firestore_transaction',
    async commitOperation(op: MusafirOutboxItem): Promise<CloudCommitResult> {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return {
          ok: false,
          code: 'NETWORK_UNAVAILABLE',
          message: 'الجهاز غير متصل بالإنترنت؛ ستبقى العملية في طابور المزامنة.',
        };
      }

      try {
        const [{ db, auth }, firestore] = await Promise.all([
          import('../../../lib/firebase'),
          import('firebase/firestore'),
        ]);

        if (!auth.currentUser) {
          try {
            const { signInAnonymously } = await import('firebase/auth');
            await signInAnonymously(auth);
          } catch {
            // ignore
          }
        }

        if (!auth.currentUser) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            message: 'المزامنة السحابية تتطلب جلسة Firebase موثّقة.',
          };
        }

        const tripRef = firestore.doc(db, MUSAFIR_CLOUD_COLLECTIONS.trips, op.tripId);
        const bookingRef = firestore.doc(db, MUSAFIR_CLOUD_COLLECTIONS.bookings, op.bookingId);
        const auditRef = firestore.doc(
          db,
          MUSAFIR_CLOUD_COLLECTIONS.auditLogs,
          `aud_${op.opId}`,
        );

        if (op.type === 'create_booking' && op.bookingKind !== 'parcel') {
          const payloadNormPhone = String(op.payload.normalizedPhone ?? '').trim();
          if (payloadNormPhone) {
            try {
              const dupQuery = firestore.query(
                firestore.collection(db, MUSAFIR_CLOUD_COLLECTIONS.bookings),
                firestore.where('tripId', '==', op.tripId),
                firestore.where('normalizedPhone', '==', payloadNormPhone),
              );
              const dupSnap = await firestore.getDocs(dupQuery);
              const activeDup = dupSnap.docs.find((d) => {
                if (d.id === op.bookingId) return false;
                const data = d.data() as { status?: string; kind?: string };
                return (
                  data.kind !== 'parcel' &&
                  data.status !== 'cancelled' &&
                  data.status !== 'rejected'
                );
              });
              if (activeDup) {
                const ref = String(
                  (activeDup.data() as { referenceCode?: string }).referenceCode ?? activeDup.id,
                );
                return {
                  ok: false,
                  code: 'DUPLICATE_PHONE_BOOKING',
                  existingBookingRef: ref,
                  message: `DUPLICATE_PHONE_BOOKING: يوجد حجز نشط على السحابة بنفس رقم الهاتف لهذه الرحلة (مرجع الحجز السابق: ${ref}).`,
                };
              }
            } catch {
              // Ignore missing index or restricted read permissions during pre-check;
              // the transaction below still surfaces real PERMISSION_DENIED / OWNER_UID_MISMATCH errors.
            }
          }
        }

        const txResult = await firestore.runTransaction(db, async (tx) => {
          const tripSnap = await tx.get(tripRef);
          const bookingSnap = await tx.get(bookingRef);

          if (op.type === 'create_booking') {
            if (bookingSnap.exists()) {
              const existingData = bookingSnap.data() as {
                idempotencyKey?: string;
                status?: string;
                providerOwnerUid?: string;
              };
              if (
                existingData?.idempotencyKey === op.idempotencyKey ||
                (existingData?.status === 'confirmed' && op.payload.status === 'confirmed')
              ) {
                return {
                  ok: true as const,
                  serverVersion: Number(tripSnap.data()?.version ?? 1),
                  alreadyProcessed: true,
                };
              }
              const existingOwner = String(existingData?.providerOwnerUid ?? '').trim();
              const payloadOwner = String(op.payload.providerOwnerUid ?? '').trim();
              if (existingOwner && payloadOwner && existingOwner !== payloadOwner) {
                return {
                  ok: false as const,
                  code: 'OWNER_UID_MISMATCH' as const,
                  message: `OWNER_UID_MISMATCH: عدم تطابق providerOwnerUid مع الوثيقة السحابية للحجز (${payloadOwner.slice(0, 8)} ≠ ${existingOwner.slice(0, 8)}).`,
                };
              }
              if (existingData?.status === 'cancelled' || existingData?.status === 'rejected') {
                return {
                  ok: false as const,
                  code: 'VERSION_CONFLICT' as const,
                  message: 'الحجز ملغي أو مرفوض سحابياً بالفعل.',
                };
              }
              return {
                ok: false as const,
                code: 'PERMISSION_DENIED' as const,
                message:
                  'PERMISSION_DENIED: الحجز موجود سحابياً بالفعل، وقواعد firestore.rules الحالية تسمح للمكتب بتحديث status إلى cancelled فقط دون confirmed. حُفظ القبول محلياً في IndexedDB وOutbox.',
              };
            }

            if (tripSnap.exists()) {
              const serverTrip = tripSnap.data() as {
                ownerUid?: string;
                providerOwnerUid?: string;
                providerId?: string;
                isPublished?: boolean;
                publicationStatus?: string;
                archivedAt?: string;
                orphanedProvider?: boolean;
                version?: number;
                seatsTotal?: number;
                fullCharterBookingId?: string | null;
                seats?: Array<{ seatNumber: string; status: string; reservedByBookingId?: string }>;
                parcelCount?: number;
              };
              const serverSeats = serverTrip.seats ?? [];
              const serverVersion =
                typeof serverTrip.version === 'number' && Number.isFinite(serverTrip.version)
                  ? serverTrip.version
                  : 0;
              const serverOwnerUid = String(serverTrip.ownerUid ?? serverTrip.providerOwnerUid ?? '').trim();
              const payloadOwnerUid = String(op.payload.providerOwnerUid ?? '').trim();
              const serverProviderId = String(serverTrip.providerId ?? '').trim();
              const payloadProviderId = String(op.payload.providerId ?? '').trim();

              if (
                op.channel !== 'office_walk_in' &&
                (serverTrip.isPublished === false ||
                  serverTrip.publicationStatus === 'archived' ||
                  Boolean(serverTrip.archivedAt) ||
                  serverTrip.orphanedProvider === true)
              ) {
                return {
                  ok: false as const,
                  code: 'PERMISSION_DENIED' as const,
                  message:
                    'PERMISSION_DENIED: هذه الرحلة غير منشورة أو مؤرشفة أو مرتبطة بمكتب محذوف على الخادم.',
                };
              }

              if (serverOwnerUid && payloadOwnerUid && serverOwnerUid !== payloadOwnerUid) {
                return {
                  ok: false as const,
                  code: 'OWNER_UID_MISMATCH' as const,
                  message: `عدم تطابق providerOwnerUid بين الحجز المحلي والرحلة على الخادم (${payloadOwnerUid.slice(0, 8)} ≠ ${serverOwnerUid.slice(0, 8)}).`,
                };
              }
              if (serverProviderId && payloadProviderId && serverProviderId !== payloadProviderId) {
                // Soft reconcile: server is source of truth for providerId and ownerUid
              }

              const providerOwnerUid = serverOwnerUid || payloadOwnerUid || auth.currentUser!.uid;
              const resolvedProviderId = serverProviderId || payloadProviderId || null;
              const serverTimestamp = firestore.serverTimestamp();
              let nextSeats = serverSeats;
              let nextParcelCount = Number(serverTrip.parcelCount ?? 0);
              let nextFullCharterId = serverTrip.fullCharterBookingId ?? null;

              if (op.bookingKind === 'full_vehicle') {
                const occupied = serverSeats
                  .filter((s) => s.status !== 'available')
                  .map((s) => s.seatNumber);
                if (serverTrip.fullCharterBookingId || occupied.length > 0) {
                  return {
                    ok: false as const,
                    code: 'CAPACITY_CONFLICT' as const,
                    message: 'تعذّر تأكيد المركبة الكاملة لوجود حجز متزامن على الخادم.',
                    conflictingSeats: occupied,
                  };
                }
                nextSeats = serverSeats.map((s) => ({
                  ...s,
                  status: 'charter_locked',
                  reservedByBookingId: op.bookingId,
                  channel: op.channel,
                }));
                nextFullCharterId = op.bookingId;
              } else if (op.bookingKind === 'seat') {
                if (serverTrip.fullCharterBookingId) {
                  return {
                    ok: false as const,
                    code: 'CAPACITY_CONFLICT' as const,
                    message: 'المركبة محجوزة بالكامل على الخادم من جهاز آخر.',
                    conflictingSeats: op.seatNumbers,
                  };
                }
                const seatMap = new Map(serverSeats.map((s) => [s.seatNumber, s]));
                const conflicts = op.seatNumbers.filter((num) => {
                  const s = seatMap.get(num);
                  return !s || s.status !== 'available';
                });
                if (conflicts.length > 0) {
                  return {
                    ok: false as const,
                    code: 'CAPACITY_CONFLICT' as const,
                    message: `المقعد (${conflicts.join(', ')}) محجوز مسبقاً على الخادم عبر جهاز آخر أو شباك المكتب.`,
                    conflictingSeats: conflicts,
                  };
                }
                nextSeats = serverSeats.map((s) =>
                  op.seatNumbers.includes(s.seatNumber)
                    ? { ...s, status: 'booked', reservedByBookingId: op.bookingId, channel: op.channel }
                    : s,
                );
              } else if (op.bookingKind === 'parcel') {
                // Parcel isolation: increment parcelCount only, never touch seats
                nextParcelCount += 1;
              }

              const nextSeatsAvailable = nextSeats.filter((s) => s.status === 'available').length;

              const nextTripPayload: Record<string, unknown> = {
                seats: nextSeats,
                seatsAvailable: nextSeatsAvailable,
                parcelCount: nextParcelCount,
                version: serverVersion + 1,
                updatedAt: serverTimestamp,
              };
              if (nextFullCharterId !== null || serverTrip.fullCharterBookingId !== undefined) {
                nextTripPayload.fullCharterBookingId = nextFullCharterId;
              }

              tx.update(tripRef, nextTripPayload);

              const rawNormPhone = String(op.payload.normalizedPhone ?? '').trim();
              const safeNormPhone = /^\+?[0-9]{6,20}$/.test(rawNormPhone) ? rawNormPhone : null;
              const rawThreadId = String(op.payload.inquiryThreadId ?? '').trim();
              const safeThreadId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawThreadId) ? rawThreadId : null;
              const rawReqDoc = String(op.payload.requiredDocumentType ?? '').trim();
              const safeReqDoc = ['none', 'id_card', 'passport', 'both'].includes(rawReqDoc)
                ? rawReqDoc
                : null;
              const rawBookedByLabel = String(op.payload.bookedByLabel ?? '').trim();
              const safeBookedByLabel = rawBookedByLabel ? rawBookedByLabel.slice(0, 120) : null;
              const rawRefCode = String(op.payload.referenceCode ?? '').trim();
              const safeRefCode =
                rawRefCode.length >= 4 && rawRefCode.length <= 32
                  ? rawRefCode
                  : `MSF-${op.bookingId.slice(-6).toUpperCase()}`.slice(0, 32);
              const rawDocs = op.payload.documents;
              const safeDocs =
                rawDocs && typeof rawDocs === 'object' && !Array.isArray(rawDocs)
                  ? Object.fromEntries(Object.entries(rawDocs as Record<string, unknown>).slice(0, 4))
                  : null;
              const safeChannel =
                op.channel === 'office_walk_in' && providerOwnerUid === auth.currentUser!.uid
                  ? 'office_walk_in'
                  : 'app';

              const safePaymentStatus =
                op.payload.paymentStatus === 'awaiting_payment' ? 'awaiting_payment' : 'unpaid';

              tx.set(bookingRef, {
                tripId: op.tripId,
                providerId: resolvedProviderId,
                providerOwnerUid,
                passengerUid: auth.currentUser!.uid,
                referenceCode: safeRefCode,
                kind: op.payload.kind,
                customerType: op.payload.customerType,
                channel: safeChannel,
                bookedByUserId: auth.currentUser!.uid,
                bookedByLabel: safeBookedByLabel,
                seatNumbers: op.payload.seatNumbers,
                passenger: op.payload.passenger ?? null,
                shipment: op.payload.shipment ?? null,
                financials: {
                  ...(op.payload.financials as Record<string, unknown>),
                  settlementStatus: 'unsettled',
                },
                status: op.payload.status,
                paymentStatus: safePaymentStatus,
                documents: safeDocs,
                inquiryThreadId: safeThreadId,
                requiredDocumentType: safeReqDoc,
                normalizedPhone: safeNormPhone,
                idempotencyKey: op.idempotencyKey,
                createdAt: serverTimestamp,
                updatedAt: serverTimestamp,
              });
              return {
                ok: true as const,
                serverVersion: serverVersion + 1,
                postCommitAuditOwnerUid: providerOwnerUid,
              };
            }

            // Trip document does not exist yet on server -> seed-guarded initial create blocked
            return {
              ok: false as const,
              code: 'VERSION_CONFLICT' as const,
              message: 'رحلة مسافر غير منشورة سحابياً بعد؛ محفوظة محلياً فقط.',
            };
          }

          if (op.type === 'cancel_booking' || op.type === 'delete_booking') {
            if (!tripSnap.exists()) {
              return {
                ok: false as const,
                code: 'VERSION_CONFLICT' as const,
                message: 'وثيقة الرحلة غير موجودة على الخادم لإتمام الإلغاء/الحذف.',
              };
            }
            const data = tripSnap.data() as {
              ownerUid?: string;
              version?: number;
              fullCharterBookingId?: string | null;
              seats?: Array<{ seatNumber: string; status: string; reservedByBookingId?: string }>;
              parcelCount?: number;
            };
            const serverVersion = Number(data.version ?? 1);
            const serverSeats = data.seats ?? [];
            const providerOwnerUid = data.ownerUid ?? auth.currentUser!.uid;
            const serverTimestamp = firestore.serverTimestamp();
            const isFullCharter = op.bookingKind === 'full_vehicle';
            const nextSeats =
              op.bookingKind === 'parcel'
                ? serverSeats
                : serverSeats.map((s) =>
                    s.reservedByBookingId === op.bookingId ||
                    (isFullCharter && s.status === 'charter_locked')
                      ? { seatNumber: s.seatNumber, status: 'available' }
                      : s,
                  );
            const nextSeatsAvailable = nextSeats.filter((s) => s.status === 'available').length;

            tx.update(tripRef, {
              seats: nextSeats,
              seatsAvailable: nextSeatsAvailable,
              fullCharterBookingId:
                data.fullCharterBookingId === op.bookingId ? null : data.fullCharterBookingId ?? null,
              parcelCount:
                op.bookingKind === 'parcel'
                  ? Math.max(0, Number(data.parcelCount ?? 0) - 1)
                  : Number(data.parcelCount ?? 0),
              version: serverVersion + 1,
              updatedAt: serverTimestamp,
            });
            if (op.type === 'delete_booking') {
              if (bookingSnap.exists()) {
                tx.delete(bookingRef);
              }
            } else {
              tx.update(bookingRef, {
                status: 'cancelled',
                updatedAt: serverTimestamp,
              });
            }
            tx.set(auditRef, {
              tripId: op.tripId,
              bookingId: op.bookingId,
              providerOwnerUid,
              actorUid: auth.currentUser!.uid,
              action:
                op.type === 'delete_booking'
                  ? 'booking_deleted'
                  : isFullCharter
                    ? 'full_charter_unlocked'
                    : op.bookingKind === 'parcel'
                      ? 'parcel_cancelled'
                      : 'booking_cancelled',
              opType: op.type,
              createdAt: serverTimestamp,
            });
            return { ok: true as const, serverVersion: serverVersion + 1 };
          }

          // update_settlement (admin-only per firestore.rules)
          const tripOwnerUid = (tripSnap.data() as { ownerUid?: string } | undefined)?.ownerUid ?? auth.currentUser!.uid;
          const serverTimestamp = firestore.serverTimestamp();
          tx.update(bookingRef, {
            'financials.settlementStatus': op.payload.nextStatus,
            updatedAt: serverTimestamp,
          });
          tx.set(auditRef, {
            tripId: op.tripId,
            bookingId: op.bookingId,
            providerOwnerUid: tripOwnerUid,
            actorUid: auth.currentUser!.uid,
            action: 'settlement_updated',
            opType: op.type,
            nextStatus: op.payload.nextStatus,
            createdAt: serverTimestamp,
          });
          return { ok: true as const, serverVersion: 1 };
        });

        if (txResult.ok && 'postCommitAuditOwnerUid' in txResult && txResult.postCommitAuditOwnerUid) {
          void firestore
            .setDoc(auditRef, {
              tripId: op.tripId,
              bookingId: op.bookingId,
              providerOwnerUid: txResult.postCommitAuditOwnerUid,
              actorUid: auth.currentUser!.uid,
              action:
                op.bookingKind === 'full_vehicle'
                  ? 'full_charter_locked'
                  : op.bookingKind === 'parcel'
                    ? 'parcel_registered'
                    : 'booking_created',
              opType: op.type,
              createdAt: firestore.serverTimestamp(),
            })
            .catch(() => {});
        }

        return txResult;
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        const msg = raw.toLowerCase();
        if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            message: `PERMISSION_DENIED: رفضت قواعد firestore.rules الحالية إرسال الحجز إلى musafirBookings (${raw}) — بقي الحجز محفوظاً محلياً في Outbox.`,
          };
        }
        return {
          ok: false,
          code: 'NETWORK_UNAVAILABLE',
          message: `NETWORK_UNAVAILABLE: تعذّر الوصول إلى الخادم السحابي الآن (${raw || 'خطأ شبكة'}). سيُعاد الإرسال تلقائياً أو يدوياً من Outbox.`,
        };
      }
    },
  };
}

/**
 * Deterministic in-memory server transaction simulator strictly for QA verification
 * of multi-device CAPACITY_CONFLICT & idempotency without mutating Firestore.
 */
export function createSimulatedCloudLockAdapter(initialTrips: MusafirTrip[]) {
  const serverTrips = new Map<
    string,
    {
      version: number;
      fullCharterBookingId?: string;
      seats: Map<string, { status: string; reservedByBookingId?: string }>;
      parcelCount: number;
      activePhones: Map<string, { bookingId: string; referenceCode: string }>;
    }
  >();
  const processedKeys = new Set<string>();

  for (const t of initialTrips) {
    serverTrips.set(t.id, {
      version: t.version,
      fullCharterBookingId: t.fullCharterBookingId,
      seats: new Map(
        t.seats.map((s) => [s.seatNumber, { status: s.status, reservedByBookingId: s.reservedByBookingId }]),
      ),
      parcelCount: t.parcelCount,
      activePhones: new Map(),
    });
  }

  const adapter: MusafirCloudAdapter = {
    name: 'simulated_server_lock',
    async commitOperation(op: MusafirOutboxItem): Promise<CloudCommitResult> {
      if (processedKeys.has(op.idempotencyKey)) {
        const cur = serverTrips.get(op.tripId);
        return { ok: true, serverVersion: cur?.version ?? 1, alreadyProcessed: true };
      }

      const trip = serverTrips.get(op.tripId);
      if (!trip) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'الرحلة غير موجودة في الخادم التجريبي.',
        };
      }

      if (op.type === 'create_booking') {
        const normPhone = String(op.payload.normalizedPhone ?? '').trim();
        if (op.bookingKind !== 'parcel' && normPhone) {
          const existingPhone = trip.activePhones.get(normPhone);
          if (existingPhone && existingPhone.bookingId !== op.bookingId) {
            return {
              ok: false,
              code: 'DUPLICATE_PHONE_BOOKING',
              existingBookingRef: existingPhone.referenceCode,
              message: `DUPLICATE_PHONE_BOOKING: يوجد حجز نشط على الخادم بنفس رقم الهاتف لهذه الرحلة (مرجع الحجز السابق: ${existingPhone.referenceCode}).`,
            };
          }
        }
        if (op.bookingKind === 'parcel') {
          trip.parcelCount += 1;
          trip.version += 1;
          processedKeys.add(op.idempotencyKey);
          return { ok: true, serverVersion: trip.version };
        }
        if (op.bookingKind === 'full_vehicle') {
          const occupied: string[] = [];
          trip.seats.forEach((v, k) => {
            if (v.status !== 'available') occupied.push(k);
          });
          if (trip.fullCharterBookingId || occupied.length > 0) {
            return {
              ok: false,
              code: 'CAPACITY_CONFLICT',
              message: 'تعذّر قفل المركبة الكاملة لوجود حجز متزامن على الخادم.',
              conflictingSeats: occupied,
            };
          }
          trip.fullCharterBookingId = op.bookingId;
          trip.seats.forEach((v) => {
            v.status = 'charter_locked';
            v.reservedByBookingId = op.bookingId;
          });
          if (normPhone) {
            trip.activePhones.set(normPhone, {
              bookingId: op.bookingId,
              referenceCode: String(op.payload.referenceCode ?? op.bookingId),
            });
          }
          trip.version += 1;
          processedKeys.add(op.idempotencyKey);
          return { ok: true, serverVersion: trip.version };
        }
        // Seat lock check
        if (trip.fullCharterBookingId) {
          return {
            ok: false,
            code: 'CAPACITY_CONFLICT',
            message: 'المركبة محجوزة بالكامل بالفعل على الخادم.',
            conflictingSeats: op.seatNumbers,
          };
        }
        const conflicts = op.seatNumbers.filter((num) => trip.seats.get(num)?.status !== 'available');
        if (conflicts.length > 0) {
          return {
            ok: false,
            code: 'CAPACITY_CONFLICT',
            message: `CAPACITY_CONFLICT: المقعد (${conflicts.join(', ')}) سبق حجزه عبر شباك المكتب أو جهاز آخر.`,
            conflictingSeats: conflicts,
          };
        }
        for (const num of op.seatNumbers) {
          const seat = trip.seats.get(num);
          if (seat) {
            seat.status = 'booked';
            seat.reservedByBookingId = op.bookingId;
          }
        }
        if (normPhone) {
          trip.activePhones.set(normPhone, {
            bookingId: op.bookingId,
            referenceCode: String(op.payload.referenceCode ?? op.bookingId),
          });
        }
        trip.version += 1;
        processedKeys.add(op.idempotencyKey);
        return { ok: true, serverVersion: trip.version };
      }

      if (op.type === 'cancel_booking') {
        if (op.bookingKind === 'parcel') {
          trip.parcelCount = Math.max(0, trip.parcelCount - 1);
        } else {
          if (trip.fullCharterBookingId === op.bookingId) {
            trip.fullCharterBookingId = undefined;
          }
          trip.seats.forEach((v) => {
            if (
              v.reservedByBookingId === op.bookingId ||
              (op.bookingKind === 'full_vehicle' && v.status === 'charter_locked')
            ) {
              v.status = 'available';
              v.reservedByBookingId = undefined;
            }
          });
          trip.activePhones.forEach((val, key) => {
            if (val.bookingId === op.bookingId) {
              trip.activePhones.delete(key);
            }
          });
        }
        trip.version += 1;
        processedKeys.add(op.idempotencyKey);
        return { ok: true, serverVersion: trip.version };
      }

      processedKeys.add(op.idempotencyKey);
      return { ok: true, serverVersion: trip.version };
    },
  };

  return {
    adapter,
    /** Inject a competing office walk-in seat lock directly on the simulated server */
    lockSeatOnServer(tripId: string, seatNumber: string, walkInBookingId = 'server_walk_in') {
      const trip = serverTrips.get(tripId);
      const seat = trip?.seats.get(seatNumber);
      if (trip && seat) {
        seat.status = 'booked';
        seat.reservedByBookingId = walkInBookingId;
        trip.version += 1;
      }
    },
    getServerTripSnapshot(tripId: string) {
      return serverTrips.get(tripId);
    },
  };
}

/**
 * Drain the local IndexedDB outbox queue FIFO using the provided cloud adapter.
 * Explicitly flags CAPACITY_CONFLICT instead of silently overwriting server data.
 */
export async function flushMusafirOutbox(
  adapter: MusafirCloudAdapter,
  options?: { isOnline?: boolean },
): Promise<MusafirSyncSummary> {
  const summary: MusafirSyncSummary = {
    processed: 0,
    synced: 0,
    conflicts: 0,
    deferred: 0,
    offline: false,
    permissionLimited: false,
    messages: [],
  };

  const online =
    options?.isOnline ??
    (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!online) {
    summary.offline = true;
    summary.messages.push('الجهاز في وضع أوفلاين (الطيران): تبقى العمليات في طابور Outbox بأمان.');
    return summary;
  }

  await reconcileStaleLocalBookingOutbox().catch(() => {});

  const allItems = await getMusafirOutboxItems();
  const queue = allItems.filter((item) => item.status === 'pending' || item.status === 'failed');

  for (const item of queue) {
    summary.processed += 1;
    const nowIso = new Date().toISOString();
    const attemptItem: MusafirOutboxItem = {
      ...item,
      status: 'syncing',
      attempts: item.attempts + 1,
      updatedAt: nowIso,
    };
    await saveMusafirOutboxItem(attemptItem);

    if (attemptItem.type === 'create_trip') {
      const tripUploadRes = await retryUploadMusafirTrip(attemptItem.tripId);
      if (tripUploadRes.ok && tripUploadRes.cloudSynced) {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } else {
        const errMessage = tripUploadRes.cloudError || tripUploadRes.message;
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'failed',
          conflictCode:
            tripUploadRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
          lastError: errMessage,
          updatedAt: new Date().toISOString(),
        });
        if (tripUploadRes.code === 'PERMISSION_DENIED') {
          summary.permissionLimited = true;
        }
        summary.deferred += 1;
        summary.messages.push(errMessage);
      }
      continue;
    }

    if (
      attemptItem.type === 'update_trip' ||
      attemptItem.type === 'toggle_trip_publication' ||
      attemptItem.type === 'archive_trip'
    ) {
      const localTrips = await getMusafirTrips({ includeMockData: false, allowSeed: false });
      const targetTrip = localTrips.find((t) => t.id === attemptItem.tripId);
      if (!targetTrip) {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
        continue;
      }
      const expectedOwnerUid = String(
        attemptItem.payload.providerOwnerUid ??
          targetTrip.providerOwnerUid ??
          targetTrip.provider?.ownerUid ??
          '',
      ).trim();

      const cloudRes =
        attemptItem.type === 'update_trip'
          ? await updateMusafirTripInCloud(targetTrip, { expectedOwnerUid })
          : await setMusafirTripPublishedInCloud(
              targetTrip,
              attemptItem.type === 'toggle_trip_publication' &&
                Boolean(attemptItem.payload.isPublished),
              { expectedOwnerUid },
            );

      if (cloudRes.ok) {
        await markTripSyncState(targetTrip.id, 'synced', undefined);
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } else {
        await markTripSyncState(targetTrip.id, 'failed', cloudRes.message);
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'failed',
          conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
          lastError: cloudRes.message,
          updatedAt: new Date().toISOString(),
        });
        if (cloudRes.code === 'PERMISSION_DENIED') {
          summary.permissionLimited = true;
        }
        summary.deferred += 1;
        summary.messages.push(cloudRes.message);
      }
      continue;
    }

    if (attemptItem.type === 'delete_trip') {
      const providerId = String(attemptItem.payload.providerId ?? '').trim();
      const expectedOwnerUid = String(attemptItem.payload.providerOwnerUid ?? '').trim();
      const stubTrip = {
        id: attemptItem.tripId,
        providerId,
        providerOwnerUid: expectedOwnerUid,
        provider: { id: providerId, ownerUid: expectedOwnerUid },
      } as MusafirTrip;
      const cloudRes = await deleteMusafirTripFromCloud(stubTrip, { expectedOwnerUid });
      if (cloudRes.ok) {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } else {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'failed',
          conflictCode: cloudRes.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : undefined,
          lastError: cloudRes.message,
          updatedAt: new Date().toISOString(),
        });
        if (cloudRes.code === 'PERMISSION_DENIED') {
          summary.permissionLimited = true;
        }
        summary.deferred += 1;
        summary.messages.push(cloudRes.message);
      }
      continue;
    }

    if (attemptItem.type === 'sync_ledger_entry') {
      const ledgerEntryId = String(attemptItem.payload?.ledgerEntryId ?? '').trim();
      const ledgerRes = ledgerEntryId
        ? await retryUploadMusafirLedgerEntry(ledgerEntryId)
        : {
            ok: false,
            cloudSynced: false,
            code: 'VALIDATION_ERROR',
            message: 'معرّف القيد المحاسبي غير موجود في عنصر Outbox.',
          };
      if (ledgerRes.ok && ledgerRes.cloudSynced) {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } else {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'failed',
          conflictCode:
            ledgerRes.code === 'OWNER_UID_MISMATCH'
              ? 'OWNER_UID_MISMATCH'
              : ledgerRes.code === 'PERMISSION_DENIED'
                ? 'PERMISSION_DENIED'
                : undefined,
          lastError: ledgerRes.message,
          updatedAt: new Date().toISOString(),
        });
        if (ledgerRes.code === 'PERMISSION_DENIED') {
          summary.permissionLimited = true;
        }
        summary.deferred += 1;
        summary.messages.push(ledgerRes.message);
      }
      continue;
    }

    if (attemptItem.type === 'send_inquiry_message') {
      const msgId = String(attemptItem.payload?.messageId ?? attemptItem.bookingId ?? '').trim();
      const inqRes = msgId
        ? await retryUploadMusafirInquiryMessage(msgId)
        : {
            ok: false,
            cloudSynced: false,
            code: 'VALIDATION_ERROR',
            message: 'معرّف رسالة الاستفسار (messageId) غير موجود في عنصر Outbox.',
          };
      if (inqRes.ok && inqRes.cloudSynced) {
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          conflictCode: undefined,
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } else {
        const isPendingNet = inqRes.code === 'NETWORK_UNAVAILABLE';
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: isPendingNet ? 'pending' : 'failed',
          conflictCode:
            inqRes.code === 'OWNER_UID_MISMATCH'
              ? 'OWNER_UID_MISMATCH'
              : inqRes.code === 'PERMISSION_DENIED'
                ? 'PERMISSION_DENIED'
                : undefined,
          lastError: inqRes.message,
          updatedAt: new Date().toISOString(),
        });
        if (inqRes.code === 'PERMISSION_DENIED') {
          summary.permissionLimited = true;
        }
        summary.deferred += 1;
        summary.messages.push(inqRes.message);
      }
      continue;
    }

    if (attemptItem.type === 'upload_document') {
      const fileKey = String(attemptItem.payload.fileKey ?? '');
      const docType: TravelDocumentType =
        attemptItem.payload.type === 'passport' ? 'passport' : 'id_card';
      const providerOwnerUid = String(attemptItem.payload.providerOwnerUid ?? '');
      const uploaderUid = String(attemptItem.payload.uploaderUid ?? 'unknown');
      const tempRecord = await getTempDocumentBlob(fileKey);

      if (!tempRecord) {
        const missingMsg = 'لم يتم العثور على النسخة المؤقتة للوثيقة محلياً.';
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'failed',
          lastError: missingMsg,
          updatedAt: new Date().toISOString(),
        });
        await recordMusafirAuditLog({
          id: `aud_docfail_${attemptItem.opId}`,
          tripId: attemptItem.tripId,
          bookingId: attemptItem.bookingId,
          action: 'document_upload_failed',
          actorId: 'sync_engine',
          actorLabel: 'محرك المزامنة',
          summary: `تعذّر رفع وثيقة (${docType}) لعدم توفر الملف المؤقت: ${fileKey}`,
          createdAt: new Date().toISOString(),
        });
        summary.deferred += 1;
        summary.messages.push(missingMsg);
        continue;
      }

      try {
        const uploaded = await uploadTravelDocumentToPrivateStorage({
          blob: tempRecord.blob,
          mimeType: tempRecord.mimeType,
          ownerUid: uploaderUid,
        });
        await commitUploadedDocument({
          bookingId: attemptItem.bookingId,
          tripId: attemptItem.tripId,
          type: docType,
          previousFileKey: fileKey,
          uploadedKey: uploaded.key,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          width: tempRecord.width,
          height: tempRecord.height,
          storageProvider: uploaded.storageProvider,
          providerOwnerUid,
          uploaderUid,
          uploaderLabel: 'محرك المزامنة (Outbox)',
        });
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: 'synced',
          lastError: undefined,
          updatedAt: new Date().toISOString(),
        });
        summary.synced += 1;
      } catch (err) {
        const errCode = err instanceof Error ? err.message : 'تعذّر رفع الوثيقة مؤقتاً.';
        const isDeferred =
          errCode === 'OFFLINE' ||
          errCode === 'STORAGE_UNAVAILABLE' ||
          errCode === 'AUTH_REQUIRED';
        const friendly =
          errCode === 'OFFLINE'
            ? 'لا يوجد اتصال — ستبقى الوثيقة في طابور Outbox.'
            : errCode === 'STORAGE_UNAVAILABLE'
              ? 'التخزين الخاص غير مفعّل بعد — بقيت الوثيقة محفوظة مؤقتاً في Outbox.'
              : errCode === 'AUTH_REQUIRED'
                ? 'يلزم تسجيل الدخول لرفع الوثيقة إلى التخزين الخاص.'
                : errCode;
        await saveMusafirOutboxItem({
          ...attemptItem,
          status: isDeferred ? 'pending' : 'failed',
          lastError: friendly,
          updatedAt: new Date().toISOString(),
        });
        summary.deferred += 1;
        summary.messages.push(friendly);
      }
      continue;
    }

    const res = await adapter.commitOperation(attemptItem);
    if (res.ok) {
      await saveMusafirOutboxItem({
        ...attemptItem,
        status: 'synced',
        conflictCode: undefined,
        conflictingSeats: undefined,
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
      await markBookingSyncState(item.bookingId, 'synced');
      summary.synced += 1;
      continue;
    }

    if (res.code === 'CAPACITY_CONFLICT' || res.code === 'VERSION_CONFLICT') {
      await saveMusafirOutboxItem({
        ...attemptItem,
        status: 'conflict',
        conflictCode: res.code,
        conflictingSeats: res.conflictingSeats,
        lastError: res.message,
        updatedAt: new Date().toISOString(),
      });
      await markBookingSyncState(item.bookingId, 'conflict', res.message);
      await recordMusafirAuditLog({
        id: `aud_conf_${item.opId}`,
        tripId: item.tripId,
        bookingId: item.bookingId,
        action: 'sync_conflict',
        actorId: 'sync_engine',
        actorLabel: 'محرك المزامنة',
        summary: `تعارض سعة (${res.code}) أثناء مزامنة العملية ${item.opId}: ${res.message}`,
        metadata: {
          seatNumbers: res.conflictingSeats ?? item.seatNumbers,
          conflictCode: res.code,
        },
        createdAt: new Date().toISOString(),
      });
      summary.conflicts += 1;
      summary.messages.push(res.message);
      continue;
    }

    if (res.code === 'OWNER_UID_MISMATCH' || res.code === 'DUPLICATE_PHONE_BOOKING') {
      await saveMusafirOutboxItem({
        ...attemptItem,
        status: res.code === 'DUPLICATE_PHONE_BOOKING' ? 'conflict' : 'failed',
        conflictCode: res.code,
        lastError: res.message,
        updatedAt: new Date().toISOString(),
      });
      await markBookingSyncState(item.bookingId, 'conflict', res.message);
      await recordMusafirAuditLog({
        id: `aud_own_${item.opId}`,
        tripId: item.tripId,
        bookingId: item.bookingId,
        action: 'sync_conflict',
        actorId: 'sync_engine',
        actorLabel: 'محرك المزامنة',
        summary: `تعارض (${res.code}) للعملية ${item.opId}: ${res.message}`,
        metadata: { conflictCode: res.code },
        createdAt: new Date().toISOString(),
      });
      summary.conflicts += 1;
      summary.messages.push(res.message);
      continue;
    }

    if (res.code === 'PERMISSION_DENIED') {
      await saveMusafirOutboxItem({
        ...attemptItem,
        status: 'failed',
        conflictCode: 'PERMISSION_DENIED',
        lastError: res.message,
        updatedAt: new Date().toISOString(),
      });
      await markBookingSyncState(item.bookingId, 'pending_sync', res.message);
      summary.permissionLimited = true;
      summary.deferred += 1;
      summary.messages.push(res.message);
      // Stop draining remaining items if rules deny writes
      break;
    }

    // NETWORK_UNAVAILABLE -> keep queued cleanly for next retry
    await saveMusafirOutboxItem({
      ...attemptItem,
      status: 'pending',
      lastError: res.message,
      updatedAt: new Date().toISOString(),
    });
    await markBookingSyncState(item.bookingId, 'pending_sync', res.message);
    summary.deferred += 1;
    summary.messages.push(res.message);
    break;
  }

  return summary;
}

export interface SingleBookingSyncResult {
  status: 'synced' | 'pending' | 'failed' | 'conflict';
  code?:
    | 'OWNER_UID_MISMATCH'
    | 'PERMISSION_DENIED'
    | 'CAPACITY_CONFLICT'
    | 'VERSION_CONFLICT'
    | 'DUPLICATE_PHONE_BOOKING'
    | 'NETWORK_UNAVAILABLE'
    | 'OUTBOX_NOT_FOUND';
  message: string;
  idempotencyKey?: string;
  tripId?: string;
  providerId?: string;
  providerOwnerUid?: string;
  existingBookingRef?: string;
}

/**
 * Immediately attempts to sync a single booking's `create_booking` Outbox item
 * without waiting behind unrelated queued items, recording exact failure diagnostics.
 */
export async function syncSingleBookingOutbox(
  bookingId: string,
  adapter: MusafirCloudAdapter = createFirestoreMusafirAdapter(),
  options?: { isOnline?: boolean },
): Promise<SingleBookingSyncResult> {
  await reconcileStaleLocalBookingOutbox().catch(() => {});

  const [allItems, allBookings] = await Promise.all([
    getMusafirOutboxItems(),
    getMusafirBookings().catch(() => [] as MusafirBooking[]),
  ]);
  const targetBooking = allBookings.find((b) => b.id === bookingId);
  if (
    targetBooking &&
    (targetBooking.status === 'cancelled' ||
      targetBooking.status === 'rejected' ||
      targetBooking.status === 'cancelled_payment_timeout')
  ) {
    return {
      status: 'failed',
      code: 'OUTBOX_NOT_FOUND',
      message: 'هذا الحجز ملغى/منتهٍ ولا يحتاج لإعادة إرسال إلى المكتب.',
    };
  }
  if (
    targetBooking &&
    targetBooking.financials?.settlementStatus === 'settled' &&
    targetBooking.syncState !== 'synced'
  ) {
    return {
      status: 'failed',
      code: 'OUTBOX_NOT_FOUND',
      message: 'هذا الحجز مقفل بتسوية مالية محلية وتم منعه من الظهور كحجز معلق مع الحفاظ على قيده المحاسبي.',
    };
  }

  const matching = allItems
    .filter(
      (item) =>
        item.type === 'create_booking' &&
        (item.bookingId === bookingId || item.idempotencyKey === `${bookingId}:create`),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const target = matching[0];

  if (!target) {
    return {
      status: 'failed',
      code: 'OUTBOX_NOT_FOUND',
      message: 'لم يُعثر على عنصر المزامنة (Outbox) لهذا الحجز محلياً.',
    };
  }

  const meta = {
    idempotencyKey: target.idempotencyKey,
    tripId: target.tripId,
    providerId: String(target.payload.providerId ?? '').trim() || undefined,
    providerOwnerUid: String(target.payload.providerOwnerUid ?? '').trim() || undefined,
  };

  if (target.status === 'synced') {
    await markBookingSyncState(bookingId, 'synced', undefined);
    return {
      status: 'synced',
      message: 'تم إرسال الحجز ومزامنته سحابياً مع المكتب.',
      ...meta,
    };
  }

  const online =
    options?.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!online) {
    const offlineMsg =
      'الجهاز غير متصل بالإنترنت — بقي الحجز في طابور Outbox وسيُرسل للمكتب عند عودة الشبكة.';
    await saveMusafirOutboxItem({
      ...target,
      status: 'pending',
      lastError: offlineMsg,
      updatedAt: new Date().toISOString(),
    });
    await markBookingSyncState(bookingId, 'pending_sync', offlineMsg);
    return {
      status: 'pending',
      code: 'NETWORK_UNAVAILABLE',
      message: offlineMsg,
      ...meta,
    };
  }

  const attemptItem: MusafirOutboxItem = {
    ...target,
    status: 'syncing',
    attempts: target.attempts + 1,
    updatedAt: new Date().toISOString(),
  };
  await saveMusafirOutboxItem(attemptItem);

  let res: CloudCommitResult;
  try {
    res = await adapter.commitOperation(attemptItem);
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    res = {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: `NETWORK_UNAVAILABLE: خطأ غير متوقع أثناء الرفع السحابي (${raw}).`,
    };
  }

  if (res.ok) {
    await saveMusafirOutboxItem({
      ...attemptItem,
      status: 'synced',
      conflictCode: undefined,
      conflictingSeats: undefined,
      lastError: undefined,
      updatedAt: new Date().toISOString(),
    });
    await markBookingSyncState(bookingId, 'synced', undefined);
    return {
      status: 'synced',
      message: res.alreadyProcessed
        ? 'الحجز مسجّل ومزامَن سحابياً لدى المكتب مسبقاً (منع التكرار عبر idempotencyKey).'
        : 'تم إرسال الحجز ومزامنته سحابياً مع المكتب بنجاح.',
      ...meta,
    };
  }

  if (
    res.code === 'CAPACITY_CONFLICT' ||
    res.code === 'VERSION_CONFLICT' ||
    res.code === 'DUPLICATE_PHONE_BOOKING'
  ) {
    await saveMusafirOutboxItem({
      ...attemptItem,
      status: 'conflict',
      conflictCode: res.code,
      conflictingSeats: res.conflictingSeats,
      lastError: res.message,
      updatedAt: new Date().toISOString(),
    });
    await markBookingSyncState(bookingId, 'conflict', res.message);
    await recordMusafirAuditLog({
      id: `aud_conf_${attemptItem.opId}`,
      tripId: attemptItem.tripId,
      bookingId: attemptItem.bookingId,
      action: 'sync_conflict',
      actorId: 'sync_engine',
      actorLabel: 'محرك المزامنة الفوري',
      summary: `تعارض (${res.code}) أثناء إرسال الحجز ${attemptItem.bookingId}: ${res.message}`,
      metadata: {
        seatNumbers: res.conflictingSeats ?? attemptItem.seatNumbers,
        conflictCode: res.code,
      },
      createdAt: new Date().toISOString(),
    });
    return {
      status: 'conflict',
      code: res.code,
      message: res.message,
      existingBookingRef: res.existingBookingRef,
      ...meta,
    };
  }

  if (res.code === 'OWNER_UID_MISMATCH' || res.code === 'PERMISSION_DENIED') {
    await saveMusafirOutboxItem({
      ...attemptItem,
      status: 'failed',
      conflictCode: res.code,
      lastError: res.message,
      updatedAt: new Date().toISOString(),
    });
    await markBookingSyncState(
      bookingId,
      res.code === 'OWNER_UID_MISMATCH' ? 'conflict' : 'pending_sync',
      res.message,
    );
    await recordMusafirAuditLog({
      id: `aud_fail_${attemptItem.opId}_${Date.now()}`,
      tripId: attemptItem.tripId,
      bookingId: attemptItem.bookingId,
      action: 'sync_conflict',
      actorId: 'sync_engine',
      actorLabel: 'محرك المزامنة الفوري',
      summary: `تعذّر إرسال الحجز (${res.code}) — ${res.message}`,
      metadata: { conflictCode: res.code },
      createdAt: new Date().toISOString(),
    });
    return {
      status: 'failed',
      code: res.code,
      message: res.message,
      ...meta,
    };
  }

  await saveMusafirOutboxItem({
    ...attemptItem,
    status: 'pending',
    lastError: res.message,
    updatedAt: new Date().toISOString(),
  });
  await markBookingSyncState(bookingId, 'pending_sync', res.message);
  return {
    status: 'pending',
    code: 'NETWORK_UNAVAILABLE',
    message: res.message,
    ...meta,
  };
}

export interface DirectCloudBookingInput {
  trip: MusafirTrip;
  kind: BookingKind;
  customerType: CustomerType;
  channel?: 'app' | 'office_walk_in';
  bookedByUserId: string;
  bookedByLabel: string;
  seatNumbers?: string[];
  passenger?: MusafirPassengerInfo;
  shipment?: MusafirShipmentDetails;
  offeredNegotiationAmount?: number;
  collectedByOverride?: 'platform' | 'office' | 'driver';
  inquiryThreadId?: string;
  requiredDocumentType?: RequiredDocumentType;
  documents?: Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>;
}

export type DirectCloudBookingResult =
  | {
      ok: true;
      booking: MusafirBooking;
      updatedTrip: MusafirTrip;
      serverVersion: number;
    }
  | {
      ok: false;
      code:
        | 'NETWORK_UNAVAILABLE'
        | 'AUTH_REQUIRED'
        | 'TRIP_NOT_PUBLISHED'
        | 'CAPACITY_CONFLICT'
        | 'DUPLICATE_PHONE_BOOKING'
        | 'PERMISSION_DENIED'
        | 'VALIDATION_ERROR';
      message: string;
      diagnosticDetail?: string;
      diagnosticEntry?: AdminBookingFailureDiagnostic;
      conflictingSeats?: string[];
      existingBookingRef?: string;
    };

function generateDirectId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  return `${prefix}_${stamp}_${rand}`;
}

function generateDirectReferenceCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'MSF-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function stripUndefinedDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Submits a booking DIRECTLY to Firestore (`musafirTrips`, `musafirBookings`, `musafirAuditLogs`)
 * inside an atomic `runTransaction` with ZERO local IndexedDB booking/outbox/trip/ledger writes.
 * If cloud delivery fails for any reason, nothing is saved locally.
 */
export async function submitMusafirBookingDirectToCloud(
  input: DirectCloudBookingInput,
): Promise<DirectCloudBookingResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'لا يوجد اتصال بالإنترنت حالياً. لم يتم حفظ الطلب — تحقق من الاتصال وأعد الإرسال.',
    };
  }

  const trip = input.trip;
  const tripId = trip.id.trim();
  if (!tripId) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'بيانات الرحلة غير مكتملة. لم يتم إرسال الحجز.',
    };
  }

  const requestedChannel =
    input.channel === 'office_walk_in' ? 'office_walk_in' : 'app';

  // Use isolated provider Auth when submitting office walk-in bookings if signed in there
  let activeDb: unknown;
  let activeAuthUid = '';
  let firestoreMod: typeof import('firebase/firestore');

  try {
    if (requestedChannel === 'office_walk_in') {
      try {
        const iso = await getIsolatedProviderFirestore();
        const isoUid = iso.providerAuth.currentUser?.uid?.trim() ?? '';
        if (isoUid) {
          activeDb = iso.providerDb;
          activeAuthUid = isoUid;
          firestoreMod = iso.firestoreMod;
        }
      } catch {
        // Fallback to primary auth below
      }
    }

    if (!activeAuthUid) {
      const [{ db, auth }, fs] = await Promise.all([
        import('../../../lib/firebase'),
        import('firebase/firestore'),
      ]);
      firestoreMod = fs;
      if (!auth.currentUser) {
        try {
          const { signInAnonymously } = await import('firebase/auth');
          await signInAnonymously(auth);
        } catch {
          // Anonymous sign-in may be disabled in Firebase console
        }
      }
      if (!auth.currentUser) {
        const diagEntry: AdminBookingFailureDiagnostic = {
          id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          tripId,
          routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
          departureDate: trip.departureDate,
          departureTime: trip.departureTime,
          providerId: trip.providerId || '',
          providerName: trip.provider?.name || '',
          providerOwnerUid: (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim(),
          channel: requestedChannel,
          authUid: null,
          authIsAnonymous: false,
          code: 'AUTH_REQUIRED',
          rawError: 'auth.currentUser is null and anonymous sign-in unavailable',
          reasons: [
            'لا توجد جلسة مصادقة نشطة في Firebase Auth (request.auth == null)، لذلك ترفض القواعد الكتابة.',
          ],
          fallbackSavedToOutbox: false,
        };
        await recordAdminBookingFailureDiagnostic(diagEntry).catch(() => {});
        return {
          ok: false,
          code: 'AUTH_REQUIRED',
          message:
            'يتطلب الإرسال المباشر للمكتب جلسة موثّقة. يمكنك حفظ الطلب محلياً لإعادة إرساله لاحقاً.',
          diagnosticDetail: 'AUTH_REQUIRED: auth.currentUser is null',
          diagnosticEntry: diagEntry,
        };
      }
      activeDb = db;
      activeAuthUid = auth.currentUser.uid.trim();
    }
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'تعذّر الاتصال بخدمة الحجز حالياً. لم يتم حفظ الطلب — حاول مرة أخرى.',
      diagnosticDetail: raw,
    };
  }

  const db = activeDb as import('firebase/firestore').Firestore;
  const bookingId = generateDirectId('mbk');
  const referenceCode = generateDirectReferenceCode();
  const opId = generateDirectId('op');
  const idempotencyKey = `${bookingId}:create`;
  const nowIso = new Date().toISOString();

  const rawNormPhone =
    input.kind === 'parcel' ? '' : normalizeMusafirPhone(input.passenger?.phone || '');
  const safeNormPhone = /^\+?[0-9]{6,20}$/.test(rawNormPhone) ? rawNormPhone : null;

  const isNegotiation =
    (input.kind === 'seat' && trip.bookingModel === 'seat_negotiable') ||
    (input.kind === 'full_vehicle' && trip.bookingModel === 'full_vehicle_negotiable');

  const safeDocs =
    input.documents && typeof input.documents === 'object' && !Array.isArray(input.documents)
      ? stripUndefinedDeep(
          Object.fromEntries(
            Object.entries(input.documents)
              .filter(([, v]) => v !== undefined)
              .slice(0, 4),
          ),
        )
      : null;

  // Optional duplicate phone pre-check on Firestore server (non-blocking if index/read rule missing)
  if (input.kind !== 'parcel' && safeNormPhone) {
    try {
      const dupQ = firestoreMod!.query(
        firestoreMod!.collection(db, MUSAFIR_CLOUD_COLLECTIONS.bookings),
        firestoreMod!.where('tripId', '==', tripId),
        firestoreMod!.where('normalizedPhone', '==', safeNormPhone),
      );
      const dupSnap = await firestoreMod!.getDocsFromServer(dupQ);
      const activeDup = dupSnap.docs.find((d) => {
        const data = d.data() as { status?: string; kind?: string };
        return (
          data.kind !== 'parcel' &&
          data.status !== 'cancelled' &&
          data.status !== 'rejected' &&
          data.status !== 'cancelled_payment_timeout'
        );
      });
      if (activeDup) {
        const ref = String(
          (activeDup.data() as { referenceCode?: string }).referenceCode ?? activeDup.id,
        );
        return {
          ok: false,
          code: 'DUPLICATE_PHONE_BOOKING',
          existingBookingRef: ref,
          message: `يوجد حجز نشط بالفعل بنفس رقم الهاتف على هذه الرحلة (مرجع: ${ref}). لتعديل المقاعد يُرجى مراجعة المكتب.`,
        };
      }
    } catch {
      // Skip pre-check if composite index or read scope is unavailable
    }
  }

  const tripRef = firestoreMod!.doc(db, MUSAFIR_CLOUD_COLLECTIONS.trips, tripId);
  const bookingRef = firestoreMod!.doc(db, MUSAFIR_CLOUD_COLLECTIONS.bookings, bookingId);
  const auditRef = firestoreMod!.doc(db, MUSAFIR_CLOUD_COLLECTIONS.auditLogs, `aud_${opId}`);

  let txPayloadSummary = '';

  try {
    const txOut = await firestoreMod!.runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        return {
          ok: false as const,
          code: 'TRIP_NOT_PUBLISHED' as const,
          message: 'هذه الرحلة غير منشورة لدى المكتب حالياً. تعذّر إرسال الحجز.',
        };
      }

      const serverTrip = tripSnap.data() as {
        ownerUid?: string;
        providerOwnerUid?: string;
        providerId?: string;
        isPublished?: boolean;
        publicationStatus?: string;
        archivedAt?: string;
        orphanedProvider?: boolean;
        version?: number;
        seatsTotal?: number;
        totalSeats?: number;
        seatPrice?: number;
        fullCharterPrice?: number;
        fullCharterBookingId?: string | null;
        seats?: Array<{
          seatNumber: string;
          row?: number;
          col?: number;
          status: string;
          reservedByBookingId?: string;
          holdExpiresAt?: string;
          genderLock?: string;
          channel?: string;
        }>;
        parcelCount?: number;
      };

      const serverOwnerUid = String(
        serverTrip.ownerUid ?? serverTrip.providerOwnerUid ?? '',
      ).trim();
      const serverProviderId = String(serverTrip.providerId ?? trip.providerId ?? '').trim();
      const serverVersion =
        typeof serverTrip.version === 'number' && Number.isFinite(serverTrip.version)
          ? serverTrip.version
          : 0;
      const serverSeats = Array.isArray(serverTrip.seats) ? serverTrip.seats : [];
      const maxSeats = Math.max(
        1,
        Number(serverTrip.seatsTotal ?? serverTrip.totalSeats ?? serverSeats.length) || 1,
      );

      if (!serverOwnerUid) {
        return {
          ok: false as const,
          code: 'TRIP_NOT_PUBLISHED' as const,
          message: 'بيانات المكتب المالك لهذه الرحلة غير مكتملة على الخادم. تعذّر إرسال الحجز.',
          diagnosticDetail: `TRIP_NOT_PUBLISHED: missing server ownerUid for tripId=${tripId}`,
        };
      }

      if (
        requestedChannel !== 'office_walk_in' &&
        (serverTrip.isPublished === false ||
          serverTrip.publicationStatus === 'archived' ||
          Boolean(serverTrip.archivedAt) ||
          serverTrip.orphanedProvider === true)
      ) {
        const archiveReason = serverTrip.orphanedProvider
          ? 'المكتب المرتبط بهذه الرحلة محذوف أو مؤرشف (orphanedProvider).'
          : serverTrip.publicationStatus === 'archived' || Boolean(serverTrip.archivedAt)
            ? 'الرحلة مؤرشفة على الخادم (archived).'
            : 'الرحلة موقوفة النشر على الخادم (isPublished=false).';
        return {
          ok: false as const,
          code: 'TRIP_NOT_PUBLISHED' as const,
          message: 'هذه الرحلة لم تعد متاحة أو تم إيقاف نشرها من قِبل المكتب.',
          diagnosticDetail: `TRIP_NOT_PUBLISHED (${tripId}): ${archiveReason}`,
        };
      }

      const safeChannel: 'app' | 'office_walk_in' =
        requestedChannel === 'office_walk_in' && serverOwnerUid === activeAuthUid
          ? 'office_walk_in'
          : 'app';

      const sanitizeSeat = (
        s: {
          seatNumber: string;
          row?: number;
          col?: number;
          status: string;
          reservedByBookingId?: string;
          holdExpiresAt?: string;
          genderLock?: string;
          channel?: string;
        },
        idx: number,
      ) => {
        const clean: Record<string, unknown> = {
          seatNumber: String(s.seatNumber || `S${idx + 1}`),
          row: Math.max(1, Math.floor(Number(s.row) || Math.floor(idx / 4) + 1)),
          col: Math.max(1, Math.floor(Number(s.col) || (idx % 4) + 1)),
          status: s.status || 'available',
        };
        if (typeof s.reservedByBookingId === 'string' && s.reservedByBookingId.trim()) {
          clean.reservedByBookingId = s.reservedByBookingId.trim();
        }
        if (typeof s.holdExpiresAt === 'string' && s.holdExpiresAt.trim()) {
          clean.holdExpiresAt = s.holdExpiresAt.trim();
        }
        if (typeof s.genderLock === 'string' && s.genderLock.trim()) {
          clean.genderLock = s.genderLock.trim();
        }
        if (s.channel === 'app' || s.channel === 'office_walk_in') {
          clean.channel = s.channel;
        }
        return clean;
      };

      let assignedSeatNumbers: string[] = [];
      let nextSeats = serverSeats.map(sanitizeSeat);
      let nextParcelCount = Math.max(0, Math.floor(Number(serverTrip.parcelCount ?? 0)));
      let nextFullCharterId: string | null =
        typeof serverTrip.fullCharterBookingId === 'string' &&
        serverTrip.fullCharterBookingId.trim()
          ? serverTrip.fullCharterBookingId.trim()
          : null;
      let subtotalAmount = 0;

      const unitSeatPrice =
        typeof serverTrip.seatPrice === 'number' && Number.isFinite(serverTrip.seatPrice)
          ? Math.max(0, serverTrip.seatPrice)
          : Math.max(0, trip.seatPrice);

      if (input.kind === 'parcel') {
        if (!input.shipment) {
          return {
            ok: false as const,
            code: 'VALIDATION_ERROR' as const,
            message: 'بيانات الطرد غير مكتملة.',
          };
        }
        nextParcelCount += 1;
        subtotalAmount = calculateParcelPrice(trip, input.shipment.weightKg);
      } else if (input.kind === 'full_vehicle') {
        const occupied = serverSeats
          .filter((s) => s.status !== 'available')
          .map((s) => s.seatNumber);
        if (nextFullCharterId || occupied.length > 0) {
          return {
            ok: false as const,
            code: 'CAPACITY_CONFLICT' as const,
            message: 'المركبة لم تعد متاحة للحجز الكامل لوجود حجز آخر. لم يتم حفظ الطلب.',
            conflictingSeats: occupied,
          };
        }
        assignedSeatNumbers = serverSeats.map((s) => s.seatNumber);
        nextSeats = serverSeats.map((s, idx) =>
          sanitizeSeat(
            {
              ...s,
              status: 'charter_locked',
              reservedByBookingId: bookingId,
              genderLock: input.passenger?.gender,
              channel: safeChannel,
            },
            idx,
          ),
        );
        nextFullCharterId = bookingId;
        const baseCharter =
          typeof serverTrip.fullCharterPrice === 'number' &&
          Number.isFinite(serverTrip.fullCharterPrice)
            ? serverTrip.fullCharterPrice
            : trip.fullCharterPrice ?? unitSeatPrice * maxSeats;
        subtotalAmount =
          isNegotiation &&
          input.offeredNegotiationAmount &&
          input.offeredNegotiationAmount > 0
            ? input.offeredNegotiationAmount
            : baseCharter;
      } else {
        if (nextFullCharterId) {
          return {
            ok: false as const,
            code: 'CAPACITY_CONFLICT' as const,
            message: 'المركبة محجوزة بالكامل بالفعل. لم يتم حفظ الطلب.',
            conflictingSeats: input.seatNumbers ?? [],
          };
        }
        const requested = Array.from(new Set(input.seatNumbers ?? []));
        if (requested.length === 0) {
          return {
            ok: false as const,
            code: 'VALIDATION_ERROR' as const,
            message: 'يرجى اختيار مقعد واحد متاح على الأقل.',
          };
        }
        const seatMap = new Map(serverSeats.map((s) => [s.seatNumber, s]));
        const conflicts = requested.filter((num) => {
          const s = seatMap.get(num);
          return !s || s.status !== 'available';
        });
        if (conflicts.length > 0) {
          return {
            ok: false as const,
            code: 'CAPACITY_CONFLICT' as const,
            message: `المقعد (${conflicts.join(', ')}) تم حجزه للتو. اختر مقعداً آخر وأعد الإرسال.`,
            conflictingSeats: conflicts,
          };
        }
        assignedSeatNumbers = requested;
        const seatStatus = isNegotiation ? 'held' : 'booked';
        nextSeats = serverSeats.map((s, idx) =>
          requested.includes(s.seatNumber)
            ? sanitizeSeat(
                {
                  ...s,
                  status: seatStatus,
                  reservedByBookingId: bookingId,
                  genderLock: input.passenger?.gender,
                  channel: safeChannel,
                },
                idx,
              )
            : sanitizeSeat(s, idx),
        );
        subtotalAmount =
          isNegotiation &&
          input.offeredNegotiationAmount &&
          input.offeredNegotiationAmount > 0
            ? input.offeredNegotiationAmount
            : unitSeatPrice * requested.length;
      }

      const nextSeatsAvailable = Math.max(
        0,
        Math.min(maxSeats, nextSeats.filter((s) => s.status === 'available').length),
      );

      const commissionSpec = resolveCommissionSpec(trip);
      const bookingSeatCount =
        input.kind === 'full_vehicle'
          ? Math.max(1, maxSeats)
          : input.kind === 'seat'
            ? assignedSeatNumbers.length
            : 0;
      const rawCollectedBy = input.collectedByOverride ?? trip.provider?.defaultCollectedBy;
      const collectedBy: 'platform' | 'office' | 'driver' =
        rawCollectedBy === 'platform' || rawCollectedBy === 'office' || rawCollectedBy === 'driver'
          ? rawCollectedBy
          : 'platform';
      const financials = stripUndefinedDeep(
        calculateMusafirFinancials({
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
        }),
      );
      const cloudFinancials = {
        ...financials,
        settlementStatus: 'unsettled' as const,
      };

      const bookingStatus = isNegotiation ? 'pending_negotiation' : 'confirmed';
      const initialPaymentStatus = 'unpaid' as const;
      const safeRefCode =
        referenceCode.length >= 4 && referenceCode.length <= 32
          ? referenceCode
          : `MSF-${bookingId.slice(-6).toUpperCase()}`.slice(0, 32);
      const safeBookedByLabel =
        input.bookedByLabel.trim().slice(0, 100) || 'مستخدم التطبيق';
      const rawThreadId = (input.inquiryThreadId ?? '').trim();
      const safeThreadId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawThreadId) ? rawThreadId : null;
      const rawReqDoc = (input.requiredDocumentType ?? '').trim();
      const safeReqDoc = ['none', 'id_card', 'passport', 'both'].includes(rawReqDoc)
        ? rawReqDoc
        : null;
      const cleanPassenger =
        input.kind === 'parcel' || !input.passenger
          ? null
          : stripUndefinedDeep(input.passenger);
      const cleanShipment =
        input.kind === 'parcel' && input.shipment
          ? stripUndefinedDeep(input.shipment)
          : null;

      const safeCustomerType: CustomerType =
        safeChannel === 'office_walk_in'
          ? 'walk_in'
          : input.customerType === 'walk_in'
            ? 'guest_visitor'
            : input.customerType;

      const serverTimestamp = firestoreMod!.serverTimestamp();

      const tripUpdatePayload: Record<string, unknown> = {
        seats: nextSeats,
        seatsAvailable: nextSeatsAvailable,
        parcelCount: nextParcelCount,
        version: serverVersion + 1,
        updatedAt: serverTimestamp,
      };
      if (nextFullCharterId !== null || serverTrip.fullCharterBookingId !== undefined) {
        tripUpdatePayload.fullCharterBookingId = nextFullCharterId;
      }

      const bookingDocPayload = {
        tripId,
        providerId: serverProviderId || null,
        providerOwnerUid: serverOwnerUid,
        passengerUid: activeAuthUid,
        referenceCode: safeRefCode,
        kind: input.kind,
        customerType: safeCustomerType,
        channel: safeChannel,
        bookedByUserId: activeAuthUid,
        bookedByLabel: safeBookedByLabel,
        seatNumbers: assignedSeatNumbers,
        passenger: cleanPassenger,
        shipment: cleanShipment,
        financials: cloudFinancials,
        status: bookingStatus,
        paymentStatus: initialPaymentStatus,
        documents: safeDocs,
        inquiryThreadId: safeThreadId,
        requiredDocumentType: safeReqDoc,
        normalizedPhone: safeNormPhone,
        idempotencyKey,
        createdAt: serverTimestamp,
        updatedAt: serverTimestamp,
      };

      txPayloadSummary = `, kind=${input.kind}, cust=${safeCustomerType}, st=${bookingStatus}, pay=${initialPaymentStatus}, set=${cloudFinancials.settlementStatus}, coll=${cloudFinancials.collectedBy}, sub=${cloudFinancials.subtotalAmount}, comm=${cloudFinancials.commissionAmount}, net=${cloudFinancials.netProviderAmount}, cur=${cloudFinancials.currency}, reqDoc=${safeReqDoc ?? 'null'}, docs=${safeDocs ? Object.keys(safeDocs).join('+') : 'null'}, normPhone=${safeNormPhone ? 'ok' : 'null'}, seatsNext=${nextSeatsAvailable}`;

      tx.update(tripRef, tripUpdatePayload);

      tx.set(bookingRef, bookingDocPayload);

      const confirmedBooking: MusafirBooking = {
        id: bookingId,
        referenceCode: safeRefCode,
        tripId,
        providerId: serverProviderId,
        providerOwnerUid: serverOwnerUid,
        providerName: trip.provider.name,
        kind: input.kind,
        customerType: safeCustomerType,
        channel: safeChannel,
        bookedByUserId: activeAuthUid,
        bookedByLabel: safeBookedByLabel,
        seatNumbers: assignedSeatNumbers,
        passenger: cleanPassenger ?? undefined,
        shipment: cleanShipment ?? undefined,
        offeredNegotiationAmount: isNegotiation ? input.offeredNegotiationAmount : undefined,
        financials: cloudFinancials,
        status: bookingStatus,
        paymentStatus: initialPaymentStatus,
        routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
        departureDate: trip.departureDate,
        departureTime: trip.departureTime,
        vehicleLabel: trip.vehicleModelLabel,
        createdAt: nowIso,
        syncState: 'synced',
        documents: (safeDocs as Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>) ?? undefined,
        inquiryThreadId: safeThreadId ?? undefined,
        requiredDocumentType: (safeReqDoc as RequiredDocumentType) ?? undefined,
        normalizedPhone: safeNormPhone ?? undefined,
      };

      const updatedTrip: MusafirTrip = {
        ...trip,
        seats: nextSeats as unknown as MusafirTrip['seats'],
        fullCharterBookingId: nextFullCharterId ?? undefined,
        parcelCount: nextParcelCount,
        version: serverVersion + 1,
        updatedAt: nowIso,
      };

      return {
        ok: true as const,
        booking: confirmedBooking,
        updatedTrip,
        serverVersion: serverVersion + 1,
        auditOwnerUid: serverOwnerUid,
      };
    });

    if (txOut.ok) {
      void firestoreMod!
        .setDoc(auditRef, {
          tripId,
          bookingId,
          providerOwnerUid: txOut.auditOwnerUid,
          actorUid: activeAuthUid,
          action:
            input.kind === 'full_vehicle'
              ? 'full_charter_locked'
              : input.kind === 'parcel'
                ? 'parcel_registered'
                : 'booking_created',
          opType: 'create_booking',
          createdAt: firestoreMod!.serverTimestamp(),
        })
        .catch(() => {});
      return {
        ok: true,
        booking: txOut.booking,
        updatedTrip: txOut.updatedTrip,
        serverVersion: txOut.serverVersion,
      };
    }

    if (!txOut.ok && txOut.code === 'TRIP_NOT_PUBLISHED') {
      const [deletedIds, localProviders] = await Promise.all([
        getDeletedMusafirProviderIds().catch(() => [] as string[]),
        getMusafirProviders({ allowSeed: false, includeSandbox: true }).catch(() => []),
      ]);
      const matchedProv = localProviders.find((p) => p.id === trip.providerId);
      const inDeletedList = Boolean(trip.providerId && deletedIds.includes(trip.providerId));
      const reasons: string[] = [];
      if (txOut.diagnosticDetail) reasons.push(txOut.diagnosticDetail);
      if (inDeletedList) reasons.push(`المكتب (${trip.providerId}) مسجّل في قائمة المكاتب المحذوفة (deleted_provider_ids).`);
      if (!matchedProv) reasons.push('المكتب غير موجود في قاعدة المكاتب المحلية.');
      else if (matchedProv.isActive === false) reasons.push('حالة المكتب متوقفة (isActive=false).');
      const diagEntry: AdminBookingFailureDiagnostic = {
        id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        tripId,
        bookingId,
        referenceCode,
        routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
        departureDate: trip.departureDate,
        departureTime: trip.departureTime,
        providerId: trip.providerId || '',
        providerName: trip.provider?.name || '',
        providerOwnerUid: (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim(),
        channel: requestedChannel,
        authUid: activeAuthUid || null,
        authIsAnonymous: false,
        code: txOut.code,
        rawError: txOut.diagnosticDetail || txOut.message,
        reasons,
        providerState: {
          inDeletedList,
          existsLocally: Boolean(matchedProv),
          isActive: matchedProv?.isActive,
          linkStatus: matchedProv?.linkStatus,
        },
        fallbackSavedToOutbox: false,
      };
      await recordAdminBookingFailureDiagnostic(diagEntry).catch(() => {});
      return {
        ...txOut,
        diagnosticEntry: diagEntry,
      };
    }

    return txOut;
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const lower = raw.toLowerCase();
    const isPerm =
      lower.includes('permission-denied') ||
      lower.includes('missing or insufficient permissions');

    let tripDiag = '';
    const tripServerState: AdminBookingFailureDiagnostic['tripServerState'] = {
      checked: false,
      exists: false,
    };
    try {
      const snap = await firestoreMod!.getDocFromServer(tripRef);
      tripServerState.checked = true;
      if (snap.exists()) {
        const td = snap.data() as Record<string, unknown>;
        tripServerState.exists = true;
        tripServerState.isPublished = typeof td.isPublished === 'boolean' ? td.isPublished : undefined;
        tripServerState.publicationStatus =
          typeof td.publicationStatus === 'string' ? td.publicationStatus : undefined;
        tripServerState.archivedAt = typeof td.archivedAt === 'string' ? td.archivedAt : undefined;
        tripServerState.orphanedProvider =
          typeof td.orphanedProvider === 'boolean' ? td.orphanedProvider : undefined;
        tripServerState.ownerUid =
          String(td.ownerUid ?? td.providerOwnerUid ?? '').trim() || undefined;
        tripServerState.providerId =
          typeof td.providerId === 'string' ? td.providerId : undefined;
        tripServerState.version = typeof td.version === 'number' ? td.version : undefined;
        tripDiag = `, ownerUid=${tripServerState.ownerUid ?? 'none'}, providerId=${tripServerState.providerId ?? 'none'}, ver=${String(tripServerState.version ?? 'none')}, pub=${String(tripServerState.isPublished ?? 'none')}, pubStatus=${tripServerState.publicationStatus ?? 'none'}, archived=${tripServerState.archivedAt ?? 'no'}, orphaned=${String(tripServerState.orphanedProvider ?? false)}`;
      } else {
        tripServerState.exists = false;
        tripDiag = ', tripDoc=missing';
      }
    } catch (diagErr) {
      tripServerState.checked = true;
      tripServerState.readError = diagErr instanceof Error ? diagErr.message : String(diagErr);
      tripDiag = `, tripReadErr=${tripServerState.readError}`;
    }

    const [deletedIds, localProviders] = await Promise.all([
      getDeletedMusafirProviderIds().catch(() => [] as string[]),
      getMusafirProviders({ allowSeed: false, includeSandbox: true }).catch(() => []),
    ]);
    const targetProviderId = tripServerState.providerId || trip.providerId || '';
    const matchedProv = localProviders.find((p) => p.id === targetProviderId);
    const inDeletedList = Boolean(targetProviderId && deletedIds.includes(targetProviderId));

    let authIsAnonymous = false;
    try {
      const { auth } = await import('../../../lib/firebase');
      authIsAnonymous = Boolean(auth.currentUser?.isAnonymous);
    } catch {
      // ignore
    }

    const reasons: string[] = [];
    if (isPerm) {
      if (!activeAuthUid) {
        reasons.push('غياب جلسة المصادقة (request.auth == null).');
      }
      if (tripServerState.checked && !tripServerState.exists && !tripServerState.readError) {
        reasons.push(`وثيقة الرحلة (${tripId}) محذوفة أو غير موجودة في Firestore — القاعدة تمنع إنشاء حجز بلا رحلة.`);
      }
      if (tripServerState.isPublished === false) {
        reasons.push('الرحلة موقوفة النشر على الخادم (isPublished == false).');
      }
      if (tripServerState.publicationStatus === 'archived' || Boolean(tripServerState.archivedAt)) {
        reasons.push('الرحلة مؤرشفة على الخادم (publicationStatus == archived / archivedAt).');
      }
      if (tripServerState.orphanedProvider) {
        reasons.push('الرحلة موسومة كمكتب محذوف (orphanedProvider == true).');
      }
      if (inDeletedList) {
        reasons.push(`المكتب (${targetProviderId}) موجود في قائمة المكاتب المحذوفة (deleted_provider_ids).`);
      }
      if (matchedProv && matchedProv.isActive === false) {
        reasons.push('حساب المكتب غير نشط (isActive == false).');
      }
      const localOwner = (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim();
      if (tripServerState.ownerUid && localOwner && tripServerState.ownerUid !== localOwner) {
        reasons.push(`عدم تطابق ownerUid للرحلة (${localOwner} ≠ ${tripServerState.ownerUid}).`);
      }
      if (tripServerState.readError) {
        reasons.push(`تعذّر قراءة وثيقة الرحلة للتشخيص: ${tripServerState.readError}`);
      }
      if (reasons.length === 0) {
        reasons.push(`رفض من قواعد firestore.rules أثناء المعاملة: ${raw}`);
      }
    } else {
      reasons.push(`تعذّر الاتصال بالخادم (شبكة/خادم): ${raw}`);
    }

    const diagEntry: AdminBookingFailureDiagnostic = {
      id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      tripId,
      bookingId,
      referenceCode,
      routeSummary: `${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}`,
      departureDate: trip.departureDate,
      departureTime: trip.departureTime,
      providerId: targetProviderId,
      providerName: trip.provider?.name || '',
      providerOwnerUid:
        tripServerState.ownerUid || (trip.providerOwnerUid || trip.provider?.ownerUid || '').trim(),
      channel: requestedChannel,
      authUid: activeAuthUid || null,
      authIsAnonymous,
      code: isPerm ? 'PERMISSION_DENIED' : 'NETWORK_UNAVAILABLE',
      rawError: raw,
      reasons,
      tripServerState,
      providerState: {
        inDeletedList,
        existsLocally: Boolean(matchedProv),
        isActive: matchedProv?.isActive,
        linkStatus: matchedProv?.linkStatus,
      },
      payloadSnapshot: {
        keys: ['tripId', 'providerId', 'providerOwnerUid', 'passengerUid', 'referenceCode', 'kind', 'customerType', 'channel', 'bookedByUserId', 'bookedByLabel', 'seatNumbers', 'passenger', 'shipment', 'financials', 'status', 'paymentStatus', 'documents', 'inquiryThreadId', 'requiredDocumentType', 'normalizedPhone', 'idempotencyKey', 'createdAt', 'updatedAt'],
        settlementStatus: 'unsettled',
        paymentStatus: 'unpaid',
        collectedBy: trip.provider?.defaultCollectedBy ?? 'platform',
        documentsKeys: safeDocs ? Object.keys(safeDocs as Record<string, unknown>) : [],
      },
      fallbackSavedToOutbox: false,
    };

    await recordAdminBookingFailureDiagnostic(diagEntry).catch(() => {});

    if (isPerm) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        message: 'تعذّر إرسال الحجز إلى المكتب حالياً.',
        diagnosticDetail: `PERMISSION_DENIED (uid=${activeAuthUid}, tripId=${tripId}, ch=${requestedChannel}${tripDiag}${txPayloadSummary}): ${raw}`,
        diagnosticEntry: diagEntry,
      };
    }
    return {
      ok: false,
      code: 'NETWORK_UNAVAILABLE',
      message: 'تعذّر الاتصال بالخادم حالياً.',
      diagnosticDetail: raw,
      diagnosticEntry: diagEntry,
    };
  }
}
