import type {
  MusafirOutboxItem,
  MusafirSyncSummary,
  MusafirTrip,
  TravelDocumentType,
} from '../types/musafir';
import {
  commitUploadedDocument,
  getMusafirOutboxItems,
  getMusafirTrips,
  getTempDocumentBlob,
  markBookingSyncState,
  markTripSyncState,
  recordMusafirAuditLog,
  retryUploadMusafirInquiryMessage,
  retryUploadMusafirLedgerEntry,
  retryUploadMusafirTrip,
  saveMusafirOutboxItem,
} from './musafirDb';
import {
  deleteMusafirTripFromCloud,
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
                providerId?: string;
                version?: number;
                seatsTotal?: number;
                fullCharterBookingId?: string | null;
                seats?: Array<{ seatNumber: string; status: string; reservedByBookingId?: string }>;
                parcelCount?: number;
              };
              const serverSeats = serverTrip.seats ?? [];
              const serverVersion = Number(serverTrip.version ?? 1);
              const serverOwnerUid = String(serverTrip.ownerUid ?? '').trim();
              const payloadOwnerUid = String(op.payload.providerOwnerUid ?? '').trim();
              const serverProviderId = String(serverTrip.providerId ?? '').trim();
              const payloadProviderId = String(op.payload.providerId ?? '').trim();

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

              tx.update(tripRef, {
                seats: nextSeats,
                seatsAvailable: nextSeatsAvailable,
                fullCharterBookingId: nextFullCharterId,
                parcelCount: nextParcelCount,
                version: serverVersion + 1,
                updatedAt: serverTimestamp,
              });

              tx.set(bookingRef, {
                tripId: op.tripId,
                providerId: resolvedProviderId,
                providerOwnerUid,
                referenceCode: op.payload.referenceCode,
                kind: op.payload.kind,
                customerType: op.payload.customerType,
                channel: op.channel,
                bookedByUserId: auth.currentUser!.uid,
                bookedByLabel: op.payload.bookedByLabel,
                seatNumbers: op.payload.seatNumbers,
                passenger: op.payload.passenger ?? null,
                shipment: op.payload.shipment ?? null,
                financials: {
                  ...(op.payload.financials as Record<string, unknown>),
                  settlementStatus: 'unsettled',
                },
                status: op.payload.status,
                documents: op.payload.documents ?? null,
                inquiryThreadId: op.payload.inquiryThreadId ?? null,
                requiredDocumentType: op.payload.requiredDocumentType ?? null,
                normalizedPhone: op.payload.normalizedPhone ?? null,
                idempotencyKey: op.idempotencyKey,
                createdAt: serverTimestamp,
                updatedAt: serverTimestamp,
              });
              tx.set(auditRef, {
                tripId: op.tripId,
                bookingId: op.bookingId,
                providerOwnerUid,
                actorUid: auth.currentUser!.uid,
                action:
                  op.bookingKind === 'full_vehicle'
                    ? 'full_charter_locked'
                    : op.bookingKind === 'parcel'
                      ? 'parcel_registered'
                      : 'booking_created',
                opType: op.type,
                createdAt: serverTimestamp,
              });
              return { ok: true as const, serverVersion: serverVersion + 1 };
            }

            // Trip document does not exist yet on server -> seed-guarded initial create blocked
            return {
              ok: false as const,
              code: 'VERSION_CONFLICT' as const,
              message: 'رحلة مسافر غير منشورة سحابياً بعد؛ محفوظة محلياً فقط.',
            };
          }

          if (op.type === 'cancel_booking') {
            if (!tripSnap.exists()) {
              return {
                ok: false as const,
                code: 'VERSION_CONFLICT' as const,
                message: 'وثيقة الرحلة غير موجودة على الخادم لإتمام الإلغاء.',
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
            tx.update(bookingRef, {
              status: 'cancelled',
              updatedAt: serverTimestamp,
            });
            tx.set(auditRef, {
              tripId: op.tripId,
              bookingId: op.bookingId,
              providerOwnerUid,
              actorUid: auth.currentUser!.uid,
              action: isFullCharter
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

        return txResult;
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        const msg = raw.toLowerCase();
        if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            message:
              'PERMISSION_DENIED: رفضت قواعد firestore.rules الحالية إرسال الحجز إلى musafirBookings — بقي الحجز محفوظاً محلياً في Outbox.',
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
  const allItems = await getMusafirOutboxItems();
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
