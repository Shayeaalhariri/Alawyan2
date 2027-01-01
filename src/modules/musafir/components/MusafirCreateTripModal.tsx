import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  CloudUpload,
  Lock,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { MUSAFIR_CITIES } from '../data/mockMusafirData';
import {
  isLinkedProviderOwnerUid,
  isRealFirebaseProviderMode,
  resolveProviderLinkStatus,
} from '../storage/musafirAuth';
import {
  createMusafirTrip,
  retryUploadMusafirTrip,
  updateMusafirTrip,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  BOOKING_MODEL_LABELS,
  COMMISSION_MODE_LABELS,
  CURRENCY_LABELS,
  PROVIDER_TYPE_LABELS,
  VEHICLE_CATEGORY_LABELS,
  type BookingModel,
  type CommissionMode,
  type CurrencyCode,
  type MusafirCityId,
  type MusafirProvider,
  type MusafirTrip,
  type MusafirTripScope,
  type TripPublicationStatus,
  type VehicleCategory,
} from '../types/musafir';
import {
  formatCommissionRuleLabel,
  resolveCommissionSpec,
} from '../utils/musafirFinance';

interface MusafirCreateTripModalProps {
  provider: MusafirProvider;
  actor: MusafirActor;
  editingTrip?: MusafirTrip;
  canEditCommission?: boolean;
  onClose: () => void;
  onCreated: (
    trip: MusafirTrip,
    meta?: { cloudSynced: boolean; cloudError?: string },
  ) => Promise<void> | void;
  onUpdated?: (
    trip: MusafirTrip,
    meta?: { cloudSynced: boolean; cloudError?: string },
  ) => Promise<void> | void;
}

function getDefaultDateIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDefaultVehicleCategory(provider: MusafirProvider): VehicleCategory {
  if (provider.vehicleCategory) return provider.vehicleCategory;
  if (provider.providerType === 'private_car') return 'suv_4wd';
  if (provider.providerType === 'personal_bus') return 'minibus_coaster';
  return 'coach_bus';
}

function getDefaultSeats(provider: MusafirProvider): number {
  if (provider.seatCapacity && provider.seatCapacity > 0) return provider.seatCapacity;
  if (provider.providerType === 'private_car') return 4;
  if (provider.providerType === 'personal_bus') return 12;
  return 24;
}

function getDefaultBookingModel(provider: MusafirProvider): BookingModel {
  if (provider.providerType === 'private_car') return 'seat_negotiable';
  if (provider.providerType === 'personal_bus') return 'parcel_plus_seat';
  return 'seat_fixed';
}

