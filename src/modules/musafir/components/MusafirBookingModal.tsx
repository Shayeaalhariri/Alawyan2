import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CloudUpload,
  Lock,
  Package,
  RefreshCw,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  bookMusafirAtomic,
  calculateParcelPrice,
  commitUploadedDocument,
  enqueueDocumentUpload,
  getMusafirBookings,
  simulateOfficeWalkInBooking,
} from '../storage/musafirDb';
import { normalizeMusafirPhone } from '../storage/musafirAuth';
import {
  createFirestoreMusafirAdapter,
  syncSingleBookingOutbox,
  type SingleBookingSyncResult,
} from '../storage/musafirSync';
import {
  buildTravelDocumentFileKey,
  isInternationalMusafirTrip,
  uploadTravelDocumentToPrivateStorage,
} from '../utils/musafirDocuments';
import {
  MusafirDocumentUploadField,
  type SelectedTravelDocument,
} from './MusafirDocumentUploadField';
import {
  COLLECTED_BY_LABELS,
  CURRENCY_LABELS,
  CUSTOMER_TYPE_LABELS,
  GENDER_LABELS,
  REQUIRED_DOCUMENT_TYPE_LABELS,
  SETTLEMENT_STATUS_LABELS,
  type BookingKind,
  type CustomerType,
  type MusafirBooking,
  type MusafirCityId,
  type MusafirTrip,
  type PassengerGender,
  type RequiredDocumentType,
  type TravelDocumentType,
} from '../types/musafir';
import {
  calculateMusafirFinancials,
  formatCommissionRuleLabel,
  formatCurrencyAmount,
  resolveCommissionSpec,
} from '../utils/musafirFinance';
import { resolveEffectiveRequiredDocumentType } from '../utils/musafirInquiry';

interface MusafirBookingModalProps {
  trip: MusafirTrip;
  currentUser: {
    uid: string;
    fullName: string;
    phone: string;
  };
  inquiryThreadId?: string;
  requiredDocumentType?: RequiredDocumentType;
  onClose: () => void;
  onBooked: (updatedTrip: MusafirTrip, booking: MusafirBooking) => void;
  onTripRefreshed: () => Promise<void>;
}

function formatMoney(amount: number, currency: MusafirTrip['currency']): string {
  return formatCurrencyAmount(amount, currency);
}

