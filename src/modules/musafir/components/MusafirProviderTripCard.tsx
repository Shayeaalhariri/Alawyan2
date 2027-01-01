import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CloudUpload,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  Printer,
  Trash2,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  deleteOrArchiveMusafirTrip,
  retryUploadMusafirTrip,
  toggleMusafirTripPublication,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  TRIP_PUBLICATION_STATUS_LABELS,
  type MusafirBooking,
  type MusafirProvider,
  type MusafirTrip,
  type TripPublicationStatus,
} from '../types/musafir';
import { resolveMusafirPermissions } from '../utils/musafirPermissions';
import { MusafirTripCommissionBar } from './MusafirTripCommissionBar';

interface MusafirProviderTripCardProps {
  trip: MusafirTrip;
  provider: MusafirProvider;
  bookings: MusafirBooking[];
  actor: MusafirActor;
  canEditCommission?: boolean;
  activeProviderOwnerUid?: string | null;
  activeAuthMode?: 'firebase_auth' | 'local_sandbox' | null;
  isSelected?: boolean;
  onSelectToggle?: () => void;
  onEdit: (trip: MusafirTrip) => void;
  onOpenManifest: (trip: MusafirTrip) => void;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

export function MusafirProviderTripCard({
  trip,
  provider,
  bookings,
  actor,
  canEditCommission = false,
  activeProviderOwnerUid,
  activeAuthMode,
  isSelected = false,
  onSelectToggle,
  onEdit,
  onOpenManifest,
  onRefresh,
  onNotify,
}: MusafirProviderTripCardProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const freeCount = trip.seats.filter((s) => s.status === 'available').length;
  const pubStatus: TripPublicationStatus = trip.publicationStatus ?? 'published';
  const isPublished = pubStatus === 'published';
  const isArchived = pubStatus === 'archived';

  const tripBookings = bookings.filter((b) => b.tripId === trip.id);
  const activeBookingsCount = tripBookings.filter(
    (b) => b.status !== 'cancelled' && b.status !== 'rejected',
  ).length;
  const hasOccupiedSeat = trip.seats.some((s) => s.status !== 'available');
  const hasActiveReservations =
    activeBookingsCount > 0 || hasOccupiedSeat || Boolean(trip.fullCharterBookingId);

  const permissions = resolveMusafirPermissions({
    actor: {
      ...actor,
      isAdmin: Boolean(actor.isAdmin || canEditCommission),
    },
    adminIsAdmin: Boolean(actor.isAdmin || canEditCommission),
    provider,
    trip,
    activeProviderOwnerUid: activeProviderOwnerUid ?? actor.uid,
    activeAuthMode,
    hasActiveReservations,
  });

  const handleTogglePublication = async () => {
    if (!permissions.canTogglePublish) {
      onNotify(
        permissions.restrictionReason ||
          permissions.denialReason ||
          'غير مصرّح بتغيير حالة نشر هذه الرحلة.',
        'error',
      );
      return;
    }
    const nextStatus = isPublished ? 'paused' : 'published';
    setBusyAction('pub');
    try {
      const res = await toggleMusafirTripPublication(trip.id, nextStatus, actor);
      onNotify(res.message, res.ok && res.cloudSynced !== false ? 'info' : 'error');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleArchive = async () => {
    if (!permissions.canArchiveOrDelete) {
      onNotify(permissions.denialReason || 'غير مصرّح بأرشفة هذه الرحلة.', 'error');
      return;
    }
    setBusyAction('archive');
    try {
      const res = await deleteOrArchiveMusafirTrip(trip.id, 'archive', actor);
      onNotify(res.message, res.ok && res.cloudSynced !== false ? 'info' : 'error');
      setConfirmDeleteOpen(false);
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDirectDelete = async () => {
    if (!permissions.canDirectDelete) {
      onNotify(
        hasActiveReservations
          ? 'يُمنع الحذف المباشر لوجود حجوزات نشطة — استخدم الأرشفة.'
          : permissions.denialReason || 'غير مصرّح بحذف هذه الرحلة.',
        'error',
      );
      return;
    }
    setBusyAction('delete');
    try {
      const res = await deleteOrArchiveMusafirTrip(trip.id, 'delete', actor);
      onNotify(res.message, res.ok ? (res.cloudSynced === false ? 'warning' : 'info') : 'error');
      setConfirmDeleteOpen(false);
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryCloud = async () => {
    setBusyAction('retry');
    try {
      const res = await retryUploadMusafirTrip(trip.id, actor);
      onNotify(res.message, res.ok && res.cloudSynced ? 'info' : 'error');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3 transition-colors space-y-2.5 ${
        isArchived
          ? 'border-slate-300 dark:border-slate-700 bg-slate-100/75 dark:bg-slate-900/60 opacity-90'
          : isSelected
            ? 'border-teal-600 dark:border-teal-500 bg-teal-50/40 dark:bg-teal-950/25'
            : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40'
      }`}
    >
      {/* Top Route + Status */}
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSelectToggle}
          disabled={!onSelectToggle}
          className={`text-right space-y-0.5 min-w-0 flex-1 ${
            onSelectToggle ? 'cursor-pointer' : 'cursor-default'
          }`}
        >
          <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
            {getCityNameAr(trip.originCityId)} ← {getCityNameAr(trip.destinationCityId)}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono-tabular">
            {trip.departureDate} ({trip.departureTime}) · {trip.plateNumber}
          </div>
          <div className="text-[11px] text-slate-700 dark:text-slate-300 font-mono-tabular">
            متاح: {freeCount}/{trip.totalSeats} مقعد · طرود: {trip.parcelCount ?? 0}
          </div>
        </button>

        <span
          className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold border ${
            pubStatus === 'published'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : pubStatus === 'archived'
                ? 'bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          }`}
        >
          {TRIP_PUBLICATION_STATUS_LABELS[pubStatus]}
        </span>
      </div>

      {/* Restriction Alert Banner (pending_link / inactive) */}
      {permissions.isProviderRestricted && permissions.restrictionReason && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-2.5 py-1.5 text-[10px] font-semibold text-amber-950 dark:text-amber-200 flex items-start gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
          <span>{permissions.restrictionReason}</span>
        </div>
      )}

      {/* Per-Trip Estimated + Actual + Net Commission Bar */}
      <MusafirTripCommissionBar trip={trip} bookings={tripBookings} />

      {!permissions.canEditCommission && (
        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
          <Lock className="w-3 h-3 shrink-0" />
          <span>حقول العمولة والتسويات للقراءة فقط للمزوّد — التعديل محصور بالمسؤول.</span>
        </div>
      )}

      {/* Failed Cloud Sync Warning */}
      {trip.cloudSyncStatus === 'failed' && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-[11px] text-rose-900 dark:text-rose-200 space-y-1.5">
          <div className="flex items-start gap-1.5 font-bold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-700 dark:text-rose-400" />
            <span>فشل المزامنة السحابية: {trip.cloudSyncError || 'محفوظة محلياً فقط'}</span>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => {
              void handleRetryCloud();
            }}
            className="min-h-[32px] px-2.5 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
          >
            <CloudUpload className="w-3 h-3" />
            <span>{busyAction === 'retry' ? 'جارٍ الرفع...' : 'إعادة الرفع للسحابة'}</span>
          </button>
        </div>
      )}

      {/* Lifecycle Action Buttons — always visible across mobile & desktop viewports */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={busyAction !== null || !permissions.canEditTrip}
          title={!permissions.canEditTrip ? permissions.denialReason : undefined}
          onClick={() => onEdit(trip)}
          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500 inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
        >
          <Edit3 className="w-3.5 h-3.5 shrink-0" />
          <span>تعديل</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null || !permissions.canTogglePublish}
          title={
            !permissions.canTogglePublish
              ? permissions.restrictionReason || permissions.denialReason
              : undefined
          }
          onClick={() => {
            void handleTogglePublication();
          }}
          className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${
            isPublished
              ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60'
              : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
          }`}
        >
          {isPublished ? <EyeOff className="w-3.5 h-3.5 shrink-0" /> : <Eye className="w-3.5 h-3.5 shrink-0" />}
          <span>{busyAction === 'pub' ? 'جارٍ التحديث...' : isPublished ? 'إيقاف نشر' : 'نشر للركاب'}</span>
        </button>

        {hasActiveReservations ? (
          <>
            <button
              type="button"
              disabled
              title="يُمنع الحذف المباشر لوجود حجوزات نشطة — استخدم الأرشفة"
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 text-[11px] font-bold text-slate-400 dark:text-slate-500 inline-flex items-center gap-1 cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>حذف (مغلق)</span>
            </button>
            {!isArchived && (
              <button
                type="button"
                disabled={busyAction !== null || !permissions.canArchiveOrDelete}
                onClick={() => {
                  void handleArchive();
                }}
                className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>{busyAction === 'archive' ? 'جارٍ الأرشفة...' : 'أرشفة / إلغاء'}</span>
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busyAction !== null || !permissions.canDirectDelete}
              onClick={() => setConfirmDeleteOpen((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>حذف</span>
            </button>
            {!isArchived && (
              <button
                type="button"
                disabled={busyAction !== null || !permissions.canArchiveOrDelete}
                onClick={() => {
                  void handleArchive();
                }}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>أرشفة</span>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          onClick={() => onOpenManifest(trip)}
          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500 inline-flex items-center gap-1 cursor-pointer mr-auto"
        >
          <Printer className="w-3.5 h-3.5 shrink-0" />
          <span>الكشف</span>
        </button>
      </div>

      {hasActiveReservations && (
        <p className="text-[10px] text-amber-800 dark:text-amber-300">
          توجد {Math.max(activeBookingsCount, 1)} حجوزات نشطة — يُمنع الحذف المباشر حفاظاً على السجل المحاسبي، ويمكنك الأرشفة لإخفائها عن الركاب.
        </p>
      )}

      {confirmDeleteOpen && !hasActiveReservations && permissions.canDirectDelete && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 p-2.5 text-[11px] text-rose-900 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold">تأكيد الحذف النهائي للرحلة (بلا حجوزات نشطة)؟</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setConfirmDeleteOpen(false)}
              className="min-h-[30px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
            >
              تراجع
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                void handleDirectDelete();
              }}
              className="min-h-[30px] px-2.5 rounded-md bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'delete' ? 'جارٍ الحذف...' : 'نعم، احذف نهائياً'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
