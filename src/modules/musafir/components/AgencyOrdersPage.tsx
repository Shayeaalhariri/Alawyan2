import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Building2,
  Check,
  Lock,
  MessageSquare,
  Package,
  Plus,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  classifyBookingProviderMatch,
  doesTripBelongToProvider,
} from '../storage/musafirAuth';
import {
  acceptMusafirBooking,
  bookMusafirAtomic,
  deleteOrArchiveMusafirBooking,
  markMusafirBookingNoShow,
  rejectMusafirBooking,
  transferMusafirBookingToTrip,
  updateMusafirBookingSeats,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  BOOKING_STATUS_LABELS,
  CUSTOMER_TYPE_LABELS,
  type BookingPaymentMode,
  type MusafirBooking,
  type MusafirInquiryMessage,
  type MusafirInquiryThread,
  type MusafirLedgerEntry,
  type MusafirProvider,
  type MusafirTrip,
  type PassengerGender,
  type PaymentMethod,
} from '../types/musafir';
import { formatCurrencyAmount } from '../utils/musafirFinance';
import { countUnreadInquiriesForProvider } from '../utils/musafirInquiry';
import { resolveMusafirPermissions } from '../utils/musafirPermissions';
import { MusafirCreateTripModal } from './MusafirCreateTripModal';
import { MusafirDocumentStatusAndPreview } from './MusafirDocumentStatusAndPreview';
import { MusafirLedgerView } from './MusafirLedgerView';
import {
  MusafirOrdersDiagnosticsNotice,
  type MusafirBookingsSyncDiag,
} from './MusafirOrdersDiagnosticsNotice';
import { MusafirProviderBanksPanel } from './MusafirProviderBanksPanel';
import { MusafirProviderInquiriesView } from './MusafirProviderInquiriesView';
import { MusafirProviderOrderTransferBox } from './MusafirProviderOrderTransferBox';
import { MusafirProviderTripCard } from './MusafirProviderTripCard';

