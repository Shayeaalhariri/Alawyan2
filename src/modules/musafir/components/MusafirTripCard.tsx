import {
  AlertTriangle,
  ArrowLeft,
  Bus,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock,
  MessageSquare,
  Package,
  ShieldAlert,
  Star,
  Trash2,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  BOOKING_MODEL_LABELS,
  CURRENCY_LABELS,
  PROVIDER_TYPE_LABELS,
  VEHICLE_CATEGORY_LABELS,
  VERIFICATION_STATUS_LABELS,
  type MusafirTrip,
  type VerificationStatus,
} from '../types/musafir';

interface MusafirTripCardProps {
  trip: MusafirTrip;
  onBook: (trip: MusafirTrip) => void;
  onOpenManifest: (trip: MusafirTrip) => void;
  onInquire?: (trip: MusafirTrip) => void;
  onDeleteTrip?: (trip: MusafirTrip) => void;
}

function formatMoney(amount: number, currency: MusafirTrip['currency']): string {
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: currency === 'YER' ? 0 : 2,
  }).format(amount);
  return `${formatted} ${CURRENCY_LABELS[currency]}`;
}

function renderVerificationMeta(status: VerificationStatus) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        {VERIFICATION_STATUS_LABELS[status]}
      </span>
    );
  }
  if (status === 'under_review' || status === 'pending_docs') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        {VERIFICATION_STATUS_LABELS[status]}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400">
      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
      {VERIFICATION_STATUS_LABELS[status]}
    </span>
  );
}

export function MusafirTripCard({
  trip,
  onBook,
  onOpenManifest,
  onInquire,
  onDeleteTrip,
}: MusafirTripCardProps) {
  const availableSeats = trip.seats.filter((s) => s.status === 'available').length;
  const isFullCharterLocked = Boolean(trip.fullCharterBookingId);
  const canStillBookSomething = availableSeats > 0 || trip.supportsParcels;
  const isBus =
    trip.vehicleCategory === 'coach_bus' ||
    trip.vehicleCategory === 'minibus_coaster' ||
    trip.vehicleCategory === 'van_hiace';

  const hasWarningVerification =
    trip.provider.verificationStatus === 'expired_docs' ||
    trip.provider.verificationStatus === 'suspended';

  return (
    <article
      dir="rtl"
      className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 transition-colors hover:border-teal-300 dark:hover:border-teal-800"
    >
      <div className="space-y-3.5">
        {/* Top Row: Provider + Verification */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-9 w-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                {isBus ? <Bus className="w-4 h-4" /> : <Car className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {trip.provider.name}
                </h3>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                  <span>{PROVIDER_TYPE_LABELS[trip.provider.providerType]}</span>
                  <span aria-hidden="true">·</span>
                  {renderVerificationMeta(trip.provider.verificationStatus)}
                </div>
              </div>
            </div>
          </div>

          <div className="text-left shrink-0">
            <div className="font-mono-tabular text-base sm:text-lg font-extrabold text-teal-800 dark:text-teal-300">
              {formatMoney(trip.seatPrice, trip.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              للمقعد
            </div>
          </div>
        </div>

        {/* Route & Times */}
        <div className="border-t border-b border-slate-100 dark:border-slate-800 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-sm">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0">
              <span className="truncate">{getCityNameAr(trip.originCityId)}</span>
              <ArrowLeft className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="truncate">{getCityNameAr(trip.destinationCityId)}</span>
            </div>
            <span className="font-mono-tabular text-xs text-slate-600 dark:text-slate-300 shrink-0">
              {trip.departureDate}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
              {trip.departureTime} ← {trip.estimatedArrivalTime}
            </span>
            <span aria-hidden="true">·</span>
            <span>{trip.estimatedDurationLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{VEHICLE_CATEGORY_LABELS[trip.vehicleCategory]}</span>
          </div>

          {trip.stops.length > 0 && (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-300">محطات التوقف: </span>
              {trip.stops.map((st) => `${st.label} (${st.estimatedTime})`).join(' · ')}
            </p>
          )}
        </div>

        {/* Inline Unboxed Metadata (Zero-Pill Discipline) */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-white font-mono-tabular">
            {isFullCharterLocked
              ? 'المركبة محجوزة بالكامل'
              : `متاح ${availableSeats} / ${trip.totalSeats} مقعد`}
          </span>
          <span aria-hidden="true">·</span>
          <span>{BOOKING_MODEL_LABELS[trip.bookingModel]}</span>
          {trip.allowFullCharter && !isFullCharterLocked && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-teal-800 dark:text-teal-300 font-medium">
                متاح تأجير كامل ({formatMoney(trip.fullCharterPrice ?? trip.seatPrice * trip.totalSeats, trip.currency)})
              </span>
            </>
          )}
          {trip.supportsParcels && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200">
                <Package className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                طرود ({trip.parcelCount})
              </span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 font-mono-tabular">
            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
            {trip.provider.rating.toFixed(1)}
          </span>
        </div>

        {hasWarningVerification && (
          <p className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>تنبيه: حالة توثيق المزوّد تتطلب مراجعة قبل الاعتماد النهائي.</span>
          </p>
        )}
      </div>

      {/* Actions */}
      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onBook(trip)}
          disabled={!canStillBookSomething}
          className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:bg-teal-600 dark:hover:bg-teal-500 dark:disabled:bg-slate-800 text-white disabled:text-slate-500 text-sm font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          {isFullCharterLocked && !trip.supportsParcels
            ? 'مكتمل (مركبة كاملة)'
            : availableSeats === 0 && trip.supportsParcels
              ? 'إرسال طرد فقط'
              : 'احجز الآن'}
        </button>

        {onInquire && (
          <button
            type="button"
            onClick={() => onInquire(trip)}
            className="min-h-[44px] px-3.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/35 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
            title="دردشة استفسار قبل الحجز"
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>استفسار</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenManifest(trip)}
          className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          title="عرض كشف الركاب والطرود المحفوظ أوفلاين"
        >
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span>الكشف</span>
        </button>

        {onDeleteTrip && (
          <button
            type="button"
            onClick={() => onDeleteTrip(trip)}
            aria-label="حذف هذه الرحلة"
            title="حذف هذه الرحلة (للأدمن)"
            className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/35 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </article>
  );
}