export function MusafirCreateTripModal({
  provider,
  actor,
  editingTrip,
  canEditCommission = Boolean(actor.isAdmin),
  onClose,
  onCreated,
  onUpdated,
}: MusafirCreateTripModalProps) {
  const isEditMode = Boolean(editingTrip);
  const effectiveActor: MusafirActor = {
    ...actor,
    isAdmin: Boolean(actor.isAdmin || canEditCommission),
  };

  const initialCurrency: CurrencyCode = editingTrip?.currency ?? 'YER';
  const initialCommissionSpec = editingTrip
    ? resolveCommissionSpec(editingTrip)
    : resolveCommissionSpec(provider, initialCurrency);

  const isRealProv = isRealFirebaseProviderMode(provider.authLinkMode);
  const isProviderRestricted =
    isRealProv &&
    (!provider.isActive || resolveProviderLinkStatus(provider) === 'pending_link');

  const defaultDest: MusafirCityId = provider.branchCityId === 'aden' ? 'mukalla' : 'aden';

  const [originCityId, setOriginCityId] = useState<MusafirCityId>(
    editingTrip?.originCityId ?? provider.branchCityId,
  );
  const [destinationCityId, setDestinationCityId] = useState<MusafirCityId>(
    editingTrip?.destinationCityId ?? defaultDest,
  );
  const [departureDate, setDepartureDate] = useState(
    editingTrip?.departureDate ?? getDefaultDateIso,
  );
  const [departureTime, setDepartureTime] = useState(editingTrip?.departureTime ?? '06:30');
  const [estimatedDurationLabel, setEstimatedDurationLabel] = useState(
    editingTrip?.estimatedDurationLabel ?? '8 ساعات',
  );

  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>(() =>
    editingTrip?.vehicleCategory ?? getDefaultVehicleCategory(provider),
  );
  const [vehicleModelLabel, setVehicleModelLabel] = useState(() =>
    editingTrip?.vehicleModelLabel ??
    (provider.providerType === 'private_car'
      ? 'تويوتا لاندكروزر 4×4'
      : provider.providerType === 'personal_bus'
        ? 'باص كوستر مكيف'
        : 'باص سفريات VIP مكيف'),
  );
  const [plateNumber, setPlateNumber] = useState(editingTrip?.plateNumber ?? '');
  const [bookingModel, setBookingModel] = useState<BookingModel>(() =>
    editingTrip?.bookingModel ?? getDefaultBookingModel(provider),
  );

  const [totalSeats, setTotalSeats] = useState<number>(() =>
    editingTrip?.totalSeats ?? getDefaultSeats(provider),
  );
  const [currency, setCurrency] = useState<CurrencyCode>(initialCurrency);
  const [seatPrice, setSeatPrice] = useState<number>(
    editingTrip?.seatPrice ?? (provider.providerType === 'private_car' ? 35000 : 25000),
  );
  const [allowFullCharter, setAllowFullCharter] = useState<boolean>(
    editingTrip?.allowFullCharter ?? provider.allowFullCharter ?? provider.providerType !== 'agency',
  );
  const [fullCharterPrice, setFullCharterPrice] = useState<number>(
    editingTrip?.fullCharterPrice ??
      (provider.providerType === 'private_car' ? 130000 : 260000),
  );
  const [supportsParcels, setSupportsParcels] = useState<boolean>(
    editingTrip?.supportsParcels ?? provider.supportsParcels ?? true,
  );
  const [parcelBasePrice, setParcelBasePrice] = useState<number>(
    editingTrip?.parcelBasePrice ?? 2500,
  );
  const [parcelPerKgPrice, setParcelPerKgPrice] = useState<number>(
    editingTrip?.parcelPerKgPrice ?? 600,
  );
  const [maxParcelWeightKg, setMaxParcelWeightKg] = useState<number>(
    editingTrip?.maxParcelWeightKg ?? 30,
  );
  const [tripScope, setTripScope] = useState<MusafirTripScope>(
    editingTrip?.tripScope ?? 'domestic',
  );
  const [publicationStatus, setPublicationStatus] = useState<TripPublicationStatus>(() => {
    if (editingTrip?.publicationStatus) return editingTrip.publicationStatus;
    return isProviderRestricted ? 'draft' : 'published';
  });
  const [commissionMode, setCommissionMode] = useState<CommissionMode>(initialCommissionSpec.mode);
  const [commissionValue, setCommissionValue] = useState<number>(initialCommissionSpec.value);
  const [paymentDeadlineMinutes, setPaymentDeadlineMinutes] = useState<number>(
    editingTrip?.paymentDeadlineMinutes ?? provider.defaultPaymentDeadlineMinutes ?? 60,
  );
  const [notes, setNotes] = useState(editingTrip?.notes ?? '');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedFailedTrip, setSavedFailedTrip] = useState<MusafirTrip | null>(null);

  const missingLinkedOwner =
    isRealProv && !isLinkedProviderOwnerUid(provider.ownerUid);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savedFailedTrip) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (isEditMode && editingTrip) {
        const res = await updateMusafirTrip(
          {
            tripId: editingTrip.id,
            providerId: provider.id,
            providerOwnerUid: provider.ownerUid,
            originCityId,
            destinationCityId,
            departureDate,
            departureTime,
            estimatedDurationLabel,
            vehicleCategory,
            vehicleModelLabel,
            plateNumber,
            bookingModel,
            currency,
            seatPrice: Number(seatPrice) || 0,
            fullCharterPrice: allowFullCharter ? Number(fullCharterPrice) || undefined : undefined,
            allowFullCharter,
            supportsParcels,
            parcelBasePrice: supportsParcels ? Number(parcelBasePrice) || 0 : undefined,
            parcelPerKgPrice: supportsParcels ? Number(parcelPerKgPrice) || 0 : undefined,
            maxParcelWeightKg: supportsParcels ? Number(maxParcelWeightKg) || 25 : undefined,
            totalSeats: Number(totalSeats) || 1,
            tripScope,
            publicationStatus,
            ...(canEditCommission
              ? {
                  commissionMode,
                  commissionValue: Number(commissionValue) || 0,
                  commissionCurrency: currency,
                }
              : {}),
            paymentDeadlineMinutes: Math.max(5, Math.min(10080, Number(paymentDeadlineMinutes) || 60)),
            notes,
          },
          effectiveActor,
        );
        if (!res.ok || !res.trip) {
          setErrorMsg(res.message);
          return;
        }
        const synced = res.cloudSynced !== false;
        const cb = onUpdated ?? onCreated;
        await cb(res.trip, { cloudSynced: synced, cloudError: res.cloudError });
        if (!synced) {
          setSavedFailedTrip(res.trip);
          setErrorMsg(res.cloudError || res.message);
          return;
        }
        onClose();
        return;
      }

      const res = await createMusafirTrip(
        {
          providerId: provider.id,
          providerOwnerUid: provider.ownerUid,
          originCityId,
          destinationCityId,
          departureDate,
          departureTime,
          estimatedDurationLabel,
          vehicleCategory,
          vehicleModelLabel,
          plateNumber,
          bookingModel,
          currency,
          seatPrice: Number(seatPrice) || 0,
          fullCharterPrice: allowFullCharter ? Number(fullCharterPrice) || undefined : undefined,
          allowFullCharter,
          supportsParcels,
          parcelBasePrice: supportsParcels ? Number(parcelBasePrice) || 0 : undefined,
          parcelPerKgPrice: supportsParcels ? Number(parcelPerKgPrice) || 0 : undefined,
          maxParcelWeightKg: supportsParcels ? Number(maxParcelWeightKg) || 25 : undefined,
          totalSeats: Number(totalSeats) || 1,
          tripScope,
          publicationStatus,
          ...(canEditCommission
            ? {
                commissionMode,
                commissionValue: Number(commissionValue) || 0,
                commissionCurrency: currency,
              }
            : {}),
          paymentDeadlineMinutes: Math.max(5, Math.min(10080, Number(paymentDeadlineMinutes) || 60)),
          notes,
        },
        effectiveActor,
      );
      if (!res.ok || !res.trip) {
        setErrorMsg(res.message);
        return;
      }
      const synced = res.cloudSynced !== false;
      await onCreated(res.trip, { cloudSynced: synced, cloudError: res.cloudError });
      if (!synced) {
        setSavedFailedTrip(res.trip);
        setErrorMsg(res.cloudError || res.message);
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryCloudUpload = async () => {
    if (!savedFailedTrip) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const retryRes = await retryUploadMusafirTrip(savedFailedTrip.id, effectiveActor);
      const cb = isEditMode ? (onUpdated ?? onCreated) : onCreated;
      if (!retryRes.ok || !retryRes.cloudSynced || !retryRes.trip) {
        setErrorMsg(retryRes.cloudError || retryRes.message);
        await cb(retryRes.trip ?? savedFailedTrip, {
          cloudSynced: false,
          cloudError: retryRes.cloudError || retryRes.message,
        });
        return;
      }
      await cb(retryRes.trip, { cloudSynced: true });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEditMode ? 'تعديل بيانات الرحلة' : 'إضافة رحلة جديدة'}
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              {isEditMode ? 'تعديل بيانات الرحلة' : 'إضافة رحلة جديدة'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {provider.name} · {PROVIDER_TYPE_LABELS[provider.providerType]} ·{' '}
              <span className="font-mono-tabular" dir="ltr">
                {provider.ownerUid || 'pending_link'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEditMode ? 'إغلاق نافذة تعديل الرحلة' : 'إغلاق نافذة إضافة الرحلة'}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {missingLinkedOwner && !errorMsg && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
              <span>
                تنبيه: هذا المكتب بحالة بانتظار الربط (pending_link) دون معرّف مالك موثّق (providerOwnerUid). لن تُنشر الرحلة قبل إتمام ربط الحساب.
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-3 text-xs font-semibold text-rose-900 dark:text-rose-200 space-y-1.5"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700 dark:text-rose-400" />
                <span>{errorMsg}</span>
              </div>
              {savedFailedTrip && (
                <p className="text-[11px] font-normal text-rose-800 dark:text-rose-300 pr-6">
                  حُفظت الرحلة في الطابور بحالة «فشل الرفع» (failed) حتى لا تضيع بياناتها. يمكنك إعادة المحاولة أدناه أو من لوحة الإدارة.
                </p>
              )}
            </div>
          )}

          {/* Route & Schedule */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                مدينة الانطلاق
              </label>
              <select
                value={originCityId}
                onChange={(e) => setOriginCityId(e.target.value as MusafirCityId)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {MUSAFIR_CITIES.map((c) => (
                  <option key={c.cityId} value={c.cityId}>
                    {c.nameAr} — {c.governorateAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                مدينة الوصول
              </label>
              <select
                value={destinationCityId}
                onChange={(e) => setDestinationCityId(e.target.value as MusafirCityId)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {MUSAFIR_CITIES.map((c) => (
                  <option key={c.cityId} value={c.cityId}>
                    {c.nameAr} — {c.governorateAr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTripScope('domestic')}
              className={`min-h-[42px] rounded-xl border text-xs font-bold px-3 cursor-pointer ${
                tripScope === 'domestic'
                  ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              رحلة داخلية (البطاقة الشخصية اختيارية)
            </button>
            <button
              type="button"
              onClick={() => setTripScope('international')}
              className={`min-h-[42px] rounded-xl border text-xs font-bold px-3 cursor-pointer ${
                tripScope === 'international'
                  ? 'bg-amber-700 text-white border-amber-700 dark:bg-amber-600'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              رحلة دولية (صورة الجواز إلزامية)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                تاريخ الانطلاق
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={departureDate}
                  onChange={(e) => setDepartureDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                وقت الانطلاق
              </label>
              <input
                type="time"
                required
                value={departureTime}
                onChange={(e) => setDepartureTime(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                المدة المتوقعة
              </label>
              <input
                type="text"
                value={estimatedDurationLabel}
                onChange={(e) => setEstimatedDurationLabel(e.target.value)}
                placeholder="مثال: 7 ساعات"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Vehicle */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                فئة المركبة
              </label>
              <select
                value={vehicleCategory}
                onChange={(e) => setVehicleCategory(e.target.value as VehicleCategory)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {(Object.keys(VEHICLE_CATEGORY_LABELS) as VehicleCategory[]).map((vc) => (
                  <option key={vc} value={vc}>
                    {VEHICLE_CATEGORY_LABELS[vc]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                اسم / موديل المركبة
              </label>
              <input
                type="text"
                required
                value={vehicleModelLabel}
                onChange={(e) => setVehicleModelLabel(e.target.value)}
                placeholder="مثال: باص مرسيدس 2022"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                رقم اللوحة
              </label>
              <input
                type="text"
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                placeholder="مثال: عدن 2-4810"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Pricing & Capacity */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                نظام الحجز والتسعير
              </label>
              <select
                value={bookingModel}
                onChange={(e) => setBookingModel(e.target.value as BookingModel)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {(Object.keys(BOOKING_MODEL_LABELS) as BookingModel[]).map((bm) => (
                  <option key={bm} value={bm}>
                    {BOOKING_MODEL_LABELS[bm]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                عدد المقاعد
              </label>
              <input
                type="number"
                min={1}
                max={60}
                required
                value={totalSeats}
                onChange={(e) => setTotalSeats(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                العملة
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {(Object.keys(CURRENCY_LABELS) as CurrencyCode[]).map((c) => (
                  <option key={c} value={c}>
                    {c} ({CURRENCY_LABELS[c]})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                سعر المقعد الواحد ({CURRENCY_LABELS[currency]})
              </label>
              <input
                type="number"
                min={0}
                required
                value={seatPrice}
                onChange={(e) => setSeatPrice(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
            {allowFullCharter && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  سعر تأجير المركبة بالكامل ({CURRENCY_LABELS[currency]})
                </label>
                <input
                  type="number"
                  min={0}
                  value={fullCharterPrice}
                  onChange={(e) => setFullCharterPrice(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>

          {/* Publication Status & Administrative Commission Block */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                حالة الظهور للركاب
              </label>
              <select
                value={publicationStatus === 'archived' ? 'paused' : publicationStatus}
                onChange={(e) =>
                  setPublicationStatus(e.target.value as 'draft' | 'published' | 'paused')
                }
                className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
              >
                <option value="published" disabled={isProviderRestricted}>
                  منشورة للركاب{isProviderRestricted ? ' (يتطلب تفعيل الحساب)' : ''}
                </option>
                <option value="paused">موقوفة النشر</option>
                <option value="draft">مسودة</option>
              </select>
            </div>

            {canEditCommission ? (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    نمط العمولة (بصلاحية المسؤول)
                  </label>
                  <select
                    value={commissionMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as CommissionMode;
                      setCommissionMode(nextMode);
                      setCommissionValue((prev) =>
                        nextMode === 'percentage'
                          ? Math.min(50, prev > 50 ? 8 : prev)
                          : prev <= 50 && seatPrice > 0
                            ? Math.round((seatPrice * prev) / 100)
                            : prev,
                      );
                    }}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="percentage">{COMMISSION_MODE_LABELS.percentage}</option>
                    <option value="fixed_per_seat">
                      {COMMISSION_MODE_LABELS.fixed_per_seat} ({CURRENCY_LABELS[currency]})
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    {commissionMode === 'percentage'
                      ? 'نسبة العمولة (0% – 50%)'
                      : `مبلغ ثابت للمقعد (${CURRENCY_LABELS[currency]})`}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={commissionMode === 'percentage' ? 50 : seatPrice > 0 ? seatPrice : undefined}
                    step={commissionMode === 'percentage' ? '0.1' : currency === 'YER' ? '1' : '0.01'}
                    value={commissionValue}
                    onChange={(e) => setCommissionValue(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              </>
            ) : (
              <div className="sm:col-span-2 flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900/70 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                <Lock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                <div>
                  <span className="font-bold">العمولة المعتمدة (للقراءة فقط): </span>
                  <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                    {formatCommissionRuleLabel(initialCommissionSpec)}
                  </span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    تعديل نمط أو قيمة العمولة محصور بصلاحية المسؤول فقط.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Options */}
          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 min-h-[40px] cursor-pointer">
              <input
                type="checkbox"
                checked={allowFullCharter}
                onChange={(e) => setAllowFullCharter(e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              <span>إتاحة استئجار المركبة بالكامل</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 min-h-[40px] cursor-pointer">
              <input
                type="checkbox"
                checked={supportsParcels}
                onChange={(e) => setSupportsParcels(e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              <span>قبول شحن الطرود والرسائل (بعداد مستقل)</span>
            </label>
          </div>

          {supportsParcels && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  رسم فتح الطرد ({CURRENCY_LABELS[currency]})
                </label>
                <input
                  type="number"
                  min={0}
                  value={parcelBasePrice}
                  onChange={(e) => setParcelBasePrice(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  لكل كجم إضافي ({CURRENCY_LABELS[currency]})
                </label>
                <input
                  type="number"
                  min={0}
                  value={parcelPerKgPrice}
                  onChange={(e) => setParcelPerKgPrice(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  الوزن الأقصى (كجم)
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={maxParcelWeightKg}
                  onChange={(e) => setMaxParcelWeightKg(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              مهلة التحويل المالي بعد القبول المبدئي (بالدقائق)
            </label>
            <input
              type="number"
              min={5}
              max={10080}
              value={paymentDeadlineMinutes}
              onChange={(e) => setPaymentDeadlineMinutes(Number(e.target.value))}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              ملاحظات الرحلة (اختياري)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="نقطة التجمع، وقت إغلاق التسجيل، أو شروط الأمتعة..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              {savedFailedTrip ? 'إغلاق' : 'إلغاء'}
            </button>
            {savedFailedTrip ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  void handleRetryCloudUpload();
                }}
                className="min-h-[44px] px-5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4" />
                )}
                <span>{submitting ? 'جارٍ إعادة الرفع...' : 'إعادة محاولة الرفع للسحابة'}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {isEditMode ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>
                  {submitting
                    ? isEditMode
                      ? 'جارٍ حفظ التعديلات...'
                      : 'جارٍ الحفظ والرفع...'
                    : isEditMode
                      ? 'حفظ تعديلات الرحلة'
                      : publicationStatus === 'published'
                        ? 'إضافة ونشر الرحلة'
                        : 'حفظ الرحلة'}
                </span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
