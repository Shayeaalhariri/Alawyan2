import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Car,
  Check,
  Lock,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  Plus,
  UserX,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  classifyBookingProviderMatch,
  doesTripBelongToProvider,
} from '../storage/musafirAuth';
import {
  acceptMusafirBooking,
  markMusafirBookingDeparted,
  markMusafirBookingNoShow,
  rejectMusafirBooking,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  BOOKING_STATUS_LABELS,
  type MusafirBooking,
  type MusafirInquiryMessage,
  type MusafirInquiryThread,
  type MusafirLedgerEntry,
  type MusafirProvider,
  type MusafirTrip,
} from '../types/musafir';
import { formatCurrencyAmount } from '../utils/musafirFinance';
import { countUnreadInquiriesForProvider } from '../utils/musafirInquiry';
import { resolveMusafirPermissions } from '../utils/musafirPermissions';
import { MusafirCreateTripModal } from './MusafirCreateTripModal';
import { MusafirDocumentStatusAndPreview } from './MusafirDocumentStatusAndPreview';
import { MusafirLedgerView } from './MusafirLedgerView';
import { MusafirProviderInquiriesView } from './MusafirProviderInquiriesView';
import {
  MusafirOrdersDiagnosticsNotice,
  type MusafirBookingsSyncDiag,
} from './MusafirOrdersDiagnosticsNotice';
import { MusafirProviderBanksPanel } from './MusafirProviderBanksPanel';
import { MusafirProviderOrderTransferBox } from './MusafirProviderOrderTransferBox';
import { MusafirProviderTripCard } from './MusafirProviderTripCard';

interface PrivateCarOrdersPageProps {
  provider: MusafirProvider;
  trips: MusafirTrip[];
  bookings: MusafirBooking[];
  ledgerEntries?: MusafirLedgerEntry[];
  inquiryThreads?: MusafirInquiryThread[];
  inquiryMessages?: MusafirInquiryMessage[];
  actor: MusafirActor;
  canEditCommission?: boolean;
  bookingsSyncDiag?: MusafirBookingsSyncDiag | null;
  initialSectionTab?: 'orders' | 'inquiries' | 'ledger';
  initialInquiryThreadId?: string;
  initialInquiryNonce?: number;
  onRefresh: () => Promise<void> | void;
  onOpenManifest: (trip: MusafirTrip) => void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

export function PrivateCarOrdersPage({
  provider,
  trips,
  bookings,
  ledgerEntries = [],
  inquiryThreads = [],
  inquiryMessages = [],
  actor,
  canEditCommission = false,
  bookingsSyncDiag = null,
  initialSectionTab,
  initialInquiryThreadId,
  initialInquiryNonce,
  onRefresh,
  onOpenManifest,
  onNotify,
}: PrivateCarOrdersPageProps) {
  const providerTrips = useMemo(
    () => trips.filter((t) => doesTripBelongToProvider(t, provider)),
    [trips, provider],
  );
  const tripById = useMemo(
    () => new Map(providerTrips.map((t) => [t.id, t])),
    [providerTrips],
  );
  const providerTripIds = useMemo(() => new Set(providerTrips.map((t) => t.id)), [providerTrips]);

  const unreadInquiriesCount = useMemo(
    () => countUnreadInquiriesForProvider(inquiryThreads, provider, providerTripIds),
    [inquiryThreads, provider, providerTripIds],
  );

  const [showExcludedTemporarily, setShowExcludedTemporarily] = useState(false);

  const bookingClassification = useMemo(() => {
    const matched: MusafirBooking[] = [];
    const ownerMismatched: MusafirBooking[] = [];
    for (const b of bookings) {
      const reason = classifyBookingProviderMatch(b, provider, providerTripIds);
      if (reason === 'match') matched.push(b);
      else if (reason === 'owner_uid_mismatch') ownerMismatched.push(b);
    }
    return { matched, ownerMismatched };
  }, [bookings, provider, providerTripIds]);

  const seatCounts = useMemo(() => {
    const total = providerTrips.reduce((s, t) => s + t.totalSeats, 0);
    const remaining = providerTrips.reduce(
      (s, t) => s + t.seats.filter((seat) => seat.status === 'available').length,
      0,
    );
    return { total, occupied: Math.max(0, total - remaining) };
  }, [providerTrips]);

  const isolatedBookings = showExcludedTemporarily
    ? [...bookingClassification.matched, ...bookingClassification.ownerMismatched].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )
    : bookingClassification.matched;