export function MusafirBookingModal({
  trip,
  currentUser,
  inquiryThreadId,
  requiredDocumentType,
  onClose,
  onBooked,
  onTripRefreshed,
}: MusafirBookingModalProps) {
  const availableSeats = useMemo(
    () => trip.seats.filter((s) => s.status === 'available'),
    [trip.seats],
  );
  const occupiedSeatCount = trip.totalSeats - availableSeats.length;
  const isFullCharterLocked = Boolean(trip.fullCharterBookingId);

  const defaultKind: BookingKind =
    isFullCharterLocked && trip.supportsParcels
      ? 'parcel'
      : availableSeats.length === 0 && trip.supportsParcels
        ? 'parcel'
        : 'seat';

  const [kind, setKind] = useState<BookingKind>(defaultKind);
  const [customerType, setCustomerType] = useState<CustomerType>('app_user');
  const [selectedSeats, setSelectedSeats] = useState<string[]>(() =>
    availableSeats[0] ? [availableSeats[0].seatNumber] : [],
  );

  // Separate booker vs passenger state
  const [passengerName, setPassengerName] = useState(currentUser.fullName || '');
  const [passengerPhone, setPassengerPhone] = useState(currentUser.phone || '');
  const [idOrPassportNumber, setIdOrPassportNumber] = useState('');
  const [gender, setGender] = useState<PassengerGender>('male');

  // Optional / conditional travel documents (compressed binary Blobs in RAM only — never base64)
  const isInternationalTrip = useMemo(() => isInternationalMusafirTrip(trip), [trip]);
  const effectiveRequiredDocumentType = useMemo(
    () =>
      resolveEffectiveRequiredDocumentType(
        trip.requiredDocumentType,
        isInternationalTrip ? 'passport' : 'none',
        requiredDocumentType,
      ),
    [trip.requiredDocumentType, isInternationalTrip, requiredDocumentType],
  );
  const requiresIdCardDoc =
    effectiveRequiredDocumentType === 'id_card' || effectiveRequiredDocumentType === 'both';
  const requiresPassportDoc =
    effectiveRequiredDocumentType === 'passport' || effectiveRequiredDocumentType === 'both';
  const [idCardDoc, setIdCardDoc] = useState<SelectedTravelDocument | null>(null);
  const [passportDoc, setPassportDoc] = useState<SelectedTravelDocument | null>(null);
  const [docUploadSummary, setDocUploadSummary] = useState<string | null>(null);
  const isOffline = typeof navigator !== 'undefined' ? !navigator.onLine : false;

  // Stop options derived from standardized origin + intermediate stops + destination
  const stopOptions = useMemo(() => {
    const items: Array<{ cityId: MusafirCityId; label: string }> = [
      { cityId: trip.originCityId, label: getCityNameAr(trip.originCityId) },
    ];
    for (const s of trip.stops) {
      if (!items.some((i) => i.cityId === s.cityId)) {
        items.push({ cityId: s.cityId, label: s.label });
      }
    }
    if (!items.some((i) => i.cityId === trip.destinationCityId)) {
      items.push({
        cityId: trip.destinationCityId,
        label: getCityNameAr(trip.destinationCityId),
      });
    }
    return items;
  }, [trip]);

  const [boardingCityId, setBoardingCityId] = useState<MusafirCityId>(trip.originCityId);
  const [dropoffCityId, setDropoffCityId] = useState<MusafirCityId>(trip.destinationCityId);

  // Parcel / shipment fields (strictly separate from human passenger seats)
  const [senderName, setSenderName] = useState(currentUser.fullName || '');
  const [senderPhone, setSenderPhone] = useState(currentUser.phone || '');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [weightKg, setWeightKg] = useState<number>(2);
  const [parcelDesc, setParcelDesc] = useState('');
  const [codAmount, setCodAmount] = useState<number>(0);

  // Negotiation offer
  const isNegotiable =
    (kind === 'seat' && trip.bookingModel === 'seat_negotiable') ||
    (kind === 'full_vehicle' && trip.bookingModel === 'full_vehicle_negotiable');
  const [negotiationOffer, setNegotiationOffer] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [simulatingWalkIn, setSimulatingWalkIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<MusafirBooking | null>(null);
  const [syncResult, setSyncResult] = useState<SingleBookingSyncResult | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [existingTripBookings, setExistingTripBookings] = useState<MusafirBooking[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getMusafirBookings().then((all) => {
      if (!cancelled) {
        setExistingTripBookings(
          all.filter(
            (b) =>
              b.tripId === trip.id &&
              b.kind !== 'parcel' &&
              b.status !== 'cancelled' &&
              b.status !== 'rejected',
          ),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [trip.id]);

  const duplicateActiveBooking = useMemo(() => {
    if (kind === 'parcel') return null;
    const norm = normalizeMusafirPhone(passengerPhone);
    if (!norm) return null;
    return (
      existingTripBookings.find((b) => {
        const existingNorm = b.normalizedPhone || normalizeMusafirPhone(b.passenger?.phone || '');
        return Boolean(existingNorm) && existingNorm === norm;
      }) ?? null
    );
  }, [kind, passengerPhone, existingTripBookings]);

  const handleRetryOfficeSync = async (bookingId: string) => {
    setRetryingSync(true);
    try {
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const result = await syncSingleBookingOutbox(bookingId, createFirestoreMusafirAdapter(), {
        isOnline: online,
      });
      setSyncResult(result);
      setConfirmedBooking((prev) =>
        prev
          ? {
              ...prev,
              syncState:
                result.status === 'synced'
                  ? 'synced'
                  : result.status === 'conflict'
                    ? 'conflict'
                    : 'pending_sync',
              lastSyncError: result.status === 'synced' ? undefined : result.message,
            }
          : prev,
      );
      await onTripRefreshed();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncResult({
        status: 'failed',
        code: 'NETWORK_UNAVAILABLE',
        message: `تعذّرت إعادة الإرسال: ${msg}`,
      });
    } finally {
      setRetryingSync(false);
    }
  };

  const handleCustomerTypeChange = (next: CustomerType) => {
    setCustomerType(next);
    if (next === 'app_user') {
      setPassengerName(currentUser.fullName || '');
      setPassengerPhone(currentUser.phone || '');
    } else if (next === 'guest_visitor' || next === 'walk_in') {
      // Clear pre-filled owner info to reinforce booker vs passenger separation
      setPassengerName('');
      setPassengerPhone('');
    }
  };

  const toggleSeat = (seatNumber: string) => {
    setErrorMessage(null);
    setSelectedSeats((prev) =>
      prev.includes(seatNumber) ? prev.filter((s) => s !== seatNumber) : [...prev, seatNumber],
    );
  };

  const estimatedSubtotal = useMemo(() => {
    if (kind === 'parcel') return calculateParcelPrice(trip, weightKg);
    if (kind === 'full_vehicle') {
      const parsed = Number(negotiationOffer);
      if (isNegotiable && parsed > 0) return parsed;
      return trip.fullCharterPrice ?? trip.seatPrice * trip.totalSeats;
    }
    const parsed = Number(negotiationOffer);
    if (isNegotiable && parsed > 0) return parsed;
    return trip.seatPrice * Math.max(selectedSeats.length, 0);
  }, [kind, trip, weightKg, negotiationOffer, isNegotiable, selectedSeats.length]);

  const commissionSpec = useMemo(() => resolveCommissionSpec(trip), [trip]);
  const commissionRuleLabel = useMemo(
    () => formatCommissionRuleLabel(commissionSpec),
    [commissionSpec],
  );
  const previewSeatCount =
    kind === 'full_vehicle'
      ? Math.max(1, trip.totalSeats)
      : kind === 'seat'
        ? selectedSeats.length
        : 0;

  const previewFinancials = useMemo(
    () =>
      calculateMusafirFinancials({
        subtotalAmount: estimatedSubtotal,
        currency: trip.currency,
        commissionRate: commissionSpec.legacyRate,
        commissionMode: commissionSpec.mode,
        commissionValue: commissionSpec.value,
        commissionCurrency: commissionSpec.currency,
        seatCount: previewSeatCount,
        collectedBy: trip.provider.defaultCollectedBy,
        isNegotiationPending: isNegotiable,
      }),
    [
      estimatedSubtotal,
      trip.currency,
      commissionSpec.legacyRate,
      commissionSpec.mode,
      commissionSpec.value,
      commissionSpec.currency,
      previewSeatCount,
      trip.provider.defaultCollectedBy,
      isNegotiable,
    ],
  );

  const handleSimulateWalkIn = async () => {
    const target = selectedSeats[0] ?? availableSeats[0]?.seatNumber;
    if (!target) {
      setErrorMessage('لا يوجد مقعد متاح لمحاكاة حجز الشباك عليه.');
      return;
    }
    setSimulatingWalkIn(true);
    setErrorMessage(null);
    setInfoNotice(null);
    try {
      const res = await simulateOfficeWalkInBooking(trip.id, target);
      await onTripRefreshed();
      if (res.ok) {
        setInfoNotice(
          `تم تسجيل حجز شباك تجريبي على المقعد (${target}) عبر المكتب. جرّب الضغط على «تأكيد الحجز» الآن للتأكد من منع الحجز المزدوج!`,
        );
      } else {
        setErrorMessage(res.message);
      }
    } finally {
      setSimulatingWalkIn(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMessage(null);
    setInfoNotice(null);
    setDocUploadSummary(null);

    if (kind === 'seat' && selectedSeats.length === 0) {
      setErrorMessage('يرجى اختيار مقعد واحد متاح على الأقل قبل تأكيد الحجز.');
      return;
    }

    if (kind === 'parcel') {
      if (
        !senderName.trim() ||
        !senderPhone.trim() ||
        !recipientName.trim() ||
        !recipientPhone.trim() ||
        !parcelDesc.trim()
      ) {
        setErrorMessage('يرجى إكمال بيانات المرسِل والمستلِم ووصف الطرد قبل التسجيل.');
        return;
      }
      if (trip.maxParcelWeightKg && Number(weightKg) > trip.maxParcelWeightKg) {
        setErrorMessage(`الوزن الأقصى المسموح للطرد في هذه الرحلة هو ${trip.maxParcelWeightKg} كجم.`);
        return;
      }
    } else {
      if (!passengerName.trim() || !passengerPhone.trim()) {
        setErrorMessage('يرجى إدخال اسم الراكب الفعلي ورقم هاتفه قبل تأكيد الحجز.');
        return;
      }
      if (duplicateActiveBooking) {
        setErrorMessage(
          `DUPLICATE_PHONE_BOOKING: يوجد حجز نشط بالفعل بنفس رقم الهاتف على هذه الرحلة (مرجع الحجز السابق: ${duplicateActiveBooking.referenceCode}). لإضافة أو تعديل المقاعد يُرجى مراجعة المكتب لتحديث الحجز القائم.`,
        );
        return;
      }
      const missingId = requiresIdCardDoc && !idCardDoc;
      const missingPassport = requiresPassportDoc && !passportDoc;
      if (missingId && missingPassport) {
        setErrorMessage(
          'يشترط المزوّد إرفاق صورة الجواز وصورة البطاقة الشخصية معاً قبل تأكيد الحجز (يمكن حفظها مؤقتاً في Outbox عند انقطاع الإنترنت).',
        );
        return;
      }
      if (missingPassport) {
        setErrorMessage(
          'يتطلب إتمام الحجز إرفاق صورة جواز السفر عبر مسار المرفقات المحمي قبل التأكيد.',
        );
        return;
      }
      if (missingId) {
        setErrorMessage(
          'يشترط المزوّد إرفاق صورة البطاقة الشخصية عبر مسار المرفقات المحمي قبل التأكيد.',
        );
        return;
      }
    }

    setSubmitting(true);
    const resolvedOwnerUid = (trip.providerOwnerUid || trip.provider.ownerUid || '').trim();

    try {
      const parsedOffer = Number(negotiationOffer);
      const providedDocumentTypes: TravelDocumentType[] = [];
      if (idCardDoc) providedDocumentTypes.push('id_card');
      if (passportDoc) providedDocumentTypes.push('passport');

      const res = await bookMusafirAtomic({
        tripId: trip.id,
        kind,
        customerType,
        channel: customerType === 'walk_in' ? 'office_walk_in' : 'app',
        bookedByUserId: currentUser.uid,
        bookedByLabel: currentUser.fullName || 'مستخدم التطبيق',
        seatNumbers: kind === 'seat' ? selectedSeats : [],
        passenger:
          kind === 'parcel'
            ? undefined
            : {
                fullName: passengerName.trim(),
                phone: passengerPhone.trim(),
                idOrPassportNumber: idOrPassportNumber.trim() || undefined,
                gender,
                boardingCityId,
                dropoffCityId,
              },
        shipment:
          kind === 'parcel'
            ? {
                senderName: senderName.trim(),
                senderPhone: senderPhone.trim(),
                recipientName: recipientName.trim(),
                recipientPhone: recipientPhone.trim(),
                weightKg: Math.max(0.5, Number(weightKg) || 1),
                description: parcelDesc.trim(),
                codAmount: Math.max(0, Number(codAmount) || 0),
                currency: trip.currency,
                boardingCityId,
                dropoffCityId,
              }
            : undefined,
        offeredNegotiationAmount: isNegotiable && parsedOffer > 0 ? parsedOffer : undefined,
        inquiryThreadId: inquiryThreadId?.trim() || undefined,
        requiredDocumentType: effectiveRequiredDocumentType,
        providedDocumentTypes,
        tripSnapshot: trip,
      });

      if (!res.ok) {
        setErrorMessage(res.message);
        if (res.code === 'SEAT_CONFLICT' || res.code === 'VERSION_CONFLICT') {
          await onTripRefreshed();
        }
        return;
      }

      // Handle compressed travel documents without storing base64 in bookings
      const docsToProcess: SelectedTravelDocument[] =
        kind === 'parcel'
          ? []
          : [idCardDoc, passportDoc].filter((d): d is SelectedTravelDocument => Boolean(d));

      let uploadedCount = 0;
      let queuedCount = 0;
      let finalBooking = res.booking;

      for (const doc of docsToProcess) {
        const tempKey = buildTravelDocumentFileKey({
          ownerUid: currentUser.uid,
          bookingId: res.booking.id,
          type: doc.type,
          mimeType: doc.mimeType,
        });

        let handledCloud = false;
        if (typeof navigator === 'undefined' || navigator.onLine) {
          try {
            const uploaded = await uploadTravelDocumentToPrivateStorage({
              blob: doc.blob,
              mimeType: doc.mimeType,
              ownerUid: currentUser.uid,
            });
            const meta = await commitUploadedDocument({
              bookingId: res.booking.id,
              tripId: trip.id,
              type: doc.type,
              previousFileKey: tempKey,
              uploadedKey: uploaded.key,
              mimeType: uploaded.mimeType,
              sizeBytes: uploaded.sizeBytes,
              width: doc.width,
              height: doc.height,
              storageProvider: uploaded.storageProvider,
              providerOwnerUid: resolvedOwnerUid,
              uploaderUid: currentUser.uid,
              uploaderLabel: currentUser.fullName || 'مسافر التطبيق',
            });
            finalBooking = {
              ...finalBooking,
              documents: { ...(finalBooking.documents ?? {}), [doc.type]: meta },
            };
            uploadedCount += 1;
            handledCloud = true;
          } catch (err) {
            const code = err instanceof Error ? err.message : '';
            const queuedMeta = await enqueueDocumentUpload({
              bookingId: res.booking.id,
              tripId: trip.id,
              type: doc.type,
              fileKey: tempKey,
              blob: doc.blob,
              mimeType: doc.mimeType,
              width: doc.width,
              height: doc.height,
              providerOwnerUid: resolvedOwnerUid,
              uploaderUid: currentUser.uid,
              uploaderLabel: currentUser.fullName || 'مسافر التطبيق',
              reason:
                code === 'STORAGE_UNAVAILABLE'
                  ? 'التخزين الخاص غير مفعّل بعد — محفوظة مؤقتاً في Outbox.'
                  : code === 'AUTH_REQUIRED'
                    ? 'يلزم تسجيل الدخول للرفع السحابي — محفوظة مؤقتاً في Outbox.'
                    : 'تعذّر الاتصال مؤقتاً — ستُرفع تلقائياً من Outbox.',
            });
            finalBooking = {
              ...finalBooking,
              documents: { ...(finalBooking.documents ?? {}), [doc.type]: queuedMeta },
            };
            queuedCount += 1;
            handledCloud = true;
          }
        }

        if (!handledCloud) {
          const queuedMeta = await enqueueDocumentUpload({
            bookingId: res.booking.id,
            tripId: trip.id,
            type: doc.type,
            fileKey: tempKey,
            blob: doc.blob,
            mimeType: doc.mimeType,
            width: doc.width,
            height: doc.height,
            providerOwnerUid: resolvedOwnerUid,
            uploaderUid: currentUser.uid,
            uploaderLabel: currentUser.fullName || 'مسافر التطبيق',
            reason: 'وضع أوفلاين — محفوظة مؤقتاً في Outbox للرفع عند عودة الاتصال.',
          });
          finalBooking = {
            ...finalBooking,
            documents: { ...(finalBooking.documents ?? {}), [doc.type]: queuedMeta },
          };
          queuedCount += 1;
        }
      }

      if (uploadedCount > 0 || queuedCount > 0) {
        const parts: string[] = [];
        if (uploadedCount > 0) parts.push(`رُفعت ${uploadedCount} وثيقة إلى التخزين الخاص`);
        if (queuedCount > 0) parts.push(`حُفظت ${queuedCount} وثيقة مؤقتاً في Outbox للرفع التلقائي`);
        setDocUploadSummary(parts.join(' · '));
      }

      // Immediately attempt cloud Outbox sync for this new booking (never swallow errors silently)
      let immediateSync: SingleBookingSyncResult;
      try {
        const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
        immediateSync = await syncSingleBookingOutbox(
          finalBooking.id,
          createFirestoreMusafirAdapter(),
          { isOnline: online },
        );
      } catch (syncErr) {
        const raw = syncErr instanceof Error ? syncErr.message : String(syncErr);
        immediateSync = {
          status: 'failed',
          code: 'NETWORK_UNAVAILABLE',
          message: `تعذّرت المزامنة الفورية مع المكتب: ${raw}`,
          tripId: finalBooking.tripId,
          providerId: finalBooking.providerId,
          providerOwnerUid: finalBooking.providerOwnerUid,
        };
      }

      const syncedBooking: MusafirBooking = {
        ...finalBooking,
        syncState:
          immediateSync.status === 'synced'
            ? 'synced'
            : immediateSync.status === 'conflict' || immediateSync.code === 'OWNER_UID_MISMATCH'
              ? 'conflict'
              : 'pending_sync',
        lastSyncError: immediateSync.status === 'synced' ? undefined : immediateSync.message,
      };

      setSyncResult(immediateSync);
      setConfirmedBooking(syncedBooking);
      onBooked(res.updatedTrip, syncedBooking);
      await onTripRefreshed();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `تعذّر إتمام الحجز: ${err.message}`
          : 'حدث خطأ غير متوقع أثناء إتمام الحجز. يرجى المحاولة مجدداً.';
      setErrorMessage(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="حجز رحلة مسافر"
    >
      <div className="relative z-10 w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              {confirmedBooking
                ? syncResult?.status === 'synced'
                  ? 'تم حفظ الحجز وإرساله للمكتب بنجاح'
                  : syncResult?.status === 'pending'
                    ? 'تم حفظ الحجز محلياً — بانتظار المزامنة للمكتب'
                    : 'تم حفظ الحجز محلياً — تعذّر الإرسال للمكتب'
                : 'إتمام الحجز — مسافر'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              {getCityNameAr(trip.originCityId)} ← {getCityNameAr(trip.destinationCityId)} ·{' '}
              <span className="font-mono-tabular">
                {trip.departureDate} ({trip.departureTime})
              </span>{' '}
              · {trip.provider.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الحجز"
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {confirmedBooking ? (
          <div className="p-5 sm:p-6 space-y-4">
            {/* 1) Local Save Status */}
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs sm:text-sm min-w-0">
                <p className="font-extrabold text-slate-900 dark:text-white">
                  1. محفوظ محلياً (IndexedDB) — رقم المرجع:{' '}
                  <span className="font-mono-tabular text-emerald-800 dark:text-emerald-300">
                    {confirmedBooking.referenceCode}
                  </span>
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  تم تحديث المقعد والكشف محلياً على هذا الجهاز وحمايته من الحجز المزدوج.
                </p>
              </div>
            </div>

            {/* 2) Cloud / Office Delivery Status (Strictly Separate) */}
            <div
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                syncResult?.status === 'synced'
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : syncResult?.status === 'pending'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/85 dark:bg-amber-950/35'
                    : 'border-rose-300 dark:border-rose-800 bg-rose-50/85 dark:bg-rose-950/35'
              }`}
            >
              <div className="flex items-start gap-3">
                {syncResult?.status === 'synced' ? (
                  <CloudUpload className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : syncResult?.status === 'pending' ? (
                  <Clock className="w-5 h-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 text-xs min-w-0 flex-1">
                  <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    {syncResult?.status === 'synced'
                      ? 'تم إرسال حجزك بنجاح إلى المكتب.'
                      : 'تم حفظ حجزك محلياً، وجارٍ متابعة الإرسال مع المكتب.'}
                  </p>
                </div>
              </div>

              {syncResult?.status !== 'synced' && (
                <button
                  type="button"
                  disabled={retryingSync}
                  onClick={() => {
                    void handleRetryOfficeSync(confirmedBooking.id);
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-slate-900/15 dark:border-white/15 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${retryingSync ? 'animate-spin' : ''}`} />
                  <span>
                    {retryingSync ? 'جارٍ إعادة الإرسال...' : 'إعادة المحاولة'}
                  </span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-500 dark:text-slate-400">نوع الحجز</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {confirmedBooking.kind === 'parcel'
                    ? 'شحن طرد (مستقل عن المقاعد)'
                    : confirmedBooking.kind === 'full_vehicle'
                      ? `تأجير المركبة بالكامل (${confirmedBooking.seatNumbers.length} مقعد مقفل)`
                      : `مقاعد: ${confirmedBooking.seatNumbers.join(', ')}`}
                </span>
              </div>
              {confirmedBooking.passenger && (
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-slate-500 dark:text-slate-400">الراكب الفعلي</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {confirmedBooking.passenger.fullName} ·{' '}
                    <span className="font-mono-tabular">{confirmedBooking.passenger.phone}</span>
                  </span>
                </div>
              )}
              {confirmedBooking.shipment && (
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-slate-500 dark:text-slate-400">المستلِم / الوزن</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {confirmedBooking.shipment.recipientName} ·{' '}
                    <span className="font-mono-tabular">{confirmedBooking.shipment.weightKg} كجم</span>
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-500 dark:text-slate-400">الإجمالي</span>
                <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                  {formatMoney(
                    confirmedBooking.financials.subtotalAmount,
                    confirmedBooking.financials.currency,
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-500 dark:text-slate-400">جهة التحصيل</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {COLLECTED_BY_LABELS[confirmedBooking.financials.collectedBy]}
                </span>
              </div>
              {docUploadSummary && (
                <div className="flex items-center justify-between px-4 py-2.5 bg-teal-50/50 dark:bg-teal-950/20">
                  <span className="text-slate-600 dark:text-slate-400">حالة الوثائق</span>
                  <span className="font-bold text-teal-800 dark:text-teal-300">
                    {docUploadSummary}
                  </span>
                </div>
              )}
              {confirmedBooking.inquiryThreadId && (
                <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50/70 dark:bg-slate-800/40">
                  <span className="text-slate-600 dark:text-slate-400">مرتبط بمحادثة استفسار</span>
                  <span className="font-mono-tabular font-bold text-slate-800 dark:text-slate-200">
                    {confirmedBooking.inquiryThreadId}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] mb-[env(safe-area-inset-bottom)] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-bold cursor-pointer"
            >
              العودة إلى الرحلات
            </button>
          </div>
        ) : (
          <form noValidate onSubmit={handleSubmit} className="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-5">
            {/* Booking Kind Switch */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setKind('seat');
                  setErrorMessage(null);
                }}
                disabled={isFullCharterLocked}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  kind === 'seat'
                    ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span>حجز مقعد</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKind('full_vehicle');
                  setErrorMessage(null);
                }}
                disabled={!trip.allowFullCharter || isFullCharterLocked}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  kind === 'full_vehicle'
                    ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>
                  {trip.allowFullCharter ? 'المركبة كاملة' : 'تأجير كامل غير متاح'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKind('parcel');
                  setErrorMessage(null);
                }}
                disabled={!trip.supportsParcels}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  kind === 'parcel'
                    ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Package className="w-4 h-4 shrink-0" />
                <span>{trip.supportsParcels ? 'شحن طرد فقط' : 'لا يدعم الطرود'}</span>
              </button>
            </div>

            {/* Feedback Messages */}
            {errorMessage && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-3 text-xs text-rose-800 dark:text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}
            {infoNotice && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-200">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoNotice}</span>
              </div>
            )}

            {/* Seat Selection Grid */}
            {kind === 'seat' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    اختر المقاعد (المحدد: {selectedSeats.length > 0 ? selectedSeats.join(', ') : 'لا شيء'})
                  </span>
                  <button
                    type="button"
                    onClick={handleSimulateWalkIn}
                    disabled={simulatingWalkIn || availableSeats.length === 0}
                    className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {simulatingWalkIn ? 'جارٍ المحاكاة...' : 'محاكاة حجز شباك لاختبار التعارض'}
                  </button>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                  {trip.seats.map((seat) => {
                    const isSelected = selectedSeats.includes(seat.seatNumber);
                    const isAvailable = seat.status === 'available';
                    return (
                      <button
                        key={seat.seatNumber}
                        type="button"
                        disabled={!isAvailable}
                        onClick={() => toggleSeat(seat.seatNumber)}
                        className={`min-h-[44px] rounded-xl border text-xs font-mono-tabular font-bold flex flex-col items-center justify-center transition-colors ${
                          isSelected
                            ? 'border-teal-700 bg-teal-700 text-white cursor-pointer'
                            : isAvailable
                              ? 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white hover:border-teal-500 cursor-pointer'
                              : seat.status === 'held'
                                ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <span>{seat.seatNumber}</span>
                        <span className="text-[10px] font-sans font-normal">
                          {isSelected
                            ? 'محدد'
                            : seat.status === 'available'
                              ? 'متاح'
                              : seat.status === 'held'
                                ? 'معلق'
                                : seat.status === 'charter_locked'
                                  ? 'مقفل'
                                  : seat.channel === 'office_walk_in'
                                    ? 'شباك'
                                    : 'محجوز'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Full Charter Notice */}
            {kind === 'full_vehicle' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">
                    قفل ذري لجميع المقاعد ({trip.totalSeats} مقعد)
                  </p>
                  {occupiedSeatCount > 0 ? (
                    <p className="text-rose-700 dark:text-rose-400 mt-1">
                      تنبيه: يوجد حالياً {occupiedSeatCount} مقعد محجوز/معلق على هذه الرحلة، لذلك سيمنع النظام تأجير المركبة بالكامل حفاظاً على حجوزات الركاب.
                    </p>
                  ) : (
                    <p className="mt-1">
                      عند التأكيد تُقفل جميع المقاعد تلقائياً كـ «مركبة كاملة» وتُمنع أي حجوزات فردية عبر التطبيق أو الشباك.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Customer Type + Booker vs Passenger Separation */}
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="font-bold text-slate-900 dark:text-white" htmlFor="musafir-cust-type">
                  نوع العميل
                </label>
                <span className="text-slate-500 dark:text-slate-400">
                  مُنفّذ الحجز: {currentUser.fullName || 'مستخدم'} ({currentUser.uid.slice(0, 6)})
                </span>
              </div>
              <select
                id="musafir-cust-type"
                value={customerType}
                onChange={(e) => handleCustomerTypeChange(e.target.value as CustomerType)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {(Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).map((ct) => (
                  <option key={ct} value={ct}>
                    {CUSTOMER_TYPE_LABELS[ct]}
                  </option>
                ))}
              </select>

              {kind !== 'parcel' ? (
                <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      اسم الراكب الفعلي *
                    </label>
                    <input
                      type="text"
                      required
                      value={passengerName}
                      onChange={(e) => setPassengerName(e.target.value)}
                      placeholder="مثال: أحمد علي محمد"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      رقم هاتف الراكب *
                    </label>
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={passengerPhone}
                      onChange={(e) => setPassengerPhone(e.target.value)}
                      placeholder="+96777XXXXXXX"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-right font-mono-tabular text-slate-900 dark:text-white"
                    />
                    {duplicateActiveBooking && (
                      <p className="mt-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-bold text-amber-950 dark:text-amber-200 leading-relaxed">
                        يوجد حجز نشط بالفعل بنفس هذا الرقم على هذه الرحلة (المرجع:{' '}
                        <span className="font-mono-tabular">{duplicateActiveBooking.referenceCode}</span>
                        ). مسموح بحجز واحد فقط لكل رقم هاتف — لتعديل عدد المقاعد راجع المكتب.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      رقم الهوية / الجواز (اختياري)
                    </label>
                    <input
                      type="text"
                      value={idOrPassportNumber}
                      onChange={(e) => setIdOrPassportNumber(e.target.value)}
                      placeholder="لتسهيل الكشف والنقاط الأمنية"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      تصنيف المقعد (لترتيب العائلات)
                    </label>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value as PassengerGender)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      {(Object.keys(GENDER_LABELS) as PassengerGender[]).map((g) => (
                        <option key={g} value={g}>
                          {GENDER_LABELS[g]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="font-bold text-slate-900 dark:text-white">
                      وثائق السفر ({isInternationalTrip ? 'رحلة دولية' : 'رحلة داخلية'})
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      ضغط تلقائي حتى 1280px (WebP / JPEG) · تخزين خاص معزول
                    </span>
                  </div>
                  {effectiveRequiredDocumentType !== 'none' && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-3 py-2 text-xs font-bold text-amber-950 dark:text-amber-200">
                      مطلوب لإتمام الحجز: {REQUIRED_DOCUMENT_TYPE_LABELS[effectiveRequiredDocumentType]}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-2.5">
                    {!requiresPassportDoc && (
                      <MusafirDocumentUploadField
                        type="id_card"
                        required={requiresIdCardDoc}
                        value={idCardDoc}
                        onChange={setIdCardDoc}
                        isOffline={isOffline}
                        disabled={submitting}
                      />
                    )}
                    <MusafirDocumentUploadField
                      type="passport"
                      required={requiresPassportDoc}
                      value={passportDoc}
                      onChange={setPassportDoc}
                      isOffline={isOffline}
                      disabled={submitting}
                    />
                    {requiresPassportDoc && (
                      <MusafirDocumentUploadField
                        type="id_card"
                        required={requiresIdCardDoc}
                        value={idCardDoc}
                        onChange={setIdCardDoc}
                        isOffline={isOffline}
                        disabled={submitting}
                      />
                    )}
                  </div>
                </div>
                </>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    تُسجّل الطرود في سجل مستقل تماماً ولا تُخصم من عدد مقاعد الركاب.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        اسم المرسِل *
                      </label>
                      <input
                        type="text"
                        required
                        value={senderName}
                        onChange={(e) => setSenderName(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        هاتف المرسِل *
                      </label>
                      <input
                        type="tel"
                        required
                        dir="ltr"
                        value={senderPhone}
                        onChange={(e) => setSenderPhone(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-right font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        اسم المستلِم *
                      </label>
                      <input
                        type="text"
                        required
                        value={recipientName}
                        onChange={(e) => setRecipientName(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        هاتف المستلِم *
                      </label>
                      <input
                        type="tel"
                        required
                        dir="ltr"
                        value={recipientPhone}
                        onChange={(e) => setRecipientPhone(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-right font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        الوزن التقريبي (كجم) {trip.maxParcelWeightKg ? `— أقصى ${trip.maxParcelWeightKg}` : ''}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max={trip.maxParcelWeightKg ?? 100}
                        required
                        value={weightKg}
                        onChange={(e) => setWeightKg(Number(e.target.value))}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        مبلغ تحصيل عند التسليم (اختياري)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={codAmount}
                        onChange={(e) => setCodAmount(Number(e.target.value))}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      وصف محتوى الطرد *
                    </label>
                    <input
                      type="text"
                      required
                      value={parcelDesc}
                      onChange={(e) => setParcelDesc(e.target.value)}
                      placeholder="مثال: أوراق ومستندات مغلّفة / كرتون مستلزمات"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              {/* Boarding & Dropoff Stops */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    نقطة الصعود / التسليم
                  </label>
                  <select
                    value={boardingCityId}
                    onChange={(e) => setBoardingCityId(e.target.value as MusafirCityId)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {stopOptions.map((st) => (
                      <option key={st.cityId} value={st.cityId}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    نقطة النزول / الاستلام
                  </label>
                  <select
                    value={dropoffCityId}
                    onChange={(e) => setDropoffCityId(e.target.value as MusafirCityId)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {stopOptions.map((st) => (
                      <option key={st.cityId} value={st.cityId}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {isNegotiable && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    عرضك السعري للتفاوض ({CURRENCY_LABELS[trip.currency]}) — اختياري
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={negotiationOffer}
                    onChange={(e) => setNegotiationOffer(e.target.value)}
                    placeholder={`السعر المرجعي: ${estimatedSubtotal}`}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>

            {/* Financial Settlement Summary */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">الإجمالي التقديري</span>
                <span className="font-mono-tabular text-sm font-extrabold text-teal-800 dark:text-teal-300">
                  {formatMoney(estimatedSubtotal, trip.currency)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span>
                  التحصيل: {COLLECTED_BY_LABELS[previewFinancials.collectedBy]} ·{' '}
                  {SETTLEMENT_STATUS_LABELS[previewFinancials.settlementStatus]}
                </span>
                <span className="font-mono-tabular">
                  عمولة المنصة ({commissionRuleLabel}):{' '}
                  {formatMoney(previewFinancials.commissionAmount, previewFinancials.currency)}
                </span>
              </div>
              {commissionSpec.hasCurrencyMismatch && (
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  تنبيه: عملة العمولة الثابتة ({commissionSpec.currency}) تختلف عن عملة الرحلة ({trip.currency}) — تم تطبيق النسبة الآمنة لمنع خلط العملات.
                </p>
              )}
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-3 text-xs font-semibold text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="relative z-10 pointer-events-auto flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting
                  ? 'جارٍ الحفظ الذري...'
                  : kind === 'parcel'
                    ? 'تسجيل شحن الطرد محلياً'
                    : isNegotiable
                      ? 'إرسال طلب تفاوض وتعليق المقعد'
                      : 'تأكيد الحجز الآن'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