interface AgencyOrdersPageProps {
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

export function AgencyOrdersPage({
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
}: AgencyOrdersPageProps) {
  // Multi-key provider isolation matching providerOwnerUid, providerId, and normalized phone
  const providerTrips = useMemo(
    () => trips.filter((t) => doesTripBelongToProvider(t, provider)),
    [trips, provider],
  );
  const providerTripIds = useMemo(() => new Set(providerTrips.map((t) => t.id)), [providerTrips]);

  const unreadInquiriesCount = useMemo(
    () => countUnreadInquiriesForProvider(inquiryThreads, provider, providerTripIds),
    [inquiryThreads, provider, providerTripIds],
  );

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
  const [selectedTripId, setSelectedTripId] = useState<string>('all');
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<MusafirTrip | null>(null);

  // Reject inline state
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // No-Show inline state
  const [noShowId, setNoShowId] = useState<string | null>(null);
  const [noShowRefund, setNoShowRefund] = useState('0');

  // Transfer inline state
  const [transferringId, setTransferringId] = useState<string | null>(null);
  const [transferTargetTripId, setTransferTargetTripId] = useState('');

  // Edit seats inline state (single booking per phone enforcement)
  const [editingSeatsId, setEditingSeatsId] = useState<string | null>(null);
  const [editingSeatSelection, setEditingSeatSelection] = useState<string[]>([]);

  // Quick walk-in booking modal state
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [walkInTripId, setWalkInTripId] = useState('');
  const [walkInSeat, setWalkInSeat] = useState('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInIdNumber, setWalkInIdNumber] = useState('');
  const [walkInGender, setWalkInGender] = useState<PassengerGender>('male');
  const [walkInPaymentMode, setWalkInPaymentMode] = useState<BookingPaymentMode>('full');
  const [walkInPaymentMethod, setWalkInPaymentMethod] = useState<PaymentMethod>('cash');
  const [walkInInitialPaid, setWalkInInitialPaid] = useState('');
  const [walkInTransferRef, setWalkInTransferRef] = useState('');
  const [walkInTransferProvider, setWalkInTransferProvider] = useState('');
  const [walkInDueDate, setWalkInDueDate] = useState('');
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingBooking, setDeletingBooking] = useState<MusafirBooking | null>(null);

  const [showExcludedTemporarily, setShowExcludedTemporarily] = useState(false);

  const bookingClassification = useMemo(() => {
    const matchedAll: MusafirBooking[] = [];
    const ownerMismatched: MusafirBooking[] = [];
    for (const b of bookings) {
      const reason = classifyBookingProviderMatch(b, provider, providerTripIds);
      if (reason === 'match') matchedAll.push(b);
      else if (reason === 'owner_uid_mismatch') ownerMismatched.push(b);
    }
    const filteredByTrip =
      selectedTripId !== 'all'
        ? matchedAll.filter((b) => b.tripId === selectedTripId)
        : matchedAll;
    const excludedByTripFilter = matchedAll.length - filteredByTrip.length;
    const visibleList = showExcludedTemporarily
      ? [...matchedAll, ...ownerMismatched].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : filteredByTrip;
    return {
      matchedAll,
      ownerMismatched,
      filteredByTrip,
      visibleList,
      excludedByTripFilter,
    };
  }, [bookings, provider, providerTripIds, selectedTripId, showExcludedTemporarily]);

  const isolatedBookings = bookingClassification.visibleList;
  const ownerMismatchIdSet = useMemo(
    () => new Set(bookingClassification.ownerMismatched.map((b) => b.id)),
    [bookingClassification.ownerMismatched],
  );

  const activeWalkInTrip = useMemo(
    () => providerTrips.find((t) => t.id === (walkInTripId || providerTrips[0]?.id)) ?? null,
    [providerTrips, walkInTripId],
  );

  const availableSeatsForWalkIn = useMemo(
    () => activeWalkInTrip?.seats.filter((s) => s.status === 'available') ?? [],
    [activeWalkInTrip],
  );

  const stats = useMemo(() => {
    const seatsTotal = providerTrips.reduce((sum, t) => sum + t.totalSeats, 0);
    const seatsAvail = providerTrips.reduce(
      (sum, t) => sum + t.seats.filter((s) => s.status === 'available').length,
      0,
    );
    const parcels = providerTrips.reduce((sum, t) => sum + (t.parcelCount ?? 0), 0);
    const activeOrders = isolatedBookings.filter(
      (b) => b.status !== 'cancelled' && b.status !== 'rejected',
    ).length;
    return { seatsTotal, seatsAvail, parcels, activeOrders };
  }, [providerTrips, isolatedBookings]);

  const [actionFeedbackById, setActionFeedbackById] = useState<
    Record<string, { tone: 'success' | 'warning' | 'error'; text: string }>
  >({});

  const handleAccept = async (bookingId: string) => {
    setBusyId(bookingId);
    setActionFeedbackById((prev) => {
      const next = { ...prev };
      delete next[bookingId];
      return next;
    });
    try {
      const res = await acceptMusafirBooking(bookingId, actor);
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

  const handleConfirmTransfer = async (bookingId: string) => {
    if (!transferTargetTripId) {
      onNotify('اختر الرحلة البديلة أولاً.');
      return;
    }
    setBusyId(bookingId);
    try {
      const res = await transferMusafirBookingToTrip(bookingId, transferTargetTripId, actor);
      onNotify(res.message);
      if (res.ok) {
        setTransferringId(null);
        setTransferTargetTripId('');
        await onRefresh();
      }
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

  const handleSaveBookingSeats = async (bookingId: string) => {
    if (editingSeatSelection.length === 0) {
      onNotify('يرجى اختيار مقعد واحد على الأقل.', 'error');
      return;
    }
    setBusyId(bookingId);
    try {
      const res = await updateMusafirBookingSeats(bookingId, editingSeatSelection, {
        uid: actor.uid,
        label: actor.label,
        isAdmin: Boolean(actor.isAdmin || canEditCommission),
      });
      onNotify(res.message, res.ok ? 'info' : 'error');
      if (res.ok) {
        setEditingSeatsId(null);
        setEditingSeatSelection([]);
        await onRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const openWalkInModal = () => {
    const defaultTrip =
      (selectedTripId !== 'all'
        ? providerTrips.find((t) => t.id === selectedTripId)
        : providerTrips[0]) ?? providerTrips[0];
    setWalkInTripId(defaultTrip?.id ?? '');
    const firstFree = defaultTrip?.seats.find((s) => s.status === 'available');
    setWalkInSeat(firstFree?.seatNumber ?? '');
    setWalkInName('');
    setWalkInPhone('');
    setWalkInIdNumber('');
    setWalkInGender('male');
    setWalkInPaymentMode('full');
    setWalkInPaymentMethod('cash');
    setWalkInInitialPaid('');
    setWalkInTransferRef('');
    setWalkInTransferProvider('');
    setWalkInDueDate('');
    setWalkInError(null);
    setWalkInOpen(true);
  };

  const handleSubmitWalkIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWalkInTrip) {
      setWalkInError('لا توجد رحلة نشطة لإتمام حجز الشباك.');
      return;
    }
    const chosenSeat = walkInSeat || availableSeatsForWalkIn[0]?.seatNumber;
    if (!chosenSeat) {
      setWalkInError('لا توجد مقاعد متاحة في هذه الرحلة.');
      return;
    }
    const seatTotal = activeWalkInTrip.seatPrice;
    let initialPaidAmount: number | undefined;
    if (walkInPaymentMode === 'partial') {
      const parsed = Number(walkInInitialPaid);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= seatTotal) {
        setWalkInError(`للدفع الجزئي يرجى إدخال مبلغ أكبر من 0 وأقل من ${seatTotal}.`);
        return;
      }
      initialPaidAmount = parsed;
    } else if (walkInPaymentMode === 'credit') {
      initialPaidAmount = 0;
    }
    setWalkInError(null);
    const res = await bookMusafirAtomic({
      tripId: activeWalkInTrip.id,
      kind: 'seat',
      customerType: 'walk_in',
      channel: 'office_walk_in',
      bookedByUserId: actor.uid,
      bookedByLabel: `${actor.label} (شباك المكتب)`,
      seatNumbers: [chosenSeat],
      passenger: {
        fullName: walkInName.trim(),
        phone: walkInPhone.trim(),
        idOrPassportNumber: walkInIdNumber.trim() || undefined,
        gender: walkInGender,
        boardingCityId: activeWalkInTrip.originCityId,
        dropoffCityId: activeWalkInTrip.destinationCityId,
      },
      collectedByOverride: 'office',
      paymentMode: walkInPaymentMode,
      paymentMethod: walkInPaymentMode === 'credit' ? 'credit' : walkInPaymentMethod,
      initialPaidAmount,
      transferRef:
        walkInPaymentMode !== 'credit' && walkInPaymentMethod === 'transfer'
          ? walkInTransferRef.trim() || undefined
          : undefined,
      transferProvider:
        walkInPaymentMode !== 'credit' && walkInPaymentMethod === 'transfer'
          ? walkInTransferProvider.trim() || undefined
          : undefined,
      paymentDueDate: walkInPaymentMode !== 'full' ? walkInDueDate || undefined : undefined,
      expectedVersion: activeWalkInTrip.version,
    });
    if (!res.ok) {
      setWalkInError(res.message);
      return;
    }
    onNotify(`تم تسجيل زبون شباك بنجاح على المقعد ${chosenSeat} — مرجع ${res.booking.referenceCode}.`);
    setWalkInOpen(false);
    await onRefresh();
  };

  return (
    <div className="space-y-4">
      {/* Agency Header & Quick Actions */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              لوحة طلبات مكتب السفريات — {provider.name}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{provider.stationLabel || provider.officeAddress || getCityNameAr(provider.branchCityId)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                المقاعد المتاحة: {stats.seatsAvail}/{stats.seatsTotal}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">الطرود: {stats.parcels}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">الطلبات النشطة: {stats.activeOrders}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={providerTrips.length === 0 || !pagePermissions.canAcceptOrders}
            title={!pagePermissions.canAcceptOrders ? pagePermissions.restrictionReason : undefined}
            onClick={openWalkInModal}
            className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <UserPlus className="w-4 h-4" />
            <span>حجز زبون شباك (walk_in)</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateTripOpen(true)}
            className="min-h-[42px] px-3.5 rounded-xl border border-teal-700/30 dark:border-teal-500/40 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>رحلة جديدة</span>
          </button>
        </div>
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

      {/* Section Sub-Tabs: Orders & Trips vs Office/Customer Ledger */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="أقسام لوحة المكتب">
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

      {/* Multi-Trip Schedule Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
            جدول رحلات المكتب ({providerTrips.length})
          </h3>
          {selectedTripId !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedTripId('all')}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 underline cursor-pointer"
            >
              عرض كل رحلات المكتب
            </button>
          )}
        </div>

        {providerTrips.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
            لا توجد رحلات مجدولة لهذا المكتب بعد. أضف أول رحلة من زر «رحلة جديدة».
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {providerTrips.map((trip) => {
              const isSelected = selectedTripId === trip.id;
              return (
                <MusafirProviderTripCard
                  key={trip.id}
                  trip={trip}
                  provider={provider}
                  bookings={bookings}
                  actor={actor}
                  canEditCommission={canEditCommission}
                  activeProviderOwnerUid={actor.uid}
                  isSelected={isSelected}
                  onSelectToggle={() => setSelectedTripId(isSelected ? 'all' : trip.id)}
                  onEdit={(tr) => setEditingTrip(tr)}
                  onOpenManifest={onOpenManifest}
                  onRefresh={onRefresh}
                  onNotify={onNotify}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Orders List */}
      <div className="space-y-3">
        <h3 className="text-xs font-extrabold text-slate-700 dark:text-slate-300">
          الطلبات الواردة للمكتب ({isolatedBookings.length})
        </h3>

        <MusafirProviderBanksPanel
          provider={provider}
          actor={actor}
          onSaved={onRefresh}
          onNotify={onNotify}
        />

        <MusafirOrdersDiagnosticsNotice
          visibleCount={bookingClassification.filteredByTrip.length}
          occupiedSeatsOnTrips={Math.max(0, stats.seatsTotal - stats.seatsAvail)}
          totalSeatsOnTrips={stats.seatsTotal}
          excludedByTripFilter={bookingClassification.excludedByTripFilter}
          excludedByOwnerMismatch={bookingClassification.ownerMismatched.length}
          bookingsSyncDiag={bookingsSyncDiag}
          showingExcludedTemporarily={showExcludedTemporarily}
          onToggleShowExcluded={() => setShowExcludedTemporarily((v) => !v)}
          onClearTripFilter={() => setSelectedTripId('all')}
          onRefresh={onRefresh}
        />

        {isolatedBookings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            لا توجد طلبات ركاب أو طرود لهذا المكتب ضمن التصفية الحالية.
          </div>
        ) : (
          isolatedBookings.map((bk) => {
            const otherTrips = providerTrips.filter((t) => t.id !== bk.tripId);
            const isOwnerMismatchDiag = ownerMismatchIdSet.has(bk.id);
            const isActionable =
              !isOwnerMismatchDiag &&
              bk.status !== 'cancelled' &&
              bk.status !== 'rejected' &&
              bk.status !== 'cancelled_payment_timeout' &&
              bk.status !== 'no_show';
            return (
              <div
                key={bk.id}
                className={`rounded-2xl border bg-white dark:bg-slate-900 p-4 space-y-3 ${
                  isOwnerMismatchDiag
                    ? 'border-amber-400 dark:border-amber-700'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {isOwnerMismatchDiag && (
                  <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 rounded-lg px-2.5 py-1.5">
                    تشخيص مؤقت: هذا السجل مستبعد من الوارد لاختلاف providerOwnerUid ({bk.providerOwnerUid || 'فارغ'} ≠ {provider.ownerUid || 'فارغ'}) — tripId: {bk.tripId}
                  </p>
                )}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                        {bk.referenceCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-bold text-slate-900 dark:text-white">{bk.routeSummary}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        {BOOKING_STATUS_LABELS[bk.status] ?? 'قيد الانتظار'}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {bk.channel === 'office_walk_in' ? 'شباك مكتب' : CUSTOMER_TYPE_LABELS[bk.customerType]}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {bk.kind === 'parcel' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                          <Package className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          طرد ({bk.shipment?.weightKg ?? 0} كجم) — {bk.shipment?.senderName} ← {bk.shipment?.recipientName}
                        </span>
                      ) : (
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {bk.passenger?.fullName} ({bk.passenger?.phone}) · مقاعد:{' '}
                          <span className="font-mono-tabular">{bk.seatNumbers.join(', ')}</span>
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {bk.departureDate} ({bk.departureTime})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                        {formatCurrencyAmount(bk.financials.subtotalAmount, bk.financials.currency)}
                      </span>
                    </div>

                    {bk.rejectionReason && (
                      <p className="text-xs text-rose-700 dark:text-rose-400 font-medium">
                        سبب الرفض: {bk.rejectionReason}
                      </p>
                    )}

                    <MusafirDocumentStatusAndPreview
                      booking={bk}
                      trip={providerTrips.find((t) => t.id === bk.tripId)}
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
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <div className="flex flex-wrap items-center gap-2">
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
                            title={
                              !pagePermissions.canAcceptOrders
                                ? pagePermissions.restrictionReason
                                : undefined
                            }
                            onClick={() => {
                              void handleAccept(bk.id);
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
                          setTransferringId(null);
                          setRejectingId(rejectingId === bk.id ? null : bk.id);
                          setRejectReason('');
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                      >
                        رفض مع سبب
                      </button>

                      {bk.kind !== 'full_vehicle' && otherTrips.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setNoShowId(null);
                            setTransferringId(transferringId === bk.id ? null : bk.id);
                            setTransferTargetTripId(otherTrips[0]?.id ?? '');
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>تحويل لرحلة أخرى</span>
                        </button>
                      )}

                      {bk.kind === 'seat' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setTransferringId(null);
                            setNoShowId(null);
                            if (editingSeatsId === bk.id) {
                              setEditingSeatsId(null);
                              setEditingSeatSelection([]);
                            } else {
                              setEditingSeatsId(bk.id);
                              setEditingSeatSelection([...bk.seatNumbers]);
                            }
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-xs font-bold cursor-pointer"
                        >
                          تعديل المقاعد
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setRejectingId(null);
                          setTransferringId(null);
                          setEditingSeatsId(null);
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
                        onClick={() => {
                          setRejectingId(null);
                          setTransferringId(null);
                          setEditingSeatsId(null);
                          setNoShowId(null);
                          setDeletingBooking(bk);
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs font-bold cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        حذف / أرشفة
                      </button>
                      </div>
                      {!pagePermissions.canAcceptOrders &&
                        bk.status !== 'confirmed' &&
                        pagePermissions.restrictionReason && (
                          <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 text-right max-w-xs">
                            {pagePermissions.restrictionReason}
                          </p>
                        )}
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

                {/* Inline Edit Seats Panel */}
                {editingSeatsId === bk.id && (() => {
                  const bookingTrip = providerTrips.find((t) => t.id === bk.tripId);
                  if (!bookingTrip) return null;
                  return (
                    <div className="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        تعديل مقاعد الحجز القائم ({bk.referenceCode}) — نفس رقم الهاتف ({bk.passenger?.phone}):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {bookingTrip.seats.map((seat) => {
                          const ownedByThis =
                            bk.seatNumbers.includes(seat.seatNumber) ||
                            seat.reservedByBookingId === bk.id;
                          const selectable = seat.status === 'available' || ownedByThis;
                          const selected = editingSeatSelection.includes(seat.seatNumber);
                          return (
                            <button
                              key={seat.seatNumber}
                              type="button"
                              disabled={!selectable}
                              onClick={() => {
                                setEditingSeatSelection((prev) =>
                                  prev.includes(seat.seatNumber)
                                    ? prev.filter((s) => s !== seat.seatNumber)
                                    : [...prev, seat.seatNumber],
                                );
                              }}
                              className={`min-w-[40px] min-h-[36px] px-2.5 rounded-lg text-xs font-mono-tabular font-bold border transition-colors ${
                                !selectable
                                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700 cursor-not-allowed'
                                  : selected
                                    ? 'bg-teal-700 text-white border-teal-700 cursor-pointer'
                                    : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-600 cursor-pointer'
                              }`}
                            >
                              {seat.seatNumber}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === bk.id || editingSeatSelection.length === 0}
                          onClick={() => {
                            void handleSaveBookingSeats(bk.id);
                          }}
                          className="min-h-[38px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          حفظ المقاعد ({editingSeatSelection.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSeatsId(null);
                            setEditingSeatSelection([]);
                          }}
                          className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Inline No-Show Panel */}
                {noShowId === bk.id && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                      مبلغ الاسترجاع (إن وُجد) ({bk.financials.currency}):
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

                {/* Inline Reject Panel */}
                {rejectingId === bk.id && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="اكتب سبب الرفض (مثال: اكتمال الحجز في المكتب / تأجيل الرحلة)"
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

                {/* Inline Transfer Panel */}
                {transferringId === bk.id && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <select
                      value={transferTargetTripId}
                      onChange={(e) => setTransferTargetTripId(e.target.value)}
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                    >
                      {otherTrips.map((ot) => (
                        <option key={ot.id} value={ot.id}>
                          {getCityNameAr(ot.originCityId)} ← {getCityNameAr(ot.destinationCityId)} — {ot.departureDate} ({ot.departureTime})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === bk.id}
                      onClick={() => {
                        void handleConfirmTransfer(bk.id);
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-700 text-white text-xs font-bold cursor-pointer"
                    >
                      تنفيذ التحويل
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

      {/* Quick Walk-In Booking Modal */}
      {walkInOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="حجز زبون شباك المكتب"
        >
          <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  حجز زبون شباك (walk_in) ذرياً
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  يقفل المقعد فوراً ويمنع الحجز المزدوج مع طلبات التطبيق
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWalkInOpen(false)}
                aria-label="إغلاق نافذة الشباك"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitWalkIn(e)} className="p-5 space-y-3.5">
              {walkInError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  {walkInError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  الرحلة
                </label>
                <select
                  value={activeWalkInTrip?.id ?? ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setWalkInTripId(nextId);
                    const tr = providerTrips.find((t) => t.id === nextId);
                    setWalkInSeat(tr?.seats.find((s) => s.status === 'available')?.seatNumber ?? '');
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                >
                  {providerTrips.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {getCityNameAr(tr.originCityId)} ← {getCityNameAr(tr.destinationCityId)} ({tr.departureDate} {tr.departureTime})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    المقعد المتاح
                  </label>
                  <select
                    value={walkInSeat}
                    onChange={(e) => setWalkInSeat(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  >
                    {availableSeatsForWalkIn.length === 0 ? (
                      <option value="">لا توجد مقاعد متاحة</option>
                    ) : (
                      availableSeatsForWalkIn.map((s) => (
                        <option key={s.seatNumber} value={s.seatNumber}>
                          {s.seatNumber}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    التصنيف
                  </label>
                  <select
                    value={walkInGender}
                    onChange={(e) => setWalkInGender(e.target.value as PassengerGender)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="male">ذكر</option>
                    <option value="female">أنثى</option>
                    <option value="family">عائلة</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  اسم الراكب الكامل
                </label>
                <input
                  type="text"
                  required
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                  placeholder="الاسم الثلاثي"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="+96777..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    رقم الهوية / الجواز (اختياري)
                  </label>
                  <input
                    type="text"
                    value={walkInIdNumber}
                    onChange={(e) => setWalkInIdNumber(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Financial Payment Mode for Ledger Integration */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    خيار السداد والترحيل إلى دفتر الحسابات
                  </span>
                  {activeWalkInTrip && (
                    <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                      قيمة التذكرة: {formatCurrencyAmount(activeWalkInTrip.seatPrice, activeWalkInTrip.currency)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      حالة السداد
                    </label>
                    <select
                      value={walkInPaymentMode}
                      onChange={(e) => setWalkInPaymentMode(e.target.value as BookingPaymentMode)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="full">دفع كامل</option>
                      <option value="partial">دفع جزئي</option>
                      <option value="credit">آجل (على الحساب)</option>
                    </select>
                  </div>

                  {walkInPaymentMode !== 'credit' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        وسيلة القبض
                      </label>
                      <select
                        value={walkInPaymentMethod}
                        onChange={(e) => setWalkInPaymentMethod(e.target.value as PaymentMethod)}
                        className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="cash">نقداً</option>
                        <option value="transfer">حوالة مالية</option>
                      </select>
                    </div>
                  )}
                </div>

                {walkInPaymentMode === 'partial' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        المبلغ المدفوع مقدماً ({activeWalkInTrip?.currency ?? 'YER'})
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="any"
                        required
                        value={walkInInitialPaid}
                        onChange={(e) => setWalkInInitialPaid(e.target.value)}
                        placeholder="مثال: 4000"
                        className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        تاريخ استحقاق المتبقي (اختياري)
                      </label>
                      <input
                        type="date"
                        value={walkInDueDate}
                        onChange={(e) => setWalkInDueDate(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                {walkInPaymentMode === 'credit' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      تاريخ الاستحقاق الآجل (اختياري)
                    </label>
                    <input
                      type="date"
                      value={walkInDueDate}
                      onChange={(e) => setWalkInDueDate(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                {walkInPaymentMode !== 'credit' && walkInPaymentMethod === 'transfer' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={walkInTransferRef}
                      onChange={(e) => setWalkInTransferRef(e.target.value)}
                      placeholder="رقم الحوالة (اختياري)"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={walkInTransferProvider}
                      onChange={(e) => setWalkInTransferProvider(e.target.value)}
                      placeholder="جهة الحوالة (الكريمي، جوالي...)"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setWalkInOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                >
                  تأكيد حجز الشباك
                </button>
              </div>
            </form>
          </div>
        </div>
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
                `حُفظت الرحلة محلياً لكن فشل رفعها إلى السحابة: ${meta.cloudError ?? 'خطأ غير متوقع'}`,
                'error',
              );
            } else {
              onNotify(
                `تمت إضافة رحلة المكتب ${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)} وحفظها بنجاح.`,
                'info',
              );
            }
            await onRefresh();
          }}
          onUpdated={async (trip, meta) => {
            if (meta?.cloudSynced === false) {
              onNotify(
                `حُفظت تعديلات الرحلة محلياً لكن تعذّرت مزامنتها: ${meta.cloudError ?? 'خطأ غير متوقع'}`,
                'error',
              );
            } else {
              onNotify(
                `تم تحديث رحلة المكتب ${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)} بنجاح.`,
                'info',
              );
            }
            await onRefresh();
          }}
        />
      )}

      {deletingBooking && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                حذف أو أرشفة الطلب ({deletingBooking.referenceCode})
              </h3>
              <button
                type="button"
                onClick={() => setDeletingBooking(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              اختر إجراء الحذف أو الأرشفة لهذا الطلب. سيتم تحرير المقاعد المحجوزة ({deletingBooking.seatNumbers.join(', ') || 'طرد'}) وتحديث الكشف فوريّاً.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await deleteOrArchiveMusafirBooking(deletingBooking.id, 'archive', actor);
                  onNotify(res.message, res.ok ? 'info' : 'error');
                  if (res.ok) {
                    setDeletingBooking(null);
                    await onRefresh();
                  }
                }}
                className="w-full min-h-[42px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>أرشفة وإلغاء الطلب (موصى به للاحتفاظ بالسجل)</span>
              </button>
              <button
                type="button"
                disabled={deletingBooking.financials?.settlementStatus === 'settled'}
                title={deletingBooking.financials?.settlementStatus === 'settled' ? 'لا يمكن حذف حجز مقفل بتسوية مالية معتمدة' : undefined}
                onClick={async () => {
                  const res = await deleteOrArchiveMusafirBooking(deletingBooking.id, 'delete', actor);
                  onNotify(res.message, res.ok ? 'info' : 'error');
                  if (res.ok) {
                    setDeletingBooking(null);
                    await onRefresh();
                  }
                }}
                className="w-full min-h-[42px] rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <span>حذف نهائي للسجل (إن لم يكن مقفلاً بتسوية)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