  const pagePermissions = useMemo(
    () =>
      resolveMusafirPermissions({
        actor: { ...actor, isAdmin: Boolean(actor.isAdmin || canEditCommission) },
        adminIsAdmin: Boolean(actor.isAdmin || canEditCommission),
        provider,
        activeProviderOwnerUid: actor.uid,
      }),
    [actor, canEditCommission, provider],
  );

  const [sectionTab, setSectionTab] = useState<'orders' | 'inquiries' | 'ledger'>(
    initialSectionTab ?? 'orders',
  );

  useEffect(() => {
    if (initialSectionTab) {
      setSectionTab(initialSectionTab);
    }
  }, [initialSectionTab, initialInquiryNonce]);
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<MusafirTrip | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [noShowId, setNoShowId] = useState<string | null>(null);
  const [noShowRefund, setNoShowRefund] = useState('0');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [actionFeedbackById, setActionFeedbackById] = useState<
    Record<string, { tone: 'success' | 'warning' | 'error'; text: string }>
  >({});

  const handleAccept = async (bookingId: string, isFullRide: boolean) => {
    setBusyId(bookingId);
    setActionFeedbackById((prev) => {
      const next = { ...prev };
      delete next[bookingId];
      return next;
    });
    try {
      const res = await acceptMusafirBooking(bookingId, actor, { lockFullCharter: isFullRide });
      const tone: 'success' | 'warning' | 'error' = !res.ok
        ? 'error'
        : res.alreadyConfirmed || res.cloudSynced === false || Boolean(res.missingDocWarning)
          ? 'warning'
          : 'success';
      setActionFeedbackById((prev) => ({
        ...prev,
        [bookingId]: { tone, text: res.message },
      }));
      onNotify(res.message, tone === 'success' ? 'info' : tone);
      await onRefresh();
    } catch (err) {
      const errMsg = `UNKNOWN_ERROR: تعذّر تنفيذ قبول الطلب (${err instanceof Error ? err.message : String(err)}).`;
      setActionFeedbackById((prev) => ({
        ...prev,
        [bookingId]: { tone: 'error', text: errMsg },
      }));
      onNotify(errMsg, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async (bookingId: string) => {
    setBusyId(bookingId);
    try {
      const res = await rejectMusafirBooking(bookingId, rejectReason, actor);
      onNotify(res.message);
      if (res.ok) {
        setRejectingId(null);
        setRejectReason('');
        await onRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDepart = async (bookingId: string) => {
    setBusyId(bookingId);
    try {
      const res = await markMusafirBookingDeparted(bookingId, actor);
      onNotify(res.message);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmNoShow = async (bookingId: string) => {
    setBusyId(bookingId);
    try {
      const refundAmount = Math.max(0, Number(noShowRefund) || 0);
      const res = await markMusafirBookingNoShow(bookingId, actor, { refundAmount });
      onNotify(res.message, res.ok ? 'info' : 'error');
      if (res.ok) {
        setNoShowId(null);
        setNoShowRefund('0');
        await onRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Car className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              لوحة طلبات المركبة الخاصة — {provider.name}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
              <span>مشاركة مقاعد / مشوار خاص</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{providerTrips.length} رحلات نشطة</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{isolatedBookings.length} طلبات</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCreateTripOpen(true)}
          className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة رحلة جديدة</span>
        </button>
      </div>

      {pagePermissions.isProviderRestricted && pagePermissions.restrictionReason && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-2.5 text-xs font-semibold text-amber-950 dark:text-amber-200 flex items-start gap-2"
        >
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
          <span>{pagePermissions.restrictionReason}</span>
        </div>
      )}

      {/* Section Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="أقسام لوحة المركبة الخاصة">
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'orders'}
          onClick={() => setSectionTab('orders')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
            sectionTab === 'orders'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
        >
          الطلبات والرحلات
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'inquiries'}
          onClick={() => setSectionTab('inquiries')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
            sectionTab === 'inquiries'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>الاستفسارات</span>
          {unreadInquiriesCount > 0 && (
            <span className="min-w-[20px] h-5 px-1.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-mono-tabular font-extrabold flex items-center justify-center">
              {unreadInquiriesCount}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'ledger'}
          onClick={() => setSectionTab('ledger')}
          className={`min-h-[40px] px-4 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
            sectionTab === 'ledger'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>دفتر الحسابات</span>
        </button>
      </div>

      {sectionTab === 'ledger' ? (
        <MusafirLedgerView
          provider={provider}
          trips={trips}
          bookings={bookings}
          ledgerEntries={ledgerEntries}
          actor={actor}
          isAdmin={canEditCommission}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : sectionTab === 'inquiries' ? (
        <MusafirProviderInquiriesView
          provider={provider}
          trips={trips}
          threads={inquiryThreads}
          messages={inquiryMessages}
          actor={actor}
          initialThreadId={initialInquiryThreadId}
          initialThreadNonce={initialInquiryNonce}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : (
        <>

      {/* Active Trips Lifecycle & Commission Strip */}
      {providerTrips.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {providerTrips.map((trip) => (
            <MusafirProviderTripCard
              key={trip.id}
              trip={trip}
              provider={provider}
              bookings={bookings}
              actor={actor}
              canEditCommission={canEditCommission}
              activeProviderOwnerUid={actor.uid}
              onEdit={(tr) => setEditingTrip(tr)}
              onOpenManifest={onOpenManifest}
              onRefresh={onRefresh}
              onNotify={onNotify}
            />
          ))}
        </div>
      )}

      {/* Orders */}
      <div className="space-y-3">
        <MusafirProviderBanksPanel
          provider={provider}
          actor={actor}
          onSaved={onRefresh}
          onNotify={onNotify}
        />

        <MusafirOrdersDiagnosticsNotice
          visibleCount={bookingClassification.matched.length}
          occupiedSeatsOnTrips={seatCounts.occupied}
          totalSeatsOnTrips={seatCounts.total}
          excludedByTripFilter={0}
          excludedByOwnerMismatch={bookingClassification.ownerMismatched.length}
          bookingsSyncDiag={bookingsSyncDiag}
          showingExcludedTemporarily={showExcludedTemporarily}
          onToggleShowExcluded={() => setShowExcludedTemporarily((v) => !v)}
          onRefresh={onRefresh}
        />

        {isolatedBookings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            لا توجد طلبات مشاركة مقاعد أو مشاوير خاصة لهذه المركبة حالياً.
          </div>
        ) : (
          isolatedBookings.map((bk) => {
            const trip = tripById.get(bk.tripId);
            const isNegotiable = Boolean(
              trip &&
                (trip.bookingModel === 'seat_negotiable' ||
                  trip.bookingModel === 'full_vehicle_negotiable'),
            );
            const isActionable =
              bk.status !== 'cancelled' &&
              bk.status !== 'rejected' &&
              bk.status !== 'cancelled_payment_timeout' &&
              bk.status !== 'departed' &&
              bk.status !== 'no_show';
            const isFullRide = bk.kind === 'full_vehicle';

            return (
              <div
                key={bk.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                        {bk.referenceCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {isFullRide
                          ? 'مشوار خاص (كامل المركبة)'
                          : bk.kind === 'parcel'
                            ? 'طرد مرفق'
                            : `مشاركة مقعد (${bk.seatNumbers.join(', ')})`}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        {BOOKING_STATUS_LABELS[bk.status]}
                      </span>
                    </div>

                    {bk.passenger && (
                      <div className="text-xs text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-bold">{bk.passenger.fullName}</span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular" dir="ltr">
                          <Phone className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          {bk.passenger.phone}
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                          <MapPin className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          الركوب: {getCityNameAr(bk.passenger.boardingCityId)} ← النزول:{' '}
                          {getCityNameAr(bk.passenger.dropoffCityId)}
                        </span>
                      </div>
                    )}

                    <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {isNegotiable ? 'سعر مقترح / قابل للتفاوض:' : 'سعر ثابت متفق عليه:'}
                      </span>
                      <span className="font-mono-tabular font-extrabold text-slate-900 dark:text-white">
                        {formatCurrencyAmount(
                          bk.offeredNegotiationAmount ?? bk.financials.subtotalAmount,
                          bk.financials.currency,
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {bk.departureDate} ({bk.departureTime})
                      </span>
                    </div>

                    {bk.departedAt && (
                      <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        تم تأكيد الانطلاق الساعة {new Date(bk.departedAt).toLocaleTimeString('ar-YE')}
                      </p>
                    )}

                    {bk.rejectionReason && (
                      <p className="text-xs text-rose-700 dark:text-rose-400 font-medium">
                        سبب الرفض: {bk.rejectionReason}
                      </p>
                    )}

                    <MusafirDocumentStatusAndPreview
                      booking={bk}
                      trip={trip}
                      actor={actor}
                      onNotify={onNotify}
                      onAuditUpdated={onRefresh}
                    />

                    <MusafirProviderOrderTransferBox
                      booking={bk}
                      actor={actor}
                      onUpdated={onRefresh}
                      onNotify={onNotify}
                      onExpired={onRefresh}
                    />
                  </div>

                  {isActionable && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {bk.status === 'confirmed' ? (
                        <button
                          type="button"
                          disabled
                          title="هذا الطلب مؤكد بالفعل"
                          className="min-h-[40px] px-3.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-not-allowed"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>مؤكد</span>
                        </button>
                      ) : bk.status === 'awaiting_payment' ? (
                        <span className="min-h-[40px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-center">
                          بانتظار التحويل
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === bk.id || !pagePermissions.canAcceptOrders}
                          title={!pagePermissions.canAcceptOrders ? pagePermissions.restrictionReason : undefined}
                          onClick={() => {
                            void handleAccept(bk.id, isFullRide);
                          }}
                          className="min-h-[40px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{busyId === bk.id ? 'جارٍ القبول...' : 'قبول الطلب'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setNoShowId(null);
                          setRejectingId(rejectingId === bk.id ? null : bk.id);
                          setRejectReason('');
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                      >
                        رفض
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRejectingId(null);
                          setNoShowId(noShowId === bk.id ? null : bk.id);
                          setNoShowRefund('0');
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>عدم حضور</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyId === bk.id}
                        onClick={() => {
                          void handleDepart(bk.id);
                        }}
                        className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>تأكيد الانطلاق</span>
                      </button>
                    </div>
                  )}
                </div>

                {actionFeedbackById[bk.id] && (
                  <p
                    role={actionFeedbackById[bk.id].tone === 'error' ? 'alert' : 'status'}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                      actionFeedbackById[bk.id].tone === 'error'
                        ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                        : actionFeedbackById[bk.id].tone === 'warning'
                          ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                          : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                    }`}
                  >
                    {actionFeedbackById[bk.id].text}
                  </p>
                )}

                {noShowId === bk.id && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                      مبلغ الاسترجاع ({bk.financials.currency}):
                    </label>
                    <input
                      type="number"
                      min="0"
                      max={bk.financials.subtotalAmount}
                      step="any"
                      value={noShowRefund}
                      onChange={(e) => setNoShowRefund(e.target.value)}
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={busyId === bk.id}
                      onClick={() => {
                        void handleConfirmNoShow(bk.id);
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                    >
                      تأكيد عدم الحضور
                    </button>
                  </div>
                )}

                {rejectingId === bk.id && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="سبب الرفض (مثال: السعر غير مناسب / السيارة محجوزة)"
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={busyId === bk.id}
                      onClick={() => {
                        void handleConfirmReject(bk.id);
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-rose-700 text-white text-xs font-bold cursor-pointer"
                    >
                      تأكيد الرفض
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
        </>
      )}

      {(createTripOpen || editingTrip) && (
        <MusafirCreateTripModal
          provider={provider}
          actor={actor}
          editingTrip={editingTrip ?? undefined}
          canEditCommission={canEditCommission}
          onClose={() => {
            setCreateTripOpen(false);
            setEditingTrip(null);
          }}
          onCreated={async (trip, meta) => {
            if (meta?.cloudSynced === false) {
              onNotify(
                `حُفظت رحلة المركبة محلياً لكن فشل رفعها إلى السحابة: ${meta.cloudError ?? 'خطأ غير متوقع'}`,
                'error',
              );
            } else {
              onNotify(
                `تمت إضافة رحلة المركبة الخاصة ${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)} وحفظها بنجاح.`,
                'info',
              );
            }
            await onRefresh();
          }}
          onUpdated={async (trip, meta) => {
            if (meta?.cloudSynced === false) {
              onNotify(
                `حُفظت تعديلات رحلة المركبة محلياً لكن تعذّرت مزامنتها: ${meta.cloudError ?? 'خطأ غير متوقع'}`,
                'error',
              );
            } else {
              onNotify(
                `تم تحديث رحلة المركبة الخاصة ${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)} بنجاح.`,
                'info',
              );
            }
            await onRefresh();
          }}
        />
      )}
    </div>
  );
}
